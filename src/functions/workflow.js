const { app } = require('@azure/functions');
const { getContainer, readItem } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');
const { applyStep } = require('../lib/steps');

// POST /api/activities/{id}/action  body: { action: "submit" | "review" | "approve" | "return", note }
app.http('activityAction', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'api/activities/{id}/action',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (!user.role) return forbidden;

    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    }

    const activity = await readItem('activities', request.params.id);
    if (!activity) return { status: 404, jsonBody: { error: 'Activity not found' } };

    // A facilitator may only send their own team's activities
    const result = applyStep(user, activity, body, activity.team === user.team);
    if (result.error) return result.error;

    const container = await getContainer('activities');
    await container.item(activity.id, activity.id).replace(result.record);
    return { status: 200, jsonBody: result.record };
  }
});
