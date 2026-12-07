'use strict';
// Covers: 9 community post approval/rejection, comments, reports and moderation status transitions.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, ADMIN } = require('./helpers');

test('Campus Community moderation', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const admin = await s.login(ADMIN.email, ADMIN.password, 'admin');
  const author = await s.approvedStudent(admin.cookie, { fullName: 'Post Author' });
  const reader = await s.approvedStudent(admin.cookie, { fullName: 'Post Reader' });
  const feedIds = async (cookie, q = '') => (await s.req(`/api/posts?limit=30${q}`, { cookie })).data.posts.map((p) => p.id);

  let postId;
  await t.test('9a. a new post is pending and excluded from every feed until approved', async () => {
    const bad = await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'announcement', title: 'Fake official post', body: 'Students cannot post official announcements.' } });
    assert.equal(bad.status, 400, 'students cannot post announcements');
    const r = await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'teammates', title: 'Looking for a data partner', body: 'Need someone who knows R for a short survey project.' } });
    assert.equal(r.status, 201);
    postId = r.data.post.id;
    assert.equal(r.data.post.status, 'pending_review');
    assert.ok(!(await feedIds(reader.cookie)).includes(postId), 'not in feed');
    assert.ok(!(await feedIds(reader.cookie, '&q=data%20partner')).includes(postId), 'not in search');
    assert.equal((await s.req(`/api/posts/${postId}`, { cookie: reader.cookie })).status, 404, 'direct request is refused');
    assert.equal((await s.req('/api/public/highlights')).data.posts.length, 0, 'not on the public landing page');
    const comment = await s.req(`/api/posts/${postId}/comments`, { method: 'POST', cookie: reader.cookie, body: { body: 'Nice' } });
    assert.equal(comment.status, 404, 'cannot comment on an unpublished post');
    const sneaky = await s.req(`/api/admin/posts/${postId}/moderation`, { method: 'PATCH', cookie: author.cookie, body: { action: 'approve' } });
    assert.equal(sneaky.status, 403, 'a student cannot approve their own post');
  });

  await t.test('9b. approval publishes; rejection requires a reason; edits go back to review', async () => {
    const noReason = await s.req(`/api/admin/posts/${postId}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'reject', note: '' } });
    assert.equal(noReason.status, 400);
    const restoreBad = await s.req(`/api/admin/posts/${postId}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'restore' } });
    assert.equal(restoreBad.status, 409, 'invalid transition');
    assert.equal((await s.req(`/api/admin/posts/${postId}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'approve' } })).status, 200);
    assert.ok((await feedIds(reader.cookie)).includes(postId), 'now in feed');
    assert.equal((await s.req('/api/public/highlights')).data.posts.length, 1, 'now on the landing page');
    const notes = (await s.req('/api/notifications', { cookie: author.cookie })).data.notifications;
    assert.ok(notes.some((n) => n.type === 'post-approve'), 'author is notified');
    const edit = await s.req(`/api/posts/${postId}`, { method: 'PUT', cookie: author.cookie, body: { title: 'Looking for a data partner (edited)', body: 'Edited text that must be reviewed again before it shows.' } });
    assert.equal(edit.status, 200);
    assert.ok(!(await feedIds(reader.cookie)).includes(postId), 'edited post hidden again');
    const other = await s.req(`/api/posts/${postId}`, { method: 'PUT', cookie: reader.cookie, body: { title: 'Hijacked title here', body: 'Somebody else trying to edit this post.' } });
    assert.equal(other.status, 404, 'cannot edit someone else\'s post');
    assert.equal((await s.req(`/api/admin/posts/${postId}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'approve' } })).status, 200);

    const r2 = await s.req('/api/posts', { method: 'POST', cookie: author.cookie, body: { type: 'general', title: 'Off-topic advert here', body: 'Buy cheap phones at my shop downtown today.' } });
    const rej = await s.req(`/api/admin/posts/${r2.data.post.id}/moderation`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'reject', note: 'Advertising is not allowed.' } });
    assert.equal(rej.status, 200);
    const mine = (await s.req('/api/my/posts', { cookie: author.cookie })).data.posts.find((p) => p.id === r2.data.post.id);
    assert.equal(mine.status, 'rejected');
    assert.equal(mine.moderationNote, 'Advertising is not allowed.');
  });

  await t.test('9c. comments, reports and report decisions', async () => {
    const c = await s.req(`/api/posts/${postId}/comments`, { method: 'POST', cookie: reader.cookie, body: { body: 'I know R well — happy to help!' } });
    assert.equal(c.status, 201);
    const detail = await s.req(`/api/posts/${postId}`, { cookie: author.cookie });
    assert.equal(detail.data.comments.length, 1);
    const ownReport = await s.req('/api/reports', { method: 'POST', cookie: author.cookie, body: { postId, category: 'spam', reason: 'Reporting my own post?' } });
    assert.equal(ownReport.status, 400);
    const rep = await s.req('/api/reports', { method: 'POST', cookie: author.cookie, body: { postId, commentId: c.data.comment.id, category: 'conduct', reason: 'This comment is rude to me.' } });
    assert.equal(rep.status, 201);
    const dup = await s.req('/api/reports', { method: 'POST', cookie: author.cookie, body: { postId, commentId: c.data.comment.id, category: 'conduct', reason: 'This comment is rude to me.' } });
    assert.equal(dup.status, 409);
    const reports = (await s.req('/api/admin/reports?status=open', { cookie: admin.cookie })).data.reports;
    assert.equal(reports[0].priority, 'urgent');
    const decide = await s.req(`/api/admin/reports/${reports[0].id}/decision`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'remove-comment', note: 'Comment removed after review.' } });
    assert.equal(decide.status, 200, JSON.stringify(decide.data));
    assert.equal((await s.req(`/api/posts/${postId}`, { cookie: author.cookie })).data.comments.length, 0, 'comment removed');
    const again = await s.req(`/api/admin/reports/${reports[0].id}/decision`, { method: 'PATCH', cookie: admin.cookie, body: { action: 'dismiss', note: 'Second decision attempt.' } });
    assert.equal(again.status, 409, 'closed reports cannot be decided twice');
  });

  await t.test('feed search, category filter and pagination', async () => {
    for (let i = 0; i < 12; i++) {
      await s.req('/api/admin/posts', { method: 'POST', cookie: admin.cookie, body: { type: 'announcement', title: `Notice number ${i}`, body: 'Official notice text with enough length.' } });
    }
    const p1 = await s.req('/api/posts?limit=10&page=1', { cookie: reader.cookie });
    assert.equal(p1.data.posts.length, 10);
    assert.equal(p1.data.hasMore, true);
    const p2 = await s.req('/api/posts?limit=10&page=2', { cookie: reader.cookie });
    assert.ok(p2.data.posts.length >= 3);
    const filtered = await s.req('/api/posts?type=teammates', { cookie: reader.cookie });
    assert.ok(filtered.data.posts.every((p) => p.type === 'teammates'));
    const searched = await s.req('/api/posts?q=number%207', { cookie: reader.cookie });
    assert.equal(searched.data.posts.length, 1);
  });
});
