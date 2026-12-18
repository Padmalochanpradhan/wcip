/**
 * Lambda: WCDemoAdmin-dev / WCDemoAdmin-prod   (behind WCApiAuthorizer; Admin role only)
 *
 * Actions (body.action):
 *   list          all demo accounts (+ remaining days, surveys taken, last survey). Marks overdue trials 'expired' first.
 *   detail        { id }  account + assigned survey + full audit history + surveys submitted
 *   activate      { id, extend_days? }  re-enable a disabled/expired account
 *                 (an expired trial must be extended to reactivate)
 *   deactivate    { id }  disable login (DB + Cognito) and sign out sessions
 *   extend        { id, days }  extend trial from max(expiry, now); reactivates an expired account
 *   getSettings   trial days, demo survey, blocked email domains (+ survey list for the picker)
 *   saveSettings  { trial_days, demo_survey_id, blocked_email_domains[] }
 *
 * Every change is written to demo_audit_log with the admin's user id.
 * Env:  DB_SECRET_ID, COGNITO_SECRET_ID (optional)   Layer: wcip-common
 * IAM:  cognito-idp:AdminEnableUser, AdminDisableUser, AdminUserGlobalSignOut on the pool
 */

const {
  CognitoIdentityProviderClient,
  AdminEnableUserCommand,
  AdminDisableUserCommand,
  AdminUserGlobalSignOutCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { getDbConnection, getCognitoConfig, corsHeaders, parseBody } = require('wcip-common');

const cognito = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'us-east-1' });
const ADMIN_ROLE_NAME = 'Admin';
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

async function audit(db, demoId, email, action, details, adminId) {
  await db.execute(
    `INSERT INTO demo_audit_log (demo_account_id, email, action, details, actor_type, actor_id)
     VALUES (?, ?, ?, ?, 'admin', ?)`,
    [demoId, email, action, details ? String(details).slice(0, 1000) : null, adminId]
  );
}

async function expireOverdue(db) {
  const [due] = await db.execute(
    `SELECT id, email, trial_expires_at FROM demo_accounts WHERE status = 'active' AND trial_expires_at < NOW()`);
  for (const d of due) {
    await db.execute(`UPDATE demo_accounts SET status = 'expired' WHERE id = ? AND status = 'active'`, [d.id]);
    await db.execute(
      `INSERT INTO demo_audit_log (demo_account_id, email, action, details, actor_type) VALUES (?, ?, 'expired', ?, 'system')`,
      [d.id, d.email, `Trial ended ${new Date(d.trial_expires_at).toISOString()}.`]
    );
  }
}

async function getAccount(db, id) {
  const [[row]] = await db.execute('SELECT * FROM demo_accounts WHERE id = ?', [Number(id)]);
  if (!row) throw new HttpError(404, 'Demo account not found.');
  return row;
}

async function setCognitoEnabled(email, enabled) {
  const { USER_POOL_ID: poolId } = await getCognitoConfig();
  try {
    if (enabled) {
      await cognito.send(new AdminEnableUserCommand({ UserPoolId: poolId, Username: email }));
    } else {
      await cognito.send(new AdminDisableUserCommand({ UserPoolId: poolId, Username: email }));
      await cognito.send(new AdminUserGlobalSignOutCommand({ UserPoolId: poolId, Username: email }));
    }
  } catch (err) {
    if (err.name !== 'UserNotFoundException') throw err;
  }
}

