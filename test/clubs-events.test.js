'use strict';
// Covers: 13 club membership, 14 event registration and cancellation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { startServer, ADMIN } = require('./helpers');

test('clubs, events and volunteering', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const founder = await s.approvedStudent(admin.cookie, { fullName: 'Club Founder' });
  const member = await s.approvedStudent(admin.cookie, { fullName: 'Club Member' });
  const other = await s.approvedStudent(admin.cookie, { fullName: 'Other Student' });

  await t.test('13. club approval and membership workflow', async () => {
    const c = await s.req('/api/clubs', { method: 'POST', cookie: founder.cookie, body: { name: 'Robotics Circle', category: 'technology', description: 'We build small robots every weekend together.' } });
    assert.equal(c.status, 201);
    const clubId = c.data.clubId;
    assert.equal((await s.req(`/api/clubs/${clubId}/join`, { method: 'POST', cookie: member.cookie })).status, 404, 'cannot join a club waiting for review');
    assert.ok(!(await s.req('/api/clubs', { cookie: member.cookie })).data.clubs.some((x) => x.id === clubId), 'pending club hidden from others');
    const noReason = await s.req(`/api/admin/community/club/${clubId}`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'rejected' } });
    assert.equal(noReason.status, 400);
    assert.equal((await s.req(`/api/admin/community/club/${clubId}`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'approved' } })).status, 200);
    assert.equal((await s.req(`/api/clubs/${clubId}/join`, { method: 'POST', cookie: member.cookie })).status, 201);
    assert.equal((await s.req(`/api/clubs/${clubId}/join`, { method: 'POST', cookie: member.cookie })).status, 409, 'no duplicate membership');
    assert.equal((await s.req(`/api/clubs/${clubId}/members`, { cookie: other.cookie })).status, 404, 'only the manager sees requests');
    assert.equal((await s.req(`/api/clubs/${clubId}/members/${member.id}`, { method: 'PATCH', cookie: member.cookie, body: { status: 'active' } })).status, 404, 'cannot approve yourself');
    assert.equal((await s.req(`/api/clubs/${clubId}/members/${member.id}`, { method: 'PATCH', cookie: founder.cookie, body: { status: 'active' } })).status, 200);
    const list = (await s.req('/api/clubs', { cookie: member.cookie })).data.clubs.find((x) => x.id === clubId);
    assert.equal(list.myMembershipStatus, 'active');
    assert.equal(list.memberCount, 2);
    assert.equal((await s.req(`/api/clubs/${clubId}/membership`, { method: 'DELETE', cookie: founder.cookie })).status, 409, 'founder cannot leave');
    assert.equal((await s.req(`/api/clubs/${clubId}/membership`, { method: 'DELETE', cookie: member.cookie })).status, 200);
    const db = new DatabaseSync(s.dbPath);
    const n = db.prepare('SELECT COUNT(*) AS n FROM club_members WHERE club_id=? AND user_id=?').get(clubId, member.id).n;
    db.close();
    assert.equal(n, 0);
  });

  await t.test('14. event registration, capacity, cancellation and past events', async () => {
    const future = new Date(Date.now() + 3 * 864e5).toISOString();
    const past = await s.req('/api/events', { method: 'POST', cookie: founder.cookie, body: { title: 'Old event here', kind: 'event', startsAt: new Date(Date.now() - 864e5).toISOString(), venue: 'Hall', description: 'This event is in the past already.' } });
    assert.equal(past.status, 400, 'past dates rejected');
    const e = await s.req('/api/events', { method: 'POST', cookie: founder.cookie, body: { title: 'Tree planting day', kind: 'volunteer', startsAt: future, venue: 'Main gate', capacity: 2, description: 'Volunteers plant trees along the campus road.' } });
    assert.equal(e.status, 201);
    const eventId = e.data.eventId;
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: member.cookie })).status, 404, 'cannot register before approval');
    assert.equal((await s.req(`/api/admin/community/event/${eventId}`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'approved' } })).status, 200);
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: founder.cookie })).status, 409, 'organiser does not register');
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: member.cookie })).status, 201);
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: member.cookie })).status, 409, 'no duplicate registration');
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: other.cookie })).status, 201);
    const third = await s.approvedStudent(admin.cookie, { fullName: 'Third Volunteer' });
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: third.cookie })).status, 409, 'capacity 2 enforced');
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'DELETE', cookie: member.cookie })).status, 200);
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: third.cookie })).status, 201, 'freed place can be taken');
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'POST', cookie: member.cookie })).status, 409, 'now full again');
    const regs = await s.req(`/api/events/${eventId}/registrations`, { cookie: founder.cookie });
    assert.equal(regs.data.registrations.length, 2);
    assert.equal((await s.req(`/api/events/${eventId}/registrations`, { cookie: other.cookie })).status, 404, 'only the organiser sees registrations');
    const early = await s.req(`/api/events/${eventId}/registrations/${other.id}`, { method: 'PATCH', cookie: founder.cookie, body: { status: 'attended' } });
    assert.equal(early.status, 409, 'attendance only after start');
    const mine = (await s.req('/api/events?scope=mine', { cookie: other.cookie })).data.events;
    assert.equal(mine[0].myRegistrationStatus, 'registered');

    // Move the event into the past to check closing rules.
    const db = new DatabaseSync(s.dbPath);
    db.prepare('UPDATE campus_events SET starts_at=? WHERE id=?').run(new Date(Date.now() - 3600e3).toISOString(), eventId);
    db.close();
    assert.equal((await s.req(`/api/events/${eventId}/register`, { method: 'DELETE', cookie: other.cookie })).status, 409, 'cannot cancel after start');
    assert.equal((await s.req(`/api/events/${eventId}/registrations/${other.id}`, { method: 'PATCH', cookie: founder.cookie, body: { status: 'attended' } })).status, 200);
    const pastList = (await s.req('/api/events?scope=past', { cookie: other.cookie })).data.events;
    assert.ok(pastList.some((x) => x.id === eventId && x.myRegistrationStatus === 'attended'));
    assert.ok(!(await s.req('/api/events', { cookie: other.cookie })).data.events.some((x) => x.id === eventId), 'not in upcoming');
  });

  await t.test('official Admin events and cancellation notify registrants', async () => {
    const r = await s.req('/api/admin/events', { method: 'POST', cookie: admin.cookie, body: { title: 'Orientation session', kind: 'event', startsAt: new Date(Date.now() + 864e5).toISOString(), venue: 'Auditorium', description: 'Orientation for all new RU Bridge members.' } });
    assert.equal(r.status, 201);
    const ev = (await s.req('/api/events', { cookie: member.cookie })).data.events.find((x) => x.title === 'Orientation session');
    assert.equal(ev.creatorRole, 'super_admin');
    await s.req(`/api/events/${ev.id}/register`, { method: 'POST', cookie: member.cookie });
    assert.equal((await s.req(`/api/admin/community/event/${ev.id}`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'cancelled', note: 'Venue unavailable this week.' } })).status, 200);
    const notes = (await s.req('/api/notifications', { cookie: member.cookie })).data.notifications;
    assert.ok(notes.some((n) => n.type === 'event-cancelled'));
  });
});
