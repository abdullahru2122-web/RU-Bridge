'use strict';

const bcrypt = require('bcryptjs');
const bcryptHash = (password) => require('bcryptjs').hashSync(password, 12);
const { asString, nowIso, makeId, isEmail, likePattern, userRecord, postRecord, projectPayload, auditRecord, profilePayload,
  allowedDepartments, ADMIN_ROLES, ROLE_LABELS, POST_TYPES, HttpError } = require('../lib/helpers');
const { transaction } = require('../db/database');
const { adminPasswordProblem } = require('../lib/passwords');
const { readEventInput } = require('./events');

/*
 * Admin API. Every route is guarded on the server by permission (see middleware/auth.js):
 *   verify       -> student identity verification and ID-card access
 *   moderate     -> posts, comments, reports, projects, clubs, events, student suspension
 *   manageAdmins -> Admin accounts and roles, permanent student data deletion
 *   viewAdmin    -> read-only dashboards
 * Rejections, removals and suspensions require a written reason, checked here (not only in the browser).
 */
module.exports = function registerAdminRoutes(app, { db, config, services, auth }) {
  const { requirePermission } = auth;
  const { audit, notify, privateIdPath } = services;
  const canView = requirePermission('viewAdmin');
  const canVerify = requirePermission('verify');
  const canModerate = requirePermission('moderate');
  const canManageAdmins = requirePermission('manageAdmins');

  const requireReason = (note, min = 10, label = 'reason') => {
    if (note.length < min) throw new HttpError(400, `Enter a ${label} of at least ${min} characters.`, 'REASON_REQUIRED');
    if (note.length > 1000) throw new HttpError(400, 'Notes must be 1,000 characters or fewer.', 'VALIDATION');
  };
  const count = (sql, ...p) => Number(db.prepare(sql).get(...p).n || 0);

  /* ---------- overview ---------- */
  app.get('/api/admin/summary', canView, (req, res) => {
    const summary = {
      pendingStudents: count("SELECT COUNT(*) AS n FROM users WHERE role='student' AND status='pending'"),
      pendingPosts: count("SELECT COUNT(*) AS n FROM posts WHERE status='pending_review'"),
      openReports: count("SELECT COUNT(*) AS n FROM reports WHERE status='open'"),
      urgentReports: count("SELECT COUNT(*) AS n FROM reports WHERE status='open' AND priority='urgent'"),
      pendingProjects: count("SELECT COUNT(*) AS n FROM teams WHERE review_status='pending_review'"),
      pendingCommunity: count("SELECT COUNT(*) AS n FROM clubs WHERE status='pending_review'") + count("SELECT COUNT(*) AS n FROM campus_events WHERE status='pending_review'"),
      activeStudents: count("SELECT COUNT(*) AS n FROM users WHERE role='student' AND status='approved' AND deleted_at IS NULL"),
      approvedProjects: count("SELECT COUNT(*) AS n FROM teams WHERE review_status='approved'"),
      approvedClubs: count("SELECT COUNT(*) AS n FROM clubs WHERE status='approved'"),
      upcomingEvents: count("SELECT COUNT(*) AS n FROM campus_events WHERE status='approved' AND starts_at > ?", nowIso()),
      publishedPosts: count("SELECT COUNT(*) AS n FROM posts WHERE status='approved'"),
      demoStudents: count("SELECT COUNT(*) AS n FROM users WHERE role='student' AND is_demo=1 AND deleted_at IS NULL")
    };
    // Rule-based queue notes (plain counting rules, not AI).
    const insights = [];
    const oldest = (sql) => db.prepare(sql).get()?.t;
    const days = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 864e5) : 0);
    const oldStudent = oldest("SELECT MIN(created_at) AS t FROM users WHERE role='student' AND status='pending'");
    if (auth.can(req.user, 'verify') && oldStudent && days(oldStudent) >= 2) insights.push({ tone: 'gold', text: `The oldest pending registration has waited ${days(oldStudent)} days.`, target: 'students' });
    if (summary.urgentReports) insights.push({ tone: 'red', text: `${summary.urgentReports} open report(s) are marked urgent (privacy or conduct).`, target: 'reports' });
    const oldPost = oldest("SELECT MIN(updated_at) AS t FROM posts WHERE status='pending_review'");
    if (oldPost && days(oldPost) >= 2) insights.push({ tone: 'gold', text: `The oldest post in the review queue has waited ${days(oldPost)} days.`, target: 'posts' });
    const repeat = db.prepare(`SELECT u.full_name, COUNT(*) AS n FROM reports r JOIN posts p ON p.id=r.post_id JOIN users u ON u.id=p.author_id
      WHERE r.created_at > ? GROUP BY p.author_id, u.full_name HAVING COUNT(*) >= 3 ORDER BY n DESC LIMIT 1`).get(new Date(Date.now() - 30 * 864e5).toISOString());
    if (repeat) insights.push({ tone: 'red', text: `${repeat.full_name}'s content received ${repeat.n} reports in the last 30 days.`, target: 'reports' });
    res.json({ ...summary, insights, permissions: { verify: auth.can(req.user, 'verify'), moderate: auth.can(req.user, 'moderate'), manageAdmins: auth.can(req.user, 'manageAdmins') } });
  });

  /* ---------- student verification ---------- */
  app.get('/api/admin/students', canVerify, (req, res) => {
    const status = asString(req.query.status || 'pending');
    const department = asString(req.query.department);
    const q = asString(req.query.q);
    const where = ["role='student'", 'deleted_at IS NULL'];
    const params = [];
    if (['pending', 'approved', 'rejected', 'suspended'].includes(status)) { where.push('status=?'); params.push(status); }
    if (department) { where.push('department=?'); params.push(department); }
    if (q) { where.push("(full_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR roll_number LIKE ? ESCAPE '\\')"); params.push(likePattern(q), likePattern(q), likePattern(q)); }
    const rows = db.prepare(`SELECT * FROM users WHERE ${where.join(' AND ')}
      ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at ASC LIMIT 500`).all(...params);
    res.json({ students: rows.map(userRecord) });
  });

  app.get('/api/admin/students/:id/id-card', canVerify, (req, res) => {
    const student = db.prepare("SELECT id, id_card_filename FROM users WHERE id=? AND role='student'").get(req.params.id);
    const filePath = student && privateIdPath(student.id_card_filename);
    if (!filePath) return res.status(404).json({ error: 'No ID-card image is stored for this account.', code: 'NOT_FOUND' });
    audit(req.user, 'student-id-card-viewed', 'student', student.id, 'Private ID-card image opened for verification.');
    res.set('Cache-Control', 'no-store, private');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', 'inline');
    res.sendFile(filePath);
  });

  app.patch('/api/admin/students/:id/status', canVerify, (req, res) => {
    const status = asString(req.body.status);
    const note = asString(req.body.note);
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Decision must be approved or rejected.', code: 'VALIDATION' });
    const student = db.prepare("SELECT * FROM users WHERE id=? AND role='student' AND deleted_at IS NULL").get(req.params.id);
    if (!student) return res.status(404).json({ error: 'Student account not found.', code: 'NOT_FOUND' });
    if (!['pending', 'rejected'].includes(student.status)) return res.status(409).json({ error: 'Only pending or rejected registrations can be reviewed here.', code: 'INVALID_TRANSITION' });
    if (status === 'rejected') {
      if (student.status === 'rejected') return res.status(409).json({ error: 'This registration is already rejected.', code: 'INVALID_TRANSITION' });
      requireReason(note, 10, 'rejection reason');
    }
    if (status === 'approved') {
      if (student.status === 'rejected') requireReason(note, 10, 're-approval reason');
      if (!privateIdPath(student.id_card_filename)) return res.status(409).json({ error: 'A stored ID-card image is required before approval.', code: 'ID_CARD_MISSING' });
    }
    const at = nowIso();
    db.prepare('UPDATE users SET status=?,verification_note=?,reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=?').run(status, note || null, req.user.id, at, at, student.id);
    if (status === 'approved') notify(student.id, 'account-approved', 'Welcome to RU Bridge — your account is verified', 'Complete your research profile to get partner suggestions.', '#/profile');
    audit(req.user, `student-${status}`, 'student', student.id, `${student.full_name} (${student.roll_number || 'no roll'}) · ${note || 'Approved.'}`);
    res.json({ message: `Student ${status}.`, student: userRecord(db.prepare('SELECT * FROM users WHERE id=?').get(student.id)) });
  });

  /* ---------- student account management ---------- */
  app.get('/api/admin/users', canView, (req, res) => {
    const status = asString(req.query.status || 'all');
    const q = asString(req.query.q);
    const demo = asString(req.query.demo);
    const department = asString(req.query.department);
    const where = ["u.role='student'", 'u.deleted_at IS NULL'];
    const params = [];
    if (['pending', 'approved', 'rejected', 'suspended'].includes(status)) { where.push('u.status=?'); params.push(status); }
    if (demo === '1') where.push('u.is_demo=1');
    if (demo === '0') where.push('u.is_demo=0');
    if (department) { where.push('u.department=?'); params.push(department); }
    if (q) { where.push("(u.full_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.roll_number LIKE ? ESCAPE '\\' OR u.department LIKE ? ESCAPE '\\' OR IFNULL(u.demo_username,'') LIKE ? ESCAPE '\\')"); params.push(...Array(5).fill(likePattern(q))); }
    const rows = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM user_warnings w WHERE w.user_id=u.id) AS warning_count
      FROM users u WHERE ${where.join(' AND ')} ORDER BY u.created_at DESC LIMIT 500`).all(...params);
    res.json({ users: rows.map(userRecord) });
  });

  /* Academic profile of one student, for Admins (includes private fields Admins are allowed to see). */
  app.get('/api/admin/users/:id', canView, (req, res) => {
    const u = db.prepare("SELECT u.*, (SELECT COUNT(*) FROM user_warnings w WHERE w.user_id=u.id) AS warning_count FROM users u WHERE u.id=? AND u.role='student' AND u.deleted_at IS NULL").get(req.params.id);
    if (!u) return res.status(404).json({ error: 'Student account not found.', code: 'NOT_FOUND' });
    const profile = db.prepare('SELECT * FROM student_profiles WHERE user_id=?').get(u.id);
    const n = (sql) => count(sql, u.id);
    res.json({
      user: userRecord(u),
      profile: profile ? profilePayload(profile) : null,
      activity: {
        posts: n("SELECT COUNT(*) AS n FROM posts WHERE author_id=? AND status='approved'"),
        projects: n("SELECT COUNT(*) AS n FROM team_members WHERE user_id=? AND status='accepted'"),
        clubs: n("SELECT COUNT(*) AS n FROM club_members WHERE user_id=? AND status='active'"),
        comments: n("SELECT COUNT(*) AS n FROM post_comments WHERE author_id=? AND status='visible'")
      }
    });
  });

  /* Admin-controlled correction of verified identity details (students cannot edit these themselves). */
  app.patch('/api/admin/users/:id/identity', canVerify, (req, res) => {
    const note = asString(req.body.note);
    requireReason(note, 10, 'reason for the correction');
    const u = db.prepare("SELECT * FROM users WHERE id=? AND role='student' AND deleted_at IS NULL").get(req.params.id);
    if (!u) return res.status(404).json({ error: 'Student account not found.', code: 'NOT_FOUND' });
    const fullName = asString(req.body.fullName ?? u.full_name).replace(/\s+/g, ' ');
    const department = asString(req.body.department ?? u.department);
    const session = asString(req.body.session ?? u.session_name).replace(/\s+/g, '');
    const rollNumber = asString(req.body.rollNumber ?? u.roll_number);
    if (fullName.length < 3 || fullName.length > 120) return res.status(400).json({ error: 'Full name must be 3–120 characters.', code: 'VALIDATION' });
    if (!allowedDepartments.has(department)) return res.status(400).json({ error: 'Choose a department from the list.', code: 'VALIDATION' });
    if (!/^\d{4}[-–]\d{2,4}$/.test(session)) return res.status(400).json({ error: 'Session must look like 2023-24.', code: 'VALIDATION' });
    if (!/^[A-Za-z0-9-]{4,30}$/.test(rollNumber)) return res.status(400).json({ error: 'Roll number must be 4–30 letters, digits or dashes.', code: 'VALIDATION' });
    if (db.prepare('SELECT 1 FROM users WHERE roll_number=? AND id != ?').get(rollNumber, u.id)) return res.status(409).json({ error: 'Another account already uses this roll number.', code: 'DUPLICATE' });
    db.prepare('UPDATE users SET full_name=?,department=?,session_name=?,roll_number=?,updated_at=? WHERE id=?').run(fullName, department, session, rollNumber, nowIso(), u.id);
    db.prepare("UPDATE posts SET author_name=? WHERE author_id=?").run(fullName, u.id);
    notify(u.id, 'identity-corrected', 'An Admin corrected your verified details', note, '#/profile');
    audit(req.user, 'student-identity-corrected', 'student', u.id, `${u.full_name} → ${fullName}; ${u.department} → ${department}; ${u.session_name} → ${session}; roll ${u.roll_number} → ${rollNumber} · ${note}`);
    res.json({ message: 'Verified details corrected.' });
  });

  /* Demo accounts only: reset the password to the documented demo default (1234#username). */
  app.post('/api/admin/users/:id/reset-demo-password', canManageAdmins, (req, res) => {
    if (config.isProduction) return res.status(403).json({ error: 'Demo accounts are disabled in production.', code: 'DEMO_DISABLED' });
    const u = db.prepare("SELECT * FROM users WHERE id=? AND role='student' AND is_demo=1 AND deleted_at IS NULL").get(req.params.id);
    if (!u || !u.demo_username) return res.status(404).json({ error: 'Only demo accounts can be reset here.', code: 'NOT_FOUND' });
    db.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=?').run(bcryptHash(`1234#${u.demo_username}`), nowIso(), u.id);
    services.endSessionsFor(u.id);
    audit(req.user, 'demo-password-reset', 'user', u.id, `${u.full_name} · demo password reset to the default pattern`);
    res.json({ message: `Password reset to the demo default for ${u.demo_username} (1234#username).` });
  });

  app.get('/api/admin/users/:id/warnings', canModerate, (req, res) => {
    const target = db.prepare("SELECT id,full_name FROM users WHERE id=? AND role='student'").get(req.params.id);
    if (!target) return res.status(404).json({ error: 'Student account not found.', code: 'NOT_FOUND' });
    const rows = db.prepare(`SELECT w.id,w.reason,w.created_at,a.full_name AS admin_name FROM user_warnings w JOIN users a ON a.id=w.admin_id
      WHERE w.user_id=? ORDER BY w.created_at DESC LIMIT 100`).all(target.id);
    res.json({ student: { id: target.id, fullName: target.full_name }, warnings: rows.map((w) => ({ id: w.id, reason: w.reason, createdAt: w.created_at, adminName: w.admin_name })) });
  });

  /* Suspend / reactivate an approved student. Approving a new registration is NOT possible here. */
  app.patch('/api/admin/users/:id/status', canModerate, (req, res) => {
    const status = asString(req.body.status);
    const note = asString(req.body.note);
    if (!['approved', 'suspended'].includes(status)) return res.status(400).json({ error: 'Status must be approved or suspended.', code: 'VALIDATION' });
    const target = db.prepare("SELECT * FROM users WHERE id=? AND role='student' AND deleted_at IS NULL").get(req.params.id);
    if (!target) return res.status(404).json({ error: 'Student account not found.', code: 'NOT_FOUND' });
    if (status === 'approved' && target.status !== 'suspended') {
      return res.status(403).json({ error: 'Only suspended accounts can be reactivated here. New registrations must be approved through Verification.', code: 'FORBIDDEN' });
    }
    if (status === 'suspended' && target.status !== 'approved') return res.status(409).json({ error: 'Only an active student account can be suspended.', code: 'INVALID_TRANSITION' });
    requireReason(note, 10, status === 'suspended' ? 'suspension reason' : 'reactivation reason');
    db.prepare('UPDATE users SET status=?,suspension_reason=?,updated_at=? WHERE id=?').run(status, status === 'suspended' ? note : null, nowIso(), target.id);
    if (status === 'suspended') services.endSessionsFor(target.id);
    audit(req.user, status === 'suspended' ? 'user-suspended' : 'user-reactivated', 'user', target.id, `${target.full_name} · ${note}`);
    res.json({ message: status === 'suspended' ? 'Student suspended and signed out.' : 'Student reactivated.' });
  });

  /* Permanent deletion of a student's personal data (Super Admin only). */
  app.post('/api/admin/users/:id/delete', canManageAdmins, (req, res) => {
    const note = asString(req.body.note);
    requireReason(note, 10, 'deletion reason');
    if (asString(req.body.confirm) !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.', code: 'VALIDATION' });
    const target = db.prepare("SELECT * FROM users WHERE id=? AND role='student' AND deleted_at IS NULL").get(req.params.id);
    if (!target) return res.status(404).json({ error: 'Student account not found.', code: 'NOT_FOUND' });
    services.anonymizeStudent(target.id);
    audit(req.user, 'student-data-deleted', 'user', target.id, `${target.full_name} · ${note}`);
    res.json({ message: 'Student personal data deleted. Moderation history is kept without personal details.' });
  });

  /* ---------- posts ---------- */
  app.get('/api/admin/posts', canView, (req, res) => {
    const status = asString(req.query.status || 'pending_review');
    const q = asString(req.query.q);
    const where = ['1=1'];
    const params = [];
    if (status !== 'all') { where.push('status=?'); params.push(status); }
    if (q) { where.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR author_name LIKE ? ESCAPE '\\')"); params.push(likePattern(q), likePattern(q), likePattern(q)); }
    const rows = db.prepare(`SELECT * FROM posts WHERE ${where.join(' AND ')} ORDER BY CASE status WHEN 'pending_review' THEN 0 ELSE 1 END, updated_at ASC LIMIT 500`).all(...params);
    res.json({ posts: rows.map(postRecord) });
  });

  app.post('/api/admin/posts', canModerate, (req, res) => {
    const type = asString(req.body.type);
    const title = asString(req.body.title);
    const body = asString(req.body.body);
    const publish = asString(req.body.status || 'published') === 'published';
    if (!POST_TYPES[type] || ['community-post', 'volunteer-opportunities'].includes(type)) return res.status(400).json({ error: 'Choose a valid category.', code: 'VALIDATION' });
    if (title.length < 5 || title.length > 160) return res.status(400).json({ error: 'Title must be 5–160 characters.', code: 'VALIDATION' });
    if (body.length < 20 || body.length > 5000) return res.status(400).json({ error: 'Details must be 20–5,000 characters.', code: 'VALIDATION' });
    const id = makeId();
    const at = nowIso();
    db.prepare(`INSERT INTO posts(id,author_id,author_name,author_role,type,category,title,body,status,published_title,published_body,created_at,updated_at,published_at,approved_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, req.user.id, req.user.full_name, req.user.role, type, POST_TYPES[type], title, body,
      publish ? 'approved' : 'draft', publish ? title : null, publish ? body : null, at, at, publish ? at : null, publish ? req.user.id : null);
    audit(req.user, publish ? 'admin-content-published' : 'admin-content-draft-saved', 'post', id, title);
    res.status(201).json({ message: publish ? 'Published to Campus Community.' : 'Draft saved.' });
  });

  app.patch('/api/admin/posts/:id/moderation', canModerate, (req, res) => {
    const action = asString(req.body.action);
    const note = asString(req.body.note);
    const post = db.prepare('SELECT * FROM posts WHERE id=?').get(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found.', code: 'NOT_FOUND' });
    // Allowed status transitions for each action.
    const transitions = {
      approve: { from: ['pending_review', 'draft'], to: 'approved' },
      reject: { from: ['pending_review'], to: 'rejected' },
      hide: { from: ['approved'], to: 'hidden' },
      restore: { from: ['hidden'], to: 'approved' },
      remove: { from: ['pending_review', 'approved', 'hidden', 'rejected', 'draft'], to: 'removed' }
    };
    const rule = transitions[action];
    if (!rule) return res.status(400).json({ error: 'Unknown moderation action.', code: 'VALIDATION' });
    if (!rule.from.includes(post.status)) return res.status(409).json({ error: `A ${post.status.replace('_', ' ')} post cannot be ${action}d.`, code: 'INVALID_TRANSITION' });
    if (['reject', 'hide', 'remove'].includes(action)) requireReason(note, 10);
    const at = nowIso();
    const visible = rule.to === 'approved';
    db.prepare(`UPDATE posts SET status=?,published_title=?,published_body=?,published_at=?,approved_by=?,moderation_note=?,updated_at=?,removed_at=?,removed_by=? WHERE id=?`)
      .run(rule.to, visible ? post.title : null, visible ? post.body : null, visible ? at : null, visible ? req.user.id : post.approved_by,
        note || null, at, rule.to === 'removed' ? at : null, rule.to === 'removed' ? req.user.id : null, post.id);
    if (post.author_role === 'student') {
      const messages = {
        approve: [`Your post “${post.title}” is now published`, ''],
        reject: [`Your post “${post.title}” was not approved`, note],
        hide: [`Your post “${post.title}” was hidden by a moderator`, note],
        restore: [`Your post “${post.title}” is visible again`, ''],
        remove: [`Your post “${post.title}” was removed by a moderator`, note]
      };
      notify(post.author_id, `post-${action}`, messages[action][0], messages[action][1], '#/community/mine');
    }
    audit(req.user, `post-${action}`, 'post', post.id, `${post.title} · ${note || 'No note.'}`);
    res.json({ message: `Post ${rule.to.replace('_', ' ')}.` });
  });

  /* ---------- comments ---------- */
  app.post('/api/admin/comments/:id/remove', canModerate, (req, res) => {
    const note = asString(req.body.note);
    requireReason(note, 10);
    const comment = db.prepare("SELECT * FROM post_comments WHERE id=? AND status='visible'").get(req.params.id);
    if (!comment) return res.status(404).json({ error: 'Comment not found.', code: 'NOT_FOUND' });
    db.prepare("UPDATE post_comments SET status='removed',removed_by=?,removed_reason=?,updated_at=? WHERE id=?").run(req.user.id, note, nowIso(), comment.id);
    notify(comment.author_id, 'comment-removed', 'One of your comments was removed by a moderator', note, '#/community');
    audit(req.user, 'comment-removed', 'comment', comment.id, note);
    res.json({ message: 'Comment removed.' });
  });

  /* ---------- reports ---------- */
  app.get('/api/admin/reports', canView, (req, res) => {
    const status = asString(req.query.status || 'open');
    const rows = db.prepare(`SELECT r.*, reporter.full_name AS reporter_name, p.title AS post_title, p.body AS post_body, p.status AS post_status,
        p.author_name AS post_author, c.body AS comment_body, c.status AS comment_status, cu.full_name AS comment_author, resolver.full_name AS resolver_name
      FROM reports r JOIN users reporter ON reporter.id=r.reporter_id JOIN posts p ON p.id=r.post_id
      LEFT JOIN post_comments c ON c.id=r.comment_id LEFT JOIN users cu ON cu.id=c.author_id
      LEFT JOIN users resolver ON resolver.id=r.resolved_by
      WHERE (?='all' OR r.status=?) ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, CASE r.priority WHEN 'urgent' THEN 0 ELSE 1 END, r.created_at ASC LIMIT 500`).all(status, status);
    res.json({
      reports: rows.map((r) => ({
        id: r.id, publicId: r.public_id, reporterName: r.reporter_name, category: r.category, priority: r.priority, reason: r.reason,
        status: r.status, action: r.action, resolutionNote: r.resolution_note, resolvedBy: r.resolver_name, createdAt: r.created_at, closedAt: r.closed_at,
        postId: r.post_id, postTitle: r.post_title, postBody: r.post_body, postStatus: r.post_status, postAuthor: r.post_author,
        commentId: r.comment_id, commentBody: r.comment_body, commentStatus: r.comment_status, commentAuthor: r.comment_author
      }))
    });
  });

  app.patch('/api/admin/reports/:id/decision', canModerate, (req, res) => {
    const action = asString(req.body.action);
    const note = asString(req.body.note);
    const actions = ['dismiss', 'hide-post', 'remove-post', 'remove-comment', 'warn-user', 'suspend-user'];
    if (!actions.includes(action)) return res.status(400).json({ error: 'Choose a valid action.', code: 'VALIDATION' });
    requireReason(note, 10);
    const result = transaction(db, () => {
      const report = db.prepare('SELECT * FROM reports WHERE id=?').get(req.params.id);
      if (!report) throw new HttpError(404, 'Report not found.', 'NOT_FOUND');
      if (report.status !== 'open') throw new HttpError(409, 'This report is already closed.', 'INVALID_TRANSITION');
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(report.post_id);
      const comment = report.comment_id ? db.prepare('SELECT * FROM post_comments WHERE id=?').get(report.comment_id) : null;
      // The "subject" is whoever wrote the reported content.
      const subjectId = comment ? comment.author_id : post.author_id;
      const at = nowIso();
      if (action === 'hide-post') {
        if (post.status !== 'approved') throw new HttpError(409, 'Only a published post can be hidden.', 'INVALID_TRANSITION');
        db.prepare("UPDATE posts SET status='hidden',published_title=NULL,published_body=NULL,published_at=NULL,moderation_note=?,updated_at=? WHERE id=?").run(note, at, post.id);
      } else if (action === 'remove-post') {
        db.prepare("UPDATE posts SET status='removed',published_title=NULL,published_body=NULL,published_at=NULL,moderation_note=?,removed_at=?,removed_by=?,updated_at=? WHERE id=?").run(note, at, req.user.id, at, post.id);
      } else if (action === 'remove-comment') {
        if (!comment) throw new HttpError(409, 'This report is about a post, not a comment.', 'INVALID_TRANSITION');
        db.prepare("UPDATE post_comments SET status='removed',removed_by=?,removed_reason=?,updated_at=? WHERE id=?").run(req.user.id, note, at, comment.id);
      } else if (action === 'warn-user' || action === 'suspend-user') {
        const target = db.prepare('SELECT * FROM users WHERE id=?').get(subjectId);
        if (!target || target.role !== 'student') throw new HttpError(409, 'Only a student account can be warned or suspended here.', 'INVALID_TRANSITION');
        if (action === 'warn-user') {
          db.prepare('INSERT INTO user_warnings(id,user_id,report_id,admin_id,reason,created_at) VALUES(?,?,?,?,?,?)').run(makeId(), target.id, report.id, req.user.id, note, at);
        } else {
          db.prepare("UPDATE users SET status='suspended',suspension_reason=?,updated_at=? WHERE id=?").run(note, at, target.id);
          services.endSessionsFor(target.id);
        }
      }
      const reportStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
      db.prepare('UPDATE reports SET status=?,action=?,resolution_note=?,resolved_by=?,closed_at=? WHERE id=?').run(reportStatus, action, note, req.user.id, at, report.id);
      return { report, post, subjectId, reportStatus };
    });
    if (['hide-post', 'remove-post', 'remove-comment', 'warn-user'].includes(action)) {
      const text = { 'hide-post': 'A moderator hid one of your posts', 'remove-post': 'A moderator removed one of your posts', 'remove-comment': 'A moderator removed one of your comments', 'warn-user': 'You received a warning from a moderator' }[action];
      notify(result.subjectId, `moderation-${action}`, text, note, '#/community/mine');
    }
    audit(req.user, result.reportStatus === 'dismissed' ? 'report-dismissed' : 'report-resolved', 'report', result.report.id, `${result.report.public_id} · ${action} · ${note}`);
    res.json({ message: result.reportStatus === 'dismissed' ? 'Report dismissed.' : 'Decision recorded.' });
  });

  /* ---------- research projects ---------- */
  app.get('/api/admin/projects', canView, (req, res) => {
    const status = asString(req.query.status || 'pending_review');
    const rows = db.prepare(`SELECT t.*, u.full_name AS owner_name, u.department AS owner_department,
        (SELECT COUNT(*) FROM team_members x WHERE x.team_id=t.id AND x.status='accepted') AS member_count
      FROM teams t JOIN users u ON u.id=t.owner_id WHERE (?='all' OR t.review_status=?) ORDER BY t.updated_at ASC LIMIT 300`).all(status, status);
    res.json({ projects: rows.map(projectPayload) });
  });

  app.patch('/api/admin/projects/:id/review', canModerate, (req, res) => {
    const status = asString(req.body.status);
    const note = asString(req.body.note);
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Decision must be approved or rejected.', code: 'VALIDATION' });
    const team = db.prepare('SELECT * FROM teams WHERE id=?').get(req.params.id);
    if (!team) return res.status(404).json({ error: 'Project not found.', code: 'NOT_FOUND' });
    if (team.review_status !== 'pending_review') return res.status(409).json({ error: 'Only projects waiting for review can be decided.', code: 'INVALID_TRANSITION' });
    if (status === 'rejected') requireReason(note, 10, 'rejection reason');
    db.prepare('UPDATE teams SET review_status=?,moderation_note=?,reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=?').run(status, note || null, req.user.id, nowIso(), nowIso(), team.id);
    notify(team.owner_id, `project-${status}`, status === 'approved' ? `Your project “${team.title}” is now visible to students` : `Your project “${team.title}” needs changes`, note, '#/teams');
    audit(req.user, `project-${status}`, 'project', team.id, `${team.title} · ${note || 'Approved.'}`);
    res.json({ message: `Project ${status}.` });
  });

  /* ---------- clubs & events ---------- */
  app.get('/api/admin/community', canView, (req, res) => {
    const status = asString(req.query.status || 'pending_review');
    const clubs = db.prepare(`SELECT c.id,'club' AS kind,c.name AS title,c.description,c.category,c.status,c.moderation_note,c.created_at,u.full_name AS owner_name,
        (SELECT COUNT(*) FROM club_members m WHERE m.club_id=c.id AND m.status='active') AS members
      FROM clubs c JOIN users u ON u.id=c.owner_id WHERE (?='all' OR c.status=?) ORDER BY c.created_at DESC LIMIT 300`).all(status, status);
    const events = db.prepare(`SELECT e.id,'event' AS kind,e.title,e.description,e.kind AS category,e.status,e.moderation_note,e.created_at,u.full_name AS owner_name,u.role AS owner_role,
        e.starts_at,e.venue,e.capacity,(SELECT COUNT(*) FROM event_registrations r WHERE r.event_id=e.id AND r.status IN ('registered','attended')) AS registrations
      FROM campus_events e JOIN users u ON u.id=e.created_by WHERE (?='all' OR e.status=?) ORDER BY e.created_at DESC LIMIT 300`).all(status, status);
    res.json({
      items: [...clubs, ...events].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => ({
        id: r.id, kind: r.kind, title: r.title, description: r.description, category: r.category, status: r.status, note: r.moderation_note || '',
        ownerName: r.owner_name, official: Boolean(r.owner_role && r.owner_role !== 'student'), startsAt: r.starts_at || null, venue: r.venue || '',
        capacity: r.capacity ?? null, registrations: Number(r.registrations || 0), members: Number(r.members || 0), createdAt: r.created_at
      }))
    });
  });

  app.patch('/api/admin/community/:kind/:id', canModerate, (req, res) => {
    const kind = asString(req.params.kind);
    const status = asString(req.body.status);
    const note = asString(req.body.note);
    if (!['club', 'event'].includes(kind)) return res.status(400).json({ error: 'Item type must be club or event.', code: 'VALIDATION' });
    const table = kind === 'club' ? 'clubs' : 'campus_events';
    const owner = kind === 'club' ? 'owner_id' : 'created_by';
    const item = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found.', code: 'NOT_FOUND' });
    // approve/reject a pending item; archive a club or cancel an event that is live.
    const allowed = { approved: ['pending_review'], rejected: ['pending_review'], archived: kind === 'club' ? ['approved'] : [], cancelled: kind === 'event' ? ['approved', 'pending_review'] : [] };
    if (!allowed[status]) return res.status(400).json({ error: 'Unknown decision.', code: 'VALIDATION' });
    if (!allowed[status].includes(item.status)) return res.status(409).json({ error: `This ${kind} cannot be ${status} from its current status.`, code: 'INVALID_TRANSITION' });
    if (status !== 'approved') requireReason(note, 10);
    db.prepare(`UPDATE ${table} SET status=?,moderation_note=?,updated_at=? WHERE id=?`).run(status, note || null, nowIso(), item.id);
    const name = item.name || item.title;
    notify(item[owner], `${kind}-${status}`, `${kind === 'club' ? 'Club' : 'Event'} “${name}” was ${status.replace('_', ' ')}`, note, kind === 'club' ? '#/clubs' : '#/events');
    if (kind === 'event' && status === 'cancelled') {
      for (const r of db.prepare("SELECT user_id FROM event_registrations WHERE event_id=? AND status='registered'").all(item.id)) notify(r.user_id, 'event-cancelled', `“${name}” was cancelled`, note, '#/events');
    }
    audit(req.user, `${kind}-${status}`, kind, item.id, `${name} · ${note || 'Approved.'}`);
    res.json({ message: `${kind === 'club' ? 'Club' : 'Event'} ${status}.` });
  });

  /* Official events or volunteer calls created by an Admin are published immediately. */
  app.post('/api/admin/events', canModerate, (req, res) => {
    const checked = readEventInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const v = checked.value;
    const id = makeId();
    const at = nowIso();
    db.prepare(`INSERT INTO campus_events(id,created_by,club_id,title,description,kind,starts_at,venue,capacity,status,created_at,updated_at)
      VALUES(?,?,NULL,?,?,?,?,?,?,'approved',?,?)`).run(id, req.user.id, v.title, v.description, v.kind, v.startsAt, v.venue, v.capacity, at, at);
    audit(req.user, 'admin-event-published', 'event', id, v.title);
    res.status(201).json({ message: 'Official event published.' });
  });

  /* ---------- activity log ---------- */
  app.get('/api/admin/activity', canView, (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const q = asString(req.query.q);
    const type = asString(req.query.type);
    const where = ['1=1'];
    const params = [];
    if (q) { where.push("(actor_name LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')"); params.push(likePattern(q), likePattern(q), likePattern(q)); }
    if (type) { where.push('target_type=?'); params.push(type); }
    // Verification details (ID-card views) are only listed for people who may verify.
    if (!auth.can(req.user, 'verify')) where.push("action != 'student-id-card-viewed'");
    const rows = db.prepare(`SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...params, limit);
    res.json({ activity: rows.map(auditRecord) });
  });

  /* ---------- Admin accounts & roles (Super Admin) ---------- */
  app.get('/api/admin/admins', canManageAdmins, (_req, res) => {
    const rows = db.prepare("SELECT id,full_name,email,role,status,created_at FROM users WHERE role != 'student' ORDER BY created_at").all();
    res.json({ admins: rows.map((r) => ({ id: r.id, fullName: r.full_name, email: r.email, role: r.role, roleLabel: ROLE_LABELS[r.role], status: r.status, createdAt: r.created_at })) });
  });

  app.post('/api/admin/admins', canManageAdmins, async (req, res) => {
    const fullName = asString(req.body.fullName);
    const email = asString(req.body.email).toLowerCase();
    const password = String(req.body.password || '');
    const role = asString(req.body.role);
    if (fullName.length < 3 || fullName.length > 120) return res.status(400).json({ error: "Enter the Admin's full name.", code: 'VALIDATION' });
    if (!isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.', code: 'VALIDATION' });
    if (!ADMIN_ROLES.includes(role)) return res.status(400).json({ error: 'Choose a valid Admin role.', code: 'VALIDATION' });
    const problem = adminPasswordProblem(password, { email, name: fullName }, config);
    if (problem) return res.status(400).json({ error: problem, code: 'WEAK_PASSWORD' });
    if (db.prepare('SELECT 1 FROM users WHERE email=? COLLATE NOCASE').get(email)) return res.status(409).json({ error: 'An account with this email already exists.', code: 'DUPLICATE' });
    const id = makeId();
    const at = nowIso();
    db.prepare("INSERT INTO users(id,full_name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,'active',?,?)")
      .run(id, fullName, email, await bcrypt.hash(password, 12), role, at, at);
    audit(req.user, 'admin-created', 'admin', id, `${fullName} · ${ROLE_LABELS[role]}`);
    res.status(201).json({ message: `${ROLE_LABELS[role]} account created. Share the password privately and ask them to change it.` });
  });

  const activeSuperAdminsExcept = (id) => count("SELECT COUNT(*) AS n FROM users WHERE role='super_admin' AND status='active' AND id != ?", id);

  app.patch('/api/admin/admins/:id', canManageAdmins, (req, res) => {
    const target = db.prepare("SELECT * FROM users WHERE id=? AND role != 'student'").get(req.params.id);
    if (!target) return res.status(404).json({ error: 'Admin account not found.', code: 'NOT_FOUND' });
    if (target.id === req.user.id) return res.status(409).json({ error: 'You cannot change your own role or status.', code: 'CONFLICT' });
    const role = req.body.role === undefined ? target.role : asString(req.body.role);
    const status = req.body.status === undefined ? target.status : asString(req.body.status);
    if (!ADMIN_ROLES.includes(role)) return res.status(400).json({ error: 'Choose a valid Admin role.', code: 'VALIDATION' });
    if (!['active', 'suspended'].includes(status)) return res.status(400).json({ error: 'Status must be active or suspended.', code: 'VALIDATION' });
    const losingSuper = target.role === 'super_admin' && target.status === 'active' && (role !== 'super_admin' || status !== 'active');
    if (losingSuper && !activeSuperAdminsExcept(target.id)) return res.status(409).json({ error: 'At least one active Super Admin must remain.', code: 'LAST_SUPER_ADMIN' });
    db.prepare('UPDATE users SET role=?,status=?,updated_at=? WHERE id=?').run(role, status, nowIso(), target.id);
    if (status === 'suspended' || role !== target.role) services.endSessionsFor(target.id);
    audit(req.user, 'admin-updated', 'admin', target.id, `${target.full_name} · ${ROLE_LABELS[role]} · ${status}`);
    res.json({ message: 'Admin account updated.' });
  });
};
