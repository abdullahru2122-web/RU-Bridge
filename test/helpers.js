'use strict';

/* Shared helpers for the integration tests. Each test file starts its own server on a free port
   with a temporary database, so tests never touch data/ru_bridge.sqlite. */
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const projectRoot = path.resolve(__dirname, '..');
const children = new Set();
// Make sure no test server is left running, even when an assertion fails half-way.
require('node:test').after(() => { for (const c of children) if (c.exitCode === null) c.kill('SIGKILL'); });
const ADMIN = { email: 'test-admin@example.com', password: 'Test-Admin-Passphrase-2026' };

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A tiny valid PNG (1x1) used as a test ID-card image. */
function pngBuffer() {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 255, 255]))), chunk('IEND', Buffer.alloc(0))]);
}

/** Starts server.js with an isolated database. Returns helpers bound to that server. */
async function startServer({ dir, env = {} } = {}) {
  const tempRoot = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'ru-bridge-test-'));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const childEnv = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(port),
    DATABASE_PATH: path.join(tempRoot, 'test.sqlite'),
    PRIVATE_ID_DIR: path.join(tempRoot, 'id_cards'),
    SESSION_SECRET: 'test-only-session-secret-'.padEnd(64, 'x'),
    SEED_ADMIN_NAME: 'Test Super Admin',
    SEED_ADMIN_EMAIL: ADMIN.email,
    SEED_ADMIN_PASSWORD: ADMIN.password,
    AVATAR_DIR: path.join(tempRoot, 'avatars'),
    AUTH_RATE_LIMIT: '1000',
    MUTATION_RATE_LIMIT: '5000',
    ...env
  };
  const child = spawn(process.execPath, ['server.js'], { cwd: projectRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  child.once('exit', () => children.delete(child));
  let logs = '';
  child.stdout.on('data', (c) => { logs += c; });
  child.stderr.on('data', (c) => { logs += c; });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited early:\n${logs}`);
    try { const r = await fetch(`${baseUrl}/api/health`); if (r.ok) break; } catch (_) { /* not ready */ }
    await sleep(100);
    if (i === 99) throw new Error(`Server did not start:\n${logs}`);
  }

  /** JSON request. Mutations send the X-RU-Bridge header unless csrf:false. */
  async function req(endpoint, { method = 'GET', body, cookie, csrf = true, origin, form } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (origin) headers.origin = origin;
    if (method !== 'GET' && csrf) headers['x-ru-bridge'] = '1';
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(`${baseUrl}${endpoint}`, { method, headers, body: payload, redirect: 'manual' });
    let data = {};
    try { data = await res.json(); } catch (_) { /* not JSON */ }
    const set = res.headers.getSetCookie ? res.headers.getSetCookie()[0] : res.headers.get('set-cookie');
    return { status: res.status, data, headers: res.headers, cookie: set ? set.split(';')[0] : cookie };
  }
  async function login(email, password, expectedRole = 'any') {
    const r = await req('/api/auth/login', { method: 'POST', body: { email, password, expectedRole } });
    return r;
  }
  function registrationForm(fields = {}, { file = pngBuffer(), type = 'image/png', name = 'id.png' } = {}) {
    const form = new FormData();
    const values = { fullName: 'Test Student', department: 'Physics', session: '2023-24', rollNumber: `R${Date.now()}${Math.floor(Math.random() * 1000)}`, email: `s${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`, password: 'Rajshahi-Campus-2026', ...fields };
    for (const [k, v] of Object.entries(values)) form.append(k, v);
    if (file) form.append('studentIdCard', new Blob([file], { type }), name);
    return { form, values };
  }
  /** Registers a student and has the Super Admin approve them. Returns { id, email, password, cookie }. */
  async function approvedStudent(adminCookie, fields = {}) {
    const { form, values } = registrationForm(fields);
    const reg = await req('/api/auth/register', { method: 'POST', form });
    if (reg.status !== 201) throw new Error(`register failed: ${JSON.stringify(reg.data)}`);
    const list = await req(`/api/admin/students?status=pending&q=${encodeURIComponent(values.email)}`, { cookie: adminCookie });
    const id = list.data.students[0].id;
    const ok = await req(`/api/admin/students/${id}/status`, { method: 'PATCH', cookie: adminCookie, body: { status: 'approved' } });
    if (ok.status !== 200) throw new Error(`approve failed: ${JSON.stringify(ok.data)}`);
    const signIn = await login(values.email, values.password, 'student');
    return { id, email: values.email, password: values.password, cookie: signIn.cookie, name: values.fullName };
  }
  async function stop() {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  }
  return { baseUrl, req, login, registrationForm, approvedStudent, stop, tempRoot, dbPath: childEnv.DATABASE_PATH, logs: () => logs };
}

module.exports = { startServer, ADMIN, pngBuffer, sleep };
