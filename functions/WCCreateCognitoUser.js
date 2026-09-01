const {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  AdminUpdateUserAttributesCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { wrapHandlerNoDb } = require('wcip-common');

/*
  Lambda: WCCreateCognitoUser-dev / -prod

  Creates a new Cognito user (with a permanent password set immediately,
  skipping the forced-change-on-first-login flow) and optionally tags it
  with a custom:role attribute.

  Input:  { email, firstName, lastName, password, role? }
  Output: { status: 'success', message, user: { email, firstName, lastName, role, cognitoUsername } }

  This function has no DB access — it only talks to Cognito — so it uses
  `wrapHandlerNoDb` from the shared `wcip-common` Lambda Layer module
  (functions/wcip-common-layer) for CORS/OPTIONS/body-parsing, with no DB
  connection opened. Lambda proxy integration requires the response `body`
  to be a JSON string — the original console version returned `data`
  instead, which API Gateway rejects as a malformed response (502).

  Env vars required:
    USER_POOL_ID    — Cognito User Pool ID (e.g. us-east-1_XXXXXXXX)
    COGNITO_REGION  — defaults to us-east-1 if not set
*/

const USER_POOL_ID = process.env.USER_POOL_ID;
const REGION = process.env.COGNITO_REGION || 'us-east-1';

const client = new CognitoIdentityProviderClient({ region: REGION });

exports.handler = wrapHandlerNoDb(async (body) => {
  const { email, firstName, lastName, password, role } = body;

  if (!email || !password) {
    const e = new Error('Email and Password are required');
    e.statusCode = 400;
    throw e;
  }

  // 1. Create the Cognito user with a temporary password.
  const createResult = await client.send(new AdminCreateUserCommand({
    UserPoolId: USER_POOL_ID,
    Username: email,
    TemporaryPassword: password,
    MessageAction: 'SUPPRESS',
    UserAttributes: [
      { Name: 'email', Value: email },
      { Name: 'email_verified', Value: 'true' },
      { Name: 'given_name', Value: firstName || '' },
      { Name: 'family_name', Value: lastName || '' },
    ],
  }));
  const cognitoUsername = createResult.User?.Username;

  // 2. Set the same password as permanent — skips Cognito's forced-change-
  // on-first-login challenge.
  await client.send(new AdminSetUserPasswordCommand({
    UserPoolId: USER_POOL_ID,
    Username: email,
    Password: password,
    Permanent: true,
  }));

  // 3. Optional custom:role attribute.
  if (role) {
    await client.send(new AdminUpdateUserAttributesCommand({
      UserPoolId: USER_POOL_ID,
      Username: email,
      UserAttributes: [{ Name: 'custom:role', Value: String(role) }],
    }));
  }

  return {
    status: 'success',
    message: 'User created successfully in Cognito',
    user: { email, firstName, lastName, role, cognitoUsername },
  };
});
