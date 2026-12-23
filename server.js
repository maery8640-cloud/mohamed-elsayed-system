const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data.json');
const UPLOADS = path.join(ROOT, 'uploads');
const PUBLIC = path.join(ROOT, 'public');
const SESSION_DAYS = 180;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
fs.mkdirSync(UPLOADS, { recursive: true });

let db = null;
if (fs.existsSync(DATA)) { try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (e) { db = null; } }
if (!db) db = { users: [], sessions: {}, sites: [], drawings: [], sheets: [] };
if (!db.sites || !db.sites.length) db.sites = ['اتشيدي', 'الأوبروي', 'أمان سمر زون 2', 'فاهينا', 'البولو'].map((name, i) => ({ id: i + 1, name }));
for (const key of ['users', 'drawings', 'sheets', 'messages', 'reports', 'warehouse']) db[key] = db[key] || [];
db.sessions = db.sessions || {};
delete db.invite;

function save() { fs.writeFileSync(DATA, JSON.stringify(db, null, 2)); }
function hash(password, salt) { return crypto.scryptSync(password, salt, 64).toString('hex'); }
function send(res, code, obj, headers) { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers || {})); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise(resolve => { let data = ''; req.on('data', c => { data += c; }); req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } }); }); }
function sessionToken(req) {
  const auth = (req.headers.authorization || '').replace('Bearer ', '').trim();
  if (auth) return auth;
  for (const part of String(req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === 'session') return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return '';
}
function sessionCookie(token, remember) {
  const parts = ['session=' + encodeURIComponent(token), 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (remember) parts.push('Max-Age=' + Math.floor(SESSION_MS / 1000));
  if (process.env.RENDER) parts.push('Secure');
  return parts.join('; ');
}
function currentUser(req) {
  const token = sessionToken(req);
  const session = db.sessions[token];
  if (!session) return null;
  const userId = typeof session === 'object' ? session.userId : session;
  if (typeof session === 'object' && session.expiresAt && Date.now() > session.expiresAt) { delete db.sessions[token]; save(); return null; }
  return db.users.find(u => u.id === userId) || null;
}
function findUser(username) { const name = String(username || '').trim().toLowerCase(); return db.users.find(u => String(u.username).trim().toLowerCase() === name) || null; }

function crc32(buf) {
  let table = crc32.table;
  if (!table) { table = crc32.table = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
  let crc = 0xffffffff;
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const bodyBuf = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(bodyBuf));
  return Buffer.concat([len, bodyBuf, crc]);
}
function iconPng(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const border = x < size * 0.06 || y < size * 0.06 || x > size * 0.94 || y > size * 0.94;
      const tower = x > size * 0.38 && x < size * 0.62 && y > size * 0.22 && y < size * 0.82;
      const roof = y > size * 0.16 && y < size * 0.24 && x > size * 0.32 && x < size * 0.68;
      const color = border || roof ? [245, 179, 1, 255] : tower ? [255, 255, 255, 255] : [74, 10, 26, 255];
      row.set(color, 1 + x * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), pngChunk('IEND', Buffer.alloc(0))]);
}
const ICONS = { '/icon-192.png': iconPng(192), '/icon-512.png': iconPng(512) };

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (ICONS[url.pathname]) { res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }); return res.end(ICONS[url.pathname]); }

  if (url.pathname.startsWith('/api/')) {
    const b = req.method === 'POST' ? await body(req) : {};

    if (url.pathname === '/api/register' && req.method === 'POST') {
      const username = String(b.username || '').trim();
      const password = String(b.password || '');
      if (!username) return send(res, 400, { error: 'اكتب الإيميل أو اسم المستخدم' });
      if (password.length < 4) return send(res, 400, { error: 'كلمة المرور قصيرة، اكتب 4 أحرف على الأقل' });
      if (password !== String(b.confirmPassword || '')) return send(res, 400, { error: 'كلمتا المرور غير متطابقتين' });
      if (findUser(username)) return send(res, 400, { error: 'اسم المستخدم موجود، سجل الدخول بدل إنشاء حساب' });
      const salt = crypto.randomBytes(16).toString('hex');
      const user = { id: Date.now(), username, salt, pass: hash(password, salt), admin: db.users.length === 0 };
      db.users.push(user); save();
      return send(res, 201, { ok: true, username: user.username, admin: user.admin, message: 'تم إنشاء الحساب بنجاح، سجل الدخول الآن' });
    }

    if (url.pathname === '/api/login' && req.method === 'POST') {
      const user = findUser(b.username);
      if (!user || hash(String(b.password || ''), user.salt) !== user.pass) return send(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      const remember = b.remember !== false;
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = Date.now() + SESSION_MS;
      db.sessions[token] = { userId: user.id, expiresAt, remember }; save();
      return send(res, 200, { token, username: user.username, admin: user.admin, expiresAt, sessionDays: SESSION_DAYS }, { 'Set-Cookie': sessionCookie(token, remember) });
    }

    if (url.pathname === '/api/logout' && req.method === 'POST') {
      delete db.sessions[sessionToken(req)]; save();
      return send(res, 200, { ok: true }, { 'Set-Cookie': 'session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
    }

    const user = currentUser(req);
    if (!user) return send(res, 401, { error: 'سجل الدخول الأول' });

    if (url.pathname === '/api/state') {
      const token = sessionToken(req);
      const session = db.sessions[token];
      let headers = {};
      if (session && typeof session === 'object' && session.remember) { session.expiresAt = Date.now() + SESSION_MS; save(); headers = { 'Set-Cookie': sessionCookie(token, true) }; }
      return send(res, 200, {
        sites: db.sites, drawings: db.drawings, sheets: db.sheets, messages: db.messages,
        reports: db.reports, warehouse: db.warehouse,
        members: db.users.map(u => ({ username: u.username, admin: !!u.admin })),
        username: user.username, admin: user.admin
      }, headers);
    }

    if (url.pathname === '/api/message' && req.method === 'POST') {
      const text = String(b.text || '').trim();
      if (!text) return send(res, 400, { error: 'اكتب الرسالة الأول' });
      const message = { id: Date.now(), room: ['work', 'group', 'private'].includes(b.room) ? b.room : 'group', to: String(b.to || ''), text, by: user.username, at: new Date().toISOString() };
      db.messages.push(message); save();
      return send(res, 201, message);
    }

    if (url.pathname === '/api/report' && req.method === 'POST') {
      const report = { id: Date.now(), type: b.type === 'problem' ? 'problem' : 'tamam', siteId: +b.siteId || null, building: String(b.building || ''), note: String(b.note || ''), by: user.username, at: new Date().toISOString() };
      db.reports.push(report); save();
      return send(res, 201, report);
    }

    if (url.pathname === '/api/warehouse' && req.method === 'POST') {
      const name = String(b.name || '').trim();
      if (!name) return send(res, 400, { error: 'اكتب اسم الصنف' });
      const item = { id: Date.now(), name, qty: +b.qty || 0, unit: String(b.unit || ''), location: String(b.location || ''), by: user.username, at: new Date().toISOString() };
      db.warehouse.push(item); save();
      return send(res, 201, item);
    }

    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const buf = Buffer.from(b.dataBase64 || '', 'base64');
      if (!buf.length) return send(res, 400, { error: 'ملف فاضي' });
      const safe = path.basename(b.fileName || 'drawing').replace(/[^\w.\- ]/g, '_');
      const stored = Date.now() + '-' + safe;
      fs.writeFileSync(path.join(UPLOADS, stored), buf);
      const drawing = { id: Date.now(), siteId: +b.siteId, building: String(b.building || ''), band: String(b.band || 'إنشائي'), kind: b.kind === 'highlight' ? 'highlight' : 'drawing', fileName: b.fileName || safe, stored, size: buf.length, by: user.username, at: new Date().toISOString() };
      db.drawings.push(drawing); save();
      return send(res, 201, drawing);
    }

    const download = url.pathname.match(/^\/api\/drawings\/(\d+)\/download$/);
    if (download && req.method === 'GET') {
      const drawing = db.drawings.find(d => d.id === +download[1]);
      const filePath = drawing && path.join(UPLOADS, path.basename(drawing.stored || ''));
      if (!drawing || !fs.existsSync(filePath)) return send(res, 404, { error: 'الملف مش موجود' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(drawing.fileName) });
      return fs.createReadStream(filePath).pipe(res);
    }

    if (url.pathname === '/api/sheet' && req.method === 'POST') {
      const sheet = { id: Date.now(), siteId: +b.siteId, building: String(b.building || ''), element: String(b.element || ''), qty: +b.qty || 0, unit: String(b.unit || ''), by: user.username, at: new Date().toISOString() };
      db.sheets.push(sheet); save();
      return send(res, 201, sheet);
    }

    return send(res, 404, { error: 'مش موجود' });
  }

  const file = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const filePath = path.join(PUBLIC, file);
  if (!filePath.startsWith(PUBLIC) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}).listen(PORT, () => console.log('Mohamed Elsayed System on', PORT));
