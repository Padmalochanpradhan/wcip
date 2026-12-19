/**
 * Lambda: WCDemoRegister-dev / WCDemoRegister-prod   (PUBLIC route — no authorizer)
 *
 * Demo account self-registration with business-email verification.
 *
 * Actions (body.action):
 *   register  { user_name, phone, email, company_name, company_address, password, accept_terms: true, terms_version }
 *             Validates input, rejects personal email domains (demo_settings
 *             'blocked_email_domains'), enforces ONE demo account per company
 *             (email domain), stores a pending demo_accounts row and calls
 *             Cognito SignUp — Cognito emails a 6-digit verification code.
 *   resend    { email }            re-sends the verification code
 *   verify    { email, code }      Cognito ConfirmSignUp; on success activates:
 *             creates the staff_roster login (role 'Demo User', is_demo = 1),
 *             sets trial start/expiry from demo_settings 'trial_days', assigns
 *             the demo surveys (copy of demo_settings 'demo_survey_ids' at that
 *             moment), and clears the held password hash.
 *
 * The account stays inactive (no staff_roster row → authorizer and
 * WCAuthentication both reject it) until verification succeeds.
 * A pending registration older than demo_settings 'pending_expiry_hours'
 * no longer blocks the company and is replaced by a new registration.
 *
 * Env:  COGNITO_CLIENT_ID, DB_SECRET_ID, COGNITO_SECRET_ID (optional; layer default = dev)
 * Layer: wcip-common (getDbConnection, getCognitoConfig, corsHeaders, parseBody)
 * IAM:  cognito-idp:AdminGetUser, AdminDeleteUser on the pool; secretsmanager:GetSecretValue
 */

const crypto = require('crypto');
const {
  CognitoIdentityProviderClient,
  SignUpCommand,
  ConfirmSignUpCommand,
  ResendConfirmationCodeCommand,
  AdminGetUserCommand,
  AdminDeleteUserCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { getDbConnection, getCognitoConfig, corsHeaders, parseBody } = require('wcip-common');

const cognito = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'us-east-1' });
const CLIENT_ID = process.env.COGNITO_CLIENT_ID;

