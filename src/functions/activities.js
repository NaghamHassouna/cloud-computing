const { app } = require('@azure/functions');
const { CosmosClient } = require('@azure/cosmos');
const crypto = require('crypto');

// Connect to Cosmos DB once and reuse the connection for every request
let containerPromise = null;

function getContainer() {
  if (!containerPromise) {
    containerPromise = (async () => {
      const client = new CosmosClient(process.env.COSMOS_CONNECTION);
      const { database } = await client.databases.createIfNotExists({ id: 'fieldops' });
      const { container } = await database.containers.createIfNotExists({
        id: 'activities',
        partitionKey: { paths: ['/id'] }
      });
      return container;
    })();
    // If connecting fails, try again on the next request
    containerPromise.catch(() => { containerPromise = null; });
  }
  return containerPromise;
}

// GET /api/activities : list all activities, newest first
app.http('listActivities', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/activities',
  handler: async () => {
    const container = await getContainer();
    const { resources } = await container.items
      .query('SELECT c.id, c.title, c.date, c.location, c.status FROM c ORDER BY c.date DESC')
      .fetchAll();
    return { status: 200, jsonBody: resources };
  }
});

// POST /api/activities : create a new activity
app.http('createActivity', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'api/activities',
  handler: async (request) => {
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
      createdAt: new Date().toISOString()
    };

    const container = await getContainer();
    await container.items.create(activity);
    return { status: 201, jsonBody: activity };
  }
});
