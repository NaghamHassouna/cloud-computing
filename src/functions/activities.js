const { app } = require('@azure/functions');
const crypto = require('crypto');
const { getContainer } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');

// GET /api/activities : field staff see their team's activities, coordinators and the manager see all
app.http('listActivities', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/activities',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (!user.role) return forbidden;

    const fields = 'c.id, c.title, c.date, c.location, c.status, c.team, c.createdByName';
    const query = user.role === 'staff'
      ? { query: `SELECT ${fields} FROM c WHERE c.team = @team ORDER BY c.date DESC`, parameters: [{ name: '@team', value: user.team }] }
      : { query: `SELECT ${fields} FROM c ORDER BY c.date DESC` };

    const container = await getContainer('activities');
    const { resources } = await container.items.query(query).fetchAll();
    return { status: 200, jsonBody: resources };
  }
});

// POST /api/activities : field staff create an activity for their team
app.http('createActivity', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'api/activities',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (user.role !== 'staff') return forbidden;

    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    }

    // Check the input before saving it
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const location = typeof body.location === 'string' ? body.location.trim() : '';
    const date = typeof body.date === 'string' ? body.date : '';

    if (!title || !location || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { status: 400, jsonBody: { error: 'title, location and date (YYYY-MM-DD) are required' } };
    }
    if (title.length > 120 || location.length > 120) {
      return { status: 400, jsonBody: { error: 'title and location must be 120 characters or less' } };
    }

    const activity = {
      id: crypto.randomUUID(),
      title,
      date,
      location,
      status: 'draft',
      team: user.team,
      createdBy: user.email,
      createdByName: user.name,
      createdAt: new Date().toISOString()
    };

    const container = await getContainer('activities');
    await container.items.create(activity);
    return { status: 201, jsonBody: activity };
  }
});
