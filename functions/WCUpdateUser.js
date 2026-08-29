const crypto = require('crypto');
const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCUpdateUser-prod
  Input:  { ID, FistName, LastName, Password?, role_id, member_status }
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
  const { ID, FistName, LastName, Password, role_id, member_status } = body;

  if (!ID || !FistName || !LastName) {
    const e = new Error('Missing required fields: ID, FistName, LastName');
    e.statusCode = 400;
    throw e;
  }

  const name = `${FistName.trim()} ${LastName.trim()}`;
  const now  = new Date().toISOString().slice(0, 19).replace('T', ' ');

  const fields = ['name = ?', 'role_id = ?', 'status = ?'];
  const values = [name, role_id ?? null, member_status ?? 0];

  if (Password) {
    const hash = await hashPassword(Password);
    fields.push('password_hash = ?', 'password_updated_on = ?');
    values.push(hash, now);
  }

  values.push(ID);

  await db.execute(
    `UPDATE staff_roster SET ${fields.join(', ')} WHERE id = ?`,
    values
  );

  return { message: 'User updated successfully' };
});
