const https = require('https');
const http  = require('http');
const { corsHeaders, parseBody } = require('wcip-common');

/*
  Lambda: WCdataProxy-prod
  Input:  { url: string }   — any public HTTPS/HTTP URL
  Output: the parsed JSON response from that URL

  Acts as a server-side proxy so the browser never hits
  external APIs directly (avoids CORS issues).
  Only call public, read-only URLs through this proxy.

  No DB access, so this only pulls the shared CORS/body-parsing helpers from
  the `wcip-common` Lambda Layer module (functions/wcip-common-layer) —
  not the full wrapHandler, since the upstream-failure response below needs
  a `detail` field alongside `error` that the generic wrapper's error shape
  doesn't carry.
*/

function fetchUrl(rawUrl) {
  return new Promise((resolve, reject) => {
    const parsed  = new URL(rawUrl);
    const client  = parsed.protocol === 'https:' ? https : http;
    const options = {
      hostname: parsed.hostname,
      path:     parsed.pathname + parsed.search,
      method:   'GET',
      headers:  { 'Accept': 'application/json', 'User-Agent': 'WCIP-DataProxy/1.0' }
    };

    const req = client.request(options, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, data: JSON.parse(raw) });
        } catch {
          resolve({ statusCode: res.statusCode, data: raw });
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(25000, () => { req.destroy(); reject(new Error('Request timed out')); });
    req.end();
  });
}

exports.handler = async (event) => {
  const CORS = corsHeaders(event);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  const body = parseBody(event);

  const { url } = body;
  if (!url) {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: 'url is required' }) };
  }

  // Safety: only allow HTTPS public endpoints
  if (!url.startsWith('https://')) {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: 'Only HTTPS URLs are allowed' }) };
  }

  try {
    const { statusCode, data } = await fetchUrl(url);

    if (statusCode !== 200) {
      return {
        statusCode: 502,
        headers: CORS,
        body: JSON.stringify({ error: `Upstream returned ${statusCode}`, detail: data })
      };
    }

    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify(data)
    };
  } catch (err) {
    console.error('WCdataProxy error:', err.message);
    return {
      statusCode: 500,
      headers: CORS,
      body: JSON.stringify({ error: err.message })
    };
  }
};
