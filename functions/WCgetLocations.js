const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCgetLocations-prod
  Input:  {} (optional: ward_id to filter by ward)
  Output: { data: Location[] }

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached, same as it needed the mysql2/
  Secrets-Manager layer before.
*/

exports.handler = wrapHandler(async (body, db) => {
  let sql = `
    SELECT
      l.id,
      l.name,
      l.address,
      l.ward_id,
      l.location_type,
      l.latitude,
      l.longitude,
      l.client_id,
      w.name AS ward_name
    FROM locations l
    LEFT JOIN wards w ON w.id = l.ward_id
    WHERE l.is_active = 1
  `;
  const params = [];

  if (body.ward_id) {
    sql += ' AND l.ward_id = ?';
    params.push(body.ward_id);
  }

  sql += ' ORDER BY l.name ASC';

  const [rows] = await db.execute(sql, params);

  return { data: rows };
});
