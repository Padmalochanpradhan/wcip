/**
 * Lambda: WCApiAuthorizer-dev / WCApiAuthorizer-prod
 * API Gateway TOKEN authorizer (identity source: Authorization header).
 *
 * Every protected API route goes through this before its Lambda runs:
 *   1. Verifies the Cognito ID token (RS256 signature against the pool's
 *      JWKS, issuer, audience = app client, token_use = id, expiry).
 *   2. Looks the caller up in staff_roster by the token's email. A Cognito
 *      user with no staff_roster row (e.g. someone who self-signed-up
 *      straight against Cognito) is denied.
 *   3. Staff (is_demo = 0, status = 0) → allowed on every route.
 *      Demo users → allowed ONLY on the routes in DEMO_ROUTES, and only while
 *      their demo account is active and the trial has not expired. An expired
 *      trial is marked 'expired' here (lazy expiry) and audited.
 *
 * The returned policy is cached by API Gateway per token (authorizer TTL), so
 * it lists every resource the caller may reach, not just the one requested.
 * Context passed to the backend (event.requestContext.authorizer):
 *   userId, roleId, email, isDemo ('0'/'1'), demoAccountId
 * Deny reasons are passed as context.denyReason; the API's ACCESS_DENIED
 * gateway response renders it as {"message": "..."}.
 *
 * Env:
 *   COGNITO_USER_POOL_ID   e.g. us-east-1_hMpWxXcuV
 *   COGNITO_CLIENT_ID      app client id the frontend logs in with
 *   DB_SECRET_ID           Secrets Manager id of this environment's DB secret
 * Layer: wcip-common (getDbConnection)
 */

const https = require('https');
const crypto = require('crypto');
const { getDbConnection } = require('wcip-common');

const REGION = process.env.AWS_REGION || 'us-east-1';
const POOL_ID = process.env.COGNITO_USER_POOL_ID;
const CLIENT_ID = process.env.COGNITO_CLIENT_ID;
const ISSUER = `https://cognito-idp.${REGION}.amazonaws.com/${POOL_ID}`;

// Routes (Lambda names without the -<stage> suffix) a demo user may call.
const DEMO_ROUTES = [
  'WCDemoPortal',          // demo profile, demo survey, demo submit
  'WCAuthentication',      // app login step after Cognito
  'WCLoginSuccessReset',   // app login step after Cognito
  'WCgetWards',            // reference data used by the survey form
  'WCfieldAnalysis',       // AI analysis step of the survey form
];

let jwksCache = null;
let jwksFetchedAt = 0;

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function getSigningKey(kid) {
  const stale = Date.now() - jwksFetchedAt > 6 * 60 * 60 * 1000;
  if (!jwksCache || stale || !jwksCache.keys.find((k) => k.kid === kid)) {
    jwksCache = await fetchJson(`${ISSUER}/.well-known/jwks.json`);
    jwksFetchedAt = Date.now();
  }
  const jwk = jwksCache.keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error('Unknown signing key');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

async function verifyIdToken(token) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = b64urlJson(parts[0]);
  const claims = b64urlJson(parts[1]);
  if (header.alg !== 'RS256') throw new Error('Unexpected alg');

  const key = await getSigningKey(header.kid);
  const ok = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    key,
    Buffer.from(parts[2], 'base64url')
  );
  if (!ok) throw new Error('Bad signature');

  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== ISSUER) throw new Error('Wrong issuer');
  if (claims.token_use !== 'id') throw new Error('Not an ID token');
  if (claims.aud !== CLIENT_ID) throw new Error('Wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp < now) throw new Error('Token expired');
  if (!claims.email) throw new Error('No email claim');
  return claims;
}

// methodArn: arn:aws:execute-api:{region}:{acct}:{apiId}/{stage}/{METHOD}/{resource}
// (the apiId is the tail of the first '/'-separated segment)
function arnBase(methodArn) {
  const [apiArn, stage] = methodArn.split('/');
  return { base: `${apiArn}/${stage}`, stage };
}

