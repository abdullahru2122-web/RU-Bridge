'use strict';
// 88 demo accounts: repeatable seeding, sign-in, Admin-only visibility, password reset, removal, production refusal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { startServer, ADMIN } = require('./helpers');

const root = path.resolve(__dirname, '..');
function seed(dir, args = [], extraEnv = {}) {
  return spawnSync(process.execPath, ['scripts/demo-data.js', ...args], {
    cwd: root, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, NODE_ENV: 'development', DATABASE_PATH: path.join(dir, 'test.sqlite'), PRIVATE_ID_DIR: path.join(dir, 'id_cards'), AVATAR_DIR: path.join(dir, 'av'), ...extraEnv }
  });
}

test('demo seed: 88 accounts, repeatable, Admin-only, removable', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ru-demo-'));
  let s = await startServer({ dir });
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const real = await s.approvedStudent(admin.cookie, { fullName: 'Real Student', email: 'real.student@example.com' });
  await s.stop();

  const first = seed(dir);
  assert.equal(first.status, 0, first.stderr);
  const second = seed(dir);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /0 new/);
  const db = new DatabaseSync(path.join(dir, 'test.sqlite'));
  const count = (sql) => db.prepare(sql).get().n;
  assert.equal(count('SELECT COUNT(*) n FROM users WHERE is_demo=1'), 88, 'exactly 88 demo accounts');
  assert.equal(count("SELECT COUNT(DISTINCT email) n FROM users WHERE is_demo=1 AND email LIKE '%@ru.com'"), 88, 'unique @ru.com emails');
  const posts = count('SELECT COUNT(*) n FROM posts');
  const firstRunPosts = count('SELECT COUNT(*) n FROM demo_records');
  assert.ok(posts >= 40 && firstRunPosts >= 80, 'content created once');
  const types = db.prepare("SELECT DISTINCT type FROM posts").all().map((r) => r.type);
  for (const tp of ['study-group', 'hackathon', 'competition', 'skills-services', 'research-project', 'general', 'lost-found']) assert.ok(types.includes(tp), tp);
  const sample = db.prepare('SELECT email, demo_username FROM users WHERE is_demo=1 ORDER BY demo_username LIMIT 3').all();
  db.close();
  assert.equal(seed(dir).status, 0);
  const db2 = new DatabaseSync(path.join(dir, 'test.sqlite'));
  assert.equal(db2.prepare('SELECT COUNT(*) n FROM posts').get().n, posts, 'third run adds no duplicate posts');
  db2.close();

  s = await startServer({ dir });
  t.after(() => s.stop());
  for (const u of sample) {
    const r = await s.login(u.email, `1234#${u.demo_username}`, 'student');
    assert.equal(r.status, 200, `${u.email} can sign in`);
  }
  const demoLogin = await s.login(sample[0].email, `1234#${sample[0].demo_username}`, 'student');
  const feed = await s.req('/api/posts?limit=30', { cookie: demoLogin.cookie });
  assert.ok(feed.data.posts.length > 10);
  assert.ok(!JSON.stringify(feed.data).includes('isDemo'), 'students never see the demo flag');
  const a = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const list = await s.req('/api/admin/users?demo=1', { cookie: a.cookie });
  assert.equal(list.data.users.length, 88);
  assert.ok(list.data.users.every((u) => u.isDemo));
  assert.ok(!JSON.stringify(list.data).includes('password'), 'no password hashes for Admins either');
  const realOnly = await s.req('/api/admin/users?demo=0', { cookie: a.cookie });
  assert.ok(realOnly.data.users.some((u) => u.email === 'real.student@example.com'));
  const target = list.data.users[0];
  await s.req('/api/auth/change-password', { method: 'POST', cookie: (await s.login(target.email, `1234#${target.demoUsername}`)).cookie, body: { currentPassword: `1234#${target.demoUsername}`, newPassword: 'Changed-Demo-Pass-99' } });
  assert.equal((await s.login(target.email, `1234#${target.demoUsername}`)).status, 401);
  const reset = await s.req(`/api/admin/users/${target.id}/reset-demo-password`, { method: 'POST', cookie: a.cookie });
  assert.equal(reset.status, 200);
  assert.equal((await s.login(target.email, `1234#${target.demoUsername}`)).status, 200, 'reset back to the demo default');
  assert.equal((await s.req(`/api/admin/users/${real.id}/reset-demo-password`, { method: 'POST', cookie: a.cookie })).status, 404, 'real accounts cannot be reset this way');
  const profile = await s.req(`/api/admin/users/${target.id}`, { cookie: a.cookie });
  assert.equal(profile.status, 200);
  assert.ok(profile.data.profile.interests.length > 0);
  await s.stop();

  const removed = seed(dir, ['--remove']);
  assert.equal(removed.status, 0, removed.stderr);
  const db3 = new DatabaseSync(path.join(dir, 'test.sqlite'));
  assert.equal(db3.prepare('SELECT COUNT(*) n FROM users WHERE is_demo=1').get().n, 0);
  assert.equal(db3.prepare("SELECT COUNT(*) n FROM users WHERE email='real.student@example.com'").get().n, 1, 'real user kept');
  db3.close();

  const prod = seed(dir, [], { NODE_ENV: 'production' });
  assert.equal(prod.status, 1, 'refused in production');
});
