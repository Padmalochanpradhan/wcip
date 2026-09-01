const {
  CognitoIdentityProviderClient,
  AdminUpdateUserAttributesCommand,
  AdminSetUserPasswordCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { wrapHandlerNoDb } = require('wcip-common');

/*
  Lambda: WCUpdateCognitoUser-dev / -prod

  Updates an existing Cognito user's attributes and/or password. Both parts
  are optional and independent — callers may send just `attributes`, just
  `newPassword`, or both (at least one is required).

  Input:  { username, attributes?: Record<string,string>, newPassword?: string }
    username — cognito_username (sub) or email; whichever the pool accepts
               as Username (callers here pass user.cognito_username, falling
               back to user.email when the former isn't set)
    attributes — plain object of Cognito attribute name/value pairs, e.g.
                 { given_name: 'Jane', 'custom:role': '2' } — converted to
                 Cognito's UserAttributes array form before sending.
    newPassword — if present, set as the new PERMANENT password (skips
                  Cognito's forced-change-on-first-login flow), matching
                  WCCreateCognitoUser/WCResetUserMfa's password handling.

  Output: { message }

  This function has no DB access — it only talks to Cognito — so it uses
  `wrapHandlerNoDb` from the shared `wcip-common` Lambda Layer module
  (functions/wcip-common-layer) for CORS/OPTIONS/body-parsing, with no DB
  connection opened. Response `body` is always a JSON string, as Lambda
  proxy integration requires (see WCCreateCognitoUser.js/WCAuthentication.js
  for the same 502-causing mistake this avoids from the start).

  Env vars required:
    USER_POOL_ID    — Cognito User Pool ID (e.g. us-east-1_XXXXXXXX)
    COGNITO_REGION  — defaults to us-east-1 if not set
*/

const USER_POOL_ID = process.env.USER_POOL_ID;
const REGION = process.env.COGNITO_REGION || 'us-east-1';

const client = new CognitoIdentityProviderClient({ region: REGION });

exports.handler = wrapHandlerNoDb(async (body) => {
  const { username, attributes, newPassword } = body;

  if (!username) {
    const e = new Error('username is required');
    e.statusCode = 400;
    throw e;
  }

  const hasAttributes = attributes && typeof attributes === 'object' && Object.keys(attributes).length > 0;

  if (!hasAttributes && !newPassword) {
    const e = new Error('Nothing to update — provide attributes and/or newPassword');
    e.statusCode = 400;
    throw e;
  }

  if (hasAttributes) {
    await client.send(new AdminUpdateUserAttributesCommand({
      UserPoolId: USER_POOL_ID,
      Username: username,
      UserAttributes: Object.entries(attributes).map(([Name, Value]) => ({ Name, Value: String(Value) })),
    }));
  }

  if (newPassword) {
    await client.send(new AdminSetUserPasswordCommand({
      UserPoolId: USER_POOL_ID,
      Username: username,
      Password: newPassword,
      Permanent: true,
    }));
  }

  return { message: 'Cognito user updated successfully' };
});
