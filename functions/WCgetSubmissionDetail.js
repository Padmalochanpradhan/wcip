const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCgetSubmissionDetail-prod
  Input:  { id: number }
  Output: { data: SurveySubmission }

  Returns a single submission by id, with survey title and ward name.

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  const id = body?.id;
  if (!id) {
    const e = new Error('id is required');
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
       ss.reviewed_at,
       ss.reviewed_by,
       ss.created_at,
       ss.updated_at,
       s.title  AS survey_title,
       w.name   AS ward_name
     FROM survey_submissions ss
     LEFT JOIN surveys s ON s.id = ss.survey_id
     LEFT JOIN wards   w ON w.id = ss.ward_id
     WHERE ss.id = ?
     LIMIT 1`,
    [id]
  );

  if (!rows.length) {
    const e = new Error('Submission not found');
    e.statusCode = 404;
    throw e;
  }

  return { data: rows[0] };
});
