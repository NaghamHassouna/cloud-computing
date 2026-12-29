const { app } = require('@azure/functions');
const { randomUUID } = require('crypto');
const { getContainer, readItem } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');
const { getPhotoContainer } = require('../lib/photos');

const EDITABLE = ['draft', 'returned'];
const MAX_PHOTOS = 5;            // per activity
const MAX_BYTES = 700 * 1024;    // the page compresses photos to about 150 KB, so this leaves room
const FILE = /^[0-9a-f-]{36}\.jpg$/;

const canSee = (user, a) => user.role === 'manager' || user.role === 'coordinator' || (user.role === 'staff' && a.team === user.team);
// Photos change only while the facilitator may still edit the activity
const canChange = (user, a) => user.role === 'staff' && a.team === user.team && EDITABLE.includes(a.status);

async function saveActivity(record) {
  const container = await getContainer('activities');
  await container.item(record.id, record.id).replace(record);
}

// POST /api/activities/{id}/photos  body: { image: "data:image/jpeg;base64,..." }
app.http('addPhoto', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'api/activities/{id}/photos',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    const activity = await readItem('activities', request.params.id);
    if (!activity) return { status: 404, jsonBody: { error: 'Activity not found' } };
    if (!canChange(user, activity)) return forbidden;
    if ((activity.photos || []).length >= MAX_PHOTOS) return { status: 400, jsonBody: { error: `An activity can have at most ${MAX_PHOTOS} photos` } };

    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, jsonBody: { error: 'The request body must be JSON' } };
    }
    const match = typeof body.image === 'string' && body.image.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return { status: 400, jsonBody: { error: 'image must be a JPEG data URL' } };
    const bytes = Buffer.from(match[1], 'base64');
    // Check the file really is a JPEG (it starts with FF D8 FF), whatever the client says
    if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return { status: 400, jsonBody: { error: 'The file is not a JPEG image' } };
    if (bytes.length > MAX_BYTES) return { status: 400, jsonBody: { error: 'The photo is too large (700 KB at most)' } };

    const name = `${activity.id}/${randomUUID()}.jpg`;
    const photos = await getPhotoContainer();
    await photos.getBlockBlobClient(name).uploadData(bytes, { blobHTTPHeaders: { blobContentType: 'image/jpeg' } });

    const now = new Date().toISOString();
    const record = {
      ...activity,
      photos: [...(activity.photos || []), { name, at: now, by: user.name, size: bytes.length }],
      updatedAt: now,
      history: [...(activity.history || []), { at: now, by: user.name, role: user.role, action: 'photo' }]
    };
    await saveActivity(record);
    return { status: 201, jsonBody: record };
  }
});

// GET /api/photos/{activityId}/{file} : the photo itself, only for people who may see the activity
app.http('getPhoto', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'api/photos/{activityId}/{file}',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    if (!user.role) return forbidden;
    const { activityId, file } = request.params;
    if (!FILE.test(file)) return { status: 400, jsonBody: { error: 'Bad photo name' } };
    const activity = await readItem('activities', activityId);
    if (!activity) return { status: 404, jsonBody: { error: 'Activity not found' } };
    if (!canSee(user, activity)) return forbidden;
    const name = `${activityId}/${file}`;
    if (!(activity.photos || []).some((p) => p.name === name)) return { status: 404, jsonBody: { error: 'Photo not found' } };

    const photos = await getPhotoContainer();
    const data = await photos.getBlockBlobClient(name).downloadToBuffer();
    return { status: 200, body: data, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } };
  }
});

// DELETE /api/activities/{id}/photos/{file}
app.http('deletePhoto', {
  methods: ['DELETE'],
  authLevel: 'anonymous',
  route: 'api/activities/{id}/photos/{file}',
  handler: async (request) => {
    const user = await getUser(request);
    if (!user) return notSignedIn;
    const { id, file } = request.params;
    if (!FILE.test(file)) return { status: 400, jsonBody: { error: 'Bad photo name' } };
    const activity = await readItem('activities', id);
    if (!activity) return { status: 404, jsonBody: { error: 'Activity not found' } };
    if (!canChange(user, activity) && user.role !== 'manager') return forbidden;

    const name = `${id}/${file}`;
    const photos = await getPhotoContainer();
    await photos.getBlockBlobClient(name).deleteIfExists();
    const record = { ...activity, photos: (activity.photos || []).filter((p) => p.name !== name), updatedAt: new Date().toISOString() };
    await saveActivity(record);
    return { status: 200, jsonBody: record };
  }
});