const LIST_SQL = `
  SELECT da.id, da.user_name, da.phone, da.email, da.company_name, da.company_address,
         da.email_verified, da.status, da.registered_at, da.verified_at, da.activated_at,
         da.trial_start, da.trial_expires_at, da.demo_survey_id, s.title AS demo_survey_title,
         sr.is_demo AS demo_user_flag,
         CASE WHEN da.trial_expires_at IS NULL THEN NULL
              ELSE GREATEST(0, CEIL(TIMESTAMPDIFF(SECOND, NOW(), da.trial_expires_at) / 86400)) END AS remaining_days,
         (SELECT COUNT(*)          FROM survey_submissions ss WHERE ss.user_id = da.staff_roster_id) AS survey_count,
         (SELECT MAX(ss.submitted_at) FROM survey_submissions ss WHERE ss.user_id = da.staff_roster_id) AS last_survey_at
    FROM demo_accounts da
    LEFT JOIN staff_roster sr ON sr.id = da.staff_roster_id
    LEFT JOIN surveys s ON s.id = da.demo_survey_id`;

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  const ctx = event?.requestContext?.authorizer || {};
  const body = parseBody(event);
  const adminId = Number(ctx.userId) || null;

  let db;
  try {
    if (!ctx.userId || ctx.isDemo === '1') throw new HttpError(403, 'Admin access only.');
    db = await getDbConnection();
    const [[role]] = await db.execute('SELECT name FROM roles WHERE id = ?', [Number(ctx.roleId)]);
    if (role?.name !== ADMIN_ROLE_NAME) throw new HttpError(403, 'Admin access only.');

    let result;
    switch (body.action) {
      case 'list': {
        await expireOverdue(db);
        const [rows] = await db.execute(`${LIST_SQL} ORDER BY da.registered_at DESC`);
        result = { data: rows };
        break;
      }
      case 'detail': {
        await expireOverdue(db);
        const [[row]] = await db.execute(`${LIST_SQL} WHERE da.id = ?`, [Number(body.id)]);
        if (!row) throw new HttpError(404, 'Demo account not found.');
        const [history] = await db.execute(
          `SELECT l.id, l.action, l.details, l.actor_type, l.actor_id, sr.name AS actor_name, l.ip_address, l.created_at
             FROM demo_audit_log l LEFT JOIN staff_roster sr ON sr.id = l.actor_id AND l.actor_type = 'admin'
            WHERE l.demo_account_id = ? ORDER BY l.created_at DESC, l.id DESC LIMIT 500`,
          [row.id]
        );
        // Surveys this demo user has submitted (full answers: /admin/submissions/:id).
        const [[acc]] = await db.execute('SELECT staff_roster_id FROM demo_accounts WHERE id = ?', [row.id]);
        let submissions = [];
        if (acc?.staff_roster_id) {
          [submissions] = await db.execute(
            `SELECT ss.id, ss.survey_id, COALESCE(NULLIF(s.short_title, ''), s.title) AS survey_title,
                    ss.status, ss.submitted_at, w.name AS ward_name, ss.location_text,
                    ss.ai_sentiment, ss.ai_summary,
                    (SELECT COUNT(*) FROM submission_answers a WHERE a.submission_id = ss.id) AS answer_count,
                    (SELECT GROUP_CONCAT(t.theme ORDER BY t.id SEPARATOR ', ') FROM submission_themes t WHERE t.submission_id = ss.id) AS themes
               FROM survey_submissions ss
               LEFT JOIN surveys s ON s.id = ss.survey_id
               LEFT JOIN wards   w ON w.id = ss.ward_id
              WHERE ss.user_id = ?
              ORDER BY ss.submitted_at DESC, ss.id DESC
              LIMIT 500`,
            [acc.staff_roster_id]
          );
        }
        result = { data: row, history, submissions };
        break;
      }
      case 'deactivate': {
        const acc = await getAccount(db, body.id);
        if (acc.status === 'pending') throw new HttpError(400, 'This account has not been verified yet.');
        if (acc.status === 'disabled') throw new HttpError(400, 'This account is already deactivated.');
        await db.execute(`UPDATE demo_accounts SET status = 'disabled' WHERE id = ?`, [acc.id]);
        if (acc.staff_roster_id) await db.execute('UPDATE staff_roster SET status = 1 WHERE id = ?', [acc.staff_roster_id]);
        await setCognitoEnabled(acc.email, false);
        await audit(db, acc.id, acc.email, 'deactivated', body.reason || null, adminId);
        result = { ok: true };
        break;
      }
      case 'activate': {
        const acc = await getAccount(db, body.id);
        if (acc.status === 'pending') throw new HttpError(400, 'This account has not verified its email yet.');
        if (acc.status === 'active') throw new HttpError(400, 'This account is already active.');
        const extend = body.extend_days ? parseInt(body.extend_days, 10) : 0;
        const [[t]] = await db.execute('SELECT (trial_expires_at < NOW()) AS is_over FROM demo_accounts WHERE id = ?', [acc.id]);
        if (t.is_over && !(extend >= 1 && extend <= 365)) {
          throw new HttpError(400, 'The trial has ended. Extend the trial (1–365 days) to reactivate this account.');
        }
        if (extend) {
          await db.execute(
            `UPDATE demo_accounts SET trial_expires_at = DATE_ADD(GREATEST(trial_expires_at, NOW()), INTERVAL ? DAY) WHERE id = ?`,
            [extend, acc.id]);
        }
        await db.execute(`UPDATE demo_accounts SET status = 'active' WHERE id = ?`, [acc.id]);
        if (acc.staff_roster_id) await db.execute('UPDATE staff_roster SET status = 0 WHERE id = ?', [acc.staff_roster_id]);
        await setCognitoEnabled(acc.email, true);
        await audit(db, acc.id, acc.email, 'activated', extend ? `Reactivated; trial extended ${extend} days.` : 'Reactivated.', adminId);
        result = { ok: true };
        break;
      }
      case 'extend': {
        const acc = await getAccount(db, body.id);
        const days = parseInt(body.days, 10);
        if (!(days >= 1 && days <= 365)) throw new HttpError(400, 'Enter between 1 and 365 days.');
        if (acc.status === 'pending' || !acc.trial_expires_at) throw new HttpError(400, 'This account has not been activated yet.');
        if (acc.status === 'disabled') throw new HttpError(400, 'Activate the account first, or use Activate with an extension.');
        await db.execute(
          `UPDATE demo_accounts
              SET trial_expires_at = DATE_ADD(GREATEST(trial_expires_at, NOW()), INTERVAL ? DAY),
                  status = 'active'
            WHERE id = ?`, [days, acc.id]);
        if (acc.status === 'expired' && acc.staff_roster_id) {
          await db.execute('UPDATE staff_roster SET status = 0 WHERE id = ?', [acc.staff_roster_id]);
        }
        const [[n]] = await db.execute('SELECT trial_expires_at FROM demo_accounts WHERE id = ?', [acc.id]);
        await audit(db, acc.id, acc.email, 'trial_extended', `+${days} days; now expires ${new Date(n.trial_expires_at).toISOString()}.`, adminId);
        result = { ok: true, trial_expires_at: n.trial_expires_at };
        break;
      }
      case 'getSettings': {
        const [rows] = await db.execute('SELECT setting_key, setting_value, updated_at FROM demo_settings');
        const s = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
        const [surveys] = await db.execute(`SELECT id, title, status FROM surveys WHERE status <> 'archived' ORDER BY title`);
        let blocked = [];
        try { blocked = JSON.parse(s.blocked_email_domains || '[]'); } catch { blocked = []; }
        result = {
          trial_days: parseInt(s.trial_days, 10) || 30,
          demo_survey_id: s.demo_survey_id ? Number(s.demo_survey_id) : null,
          blocked_email_domains: blocked,
          surveys,
        };
        break;
      }
      case 'saveSettings': {
        const trialDays = parseInt(body.trial_days, 10);
        if (!(trialDays >= 1 && trialDays <= 365)) throw new HttpError(400, 'Trial period must be between 1 and 365 days.');
        let surveyId = body.demo_survey_id === null || body.demo_survey_id === '' || body.demo_survey_id === undefined
          ? null : Number(body.demo_survey_id);
        if (surveyId !== null) {
          const [[s]] = await db.execute(`SELECT id FROM surveys WHERE id = ? AND status <> 'archived'`, [surveyId]);
          if (!s) throw new HttpError(400, 'Choose a survey that is not archived.');
        }
        const domains = [...new Set((Array.isArray(body.blocked_email_domains) ? body.blocked_email_domains : [])
          .map((d) => String(d).trim().toLowerCase().replace(/^@/, ''))
          .filter(Boolean))];
        const bad = domains.filter((d) => !DOMAIN_RE.test(d));
        if (bad.length) throw new HttpError(400, `Not a valid domain: ${bad.slice(0, 5).join(', ')}`);

        const [before] = await db.execute('SELECT setting_key, setting_value FROM demo_settings');
        const old = Object.fromEntries(before.map((r) => [r.setting_key, r.setting_value]));
        const upsert = 'INSERT INTO demo_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)';
        await db.execute(upsert, ['trial_days', String(trialDays), adminId]);
        await db.execute(upsert, ['demo_survey_id', surveyId === null ? '' : String(surveyId), adminId]);
        await db.execute(upsert, ['blocked_email_domains', JSON.stringify(domains), adminId]);

        const changes = [];
        if (old.trial_days !== String(trialDays)) changes.push(`trial_days ${old.trial_days} → ${trialDays}`);
        if ((old.demo_survey_id || '') !== (surveyId === null ? '' : String(surveyId))) changes.push(`demo_survey_id ${old.demo_survey_id || 'none'} → ${surveyId ?? 'none'}`);
        if (old.blocked_email_domains !== JSON.stringify(domains)) changes.push(`blocked domains: ${domains.length}`);
        if (changes.length) await audit(db, null, null, 'settings_changed', changes.join('; '), adminId);
        result = { ok: true };
        break;
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
    return { statusCode: 200, headers, body: JSON.stringify(result) };
  } catch (err) {
    if (err instanceof HttpError) return { statusCode: err.statusCode, headers, body: JSON.stringify({ message: err.message }) };
    console.error('WCDemoAdmin error:', err);
    return { statusCode: 500, headers, body: JSON.stringify({ message: 'Something went wrong. Please try again.' }) };
  } finally {
    if (db) await db.end();
  }
};
