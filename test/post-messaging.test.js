'use strict';
// Covers: messaging the author of a published post, replies, and the limits on who can be messaged.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, ADMIN } = require('./helpers');

test('Message the author of a post', async () => {
  const s = await startServer();
  try {
    const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
    const author = await s.approvedStudent(admin.cookie, { fullName: 'Post Author' });
    const reader = await s.approvedStudent(admin.cookie, { fullName: 'Post Reader' });
    const stranger = await s.approvedStudent(admin.cookie, { fullName: 'No Posts' });

    // Before the author has a published post, nobody can message them.
    assert.equal((await s.req(`/api/messages/${author.id}`, { method: 'POST', cookie: reader.cookie, body: { body: 'Hello' } })).status, 403);

    const r = await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'teammates', title: 'Looking for a data partner', body: 'Need someone who knows R for a short survey project.' } });
    assert.equal(r.status, 201);
    // A post waiting for review does not open messaging.
    assert.equal((await s.req(`/api/messages/${author.id}`, { method: 'POST', cookie: reader.cookie, body: { body: 'Hello' } })).status, 403);
    assert.equal((await s.req(`/api/admin/posts/${r.data.post.id}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'approve' } })).status, 200);

    // Published post: the reader can open the thread and write to the author.
    assert.equal((await s.req(`/api/messages/${author.id}`, { cookie: reader.cookie })).status, 200);
    const sent = await s.req(`/api/messages/${author.id}`, { method: 'POST', cookie: reader.cookie, body: { body: 'I know R — happy to help!' } });
    assert.equal(sent.status, 201);

    // The author can reply, and both see the conversation in their list.
    const reply = await s.req(`/api/messages/${reader.id}`, { method: 'POST', cookie: author.cookie, body: { body: 'Great, thank you!' } });
    assert.equal(reply.status, 201);
    const authorConvs = (await s.req('/api/conversations', { cookie: author.cookie })).data.conversations.map((c) => c.userId);
    const readerConvs = (await s.req('/api/conversations', { cookie: reader.cookie })).data.conversations.map((c) => c.userId);
    assert.ok(authorConvs.includes(reader.id));
    assert.ok(readerConvs.includes(author.id));

    // A student with no published post and no conversation still cannot be messaged.
    assert.equal((await s.req(`/api/messages/${stranger.id}`, { method: 'POST', cookie: reader.cookie, body: { body: 'Hi' } })).status, 403);
    // Nobody can message themselves.
    assert.equal((await s.req(`/api/messages/${author.id}`, { method: 'POST', cookie: author.cookie, body: { body: 'Me' } })).status, 403);
  } finally {
    await s.stop();
  }
});

test('Profile from a post, and cancelling collaboration requests', async () => {
  const s = await startServer();
  try {
    const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
    const author = await s.approvedStudent(admin.cookie, { fullName: 'Request Author' });
    const reader = await s.approvedStudent(admin.cookie, { fullName: 'Request Reader' });

    // A verified student can open another student's profile; it reports the connection state.
    const prof = await s.req(`/api/students/${author.id}`, { cookie: reader.cookie });
    assert.equal(prof.status, 200);
    assert.equal(prof.data.student.connection.state, 'none');

    // A pending (unverified) student cannot open profiles.
    const { form, values } = s.registrationForm({ fullName: 'Still Pending' });
    assert.equal((await s.req('/api/auth/register', { method: 'POST', form })).status, 201);
    const pending = await s.login(values.email, values.password);
    assert.ok(pending.cookie, 'pending student is signed in');
    assert.equal((await s.req('/api/posts?limit=5', { cookie: pending.cookie })).status, 200, 'pending student can still read the feed');
    assert.notEqual((await s.req(`/api/students/${author.id}`, { cookie: pending.cookie })).status, 200);

    // Send, see it as "request-sent" with its id, then cancel it while it is pending.
    const first = await s.req('/api/collaboration-requests', { method: 'POST', cookie: reader.cookie, body: { recipientId: author.id, message: 'Shall we work together on a survey?' } });
    assert.equal(first.status, 201);
    const sent = (await s.req(`/api/students/${author.id}`, { cookie: reader.cookie })).data.student.connection;
    assert.equal(sent.state, 'request-sent');
    assert.ok(sent.requestId);
    assert.equal((await s.req(`/api/collaboration-requests/${sent.requestId}`, { method: 'PATCH', cookie: author.cookie, body: { status: 'cancelled' } })).status, 403, 'only the sender can cancel');
    assert.equal((await s.req(`/api/collaboration-requests/${sent.requestId}`, { method: 'PATCH', cookie: reader.cookie, body: { status: 'cancelled' } })).status, 200);
    assert.equal((await s.req(`/api/students/${author.id}`, { cookie: reader.cookie })).data.student.connection.state, 'none');

    // Once accepted, the request can no longer be cancelled.
    const again = await s.req('/api/collaboration-requests', { method: 'POST', cookie: reader.cookie, body: { recipientId: author.id, message: 'Trying again — interested in your project.' } });
    assert.equal(again.status, 201);
    const rid = (await s.req(`/api/students/${author.id}`, { cookie: reader.cookie })).data.student.connection.requestId;
    assert.equal((await s.req(`/api/collaboration-requests/${rid}`, { method: 'PATCH', cookie: author.cookie, body: { status: 'accepted' } })).status, 200);
    assert.equal((await s.req(`/api/collaboration-requests/${rid}`, { method: 'PATCH', cookie: reader.cookie, body: { status: 'cancelled' } })).status, 404, 'accepted cannot be cancelled');
    assert.equal((await s.req(`/api/students/${author.id}`, { cookie: reader.cookie })).data.student.connection.state, 'connected');
  } finally {
    await s.stop();
  }
});
