const { app } = require('@azure/functions');
const { getContainer } = require('../lib/db');
const { getUser, ROLES, notSignedIn, forbidden } = require('../lib/auth');

// GET /api/users : list of staff (manager and coordinators only)
app.http('listUsers', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/users',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (user.role !== 'manager' && user.role !== 'coordinator') return forbidden;

    const container = await getContainer('users');
    const { resources } = await container.items
      .query('SELECT c.id, c.name, c.role, c.team, c.active FROM c')
      .fetchAll();
    resources.sort((a, b) => (a.team || 0) - (b.team || 0) || a.id.localeCompare(b.id));
    return { status: 200, jsonBody: resources };
  }
});

// POST /api/users : add or update a person (manager only)
app.http('saveUser', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'api/users',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (user.role !== 'manager') return forbidden;

    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const role = body.role;
    const team = Number(body.team);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
      return { status: 400, jsonBody: { error: 'A valid email is required' } };
    }
    if (!name || name.length > 80) {
      return { status: 400, jsonBody: { error: 'Name is required (80 characters or less)' } };
    }
    if (!ROLES.includes(role)) {
      return { status: 400, jsonBody: { error: 'Role must be staff, coordinator or manager' } };
    }
    if (role === 'staff' && !(Number.isInteger(team) && team >= 1 && team <= 15)) {
      return { status: 400, jsonBody: { error: 'Field staff need a team number from 1 to 15' } };
    }

    const record = {
      id: email,
      name,
      role,
      team: role === 'staff' ? team : null,
      active: true,
      updatedBy: user.email,
      updatedAt: new Date().toISOString()
    };
    const container = await getContainer('users');
    await container.items.upsert(record);
    return { status: 200, jsonBody: record };
  }
});

// DELETE /api/users/{email} : remove a person (manager only)
app.http('deleteUser', {
  methods: ['DELETE'],
  authLevel: 'anonymous',
  route: 'api/users/{email}',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (user.role !== 'manager') return forbidden;

    const email = decodeURIComponent(request.params.email || '').toLowerCase();
    if (email === user.email) {
      return { status: 400, jsonBody: { error: 'You cannot remove yourself' } };
    }
    const container = await getContainer('users');
    try {
      await container.item(email, email).delete();
    } catch (error) {
      if (error.code !== 404) throw error;
    }
    return { status: 204 };
  }
});
