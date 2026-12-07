'use strict';

const crypto = require('node:crypto');
const { asString, nowIso, makeId, likePattern, pageParams, postRecord, avatarUrl, POST_TYPES, STUDENT_POST_TYPES, SESSION_IF_VISIBLE } = require('../lib/helpers');

/*
 * Campus Community.
 *  - Every student post (new or edited) is stored as pending_review and is excluded from every
 *    public/student query until an Admin approves it. Hiding is done in SQL, never only in CSS.
 *  - Comments on approved posts appear immediately to verified students; anyone can report them and
 *    moderators can remove them.
 */
const REPORT_CATEGORIES = new Set(['spam', 'privacy', 'conduct', 'other']);

module.exports = function registerCommunityRoutes(app, { db, services, auth }) {
  const { requireStudent, requireAuth } = auth;
  const { audit, notify } = services;

  const approvedPost = (id) => db.prepare("SELECT * FROM posts WHERE id=? AND status='approved'").get(id);

  /* ---------- feed (approved only, paginated, searchable) ---------- */
  app.get('/api/posts', requireAuth, (req, res) => {
    const { page, limit, offset } = pageParams(req.query, { defaultLimit: 10, maxLimit: 30 });
    const type = asString(req.query.type);
    const q = asString(req.query.q);
    const where = ["p.status='approved'"];
    const params = [];
    if (type && type !== 'all') {
      if (!POST_TYPES[type]) return res.status(400).json({ error: 'Unknown category.', code: 'VALIDATION' });
      // Legacy types are shown together with their modern equivalents.
      const group = Object.keys(POST_TYPES).filter((k) => POST_TYPES[k] === POST_TYPES[type]);
      where.push(`p.type IN (${group.map(() => '?').join(',')})`);
      params.push(...group);
    }
    if (q) {
      where.push("(p.published_title LIKE ? ESCAPE '\\' OR p.published_body LIKE ? ESCAPE '\\' OR p.author_name LIKE ? ESCAPE '\\')");
      params.push(likePattern(q), likePattern(q), likePattern(q));
    }
    const rows = db.prepare(`SELECT p.*, u.department AS author_department, ${SESSION_IF_VISIBLE} AS author_session,
        u.avatar_filename AS author_avatar, u.avatar_updated_at AS author_avatar_v,
        (SELECT COUNT(*) FROM post_comments c WHERE c.post_id=p.id AND c.status='visible') AS comment_count
      FROM posts p JOIN users u ON u.id=p.author_id LEFT JOIN student_profiles sp ON sp.user_id=u.id WHERE ${where.join(' AND ')}
      ORDER BY p.published_at DESC, p.created_at DESC LIMIT ? OFFSET ?`).all(...params, limit + 1, offset);
    const counts = db.prepare("SELECT type, COUNT(*) AS n FROM posts WHERE status='approved' GROUP BY type").all();
    res.json({
      posts: rows.slice(0, limit).map((row) => {
        const p = postRecord(row);
        // Students only ever receive the published (approved) version of someone else's post.
        return { ...p, title: p.publishedTitle, body: p.publishedBody, moderationNote: undefined };
      }),
      page, hasMore: rows.length > limit,
      counts: counts.reduce((acc, r) => ({ ...acc, [r.type]: Number(r.n) }), {})
    });
  });

  app.get('/api/posts/:id', requireAuth, (req, res) => {
    const row = db.prepare(`SELECT p.*, u.department AS author_department, ${SESSION_IF_VISIBLE} AS author_session,
        u.avatar_filename AS author_avatar, u.avatar_updated_at AS author_avatar_v
      FROM posts p JOIN users u ON u.id=p.author_id LEFT JOIN student_profiles sp ON sp.user_id=u.id
      WHERE p.id=? AND p.status='approved'`).get(req.params.id);
    if (!row) return res.status(404).json({ error: 'This post is not available.', code: 'NOT_FOUND' });
    const p = postRecord(row);
    const comments = db.prepare(`SELECT c.id,c.body,c.created_at,c.author_id,u.full_name,u.department,u.role,u.avatar_filename,u.avatar_updated_at
      FROM post_comments c JOIN users u ON u.id=c.author_id
      WHERE c.post_id=? AND c.status='visible' ORDER BY c.created_at ASC LIMIT 300`).all(row.id);
    res.json({
      post: { ...p, title: p.publishedTitle, body: p.publishedBody, moderationNote: undefined },
      comments: comments.map((c) => ({
        id: c.id, body: c.body, createdAt: c.created_at, authorId: c.author_id,
        authorName: c.full_name, authorDepartment: c.role === 'student' ? (c.department || '') : '', official: c.role !== 'student',
        authorAvatarUrl: avatarUrl(c.author_id, c.avatar_filename, c.avatar_updated_at),
        mine: c.author_id === req.user.id
      }))
    });
  });

  /* ---------- the student's own posts (any status) ---------- */
  app.get('/api/my/posts', requireStudent, (req, res) => {
    const rows = db.prepare("SELECT * FROM posts WHERE author_id=? AND status != 'removed' ORDER BY updated_at DESC LIMIT 200").all(req.user.id);
    res.json({ posts: rows.map(postRecord) });
  });

  /* Short posts are welcome: only a category and some text are required; the title is optional. */
  function readPostInput(body) {
    const type = asString(body.type);
    let title = asString(body.title).replace(/\s+/g, ' ');
    const content = asString(body.body);
    if (!STUDENT_POST_TYPES.has(type)) return { error: 'Choose a category.' };
    if (!content && !title) return { error: 'Write something to post.' };
    if (title.length > 160) return { error: 'Title must be 160 characters or fewer.' };
    if (content.length > 5000) return { error: 'Post must be 5,000 characters or fewer.' };
    if (!title) {
      const firstLine = content.split(/\n/)[0].replace(/\s+/g, ' ').trim();
      title = firstLine.length > 70 ? `${firstLine.slice(0, 67).trimEnd()}…` : firstLine;
    }
    return { value: { type, title, body: content || title } };
  }

  app.post('/api/posts', requireStudent, (req, res) => {
    const checked = readPostInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const pending = Number(db.prepare("SELECT COUNT(*) AS n FROM posts WHERE author_id=? AND status='pending_review'").get(req.user.id).n);
    if (pending >= 10) return res.status(429).json({ error: 'You already have 10 posts waiting for review. Please wait for an Admin decision.', code: 'LIMIT' });
    const { type, title, body } = checked.value;
    const id = makeId();
    const at = nowIso();
    db.prepare(`INSERT INTO posts(id,author_id,author_name,author_role,type,category,title,body,status,created_at,updated_at)
      VALUES(?,?,?,'student',?,?,?,?,'pending_review',?,?)`).run(id, req.user.id, req.user.full_name, type, POST_TYPES[type], title, body, at, at);
    audit(req.user, 'student-post-submitted', 'post', id, `${title} · waiting for Admin approval`);
    res.status(201).json({ message: 'Post submitted. It will appear in Campus Community after an Admin approves it.', post: postRecord(db.prepare('SELECT * FROM posts WHERE id=?').get(id)) });
  });

  app.put('/api/posts/:id', requireStudent, (req, res) => {
    const post = db.prepare('SELECT * FROM posts WHERE id=? AND author_id=?').get(req.params.id, req.user.id);
    if (!post) return res.status(404).json({ error: 'Post not found.', code: 'NOT_FOUND' });
    if (post.status === 'removed') return res.status(409).json({ error: 'This post was removed and cannot be edited.', code: 'CONFLICT' });
    const checked = readPostInput({ ...req.body, type: req.body.type || post.type });
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const { type, title, body } = checked.value;
    db.prepare(`UPDATE posts SET type=?,category=?,title=?,body=?,status='pending_review',published_title=NULL,published_body=NULL,
      published_at=NULL,moderation_note=NULL,updated_at=? WHERE id=?`).run(type, POST_TYPES[type], title, body, nowIso(), post.id);
    audit(req.user, 'student-post-edited-resubmitted', 'post', post.id, `${title} · hidden until re-approved`);
    res.json({ message: 'Changes saved. The post is hidden until an Admin approves the new version.' });
  });

  app.delete('/api/posts/:id', requireStudent, (req, res) => {
    const post = db.prepare("SELECT * FROM posts WHERE id=? AND author_id=? AND status != 'removed'").get(req.params.id, req.user.id);
    if (!post) return res.status(404).json({ error: 'Post not found.', code: 'NOT_FOUND' });
    const at = nowIso();
    db.prepare(`UPDATE posts SET status='removed',published_title=NULL,published_body=NULL,published_at=NULL,removed_at=?,removed_by=?,
      moderation_note='Deleted by author.',updated_at=? WHERE id=?`).run(at, req.user.id, at, post.id);
    audit(req.user, 'student-post-deleted', 'post', post.id, post.title);
    res.json({ message: 'Post deleted.' });
  });

  /* ---------- comments ---------- */
  app.post('/api/posts/:id/comments', requireStudent, (req, res) => {
    const post = approvedPost(req.params.id);
    if (!post) return res.status(404).json({ error: 'You can only comment on published posts.', code: 'NOT_FOUND' });
    const body = asString(req.body.body);
    if (!body || body.length > 1000) return res.status(400).json({ error: body ? 'Comment must be 1,000 characters or fewer.' : 'Write a comment first.', code: 'VALIDATION' });
    const recent = Number(db.prepare('SELECT COUNT(*) AS n FROM post_comments WHERE author_id=? AND created_at > ?')
      .get(req.user.id, new Date(Date.now() - 60 * 1000).toISOString()).n);
    if (recent >= 5) return res.status(429).json({ error: 'You are commenting too quickly. Please wait a minute.', code: 'RATE_LIMITED' });
    const id = makeId();
    const at = nowIso();
    db.prepare("INSERT INTO post_comments(id,post_id,author_id,body,status,created_at,updated_at) VALUES(?,?,?,?,'visible',?,?)").run(id, post.id, req.user.id, body, at, at);
    if (post.author_id !== req.user.id) notify(post.author_id, 'post-comment', `${req.user.full_name} commented on “${post.published_title}”`, body.slice(0, 140), `#/community/${post.id}`);
    res.status(201).json({ message: 'Comment added.', comment: { id, body, createdAt: at, authorId: req.user.id, authorName: req.user.full_name, authorDepartment: req.user.department || '', mine: true } });
  });

  app.delete('/api/comments/:id', requireStudent, (req, res) => {
    const result = db.prepare("UPDATE post_comments SET status='removed',removed_by=?,removed_reason='Deleted by author.',updated_at=? WHERE id=? AND author_id=? AND status='visible'")
      .run(req.user.id, nowIso(), req.params.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'Comment not found.', code: 'NOT_FOUND' });
    res.json({ message: 'Comment deleted.' });
  });

  /* ---------- reports (post or comment) ---------- */
  app.post('/api/reports', requireStudent, (req, res) => {
    const postId = asString(req.body.postId);
    const commentId = asString(req.body.commentId) || null;
    const category = asString(req.body.category).toLowerCase();
    const reason = asString(req.body.reason);
    const post = db.prepare("SELECT * FROM posts WHERE id=? AND status='approved'").get(postId);
    if (!post) return res.status(404).json({ error: 'The reported post is not available.', code: 'NOT_FOUND' });
    let comment = null;
    if (commentId) {
      comment = db.prepare("SELECT * FROM post_comments WHERE id=? AND post_id=? AND status='visible'").get(commentId, post.id);
      if (!comment) return res.status(404).json({ error: 'The reported comment is not available.', code: 'NOT_FOUND' });
      if (comment.author_id === req.user.id) return res.status(400).json({ error: 'You cannot report your own comment.', code: 'VALIDATION' });
    } else if (post.author_id === req.user.id) {
      return res.status(400).json({ error: 'You cannot report your own post.', code: 'VALIDATION' });
    }
    if (!REPORT_CATEGORIES.has(category)) return res.status(400).json({ error: 'Choose a report category.', code: 'VALIDATION' });
    if (reason.length > 1000) return res.status(400).json({ error: 'Details must be 1,000 characters or fewer.', code: 'VALIDATION' });
    const duplicate = db.prepare(`SELECT 1 FROM reports WHERE reporter_id=? AND post_id=? AND IFNULL(comment_id,'')=? AND status='open'`).get(req.user.id, post.id, commentId || '');
    if (duplicate) return res.status(409).json({ error: 'You already reported this. An Admin will review it.', code: 'DUPLICATE' });
    const id = makeId();
    const publicId = `RPT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const priority = category === 'privacy' || category === 'conduct' ? 'urgent' : 'normal';
    db.prepare(`INSERT INTO reports(id,public_id,reporter_id,post_id,comment_id,category,priority,reason,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,'open',?)`).run(id, publicId, req.user.id, post.id, commentId, category, priority, reason || '(no details given)', nowIso());
    audit(req.user, 'report-submitted', 'report', id, `${publicId} · ${category} · ${comment ? 'comment on ' : ''}${post.published_title}`);
    res.status(201).json({ message: `Report ${publicId} sent. An Admin will review it.`, report: { id, publicId, status: 'open' } });
  });
};
