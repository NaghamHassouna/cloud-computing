const { app } = require('@azure/functions');
const crypto = require('crypto');
const { getContainer, readItem } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');
const { deletePhotos } = require('../lib/photos');

const TYPES = ['session', 'rapid', 'training'];
const EDITABLE = ['draft', 'returned'];

// Check the form fields and return a clean activity, or an error message
function validate(body) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const count = (v) => (v === '' || v === undefined || v === null ? 0 : Number(v));

  const activity = {
    type: body.type,
    title: text(body.title),
    date: text(body.date),
    location: text(body.location),
    place: text(body.place),
    female: count(body.female),
    male: count(body.male),
    children: count(body.children),
    notes: text(body.notes)
  };

  if (!TYPES.includes(activity.type)) return { error: 'type must be session, rapid or training' };
  if (!activity.title || activity.title.length > 120) return { error: 'title is required (120 characters or less)' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(activity.date)) return { error: 'date must be YYYY-MM-DD' };
  if (!activity.location || activity.location.length > 120) return { error: 'location is required (120 characters or less)' };
  if (activity.place.length > 120 || activity.notes.length > 1000) return { error: 'place or notes are too long' };
  for (const key of ['female', 'male', 'children']) {
    if (!Number.isInteger(activity[key]) || activity[key] < 0 || activity[key] > 5000) {
      return { error: key + ' must be a whole number from 0 to 5000' };
    }
  }
  if (activity.children > activity.female + activity.male) return { error: 'children cannot be more than the total' };
  return { activity };
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// May this user see this activity?
function canSee(user, activity) {
  return user.role === 'manager' || user.role === 'coordinator' || (user.role === 'staff' && activity.team === user.team);
}

// GET /api/activities : field staff see their team's activities, coordinators and the manager see all
app.http('listActivities', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/activities',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (!user.role) return forbidden;

    const fields = 'c.id, c.type, c.title, c.date, c.location, c.place, c.female, c.male, c.children, c.status, c.team, c.createdByName, c.reviewNote, c.history, c.photos';
    const query = user.role === 'staff'
      ? { query: `SELECT ${fields} FROM c WHERE c.team = @team ORDER BY c.date DESC`, parameters: [{ name: '@team', value: user.team }] }
      : { query: `SELECT ${fields} FROM c ORDER BY c.date DESC` };

    const container = await getContainer('activities');
    const { resources } = await container.items.query(query).fetchAll();
    return { status: 200, jsonBody: resources };
  }
});

// GET /api/activities/{id} : one activity with its history
app.http('getActivity', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/activities/{id}',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (!user.role) return forbidden;

    const activity = await readItem('activities', request.params.id);
    if (!activity) return { status: 404, jsonBody: { error: 'Activity not found' } };
    if (!canSee(user, activity)) return forbidden;
    return { status: 200, jsonBody: activity };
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

    const body = await readJson(request);
    if (!body) return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    const { activity, error } = validate(body);
    if (error) return { status: 400, jsonBody: { error } };

    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      ...activity,
      status: 'draft',
      team: user.team,
      createdBy: user.email,
      createdByName: user.name,
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, by: user.name, action: 'created' }]
    };

    const container = await getContainer('activities');
    await container.items.create(record);
    return { status: 201, jsonBody: record };
  }
});

// PUT /api/activities/{id} : field staff edit their team's activity while it is a draft or returned
app.http('updateActivity', {
  methods: ['PUT'],
  authLevel: 'anonymous',
  route: 'api/activities/{id}',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (user.role !== 'staff') return forbidden;

    const existing = await readItem('activities', request.params.id);
    if (!existing) return { status: 404, jsonBody: { error: 'Activity not found' } };
    if (existing.team !== user.team) return forbidden;
    if (!EDITABLE.includes(existing.status)) {
      return { status: 409, jsonBody: { error: 'Only draft or returned activities can be edited' } };
    }

    const body = await readJson(request);
    if (!body) return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    const { activity, error } = validate(body);
    if (error) return { status: 400, jsonBody: { error } };

    const now = new Date().toISOString();
    const record = {
      ...existing,
      ...activity,
      updatedAt: now,
      history: [...(existing.history || []), { at: now, by: user.name, action: 'edited' }]
    };
    const container = await getContainer('activities');
    await container.item(record.id, record.id).replace(record);
    return { status: 200, jsonBody: record };
  }
});

// DELETE /api/activities/{id} : field staff delete their team's draft, the manager deletes any activity
app.http('deleteActivity', {
  methods: ['DELETE'],
  authLevel: 'anonymous',
  route: 'api/activities/{id}',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;

    const existing = await readItem('activities', request.params.id);
    if (!existing) return { status: 404, jsonBody: { error: 'Activity not found' } };

    const staffMayDelete = user.role === 'staff' && existing.team === user.team && existing.status === 'draft';
    if (user.role !== 'manager' && !staffMayDelete) return forbidden;

    const container = await getContainer('activities');
    await container.item(existing.id, existing.id).delete();
    // Remove its photos too; the activity is already gone, so a failure here only leaves unused files
    try {
      await deletePhotos((existing.photos || []).map((p) => p.name));
    } catch {
      // ignore
    }
    return { status: 204 };
  }
});