function policy(effect, resources, context) {
  return {
    principalId: context.userId || 'anonymous',
    policyDocument: {
      Version: '2012-10-17',
      Statement: [{ Action: 'execute-api:Invoke', Effect: effect, Resource: resources }],
    },
    context,
  };
}

function deny(methodArn, reason) {
  const { base } = arnBase(methodArn);
  return policy('Deny', [`${base}/*/*`], { denyReason: reason });
}

exports.handler = async (event) => {
  const raw = (event.authorizationToken || '').replace(/^Bearer\s+/i, '').trim();
  if (!raw) throw new Error('Unauthorized'); // → 401

  let claims;
  try {
    claims = await verifyIdToken(raw);
  } catch (err) {
    console.warn('Token rejected:', err.message);
    throw new Error('Unauthorized'); // → 401, frontend refreshes the token and retries once
  }

  const email = String(claims.email).toLowerCase();
  let db;
  try {
    db = await getDbConnection();
    const [rows] = await db.execute(
      `SELECT sr.id, sr.role_id, sr.status, sr.is_demo,
              da.id AS demo_id, da.status AS demo_status, da.trial_expires_at,
              (da.trial_expires_at IS NOT NULL AND da.trial_expires_at < NOW()) AS trial_over
         FROM staff_roster sr
         LEFT JOIN demo_accounts da ON da.staff_roster_id = sr.id
        WHERE LOWER(sr.email) = ?
        LIMIT 1`,
      [email]
    );

    const user = rows[0];
    if (!user) return deny(event.methodArn, 'Your account was not found. Please contact the administrator.');
    if (user.status !== 0) {
      return deny(event.methodArn, user.is_demo
        ? 'Your demo account has been deactivated. Please contact the administrator.'
        : 'Your account is inactive or disabled. Please contact the administrator.');
    }

    const context = {
      userId: String(user.id),
      roleId: String(user.role_id),
      email,
      isDemo: user.is_demo ? '1' : '0',
      demoAccountId: user.demo_id ? String(user.demo_id) : '',
    };

    const { base, stage } = arnBase(event.methodArn);

    if (!user.is_demo) {
      return policy('Allow', [`${base}/*/*`], context);
    }

    // ---- demo user ----
    if (!user.demo_id || user.demo_status === 'disabled') {
      return deny(event.methodArn, 'Your demo account has been deactivated. Please contact the administrator.');
    }
    if (user.demo_status === 'expired' || user.trial_over) {
      if (user.demo_status !== 'expired') {
        await db.execute(`UPDATE demo_accounts SET status = 'expired' WHERE id = ? AND status = 'active'`, [user.demo_id]);
        await db.execute(
          `INSERT INTO demo_audit_log (demo_account_id, email, action, details, actor_type)
           VALUES (?, ?, 'expired', ?, 'system')`,
          [user.demo_id, email, `Trial ended ${new Date(user.trial_expires_at).toISOString()}; access blocked on API call.`]
        );
      }
      return deny(event.methodArn, 'Your demo account has expired. Please contact the administrator to continue.');
    }
    if (user.demo_status !== 'active') {
      return deny(event.methodArn, 'Your demo account is not active yet. Please verify your email address first.');
    }

    const allowed = DEMO_ROUTES.map((name) => `${base}/POST/${name}-${stage}`);
    // Shown (via the ACCESS_DENIED gateway response) if this demo user calls
    // any route outside DEMO_ROUTES with this cached policy.
    context.denyReason = 'This feature is not available in the demo account.';
    return policy('Allow', allowed, context);
  } catch (err) {
    console.error('Authorizer error:', err);
    return deny(event.methodArn, 'Authorization check failed. Please try again.');
  } finally {
    if (db) await db.end();
  }
};