// ---- Contact rules — same as src/app/utilities/contact-format.ts; keep in step.
// US phone: 10 national digits (a leading country code 1 is dropped); NANP area code
// and exchange start with 2–9, area code not N11. Stored as "+1 (202) 555-0143".
function usPhoneDigits(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.startsWith('1')) d = d.slice(1);
  return d;
}
function usPhoneError(input) {
  const d = usPhoneDigits(input);
  if (!d) return 'Phone number is required.';
  if (d.length !== 10) return 'Enter a 10-digit US phone number, e.g. (202) 555-0143.';
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d) || /^\d11/.test(d)) return 'Enter a valid US phone number. The area code and the next 3 digits can\'t start with 0 or 1.';
  return '';
}
const formatUsPhone = (d) => `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

// Email: practical RFC 5321/5322 rules.
const LOCAL_ATEXT = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const TLD = /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;
const EMAIL_MAX = 150; // demo_accounts.email / staff_roster.email column size
function emailError(email) {
  if (!email) return 'Business email is required.';
  if (/\s/.test(email)) return 'Email address cannot contain spaces.';
  if (email.length > EMAIL_MAX) return `Email address is too long (max ${EMAIL_MAX} characters).`;
  const at = email.split('@');
  if (at.length !== 2) return 'Enter a valid email address, e.g. name@company.com.';
  const [local, domain] = at;
  if (!local || local.length > 64) return 'Enter a valid email address, e.g. name@company.com.';
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return 'The part before "@" cannot start or end with a dot, or contain two dots in a row.';
  }
  if (!local.split('.').every((p) => LOCAL_ATEXT.test(p))) return 'The part before "@" contains characters that aren\'t allowed.';
  const labels = domain.split('.');
  if (domain.length > 253 || labels.length < 2 || !labels.every((l) => DOMAIN_LABEL.test(l)) || !TLD.test(labels[labels.length - 1])) {
    return 'Enter a valid email domain, e.g. name@company.com.';
  }
  return '';
}

const PASSWORD_RULES = [
  [/.{8,}/, 'at least 8 characters'],
  [/[A-Z]/, 'an uppercase letter'],
  [/[a-z]/, 'a lowercase letter'],
  [/[0-9]/, 'a number'],
  [/[^A-Za-z0-9]/, 'a symbol'],
];

class HttpError extends Error {
  constructor(statusCode, message, extra) { super(message); this.statusCode = statusCode; this.extra = extra; }
}

function respond(event, statusCode, payload) {
  return { statusCode, headers: corsHeaders(event), body: JSON.stringify(payload) };
}

function secretHash(username, clientSecret) {
  return crypto.createHmac('sha256', clientSecret).update(username + CLIENT_ID).digest('base64');
}

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(`scrypt:${salt}:${key.toString('hex')}`)));
  });
}

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

async function getSettings(db) {
  const [rows] = await db.execute('SELECT setting_key, setting_value FROM demo_settings');
  const s = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  let blocked = [];
  try { blocked = JSON.parse(s.blocked_email_domains || '[]'); } catch { blocked = []; }
  let surveyIds = [];
  try { surveyIds = JSON.parse(s.demo_survey_ids || '[]'); } catch { surveyIds = []; }
  surveyIds = [...new Set((Array.isArray(surveyIds) ? surveyIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!surveyIds.length && s.demo_survey_id) surveyIds = [Number(s.demo_survey_id)]; // before multi-survey settings
  return {
    trialDays: Math.max(1, parseInt(s.trial_days, 10) || 30),
    demoSurveyIds: surveyIds,
    demoSurveyId: surveyIds[0] ?? null,
    pendingHours: Math.max(1, parseInt(s.pending_expiry_hours, 10) || 24),
    blocked: blocked.map((d) => String(d).toLowerCase().trim()).filter(Boolean),
  };
}

function isBlockedDomain(domain, blocked) {
  // Blocks exact matches and subdomains (mail.yahoo.com) of a listed domain.
  return blocked.some((b) => domain === b || domain.endsWith(`.${b}`));
}

async function audit(db, demoId, email, action, details, ip) {
  await db.execute(
    `INSERT INTO demo_audit_log (demo_account_id, email, action, details, actor_type, ip_address)
     VALUES (?, ?, ?, ?, 'user', ?)`,
    [demoId, email, action, details ? String(details).slice(0, 1000) : null, ip || null]
  );
}

async function cognitoUserStatus(poolId, email) {
  try {
    const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: email }));
    return { status: u.UserStatus, sub: (u.UserAttributes || []).find((a) => a.Name === 'sub')?.Value };
  } catch (err) {
    if (err.name === 'UserNotFoundException') return null;
    throw err;
  }
}

// ---------------------------------------------------------------- register
async function register(db, body, ip) {
  const input = {
    user_name: clean(body.user_name, 100),
    phone: clean(body.phone, 40),
    email: typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 300) : '',
    company_name: clean(body.company_name, 200),
    company_address: clean(body.company_address, 500),
  };
  const password = typeof body.password === 'string' ? body.password : '';
  const termsVersion = clean(body.terms_version, 40) || 'unspecified';

  const errors = {};
  if (body.accept_terms !== true) errors.terms = 'You must accept the Terms & Conditions to register.';
  const minLen = (v, min, label, short) => (!v ? `${label} is required.` : v.length < min ? short : '');
  const nameErr = minLen(input.user_name, 2, 'Your name', 'Enter your full name (at least 2 characters).');
  if (nameErr) errors.user_name = nameErr;
  const phoneErr = usPhoneError(input.phone);
  if (phoneErr) errors.phone = phoneErr;
  else input.phone = formatUsPhone(usPhoneDigits(input.phone));
  const emailErr = emailError(input.email);
  if (emailErr) errors.email = emailErr;
  const coErr = minLen(input.company_name, 2, 'Company name', 'Company name must be at least 2 characters.');
  if (coErr) errors.company_name = coErr;
  const addrErr = minLen(input.company_address, 5, 'Company address', 'Enter the full company address (at least 5 characters).');
  if (addrErr) errors.company_address = addrErr;
  const missing = PASSWORD_RULES.filter(([re]) => !re.test(password)).map(([, m]) => m);
  if (missing.length) errors.password = `Password needs ${missing.join(', ')}.`;
  if (Object.keys(errors).length) throw new HttpError(400, 'Please correct the highlighted fields.', { errors });

  const settings = await getSettings(db);
  const domain = input.email.split('@')[1];
  if (isBlockedDomain(domain, settings.blocked)) {
    throw new HttpError(400, 'Please use your business email address. Personal email providers are not accepted.', {
      errors: { email: 'Personal email addresses (Gmail, Yahoo, Outlook, etc.) are not accepted.' },
    });
  }

  const [[staff]] = await db.execute('SELECT id FROM staff_roster WHERE LOWER(email) = ? LIMIT 1', [input.email]);
  if (staff) throw new HttpError(409, 'This email address already has an account. Please sign in instead.');

  const { USER_POOL_ID: poolId, COGNITO_CLIENT_SECRET: clientSecret } = await getCognitoConfig();

  // One demo account per company (email domain).
  const [[existing]] = await db.execute(
    `SELECT id, email, status, TIMESTAMPDIFF(HOUR, registered_at, NOW()) AS age_hours
       FROM demo_accounts WHERE email_domain = ? LIMIT 1`,
    [domain]
  );
  if (existing) {
    const stalePending = existing.status === 'pending' && existing.age_hours >= settings.pendingHours;
    if (!stalePending) {
      if (existing.status === 'pending' && existing.email === input.email) {
        await cognito.send(new ResendConfirmationCodeCommand({
          ClientId: CLIENT_ID, Username: input.email, SecretHash: secretHash(input.email, clientSecret),
        }));
        await audit(db, existing.id, input.email, 'code_resent', 'Re-registered while pending; new code sent.', ip);
        return { status: 'pending', email: input.email, message: 'This registration is waiting for email verification. We sent you a new code.' };
      }
      await audit(db, existing.id, input.email, 'duplicate_company_blocked', `Attempt from ${input.email} for domain ${domain}.`, ip);
      throw new HttpError(409,
        `A demo account has already been registered for your company. Please contact the registered person at ${existing.email} to access the demo account.`,
        { registered_email: existing.email });
    }
    // Abandoned pending registration — free the company slot.
    const old = await cognitoUserStatus(poolId, existing.email);
    if (old && old.status === 'UNCONFIRMED') {
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: existing.email }));
    }
    await db.execute('DELETE FROM demo_accounts WHERE id = ? AND status = ?', [existing.id, 'pending']);
    await audit(db, existing.id, existing.email, 'pending_replaced', `Unverified for ${existing.age_hours}h; replaced by ${input.email}.`, ip);
  }

  // A Cognito user can exist without a demo row (e.g. half-finished earlier attempt).
  const prior = await cognitoUserStatus(poolId, input.email);
  if (prior) {
    if (prior.status !== 'UNCONFIRMED') throw new HttpError(409, 'This email address already has an account. Please sign in instead.');
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: input.email }));
  }

  const passwordHash = await hashPassword(password);
  let demoId;
  try {
    const [res] = await db.execute(
      `INSERT INTO demo_accounts (user_name, phone, email, email_domain, company_name, company_address, password_hash, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [input.user_name, input.phone, input.email, domain, input.company_name, input.company_address, passwordHash]
    );
    demoId = res.insertId;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, 'A demo account has already been registered for your company. Please contact your company’s registered demo user.');
    }
    throw err;
  }

  try {
    await cognito.send(new SignUpCommand({
      ClientId: CLIENT_ID,
      SecretHash: secretHash(input.email, clientSecret),
      Username: input.email,
      Password: password,
      UserAttributes: [
        { Name: 'email', Value: input.email },
        { Name: 'name', Value: input.user_name },
      ],
    }));
  } catch (err) {
    await db.execute('DELETE FROM demo_accounts WHERE id = ?', [demoId]);
    if (err.name === 'InvalidPasswordException') throw new HttpError(400, err.message, { errors: { password: err.message } });
    if (err.name === 'UsernameExistsException') throw new HttpError(409, 'This email address already has an account. Please sign in instead.');
    throw err;
  }

  await audit(db, demoId, input.email, 'registered',
    `${input.company_name} (${domain}). Accepted demo Terms & Conditions version ${termsVersion}.`, ip);
  return { status: 'pending', email: input.email, message: 'We sent a 6-digit verification code to your email address.' };
}

