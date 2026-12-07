'use strict';

const { asString, nowIso, makeId, avatarUrl, HttpError } = require('../lib/helpers');

/*
 * Collaboration requests and direct messages.
 * Verified students can message each other after a collaboration request is accepted, when they are
 * accepted members of the same project team, or when one writes to the author of a published post.
 * Once a conversation exists, either side can reply.
 */
const DECLINE_COOLDOWN_DAYS = 7;

module.exports = function registerMessageRoutes(app, { db, services, auth }) {
  const { requireStudent } = auth;
  const { audit, notify } = services;

  const approvedStudent = (id) => db.prepare("SELECT id,full_name,department,avatar_filename,avatar_updated_at FROM users WHERE id=? AND role='student' AND status='approved' AND deleted_at IS NULL").get(id);

  function canMessage(a, b) {
    if (a === b) return false;
    const connected = db.prepare(`SELECT 1 FROM collaboration_requests WHERE status='accepted'
      AND ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?))`).get(a, b, b, a);
    if (connected) return true;
    if (db.prepare(`SELECT 1 FROM team_members m1 JOIN team_members m2 ON m1.team_id=m2.team_id
      WHERE m1.user_id=? AND m2.user_id=? AND m1.status='accepted' AND m2.status='accepted' LIMIT 1`).get(a, b)) return true;
    // A verified student may message the author of a published student post ("Message" on a post).
    if (db.prepare(`SELECT 1 FROM posts WHERE author_id=? AND author_role='student' AND status='approved' LIMIT 1`).get(b)) return true;
    // Once a conversation exists, either side may reply.
    return Boolean(db.prepare(`SELECT 1 FROM messages WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?) LIMIT 1`).get(a, b, b, a));
  }

  /* ---------- collaboration requests ---------- */
  app.post('/api/collaboration-requests', requireStudent, (req, res) => {
    const recipientId = asString(req.body.recipientId);
    const message = asString(req.body.message);
    if (message.length > 600) return res.status(400).json({ error: 'Introduction must be 600 characters or fewer.', code: 'VALIDATION' });
    const recipient = approvedStudent(recipientId);
    if (!recipient || recipient.id === req.user.id) return res.status(404).json({ error: 'Choose another verified student.', code: 'NOT_FOUND' });
    const state = services.connectionState(req.user.id, recipient.id).state;
    if (state === 'connected') return res.status(409).json({ error: 'You are already connected. Send a message instead.', code: 'CONFLICT' });
    if (state === 'request-sent') return res.status(409).json({ error: 'Your request is still waiting for a reply.', code: 'DUPLICATE' });
    if (state === 'request-received') return res.status(409).json({ error: 'This student already sent you a request. Accept it in Messages.', code: 'CONFLICT' });
    const previous = db.prepare('SELECT * FROM collaboration_requests WHERE requester_id=? AND recipient_id=?').get(req.user.id, recipient.id);
    const at = nowIso();
    if (previous) {
      if (previous.status === 'declined' && previous.responded_at && Date.now() - new Date(previous.responded_at).getTime() < DECLINE_COOLDOWN_DAYS * 864e5) {
        return res.status(429).json({ error: `This student declined recently. You can ask again ${DECLINE_COOLDOWN_DAYS} days after their reply.`, code: 'COOLDOWN' });
      }
      db.prepare("UPDATE collaboration_requests SET status='pending',message=?,created_at=?,responded_at=NULL WHERE id=?").run(message, at, previous.id);
    } else {
      db.prepare("INSERT INTO collaboration_requests(id,requester_id,recipient_id,message,status,created_at) VALUES(?,?,?,?,'pending',?)").run(makeId(), req.user.id, recipient.id, message, at);
    }
    notify(recipient.id, 'collaboration-request', `${req.user.full_name} wants to collaborate with you`, message.slice(0, 160), '#/messages');
    audit(req.user, 'collaboration-requested', 'student', recipient.id, recipient.full_name);
    res.status(201).json({ message: `Collaboration request sent to ${recipient.full_name}.` });
  });

  app.get('/api/collaboration-requests', requireStudent, (req, res) => {
    const map = (r) => ({ id: r.id, message: r.message, status: r.status, createdAt: r.created_at, otherId: r.other_id, otherName: r.full_name, otherDepartment: r.department || '' });
    const incoming = db.prepare(`SELECT c.*, u.id AS other_id, u.full_name, u.department FROM collaboration_requests c JOIN users u ON u.id=c.requester_id
      WHERE c.recipient_id=? AND c.status='pending' AND u.status='approved' ORDER BY c.created_at DESC LIMIT 100`).all(req.user.id);
    const outgoing = db.prepare(`SELECT c.*, u.id AS other_id, u.full_name, u.department FROM collaboration_requests c JOIN users u ON u.id=c.recipient_id
      WHERE c.requester_id=? AND c.status='pending' ORDER BY c.created_at DESC LIMIT 100`).all(req.user.id);
    res.json({ incoming: incoming.map(map), outgoing: outgoing.map(map) });
  });

  app.patch('/api/collaboration-requests/:id', requireStudent, (req, res) => {
    const status = asString(req.body.status);
    const row = db.prepare("SELECT * FROM collaboration_requests WHERE id=? AND status='pending'").get(req.params.id);
    if (!row) return res.status(404).json({ error: 'This request was already answered. An accepted collaboration cannot be cancelled.', code: 'NOT_FOUND' });
    if (['accepted', 'declined'].includes(status)) {
      if (row.recipient_id !== req.user.id) return res.status(403).json({ error: 'Only the recipient can answer this request.', code: 'FORBIDDEN' });
    } else if (status === 'cancelled') {
      if (row.requester_id !== req.user.id) return res.status(403).json({ error: 'Only the sender can cancel this request.', code: 'FORBIDDEN' });
    } else {
      return res.status(400).json({ error: 'Status must be accepted, declined or cancelled.', code: 'VALIDATION' });
    }
    db.prepare('UPDATE collaboration_requests SET status=?,responded_at=? WHERE id=?').run(status, nowIso(), row.id);
    if (status === 'accepted') notify(row.requester_id, 'collaboration-accepted', `${req.user.full_name} accepted your collaboration request`, 'You can now send messages to each other.', `#/messages/${req.user.id}`);
    audit(req.user, `collaboration-${status}`, 'collaboration', row.id, '');
    res.json({ message: { accepted: 'Request accepted. You can now message each other.', declined: 'Request declined.', cancelled: 'Request withdrawn.' }[status] });
  });

  /* ---------- conversations & messages ---------- */
  app.get('/api/conversations', requireStudent, (req, res) => {
    const me = req.user.id;
    const contacts = db.prepare(`
      SELECT u.id, u.full_name, u.department, u.avatar_filename, u.avatar_updated_at FROM users u WHERE u.status='approved' AND u.role='student' AND u.id != @me AND (
        EXISTS(SELECT 1 FROM collaboration_requests c WHERE c.status='accepted' AND ((c.requester_id=@me AND c.recipient_id=u.id) OR (c.requester_id=u.id AND c.recipient_id=@me)))
        OR EXISTS(SELECT 1 FROM team_members m1 JOIN team_members m2 ON m1.team_id=m2.team_id WHERE m1.user_id=@me AND m2.user_id=u.id AND m1.status='accepted' AND m2.status='accepted')
        OR EXISTS(SELECT 1 FROM messages x WHERE (x.sender_id=@me AND x.recipient_id=u.id) OR (x.sender_id=u.id AND x.recipient_id=@me))
      ) LIMIT 300`).all({ me });
    const last = db.prepare(`SELECT body, created_at, sender_id FROM messages WHERE (sender_id=@me AND recipient_id=@other) OR (sender_id=@other AND recipient_id=@me)
      ORDER BY created_at DESC LIMIT 1`);
    const unread = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id=? AND recipient_id=? AND read_at IS NULL');
    const conversations = contacts.map((c) => {
      const m = last.get({ me, other: c.id });
      return {
        userId: c.id, fullName: c.full_name, department: c.department || '', avatarUrl: avatarUrl(c.id, c.avatar_filename, c.avatar_updated_at),
        lastMessage: m ? { body: m.body.slice(0, 120), createdAt: m.created_at, mine: m.sender_id === me } : null,
        unread: Number(unread.get(c.id, me).n)
      };
    }).sort((a, b) => (b.lastMessage?.createdAt || '').localeCompare(a.lastMessage?.createdAt || '') || a.fullName.localeCompare(b.fullName));
    res.json({ conversations });
  });

  app.get('/api/messages/:userId', requireStudent, (req, res) => {
    const other = approvedStudent(req.params.userId);
    if (!other || !canMessage(req.user.id, other.id)) return res.status(403).json({ error: 'You can message a student after they accept your collaboration request, share a team with you, or publish a post.', code: 'FORBIDDEN' });
    const rows = db.prepare(`SELECT * FROM (SELECT * FROM messages WHERE (sender_id=@me AND recipient_id=@other) OR (sender_id=@other AND recipient_id=@me)
      ORDER BY created_at DESC LIMIT 200) ORDER BY created_at ASC`).all({ me: req.user.id, other: other.id });
    db.prepare('UPDATE messages SET read_at=? WHERE sender_id=? AND recipient_id=? AND read_at IS NULL').run(nowIso(), other.id, req.user.id);
    res.json({
      with: { id: other.id, fullName: other.full_name, department: other.department || '', avatarUrl: avatarUrl(other.id, other.avatar_filename, other.avatar_updated_at) },
      messages: rows.map((m) => ({ id: m.id, body: m.body, createdAt: m.created_at, mine: m.sender_id === req.user.id, readAt: m.read_at }))
    });
  });

  app.post('/api/messages/:userId', requireStudent, (req, res) => {
    const other = approvedStudent(req.params.userId);
    if (!other || !canMessage(req.user.id, other.id)) throw new HttpError(403, 'You can message a student after they accept your collaboration request, share a team with you, or publish a post.', 'FORBIDDEN');
    const body = asString(req.body.body);
    if (body.length < 1 || body.length > 2000) return res.status(400).json({ error: 'Message must be 1–2,000 characters.', code: 'VALIDATION' });
    const recent = Number(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id=? AND created_at > ?').get(req.user.id, new Date(Date.now() - 60 * 1000).toISOString()).n);
    if (recent >= 20) return res.status(429).json({ error: 'You are sending messages too quickly. Please wait a minute.', code: 'RATE_LIMITED' });
    const id = makeId();
    const at = nowIso();
    db.prepare('INSERT INTO messages(id,sender_id,recipient_id,body,created_at) VALUES(?,?,?,?,?)').run(id, req.user.id, other.id, body, at);
    // One notification per unread burst, so a conversation does not flood the notification list.
    const unreadBefore = Number(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender_id=? AND recipient_id=? AND read_at IS NULL').get(req.user.id, other.id).n);
    if (unreadBefore === 1) notify(other.id, 'message', `New message from ${req.user.full_name}`, body.slice(0, 140), `#/messages/${req.user.id}`);
    res.status(201).json({ message: { id, body, createdAt: at, mine: true, readAt: null } });
  });

  services.canMessage = canMessage;
};
