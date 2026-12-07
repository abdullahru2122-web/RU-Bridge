'use strict';

const { asString, nowIso, makeId, eventPayload, SESSION_IF_VISIBLE, HttpError } = require('../lib/helpers');
const { transaction } = require('../db/database');

/*
 * Campus events and volunteer opportunities.
 * Student-submitted items need Admin approval; Admin-created items are published directly.
 * Registration: one row per student per event; capacity is checked inside a transaction.
 */
function readEventInput(body) {
  const title = asString(body.title);
  const description = asString(body.description);
  const kind = asString(body.kind || 'event');
  const venue = asString(body.venue);
  const startsAt = new Date(asString(body.startsAt));
  const capacity = body.capacity === '' || body.capacity == null ? null : Number(body.capacity);
  if (!title || title.length > 120) return { error: title ? 'Title must be 120 characters or fewer.' : 'Give the event a title.' };
  if (description.length > 2000) return { error: 'Description must be 2,000 characters or fewer.' };
  if (!['event', 'volunteer'].includes(kind)) return { error: 'Choose Campus event or Volunteer opportunity.' };
  if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now() + 10 * 60 * 1000) return { error: 'Choose a future date and time (at least 10 minutes from now).' };
  if (startsAt.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) return { error: 'Events can be scheduled up to one year ahead.' };
  if (!venue || venue.length > 150) return { error: venue ? 'Venue must be 150 characters or fewer.' : 'Enter a venue (a room, building or "Online").' };
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 2 || capacity > 5000)) return { error: 'Capacity must be 2–5,000, or left blank for no limit.' };
  return { value: { title, description, kind, venue, startsAt: startsAt.toISOString(), capacity } };
}

