'use strict';
// Covers: 1 registration, 2 invalid registration, 3 hashing + login, 4 invalid login + rate limiting,
//         5 logout + protected routes, 6 pending/rejected/suspended restrictions, CSRF protection.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { startServer, ADMIN } = require('./helpers');

test('authentication and student verification workflow', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  assert.equal(admin.status, 200, 'seed Super Admin can sign in');

  await t.test('1. new student registration is stored as pending with a private ID card', async () => {
    const { form, values } = s.registrationForm({ email: 'new.student@example.com', rollNumber: '2310000001' });
    const r = await s.req('/api/auth/register', { method: 'POST', form });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.status, 'pending');
    const db = new DatabaseSync(s.dbPath);
    const row = db.prepare('SELECT * FROM users WHERE email=?').get(values.email);
    db.close();
    assert.equal(row.status, 'pending');
    assert.ok(row.id_card_filename, 'ID card filename stored');
    const pub = await fetch(`${s.baseUrl}/${row.id_card_filename}`);
    assert.equal(pub.status, 404, 'ID card is not reachable as a public static file');
  });

  await t.test('2. invalid registration data is rejected', async () => {
    const cases = [
      [{ email: 'not-an-email' }, {}],
      [{ password: 'short1' }, {}],
      [{ password: 'onlyletterspassword' }, {}],
      [{ department: 'Fake Department' }, {}],
      [{ session: 'next year' }, {}],
      [{}, { file: null }],
      [{}, { file: Buffer.from('this is not an image'), type: 'image/png' }],
      [{}, { file: Buffer.from('GIF89a'), type: 'image/gif', name: 'x.gif' }]
    ];
    for (const [fields, fileOpts] of cases) {
      const { form } = s.registrationForm(fields, fileOpts);
      const r = await s.req('/api/auth/register', { method: 'POST', form });
      assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(fields)} ${JSON.stringify(Object.keys(fileOpts))}: ${JSON.stringify(r.data)}`);
    }
    const { form } = s.registrationForm({ email: 'new.student@example.com' });
    const dup = await s.req('/api/auth/register', { method: 'POST', form });
    assert.equal(dup.status, 409, 'duplicate email is rejected');
  });

  await t.test('6. pending students can sign in but only read (V4)', async () => {
    const r = await s.login('new.student@example.com', 'Rajshahi-Campus-2026', 'student');
    assert.equal(r.status, 200, 'pending students may sign in');
    assert.equal(r.data.user.status, 'pending');
    assert.equal((await s.req('/api/posts', { cookie: r.cookie })).status, 200, 'newsfeed is readable');
    const write = await s.req('/api/profile', { method: 'PUT', cookie: r.cookie, body: { bio: 'hello' } });
    assert.equal(write.status, 403);
    assert.equal(write.data.code, 'VERIFICATION_PENDING');
  });

  await t.test('3. password is hashed and an approved student can sign in', async () => {
    const st = await s.approvedStudent(admin.cookie, { email: 'approved@example.com' });
    const db = new DatabaseSync(s.dbPath);
    const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(st.id);
    db.close();
    assert.notEqual(row.password_hash, st.password, 'password is not stored in plain text');
    assert.ok(!row.password_hash.includes(st.password));
    const me = await s.req('/api/auth/me', { cookie: st.cookie });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.role, 'student');
    assert.equal(me.data.user.password_hash, undefined, 'hash never leaves the server');
    const page = await s.req('/app', { cookie: st.cookie });
    assert.equal(page.status, 200, 'approved student receives the workspace page');
  });

  await t.test('4. wrong credentials are rejected and repeated attempts are rate limited', async () => {
    const wrong = await s.login('approved@example.com', 'Wrong-password-123', 'student');
    assert.equal(wrong.status, 401);
    const unknown = await s.login('nobody@example.com', 'Wrong-password-123', 'student');
    assert.equal(unknown.status, 401);
    assert.equal(unknown.data.error, wrong.data.error, 'same message whether or not the email exists');
    const limited = await startServer({ env: { AUTH_RATE_LIMIT: '3' } });
    try {
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await limited.login('x@example.com', 'Wrong-password-1')).status);
      assert.deepEqual(codes.slice(0, 3), [401, 401, 401]);
      assert.equal(codes[4], 429, `rate limiting applies: ${codes}`);
    } finally { await limited.stop(); }
  });

  await t.test('5. logout ends the session; protected routes require sign-in', async () => {
    const st = await s.login('approved@example.com', 'Rajshahi-Campus-2026', 'student');
    assert.equal((await s.req('/api/profile', { cookie: st.cookie })).status, 200);
    const out = await s.req('/api/auth/logout', { method: 'POST', cookie: st.cookie });
    assert.equal(out.status, 200);
    assert.equal((await s.req('/api/profile', { cookie: st.cookie })).status, 401, 'old cookie no longer works');
    for (const path of ['/api/profile', '/api/projects', '/api/posts', '/api/messages/x', '/api/admin/summary', '/api/admin/students']) {
      assert.equal((await s.req(path)).status, 401, `${path} requires sign-in`);
    }
    const page = await s.req('/app');
    assert.equal(page.status, 302, 'workspace page redirects when signed out');
    const adminPage = await s.req('/admin', { cookie: st.cookie });
    assert.equal(adminPage.status, 302);
  });

  await t.test('6b. rejected and suspended accounts are blocked, including existing sessions', async () => {
    const { form, values } = s.registrationForm({ email: 'reject.me@example.com' });
    await s.req('/api/auth/register', { method: 'POST', form });
    const list = await s.req(`/api/admin/students?status=pending&q=reject.me`, { cookie: admin.cookie });
    const id = list.data.students[0].id;
    const noReason = await s.req(`/api/admin/students/${id}/status`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'rejected', note: 'no' } });
    assert.equal(noReason.status, 400, 'rejection needs a reason');
    await s.req(`/api/admin/students/${id}/status`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'rejected', note: 'ID card photo is unreadable.' } });
    const r = await s.login(values.email, values.password, 'student');
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'STUDENT_REJECTED');
    assert.match(r.data.error, /unreadable/);

    const st = await s.approvedStudent(admin.cookie, { email: 'suspend.me@example.com' });
    assert.equal((await s.req('/api/profile', { cookie: st.cookie })).status, 200);
    const sus = await s.req(`/api/admin/users/${st.id}/status`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'suspended', note: 'Repeated spam posting.' } });
    assert.equal(sus.status, 200);
    assert.equal((await s.req('/api/profile', { cookie: st.cookie })).status, 401, 'existing session stops working');
    assert.equal((await s.login(st.email, st.password, 'student')).data.code, 'ACCOUNT_SUSPENDED');
  });

  await t.test('CSRF: mutations need the security header and a same-origin Origin', async () => {
    const st = await s.login('approved@example.com', 'Rajshahi-Campus-2026', 'student');
    const noHeader = await s.req('/api/profile', { method: 'PUT', cookie: st.cookie, csrf: false, body: { bio: 'x' } });
    assert.equal(noHeader.status, 403);
    assert.equal(noHeader.data.code, 'CSRF_HEADER_MISSING');
    const evil = await s.req('/api/profile', { method: 'PUT', cookie: st.cookie, origin: 'https://evil.example', body: { bio: 'x' } });
    assert.equal(evil.status, 403);
    assert.equal(evil.data.code, 'CROSS_ORIGIN_BLOCKED');
  });

  await t.test('student can change password; other sessions end', async () => {
    const a = await s.login('approved@example.com', 'Rajshahi-Campus-2026', 'student');
    const b = await s.login('approved@example.com', 'Rajshahi-Campus-2026', 'student');
    const weak = await s.req('/api/auth/change-password', { method: 'POST', cookie: a.cookie, body: { currentPassword: 'Rajshahi-Campus-2026', newPassword: 'short' } });
    assert.equal(weak.status, 400);
    const ok = await s.req('/api/auth/change-password', { method: 'POST', cookie: a.cookie, body: { currentPassword: 'Rajshahi-Campus-2026', newPassword: 'New-Campus-Pass-2027' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal((await s.req('/api/profile', { cookie: b.cookie })).status, 401, 'other device signed out');
    assert.equal((await s.login('approved@example.com', 'New-Campus-Pass-2027', 'student')).status, 200);
  });
});
