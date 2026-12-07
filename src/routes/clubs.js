'use strict';

const { asString, nowIso, makeId, clubPayload, CLUB_CATEGORIES, SESSION_IF_VISIBLE, HttpError } = require('../lib/helpers');
const { transaction } = require('../db/database');

/*
 * Student clubs. A student proposes a club (pending Admin review) and becomes its manager.
 * Other students request membership; the manager approves or declines. One membership row per student.
 */
module.exports = function registerClubRoutes(app, { db, services, auth }) {
  const { requireStudent } = auth;
  const { audit, notify } = services;

  const managedClub = (id, userId) => {
    const club = db.prepare('SELECT * FROM clubs WHERE id=? AND owner_id=?').get(id, userId);
    if (!club) throw new HttpError(404, 'Club not found, or you are not its manager.', 'NOT_FOUND');
    return club;
  };
  function readClubInput(body) {
    const name = asString(body.name);
    const description = asString(body.description);
    const category = asString(body.category);
    if (name.length < 2 || name.length > 100) return { error: name ? 'Club name must be 2–100 characters.' : 'Enter a club name.' };
    if (description.length > 1500) return { error: 'Description must be 1,500 characters or fewer.' };
    if (!CLUB_CATEGORIES.has(category)) return { error: 'Choose a valid club category.' };
    return { value: { name, description, category } };
  }

  app.get('/api/clubs', requireStudent, (req, res) => {
    const rows = db.prepare(`SELECT c.*, u.full_name AS owner_name,
        (SELECT COUNT(*) FROM club_members m WHERE m.club_id=c.id AND m.status='active') AS member_count,
        CASE WHEN c.owner_id=@me THEN (SELECT COUNT(*) FROM club_members m WHERE m.club_id=c.id AND m.status='pending') ELSE 0 END AS pending_count,
        (SELECT m.status FROM club_members m WHERE m.club_id=c.id AND m.user_id=@me) AS my_membership_status,
        CASE WHEN c.owner_id=@me THEN 1 ELSE 0 END AS is_owner
      FROM clubs c JOIN users u ON u.id=c.owner_id
      WHERE c.status='approved' OR c.owner_id=@me
      ORDER BY CASE WHEN c.owner_id=@me THEN 0 ELSE 1 END, CASE c.status WHEN 'approved' THEN 0 ELSE 1 END, c.name COLLATE NOCASE
      LIMIT 300`).all({ me: req.user.id });
    res.json({ clubs: rows.map(clubPayload) });
  });

  app.post('/api/clubs', requireStudent, (req, res) => {
    const checked = readClubInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const { name, description, category } = checked.value;
    if (db.prepare("SELECT 1 FROM clubs WHERE name=? COLLATE NOCASE AND status IN ('pending_review','approved')").get(name)) {
      return res.status(409).json({ error: 'A club with this name already exists or is waiting for review.', code: 'DUPLICATE' });
    }
    const id = makeId();
    const at = nowIso();
    transaction(db, () => {
      db.prepare("INSERT INTO clubs(id,owner_id,name,description,category,status,created_at,updated_at) VALUES(?,?,?,?,?,'pending_review',?,?)").run(id, req.user.id, name, description, category, at, at);
      db.prepare("INSERT INTO club_members(club_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'founder','active',?,?)").run(id, req.user.id, at, at);
    });
    audit(req.user, 'club-submitted', 'club', id, `${name} · waiting for Admin review`);
    res.status(201).json({ message: 'Club proposal submitted for Admin review.', clubId: id });
  });

  app.put('/api/clubs/:id', requireStudent, (req, res) => {
    const club = managedClub(req.params.id, req.user.id);
    if (club.status === 'archived') return res.status(409).json({ error: 'Archived clubs cannot be edited.', code: 'CONFLICT' });
    const checked = readClubInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const { name, description, category } = checked.value;
    db.prepare("UPDATE clubs SET name=?,description=?,category=?,status='pending_review',moderation_note=NULL,updated_at=? WHERE id=?").run(name, description, category, nowIso(), club.id);
    audit(req.user, 'club-updated-resubmitted', 'club', club.id, name);
    res.json({ message: 'Changes submitted. The club is hidden from discovery until an Admin approves them.' });
  });

  app.post('/api/clubs/:id/join', requireStudent, (req, res) => {
    const club = db.prepare("SELECT id,owner_id,name FROM clubs WHERE id=? AND status='approved'").get(req.params.id);
    if (!club) return res.status(404).json({ error: 'Club not found.', code: 'NOT_FOUND' });
    if (club.owner_id === req.user.id) return res.status(409).json({ error: 'You already manage this club.', code: 'CONFLICT' });
    const existing = db.prepare('SELECT status FROM club_members WHERE club_id=? AND user_id=?').get(club.id, req.user.id);
    if (existing && existing.status !== 'declined') return res.status(409).json({ error: 'You already have a membership or a pending request here.', code: 'DUPLICATE' });
    const at = nowIso();
    if (existing) db.prepare("UPDATE club_members SET role='member',status='pending',created_at=?,updated_at=? WHERE club_id=? AND user_id=?").run(at, at, club.id, req.user.id);
    else db.prepare("INSERT INTO club_members(club_id,user_id,role,status,created_at,updated_at) VALUES(?,?,'member','pending',?,?)").run(club.id, req.user.id, at, at);
    notify(club.owner_id, 'club-join-request', `${req.user.full_name} wants to join ${club.name}`, '', '#/clubs');
    audit(req.user, 'club-membership-requested', 'club', club.id, club.name);
    res.status(201).json({ message: 'Membership request sent to the club manager.' });
  });

  app.delete('/api/clubs/:id/membership', requireStudent, (req, res) => {
    const club = db.prepare('SELECT id,owner_id,name FROM clubs WHERE id=?').get(req.params.id);
    if (!club) return res.status(404).json({ error: 'Club not found.', code: 'NOT_FOUND' });
    if (club.owner_id === req.user.id) return res.status(409).json({ error: 'The club manager cannot leave. Archive the club instead.', code: 'CONFLICT' });
    const result = db.prepare("DELETE FROM club_members WHERE club_id=? AND user_id=? AND role='member' AND status IN ('pending','active')").run(club.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'Membership or request not found.', code: 'NOT_FOUND' });
    audit(req.user, 'club-membership-ended', 'club', club.id, club.name);
    res.json({ message: 'Club membership or request cancelled.' });
  });

  app.get('/api/clubs/:id/members', requireStudent, (req, res) => {
    const club = managedClub(req.params.id, req.user.id);
    const rows = db.prepare(`SELECT m.user_id,m.role,m.status,m.created_at,u.full_name,u.department,${SESSION_IF_VISIBLE} AS session_name
      FROM club_members m JOIN users u ON u.id=m.user_id LEFT JOIN student_profiles sp ON sp.user_id=u.id WHERE m.club_id=? AND m.status IN ('pending','active')
      ORDER BY CASE m.status WHEN 'pending' THEN 0 ELSE 1 END, m.created_at DESC LIMIT 500`).all(club.id);
    res.json({
      club: { id: club.id, name: club.name },
      members: rows.map((m) => ({ id: m.user_id, fullName: m.full_name, department: m.department || '', session: m.session_name || '', role: m.role, status: m.status, since: m.created_at }))
    });
  });

  app.patch('/api/clubs/:id/members/:userId', requireStudent, (req, res) => {
    const status = asString(req.body.status);
    if (!['active', 'declined', 'removed'].includes(status)) return res.status(400).json({ error: 'Choose approve, decline or remove.', code: 'VALIDATION' });
    const club = managedClub(req.params.id, req.user.id);
    let result;
    if (status === 'removed') result = db.prepare("DELETE FROM club_members WHERE club_id=? AND user_id=? AND role='member' AND status='active'").run(club.id, req.params.userId);
    else result = db.prepare("UPDATE club_members SET status=?,updated_at=? WHERE club_id=? AND user_id=? AND role='member' AND status='pending'").run(status, nowIso(), club.id, req.params.userId);
    if (!result.changes) return res.status(404).json({ error: 'Membership request not found.', code: 'NOT_FOUND' });
    const label = { active: 'approved', declined: 'declined', removed: 'ended' }[status];
    notify(req.params.userId, 'club-membership-decided', `Your membership of ${club.name} was ${label}`, '', '#/clubs');
    audit(req.user, `club-member-${status}`, 'club', club.id, `${club.name} · user ${req.params.userId}`);
    res.json({ message: `Membership ${label}.` });
  });

  app.post('/api/clubs/:id/archive', requireStudent, (req, res) => {
    const club = managedClub(req.params.id, req.user.id);
    db.prepare("UPDATE clubs SET status='archived',updated_at=? WHERE id=?").run(nowIso(), club.id);
    audit(req.user, 'club-archived', 'club', club.id, club.name);
    res.json({ message: 'Club archived.' });
  });
};
