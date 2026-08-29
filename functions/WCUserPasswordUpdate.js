const crypto = require('crypto');
const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCUserPasswordUpdate-prod
  Input:  { ID, Password }
  Updates password_hash and password_updated_on in staff_roster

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
  const { ID, Password } = body;

  if (!ID || !Password) {
    const e = new Error('ID and Password are required');
    e.statusCode = 400;
    throw e;
  }

  const hash = await hashPassword(Password);
  const now  = new Date().toISOString().slice(0, 19).replace('T', ' ');

  await db.execute(
    `UPDATE staff_roster SET password_hash = ?, password_updated_on = ? WHERE id = ?`,
    [hash, now, ID]
  );

  return { message: 'Password updated successfully' };
});
