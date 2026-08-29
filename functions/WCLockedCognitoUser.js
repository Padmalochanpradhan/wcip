const { CognitoIdentityProviderClient, AdminDisableUserCommand } = require('@aws-sdk/client-cognito-identity-provider');
const { wrapHandler } = require('wcip-common');

/*
  Lambda: WCLockedCognitoUser-prod

  Disables the AWS Cognito user after the DB lockout flag is set,
  providing a second layer of enforcement (dual lockout):
    - DB flag  → blocked by WCAuthentication on every login attempt
    - Cognito  → blocked at the MFA/token layer before WCAuthentication is reached

  Input:  { username }  — staff email address
    Looks up cognito_username (sub UUID) from staff_roster by email,
    then calls AdminDisableUser on that sub.

  Output: { statusCode, message }

  DB config, CORS, OPTIONS handling, and body parsing come from the shared
  `wcip-common` Lambda Layer module (functions/wcip-common-layer) — this
  function needs that Layer attached (DB_SECRET_ID env var set to the prod
  secret), replacing the old /opt/config.json layer.

  Env vars required (unchanged):
    USER_POOL_ID — Cognito User Pool ID (e.g. us-east-1_XXXXXXXX)
    AWS_REGION   — defaults to us-east-1 if not set
*/

const cognitoClient = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'us-east-1' });

exports.handler = wrapHandler(async (body, db) => {
  const { username } = body;
  if (!username) {
    const e = new Error('username is required');
    e.statusCode = 400;
    throw e;
  }

  const [[row]] = await db.execute(
    `SELECT cognito_username FROM staff_roster WHERE email = ? LIMIT 1`,
    [username]
  );

  if (!row || !row.cognito_username) {
    const e = new Error('User not found or no Cognito account');
    e.statusCode = 404;
    throw e;
  }

  await cognitoClient.send(new AdminDisableUserCommand({
    UserPoolId: process.env.USER_POOL_ID,
    Username:   row.cognito_username
  }));

  return { message: 'User locked in Cognito' };
});
