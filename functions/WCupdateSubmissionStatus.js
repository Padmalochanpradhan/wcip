const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCupdateSubmissionStatus-prod
  Input:  { id: number, status: 'submitted' | 'flagged' | 'reviewed' | 'draft' }
  Output: { success: true }

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.
*/

const VALID_STATUSES = ['submitted', 'flagged', 'reviewed', 'draft'];

exports.handler = wrapHandler(async (body, db) => {
  const { id, status } = body ?? {};

  if (!id || !status) {
    const e = new Error('id and status are required');
    e.statusCode = 400;
    throw e;
  }

  if (!VALID_STATUSES.includes(status)) {
    const e = new Error(`status must be one of: ${VALID_STATUSES.join(', ')}`);
    e.statusCode = 400;
    throw e;
  }

  const [result] = await db.execute(
    'UPDATE survey_submissions SET status = ? WHERE id = ?',
    [status, id]
  );

  if (result.affectedRows === 0) {
    const e = new Error('Submission not found');
    e.statusCode = 404;
    throw e;
  }

  return { success: true, id, status };
});
