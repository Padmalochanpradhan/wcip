const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCgetAllSubmissions-prod
  Input:  {} (no filter — admin only)
  Output: { data: SurveySubmission[] }

  Returns ALL submissions newest-first, with survey title,
  ward name, and staff name resolved via JOIN.

  survey_title resolves to the survey's short_title when the admin has
  set one (Overview/Ward Breakdown/Submissions are dense views with no
  room for long titles like "Narrative Field Input"), falling back to
  the full title otherwise. This is admin-only — WCgetSubmissions.js and
  WCgetSubmissionDetail.js (field-facing) always return the full title.

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

exports.handler = wrapHandler(async (body, db) => {
  const [rows] = await db.execute(
    `SELECT
       ss.id,
       ss.survey_id,
       ss.user_id,
       ss.ward_id,
       ss.location_text,
       ss.status,
       ss.ai_analysis,
       ss.submitted_at,
       ss.created_at,
       COALESCE(NULLIF(s.short_title, ''), s.title) AS survey_title,
       w.name    AS ward_name,
       u.name  AS staff_name,
       u.email AS staff_email
     FROM survey_submissions ss
     LEFT JOIN surveys      s  ON s.id  = ss.survey_id
     LEFT JOIN wards        w  ON w.id  = ss.ward_id
     LEFT JOIN staff_roster u  ON u.id  = ss.user_id
     WHERE COALESCE(u.is_demo, 0) = 0   -- demo accounts' submissions aren't real field data
     ORDER BY ss.submitted_at DESC`
  );

  return { data: rows };
});
