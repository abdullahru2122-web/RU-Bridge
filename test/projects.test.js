'use strict';
// Covers: 10 project creation + access control, 11 collaboration invitation/acceptance (+ messaging),
//         12 team membership permissions, and partner-matching rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, ADMIN } = require('./helpers');
const { scoreCandidate } = require('../src/lib/matching');

test('research projects, teams, collaboration requests and matching', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const lead = await s.approvedStudent(admin.cookie, { fullName: 'Project Lead', department: 'Environmental Science' });
  const alice = await s.approvedStudent(admin.cookie, { fullName: 'Alice Analyst', department: 'Statistics' });
  const bob = await s.approvedStudent(admin.cookie, { fullName: 'Bob Builder', department: 'Physics' });
  const project = { title: 'Air quality across campus', projectArea: 'Environmental monitoring', description: 'Measure particulate matter at several campus locations over one semester.', interests: ['air quality', 'public health'], requiredSkills: ['statistics', 'sensors'], capacity: 3 };
  let pid;

  await t.test('10. creating a project and keeping it private until approved', async () => {
    const invalid = await s.req('/api/projects', { method: 'POST', cookie: lead.cookie, body: { ...project, title: '' } });
    assert.equal(invalid.status, 400, 'a title is still required');
    const r = await s.req('/api/projects', { method: 'POST', cookie: lead.cookie, body: project });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    pid = r.data.project.id;
    assert.equal(r.data.project.reviewStatus, 'pending_review');
    const discover = (await s.req('/api/projects', { cookie: alice.cookie })).data.projects;
    assert.ok(!discover.some((p) => p.id === pid), 'pending project not discoverable');
    assert.equal((await s.req(`/api/projects/${pid}`, { cookie: alice.cookie })).status, 404);
    assert.equal((await s.req(`/api/projects/${pid}/join-requests`, { method: 'POST', cookie: alice.cookie, body: { message: 'I would love to help out.' } })).status, 404);
    const hijack = await s.req(`/api/projects/${pid}`, { method: 'PUT', cookie: alice.cookie, body: project });
    assert.equal(hijack.status, 404, 'non-owner cannot edit');
    assert.equal((await s.req(`/api/projects/${pid}/status`, { method: 'PATCH', cookie: alice.cookie, body: { status: 'closed' } })).status, 404);
    const studentReview = await s.req(`/api/admin/projects/${pid}/review`, { method: 'PATCH', cookie: lead.cookie, body: { status: 'approved' } });
    assert.equal(studentReview.status, 403);
    assert.equal((await s.req(`/api/admin/projects/${pid}/review`, { method: 'PATCH', cookie: admin.cookie, body: { status: 'approved' } })).status, 200);
    assert.ok((await s.req('/api/projects', { cookie: alice.cookie })).data.projects.some((p) => p.id === pid));
  });

  await t.test('12. join request, owner decision and team permissions', async () => {
    const req = await s.req(`/api/projects/${pid}/join-requests`, { method: 'POST', cookie: alice.cookie, body: { message: 'I can run the statistics in R.', projectRole: 'Data analysis' } });
    assert.equal(req.status, 201);
    assert.equal((await s.req(`/api/projects/${pid}/join-requests`, { method: 'POST', cookie: alice.cookie, body: { message: 'Asking a second time now.' } })).status, 409, 'no duplicate requests');
    const notOwner = await s.req(`/api/projects/${pid}/requests/${alice.id}`, { method: 'PATCH', cookie: bob.cookie, body: { decision: 'accepted' } });
    assert.equal(notOwner.status, 404, 'only the owner decides');
    const selfAccept = await s.req(`/api/projects/${pid}/requests/${alice.id}`, { method: 'PATCH', cookie: alice.cookie, body: { decision: 'accepted' } });
    assert.equal(selfAccept.status, 404, 'cannot accept your own request');
    assert.equal((await s.req(`/api/projects/${pid}/requests/${alice.id}`, { method: 'PATCH', cookie: lead.cookie, body: { decision: 'accepted' } })).status, 200);
    const detail = await s.req(`/api/projects/${pid}`, { cookie: bob.cookie });
    assert.deepEqual(detail.data.members.map((m) => m.fullName).sort(), ['Alice Analyst', 'Project Lead']);
    assert.equal(detail.data.members.find((m) => m.fullName === 'Alice Analyst').message, '', 'non-owners do not see request messages');
    assert.equal((await s.req(`/api/projects/${pid}/members/${lead.id}`, { method: 'DELETE', cookie: alice.cookie })).status, 404, 'member cannot remove the lead');
    assert.equal((await s.req(`/api/projects/${pid}/members/${alice.id}`, { method: 'PATCH', cookie: alice.cookie, body: { projectRole: 'Boss' } })).status, 404, 'member cannot change roles');
    assert.equal((await s.req(`/api/projects/${pid}/leave`, { method: 'DELETE', cookie: lead.cookie })).status, 409, 'lead cannot leave');
  });

  await t.test('11. project invitation and acceptance; capacity is enforced', async () => {
    const self = await s.req(`/api/projects/${pid}/invitations`, { method: 'POST', cookie: lead.cookie, body: { targetUserId: lead.id } });
    assert.equal(self.status, 400);
    const byMember = await s.req(`/api/projects/${pid}/invitations`, { method: 'POST', cookie: alice.cookie, body: { targetUserId: bob.id } });
    assert.equal(byMember.status, 404, 'only the lead invites');
    assert.equal((await s.req(`/api/projects/${pid}/invitations`, { method: 'POST', cookie: lead.cookie, body: { targetUserId: bob.id, projectRole: 'Sensors' } })).status, 201);
    const inv = (await s.req('/api/project-invitations', { cookie: bob.cookie })).data.invitations;
    assert.equal(inv.length, 1);
    assert.equal((await s.req(`/api/project-invitations/${pid}`, { method: 'PATCH', cookie: alice.cookie, body: { status: 'accepted' } })).status, 404, 'cannot accept someone else\'s invitation');
    assert.equal((await s.req(`/api/project-invitations/${pid}`, { method: 'PATCH', cookie: bob.cookie, body: { status: 'accepted' } })).status, 200);
    const extra = await s.approvedStudent(admin.cookie, { fullName: 'Extra Person' });
    const full = await s.req(`/api/projects/${pid}/join-requests`, { method: 'POST', cookie: extra.cookie, body: { message: 'Can I also join the team?' } });
    assert.equal(full.status, 409, 'team of 3 is full');
    const left = await s.req(`/api/projects/${pid}/leave`, { method: 'DELETE', cookie: bob.cookie });
    assert.equal(left.status, 200);
  });

  await t.test('collaboration request, acceptance and messaging permissions', async () => {
    const stranger = await s.req(`/api/messages/${bob.id}`, { method: 'POST', cookie: alice.cookie, body: { body: 'hi' } });
    assert.equal(stranger.status, 403, 'cannot message before connecting (Bob left the team)');
    const r = await s.req('/api/collaboration-requests', { method: 'POST', cookie: alice.cookie, body: { recipientId: bob.id, message: 'Shall we work on sensor statistics together?' } });
    assert.equal(r.status, 201);
    assert.equal((await s.req('/api/collaboration-requests', { method: 'POST', cookie: alice.cookie, body: { recipientId: alice.id, message: 'Connecting with myself.' } })).status, 404);
    const incoming = (await s.req('/api/collaboration-requests', { cookie: bob.cookie })).data.incoming;
    assert.equal(incoming.length, 1);
    assert.equal((await s.req(`/api/collaboration-requests/${incoming[0].id}`, { method: 'PATCH', cookie: alice.cookie, body: { status: 'accepted' } })).status, 403, 'sender cannot accept');
    assert.equal((await s.req(`/api/collaboration-requests/${incoming[0].id}`, { method: 'PATCH', cookie: bob.cookie, body: { status: 'accepted' } })).status, 200);
    assert.equal((await s.req(`/api/messages/${bob.id}`, { method: 'POST', cookie: alice.cookie, body: { body: 'Hello Bob!' } })).status, 201);
    const thread = await s.req(`/api/messages/${alice.id}`, { cookie: bob.cookie });
    assert.equal(thread.data.messages[0].body, 'Hello Bob!');
    const teammates = await s.req(`/api/messages/${lead.id}`, { method: 'POST', cookie: alice.cookie, body: { body: 'Hi lead' } });
    assert.equal(teammates.status, 201, 'team members can message each other');
  });

  await t.test('partner matching: ranked, explained, never suggests yourself', async () => {
    await s.req('/api/profile', { method: 'PUT', cookie: lead.cookie, body: { interests: ['air quality', 'public health'], skills: ['GIS'], preferredRoles: ['Team lead'] } });
    await s.req('/api/profile', { method: 'PUT', cookie: alice.cookie, body: { interests: ['public health'], skills: ['statistics', 'R'], preferredRoles: ['Data analysis'], availability: 'Weekends' } });
    await s.req('/api/profile', { method: 'PUT', cookie: bob.cookie, body: { interests: ['solar cells'], skills: ['MATLAB'] } });
    const r = await s.req('/api/matching', { cookie: lead.cookie });
    assert.equal(r.status, 200);
    assert.ok(!r.data.matches.some((m) => m.id === lead.id), 'self excluded');
    assert.equal(r.data.matches[0].fullName, 'Alice Analyst');
    assert.ok(r.data.matches[0].reasons.some((x) => /public health/.test(x)));
    assert.ok(r.data.matches[0].reasons.some((x) => /statistics/.test(x)), 'project needs are explained');
    assert.ok(!r.data.matches.some((m) => m.fullName === 'Bob Builder'), 'no overlap -> not suggested');
    assert.match(r.data.method, /not a probability/);
    const tooMany = await s.req('/api/profile', { method: 'PUT', cookie: lead.cookie, body: { skills: Array.from({ length: 13 }, (_, i) => `s${i}`) } });
    assert.equal(tooMany.status, 400);
  });

  await t.test('matching score rules (unit)', () => {
    const me = { department: 'Physics', interests: ['machine learning'], skills: ['Python'], preferredRoles: [], availability: '' };
    const exact = scoreCandidate(me, { department: 'Physics', interests: ['Machine Learning'], skills: ['python'], preferredRoles: [], availability: '' });
    const related = scoreCandidate(me, { department: 'Law', interests: ['machine vision'], skills: [], preferredRoles: [], availability: '' });
    const none = scoreCandidate(me, { department: 'Physics', interests: ['poetry'], skills: [], preferredRoles: [], availability: '' });
    assert.equal(exact.score, 70);
    assert.ok(related.score > 0 && related.score < exact.score);
    assert.equal(none.meaningful, false, 'same department alone is not a reason to suggest');
  });
});
