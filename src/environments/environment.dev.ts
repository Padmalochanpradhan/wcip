// Used only by the "dev" build configuration (ng build --configuration dev),
// which angular.json swaps in place of environment.ts. Prod builds never see it.
export const environment = {
  production: false,
  cognito: {
    //Dev********************
    userPoolId: 'us-east-1_hMpWxXcuV',
    clientId: '7ssjupf0q05rgdoikmf49r8jp8',
    clientSecret: 'ch1l7qa5u5j5csq47q52evsqetvkqqmf1fddd9cp2dgiprdgjan',
    region: 'us-east-1',
  },
};
