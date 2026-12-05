/* SkyCanvas backend — zero dependencies, just Node.js 16+.
 *   node server.js        → http://localhost:3000
 * Stores uploaded photos and saved shows on disk (./data). Shows are private:
 * only people with the share link can open them. */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TTL_DAYS = +process.env.TTL_DAYS || 30;           // saved shows are deleted after this many days
const MAX_UPLOAD = 12 * 1024 * 1024;                    // 12 MB
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB_FILE = path.join(DATA, 'shows.json');
fs.mkdirSync(UPLOADS, { recursive: true });

/* ---------------- tiny JSON "database" ---------------- */
let db = { shows: {} };
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); db.shows ||= {}; } catch { /* first run */ }
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(db), err => { if (!err) fs.rename(tmp, DB_FILE, () => {}); });
  }, 100);
}
const rid = n => crypto.randomBytes(n).toString('hex');

/* ---------------- helpers ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

function send(res, code, body, headers = {}) {
  const isObj = body && typeof body === 'object' && !Buffer.isBuffer(body);
  const data = isObj ? JSON.stringify(body) : body;
  res.writeHead(code, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...headers
  });
  res.end(data);
}
const fail = (res, code, msg) => send(res, code, { error: msg });

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('File too large'), { code: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sniffImage(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'png';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (b.slice(0, 3).toString() === 'GIF') return 'gif';
  return null;
}

/* very small per-IP rate limit for writes */
const hits = new Map();
function limited(req, max = 40, windowMs = 3600e3) {
  const ip = req.socket.remoteAddress || 'x', now = Date.now();
  let h = hits.get(ip);
  if (!h || now > h.reset) h = { n: 0, reset: now + windowMs };
  h.n++; hits.set(ip, h);
  return h.n > max;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (n > v.reset) hits.delete(k); }, 600e3).unref();

/* settings come from the browser: never trust them */
const num = (v, lo, hi, d) => { v = +v; return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const pick = (v, list, d) => list.includes(v) ? v : d;
function cleanSettings(s = {}) {
  return {
    count: Math.round(num(s.count, 1000, 16000, 10000)), con: num(s.con, .5, 3, 1.3), det: num(s.det, 0, 1, .55),
    thr: num(s.thr, 0, .5, .05), size: num(s.size, .5, 2, 1), spd: Math.round(num(s.spd, 4, 16, 8)),
    sway: num(s.sway, 0, .4, .12), rad: num(s.rad, .1, 1, .26), fx: num(s.fx, 0, 1, .5), fy: num(s.fy, 0, 1, .42),
    area: pick(s.area, ['focus', 'whole'], 'focus'), invert: !!s.invert,
    color: pick(s.color, ['warm', 'cool', 'gold', 'cyan', 'photo'], 'warm'),
    sky: pick(s.sky, ['city', 'space', 'sunset'], 'city'),
    arrive: pick(s.arrive, ['corners', 'edges', 'sides'], 'corners'),
    cap: String(s.cap || '').replace(/[^\p{L}\p{N} !?.,'&-]/gu, '').slice(0, 20)
  };
}

/* ---------------- API ---------------- */
async function api(req, res, url) {
  const p = url.pathname, m = req.method;

  if (p === '/api/health' && m === 'GET') return send(res, 200, { ok: true, shows: Object.keys(db.shows).length, ttlDays: TTL_DAYS });

  if (p === '/api/upload' && m === 'POST') {
    if (limited(req)) return fail(res, 429, 'Too many uploads. Try again later.');
    let buf;
    try { buf = await readBody(req, MAX_UPLOAD); } catch (e) { return fail(res, e.code || 400, e.message); }
    const ext = sniffImage(buf);
    if (!ext) return fail(res, 415, 'Please upload a JPG, PNG, WebP or GIF image.');
    const imageId = rid(12);
    await fs.promises.writeFile(path.join(UPLOADS, `${imageId}.${ext}`), buf);
    return send(res, 201, { imageId, url: `/uploads/${imageId}.${ext}` });
  }

  if (p === '/api/shows' && m === 'POST') {
    if (limited(req)) return fail(res, 429, 'Too many requests. Try again later.');
    let body;
    try { body = JSON.parse((await readBody(req, 64 * 1024)).toString() || '{}'); } catch { return fail(res, 400, 'Invalid JSON'); }
    const imageId = String(body.imageId || '');
    if (!/^[a-f0-9]{24}$/.test(imageId)) return fail(res, 400, 'Missing imageId');
    const file = fs.readdirSync(UPLOADS).find(f => f.startsWith(imageId + '.'));
    if (!file) return fail(res, 404, 'Image not found. Upload it first.');
    const id = rid(6), deleteToken = rid(16);
    db.shows[id] = {
      id, imageId, imageFile: file, deleteToken,
      title: String(body.title || 'My drone show').replace(/[<>]/g, '').slice(0, 60) || 'My drone show',
      settings: cleanSettings(body.settings), createdAt: Date.now(), views: 0
    };
    persist();
    return send(res, 201, { id, deleteToken, imageUrl: `/uploads/${file}`, share: `/?show=${id}` });
  }

  let mt = p.match(/^\/api\/shows\/([a-f0-9]{12})$/);
  if (mt) {
    const s = db.shows[mt[1]];
    if (!s) return fail(res, 404, 'This show was not found. It may have been deleted or expired.');
    if (m === 'GET') {
      s.views++; persist();
      return send(res, 200, { id: s.id, imageId: s.imageId, title: s.title, settings: s.settings, imageUrl: `/uploads/${s.imageFile}`, createdAt: s.createdAt, views: s.views });
    }
    if (m === 'DELETE') {
      const tok = String(req.headers['x-delete-token'] || '');
      const a = Buffer.from(tok), b = Buffer.from(s.deleteToken);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return fail(res, 403, 'Not allowed.');
      delete db.shows[s.id]; removeIfUnused(s.imageFile); persist();
      return send(res, 200, { ok: true });
    }
  }
  return fail(res, 404, 'Unknown API route');
}

function removeIfUnused(file) {
  if (!Object.values(db.shows).some(s => s.imageFile === file)) fs.unlink(path.join(UPLOADS, file), () => {});
}
function cleanup() {
  const cutoff = Date.now() - TTL_DAYS * 864e5;
  for (const s of Object.values(db.shows)) if (s.createdAt < cutoff) { delete db.shows[s.id]; }
  persist();
  const used = new Set(Object.values(db.shows).map(s => s.imageFile));
  fs.readdir(UPLOADS, (e, files) => (files || []).forEach(f => {
    const fp = path.join(UPLOADS, f);
    fs.stat(fp, (er, st) => { if (!er && !used.has(f) && Date.now() - st.mtimeMs > 24 * 3600e3) fs.unlink(fp, () => {}); });
  }));
}
cleanup(); setInterval(cleanup, 6 * 3600e3).unref();

/* ---------------- static files ---------------- */
function serveFile(res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return fail(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cache-Control': cache || 'no-cache'
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed');

    let m = url.pathname.match(/^\/uploads\/([a-f0-9]{24}\.(?:jpg|png|webp|gif))$/);
    if (m) return serveFile(res, path.join(UPLOADS, m[1]), 'private, max-age=3600');

    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) return fail(res, 403, 'Forbidden');
    serveFile(res, file);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) fail(res, 500, 'Server error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  SkyCanvas is running → http://localhost:${PORT}\n  Press Ctrl+C to stop.\n`);
});