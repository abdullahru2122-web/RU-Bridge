'use strict';
// Covers: 16 database migration and restart behaviour (no data loss, no Admin reset).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDatabase } = require('../src/db/database');
const { migrations } = require('../src/db/migrations');
const { startServer, ADMIN } = require('./helpers');

test('16a. migrations: fresh database, legacy V2.1 upgrade with backup, idempotent re-run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ru-bridge-mig-'));
  const fresh = openDatabase(path.join(dir, 'fresh.sqlite'), { log: () => {} });
  assert.deepEqual(fresh.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version), migrations.map((m) => m.version));
  fresh.close();

  // Simulate a V2.1.1 database (no schema_migrations table) that already contains data.
  const legacyPath = path.join(dir, 'legacy.sqlite');
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec('PRAGMA foreign_keys=ON');
  legacy.exec(migrations[0].sql);
  const at = new Date().toISOString();
  legacy.prepare("INSERT INTO users(id,full_name,email,password_hash,role,status,created_at,updated_at) VALUES('u1','Old Student','old@example.com','x','student','approved',?,?)").run(at, at);
  legacy.prepare("INSERT INTO teams(id,owner_id,title,description,project_area,capacity,status,created_at,updated_at) VALUES('t1','u1','Old team','An older team description','Area',4,'open',?,?)").run(at, at);
  legacy.prepare("INSERT INTO team_members VALUES('t1','u1','owner','accepted','u1',?,?)").run(at, at);
  legacy.close();

  const upgraded = openDatabase(legacyPath, { log: () => {} });
  assert.equal(upgraded.prepare('SELECT full_name FROM users WHERE id=?').get('u1').full_name, 'Old Student', 'user kept');
  assert.equal(upgraded.prepare('SELECT review_status FROM teams WHERE id=?').get('t1').review_status, 'approved', 'existing teams stay visible');
  assert.equal(upgraded.prepare('SELECT status FROM team_members WHERE team_id=?').get('t1').status, 'accepted', 'membership kept');
  upgraded.prepare("INSERT INTO team_members(team_id,user_id,role,status,created_at,updated_at) VALUES('t1','u1x','member','requested',?,?)");
  upgraded.close();
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).length >= 1, 'backup written before migrating');
  const again = openDatabase(legacyPath, { log: () => {} });
  assert.equal(again.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, migrations.length, 're-opening applies nothing twice');
  again.close();
});

test('16b. restart keeps data and never resets or reactivates the seed Admin', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ru-bridge-restart-'));
  let s = await startServer({ dir });
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const st = await s.approvedStudent(admin.cookie, { email: 'persist@example.com' });
  await s.req('/api/profile', { method: 'PUT', cookie: st.cookie, body: { interests: ['persistence'] } });
  // Change the Admin password, then create a second Super Admin who suspends the seed Admin.
  await s.req('/api/auth/change-password', { method: 'POST', cookie: admin.cookie, body: { currentPassword: ADMIN.password, newPassword: 'Changed-Admin-Pass-2027' } });
  const a2 = await s.login(ADMIN.email, 'Changed-Admin-Pass-2027', 'admin');
  await s.req('/api/admin/admins', { method: 'POST', cookie: a2.cookie, body: { fullName: 'Second Super', email: 'second@example.com', role: 'super_admin', password: 'Another-Super-2026' } });
  const second = await s.login('second@example.com', 'Another-Super-2026', 'admin');
  const seedRow = (await s.req('/api/admin/admins', { cookie: second.cookie })).data.admins.find((a) => a.email === ADMIN.email);
  assert.equal((await s.req(`/api/admin/admins/${seedRow.id}`, { method: 'PATCH', cookie: second.cookie, body: { status: 'suspended' } })).status, 200);
  await s.stop();

  s = await startServer({ dir }); // same database, same .env seed values
  try {
    const login = await s.login('persist@example.com', st.password, 'student');
    assert.equal(login.status, 200, 'student account survived restart');
    assert.deepEqual((await s.req('/api/profile', { cookie: login.cookie })).data.profile.interests, ['persistence']);
    const seedOld = await s.login(ADMIN.email, ADMIN.password, 'admin');
    assert.equal(seedOld.status, 401, 'seed password from .env was NOT restored');
    const seedNew = await s.login(ADMIN.email, 'Changed-Admin-Pass-2027', 'admin');
    assert.equal(seedNew.status, 403, 'suspended seed Admin stays suspended');
    assert.equal(seedNew.data.code, 'ADMIN_INACTIVE');
    const sessionKept = await s.req('/api/auth/me', { cookie: second.cookie });
    assert.equal(sessionKept.status, 200, 'sessions are stored in SQLite and survive a restart');
  } finally { await s.stop(); }
});
