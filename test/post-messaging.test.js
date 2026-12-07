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
