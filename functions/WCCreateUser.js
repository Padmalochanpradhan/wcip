const crypto = require('crypto'); // built-in — no layer needed
const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCCreateUser-prod
  Input:  { FistName, LastName, EmailID, Password, role_id, member_status, cognito_username }
  Table:  staff_roster

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(`scrypt:${salt}:${key.toString('hex')}`);
    });
  });
}

exports.handler = wrapHandler(async (body, db) => {
  const { FistName, LastName, EmailID, Password, role_id, member_status, cognito_username } = body;

  if (!FistName || !LastName || !EmailID || !Password) {
    const e = new Error('Missing required fields: FistName, LastName, EmailID, Password');
    e.statusCode = 400;
    throw e;
  }

  const passwordHash = await hashPassword(Password);
  const name         = `${FistName.trim()} ${LastName.trim()}`;
  const now          = new Date().toISOString().slice(0, 19).replace('T', ' ');

  const [result] = await db.execute(
    `INSERT INTO staff_roster
       (role_id, cognito_username, name, email, password_hash, status, added_on, password_updated_on)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      role_id        ?? null,
      cognito_username ?? null,
      name,
      EmailID.trim().toLowerCase(),
      passwordHash,
      member_status  ?? 0,
      now,
      now
    ]
  );

  return { message: 'User created successfully', id: result.insertId };
});
