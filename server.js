const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data.json');
const UPLOADS = path.join(ROOT, 'uploads');
const PUBLIC = path.join(ROOT, 'public');

fs.mkdirSync(UPLOADS, { recursive: true });

let db = null;
if (fs.existsSync(DATA)) {
  try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (e) { db = null; }
}
if (!db) {
  db = {
    users: [],
    sessions: {},
    sites: ['اتشيدي', 'الأوبروي', 'أمان سمر زون 2', 'فاهينا', 'البولو'].map((name, i) => ({ id: i + 1, name })),
    drawings: [],
    sheets: []
  };
}
db.users = db.users || [];
db.sessions = db.sessions || {};
db.sites = db.sites || [];
db.drawings = db.drawings || [];
db.sheets = db.sheets || [];
delete db.invite;

function save() { fs.writeFileSync(DATA, JSON.stringify(db, null, 2)); }
function hash(password, salt) { return crypto.scryptSync(password, salt, 64).toString('hex'); }
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}
function currentUser(req) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const id = db.sessions[token];
  return db.users.find(u => u.id === id) || null;
}
function findUser(username) {
  const name = String(username || '').trim().toLowerCase();
  return db.users.find(u => String(u.username).trim().toLowerCase() === name) || null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname.startsWith('/api/')) {
    const b = req.method === 'POST' ? await body(req) : {};

    if (url.pathname === '/api/register' && req.method === 'POST') {
      const username = String(b.username || '').trim();
      const password = String(b.password || '');
      const confirmPassword = String(b.confirmPassword || '');
      if (!username) return send(res, 400, { error: 'اكتب الإيميل أو اسم المستخدم' });
      if (password.length < 4) return send(res, 400, { error: 'كلمة المرور قصيرة، اكتب 4 أحرف على الأقل' });
      if (password !== confirmPassword) return send(res, 400, { error: 'كلمتا المرور غير متطابقتين' });
      if (findUser(username)) return send(res, 400, { error: 'اسم المستخدم موجود، سجل الدخول بدل إنشاء حساب' });
      const salt = crypto.randomBytes(16).toString('hex');
      const user = {
        id: Date.now(),
        username,
        salt,
        pass: hash(password, salt),
        admin: db.users.length === 0
      };
      db.users.push(user);
      save();
      return send(res, 201, { ok: true, username: user.username, admin: user.admin, message: 'تم إنشاء الحساب بنجاح، سجل الدخول الآن' });
    }

    if (url.pathname === '/api/login' && req.method === 'POST') {
      const user = findUser(b.username);
      if (!user || hash(String(b.password || ''), user.salt) !== user.pass) {
        return send(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      }
      const token = crypto.randomBytes(32).toString('hex');
      db.sessions[token] = user.id;
      save();
      return send(res, 200, { token, username: user.username, admin: user.admin });
    }

    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const token = (req.headers.authorization || '').replace('Bearer ', '');
      delete db.sessions[token];
      save();
      return send(res, 200, { ok: true });
    }

    const user = currentUser(req);
    if (!user) return send(res, 401, { error: 'سجل الدخول الأول' });

    if (url.pathname === '/api/state') {
      return send(res, 200, { sites: db.sites, drawings: db.drawings, sheets: db.sheets, username: user.username, admin: user.admin });
    }

    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const buf = Buffer.from(b.dataBase64 || '', 'base64');
      if (!buf.length) return send(res, 400, { error: 'ملف فاضي' });
      const safe = path.basename(b.fileName || 'drawing').replace(/[^\w.\- ]/g, '_');
      const stored = Date.now() + '-' + safe;
      fs.writeFileSync(path.join(UPLOADS, stored), buf);
      const drawing = {
        id: Date.now(),
        siteId: +b.siteId,
        building: b.building || '',
        band: b.band || 'إنشائي',
        fileName: b.fileName || safe,
        stored,
        by: user.username,
        at: new Date().toISOString()
      };
      db.drawings.push(drawing);
      save();
      return send(res, 200, drawing);
    }

    if (url.pathname === '/api/sheet' && req.method === 'POST') {
      const sheet = { id: Date.now(), siteId: +b.siteId, building: b.building || '', element: b.element || '', qty: +b.qty || 0, unit: b.unit || '', by: user.username, at: new Date().toISOString() };
      db.sheets.push(sheet);
      save();
      return send(res, 200, sheet);
    }

    return send(res, 404, { error: 'مش موجود' });
  }

  const file = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const filePath = path.join(PUBLIC, file);
  if (!filePath.startsWith(PUBLIC) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}).listen(PORT, () => console.log('Mohamed Elsayed System on', PORT));
