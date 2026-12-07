'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { asString, nowIso, parseStringList, parseStoredList, tooManyItems, profilePayload, publicProfilePayload, avatarUrl, HttpError } = require('../lib/helpers');
const { hasValidImageSignature } = require('./auth');

/* Fields checked against the student's ID card. After verification only an Admin may change them. */
const LOCKED_FIELDS = ['fullName', 'full_name', 'name', 'department', 'session', 'sessionName', 'rollNumber', 'roll_number', 'email', 'role', 'status', 'verified', 'isDemo'];
const AVATAR_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const { scoreCandidate, WEIGHTS } = require('../lib/matching');

module.exports = function registerProfileRoutes(app, { db, config, services, auth }) {
  const { requireStudent, requireAnyStudent, requireAuth } = auth;

  const avatarUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, config.avatarDir),
      filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${AVATAR_TYPES[file.mimetype] || '.img'}`)
    }),
    limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 5 },
    fileFilter: (_req, file, cb) => (AVATAR_TYPES[file.mimetype]
      ? cb(null, true)
      : cb(new HttpError(400, 'Profile picture must be a JPG, PNG or WebP image.', 'BAD_FILE_TYPE')))
  });
  const avatarPath = (filename) => {
    if (!filename) return null;
    const base = path.resolve(config.avatarDir);
    const full = path.resolve(base, filename);
    return full.startsWith(base + path.sep) && fs.existsSync(full) ? full : null;
  };
  services.avatarPath = avatarPath;

  function ensureProfile(userId) {
    db.prepare(`INSERT INTO student_profiles(user_id,updated_at) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING`).run(userId, nowIso());
    return db.prepare('SELECT * FROM student_profiles WHERE user_id=?').get(userId);
  }
  /** Relationship between two students, used to decide which buttons to show. */
  function connectionState(meId, otherId) {
    const row = db.prepare(`SELECT id,requester_id,status FROM collaboration_requests
      WHERE (requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)
      ORDER BY CASE status WHEN 'accepted' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END LIMIT 1`).get(meId, otherId, otherId, meId);
    if (!row || ['declined', 'cancelled'].includes(row.status)) return { state: 'none' };
    if (row.status === 'accepted') return { state: 'connected', requestId: row.id };
    return { state: row.requester_id === meId ? 'request-sent' : 'request-received', requestId: row.id };
  }

  app.get('/api/profile', requireAnyStudent, (req, res) => {
    res.json({ profile: profilePayload(ensureProfile(req.user.id)) });
  });

  app.put('/api/profile', requireStudent, (req, res) => {
    // Identity details verified against the ID card cannot be changed here (server-side rule).
    const locked = LOCKED_FIELDS.filter((key) => Object.prototype.hasOwnProperty.call(req.body, key));
    if (locked.length) {
      return res.status(403).json({ error: 'Name, department, session and roll number are verified details and cannot be edited. Ask an RU Bridge Admin if something needs correcting.', code: 'LOCKED_FIELD', fields: locked });
    }
    const current = ensureProfile(req.user.id);
    const pick = (key, fallback) => (req.body[key] === undefined ? fallback : req.body[key]);
    const bio = asString(pick('bio', current.bio));
    const availability = asString(pick('availability', current.availability));
    const phone = asString(pick('phone', current.phone));
    if (bio.length > 800) return res.status(400).json({ error: 'Bio must be 800 characters or fewer.', code: 'VALIDATION' });
    if (availability.length > 120) return res.status(400).json({ error: 'Availability must be 120 characters or fewer.', code: 'VALIDATION' });
    if (phone && !/^[+0-9][0-9 ()-]{5,19}$/.test(phone)) return res.status(400).json({ error: 'Enter a phone number with digits only (you may start with +), or leave it empty.', code: 'VALIDATION' });
    for (const [field, label] of [['skills', 'skills'], ['interests', 'research interests'], ['preferredRoles', 'preferred roles']]) {
      if (tooManyItems(req.body[field])) return res.status(400).json({ error: `Add no more than 12 ${label}.`, code: 'VALIDATION' });
    }
    const skills = req.body.skills === undefined ? parseStoredList(current.skills_json) : parseStringList(req.body.skills);
    const interests = req.body.interests === undefined ? parseStoredList(current.interests_json) : parseStringList(req.body.interests, { maxLength: 60 });
    const roles = req.body.preferredRoles === undefined ? parseStoredList(current.preferred_roles_json) : parseStringList(req.body.preferredRoles, { maxItems: 6 });
    const vis = req.body.visibility && typeof req.body.visibility === 'object' ? req.body.visibility : {};
    const flag = (key, fallback) => (vis[key] === undefined ? fallback : (vis[key] === true || vis[key] === 'true' ? 1 : 0));
    db.prepare(`UPDATE student_profiles SET bio=?,skills_json=?,interests_json=?,preferred_roles_json=?,availability=?,phone=?,
      show_session=?,show_phone=?,show_availability=?,updated_at=? WHERE user_id=?`)
      .run(bio, JSON.stringify(skills), JSON.stringify(interests), JSON.stringify(roles), availability, phone,
        flag('session', current.show_session), flag('phone', current.show_phone), flag('availability', current.show_availability), nowIso(), req.user.id);
    res.json({ message: 'Profile saved.', profile: profilePayload(ensureProfile(req.user.id)) });
  });

  /* ---------- profile picture ---------- */
  app.post('/api/profile/avatar', requireStudent, (req, res, next) => {
    avatarUpload.single('avatar')(req, res, (error) => {
      if (error) {
        if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Profile picture must be 2 MB or smaller.', code: 'FILE_TOO_LARGE' });
        return next(error);
      }
      const removeUpload = () => { if (req.file?.path) fs.unlink(req.file.path, () => {}); };
      if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.', code: 'VALIDATION' });
      if (!hasValidImageSignature(req.file.path, req.file.mimetype)) { removeUpload(); return res.status(400).json({ error: 'The file is not a valid JPG, PNG or WebP image.', code: 'BAD_FILE_TYPE' }); }
      const old = avatarPath(req.user.avatar_filename);
      const at = nowIso();
      db.prepare('UPDATE users SET avatar_filename=?, avatar_updated_at=?, updated_at=? WHERE id=?').run(req.file.filename, at, at, req.user.id);
      if (old) fs.unlink(old, () => {});
      res.json({ message: 'Profile picture updated.', avatarUrl: avatarUrl(req.user.id, req.file.filename, at) });
    });
  });

  app.delete('/api/profile/avatar', requireStudent, (req, res) => {
    const old = avatarPath(req.user.avatar_filename);
    db.prepare('UPDATE users SET avatar_filename=NULL, avatar_updated_at=?, updated_at=? WHERE id=?').run(nowIso(), nowIso(), req.user.id);
    if (old) fs.unlink(old, () => {});
    res.json({ message: 'Profile picture removed.', avatarUrl: null });
  });

  /* Profile pictures are shown only to signed-in users (never public on the internet). */
  app.get('/api/avatars/:id', requireAuth, (req, res) => {
    const row = db.prepare('SELECT avatar_filename FROM users WHERE id=? AND deleted_at IS NULL').get(req.params.id);
    const file = row && avatarPath(row.avatar_filename);
    if (!file) return res.status(404).json({ error: 'No profile picture.', code: 'NOT_FOUND' });
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(file);
  });

  /* Public-to-students profile of another verified student (no email, no roll number). */
  app.get('/api/students/:id', requireStudent, (req, res) => {
    const row = db.prepare(`SELECT p.*,u.id,u.full_name,u.department,u.session_name,u.avatar_filename,u.avatar_updated_at
      FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id
      WHERE u.id=? AND u.role='student' AND u.status='approved' AND u.deleted_at IS NULL`).get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Student not found.', code: 'NOT_FOUND' });
    const projects = db.prepare(`SELECT t.id,t.title,t.project_area FROM teams t JOIN team_members m ON m.team_id=t.id
      WHERE m.user_id=? AND m.status='accepted' AND t.review_status='approved' ORDER BY t.updated_at DESC LIMIT 6`).all(row.id);
    res.json({
      student: {
        id: row.id, fullName: row.full_name, department: row.department || '',
        ...publicProfilePayload(row),
        avatarUrl: avatarUrl(row.id, row.avatar_filename, row.avatar_updated_at),
        projects: projects.map((p) => ({ id: p.id, title: p.title, area: p.project_area })),
        isMe: row.id === req.user.id,
        connection: row.id === req.user.id ? { state: 'self' } : connectionState(req.user.id, row.id)
      }
    });
  });

  /* Ranked research-partner suggestions with reasons. */
  app.get('/api/matching', requireStudent, (req, res) => {
    const me = { ...profilePayload(ensureProfile(req.user.id)), department: req.user.department || '' };
    if (!me.skills.length && !me.interests.length) {
      return res.json({ matches: [], needsProfile: true, weights: WEIGHTS, message: 'Add skills and research interests to see suggestions.' });
    }
    const neededSkills = [...new Set(db.prepare(`SELECT required_skills_json FROM teams WHERE owner_id=? AND status='open'`).all(req.user.id)
      .flatMap((r) => parseStoredList(r.required_skills_json)))];
    const q = asString(req.query.q).toLocaleLowerCase();
    const department = asString(req.query.department);
    const rows = db.prepare(`SELECT u.id,u.full_name,u.department,u.session_name,u.avatar_filename,u.avatar_updated_at,p.bio,p.skills_json,p.interests_json,p.preferred_roles_json,p.availability,p.show_session,p.show_phone,p.show_availability,p.phone
      FROM users u JOIN student_profiles p ON p.user_id=u.id
      WHERE u.role='student' AND u.status='approved' AND u.deleted_at IS NULL AND u.id != ?
      ORDER BY p.updated_at DESC LIMIT 1000`).all(req.user.id);
    const matches = rows.map((row) => {
      const visible = publicProfilePayload(row);
      const candidate = { ...profilePayload(row), availability: visible.availability, department: row.department || '' };
      const result = scoreCandidate(me, candidate, neededSkills);
      return {
        id: row.id, fullName: row.full_name, department: row.department || '', session: visible.session,
        avatarUrl: avatarUrl(row.id, row.avatar_filename, row.avatar_updated_at),
        bio: candidate.bio, skills: candidate.skills, interests: candidate.interests, preferredRoles: candidate.preferredRoles,
        availability: candidate.availability, score: result.score, parts: result.parts, reasons: result.reasons,
        meaningful: result.meaningful
      };
    })
      .filter((m) => m.meaningful)
      .filter((m) => !department || m.department === department)
      .filter((m) => !q || [m.fullName, m.department, ...m.skills, ...m.interests].join(' ').toLocaleLowerCase().includes(q))
      .sort((a, b) => b.score - a.score || a.fullName.localeCompare(b.fullName))
      .slice(0, 40)
      .map(({ meaningful, ...m }) => ({ ...m, connection: connectionState(req.user.id, m.id) }));
    res.json({
      matches, needsProfile: false, weights: WEIGHTS, usesProjectNeeds: neededSkills.length > 0,
      method: 'Rule-based fit score from your profile. No external AI service is used, and the score is not a probability.'
    });
  });

  // Shared with the messages module.
  services.connectionState = connectionState;
};
