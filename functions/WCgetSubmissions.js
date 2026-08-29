const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCgetSubmissions-prod
  Input:  { user_id: number }
  Output: { data: SurveySubmission[] }

  Returns all submissions for a user, newest first,
  with survey title and ward name resolved via JOIN.

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  const userId = body?.user_id;
  if (!userId) {
    const e = new Error('user_id is required');
    e.statusCode = 400;
    throw e;
  }

  const [rows] = await db.execute(
    `SELECT
       ss.id,
       ss.survey_id,
       ss.user_id,
       ss.ward_id,
       ss.location_text,
       ss.latitude,
       ss.longitude,
       ss.status,
       ss.ai_analysis,
       ss.submitted_at,
       ss.created_at,
       s.title  AS survey_title,
       w.name   AS ward_name
     FROM survey_submissions ss
     LEFT JOIN surveys s ON s.id = ss.survey_id
     LEFT JOIN wards   w ON w.id = ss.ward_id
     WHERE ss.user_id = ?
     ORDER BY ss.submitted_at DESC`,
    [userId]
  );

  return { data: rows };
});
