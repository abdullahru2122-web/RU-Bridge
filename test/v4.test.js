'use strict';
// V4 features: pending access control (12A–F), short posts, locked identity fields, privacy, profile pictures,
// six-digit development Admin password, Home statistics and new Collaboration Tools categories.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { startServer, ADMIN, pngBuffer } = require('./helpers');
const { adminPasswordProblem } = require('../src/lib/passwords');

const noPrivateKeys = (obj, label) => {
  const text = JSON.stringify(obj);
  for (const key of ['"email"', '"rollNumber"', '"roll_number"', '"password_hash"', '"phone"', '"isDemo"', '"is_demo"', '"demoUsername"']) {
    assert.ok(!text.includes(key), `${label} must not contain ${key}`);
  }
};

test('V4 workflows', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const author = await s.approvedStudent(admin.cookie, { fullName: 'Verified Author', department: 'Physics' });
  const post = await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'general', body: 'Library is open late tonight.' } });
  await s.req(`/api/admin/posts/${post.data.post.id}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'approve' } });
  const proj = await s.req('/api/projects', { method: 'POST', cookie: author.cookie, body: { title: 'Solar test', projectArea: 'Renewable energy' } });
  await s.req(`/api/admin/projects/${proj.data.project.id}/review`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'approved' } });

  let pendingCookie;
  let pendingId;
  await t.test('12-1. a new user registers and is signed in immediately', async () => {
    const { form } = s.registrationForm({ fullName: 'New Pending User', email: 'pending.v4@example.com', rollNumber: '2410555001' });
    const r = await s.req('/api/auth/register', { method: 'POST', form });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.redirect, '/app');
    pendingCookie = r.cookie;
    const me = await s.req('/api/auth/me', { cookie: pendingCookie });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.status, 'pending');
    assert.equal(me.data.user.verified, false);
    pendingId = me.data.user.id;
    assert.equal((await s.req('/app', { cookie: pendingCookie })).status, 200, 'workspace page opens');
  });

  await t.test('12-2. the pending user can read the Newsfeed and Home panels', async () => {
    const feed = await s.req('/api/posts', { cookie: pendingCookie });
    assert.equal(feed.status, 200);
    assert.ok(feed.data.posts.some((p) => p.id === post.data.post.id));
    assert.equal((await s.req(`/api/posts/${post.data.post.id}`, { cookie: pendingCookie })).status, 200);
    assert.equal((await s.req('/api/home', { cookie: pendingCookie })).status, 200);
    assert.equal((await s.req('/api/notifications', { cookie: pendingCookie })).status, 200);
  });

  await t.test('12-3/4/5. pending users cannot open profiles, projects, post, comment, message or request (API and URL)', async () => {
    const denied = [
      ['GET', `/api/students/${author.id}`], ['GET', '/api/projects'], ['GET', `/api/projects/${proj.data.project.id}`], ['GET', '/api/matching'],
      ['GET', '/api/conversations'], ['GET', `/api/messages/${author.id}`], ['GET', '/api/clubs'], ['GET', '/api/events'], ['GET', '/api/my/posts'],
      ['POST', '/api/posts', { type: 'general', body: 'hi' }], ['POST', `/api/posts/${post.data.post.id}/comments`, { body: 'hi' }],
      ['POST', '/api/reports', { postId: post.data.post.id, category: 'spam' }], ['POST', `/api/messages/${author.id}`, { body: 'hi' }],
      ['POST', '/api/collaboration-requests', { recipientId: author.id }], ['POST', '/api/projects', { title: 'x', projectArea: 'y' }],
      ['POST', `/api/projects/${proj.data.project.id}/join-requests`, {}], ['PUT', '/api/profile', { bio: 'x' }], ['POST', '/api/clubs', { name: 'Club', category: 'other' }]
    ];
    for (const [method, path, body] of denied) {
      const r = await s.req(path, { method, cookie: pendingCookie, body });
      assert.equal(r.status, 403, `${method} ${path} should be refused, got ${r.status}`);
      assert.equal(r.data.code, 'VERIFICATION_PENDING', `${method} ${path}`);
    }
    assert.equal((await s.req('/api/admin/summary', { cookie: pendingCookie })).status, 403, 'no Admin access');
    assert.equal((await s.req('/admin', { cookie: pendingCookie })).status, 302);
  });

  await t.test('12-6/7/8. Admin approves; the same session gains access without signing in again', async () => {
    const ok = await s.req(`/api/admin/students/${pendingId}/status`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'approved' } });
    assert.equal(ok.status, 200);
    const me = await s.req('/api/auth/me', { cookie: pendingCookie });
    assert.equal(me.data.user.status, 'approved');
    const r = await s.req('/api/posts', { method: 'POST', cookie: pendingCookie, body: { type: 'hackathon', body: 'Team?' } });
    assert.equal(r.status, 201, 'now allowed with the old cookie');
    assert.equal((await s.req(`/api/students/${author.id}`, { cookie: pendingCookie })).status, 200);
  });

  await t.test('12-9. rejected and suspended accounts stay blocked', async () => {
    const { form, values } = s.registrationForm({ email: 'reject.v4@example.com', rollNumber: '2410555002' });
    const reg = await s.req('/api/auth/register', { method: 'POST', form });
    const id = (await s.req('/api/auth/me', { cookie: reg.cookie })).data.user.id;
    await s.req(`/api/admin/students/${id}/status`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'rejected', note: 'ID card does not match the name.' } });
    assert.equal((await s.req('/api/posts', { cookie: reg.cookie })).status, 401, 'session stops working after rejection');
    const login = await s.login(values.email, values.password, 'student');
    assert.equal(login.status, 403);
    assert.equal(login.data.code, 'STUDENT_REJECTED');
  });

  await t.test('short posts: one word is enough, Admin approval still required, title optional', async () => {
    const r = await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'competition', body: 'Olympiad?' } });
    assert.equal(r.status, 201);
    assert.equal(r.data.post.title, 'Olympiad?');
    assert.equal(r.data.post.status, 'pending_review');
    const feed = await s.req('/api/posts?type=competition', { cookie: author.cookie });
    assert.ok(!feed.data.posts.some((p) => p.id === r.data.post.id), 'hidden until approved');
    await s.req(`/api/admin/posts/${r.data.post.id}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'approve' } });
    assert.ok((await s.req('/api/posts?type=competition', { cookie: author.cookie })).data.posts.some((p) => p.id === r.data.post.id));
    assert.equal((await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'general', body: '   ' } })).status, 400, 'empty post refused');
    assert.equal((await s.req('/api/comments/x', { method: 'DELETE', cookie: author.cookie })).status, 404);
    const c = await s.req(`/api/posts/${post.data.post.id}/comments`, { method: 'POST', cookie: author.cookie, body: { body: 'ok' } });
    assert.equal(c.status, 201, 'two-letter comment accepted');
    for (const type of ['study-group', 'hackathon', 'competition', 'skills-services', 'lost-found']) {
      assert.equal((await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type, body: `${type} test` } })).status, 201, type);
    }
  });

  await t.test('verified identity fields are locked; only verification Admins can correct them', async () => {
    for (const field of ['fullName', 'department', 'session', 'rollNumber', 'email', 'role', 'status']) {
      const r = await s.req('/api/profile', { method: 'PUT', cookie: author.cookie, body: { [field]: 'Changed', bio: 'x' } });
      assert.equal(r.status, 403, field);
      assert.equal(r.data.code, 'LOCKED_FIELD');
    }
    const ok = await s.req('/api/profile', { method: 'PUT', cookie: author.cookie, body: { bio: 'New bio', skills: ['Python', 'LaTeX'], interests: ['solar cells'] } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data.profile.skills, ['Python', 'LaTeX']);
    const me = (await s.req('/api/auth/me', { cookie: author.cookie })).data.user;
    assert.equal(me.fullName, 'Verified Author', 'name unchanged');
    const mod = await s.req('/api/admin/admins', { method: 'POST', cookie: admin.cookie, body: { fullName: 'Mod Person', email: 'mod.v4@example.com', role: 'content_moderator', password: 'Moderator-Pass-2026' } });
    assert.equal(mod.status, 201);
    const modCookie = (await s.login('mod.v4@example.com', 'Moderator-Pass-2026', 'admin')).cookie;
    const body = { fullName: 'Verified Author Corrected', department: 'Physics', session: '2023-24', rollNumber: author.id.slice(0, 8), note: 'Spelling corrected from the ID card.' };
    assert.equal((await s.req(`/api/admin/users/${author.id}/identity`, { method: 'PATCH', cookie: modCookie, body })).status, 403, 'moderators cannot change identity');
    const fix = await s.req(`/api/admin/users/${author.id}/identity`, { method: 'PATCH', cookie: admin.cookie, body });
    assert.equal(fix.status, 200, JSON.stringify(fix.data));
    assert.equal((await s.req('/api/auth/me', { cookie: author.cookie })).data.user.fullName, 'Verified Author Corrected');
  });

  await t.test('privacy: no private fields in feeds, profiles or matching; session and phone follow the owner choice', async () => {
    const viewer = await s.approvedStudent(admin.cookie, { fullName: 'Viewer Student', department: 'Physics' });
    await s.req('/api/profile', { method: 'PUT', cookie: author.cookie, body: { phone: '+8801700000000', interests: ['solar cells'], visibility: { session: false, phone: false } } });
    await s.req('/api/profile', { method: 'PUT', cookie: viewer.cookie, body: { interests: ['solar cells'] } });
    const feed = await s.req('/api/posts', { cookie: viewer.cookie });
    noPrivateKeys(feed.data, 'feed');
    const mine = feed.data.posts.find((p) => p.authorId === author.id);
    assert.equal(mine.authorSession, '', 'session hidden when switched off');
    const prof = await s.req(`/api/students/${author.id}`, { cookie: viewer.cookie });
    noPrivateKeys({ ...prof.data.student, phone: undefined }, 'student profile');
    assert.equal(prof.data.student.phone, '', 'phone hidden by default');
    assert.equal(prof.data.student.session, '');
    const match = await s.req('/api/matching', { cookie: viewer.cookie });
    noPrivateKeys(match.data, 'matching');
    await s.req('/api/profile', { method: 'PUT', cookie: author.cookie, body: { visibility: { session: true, phone: true } } });
    const prof2 = await s.req(`/api/students/${author.id}`, { cookie: viewer.cookie });
    assert.equal(prof2.data.student.phone, '+8801700000000', 'phone shown only after opting in');
    assert.equal(prof2.data.student.session, '2023-24');
    const home = await s.req('/api/home', { cookie: viewer.cookie });
    noPrivateKeys(home.data, 'home');
  });

  await t.test('profile pictures: upload, protected delivery, type checks, removal', async () => {
    const form = new FormData();
    form.append('avatar', new Blob([pngBuffer()], { type: 'image/png' }), 'me.png');
    const up = await s.req('/api/profile/avatar', { method: 'POST', cookie: author.cookie, form });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.match(up.data.avatarUrl, /^\/api\/avatars\//);
    const withAuth = await fetch(s.baseUrl + up.data.avatarUrl, { headers: { cookie: author.cookie } });
    assert.equal(withAuth.status, 200);
    assert.equal((await fetch(s.baseUrl + up.data.avatarUrl)).status, 401, 'not public on the internet');
    const feed = await s.req('/api/posts', { cookie: author.cookie });
    assert.ok(feed.data.posts.find((p) => p.authorId === author.id).authorAvatarUrl, 'picture shown on posts');
    const bad = new FormData();
    bad.append('avatar', new Blob([Buffer.from('MZ fake exe')], { type: 'image/png' }), 'evil.png');
    assert.equal((await s.req('/api/profile/avatar', { method: 'POST', cookie: author.cookie, form: bad })).status, 400, 'fake image rejected');
    const exe = new FormData();
    exe.append('avatar', new Blob([Buffer.from('MZ')], { type: 'application/x-msdownload' }), 'x.exe');
    assert.equal((await s.req('/api/profile/avatar', { method: 'POST', cookie: author.cookie, form: exe })).status, 400, 'executable rejected');
    const del = await s.req('/api/profile/avatar', { method: 'DELETE', cookie: author.cookie });
    assert.equal(del.data.avatarUrl, null);
    assert.equal((await fetch(s.baseUrl + up.data.avatarUrl, { headers: { cookie: author.cookie } })).status, 404);
  });

  await t.test('Home statistics come from the database', async () => {
    const home = (await s.req('/api/home', { cookie: author.cookie })).data;
    const db = new DatabaseSync(s.dbPath);
    const n = (sql) => db.prepare(sql).get().n;
    assert.equal(home.stats.researchProjects, n("SELECT COUNT(*) n FROM teams WHERE review_status='approved'"));
    assert.equal(home.stats.verifiedStudents, n("SELECT COUNT(*) n FROM users WHERE role='student' AND status='approved' AND deleted_at IS NULL"));
    assert.equal(home.stats.publishedPosts, n("SELECT COUNT(*) n FROM posts WHERE status='approved'"));
    db.close();
    assert.ok(home.researchAreas.some((a) => a.name.toLowerCase() === 'renewable energy'));
    assert.ok(home.popularProjects.some((p) => p.title === 'Solar test'));
  });
});

