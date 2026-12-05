const { app } = require('@azure/functions');
const fs = require('fs/promises');
const path = require('path');

// The folder that holds the website files
const ROOT = path.join(__dirname, '..', '..', 'app');

// The type of each file, so the browser knows how to show it
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json'
};

app.http('web', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: '{*path}',
  handler: async (request) => {
    const requested = request.params.path || 'index.html';
    const file = path.normalize(path.join(ROOT, requested));

    // Security: never read files outside the app folder
    if (!file.startsWith(ROOT)) {
      return { status: 404 };
    }

    try {
      const body = await fs.readFile(file);
      const type = TYPES[path.extname(file)] || 'application/octet-stream';
      return { status: 200, body, headers: { 'Content-Type': type } };
    } catch {
      // Unknown path: show the main page
      const body = await fs.readFile(path.join(ROOT, 'index.html'));
      return { status: 200, body, headers: { 'Content-Type': TYPES['.html'] } };
    }
  }
});
