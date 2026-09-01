const { getDbConnection, corsHeaders } = require('wcip-common');

/*
  Lambda: WCMultipleinsert-prod

  DB connection comes from the shared `wcip-common` Lambda Layer module
  (functions/wcip-common-layer) — this function needs that Layer attached
  (DB_SECRET_ID env var set to the prod secret). Response shape (non-proxy,
  top-level fields) is unchanged.
*/

function isValidName(name) {
  return /^[a-zA-Z0-9_]+$/.test(name);
}

// col is passed so ai_analysis (trusted internal JSON) and free-form
// text/AI-prose columns skip string-pattern checks — all can legitimately
// contain words like "insert"/"delete" or a stray "--"
const FREE_TEXT_COLUMNS = new Set([
  'ai_analysis', 'answer_text', 'ai_sentiment_note', 'ai_summary', 'ai_summary_original', 'prompt_text',
]);
function isSafeValue(value, col) {
  if (FREE_TEXT_COLUMNS.has(col)) return true;
  if (typeof value !== 'string') return true;

  const blacklist = [
    /xp_/i,
    /sleep\s*\(/i,
    /pg_sleep/i,
    /waitfor\s+delay/i,
    /select\s+/i,
    /drop\s+/i,
    /insert\s+/i,
    /delete\s+/i,
    /--/,
    /;/,
    /\bexec\b/i,
    /<script/i,
    /<\/script>/i,
    /\.\.\//,
    /oastify/i,
    /nslookup/i,
    /ping\s/i,
  ];

  return !blacklist.some((regex) => regex.test(value));
}

function chunkArray(array, size) {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

exports.handler = async (event) => {
  const CORS = corsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  // Support both non-proxy integration (event IS the parsed body) and Lambda
  // proxy integration (event.body is a JSON string) — the -dev API Gateway
  // route may not be configured identically to -prod's.
  let body;
  try {
    if (typeof event.body === 'string')                    body = JSON.parse(event.body);
    else if (event.body && typeof event.body === 'object') body = event.body;
    else                                                   body = event;
  } catch {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ message: 'Invalid JSON' }) };
  }

  const { table_name, insertDataArray } = body;

  if (!Array.isArray(insertDataArray) || insertDataArray.length === 0) {
    return {
      statusCode: 400,
      headers: CORS,
      body: JSON.stringify({ message: 'insertDataArray must be a non-empty array.' }),
    };
  }

  if (!isValidName(table_name)) {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ message: 'Invalid table name.' }) };
  }

  let connection;
  try {
    connection = await getDbConnection();

    const columns = Object.keys(insertDataArray[0]).filter((col) =>
      isValidName(col)
    );
    if (columns.length === 0) {
      return { statusCode: 400, headers: CORS, body: JSON.stringify({ message: 'No valid columns provided.' }) };
    }

    // MySQL supports up to 65,535 placeholders per query
    const MAX_BATCH_ROWS = Math.max(1, Math.floor(60000 / columns.length));
    const batches = chunkArray(insertDataArray, MAX_BATCH_ROWS);

    let allInsertedIds = [];

    for (const batch of batches) {
      for (const row of batch) {
        for (const col of columns) {
          if (!isSafeValue(row[col], col)) {
            throw new Error(`Unsafe input detected in column: ${col}`);
          }
        }
      }

      const fields = columns.map((col) => `\`${col}\``).join(', ');
      const rowPlaceholder = `(${columns.map(() => '?').join(', ')})`;
      const allPlaceholders = batch.map(() => rowPlaceholder).join(', ');
      const flatValues = batch.flatMap((row) =>
        columns.map((col) => row[col])
      );

      const sql = `INSERT INTO \`${table_name}\` (${fields}) VALUES ${allPlaceholders}`;
      const [result] = await connection.execute(sql, flatValues);

      const firstId = result.insertId;
      for (let i = 0; i < result.affectedRows; i++) {
        allInsertedIds.push(firstId + i);
      }
    }

    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({
        message: 'Insert completed successfully',
        totalInserted: allInsertedIds.length,
        insertedIds: allInsertedIds.length > 0 ? Math.max(...allInsertedIds) : null,
        batchesProcessed: batches.length,
      }),
    };
  } catch (err) {
    console.error('WCMultipleinsert error:', err);
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ message: 'Internal Server Error' }) };
  } finally {
    if (connection) await connection.end();
  }
};
