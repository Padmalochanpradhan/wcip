const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCgetSurveys-prod
  Input:  {}
  Output: { data: Survey[] }

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  const [rows] = await db.execute(`
    SELECT
      s.id,
      s.title,
      s.short_title,
      s.slug,
      s.description,
      s.icon,
      s.survey_type,
      s.daily_prompt,
      s.status,
      s.location_id,
      l.name        AS location_name,
      l.address     AS location_address,
      l.location_type,
      l.ward_id     AS location_ward_id,
      w.name        AS location_ward_name
    FROM surveys s
    LEFT JOIN locations l ON l.id = s.location_id
    LEFT JOIN wards     w ON w.id = l.ward_id
    ORDER BY s.id ASC
  `);

  return { data: rows };
});
