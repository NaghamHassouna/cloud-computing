const { readItem } = require('./db');

const ROLES = ['staff', 'coordinator', 'manager'];

// Read the signed-in user that Azure App Service Authentication adds to every request.
// Azure removes any fake copy of these headers sent by the browser, so we can trust them.
function readPrincipal(request) {
  const encoded = request.headers.get('x-ms-client-principal');
  if (!encoded) return null;
  try {
    const principal = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    const claims = principal.claims || [];
    const find = (end) => (claims.find((c) => c.typ === end || c.typ.endsWith('/' + end)) || {}).val;
    const email = (find('emailaddress') || request.headers.get('x-ms-client-principal-name') || '').toLowerCase();
    if (!email) return null;
    return { email, name: find('name') || email };
  } catch {
    return null;
  }
}

// Who is this user, and what may they do?
async function getUser(request) {
  const principal = readPrincipal(request);
  if (!principal) return null;

  // The project manager is set in the app settings, so there is always one admin
  const managers = (process.env.MANAGER_EMAILS || '').toLowerCase().split(',').map((e) => e.trim());
  if (managers.includes(principal.email)) {
    return { ...principal, role: 'manager', team: null };
  }

  // Everyone else must be added to the users list by the manager
  const record = await readItem('users', principal.email);
  if (!record || !ROLES.includes(record.role) || record.active === false) {
    return { ...principal, role: null, team: null };
  }
  return { ...principal, name: record.name || principal.name, role: record.role, team: record.team || null };
}

// Standard answers when access is refused
const notSignedIn = { status: 401, jsonBody: { error: 'Please sign in' } };
const forbidden = { status: 403, jsonBody: { error: 'You do not have permission for this' } };

module.exports = { getUser, ROLES, notSignedIn, forbidden };
