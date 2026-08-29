const { CognitoIdentityProviderClient, AdminEnableUserCommand } = require('@aws-sdk/client-cognito-identity-provider');
const { wrapHandlerNoDb } = require('wcip-common');

/*
  Lambda: WCAdminUnLockedCognitoUser-prod

  Re-enables a Cognito user after an admin unlocks them from the Manage Users page.
  Counterpart to WCLockedCognitoUser. After this call, WCLoginSuccessReset clears
  the DB lockout flag so both enforcement layers are cleared together.

  Input:  { username }  — cognito_username (sub UUID from staff_roster)
    Note: takes the sub UUID directly, NOT the email, because the caller
    (admin-users.ts → unlockUser dialog) already has cognito_username on hand.

  Output: { statusCode, message }

  This function has no DB access — it only talks to Cognito — so it uses
  `wrapHandlerNoDb` from the shared `wcip-common` Lambda Layer module
  (functions/wcip-common-layer) for CORS/OPTIONS/body-parsing only, with no
  DB connection opened.

  Env vars required (unchanged):
    USER_POOL_ID — Cognito User Pool ID (e.g. us-east-1_XXXXXXXX)
    AWS_REGION   — defaults to us-east-1 if not set
*/

const cognitoClient = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'us-east-1' });

exports.handler = wrapHandlerNoDb(async (body) => {
  const { username } = body;
  if (!username) {
    const e = new Error('username is required');
    e.statusCode = 400;
    throw e;
  }

  await cognitoClient.send(new AdminEnableUserCommand({
    UserPoolId: process.env.USER_POOL_ID,
    Username:   username
  }));

  return { message: 'User unlocked in Cognito' };
});
