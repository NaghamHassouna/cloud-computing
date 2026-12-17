const { app } = require('@azure/functions');
const { getUser, notSignedIn } = require('../lib/auth');

// GET /api/me : who am I, and what is my role?
app.http('me', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/me',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    return { status: 200, jsonBody: user };
  }
});
