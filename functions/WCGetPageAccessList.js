/**
 * Lambda: WCGetPageAccessList-prod
 *
 * Returns all data needed by the Page Access admin page in one call:
 *   list     — every ROLE_PAGE_ACCESS row joined with PAGES and roles (the table rows)
 *   roles    — all roles for the Add/Edit dialog role dropdown
 *   pagelist — all PAGES for the Add/Edit dialog page dropdown
 *
 * Input:  {} (no parameters required)
 * Output: { statusCode, list, roles, pagelist }
 *
 * Note — Non-proxy API Gateway: data is returned at the top level,
 * not nested under a body string. Angular reads res.list, res.roles, res.pagelist.
 *
 * All three queries run in parallel via Promise.all for performance.
 *
 * DB connection comes from the shared `wcip-common` Lambda Layer module
 * (functions/wcip-common-layer) — this function needs that Layer attached
 * (DB_SECRET_ID env var set to the prod secret), replacing the old
 * /opt/config.json layer. Response shape is unchanged.
 */

const { getDbConnection, corsHeaders } = require('wcip-common');

exports.handler = async (event) => {
  const CORS = corsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  let db;
  try {
    db = await getDbConnection();

    // Run all three lookups in parallel — they are independent queries
    const [[list], [roles], [pagelist]] = await Promise.all([
      db.execute(
        `SELECT rpa.id, rpa.role_id, rpa.page_id, rpa.status, rpa.added_on,
                r.name  AS role_name,
                p.page_name
           FROM ROLE_PAGE_ACCESS rpa
           JOIN roles r ON r.id  = rpa.role_id
           JOIN PAGES p ON p.id  = rpa.page_id
          ORDER BY r.name, p.page_name`
      ),
      db.execute(
        `SELECT id AS ID, name AS ROLE_NAME FROM roles ORDER BY name`
      ),
      db.execute(
        `SELECT id, page_name FROM PAGES ORDER BY page_name`
      )
    ]);

    // Lambda proxy integration requires `body` to be a string — API Gateway
    // rejects any other shape as a malformed response (502).
    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({ list, roles, pagelist })
    };
  } catch (err) {
    console.error('WCGetPageAccessList error:', err);
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: err.message }) };
  } finally {
    if (db) await db.end();
  }
};
