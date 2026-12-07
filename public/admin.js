/* RU Bridge — Admin workspace.
 * Buttons are shown according to the Admin's permissions, but every action is checked again
 * on the server; hiding a button is never the security control.
 */
(function () {
  'use strict';
  const { $, $$, esc, api, icon, pill, toast, avatar } = RB;
  const content = $('#content');
  let me = null;
  let perms = { verify: false, moderate: false, manageAdmins: false };
  let summary = {};
  let current = 'overview';

  const ACTION_NAMES = {
    'student-registered': 'Student registered', 'student-approved': 'Approved a student', 'student-rejected': 'Rejected a student',
    'student-id-card-viewed': 'Viewed a private ID card', 'student-post-submitted': 'Student submitted a post', 'student-post-edited-resubmitted': 'Student edited a post',
    'student-post-deleted': 'Student deleted a post', 'admin-content-published': 'Published an official post', 'admin-content-draft-saved': 'Saved an official draft',
    'post-approve': 'Approved a post', 'post-reject': 'Rejected a post', 'post-hide': 'Hid a post', 'post-restore': 'Restored a post', 'post-remove': 'Removed a post',
    'comment-removed': 'Removed a comment', 'report-submitted': 'Student sent a report', 'report-resolved': 'Resolved a report', 'report-dismissed': 'Dismissed a report',
    'user-suspended': 'Suspended a student', 'user-reactivated': 'Reactivated a student', 'student-data-deleted': 'Deleted a student’s personal data', 'student-account-deleted': 'Student deleted their account',
    'admin-created': 'Created an Admin account', 'admin-updated': 'Changed an Admin account', 'admin-signed-in': 'Admin signed in', 'password-changed': 'Changed password',
    'project-submitted': 'Student submitted a project', 'project-edited-resubmitted': 'Student edited a project', 'project-approved': 'Approved a project', 'project-rejected': 'Rejected a project',
    'club-submitted': 'Student proposed a club', 'club-approved': 'Approved a club', 'club-rejected': 'Rejected a club', 'club-archived': 'Archived a club',
    'event-submitted': 'Student submitted an event', 'student-identity-corrected': 'Corrected verified student details', 'demo-password-reset': 'Reset a demo account password',
    'admin-password-reset': 'Admin password reset on the server', 'collaboration-requested': 'Sent a collaboration request', 'event-approved': 'Approved an event', 'event-rejected': 'Rejected an event', 'event-cancelled': 'Cancelled an event', 'admin-event-published': 'Published an official event'
  };
  const SECTIONS = [
    { id: 'overview', label: 'Overview', icon: 'grid', show: () => true },
    { group: 'Review queues' },
    { id: 'students', label: 'Student verification', icon: 'shield', show: () => perms.verify, badge: 'pendingStudents' },
    { id: 'posts', label: 'Post moderation', icon: 'file', show: () => true, badge: 'pendingPosts' },
    { id: 'reports', label: 'Reports', icon: 'flag', show: () => true, badge: 'openReports' },
    { id: 'projects', label: 'Research projects', icon: 'book', show: () => true, badge: 'pendingProjects' },
    { id: 'community', label: 'Clubs & events', icon: 'calendar', show: () => true, badge: 'pendingCommunity' },
    { group: 'Management' },
    { id: 'users', label: 'Student accounts', icon: 'users', show: () => true },
    { id: 'admins', label: 'Admins & roles', icon: 'key', show: () => perms.manageAdmins },
    { id: 'activity', label: 'Activity & audit log', icon: 'pulse', show: () => true }
  ];

  /* ---------- shell ---------- */
  function renderNav() {
    $('#nav').innerHTML = SECTIONS.filter((s) => s.group || s.show()).map((s) => {
      if (s.group) return `<div class="side-label">${esc(s.group)}</div>`;
      const n = s.badge ? Number(summary[s.badge] || 0) : 0;
      return `<a href="#/${s.id}" ${current === s.id ? 'aria-current="page"' : ''}>${icon(s.icon)}<span>${esc(s.label)}</span>${n ? `<span class="badge">${n}</span>` : ''}</a>`;
    }).join('');
  }
  async function refreshSummary() {
    try { summary = await api('/api/admin/summary'); perms = summary.permissions; } catch (_) { /* ignore */ }
    renderNav();
  }
  function closeMenu() { $('#sidebar').classList.remove('open'); $('#sideBackdrop').classList.remove('show'); $('#menuBtn').setAttribute('aria-expanded', 'false'); }
  const VIEWS = {};
  async function route() {
    const id = location.hash.replace(/^#\/?/, '').split('/')[0] || 'overview';
    const section = SECTIONS.find((s) => s.id === id && s.show()) || SECTIONS[0];
    current = section.id;
    closeMenu(); RB.closeModal(); renderNav();
    $('#topTitle').textContent = section.label;
    document.title = `${section.label} — RU Bridge Admin`;
    content.innerHTML = RB.skeleton(3);
    try { await VIEWS[current](); } catch (e) { if (e.status !== 401) content.innerHTML = RB.notice(e.message, 'error'); }
  }
  const rerender = () => route();
  const head = (title, text, actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(text)}</p></div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
  const tabs = (items, active, act) => `<div class="tabs" role="group">${items.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${active === v}">${esc(l)}</button>`).join('')}</div>`;
  const filters = { students: { status: 'pending', q: '' }, posts: { status: 'pending_review', q: '' }, reports: { status: 'open' }, projects: { status: 'pending_review' }, community: { status: 'pending_review' }, users: { status: 'all', q: '', demo: '', department: '' }, activity: { q: '', type: '' } };
  const searchBox = (section, placeholder) => `<form class="search-form" data-search="${section}" role="search" style="display:flex;gap:8px;flex:1 1 260px;max-width:420px"><label class="sr-only" for="q-${section}">Search</label><input class="search" id="q-${section}" name="q" type="search" placeholder="${esc(placeholder)}" value="${esc(filters[section].q || '')}"><button class="ghost" type="submit">Search</button></form>`;
  const roleNote = (perm, text) => (perms[perm] ? '' : RB.notice(text, 'info'));

  /* ---------- reason dialog used by every rejection/removal ---------- */
  function decisionDialog({ title, sub = '', body = '', actions, minReason = {}, onSubmit, wide = false }) {
    const dlg = RB.openModal(`${RB.modalHead(title, sub)}${body}
      <label class="field">Reason / note<textarea id="decisionNote" maxlength="1000" rows="3" placeholder="Shown to the student where relevant and kept in the audit log."></textarea><small>Required (at least 10 characters) for rejections, removals and suspensions.</small></label>
      <div class="form-msg" id="decisionMsg"></div>
      <div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button>${actions.map((a) => `<button class="${a.cls}" type="button" data-decision="${esc(a.value)}">${esc(a.label)}</button>`).join('')}</div>`, { wide });
    $$('[data-decision]', dlg).forEach((b) => b.addEventListener('click', async () => {
      const note = $('#decisionNote', dlg).value.trim();
      const min = minReason[b.dataset.decision] || 0;
      if (note.length < min) { $('#decisionMsg', dlg).innerHTML = RB.notice(`Please write a reason of at least ${min} characters.`, 'error'); return; }
      RB.busy(b, true, 'Saving…');
      try { const r = await onSubmit(b.dataset.decision, note); RB.closeModal(); toast(r.message || 'Saved.'); await refreshSummary(); rerender(); } catch (e) { $('#decisionMsg', dlg).innerHTML = RB.notice(e.message, 'error'); RB.busy(b, false); }
    }));
    return dlg;
  }

  /* ---------- overview ---------- */
  VIEWS.overview = async () => {
    await refreshSummary();
    const { activity } = await api('/api/admin/activity?limit=8');
    const stat = (key, label, target, attn) => `<a class="stat btn ${attn && summary[key] ? 'attn' : ''}" href="#/${target}"><b>${Number(summary[key] || 0)}</b><span>${esc(label)}</span></a>`;
    content.innerHTML = `${head(`Hello, ${RB.firstName(me.fullName)}`, `Signed in as ${RB.ROLES[me.role]}. Queues below update from the database.`)}
      <div class="stats">${perms.verify ? stat('pendingStudents', 'Registrations to verify', 'students', true) : ''}${stat('pendingPosts', 'Posts waiting for review', 'posts', true)}${stat('openReports', 'Open reports', 'reports', true)}
        ${stat('pendingProjects', 'Projects to review', 'projects', true)}${stat('pendingCommunity', 'Clubs & events to review', 'community', true)}</div>
      <div class="stats">${stat('activeStudents', 'Active student accounts', 'users')}${stat('approvedProjects', 'Approved projects', 'projects')}${stat('approvedClubs', 'Approved clubs', 'community')}${stat('upcomingEvents', 'Upcoming events', 'community')}${stat('publishedPosts', 'Published posts', 'posts')}${summary.demoStudents ? `<button class="stat" type="button" data-act="show-demo"><b>${Number(summary.demoStudents)}</b><span>Demo accounts (development data)</span></button>` : ''}</div>
      <div class="grid-2" style="align-items:start">
        <div class="card"><h2>Queue notes</h2><p class="hint" style="margin:4px 0 12px">Simple counting rules (not AI) that point to work needing attention.</p>
          ${summary.insights.length ? summary.insights.map((i) => `<a class="insight tone-${i.tone}" href="#/${i.target}">${icon('alert', 16)}<span>${esc(i.text)}</span></a>`).join('') : `<p class="muted">${icon('check', 16)} Nothing unusual in the queues.</p>`}</div>
        <div class="card"><div class="section-head" style="margin:0"><h2>Recent activity</h2><a href="#/activity">Full log →</a></div>
          <div class="timeline">${activity.length ? activity.map(logRow).join('') : '<p class="muted">No activity yet.</p>'}</div></div>
      </div>`;
  };
  const logRow = (a) => `<div class="item"><span class="hint">${esc(RB.full(a.createdAt))}</span><div><b>${esc(ACTION_NAMES[a.action] || a.action)}</b> <span class="hint">· ${esc(a.actorName)}${a.actorRole === 'student' ? ' (student)' : a.actorRole === 'system' ? '' : ` · ${esc(RB.ROLES[a.actorRole] || a.actorRole)}`}</span>${a.note ? `<div class="hint">${esc(a.note)}</div>` : ''}</div></div>`;

  /* ---------- student verification ---------- */
  VIEWS.students = async () => {
    const f = filters.students;
    const { students } = await api(`/api/admin/students?status=${f.status}&q=${encodeURIComponent(f.q)}`);
    state.students = students;
    content.innerHTML = `${head('Student verification', 'Compare each registration with the uploaded university ID card. Approve only when they match.')}
      <div class="toolbar">${tabs([['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['suspended', 'Suspended'], ['all', 'All']], f.status, 'students-tab')}${searchBox('students', 'Name, email or roll number')}</div>
      ${students.length ? `<div class="card table-wrap"><table><thead><tr><th>Student</th><th>Department</th><th>Roll</th><th>Registered</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
        ${students.map((s) => `<tr><td><b>${esc(s.fullName)}</b><div class="sub">${esc(s.email)}</div></td><td>${esc(s.department)}<div class="sub">${esc(s.session)}</div></td><td>${esc(s.rollNumber)}</td><td>${esc(RB.when(s.createdAt))}</td><td>${pill(s.status)}</td>
        <td class="actions"><button class="${s.status === 'pending' ? 'primary' : 'ghost'} small" type="button" data-act="review-student" data-id="${esc(s.id)}">${s.status === 'pending' ? 'Review' : 'Open'}</button></td></tr>`).join('')}</tbody></table></div>`
        : RB.empty('shield', f.status === 'pending' ? 'No registrations waiting' : 'No students found', f.status === 'pending' ? 'New student registrations will appear here.' : 'Try another filter.')}`;
  };
  const state = {};
  function reviewStudent(s) {
    const decidable = ['pending', 'rejected'].includes(s.status);
    const body = `<div class="split"><dl class="kv"><dt>Email</dt><dd>${esc(s.email)}</dd><dt>Department</dt><dd>${esc(s.department)}</dd><dt>Session</dt><dd>${esc(s.session)}</dd><dt>Roll number</dt><dd>${esc(s.rollNumber)}</dd><dt>Registered</dt><dd>${esc(RB.full(s.createdAt))}</dd>${s.verificationNote ? `<dt>Last note</dt><dd>${esc(s.verificationNote)}</dd>` : ''}</dl>
      <div><div class="id-frame" id="idFrame">${s.hasIdCard ? '<span class="hint">Loading ID card…</span>' : '<span class="hint">No ID card on file.</span>'}</div><p class="hint" style="margin-top:6px">${icon('lock', 13)} Private image. Each view is recorded in the audit log.</p></div></div>
      ${decidable ? '' : RB.notice(s.status === 'approved' ? 'Already approved. Use Student accounts to suspend if needed.' : 'This account is suspended. Reactivate it from Student accounts.', 'info')}`;
    let dlg;
    if (decidable) {
      dlg = decisionDialog({ title: s.fullName, sub: pill(s.status), body, wide: true,
        actions: [{ value: 'rejected', label: 'Reject', cls: 'danger' }, { value: 'approved', label: s.status === 'rejected' ? 'Re-approve' : 'Approve', cls: 'primary' }].filter((a) => !(s.status === 'rejected' && a.value === 'rejected')),
        minReason: { rejected: 10, approved: s.status === 'rejected' ? 10 : 0 },
        onSubmit: (status, note) => api(`/api/admin/students/${encodeURIComponent(s.id)}/status`, { method: 'PATCH', body: { status, note } }) });
    } else {
      dlg = RB.openModal(`${RB.modalHead(s.fullName, pill(s.status))}${body}`, { wide: true });
    }
    if (s.hasIdCard) {
      const img = new Image();
      img.alt = `University ID card uploaded by ${s.fullName}`;
      img.onload = () => { const fr = $('#idFrame', dlg); if (fr) { fr.innerHTML = ''; fr.appendChild(img); } };
      img.onerror = () => { const fr = $('#idFrame', dlg); if (fr) fr.innerHTML = '<span class="hint">The image could not be loaded.</span>'; };
      img.src = `/api/admin/students/${encodeURIComponent(s.id)}/id-card`;
    }
  }

  /* ---------- posts ---------- */
  VIEWS.posts = async () => {
    const f = filters.posts;
    const { posts } = await api(`/api/admin/posts?status=${f.status}&q=${encodeURIComponent(f.q)}`);
    state.posts = posts;
    content.innerHTML = `${head('Post moderation', 'Student posts stay hidden until approved here. Rejections, hiding and removal need a reason.', perms.moderate ? `<button class="primary" type="button" data-act="new-admin-post">${icon('plus')} Official post</button>` : '')}
      ${roleNote('moderate', 'Your role can view posts but not moderate them.')}
      <div class="toolbar">${tabs([['pending_review', 'Needs review'], ['approved', 'Published'], ['rejected', 'Rejected'], ['hidden', 'Hidden'], ['draft', 'Drafts'], ['removed', 'Removed'], ['all', 'All']], f.status, 'posts-tab')}${searchBox('posts', 'Title, text or author')}</div>
      ${posts.length ? `<div class="list">${posts.map((p) => `<article class="card"><div class="card-top"><span class="pill tone-${RB.typeInfo(p.type).tone}">${esc(RB.typeInfo(p.type).label)}</span>${pill(p.status)}<span class="hint grow">${esc(RB.when(p.updatedAt))}</span></div>
        <h3>${esc(p.title)}</h3><p class="card-text clamp">${esc(p.body)}</p>
        <div class="card-foot">${p.authorRole === 'student' ? `${avatar(p.authorName, 24)}<span>${esc(p.authorName)}</span>` : `<span class="role-badge">${icon('shield', 12)} ${esc(p.authorName)}</span>`}<span class="grow"></span><button class="${p.status === 'pending_review' ? 'primary' : 'ghost'} small" type="button" data-act="open-post" data-id="${esc(p.id)}">${p.status === 'pending_review' ? 'Review' : 'Open'}</button></div></article>`).join('')}</div>`
        : RB.empty('file', f.status === 'pending_review' ? 'Nothing to review' : 'No posts here', 'Try another tab or search.')}`;
  };
  function openPost(p) {
    const actions = [];
    if (perms.moderate) {
      if (['pending_review', 'draft'].includes(p.status)) actions.push({ value: 'approve', label: p.status === 'draft' ? 'Publish' : 'Approve', cls: 'primary' });
      if (p.status === 'pending_review') actions.push({ value: 'reject', label: 'Reject', cls: 'danger-ghost' });
      if (p.status === 'approved') actions.push({ value: 'hide', label: 'Hide', cls: 'ghost' });
      if (p.status === 'hidden') actions.push({ value: 'restore', label: 'Restore', cls: 'primary' });
      if (p.status !== 'removed') actions.push({ value: 'remove', label: 'Remove', cls: 'danger' });
    }
    const body = `<div class="card-top">${pill(p.status)}<span class="hint">${esc(RB.typeInfo(p.type).label)} · by ${esc(p.authorName)} · submitted ${esc(RB.full(p.createdAt))}</span></div>
      <div class="quote">${esc(p.body)}</div>${p.moderationNote ? `<div class="note-box"><b>Last note:</b> ${esc(p.moderationNote)}</div>` : ''}`;
    if (!actions.length) { RB.openModal(`${RB.modalHead(p.title)}${body}`, { wide: true }); return; }
    decisionDialog({ title: p.title, body, wide: true, actions, minReason: { reject: 10, hide: 10, remove: 10 },
      onSubmit: (action, note) => api(`/api/admin/posts/${encodeURIComponent(p.id)}/moderation`, { method: 'PATCH', body: { action, note } }) });
  }

  /* ---------- reports ---------- */
  VIEWS.reports = async () => {
    const f = filters.reports;
    const { reports } = await api(`/api/admin/reports?status=${f.status}`);
    state.reports = reports;
    content.innerHTML = `${head('Reports', 'Student reports about posts and comments. Urgent reports (privacy, harassment) are listed first.')}
      ${roleNote('moderate', 'Your role can view reports but not decide them.')}
      <div class="toolbar">${tabs([['open', 'Open'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed'], ['all', 'All']], f.status, 'reports-tab')}</div>
      ${reports.length ? `<div class="list">${reports.map((r) => `<article class="card"><div class="card-top"><b>${esc(r.publicId)}</b>${pill(r.status)}<span class="pill ${r.priority === 'urgent' ? 'tone-red' : 'tone-slate'}">${esc(r.category)}${r.priority === 'urgent' ? ' · urgent' : ''}</span><span class="pill tone-blue">${r.commentId ? 'Comment' : 'Post'}</span><span class="hint grow">${esc(RB.when(r.createdAt))}</span></div>
        <h3>${esc(r.postTitle)}</h3><p class="card-text clamp">${esc(r.reason)}</p>
        <div class="card-foot"><span>Reported by ${esc(r.reporterName)} · about ${esc(r.commentId ? r.commentAuthor : r.postAuthor)}</span><span class="grow"></span><button class="${r.status === 'open' ? 'primary' : 'ghost'} small" type="button" data-act="open-report" data-id="${esc(r.id)}">${r.status === 'open' ? 'Decide' : 'Open'}</button></div></article>`).join('')}</div>`
        : RB.empty('flag', f.status === 'open' ? 'No open reports' : 'No reports here', 'Reports from students will appear here.')}`;
  };
  function openReport(r) {
    const body = `<div><b>Reason given</b><div class="quote" style="margin-top:6px">${esc(r.reason)}</div><p class="hint" style="margin-top:4px">By ${esc(r.reporterName)} · ${esc(RB.full(r.createdAt))}</p></div>
      ${r.commentId ? `<div><b>Reported comment</b> ${pill(r.commentStatus === 'removed' ? 'removed' : 'active', r.commentStatus === 'removed' ? 'Removed' : 'Visible')}<div class="quote" style="margin-top:6px">${esc(r.commentBody)}</div><p class="hint">By ${esc(r.commentAuthor)} · on post “${esc(r.postTitle)}”</p></div>`
        : `<div><b>Reported post</b> ${pill(r.postStatus)}<div class="quote" style="margin-top:6px"><b>${esc(r.postTitle)}</b>\n\n${esc(r.postBody)}</div><p class="hint">By ${esc(r.postAuthor)}</p></div>`}
      ${r.status !== 'open' ? `<div class="note-box"><b>Decision:</b> ${esc(r.action)} — ${esc(r.resolutionNote || '')}<br>${esc(r.resolvedBy || '')} · ${esc(RB.full(r.closedAt))}</div>` : ''}`;
    if (r.status !== 'open' || !perms.moderate) { RB.openModal(`${RB.modalHead(`${r.publicId} · ${r.category}`)}${body}`, { wide: true }); return; }
    const contentActions = r.commentId ? [{ value: 'remove-comment', label: 'Remove comment', cls: 'danger' }] : [{ value: 'hide-post', label: 'Hide post', cls: 'ghost' }, { value: 'remove-post', label: 'Remove post', cls: 'danger' }];
    decisionDialog({ title: `${r.publicId} · ${r.category}`, body, wide: true,
      actions: [{ value: 'dismiss', label: 'Dismiss', cls: 'ghost' }, ...contentActions, { value: 'warn-user', label: 'Warn author', cls: 'ghost' }, { value: 'suspend-user', label: 'Suspend author', cls: 'danger-ghost' }],
      minReason: { dismiss: 10, 'hide-post': 10, 'remove-post': 10, 'remove-comment': 10, 'warn-user': 10, 'suspend-user': 10 },
      onSubmit: (action, note) => api(`/api/admin/reports/${encodeURIComponent(r.id)}/decision`, { method: 'PATCH', body: { action, note } }) });
  }

  /* ---------- research projects ---------- */
  VIEWS.projects = async () => {
    const f = filters.projects;
    const { projects } = await api(`/api/admin/projects?status=${f.status}`);
    state.projects = projects;
    content.innerHTML = `${head('Research projects', 'New and edited projects stay out of student discovery until approved here.')}
      ${roleNote('moderate', 'Your role can view projects but not review them.')}
      <div class="toolbar">${tabs([['pending_review', 'Needs review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All']], f.status, 'projects-tab')}</div>
      ${projects.length ? `<div class="grid">${projects.map((p) => `<article class="card accent"><div class="card-top"><span class="pill tone-gold">${esc(p.projectArea)}</span>${pill(p.reviewStatus)}${pill(p.stage)}</div>
        <h3>${esc(p.title)}</h3><div class="card-meta"><span>${esc(p.ownerName)} · ${esc(p.ownerDepartment)}</span><span>${p.memberCount}/${p.capacity} members</span></div>
        <p class="card-text clamp">${esc(p.description)}</p><div class="tags">${RB.tags(p.requiredSkills.slice(0, 6))}</div>
        <div class="card-actions"><button class="${p.reviewStatus === 'pending_review' ? 'primary' : 'ghost'} small" type="button" data-act="open-project" data-id="${esc(p.id)}">${p.reviewStatus === 'pending_review' ? 'Review' : 'Open'}</button></div></article>`).join('')}</div>`
        : RB.empty('book', f.status === 'pending_review' ? 'No projects waiting' : 'No projects here', 'Projects submitted by students appear here.')}`;
  };
  function openProject(p) {
    const body = `<div class="card-top">${pill(p.reviewStatus)}${pill(p.stage)}<span class="hint">${esc(p.ownerName)} · ${esc(p.ownerDepartment)} · updated ${esc(RB.full(p.updatedAt))}</span></div>
      <div class="quote">${esc(p.description)}</div>${p.requirements ? `<div><b>Requirements</b><p class="card-text">${esc(p.requirements)}</p></div>` : ''}
      <div><p class="hint">Interests</p>${RB.tags(p.interests, 'gold') || '—'}<p class="hint" style="margin-top:6px">Skills</p>${RB.tags(p.requiredSkills) || '—'}</div>${p.moderationNote ? `<div class="note-box"><b>Last note:</b> ${esc(p.moderationNote)}</div>` : ''}`;
    if (p.reviewStatus !== 'pending_review' || !perms.moderate) { RB.openModal(`${RB.modalHead(p.title, esc(p.projectArea))}${body}`, { wide: true }); return; }
    decisionDialog({ title: p.title, sub: esc(p.projectArea), body, wide: true, actions: [{ value: 'rejected', label: 'Request changes', cls: 'danger-ghost' }, { value: 'approved', label: 'Approve', cls: 'primary' }], minReason: { rejected: 10 },
      onSubmit: (status, note) => api(`/api/admin/projects/${encodeURIComponent(p.id)}/review`, { method: 'PATCH', body: { status, note } }) });
  }

  /* ---------- clubs & events ---------- */
  VIEWS.community = async () => {
    const f = filters.community;
    const { items } = await api(`/api/admin/community?status=${f.status}`);
    state.items = items;
    content.innerHTML = `${head('Clubs & events', 'Approve student clubs and events, archive clubs, cancel events, or publish official events.', perms.moderate ? `<button class="primary" type="button" data-act="new-admin-event">${icon('plus')} Official event</button>` : '')}
      ${roleNote('moderate', 'Your role can view clubs and events but not change them.')}
      <div class="toolbar">${tabs([['pending_review', 'Needs review'], ['approved', 'Live'], ['rejected', 'Rejected'], ['archived', 'Archived'], ['cancelled', 'Cancelled'], ['all', 'All']], f.status, 'community-tab')}</div>
      ${items.length ? `<div class="grid">${items.map((i) => `<article class="card"><div class="card-top"><span class="pill ${i.kind === 'club' ? 'tone-gold' : 'tone-blue'}">${i.kind === 'club' ? 'Club' : i.category === 'volunteer' ? 'Volunteer opportunity' : 'Event'}</span>${pill(i.status)}${i.official ? `<span class="role-badge">${icon('shield', 12)} Official</span>` : ''}</div>
        <h3>${esc(i.title)}</h3><div class="card-meta"><span>${esc(i.ownerName)}</span>${i.startsAt ? `<span>${esc(RB.full(i.startsAt))} · ${esc(i.venue)}</span><span>${i.registrations}${i.capacity ? `/${i.capacity}` : ''} registered</span>` : `<span>${esc(i.category)} · ${i.members} members</span>`}</div>
        <p class="card-text clamp">${esc(i.description)}</p>${i.note ? `<div class="note-box">${esc(i.note)}</div>` : ''}
        ${perms.moderate ? `<div class="card-actions">${i.status === 'pending_review' ? `<button class="primary small" type="button" data-act="review-item" data-id="${esc(i.id)}">Review</button>` : ''}
          ${i.kind === 'club' && i.status === 'approved' ? `<button class="ghost small" type="button" data-act="archive-item" data-id="${esc(i.id)}">Archive club</button>` : ''}
          ${i.kind === 'event' && i.status === 'approved' && new Date(i.startsAt) > new Date() ? `<button class="danger-ghost small" type="button" data-act="cancel-item" data-id="${esc(i.id)}">Cancel event</button>` : ''}</div>` : ''}</article>`).join('')}</div>`
        : RB.empty('calendar', 'Nothing here', f.status === 'pending_review' ? 'Club and event proposals appear here.' : 'Try another tab.')}`;
  };
  const itemDecision = (item, actions, minReason) => decisionDialog({ title: item.title, sub: item.kind === 'club' ? 'Student club' : 'Event', wide: true, body: `<div class="quote">${esc(item.description)}</div>`, actions, minReason,
    onSubmit: (status, note) => api(`/api/admin/community/${item.kind}/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { status, note } }) });

  /* ---------- student accounts ---------- */
  VIEWS.users = async () => {
    const f = filters.users;
    const { users } = await api(`/api/admin/users?status=${f.status}&demo=${f.demo}&department=${encodeURIComponent(f.department)}&q=${encodeURIComponent(f.q)}`);
    state.users = users;
    content.innerHTML = `${head('Student accounts', 'Search students, open their academic profile, suspend or reactivate them. New registrations are approved in Student verification.')}
      <div class="toolbar">${tabs([['all', 'All'], ['approved', 'Verified'], ['pending', 'Pending'], ['suspended', 'Suspended'], ['rejected', 'Rejected']], f.status, 'users-tab')}</div>
      <div class="toolbar"><label class="sr-only" for="demoSel">Account type</label><select id="demoSel"><option value="">Real and demo accounts</option><option value="0" ${f.demo === '0' ? 'selected' : ''}>Real accounts only</option><option value="1" ${f.demo === '1' ? 'selected' : ''}>Demo accounts only</option></select>
        <label class="sr-only" for="deptSel">Department</label><select id="deptSel"><option value="">All departments</option>${RB.DEPARTMENTS.map((d) => `<option ${d === f.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
        ${searchBox('users', 'Name, email, roll, username or department')}</div>
      ${f.demo === '1' ? RB.notice('Demo accounts are development data created by "npm run demo-data". They are not verified students. Passwords follow the pattern 1234#username.', 'warn') : ''}
      ${users.length ? `<div class="card table-wrap"><table><thead><tr><th>Student</th><th>Department</th><th>Roll</th><th>Warnings</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${users.map((u) => `<tr><td><div class="person">${avatar(u.fullName, 32, u.avatarUrl)}<div><b>${esc(u.fullName)}</b>${u.isDemo ? ' <span class="pill tone-slate">Demo</span>' : ''}<div class="sub">${esc(u.email)}</div></div></div></td><td>${esc(u.department)}<div class="sub">${esc(u.session)}</div></td><td>${esc(u.rollNumber)}</td><td>${u.warningCount}</td><td>${pill(u.status === 'approved' ? 'active' : u.status, u.status === 'approved' ? 'Verified' : undefined)}${u.suspensionReason ? `<div class="sub">${esc(u.suspensionReason)}</div>` : ''}</td>
        <td class="actions"><button class="ghost small" type="button" data-act="user-profile" data-id="${esc(u.id)}">Profile</button>
          ${perms.moderate && u.warningCount ? `<button class="quiet small" type="button" data-act="warnings" data-id="${esc(u.id)}">Warnings</button>` : ''}
          ${perms.moderate && u.status === 'approved' ? `<button class="danger-ghost small" type="button" data-act="suspend" data-id="${esc(u.id)}">Suspend</button>` : ''}
          ${perms.moderate && u.status === 'suspended' ? `<button class="ghost small" type="button" data-act="reactivate" data-id="${esc(u.id)}">Reactivate</button>` : ''}
          ${perms.manageAdmins ? `<button class="quiet small" type="button" data-act="delete-student" data-id="${esc(u.id)}" aria-label="Delete personal data of ${esc(u.fullName)}">${icon('trash', 14)}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <p class="hint" style="margin-top:8px">${users.length} account(s) shown (up to 500).</p>`
        : RB.empty('users', 'No students found', 'Try another filter.')}`;
    $('#demoSel').addEventListener('change', (e) => { f.demo = e.target.value; rerender(); });
    $('#deptSel').addEventListener('change', (e) => { f.department = e.target.value; rerender(); });
  };

  async function userProfile(id) {
    const { user: u, profile: p, activity } = await api(`/api/admin/users/${encodeURIComponent(id)}`);
    const dlg = RB.openModal(`${RB.modalHead(u.fullName, `${u.isDemo ? 'Demo account · ' : ''}${esc(u.status === 'approved' ? 'Verified' : (RB.STATUS[u.status]?.label || u.status))}`)}
      <div class="split"><div><div class="person" style="margin-bottom:12px">${avatar(u.fullName, 56, u.avatarUrl)}<div><b>${esc(u.fullName)}</b><span>${esc(u.department)} · ${esc(u.session)}</span></div></div>
        <dl class="kv"><dt>Email</dt><dd>${esc(u.email)}</dd><dt>Roll</dt><dd>${esc(u.rollNumber)}</dd>${u.isDemo ? `<dt>Demo username</dt><dd>${esc(u.demoUsername)}</dd>` : ''}<dt>Joined</dt><dd>${esc(RB.full(u.createdAt))}</dd>
        <dt>Phone</dt><dd>${esc(p && p.phone ? p.phone : '—')}</dd><dt>Activity</dt><dd>${activity.posts} posts · ${activity.projects} projects · ${activity.clubs} clubs · ${activity.comments} comments</dd></dl></div>
        <div>${p ? `<p class="hint">Bio</p><p class="card-text">${esc(p.bio || '—')}</p><p class="hint" style="margin-top:8px">Research interests</p>${RB.tags(p.interests, 'gold') || '—'}<p class="hint" style="margin-top:8px">Skills</p>${RB.tags(p.skills) || '—'}<p class="hint" style="margin-top:8px">Preferred roles</p>${RB.tags(p.preferredRoles) || '—'}<p class="hint" style="margin-top:8px">Availability</p><p class="card-text">${esc(p.availability || '—')}</p>` : '<p class="muted">No research profile yet.</p>'}</div></div>
      <div class="dialog-actions">${perms.verify ? `<button class="ghost" type="button" data-act="correct-identity" data-id="${esc(u.id)}">${icon('edit', 15)} Correct verified details</button>` : ''}
        ${u.isDemo && perms.manageAdmins ? `<button class="ghost" type="button" data-act="reset-demo" data-id="${esc(u.id)}" data-name="${esc(u.demoUsername)}">${icon('key', 15)} Reset demo password</button>` : ''}
        <button class="primary" type="button" data-dismiss-modal>Close</button></div>`, { wide: true });
    state.profileUser = u;
    return dlg;
  }

  /* ---------- Admins & roles ---------- */
  VIEWS.admins = async () => {
    const { admins } = await api('/api/admin/admins');
    content.innerHTML = `${head('Admins & roles', 'Each role has different server-side permissions. At least one active Super Admin must remain.', `<button class="primary" type="button" data-act="new-admin">${icon('plus')} Add Admin</button>`)}
      <div class="grid-3" style="margin-bottom:16px">
        <div class="card"><span class="role-badge">Super Admin</span><p class="card-text">Everything, including Admin accounts, roles and permanent deletion of student data.</p></div>
        <div class="card"><span class="role-badge">Verification Admin</span><p class="card-text">Reviews registrations and private ID cards. Cannot moderate content.</p></div>
        <div class="card"><span class="role-badge">Content Moderator</span><p class="card-text">Moderates posts, comments, reports, projects, clubs and events; can suspend students. Cannot verify identities.</p></div></div>
      <div class="card table-wrap"><table><thead><tr><th>Admin</th><th>Role</th><th>Status</th><th>Created</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${admins.map((a) => `<tr><td><b>${esc(a.fullName)}</b>${a.id === me.id ? ' <span class="pill tone-blue">You</span>' : ''}<div class="sub">${esc(a.email)}</div></td>
        <td>${a.id === me.id ? esc(a.roleLabel) : `<label class="sr-only" for="role-${esc(a.id)}">Role</label><select id="role-${esc(a.id)}" data-role-select="${esc(a.id)}" style="width:auto">${Object.entries(RB.ROLES).filter(([k]) => k !== 'student').map(([k, l]) => `<option value="${k}" ${a.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`}</td>
        <td>${pill(a.status)}</td><td>${esc(RB.when(a.createdAt))}</td>
        <td class="actions">${a.id === me.id ? '' : `<button class="${a.status === 'active' ? 'danger-ghost' : 'ghost'} small" type="button" data-act="admin-status" data-id="${esc(a.id)}" data-status="${a.status === 'active' ? 'suspended' : 'active'}">${a.status === 'active' ? 'Suspend' : 'Reactivate'}</button>`}</td></tr>`).join('')}</tbody></table></div>`;
    $$('[data-role-select]').forEach((sel) => sel.addEventListener('change', async () => {
      try { const r = await api(`/api/admin/admins/${encodeURIComponent(sel.dataset.roleSelect)}`, { method: 'PATCH', body: { role: sel.value } }); toast(r.message); } catch (e) { toast(e.message, 'error'); rerender(); }
    }));
  };

  /* ---------- activity ---------- */
  VIEWS.activity = async () => {
    const f = filters.activity;
    const { activity } = await api(`/api/admin/activity?limit=300&q=${encodeURIComponent(f.q)}&type=${encodeURIComponent(f.type)}`);
    content.innerHTML = `${head('Activity & audit log', 'Every privileged or sensitive action is recorded here with who did it and when. Entries cannot be edited.')}
      <div class="toolbar"><label class="sr-only" for="actType">Type</label><select id="actType">${[['', 'All types'], ['student', 'Students'], ['user', 'Accounts'], ['post', 'Posts'], ['comment', 'Comments'], ['report', 'Reports'], ['project', 'Projects'], ['club', 'Clubs'], ['event', 'Events'], ['admin', 'Admins']].map(([v, l]) => `<option value="${v}" ${f.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select>${searchBox('activity', 'Person, action or note')}</div>
      <div class="card"><div class="timeline">${activity.length ? activity.map(logRow).join('') : '<p class="muted">No matching activity.</p>'}</div></div>`;
    $('#actType').addEventListener('change', (e) => { f.type = e.target.value; rerender(); });
  };

  /* ---------- actions ---------- */
  const find = (list, id) => (state[list] || []).find((x) => x.id === id);
  const ACTIONS = {
    'sign-out': () => RB.signOut(),
    'change-password': () => {
      const dlg = RB.openModal(`${RB.modalHead('Change your password', 'Other devices will be signed out.')}
        <form class="stack" id="pwForm"><label class="field">Current password<input type="password" name="currentPassword" required autocomplete="current-password"></label>
        <label class="field">New password<input type="password" name="newPassword" required minlength="6" maxlength="128" autocomplete="new-password"><small>12–128 characters with letters and numbers. On a local development server, exactly six digits (e.g. 123456) is also accepted.</small></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Change password</button></div></form>`);
      RB.bindForm($('#pwForm', dlg), async (f) => { const r = await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value } }); RB.closeModal(); toast(r.message); });
    },
    'students-tab': (el) => { filters.students.status = el.dataset.v; rerender(); },
    'posts-tab': (el) => { filters.posts.status = el.dataset.v; rerender(); },
    'reports-tab': (el) => { filters.reports.status = el.dataset.v; rerender(); },
    'projects-tab': (el) => { filters.projects.status = el.dataset.v; rerender(); },
    'community-tab': (el) => { filters.community.status = el.dataset.v; rerender(); },
    'users-tab': (el) => { filters.users.status = el.dataset.v; rerender(); },
    'show-demo': () => { filters.users = { status: 'all', q: '', demo: '1', department: '' }; location.hash = '#/users'; if (current === 'users') rerender(); },
    'user-profile': (el) => userProfile(el.dataset.id),
    'reset-demo': async (el) => {
      if (!(await RB.confirm('Reset demo password?', `The password for ${el.dataset.name} will be set back to 1234#${el.dataset.name} and their sessions will end.`, { confirmLabel: 'Reset password' }))) return;
      const r = await api(`/api/admin/users/${encodeURIComponent(el.dataset.id)}/reset-demo-password`, { method: 'POST' }); toast(r.message);
    },
    'correct-identity': (el) => {
      const u = state.profileUser;
      const dlg = RB.openModal(`${RB.modalHead('Correct verified details', 'Use only when the ID card shows different information. The change is recorded in the audit log and the student is notified.')}
        <form class="stack" id="identityForm"><label class="field">Full name<input name="fullName" required minlength="3" maxlength="120" value="${esc(u.fullName)}"></label>
        <div class="form-grid"><label class="field">Department<select name="department">${RB.DEPARTMENTS.map((d) => `<option ${d === u.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
          <label class="field">Session<input name="session" required value="${esc(u.session)}" pattern="\\d{4}[\\-–]\\d{2,4}" title="e.g. 2023-24"></label></div>
        <label class="field">Roll number<input name="rollNumber" required value="${esc(u.rollNumber)}"></label>
        <label class="field">Reason<textarea name="note" required minlength="10" maxlength="1000" placeholder="e.g. Name spelling corrected to match the ID card."></textarea></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Save correction</button></div></form>`);
      RB.bindForm($('#identityForm', dlg), async (f) => { const r = await api(`/api/admin/users/${encodeURIComponent(u.id)}/identity`, { method: 'PATCH', body: { fullName: f.fullName.value, department: f.department.value, session: f.session.value, rollNumber: f.rollNumber.value, note: f.note.value } }); RB.closeModal(); toast(r.message); rerender(); });
    },
    'review-student': (el) => reviewStudent(find('students', el.dataset.id)),
    'open-post': (el) => openPost(find('posts', el.dataset.id)),
    'open-report': (el) => openReport(find('reports', el.dataset.id)),
    'open-project': (el) => openProject(find('projects', el.dataset.id)),
    'review-item': (el) => itemDecision(find('items', el.dataset.id), [{ value: 'rejected', label: 'Reject', cls: 'danger-ghost' }, { value: 'approved', label: 'Approve', cls: 'primary' }], { rejected: 10 }),
    'archive-item': (el) => itemDecision(find('items', el.dataset.id), [{ value: 'archived', label: 'Archive club', cls: 'danger' }], { archived: 10 }),
    'cancel-item': (el) => itemDecision(find('items', el.dataset.id), [{ value: 'cancelled', label: 'Cancel event', cls: 'danger' }], { cancelled: 10 }),
    suspend: (el) => { const u = find('users', el.dataset.id); decisionDialog({ title: `Suspend ${u.fullName}`, sub: 'They are signed out immediately and cannot sign in until reactivated.', actions: [{ value: 'suspended', label: 'Suspend', cls: 'danger' }], minReason: { suspended: 10 }, onSubmit: (status, note) => api(`/api/admin/users/${encodeURIComponent(u.id)}/status`, { method: 'PATCH', body: { status, note } }) }); },
    reactivate: (el) => { const u = find('users', el.dataset.id); decisionDialog({ title: `Reactivate ${u.fullName}`, actions: [{ value: 'approved', label: 'Reactivate', cls: 'primary' }], minReason: { approved: 10 }, onSubmit: (status, note) => api(`/api/admin/users/${encodeURIComponent(u.id)}/status`, { method: 'PATCH', body: { status, note } }) }); },
    'delete-student': (el) => {
      const u = find('users', el.dataset.id);
      const dlg = decisionDialog({ title: `Delete personal data of ${u.fullName}`, sub: 'Removes name, email, roll number, ID card, profile and messages. Audit records stay without personal details. This cannot be undone.',
        body: '<label class="field">Type DELETE to confirm<input id="confirmDelete" autocomplete="off"></label>', actions: [{ value: 'delete', label: 'Delete permanently', cls: 'danger' }], minReason: { delete: 10 },
        onSubmit: (_, note) => api(`/api/admin/users/${encodeURIComponent(u.id)}/delete`, { method: 'POST', body: { note, confirm: $('#confirmDelete', dlg).value } }) });
    },
    warnings: async (el) => {
      const { student, warnings } = await api(`/api/admin/users/${encodeURIComponent(el.dataset.id)}/warnings`);
      RB.openModal(`${RB.modalHead(`Warnings for ${student.fullName}`)}${warnings.map((w) => `<div class="note-box"><b>${esc(w.reason)}</b><br><span class="hint">${esc(w.adminName)} · ${esc(RB.full(w.createdAt))}</span></div>`).join('') || '<p class="muted">No warnings.</p>'}`);
    },
    'admin-status': async (el) => {
      const suspend = el.dataset.status === 'suspended';
      if (!(await RB.confirm(suspend ? 'Suspend this Admin?' : 'Reactivate this Admin?', suspend ? 'They are signed out and lose access immediately.' : 'They will be able to sign in again.', { confirmLabel: suspend ? 'Suspend' : 'Reactivate', danger: suspend }))) return;
      const r = await api(`/api/admin/admins/${encodeURIComponent(el.dataset.id)}`, { method: 'PATCH', body: { status: el.dataset.status } }); toast(r.message); rerender();
    },
    'new-admin': () => {
      const dlg = RB.openModal(`${RB.modalHead('Add Admin', 'Share the starting password privately. They should change it after signing in.')}
        <form class="stack" id="adminForm"><label class="field">Full name<input name="fullName" required minlength="3" maxlength="120"></label><label class="field">Email<input type="email" name="email" required></label>
        <label class="field">Role<select name="role"><option value="content_moderator">Content Moderator</option><option value="verification_admin">Verification Admin</option><option value="super_admin">Super Admin</option></select></label>
        <label class="field">Starting password<input type="password" name="password" required minlength="6" maxlength="128" autocomplete="new-password"><small>12–128 characters with letters and numbers, or six digits on a local development server.</small></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Create</button></div></form>`);
      RB.bindForm($('#adminForm', dlg), async (f) => { const r = await api('/api/admin/admins', { method: 'POST', body: { fullName: f.fullName.value, email: f.email.value, role: f.role.value, password: f.password.value } }); RB.closeModal(); toast(r.message); rerender(); });
    },
    'new-admin-post': () => {
      const dlg = RB.openModal(`${RB.modalHead('Official post', 'Shown to students with an RU Bridge Admin label.')}
        <form class="stack" id="adminPostForm"><label class="field">Category<select name="type">${RB.ADMIN_TYPES.map((t) => `<option value="${t}">${esc(RB.typeInfo(t).label)}</option>`).join('')}</select></label>
        <label class="field">Title<input name="title" required minlength="5" maxlength="160"></label><label class="field">Details<textarea name="body" required minlength="20" maxlength="5000" rows="6"></textarea></label>
        <div class="radios"><label><input type="radio" name="status" value="published" checked> Publish now</label><label><input type="radio" name="status" value="draft"> Save as draft</label></div>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Save</button></div></form>`, { wide: true });
      RB.bindForm($('#adminPostForm', dlg), async (f) => { const r = await api('/api/admin/posts', { method: 'POST', body: { type: f.type.value, title: f.title.value, body: f.body.value, status: f.status.value } }); RB.closeModal(); toast(r.message); filters.posts.status = 'all'; rerender(); });
    },
    'new-admin-event': () => {
      const dlg = RB.openModal(`${RB.modalHead('Official event or volunteer call', 'Published immediately with an Official label.')}
        <form class="stack" id="adminEventForm"><label class="field">Title<input name="title" required minlength="5" maxlength="120"></label>
        <div class="form-grid"><label class="field">Type<select name="kind"><option value="event">Campus event</option><option value="volunteer">Volunteer opportunity</option></select></label><label class="field">Date & time<input type="datetime-local" name="startsAt" required></label></div>
        <div class="form-grid"><label class="field">Venue<input name="venue" required minlength="2" maxlength="150"></label><label class="field">Capacity (optional)<input type="number" name="capacity" min="2" max="5000"></label></div>
        <label class="field">Description<textarea name="description" required minlength="20" maxlength="2000" rows="4"></textarea></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Publish</button></div></form>`, { wide: true });
      RB.bindForm($('#adminEventForm', dlg), async (f) => { const r = await api('/api/admin/events', { method: 'POST', body: { title: f.title.value, kind: f.kind.value, startsAt: new Date(f.startsAt.value).toISOString(), venue: f.venue.value, capacity: f.capacity.value, description: f.description.value } }); RB.closeModal(); toast(r.message); filters.community.status = 'approved'; rerender(); });
    }
  };
  document.addEventListener('click', async (event) => {
    const el = event.target.closest('[data-act]');
    if (!el || !ACTIONS[el.dataset.act]) return;
    event.preventDefault();
    try { await ACTIONS[el.dataset.act](el); } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  });
  document.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-search]');
    if (!form) return;
    event.preventDefault();
    filters[form.dataset.search].q = form.q.value.trim();
    rerender();
  });
  $('#menuBtn').addEventListener('click', () => { const open = $('#sidebar').classList.toggle('open'); $('#sideBackdrop').classList.toggle('show', open); $('#menuBtn').setAttribute('aria-expanded', String(open)); });
  $('#sideBackdrop').addEventListener('click', closeMenu);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  window.addEventListener('hashchange', route);

  async function boot() {
    $('#brand').innerHTML = `${RB.logo(40)}<span><b>RU Bridge</b><small>Admin workspace</small></span>`;
    $('#menuBtn').innerHTML = icon('menu', 22);
    try {
      const { user } = await api('/api/auth/me');
      if (user.role === 'student') { location.replace('/app'); return; }
      me = user;
    } catch (_) { return; }
    $('#sideFoot').innerHTML = `<div class="person">${avatar(me.fullName, 32)}<div><b>${esc(me.fullName)}</b><span>${esc(RB.ROLES[me.role])}</span></div></div><button class="ghost small" type="button" data-act="sign-out">${icon('logout', 15)} Sign out</button>`;
    $('#topActions').innerHTML = `${RB.themeButton()}<span class="role-badge">${icon('shield', 13)} ${esc(RB.ROLES[me.role])}</span><button class="ghost small" type="button" data-act="change-password">${icon('key', 14)} Password</button>`;
    await refreshSummary();
    await route();
    setInterval(() => { if (!document.hidden) refreshSummary(); }, 60000);
  }
  boot();
})();
