const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCUserslist-prod

  Returns all staff users with their roles and lockout status for the
  Manage Users admin page.

  Input:  {} (no parameters required)
  Output: { statusCode, body: JSON.stringify({ data, roles, departments }) }
    data        — staff_roster rows with lockout fields joined in
    roles       — all roles for the Add/Edit user dialog dropdown
    departments — always [] (not used in WC, kept for API compatibility)

  Lockout fields (is_locked, failed_login_attempts) come from USER_LOGIN_ATTEMPTS
  via LEFT JOIN — both default to 0 if no attempt row exists yet for the user.

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  // Aliases (ID, FistName, EmailID, ROLE_NAME) must match Angular's user model
  const [users] = await db.execute(
    `SELECT
       sr.id                                        AS ID,
       sr.name,
       SUBSTRING_INDEX(sr.name, ' ', 1)             AS FistName,
       SUBSTRING_INDEX(sr.name, ' ', -1)            AS LastName,
       sr.email                                     AS EmailID,
       sr.email,
       sr.role_id,
       sr.role_id                                   AS roleId,
       sr.cognito_username,
       sr.status                                    AS member_status,
       COALESCE(ula.LOCKED, 0)                      AS is_locked,
       COALESCE(ula.FAILED_ATTEMPTS, 0)             AS failed_login_attempts,
       sr.added_on,
       r.name                                       AS ROLE_NAME
     FROM staff_roster sr
     LEFT JOIN roles r ON r.id = sr.role_id
     LEFT JOIN USER_LOGIN_ATTEMPTS ula ON ula.USERNAME = sr.email
     WHERE sr.is_demo = 0   -- demo accounts are managed on the Demo users page
     ORDER BY sr.name`
  );

  const [roles] = await db.execute(
    `SELECT id AS ID, name AS ROLE_NAME FROM roles WHERE name <> 'Demo User' ORDER BY name`
  );

  return { data: users, roles, departments: [] };
});