// ---------------------------------------------------------------- resend
async function resend(db, body, ip) {
  const email = clean(body.email, 150).toLowerCase();
  const [[row]] = await db.execute('SELECT id, status FROM demo_accounts WHERE email = ? LIMIT 1', [email]);
  if (!row || row.status !== 'pending') throw new HttpError(404, 'No registration is waiting for verification for this email address.');
  const { COGNITO_CLIENT_SECRET: clientSecret } = await getCognitoConfig();
  try {
    await cognito.send(new ResendConfirmationCodeCommand({ ClientId: CLIENT_ID, Username: email, SecretHash: secretHash(email, clientSecret) }));
  } catch (err) {
    if (err.name === 'LimitExceededException' || err.name === 'TooManyRequestsException') {
      throw new HttpError(429, 'Too many code requests. Please wait a few minutes and try again.');
    }
    throw err;
  }
  await audit(db, row.id, email, 'code_resent', null, ip);
  return { status: 'pending', message: 'A new verification code has been sent.' };
}

// ---------------------------------------------------------------- verify
async function verify(db, body, ip) {
  const email = clean(body.email, 150).toLowerCase();
  const code = clean(body.code, 10);
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'Enter the 6-digit code from your email.');

  const [[row]] = await db.execute('SELECT * FROM demo_accounts WHERE email = ? LIMIT 1', [email]);
  if (!row) throw new HttpError(404, 'No registration found for this email address.');
  if (row.status !== 'pending') throw new HttpError(409, 'This email address is already verified. Please sign in.');

  const { USER_POOL_ID: poolId, COGNITO_CLIENT_SECRET: clientSecret } = await getCognitoConfig();
  // If Cognito already shows the user CONFIRMED (a real code was accepted but
  // activation below failed, or an admin confirmed them), finish activation
  // without asking for another code — only a valid code or an admin can
  // confirm a Cognito user, so this is not a bypass.
  const before = await cognitoUserStatus(poolId, email);
  if (!before) throw new HttpError(404, 'This registration has expired. Please register again.');
  if (before.status !== 'CONFIRMED') try {
    await cognito.send(new ConfirmSignUpCommand({
      ClientId: CLIENT_ID, Username: email, ConfirmationCode: code, SecretHash: secretHash(email, clientSecret),
    }));
  } catch (err) {
    const alreadyConfirmed = err.name === 'NotAuthorizedException' && /CONFIRMED/i.test(err.message || '');
    if (!alreadyConfirmed) {
      await audit(db, row.id, email, 'verification_failed', err.name, ip);
      if (err.name === 'CodeMismatchException') throw new HttpError(400, 'That code is not correct. Please check your email and try again.');
      if (err.name === 'ExpiredCodeException') throw new HttpError(400, 'This code has expired. Please request a new code.');
      if (err.name === 'LimitExceededException' || err.name === 'TooManyFailedAttemptsException') {
        throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
      }
      throw err;
    }
    // Cognito already confirmed (e.g. activation failed after a successful
    // confirm) — safe to finish activation below.
  }

  const cog = await cognitoUserStatus(poolId, email);
  const settings = await getSettings(db);
  const [[role]] = await db.execute(`SELECT id FROM roles WHERE name = 'Demo User' LIMIT 1`);
  if (!role) throw new Error("Role 'Demo User' is missing — run sql/add_demo_accounts.sql");

  await db.beginTransaction();
  try {
    const [ins] = await db.execute(
      `INSERT INTO staff_roster (role_id, cognito_username, name, email, password_hash, status, password_updated_on, is_demo)
       VALUES (?, ?, ?, ?, ?, 0, NOW(), 1)`,
      [role.id, cog?.sub || null, row.user_name, email, row.password_hash]
    );
    await db.execute(
      `UPDATE demo_accounts
          SET email_verified = 1, status = 'active', staff_roster_id = ?, demo_survey_id = ?, demo_survey_ids = ?,
              verified_at = NOW(), activated_at = NOW(), trial_start = NOW(),
              trial_expires_at = DATE_ADD(NOW(), INTERVAL ? DAY), password_hash = NULL
        WHERE id = ? AND status = 'pending'`,
      [ins.insertId, settings.demoSurveyId, settings.demoSurveyIds.length ? JSON.stringify(settings.demoSurveyIds) : null, settings.trialDays, row.id]
    );
    await db.commit();
  } catch (err) {
    await db.rollback();
    throw err;
  }

  await audit(db, row.id, email, 'verified', null, ip);
  await audit(db, row.id, email, 'activated', `Trial ${settings.trialDays} days; demo surveys ${settings.demoSurveyIds.length ? settings.demoSurveyIds.join(', ') : 'not configured'}.`, ip);
  const [[act]] = await db.execute('SELECT trial_expires_at FROM demo_accounts WHERE id = ?', [row.id]);
  return { status: 'active', email, trial_expires_at: act.trial_expires_at, message: 'Your email is verified and your demo account is active.' };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return respond(event, 200, {});
  const body = parseBody(event);
  const ip = event?.requestContext?.identity?.sourceIp;

  let db;
  try {
    db = await getDbConnection();
    let result;
    if (body.action === 'register') result = await register(db, body, ip);
    else if (body.action === 'resend') result = await resend(db, body, ip);
    else if (body.action === 'verify') result = await verify(db, body, ip);
    else throw new HttpError(400, 'Unknown action.');
    return respond(event, 200, result);
  } catch (err) {
    if (err instanceof HttpError) return respond(event, err.statusCode, { message: err.message, ...(err.extra || {}) });
    console.error('WCDemoRegister error:', err);
    return respond(event, 500, { message: 'Something went wrong. Please try again.' });
  } finally {
    if (db) await db.end();
  }
};
