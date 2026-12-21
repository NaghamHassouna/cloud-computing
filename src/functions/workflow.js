const { app } = require('@azure/functions');
const { getContainer, readItem } = require('../lib/db');
const { getUser, notSignedIn, forbidden } = require('../lib/auth');

// Who may do each step, and from which status.
// SYF's paper sheet: the facilitator signs, the coordinator reviews, the manager approves.
const STEPS = {
  submit: { role: 'staff', from: ['draft', 'returned'], to: 'submitted' },
  review: { role: 'coordinator', from: ['submitted'], to: 'reviewed' },
  approve: { role: 'manager', from: ['reviewed'], to: 'approved' },
  return: { role: 'reviewer', from: ['submitted', 'reviewed'], to: 'returned' }
};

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

    const step = STEPS[body.action];
    if (!step) return { status: 400, jsonBody: { error: 'action must be submit, review, approve or return' } };

    const activity = await readItem('activities', request.params.id);
    if (!activity) return { status: 404, jsonBody: { error: 'Activity not found' } };

    // 1. Is this person allowed to take this step?
    const isReviewer = user.role === 'coordinator' || user.role === 'manager';
    const allowed = step.role === 'reviewer' ? isReviewer : user.role === step.role;
    if (!allowed) return forbidden;
    if (user.role === 'staff' && activity.team !== user.team) return forbidden;

    // 2. Is the activity in the right status for this step?
    if (!step.from.includes(activity.status)) {
      return { status: 409, jsonBody: { error: `Cannot ${body.action} an activity that is ${activity.status}` } };
    }
    // A coordinator can only return what is waiting for them
    if (body.action === 'return' && user.role === 'coordinator' && activity.status !== 'submitted') {
      return { status: 409, jsonBody: { error: 'This activity is already with the manager' } };
    }

    // 3. Returning needs a note that explains what to fix
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (body.action === 'return' && !note) return { status: 400, jsonBody: { error: 'A note is required when returning' } };
    if (note.length > 500) return { status: 400, jsonBody: { error: 'The note must be 500 characters or less' } };

    // 4. Save the new status and add the step to the history
    const now = new Date().toISOString();
    const record = {
      ...activity,
      status: step.to,
      reviewNote: body.action === 'return' ? note : body.action === 'submit' ? '' : activity.reviewNote || '',
      updatedAt: now,
      history: [...(activity.history || []), { at: now, by: user.name, role: user.role, action: body.action, ...(note ? { note } : {}) }]
    };
    const container = await getContainer('activities');
    await container.item(record.id, record.id).replace(record);
    return { status: 200, jsonBody: record };
  }
});
