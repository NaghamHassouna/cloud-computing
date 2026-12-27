// The review path shared by activities and transport sheets.
// SYF's paper forms: the facilitator signs, the coordinator reviews, the manager approves.
const STEPS = {
  submit: { role: 'staff', from: ['draft', 'returned'], to: 'submitted' },
  review: { role: 'coordinator', from: ['submitted'], to: 'reviewed' },
  approve: { role: 'manager', from: ['reviewed'], to: 'approved' },
  return: { role: 'reviewer', from: ['submitted', 'reviewed'], to: 'returned' }
};

// Check one step and return either { error } or the updated record.
// isOwner says whether a staff member owns this record (their team's activity, or their own sheet).
function applyStep(user, record, body, isOwner) {
  const step = STEPS[body && body.action];
  if (!step) return { error: { status: 400, jsonBody: { error: 'action must be submit, review, approve or return' } } };

  // 1. Is this person allowed to take this step?
  const isReviewer = user.role === 'coordinator' || user.role === 'manager';
  const allowed = step.role === 'reviewer' ? isReviewer : user.role === step.role;
  if (!allowed || (user.role === 'staff' && !isOwner)) {
    return { error: { status: 403, jsonBody: { error: 'You do not have permission for this' } } };
  }

  // 2. Is the record in the right status for this step?
  if (!step.from.includes(record.status)) {
    return { error: { status: 409, jsonBody: { error: `Cannot ${body.action} something that is ${record.status}` } } };
  }
  if (body.action === 'return' && user.role === 'coordinator' && record.status !== 'submitted') {
    return { error: { status: 409, jsonBody: { error: 'This is already with the manager' } } };
  }

  // 3. Returning needs a note that explains what to fix
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (body.action === 'return' && !note) return { error: { status: 400, jsonBody: { error: 'A note is required when returning' } } };
  if (note.length > 500) return { error: { status: 400, jsonBody: { error: 'The note must be 500 characters or less' } } };

  // 4. The new status, with the step added to the history
  const now = new Date().toISOString();
  return {
    record: {
      ...record,
      status: step.to,
      reviewNote: body.action === 'return' ? note : body.action === 'submit' ? '' : record.reviewNote || '',
      updatedAt: now,
      history: [...(record.history || []), { at: now, by: user.name, role: user.role, action: body.action, ...(note ? { note } : {}) }]
    }
  };
}

module.exports = { applyStep };
