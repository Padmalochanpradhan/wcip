const { wrapHandler } = require('wcip-common');

/*
  Lambda: prismGetUserByEmail-prod
  Input:  { username: string }   (username = email address)
  Output: { data: [] }           (not found — safe to create)
          { data: [row] }        (found — email already exists)

  Used by the Add User dialog to prevent duplicate accounts.

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  const email = body?.username;
  if (!email) {
    const e = new Error('username (email) is required');
    e.statusCode = 400;
    throw e;
  }

  const [rows] = await db.execute(
    `SELECT id AS ID, name, email
     FROM staff_roster
     WHERE email = ?
     LIMIT 1`,
    [email]
  );

  return { data: rows };
});
