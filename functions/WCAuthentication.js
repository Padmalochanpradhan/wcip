/**
 * Lambda: WCAuthentication-prod / WCAuthentication-dev
 *
 * Authenticates a WC staff user against the MySQL staff_roster table.
 *
 * Input:  { username, password }
 * Output: { statusCode, data: JSON.stringify([user]), pageAccess: [{role_id, page_name}] }
 *
 * API Gateway integration type is NOT assumed to be identical across
 * environments (confirmed: -dev is Lambda proxy integration; -prod was
 * originally set up as non-proxy). Either way, the response fields
 * (data, pageAccess) are returned at the TOP LEVEL, not nested under a body
 * string — Lambda proxy integration passes the returned object straight
 * through as JSON with no reshaping, so this works for both integration
 * types. Angular reads: res.data (JSON string of user array) and
 * res.pageAccess (array).
 *
 * Auth checks are ordered deliberately:
 *   1. DB lockout flag  — fastest rejection, no password work needed
 *   2. Account status   — inactive accounts are blocked before hashing
 *   3. scrypt password  — expensive, so done last
 *
 * Password hash format: "scrypt:{salt}:{hex64}"
 * Password policy: expires after 30 days; warns for 5 days before expiry.
 *
 * DB config, CORS headers, and body parsing come from the shared
 * `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
 * function needs that Layer attached (DB_SECRET_ID env var set to the
 * correct secret for this environment), replacing the old /opt/config.json
 * layer. CORS headers are now returned explicitly on every response path
 * (previously this function returned none at all, relying entirely on
 * whatever default API Gateway CORS config existed) — needed because Lambda
 * proxy integration does not inject CORS headers automatically the way a
 * non-proxy integration's method response mapping can.
 */

const crypto = require('crypto');
const { getDbConnection, corsHeaders } = require('wcip-common');

const EXPIRY_DAYS  = 30;
const WARNING_DAYS = 5;

/**
 * Verifies a plain-text password against a stored scrypt hash.
 * Resolves false for any malformed hash rather than throwing.
 */
function verifyPassword(password, storedHash) {
  return new Promise((resolve, reject) => {
    const parts = storedHash ? storedHash.split(':') : [];
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      return resolve(false);
    }
    const [, salt, expected] = parts;
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key.toString('hex') === expected);
    });
  });
}

/**
 * Returns password expiry fields based on the last update timestamp.
 * A null timestamp is treated as an already-expired password.
 */
function getPasswordFields(passwordUpdatedOn) {
  if (!passwordUpdatedOn) {
    return {
      password_age_days:       999,
      is_password_expired:     1,
      password_expiry_warning: 0,
      password_message:        'Your password has expired. Please reset your password.'
    };
  }

  const age      = Math.floor((Date.now() - new Date(passwordUpdatedOn).getTime()) / 86_400_000);
  const daysLeft = EXPIRY_DAYS - age;

  if (age >= EXPIRY_DAYS) {
    return {
      password_age_days:       age,
      is_password_expired:     1,
      password_expiry_warning: 0,
      password_message:        'Your password has expired. Please reset your password.'
    };
  }

  if (daysLeft <= WARNING_DAYS) {
    return {
      password_age_days:       age,
      is_password_expired:     0,
      password_expiry_warning: 1,
      password_message:        `Your password will expire in ${daysLeft} day(s). Please update it soon.`
    };
  }

  return {
    password_age_days:       age,
    is_password_expired:     0,
    password_expiry_warning: 0,
    password_message:        ''
  };
}

exports.handler = async (event) => {
  const CORS = corsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  // Support both non-proxy integration (event IS the parsed body — the prod
  // setup this function was originally written for) and Lambda proxy
  // integration (event.body is a JSON string) — the -dev API Gateway route
  // may not be configured identically to -prod's.
  let body;
  try {
    if (typeof event.body === 'string')                    body = JSON.parse(event.body);
    else if (event.body && typeof event.body === 'object') body = event.body;
    else                                                   body = event;
  } catch {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ message: 'Invalid JSON' }) };
  }

  const { username, password } = body;

  if (!username || !password) {
    return {
      statusCode: 400,
      headers: CORS,
      body: JSON.stringify({ message: 'Username and password are required.' })
    };
  }

  let connection;
  try {
    connection = await getDbConnection();

    // Fetch user with lockout status and role name in a single query.
    // Aliases (ID, FistName, EmailID, ROLE_NAME) must match Angular's user model exactly.
    const [rows] = await connection.execute(
      `SELECT sr.id                                    AS ID,
              sr.role_id,
              sr.cognito_username,
              sr.name,
              SUBSTRING_INDEX(sr.name, ' ', 1)         AS FistName,
              SUBSTRING_INDEX(sr.name, ' ', -1)        AS LastName,
              sr.email,
              sr.email                                 AS EmailID,
              sr.status,
              sr.password_hash,
              sr.password_updated_on,
              COALESCE(ula.LOCKED, 0)                  AS is_locked,
              r.name                                   AS ROLE_NAME
         FROM staff_roster sr
         LEFT JOIN roles r ON r.id = sr.role_id
         LEFT JOIN USER_LOGIN_ATTEMPTS ula ON ula.USERNAME = sr.email
        WHERE sr.email = ?
        LIMIT 1`,
      [username]
    );

    if (rows.length === 0) {
      return {
        statusCode: 401,
        headers: CORS,
        body: JSON.stringify({ message: 'Invalid login credentials.' })
      };
    }

    const user = rows[0];

    // Check DB lockout FIRST — Cognito may also be disabled, but this is
    // the definitive source of truth and avoids unnecessary password work.
    if (user.is_locked) {
      return {
        statusCode: 403,
        headers: CORS,
        body: JSON.stringify({ message: 'Account is locked due to multiple failed login attempts. Please contact the administrator.' })
      };
    }

    if (user.status !== 0) {
      return {
        statusCode: 403,
        headers: CORS,
        body: JSON.stringify({ message: 'Account is inactive or disabled.' })
      };
    }

    // scrypt is intentionally slow — only call after cheaper checks pass.
    const passwordValid = await verifyPassword(password, user.password_hash);
    if (!passwordValid) {
      return {
        statusCode: 401,
        headers: CORS,
        body: JSON.stringify({ message: 'Invalid login credentials.' })
      };
    }

    // Only fetch pages where status = 0 (Active). Inactive rules are ignored.
    const [pageAccessRows] = await connection.execute(
      `SELECT rpa.role_id, p.page_name
         FROM ROLE_PAGE_ACCESS rpa
         JOIN PAGES p ON p.id = rpa.page_id
        WHERE rpa.role_id = ? AND rpa.status = 0`,
      [user.role_id]
    );

    // Strip sensitive fields before returning to the client.
    const { password_hash, password_updated_on, ...safeUser } = user;
    const expiryFields = getPasswordFields(password_updated_on);

    // Lambda proxy integration requires `body` to be a string — API Gateway
    // rejects any other shape as a malformed response (502). `data` stays a
    // JSON-stringified string inside body (Angular expects to JSON.parse it
    // a second time), pageAccess stays a plain array.
    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({
        data: JSON.stringify([{ ...safeUser, ...expiryFields }]),
        pageAccess: pageAccessRows
      })
    };

  } catch (err) {
    console.error('WCAuthentication error:', err);
    return {
      statusCode: 500,
      headers: CORS,
      body: JSON.stringify({ message: 'Internal Server Error', error: err.message })
    };
  } finally {
    if (connection) await connection.end();
  }
};
