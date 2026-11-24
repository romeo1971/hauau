const { google } = require('googleapis');

async function getAccessToken() {
  const auth = new google.auth.GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/cloud-platform']
  });

  const client = await auth.getClient();
  const accessToken = (await client.getAccessToken()).token;
  console.log('Access Token:', accessToken);
}

getAccessToken();

