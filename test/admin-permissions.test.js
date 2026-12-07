'use strict';
// Covers: 7 verification permissions, 8 Admin role restrictions, 15 private file access, account deletion.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, ADMIN } = require('./helpers');

test('Admin roles and permissions are enforced on the server', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const sup = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const make = async (email, role) => {
    const r = await s.req('/api/admin/admins', { method: 'POST', cookie: sup.cookie, body: { fullName: `Test ${role}`, email, role, password: 'Admin-Role-Pass-2026' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return (await s.login(email, 'Admin-Role-Pass-2026', 'admin')).cookie;
  };
  const mod = await make('mod@example.com', 'content_moderator');
  const ver = await make('verify@example.com', 'verification_admin');
  const { form, values } = s.registrationForm({ email: 'pending@example.com' });
  await s.req('/api/auth/register', { method: 'POST', form });
  const pending = (await s.req('/api/admin/students?status=pending', { cookie: sup.cookie })).data.students.find((x) => x.email === values.email);

  await t.test('7. only verification roles can verify students or open ID cards', async () => {
    assert.equal((await s.req('/api/admin/students', { cookie: mod })).status, 403, 'moderator cannot list registrations');
    assert.equal((await s.req(`/api/admin/students/${pending.id}/id-card`, { cookie: mod })).status, 403, 'moderator cannot open ID cards');
    const direct = await s.req(`/api/admin/students/${pending.id}/status`, { method: 'PATCH', cookie: mod, body: { status: 'approved' } });
    assert.equal(direct.status, 403, 'moderator cannot approve via verification API');
    const bypass = await s.req(`/api/admin/users/${pending.id}/status`, { method: 'PATCH', cookie: mod, body: { status: 'approved', note: 'Trying a bypass route here.' } });
    assert.equal(bypass.status, 403, 'moderator cannot approve via account-management API');
    const card = await fetch(`${s.baseUrl}/api/admin/students/${pending.id}/id-card`, { headers: { cookie: ver } });
    assert.equal(card.status, 200, 'verification admin can open the ID card');
    assert.match(card.headers.get('cache-control'), /no-store/);
    const ok = await s.req(`/api/admin/students/${pending.id}/status`, { method: 'PATCH', cookie: ver, body: { status: 'approved' } });
    assert.equal(ok.status, 200);
    const again = await s.req(`/api/admin/students/${pending.id}/status`, { method: 'PATCH', cookie: ver, body: { status: 'rejected', note: 'Changing my mind now.' } });
    assert.equal(again.status, 409, 'invalid status transition is rejected');
    const log = await s.req('/api/admin/activity?q=ID-card', { cookie: sup.cookie });
    assert.ok(log.data.activity.some((a) => a.action === 'student-id-card-viewed'), 'ID-card access is audited');
  });

  await t.test('8. role restrictions: moderators and verifiers cannot manage Admins; verifiers cannot moderate', async () => {
    assert.equal((await s.req('/api/admin/admins', { cookie: mod })).status, 403);
    assert.equal((await s.req('/api/admin/admins', { method: 'POST', cookie: ver, body: { fullName: 'X Y Z', email: 'x@example.com', role: 'super_admin', password: 'Some-Pass-2026-x' } })).status, 403);
    assert.equal((await s.req('/api/admin/posts', { method: 'POST', cookie: ver, body: { type: 'announcement', title: 'Hello there', body: 'Twenty characters at least here.' } })).status, 403);
    assert.equal((await s.req('/api/admin/summary', { cookie: ver })).status, 200, 'all Admin roles can view the dashboard');
    const student = await s.login('pending@example.com', values.password, 'student');
    assert.equal((await s.req('/api/admin/summary', { cookie: student.cookie })).status, 403, 'students cannot use Admin APIs');
    assert.equal((await s.login('pending@example.com', values.password, 'admin')).status, 403, 'students cannot sign in to the Admin portal');
    const me = (await s.req('/api/auth/me', { cookie: sup.cookie })).data.user;
    assert.equal((await s.req(`/api/admin/admins/${me.id}`, { method: 'PATCH', cookie: sup.cookie, body: { status: 'suspended' } })).status, 409, 'cannot suspend yourself');
  });

  await t.test('8b. role change takes effect immediately and the last Super Admin is protected', async () => {
    const admins = (await s.req('/api/admin/admins', { cookie: sup.cookie })).data.admins;
    const modRow = admins.find((a) => a.email === 'mod@example.com');
    const r = await s.req(`/api/admin/admins/${modRow.id}`, { method: 'PATCH', cookie: sup.cookie, body: { role: 'verification_admin' } });
    assert.equal(r.status, 200);
    assert.equal((await s.req('/api/admin/summary', { cookie: mod })).status, 401, 'old session ended after role change');
    const second = await make('super2@example.com', 'super_admin');
    const me = (await s.req('/api/auth/me', { cookie: sup.cookie })).data.user;
    const sup2Row = (await s.req('/api/admin/admins', { cookie: sup.cookie })).data.admins.find((a) => a.email === 'super2@example.com');
    assert.equal((await s.req(`/api/admin/admins/${sup2Row.id}`, { method: 'PATCH', cookie: sup.cookie, body: { status: 'suspended' } })).status, 200);
    assert.equal((await s.req(`/api/admin/admins/${me.id}`, { method: 'PATCH', cookie: second, body: { status: 'suspended' } })).status, 401, 'suspended Admin session is invalid');
  });

  await t.test('15. private ID-card files cannot be reached without permission', async () => {
    const files = fs.readdirSync(path.join(s.tempRoot, 'id_cards'));
    assert.ok(files.length >= 1);
    for (const p of [`/${files[0]}`, `/id_cards/${files[0]}`, `/private_storage/id_cards/${files[0]}`, `/../private_storage/id_cards/${files[0]}`]) {
      const r = await fetch(`${s.baseUrl}${p}`);
      assert.notEqual(r.status, 200, `${p} must not serve the file`);
    }
    assert.equal((await s.req(`/api/admin/students/${pending.id}/id-card`)).status, 401, 'signed-out request is refused');
    const student = await s.login('pending@example.com', values.password, 'student');
    assert.equal((await s.req(`/api/admin/students/${pending.id}/id-card`, { cookie: student.cookie })).status, 403, 'the student themself cannot use the Admin file route');
  });

  await t.test('account deletion removes personal data and the ID-card file', async () => {
    const st = await s.approvedStudent(sup.cookie, { email: 'delete.me@example.com' });
    const before = fs.readdirSync(path.join(s.tempRoot, 'id_cards')).length;
    const wrong = await s.req('/api/auth/delete-account', { method: 'POST', cookie: st.cookie, body: { password: 'nope', confirm: 'DELETE' } });
    assert.equal(wrong.status, 400);
    const ok = await s.req('/api/auth/delete-account', { method: 'POST', cookie: st.cookie, body: { password: st.password, confirm: 'DELETE' } });
    assert.equal(ok.status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(fs.readdirSync(path.join(s.tempRoot, 'id_cards')).length, before - 1, 'ID card file removed');
    assert.equal((await s.login('delete.me@example.com', st.password)).status, 401, 'cannot sign in again');
    const users = (await s.req('/api/admin/users?q=delete.me', { cookie: sup.cookie })).data.users;
    assert.equal(users.length, 0, 'personal data no longer searchable');
  });
});
