const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCLoginSuccessReset-prod

  Called by Angular immediately after a successful Cognito authentication,
  BEFORE calling WCAuthentication. Clears the failed-attempt counter and
  any existing lockout so a previously-locked user who was manually re-enabled
  by an admin can log in cleanly.

  Input:  { username }  — email address
  Output: { statusCode, message }

  Safe to call even if no row exists for the user (UPDATE affects 0 rows).

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  const { username } = body;
  if (!username) {
    const e = new Error('username is required');
    e.statusCode = 400;
    throw e;
  }

  await db.execute(
    `UPDATE USER_LOGIN_ATTEMPTS
        SET FAILED_ATTEMPTS = 0,
            LOCKED          = 0,
            LOCKED_AT       = NULL,
            WINDOW_START_AT = NOW(),
            UPDATED_AT      = NOW()
      WHERE USERNAME = ?`,
    [username]
  );

  return { message: 'Login counters reset successfully' };
});