test('six-digit Admin password: allowed in development, refused in production', async (t) => {
  assert.equal(adminPasswordProblem('123456', {}, { allowSixDigitAdminPassword: true }), '');
  assert.match(adminPasswordProblem('123456', {}, { allowSixDigitAdminPassword: false }), /local development/);
  assert.match(adminPasswordProblem('12345', {}, { allowSixDigitAdminPassword: true }), /six digits/);
  const s = await startServer({ env: { SEED_ADMIN_PASSWORD: '123456' } });
  t.after(() => s.stop());
  const a = await s.login(ADMIN.email, '123456', 'admin');
  assert.equal(a.status, 200, 'Admin signs in with 123456');
  const change = await s.req('/api/auth/change-password', { method: 'POST', cookie: a.cookie, body: { currentPassword: '123456', newPassword: '654321' } });
  assert.equal(change.status, 200, JSON.stringify(change.data));
  assert.equal((await s.login(ADMIN.email, '654321', 'admin')).status, 200);
  const db = new DatabaseSync(s.dbPath);
  const hash = db.prepare('SELECT password_hash FROM users WHERE email=?').get(ADMIN.email).password_hash;
  db.close();
  assert.ok(!hash.includes('654321'), 'stored as a hash');
  const st = await s.approvedStudent((await s.login(ADMIN.email, '654321', 'admin')).cookie);
  const studentSix = await s.req('/api/auth/change-password', { method: 'POST', cookie: st.cookie, body: { currentPassword: st.password, newPassword: '123456' } });
  assert.equal(studentSix.status, 400, 'students still need strong passwords');

  // Production refuses to create an Admin with a six-digit password.
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const path = require('node:path');
  const dir = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'ru-prod-'));
  const run = spawnSync(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'), timeout: 15000, encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production', PORT: '0', DATABASE_PATH: path.join(dir, 'p.sqlite'), PRIVATE_ID_DIR: path.join(dir, 'i'), AVATAR_DIR: path.join(dir, 'a'), SESSION_SECRET: 'p'.repeat(64), SEED_ADMIN_EMAIL: 'admin@example.com', SEED_ADMIN_PASSWORD: '123456', AUTH_RATE_LIMIT: '20', MUTATION_RATE_LIMIT: '300' }
  });
  assert.equal(run.status, 1, 'server refuses to start');
  assert.match(run.stderr, /local development/);
});
