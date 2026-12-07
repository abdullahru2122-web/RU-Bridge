'use strict';

const { asString, nowIso, makeId, parseStringList, parseStoredList, tooManyItems, projectPayload, profilePayload, avatarUrl, HttpError } = require('../lib/helpers');
const { transaction } = require('../db/database');
const { compareLists } = require('../lib/matching');

/*
 * Research projects and team formation.
 * A project is stored in the `teams` table (kept from V2.1 for compatibility) and its roster in `team_members`.
 *
 * Membership status flow:
 *   owner invites  -> invited   -> accepted | declined
 *   student asks   -> requested -> accepted | declined   (owner decides)
 * New and edited projects need Admin approval (review_status) before other students can discover or join them.
 */
const STAGES = new Set(['planning', 'in_progress', 'completed']);

module.exports = function registerProjectRoutes(app, { db, services, auth }) {
  const { requireStudent } = auth;
  const { audit, notify } = services;

  const baseSelect = `SELECT t.*, u.full_name AS owner_name, u.department AS owner_department,
      (SELECT COUNT(*) FROM team_members x WHERE x.team_id=t.id AND x.status='accepted') AS member_count,
      (SELECT COUNT(*) FROM team_members x WHERE x.team_id=t.id AND x.status='requested') AS pending_requests,
      (SELECT x.status FROM team_members x WHERE x.team_id=t.id AND x.user_id=@me) AS my_status
    FROM teams t JOIN users u ON u.id=t.owner_id`;
  const getProject = (id, meId) => db.prepare(`${baseSelect} WHERE t.id=@id`).get({ id, me: meId });
  const acceptedCount = (teamId) => Number(db.prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id=? AND status='accepted'").get(teamId).n);
  const memberRow = (teamId, userId) => db.prepare('SELECT * FROM team_members WHERE team_id=? AND user_id=?').get(teamId, userId);

  /** Validates create/edit input. Returns { value } or { error }. */
  function readProjectInput(body) {
    const title = asString(body.title);
    const description = asString(body.description);
    const projectArea = asString(body.projectArea);
    const requirements = asString(body.requirements);
    const capacity = Number(body.capacity || 4);
    // Only a title and a research area are required; everything else is optional.
    if (!title || title.length > 120) return { error: title ? 'Project title must be 120 characters or fewer.' : 'Give your project a title.' };
    if (!projectArea || projectArea.length > 100) return { error: projectArea ? 'Research area must be 100 characters or fewer.' : 'Enter a research area, e.g. Machine learning.' };
    if (description.length > 3000) return { error: 'Description must be 3,000 characters or fewer.' };
    if (requirements.length > 1500) return { error: 'Requirements must be 1,500 characters or fewer.' };
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 12) return { error: 'Team size must be between 2 and 12 members.' };
    if (tooManyItems(body.requiredSkills) || tooManyItems(body.interests)) return { error: 'Add no more than 12 skills and 12 research interests.' };
    return {
      value: {
        title, description, projectArea, requirements, capacity,
        requiredSkills: parseStringList(body.requiredSkills), interests: parseStringList(body.interests, { maxLength: 60 })
      }
    };
  }
  /** Only the owner may manage a project; returns the row or throws 404. */
  function ownedProject(id, userId) {
    const team = db.prepare('SELECT * FROM teams WHERE id=? AND owner_id=?').get(id, userId);
    if (!team) throw new HttpError(404, 'Project not found, or you are not its owner.', 'NOT_FOUND');
    return team;
  }
  /** Whether this user may see the project at all. */
  function canView(team, userId) {
    if (team.review_status === 'approved') return true;
    if (team.owner_id === userId) return true;
    return Boolean(memberRow(team.id, userId));
  }

  /* ---------- list & detail ---------- */
  app.get('/api/projects', requireStudent, (req, res) => {
    const scope = asString(req.query.scope || 'discover');
    const q = asString(req.query.q).toLocaleLowerCase();
    if (scope === 'mine') {
      const rows = db.prepare(`${baseSelect}
        WHERE t.owner_id=@me OR EXISTS(SELECT 1 FROM team_members x WHERE x.team_id=t.id AND x.user_id=@me AND x.status IN ('accepted','invited','requested'))
        ORDER BY CASE WHEN t.owner_id=@me THEN 0 ELSE 1 END, t.updated_at DESC LIMIT 200`).all({ me: req.user.id });
      return res.json({ projects: rows.map(projectPayload) });
    }
    const rows = db.prepare(`${baseSelect} WHERE t.review_status='approved' AND u.deleted_at IS NULL
      ORDER BY CASE t.status WHEN 'open' THEN 0 ELSE 1 END, t.updated_at DESC LIMIT 300`).all({ me: req.user.id });
    const profile = db.prepare('SELECT * FROM student_profiles WHERE user_id=?').get(req.user.id);
    const mine = profile ? profilePayload(profile) : { interests: [], skills: [] };
    const projects = rows.map((row) => {
      const p = projectPayload(row);
      // Relevance = overlap of the project's interests/area with your interests, plus your skills it needs.
      const interestFit = compareLists(mine.interests, [...p.interests, p.projectArea]);
      const skillFit = compareLists(mine.skills, p.requiredSkills);
      p.relevance = Math.round(60 * interestFit.similarity + 40 * skillFit.similarity);
      p.relevanceReasons = [
        ...(interestFit.shared.length ? [`Matches your interests: ${interestFit.shared.join(', ')}`] : []),
        ...(skillFit.shared.length ? [`Needs your skills: ${skillFit.shared.join(', ')}`] : [])
      ];
      return p;
    }).filter((p) => !q || [p.title, p.description, p.projectArea, p.ownerDepartment, ...p.requiredSkills, ...p.interests].join(' ').toLocaleLowerCase().includes(q));
    if (asString(req.query.sort) === 'relevant') projects.sort((a, b) => (b.status === 'open') - (a.status === 'open') || b.relevance - a.relevance);
    res.json({ projects });
  });

  app.get('/api/projects/:id', requireStudent, (req, res) => {
    const row = getProject(req.params.id, req.user.id);
    if (!row || !canView(row, req.user.id)) return res.status(404).json({ error: 'Project not found.', code: 'NOT_FOUND' });
    const isOwner = row.owner_id === req.user.id;
    const visibleStatuses = isOwner ? ['accepted', 'invited', 'requested'] : ['accepted'];
    const members = db.prepare(`SELECT m.user_id,m.role,m.status,m.project_role,m.message,m.created_at,u.full_name,u.department,u.avatar_filename,u.avatar_updated_at,p.skills_json
      FROM team_members m JOIN users u ON u.id=m.user_id LEFT JOIN student_profiles p ON p.user_id=u.id
      WHERE m.team_id=? AND m.status IN (${visibleStatuses.map(() => '?').join(',')})
      ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, CASE m.status WHEN 'accepted' THEN 0 WHEN 'requested' THEN 1 ELSE 2 END, m.created_at`)
      .all(row.id, ...visibleStatuses);
    res.json({
      project: { ...projectPayload(row), isOwner },
      members: members.map((m) => ({
        id: m.user_id, fullName: m.full_name, department: m.department || '', role: m.role, status: m.status,
        projectRole: m.project_role || '', message: isOwner ? (m.message || '') : '', skills: parseStoredList(m.skills_json), since: m.created_at,
        avatarUrl: avatarUrl(m.user_id, m.avatar_filename, m.avatar_updated_at)
      }))
    });
  });

  /* ---------- create, edit, status ---------- */
  app.post('/api/projects', requireStudent, (req, res) => {
    const checked = readProjectInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const v = checked.value;
    const openOwned = Number(db.prepare("SELECT COUNT(*) AS n FROM teams WHERE owner_id=? AND status='open'").get(req.user.id).n);
    if (openOwned >= 10) return res.status(409).json({ error: 'You can manage up to 10 open projects at a time. Close one first.', code: 'LIMIT' });
    const id = makeId();
    const at = nowIso();
    transaction(db, () => {
      db.prepare(`INSERT INTO teams(id,owner_id,title,description,project_area,required_skills_json,capacity,status,created_at,updated_at,
          requirements,interests_json,stage,review_status)
        VALUES(?,?,?,?,?,?,?,'open',?,?,?,?,'planning','pending_review')`)
        .run(id, req.user.id, v.title, v.description, v.projectArea, JSON.stringify(v.requiredSkills), v.capacity, at, at, v.requirements, JSON.stringify(v.interests));
      db.prepare(`INSERT INTO team_members(team_id,user_id,role,status,project_role,invited_by,created_at,updated_at)
        VALUES(?,?,'owner','accepted','Project lead',?,?,?)`).run(id, req.user.id, req.user.id, at, at);
    });
    audit(req.user, 'project-submitted', 'project', id, `${v.title} · waiting for Admin review`);
    res.status(201).json({ message: 'Project submitted. Other students can find it after an Admin approves it. You can already invite collaborators.', project: projectPayload(getProject(id, req.user.id)) });
  });

  app.put('/api/projects/:id', requireStudent, (req, res) => {
    const team = ownedProject(req.params.id, req.user.id);
    const checked = readProjectInput(req.body);
    if (checked.error) return res.status(400).json({ error: checked.error, code: 'VALIDATION' });
    const v = checked.value;
    if (v.capacity < acceptedCount(team.id)) return res.status(409).json({ error: 'Team size cannot be smaller than the current number of members.', code: 'CAPACITY' });
    db.prepare(`UPDATE teams SET title=?,description=?,project_area=?,required_skills_json=?,capacity=?,requirements=?,interests_json=?,
      review_status='pending_review',moderation_note=NULL,updated_at=? WHERE id=?`)
      .run(v.title, v.description, v.projectArea, JSON.stringify(v.requiredSkills), v.capacity, v.requirements, JSON.stringify(v.interests), nowIso(), team.id);
    audit(req.user, 'project-edited-resubmitted', 'project', team.id, `${v.title} · back to Admin review`);
    res.json({ message: 'Changes saved and sent for Admin review. The project is hidden from discovery until it is approved again.' });
  });

  app.patch('/api/projects/:id/status', requireStudent, (req, res) => {
    const team = ownedProject(req.params.id, req.user.id);
    const status = req.body.status === undefined ? team.status : asString(req.body.status);
    const stage = req.body.stage === undefined ? team.stage : asString(req.body.stage);
    if (!['open', 'closed'].includes(status)) return res.status(400).json({ error: 'Recruitment status must be open or closed.', code: 'VALIDATION' });
    if (!STAGES.has(stage)) return res.status(400).json({ error: 'Stage must be planning, in progress or completed.', code: 'VALIDATION' });
    db.prepare('UPDATE teams SET status=?,stage=?,updated_at=? WHERE id=?').run(status, stage, nowIso(), team.id);
    audit(req.user, 'project-status-changed', 'project', team.id, `${team.title} · ${status} · ${stage}`);
    res.json({ message: 'Project status updated.' });
  });

  /* ---------- join requests (student -> owner) ---------- */
  app.post('/api/projects/:id/join-requests', requireStudent, (req, res) => {
    const message = asString(req.body.message);
    const projectRole = asString(req.body.projectRole);
    if (message.length > 600) return res.status(400).json({ error: 'Message must be 600 characters or fewer.', code: 'VALIDATION' });
    if (projectRole.length > 60) return res.status(400).json({ error: 'Role must be 60 characters or fewer.', code: 'VALIDATION' });
    const team = transaction(db, () => {
      const t = db.prepare('SELECT * FROM teams WHERE id=?').get(req.params.id);
      if (!t || t.review_status !== 'approved') throw new HttpError(404, 'Project not found.', 'NOT_FOUND');
      if (t.owner_id === req.user.id) throw new HttpError(409, 'You already lead this project.', 'CONFLICT');
      if (t.status !== 'open') throw new HttpError(409, 'This project is not accepting new members.', 'CLOSED');
      if (acceptedCount(t.id) >= t.capacity) throw new HttpError(409, 'This team is already full.', 'CAPACITY');
      const existing = memberRow(t.id, req.user.id);
      if (existing && existing.status !== 'declined') {
        throw new HttpError(409, existing.status === 'invited' ? 'You already have an invitation for this project. Accept it from My Teams.' : 'You already have a request or membership for this project.', 'CONFLICT');
      }
      const at = nowIso();
      if (existing) {
        db.prepare("UPDATE team_members SET role='member',status='requested',project_role=?,message=?,invited_by=NULL,created_at=?,updated_at=? WHERE team_id=? AND user_id=?")
          .run(projectRole, message, at, at, t.id, req.user.id);
      } else {
        db.prepare(`INSERT INTO team_members(team_id,user_id,role,status,project_role,message,created_at,updated_at)
          VALUES(?,?,'member','requested',?,?,?,?)`).run(t.id, req.user.id, projectRole, message, at, at);
      }
      return t;
    });
    notify(team.owner_id, 'project-join-request', `${req.user.full_name} asked to join “${team.title}”`, message, `#/teams`);
    audit(req.user, 'project-join-requested', 'project', team.id, team.title);
    res.status(201).json({ message: 'Request sent to the project lead.' });
  });

  app.delete('/api/projects/:id/join-requests', requireStudent, (req, res) => {
    const result = db.prepare("DELETE FROM team_members WHERE team_id=? AND user_id=? AND status='requested'").run(req.params.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'No pending request found.', code: 'NOT_FOUND' });
    res.json({ message: 'Request withdrawn.' });
  });

  /* Owner accepts or declines a join request. */
  app.patch('/api/projects/:id/requests/:userId', requireStudent, (req, res) => {
    const decision = asString(req.body.decision);
    if (!['accepted', 'declined'].includes(decision)) return res.status(400).json({ error: 'Decision must be accepted or declined.', code: 'VALIDATION' });
    const team = transaction(db, () => {
      const t = ownedProject(req.params.id, req.user.id);
      const row = memberRow(t.id, req.params.userId);
      if (!row || row.status !== 'requested') throw new HttpError(404, 'Pending request not found.', 'NOT_FOUND');
      if (decision === 'accepted' && acceptedCount(t.id) >= t.capacity) throw new HttpError(409, 'The team is full. Increase the team size or remove a member first.', 'CAPACITY');
      db.prepare('UPDATE team_members SET status=?,updated_at=? WHERE team_id=? AND user_id=?').run(decision, nowIso(), t.id, row.user_id);
      return t;
    });
    notify(req.params.userId, 'project-request-decided',
      decision === 'accepted' ? `You joined “${team.title}”` : `Your request for “${team.title}” was declined`, '', '#/teams');
    audit(req.user, `project-request-${decision}`, 'project', team.id, `${team.title} · user ${req.params.userId}`);
    res.json({ message: decision === 'accepted' ? 'Request accepted. The student is now a team member.' : 'Request declined.' });
  });

  /* ---------- invitations (owner -> student) ---------- */
  app.post('/api/projects/:id/invitations', requireStudent, (req, res) => {
    const targetId = asString(req.body.targetUserId);
    const projectRole = asString(req.body.projectRole);
    const message = asString(req.body.message);
    if (!targetId || targetId === req.user.id) return res.status(400).json({ error: 'Choose another verified student to invite.', code: 'VALIDATION' });
    if (projectRole.length > 60 || message.length > 600) return res.status(400).json({ error: 'Role (60) or message (600 characters) is too long.', code: 'VALIDATION' });
    const { team, target } = transaction(db, () => {
      const t = ownedProject(req.params.id, req.user.id);
      if (t.status !== 'open') throw new HttpError(409, 'Reopen recruitment before inviting new members.', 'CLOSED');
      const u = db.prepare("SELECT id,full_name FROM users WHERE id=? AND role='student' AND status='approved' AND deleted_at IS NULL").get(targetId);
      if (!u) throw new HttpError(404, 'Only a verified student can be invited.', 'NOT_FOUND');
      const existing = memberRow(t.id, u.id);
      if (existing && existing.status !== 'declined') {
        throw new HttpError(409, existing.status === 'requested' ? 'This student already asked to join. Accept their request instead.' : 'This student is already a member or has a pending invitation.', 'CONFLICT');
      }
      if (acceptedCount(t.id) >= t.capacity) throw new HttpError(409, 'This team is already full.', 'CAPACITY');
      const at = nowIso();
      if (existing) {
        db.prepare("UPDATE team_members SET role='member',status='invited',project_role=?,message=?,invited_by=?,created_at=?,updated_at=? WHERE team_id=? AND user_id=?")
          .run(projectRole, message, req.user.id, at, at, t.id, u.id);
      } else {
        db.prepare(`INSERT INTO team_members(team_id,user_id,role,status,project_role,message,invited_by,created_at,updated_at)
          VALUES(?,?,'member','invited',?,?,?,?,?)`).run(t.id, u.id, projectRole, message, req.user.id, at, at);
      }
      return { team: t, target: u };
    });
    notify(target.id, 'project-invitation', `${req.user.full_name} invited you to “${team.title}”`, projectRole ? `Suggested role: ${projectRole}` : '', '#/teams');
    audit(req.user, 'project-member-invited', 'project', team.id, `${team.title} · ${target.full_name}`);
    res.status(201).json({ message: `Invitation sent to ${target.full_name}.` });
  });

  app.get('/api/project-invitations', requireStudent, (req, res) => {
    const rows = db.prepare(`SELECT m.team_id,m.project_role,m.message,m.created_at,t.title,t.description,t.project_area,t.required_skills_json,t.capacity,
        t.status AS team_status,u.full_name AS owner_name,u.department AS owner_department
      FROM team_members m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=t.owner_id
      WHERE m.user_id=? AND m.status='invited' ORDER BY m.created_at DESC LIMIT 100`).all(req.user.id);
    res.json({
      invitations: rows.map((r) => ({
        projectId: r.team_id, title: r.title, description: r.description, projectArea: r.project_area,
        requiredSkills: parseStoredList(r.required_skills_json), capacity: Number(r.capacity), projectStatus: r.team_status,
        projectRole: r.project_role || '', message: r.message || '', ownerName: r.owner_name, ownerDepartment: r.owner_department || '', createdAt: r.created_at
      }))
    });
  });

  app.patch('/api/project-invitations/:projectId', requireStudent, (req, res) => {
    const status = asString(req.body.status);
    if (!['accepted', 'declined'].includes(status)) return res.status(400).json({ error: 'Response must be accepted or declined.', code: 'VALIDATION' });
    const team = transaction(db, () => {
      const row = memberRow(req.params.projectId, req.user.id);
      if (!row || row.status !== 'invited') throw new HttpError(404, 'Invitation not found or already answered.', 'NOT_FOUND');
      const t = db.prepare('SELECT * FROM teams WHERE id=?').get(row.team_id);
      if (status === 'accepted') {
        if (t.status !== 'open') throw new HttpError(409, 'This project is no longer accepting members.', 'CLOSED');
        if (acceptedCount(t.id) >= t.capacity) throw new HttpError(409, 'This team is already full.', 'CAPACITY');
      }
      db.prepare('UPDATE team_members SET status=?,updated_at=? WHERE team_id=? AND user_id=?').run(status, nowIso(), t.id, req.user.id);
      return t;
    });
    notify(team.owner_id, 'project-invitation-answered', `${req.user.full_name} ${status === 'accepted' ? 'joined' : 'declined'} “${team.title}”`, '', '#/teams');
    audit(req.user, `project-invitation-${status}`, 'project', team.id, team.title);
    res.json({ message: status === 'accepted' ? 'You joined the team.' : 'Invitation declined.' });
  });

  /* ---------- roster management ---------- */
  app.patch('/api/projects/:id/members/:userId', requireStudent, (req, res) => {
    const team = ownedProject(req.params.id, req.user.id);
    const projectRole = asString(req.body.projectRole);
    if (projectRole.length > 60) return res.status(400).json({ error: 'Role must be 60 characters or fewer.', code: 'VALIDATION' });
    const result = db.prepare("UPDATE team_members SET project_role=?,updated_at=? WHERE team_id=? AND user_id=? AND status IN ('accepted','invited')")
      .run(projectRole, nowIso(), team.id, req.params.userId);
    if (!result.changes) return res.status(404).json({ error: 'Team member not found.', code: 'NOT_FOUND' });
    res.json({ message: 'Project role updated.' });
  });

  app.delete('/api/projects/:id/members/:userId', requireStudent, (req, res) => {
    const team = ownedProject(req.params.id, req.user.id);
    if (req.params.userId === req.user.id) return res.status(409).json({ error: 'The project lead cannot be removed. Close the project instead.', code: 'CONFLICT' });
    const result = db.prepare("DELETE FROM team_members WHERE team_id=? AND user_id=? AND role='member'").run(team.id, req.params.userId);
    if (!result.changes) return res.status(404).json({ error: 'Team member not found.', code: 'NOT_FOUND' });
    notify(req.params.userId, 'project-removed', `You are no longer part of “${team.title}”`, '', '#/teams');
    audit(req.user, 'project-member-removed', 'project', team.id, `${team.title} · user ${req.params.userId}`);
    res.json({ message: 'Member removed.' });
  });

  app.delete('/api/projects/:id/leave', requireStudent, (req, res) => {
    const row = db.prepare(`SELECT m.role,m.status,t.owner_id,t.title FROM team_members m JOIN teams t ON t.id=m.team_id
      WHERE m.team_id=? AND m.user_id=?`).get(req.params.id, req.user.id);
    if (!row || row.status !== 'accepted') return res.status(404).json({ error: 'You are not a member of this project.', code: 'NOT_FOUND' });
    if (row.role === 'owner') return res.status(409).json({ error: 'The project lead cannot leave. Close the project instead.', code: 'CONFLICT' });
    db.prepare("DELETE FROM team_members WHERE team_id=? AND user_id=? AND role='member'").run(req.params.id, req.user.id);
    notify(row.owner_id, 'project-member-left', `${req.user.full_name} left “${row.title}”`, '', '#/teams');
    audit(req.user, 'project-left', 'project', req.params.id, row.title);
    res.json({ message: 'You left the team.' });
  });
};
