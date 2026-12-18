// Used only by the "production" build configuration (ng build --configuration production),
// which angular.json swaps in place of environment.ts. Local runs and dev builds never see it.
// `production: false` matches what wellcentricpulse.com has always been built with.
export const environment = {
  production: false,
  cognito: {
    //Prod********************
    userPoolId: 'us-east-1_gc9IEu0qJ',
    clientId: '6i9ghbehvu9v8v11mku3p7agfo',
    clientSecret: 'tfnl4d26f39sfr5a8ihqqnbr2v4sr7fkkidnqigcbprv6vfs4eu',
    region: 'us-east-1',
  },
};
