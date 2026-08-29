const { getDbConnection } = require('wcip-common');

/*
  Lambda: WCgetFieldPromptAnswers-prod
  Input:  { user_id }
  Output: { statusCode, data, pageAccess }

  Returns one staff member's full "Today's field prompt" answer history
  (all dates, newest first), each row joined to its ward name. The caller
  decides how much of it to show (e.g. group by day) — this endpoint just
  returns everything for that user, capped at 200 rows.

  DB connection comes from the shared `wcip-common` Lambda Layer module
  (functions/wcip-common-layer) — this function needs that Layer attached
  (DB_SECRET_ID env var set to the prod secret). Response shape (non-proxy,
  top-level fields) is unchanged.
*/

exports.handler = async (event) => {
  const { user_id } = event;
  const userId = Number(user_id);

  if (!userId || !Number.isInteger(userId)) {
    return { statusCode: 400, data: JSON.stringify({ error: 'user_id is required.' }) };
  }

  let connection;
  try {
    connection = await getDbConnection();

    const [rows] = await connection.execute(
      `SELECT fpa.id, fpa.location_text, fpa.prompt_text, fpa.answer_text,
              fpa.submitted_at, w.name AS ward_name
       FROM field_prompt_answers fpa
       JOIN wards w ON w.id = fpa.ward_id
       WHERE fpa.user_id = ?
       ORDER BY fpa.submitted_at DESC
       LIMIT 200`,
      [userId]
    );

    return { statusCode: 200, data: JSON.stringify(rows), pageAccess: [] };
  } catch (err) {
    console.error(err);
    return { statusCode: 500, data: JSON.stringify({ error: err.message }) };
  } finally {
    if (connection) await connection.end();
  }
};
