'use strict';
/**
 * Homelab Schedule Board — backend (Node.js, no dependencies).
 *
 * Serves the static app from ./public and a tiny JSON API:
 *   GET /api/schedule  -> saved schedule ({} if none yet)
 *   PUT /api/schedule  -> overwrite the schedule with the request body (validated JSON)
 *
 * Data persists to ./data/schedule.json (mount this as a volume in production).
 */
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 8080;
const TOKEN = process.env.SCHEDULE_TOKEN || '';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'schedule.json');
const MAX_BODY = 5 * 1024 * 1024; // 5 MB

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function sendJson(res, code, obj) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function authorized(req, url) {
  if (!TOKEN) return true;
  const given = req.headers['x-token'] || url.searchParams.get('token') || '';
  const a = Buffer.from(String(given));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handleApi(req, res, url) {
  if (!authorized(req, url)) return sendJson(res, 401, { error: 'unauthorized' });

  if (req.method === 'GET') {
    try {
      const data = await fsp.readFile(DATA_FILE, 'utf8');
      return sendJson(res, 200, data);
    } catch (err) {
      // No file yet is the normal empty state; anything else is a real problem
      // (e.g. EACCES on a root-owned mount) and must not be masked as "no data".
      if (err.code === 'ENOENT') return sendJson(res, 200, '{}');
      console.error(`[schedule] read failed (${err.code || err.name}) at ${DATA_FILE}:`, err);
      return sendJson(res, 500, { error: 'read failed', code: err.code || null });
    }
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    let body = '';
    let aborted = false;
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY) { aborted = true; req.destroy(); }
    });
    req.on('end', async () => {
      if (aborted) return sendJson(res, 413, { error: 'payload too large' });
      try { JSON.parse(body); } catch { return sendJson(res, 400, { error: 'invalid json' }); }
      try {
        await fsp.mkdir(DATA_DIR, { recursive: true });
        const tmp = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
        await fsp.writeFile(tmp, body);
        await fsp.rename(tmp, DATA_FILE); // atomic on same filesystem
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        // Log the real cause: creating the atomic-write temp file needs *directory*
        // write permission, so a root-owned bind mount fails here with EACCES.
        console.error(
          `[schedule] write failed (${err.code || err.name}) at ${DATA_FILE} ` +
          `[dir ${DATA_DIR}, uid=${process.getuid?.() ?? 'n/a'} gid=${process.getgid?.() ?? 'n/a'}]:`,
          err
        );
        return sendJson(res, 500, { error: 'write failed — is ./data writable?', code: err.code || null });
      }
    });
    return;
  }

  return sendJson(res, 405, { error: 'method not allowed' });
}

async function handleStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const full = path.join(PUBLIC_DIR, path.normalize(pathname));
  // Prevent path traversal outside PUBLIC_DIR.
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403); return res.end('forbidden');
  }
  try {
    const data = await fsp.readFile(full);
    const type = TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
}

// Probe DATA_DIR at boot so a broken mount is obvious in `docker logs` immediately,
// instead of only surfacing on the first save. Never throws — the app keeps serving
// (the UI shows its "Save failed" state) so the container doesn't crash-loop.
async function checkDataDir() {
  const uid = process.getuid?.() ?? 'n/a';
  const gid = process.getgid?.() ?? 'n/a';
  try {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const probe = path.join(DATA_DIR, `.probe.${process.pid}.${Date.now()}`);
    await fsp.writeFile(probe, 'ok');
    await fsp.unlink(probe);
    console.log(`Data dir OK: ${DATA_DIR} is writable (uid=${uid} gid=${gid}).`);
  } catch (err) {
    console.error(
      '\n*** DATA DIRECTORY NOT WRITABLE — saving will fail ***\n' +
      `  dir:   ${DATA_DIR}\n` +
      `  errno: ${err.code || err.name}\n` +
      `  uid:   ${uid}\n` +
      `  gid:   ${gid}\n` +
      'On Unraid the bind-mounted host dir is usually created root-owned. Fix on the host:\n' +
      '  mkdir -p /mnt/user/appdata/schedule-board/data\n' +
      '  chown -R 99:100 /mnt/user/appdata/schedule-board\n' +
      'The app will keep serving; the UI will show "Save failed" until this is resolved.\n',
      err
    );
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/schedule') return handleApi(req, res, url);
  return handleStatic(req, res, url);
});

server.listen(PORT, () => {
  console.log(`Homelab Schedule Board listening on :${PORT}`);
  if (TOKEN) console.log('Shared-secret auth is ENABLED (SCHEDULE_TOKEN set).');
  checkDataDir();
});
