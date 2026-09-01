const { getDbConnection, corsHeaders } = require('wcip-common');

/*
  Lambda: WCgetAllFieldPromptAnswers-prod
  Input:  {} (no filter — admin-wide view, same shape as WCgetAllSubmissions)
  Output: { statusCode, data, pageAccess }

  Admin-facing counterpart to WCgetFieldPromptAnswers (which is scoped to
  one staff member's own answers on Field Home). Returns every "Today's
  field prompt" answer across all staff, newest first, joined to ward name
  and staff name so the admin view doesn't need a second round trip.

  DB connection comes from the shared `wcip-common` Lambda Layer module
  (functions/wcip-common-layer) — this function needs that Layer attached
  (DB_SECRET_ID env var set to the prod secret). Response shape (non-proxy,
  top-level fields) is unchanged.
*/

exports.handler = async (event) => {
  const CORS = corsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  let connection;
  try {
    connection = await getDbConnection();

    const [rows] = await connection.execute(
      `SELECT fpa.id, fpa.location_text, fpa.prompt_text, fpa.answer_text,
              fpa.submitted_at, w.name AS ward_name,
              sr.name AS staff_name
       FROM field_prompt_answers fpa
       JOIN wards w ON w.id = fpa.ward_id
       JOIN staff_roster sr ON sr.id = fpa.user_id
       ORDER BY fpa.submitted_at DESC
       LIMIT 500`
    );

    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({ data: JSON.stringify(rows), pageAccess: [] })
    };
  } catch (err) {
    console.error(err);
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ data: JSON.stringify({ error: err.message }) }) };
  } finally {
    if (connection) await connection.end();
  }
};