module.exports = function registerEventRoutes(app, { db, services, auth }) {
  const { requireStudent } = auth;
  const { audit, notify } = services;

  const select = `SELECT e.*, u.full_name AS creator_name, u.role AS creator_role, c.name AS club_name,
      (SELECT COUNT(*) FROM event_registrations r WHERE r.event_id=e.id AND r.status IN ('registered','attended')) AS registration_count,
      (SELECT r.status FROM event_registrations r WHERE r.event_id=e.id AND r.user_id=@me) AS my_registration_status
    FROM campus_events e JOIN users u ON u.id=e.created_by LEFT JOIN clubs c ON c.id=e.club_id`;

  app.get('/api/events', requireStudent, (req, res) => {
    const scope = asString(req.query.scope || 'upcoming');
    const kind = asString(req.query.kind);
    const now = nowIso();
    let where;
    const params = { me: req.user.id };
    if (scope === 'mine') where = `(e.created_by=@me OR EXISTS(SELECT 1 FROM event_registrations r WHERE r.event_id=e.id AND r.user_id=@me AND r.status IN ('registered','attended')))`;
    else if (scope === 'past') { where = "e.status='approved' AND e.starts_at <= @now"; params.now = now; }
    else { where = "e.status='approved' AND e.starts_at > @now"; params.now = now; }
    if (['event', 'volunteer'].includes(kind)) { where += ' AND e.kind=@kind'; params.kind = kind; }
    const order = scope === 'past' ? 'e.starts_at DESC' : 'e.starts_at ASC';
    const rows = db.prepare(`${select} WHERE ${where} ORDER BY ${order} LIMIT 200`).all(params);
    res.json({ events: rows.map((r) => ({ ...eventPayload(r), isOrganizer: r.created_by === req.user.id })) });
  });

  app.post('/api/events', requireStudent, (req, res) => {
    const checked = readEventInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const v = checked.value;
    const clubId = asString(req.body.clubId) || null;
    if (clubId && !db.prepare("SELECT 1 FROM clubs WHERE id=? AND owner_id=? AND status='approved'").get(clubId, req.user.id)) {
      return res.status(400).json({ error: 'Choose one of the approved clubs you manage, or leave the club empty.', code: 'VALIDATION' });
    }
    const id = makeId();
    const at = nowIso();
    db.prepare(`INSERT INTO campus_events(id,created_by,club_id,title,description,kind,starts_at,venue,capacity,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,'pending_review',?,?)`).run(id, req.user.id, clubId, v.title, v.description, v.kind, v.startsAt, v.venue, v.capacity, at, at);
    audit(req.user, 'event-submitted', 'event', id, `${v.title} · waiting for Admin review`);
    res.status(201).json({ message: 'Submitted for Admin review. Students can register after it is approved.', eventId: id });
  });

  app.post('/api/events/:id/register', requireStudent, (req, res) => {
    const event = transaction(db, () => {
      const e = db.prepare("SELECT * FROM campus_events WHERE id=? AND status='approved'").get(req.params.id);
      if (!e) throw new HttpError(404, 'Event not found.', 'NOT_FOUND');
      if (new Date(e.starts_at).getTime() <= Date.now()) throw new HttpError(409, 'Registration is closed because this event has started.', 'CLOSED');
      if (e.created_by === req.user.id) throw new HttpError(409, 'You organise this event.', 'CONFLICT');
      const existing = db.prepare('SELECT status FROM event_registrations WHERE event_id=? AND user_id=?').get(e.id, req.user.id);
      if (existing && existing.status !== 'cancelled') throw new HttpError(409, 'You are already registered.', 'DUPLICATE');
      if (e.capacity != null) {
        const n = Number(db.prepare("SELECT COUNT(*) AS n FROM event_registrations WHERE event_id=? AND status IN ('registered','attended')").get(e.id).n);
        if (n >= e.capacity) throw new HttpError(409, 'This event is full.', 'CAPACITY');
      }
      const at = nowIso();
      if (existing) db.prepare("UPDATE event_registrations SET status='registered',updated_at=? WHERE event_id=? AND user_id=?").run(at, e.id, req.user.id);
      else db.prepare("INSERT INTO event_registrations(event_id,user_id,status,created_at,updated_at) VALUES(?,?,'registered',?,?)").run(e.id, req.user.id, at, at);
      return e;
    });
    audit(req.user, 'event-registered', 'event', event.id, event.title);
    res.status(201).json({ message: event.kind === 'volunteer' ? 'You signed up as a volunteer.' : 'You are registered.' });
  });

  app.delete('/api/events/:id/register', requireStudent, (req, res) => {
    const event = db.prepare('SELECT * FROM campus_events WHERE id=?').get(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found.', code: 'NOT_FOUND' });
    if (new Date(event.starts_at).getTime() <= Date.now()) return res.status(409).json({ error: 'This event has already started.', code: 'CLOSED' });
    const result = db.prepare("UPDATE event_registrations SET status='cancelled',updated_at=? WHERE event_id=? AND user_id=? AND status='registered'").run(nowIso(), event.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'Active registration not found.', code: 'NOT_FOUND' });
    audit(req.user, 'event-registration-cancelled', 'event', event.id, event.title);
    res.json({ message: 'Registration cancelled.' });
  });

  /* ---------- organiser tools ---------- */
  const organisedEvent = (id, userId) => {
    const e = db.prepare('SELECT * FROM campus_events WHERE id=? AND created_by=?').get(id, userId);
    if (!e) throw new HttpError(404, 'Event not found, or you are not its organiser.', 'NOT_FOUND');
    return e;
  };

  app.get('/api/events/:id/registrations', requireStudent, (req, res) => {
    const event = organisedEvent(req.params.id, req.user.id);
    const rows = db.prepare(`SELECT r.user_id,r.status,r.created_at,u.full_name,u.department,${SESSION_IF_VISIBLE} AS session_name
      FROM event_registrations r JOIN users u ON u.id=r.user_id LEFT JOIN student_profiles sp ON sp.user_id=u.id WHERE r.event_id=? AND r.status IN ('registered','attended')
      ORDER BY r.created_at`).all(event.id);
    res.json({
      event: { id: event.id, title: event.title, startsAt: event.starts_at },
      registrations: rows.map((r) => ({ userId: r.user_id, fullName: r.full_name, department: r.department || '', session: r.session_name || '', status: r.status, since: r.created_at }))
    });
  });

  app.patch('/api/events/:id/registrations/:userId', requireStudent, (req, res) => {
    const event = organisedEvent(req.params.id, req.user.id);
    const status = asString(req.body.status);
    if (!['attended', 'registered'].includes(status)) return res.status(400).json({ error: 'Status must be attended or registered.', code: 'VALIDATION' });
    if (status === 'attended' && new Date(event.starts_at).getTime() > Date.now()) return res.status(409).json({ error: 'Attendance can be recorded after the event starts.', code: 'TOO_EARLY' });
    const result = db.prepare("UPDATE event_registrations SET status=?,updated_at=? WHERE event_id=? AND user_id=? AND status IN ('registered','attended')").run(status, nowIso(), event.id, req.params.userId);
    if (!result.changes) return res.status(404).json({ error: 'Registration not found.', code: 'NOT_FOUND' });
    res.json({ message: status === 'attended' ? 'Marked as attended.' : 'Attendance mark removed.' });
  });

  app.post('/api/events/:id/cancel', requireStudent, (req, res) => {
    const event = organisedEvent(req.params.id, req.user.id);
    const reason = asString(req.body.reason);
    if (reason.length > 500) return res.status(400).json({ error: 'Reason must be 500 characters or fewer.', code: 'VALIDATION' });
    if (!['pending_review', 'approved'].includes(event.status)) return res.status(409).json({ error: 'This event cannot be cancelled.', code: 'CONFLICT' });
    db.prepare("UPDATE campus_events SET status='cancelled',moderation_note=?,updated_at=? WHERE id=?").run(`Cancelled by organiser${reason ? `: ${reason}` : '.'}`, nowIso(), event.id);
    const attendees = db.prepare("SELECT user_id FROM event_registrations WHERE event_id=? AND status='registered'").all(event.id);
    for (const a of attendees) notify(a.user_id, 'event-cancelled', `“${event.title}” was cancelled`, reason, '#/events');
    audit(req.user, 'event-cancelled', 'event', event.id, `${event.title} · ${reason}`);
    res.json({ message: `Event cancelled. ${attendees.length} registered student(s) were notified.` });
  });
};

module.exports.readEventInput = readEventInput;
