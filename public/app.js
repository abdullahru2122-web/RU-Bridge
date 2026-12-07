/* RU Bridge — student workspace.
 * Hash routes (#/home, #/match, #/projects …) keep the browser Back button working.
 * All data comes from the server API; nothing important is stored in the browser.
 * Buttons use data-act="name" and are handled by the ACTIONS table at the bottom.
 */
(function () {
  'use strict';
  const { $, $$, esc, api, icon, pill, toast, avatar, tags } = RB;
  const state = { user: null, profile: null, summary: {}, route: 'home', param: '' };
  const content = $('#content');

  /* ======================= navigation ======================= */
  /* Collaboration Tools categories → Campus Community post types. */
  const COLLAB = {
    study: { type: 'study-group', label: 'Study', icon: 'book', intro: 'Study groups, revision partners and exam preparation.' },
    hackathon: { type: 'hackathon', label: 'Hackathon', icon: 'code', intro: 'Find teammates and ideas for hackathons.' },
    competition: { type: 'competition', label: 'Competition', icon: 'trophy', intro: 'Olympiads, case competitions, contests and practice teams.' },
    'skill-swap': { type: 'skills-services', label: 'Skill Swap', icon: 'swap', intro: 'Teach what you know and learn something new in return.' }
  };
  // Pages a pending (not yet verified) student may open. Everything else needs verification (checked on the server too).
  const PENDING_OK = new Set(['home', 'community', 'notifications', 'profile']);
  const NAV = [
    { id: 'home', label: 'Home', icon: 'home' },
    { group: 'Research Hub' },
    { id: 'match', label: 'Partner Match', icon: 'compass' },
    { id: 'projects', label: 'Research Projects', icon: 'book' },
    { id: 'teams', label: 'My Teams', icon: 'users', badge: (s) => s.pendingInvitations + s.pendingJoinRequests },
    { group: 'Campus' },
    { id: 'community', label: 'Campus Community', icon: 'megaphone' },
    { id: 'clubs', label: 'Clubs', icon: 'flag', badge: (s) => s.pendingClubRequests },
    { id: 'events', label: 'Events & Volunteering', icon: 'calendar' },
    { id: 'lost-found', label: 'Lost & Found', icon: 'tag' },
    { group: 'Collaboration Tools' },
    ...Object.entries(COLLAB).map(([key, c]) => ({ id: 'collab', param: key, label: c.label, icon: c.icon })),
    { group: 'You' },
    { id: 'messages', label: 'Messages', icon: 'chat', badge: (s) => s.unreadMessages + s.pendingCollaborationRequests },
    { id: 'notifications', label: 'Notifications', icon: 'bell', badge: (s) => s.unreadNotifications },
    { id: 'profile', label: 'Profile & Settings', icon: 'settings' }
  ];
  const TITLES = Object.fromEntries(NAV.filter((n) => n.id && !n.param).map((n) => [n.id, n.label]));
  TITLES.student = 'Student profile';
  TITLES.collab = 'Collaboration Tools';
  const isPending = () => Boolean(state.user && state.user.status === 'pending');

  function renderNav() {
    const s = state.summary;
    const pending = isPending();
    $('#nav').innerHTML = NAV.map((n) => {
      if (n.group) return `<div class="side-label">${esc(n.group)}</div>`;
      const count = n.badge && !pending ? Number(n.badge({ pendingInvitations: 0, pendingJoinRequests: 0, pendingClubRequests: 0, unreadMessages: 0, pendingCollaborationRequests: 0, unreadNotifications: 0, ...s }) || 0) : 0;
      const hash = n.param ? `#/${n.id}/${n.param}` : `#/${n.id}`;
      const current = state.route === n.id && (!n.param || state.param === n.param);
      const locked = pending && !PENDING_OK.has(n.id);
      return `<a href="${hash}" class="${n.param ? 'sub' : ''} ${locked ? 'locked' : ''}" ${current ? 'aria-current="page"' : ''}>${icon(n.icon)}<span>${esc(n.label)}</span>${locked ? `<span class="lock" title="Available after verification">${icon('lock', 14)}</span><span class="sr-only">(available after verification)</span>` : ''}${count ? `<span class="badge" aria-label="${count} new">${count}</span>` : ''}</a>`;
    }).join('');
    const unread = Number(s.unreadNotifications || 0);
    $('#topActions').innerHTML = `${RB.themeButton()}
      <a class="btn quiet icon-btn" href="#/notifications" aria-label="Notifications${unread ? `, ${unread} unread` : ''}">${icon('bell', 20)}${unread ? `<span class="dot">${unread > 9 ? '9+' : unread}</span>` : ''}</a>
      <a class="user-chip" href="#/profile">${avatar(state.user.fullName, 28, state.user.avatarUrl)}<span class="name">${esc(state.user.fullName)}</span></a>`;
  }
  async function refreshSummary() {
    try { state.summary = await api('/api/me/summary'); renderNav(); } catch (_) { /* ignore */ }
  }
  function closeMenu() {
    $('#sidebar').classList.remove('open');
    $('#sideBackdrop').classList.remove('show');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
  }

  /* ======================= router ======================= */
  const VIEWS = {};
  async function route() {
    const parts = (location.hash.replace(/^#\/?/, '') || 'home').split('/');
    const name = VIEWS[parts[0]] ? parts[0] : 'home';
    state.route = name;
    state.param = parts.slice(1).join('/');
    closeMenu();
    RB.closeModal();
    renderNav();
    $('#topTitle').textContent = TITLES[name] || 'RU Bridge';
    document.title = `${TITLES[name] || 'Workspace'} — RU Bridge`;
    content.innerHTML = RB.skeleton(3);
    window.scrollTo({ top: 0 });
    if (isPending() && !PENDING_OK.has(name)) { content.innerHTML = lockedPage(); return; }
    try { await VIEWS[name](state.param); } catch (error) {
      if (error.code === 'VERIFICATION_PENDING') content.innerHTML = lockedPage();
      else if (error.status !== 401) content.innerHTML = RB.notice(error.message, 'error');
    }
    if (document.activeElement === document.body) content.focus({ preventScroll: true });
  }
  const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
  const rerender = () => route();

  /* ======================= pending (read-only) helpers ======================= */
  const pendingBanner = () => `<div class="pending-banner" role="status">${icon('clock', 20)}<div><b>Your account is awaiting Admin verification.</b>
    You can browse the Newsfeed while we review your request. Posting, projects, messages and other features unlock automatically once an Admin approves your ID card — no need to sign in again.</div></div>`;
  const lockedPage = () => `${pendingBanner()}${RB.empty('lock', 'Available after verification', 'This section opens as soon as an Admin verifies your account.', '<a class="btn primary" href="#/community">Browse the Newsfeed</a>')}`;
  /** While pending, check every 30 seconds whether an Admin has approved the account. */
  let statusTimer = null;
  function watchVerification() {
    clearInterval(statusTimer);
    if (!isPending()) return;
    statusTimer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const { user } = await api('/api/auth/me');
        if (user.status !== state.user.status) {
          state.user = user;
          clearInterval(statusTimer);
          toast('Your account is verified — all features are now open.');
          renderFoot(); await refreshSummary(); rerender();
        }
      } catch (_) { clearInterval(statusTimer); }
    }, 30000);
  }

  /* ======================= shared pieces ======================= */
  const csv = (value) => RB.list(value);
  function profileCompleteness(p) {
    if (!p) return 0;
    const parts = [p.bio.length >= 40, p.skills.length >= 2, p.interests.length >= 2, p.preferredRoles.length >= 1, Boolean(p.availability)];
    return Math.round((parts.filter(Boolean).length / parts.length) * 100);
  }
  function projectCard(p, { compact = false } = {}) {
    const mine = p.ownerId === state.user.id;
    const statusPills = `${pill(p.stage)}${p.status === 'closed' ? pill('closed', 'Not recruiting') : ''}${p.reviewStatus !== 'approved' ? pill(p.reviewStatus) : ''}${mine ? '<span class="pill tone-blue">You lead</span>' : p.myStatus ? pill(p.myStatus) : ''}`;
    return `<article class="card accent">
      <div class="card-top"><span class="pill tone-gold">${esc(p.projectArea)}</span>${statusPills}</div>
      <h3>${esc(p.title)}</h3>
      <div class="card-meta"><span>${esc(p.ownerName)}${p.ownerDepartment ? ` · ${esc(p.ownerDepartment)}` : ''}</span><span>${p.memberCount}/${p.capacity} members</span></div>
      <p class="card-text clamp">${esc(p.description)}</p>
      ${p.requiredSkills.length ? `<div class="tags">${tags(p.requiredSkills.slice(0, compact ? 4 : 8))}</div>` : ''}
      ${!compact && p.relevanceReasons && p.relevanceReasons.length ? `<ul class="reasons">${p.relevanceReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      <div class="card-actions"><button class="ghost small" type="button" data-act="open-project" data-id="${esc(p.id)}">View details</button>
      ${!mine && !p.myStatus && p.status === 'open' && p.reviewStatus === 'approved' ? `<button class="primary small" type="button" data-act="request-join" data-id="${esc(p.id)}">${icon('hand', 15)} Ask to join</button>` : ''}</div>
    </article>`;
  }
  function postTypeLabel(p) { return p.authorRole && p.authorRole !== 'student' ? 'Official Announcement' : RB.typeInfo(p.type).label; }
  function miniPost(p) {
    const info = RB.typeInfo(p.authorRole !== 'student' ? 'announcement' : p.type);
    return `<button class="mini-post" type="button" data-act="open-post" data-id="${esc(p.id)}"><span class="pill tone-${info.tone}">${icon(info.icon, 13)} ${esc(postTypeLabel(p))}</span>
      <h4>${esc(p.title)}</h4><p>${esc(p.body)}</p><span class="hint">${esc(p.authorName)} · ${esc(RB.when(p.publishedAt))} · ${p.commentCount} comment${p.commentCount === 1 ? '' : 's'}</span></button>`;
  }

  /* ======================= HOME ======================= */
  VIEWS.home = async () => {
    const pending = isPending();
    const [home, postsRes, profileRes, projectsRes] = await Promise.all([
      api('/api/home'),
      api('/api/posts?limit=4'),
      api('/api/profile'),
      pending ? Promise.resolve({ projects: [] }) : api('/api/projects?scope=discover&sort=relevant')
    ]);
    state.profile = profileRes.profile;
    const completeness = profileCompleteness(state.profile);
    const s = state.summary;
    const todo = pending ? '' : [
      s.pendingInvitations ? `<a href="#/teams">${icon('users', 15)} ${s.pendingInvitations} team invitation(s)</a>` : '',
      s.pendingJoinRequests ? `<a href="#/teams">${icon('hand', 15)} ${s.pendingJoinRequests} join request(s) to review</a>` : '',
      s.pendingCollaborationRequests ? `<a href="#/messages">${icon('chat', 15)} ${s.pendingCollaborationRequests} collaboration request(s)</a>` : '',
      s.pendingClubRequests ? `<a href="#/clubs">${icon('flag', 15)} ${s.pendingClubRequests} club request(s)</a>` : ''
    ].filter(Boolean).join('');
    const featured = projectsRes.projects.filter((p) => p.status === 'open' && p.ownerId !== state.user.id).slice(0, 2);
    const firstName = esc(RB.firstName(state.user.fullName));
    const hero = `<section class="home-hero" aria-label="Welcome">
      <div class="hero-inner"><span class="kicker">Your campus · Your connections</span>
        <h1>Welcome, ${firstName}. Find research partners and build your RU community.</h1>
        <p>One place for University of Rajshahi students to collaborate on research, share opportunities and stay connected.</p>
        <div class="hero-actions">${pending
          ? '<a class="btn light" href="#/community">Browse the Newsfeed</a>'
          : `<a class="btn light" href="#/projects">${icon('compass', 16)} Explore research projects</a><a class="btn glass" href="#/community">${icon('users', 16)} Join the community</a>`}</div>
        ${pending ? '' : `<div class="hero-meta"><span>${esc(state.user.department)}</span><span>Profile ${completeness}% complete</span>${completeness < 100 ? '<a class="btn glass small" href="#/profile">Complete profile</a>' : ''}</div>`}
      </div></section>`;
    const tiles = pending ? '' : `<div class="qa-head"><div><h2>Quick actions</h2><p>Choose what you came to RU Bridge for.</p></div></div>
      <nav class="quick-actions tiles" aria-label="Quick actions">
        <a class="qa" href="#/match"><span class="qa-icon">${icon('compass', 20)}</span><b>Find research partners</b><small>Matched by interests and skills</small></a>
        <button class="qa" type="button" data-act="new-project"><span class="qa-icon">${icon('plus', 20)}</span><b>Create a project</b><small>Describe it and build a team</small></button>
        <a class="qa" href="#/collab/study"><span class="qa-icon">${icon('swap', 20)}</span><b>Collaboration tools</b><small>Study, hackathons, competitions, skill swap</small></a>
        <a class="qa" href="#/lost-found"><span class="qa-icon">${icon('tag', 20)}</span><b>Lost &amp; Found</b><small>Items around campus</small></a>
        <a class="qa" href="#/events"><span class="qa-icon">${icon('calendar', 20)}</span><b>Events &amp; clubs</b><small>Register, volunteer or join</small></a>
      </nav>`;
    const main = `
      ${tiles}
      ${pending ? '' : `<section class="section"><div class="section-head"><h2>${icon('book')} Featured research projects</h2><a href="#/projects">View all →</a></div>
        ${featured.length ? `<div class="grid-2">${featured.map((p) => projectCard(p, { compact: true })).join('')}</div>`
          : RB.empty('book', 'No open projects yet', 'Approved research projects from verified students will appear here. Start one and invite collaborators.', '<button class="primary small" type="button" data-act="new-project">Create a project</button>')}</section>`}
      <section class="section" ${pending ? 'style="margin-top:0"' : ''}><div class="section-head"><h2>${icon('megaphone')} Latest from Campus Community</h2><a href="#/community">View all posts →</a></div>
        ${postsRes.posts.length ? `<div class="list">${postsRes.posts.slice(0, 4).map(postCard).join('')}</div>`
          : RB.empty('megaphone', 'No published posts yet', 'Posts appear here after an Admin approves them.', pending ? '' : '<button class="ghost small" type="button" data-act="new-post">Write a post</button>')}
      </section>`;
    content.innerHTML = `${hero}${pending ? pendingBanner() : ''}${todo ? `<div class="todo-strip" aria-label="Things waiting for you">${todo}</div>` : ''}
      <div class="home-grid"><div class="home-main">${main}</div><aside class="home-aside" aria-label="Campus information">${homePanels(home, pending)}</aside></div>`;
  };

  /** Right-hand panels. Every number and item comes from the database (GET /api/home). */
  function homePanels(home, pending) {
    const st = home.stats;
    const glance = [
      ['book', st.researchProjects, 'Research projects', '#/projects'], ['users', st.verifiedStudents, 'Student accounts', '#/match'],
      ['calendar', st.upcomingEvents, 'Upcoming events', '#/events'], ['flag', st.clubs, 'Student clubs', '#/clubs'],
      ['megaphone', st.publishedPosts, 'Community posts', '#/community']
    ].map(([ic, n, label, href]) => {
      const inner = `<span class="gi">${icon(ic, 18)}</span><span><b>${Number(n)}</b><span>${esc(label)}</span></span>`;
      return pending && href !== '#/community' ? `<div class="glance-row">${inner}</div>` : `<a class="glance-row" href="${href}">${inner}</a>`;
    }).join('');
    const events = home.events.length ? home.events.map((e) => {
      const d = RB.dateParts(e.startsAt);
      const inner = `<span class="d"><b>${esc(d.day)}</b><small>${esc(d.month)}</small></span><span><strong>${esc(e.title)}</strong><span>${esc(d.weekday)} ${esc(d.time)} · ${esc(e.venue)}${e.official ? ' · Official' : ''}</span></span>`;
      return pending ? `<div class="mini-event ${e.kind}">${inner}</div>` : `<a class="mini-event ${e.kind}" href="#/events">${inner}</a>`;
    }).join('') : '<p class="empty-mini">No upcoming events yet.</p>';
    const popular = home.popularProjects.length ? home.popularProjects.map((p) => `<button type="button" ${pending ? 'disabled' : `data-act="open-project" data-id="${esc(p.id)}"`}><strong>${esc(p.title)}</strong><span>${esc(p.area)} · ${p.members}/${p.capacity} members${p.status === 'open' ? '' : ' · not recruiting'}</span></button>`).join('')
      : '<p class="empty-mini">No approved projects yet.</p>';
    const areas = home.researchAreas.length ? `<div class="area-chips">${home.researchAreas.map((a) => `<button type="button" ${pending ? 'disabled' : `data-act="area-search" data-q="${esc(a.name)}"`}>${esc(a.name)}<small>${a.count}</small></button>`).join('')}</div>`
      : '<p class="empty-mini">Research areas appear as students add projects and interests.</p>';
    return `<section class="panel"><h2>RU at a Glance</h2><div class="glance">${glance}</div></section>
      <section class="panel"><h2>Campus Events ${pending ? '' : '<a href="#/events">View all →</a>'}</h2>${events}</section>
      <section class="panel"><h2>Popular Research ${pending ? '' : '<a href="#/projects">View all →</a>'}</h2><div class="popular">${popular}</div></section>
      <section class="panel"><h2>Research Areas</h2>${areas}</section>`;
  }

  /* ======================= PARTNER MATCH ======================= */
  VIEWS.match = async () => {
    const filters = state.matchFilters || { q: '', department: '' };
    const data = await api(`/api/matching?q=${encodeURIComponent(filters.q)}&department=${encodeURIComponent(filters.department)}`);
    const w = data.weights || {};
    const weightTags = [['Interests', w.interests], ['Skills', w.skills], ['Your projects’ needs', w.projectNeeds], ['Same department', w.department], ['Complementary roles', w.roles], ['Availability', w.availability]]
      .map(([k, v]) => `<span class="tag">${esc(k)} · ${v}</span>`).join('');
    let body;
    if (data.needsProfile) {
      body = RB.empty('compass', 'Add your research profile first', 'Matching compares your research interests, skills and preferred roles with other verified students.', '<a class="btn primary" href="#/profile">Complete profile</a>');
    } else if (!data.matches.length) {
      body = RB.empty('users', 'No suggestions yet', filters.q || filters.department ? 'No students match these filters. Try clearing them.' : 'No other student shares your interests or skills yet. Add more interests or check back as more students join.');
    } else {
      body = `<div class="grid">${data.matches.map((m) => `<article class="card">
        <div class="card-top">${avatar(m.fullName, 44, m.avatarUrl)}<div class="person"><div><b>${esc(m.fullName)}</b><span>${esc(m.department)}${m.session ? ` · ${esc(m.session)}` : ''}</span></div></div>
          <span class="grow score" title="Rule-based fit score, not a probability">${m.score}<small>fit</small></span></div>
        <div class="score-bar" aria-hidden="true"><span style="width:${m.score}%"></span></div>
        ${m.reasons.length ? `<ul class="reasons">${m.reasons.slice(0, 4).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
        <div class="tags">${tags(m.interests.slice(0, 4), 'gold')}${tags(m.skills.slice(0, 4))}</div>
        <div class="card-actions">
          <button class="ghost small" type="button" data-act="open-student" data-id="${esc(m.id)}">View profile</button>
          ${connectButton(m.id, m.fullName, m.connection)}
          <button class="quiet small" type="button" data-act="invite-to-project" data-id="${esc(m.id)}" data-name="${esc(m.fullName)}">${icon('plus', 14)} Invite to project</button>
        </div></article>`).join('')}</div>`;
    }
    content.innerHTML = `<div class="page-head"><div><h1>Research Partner Match</h1><p>Suggestions ranked from your research profile. Each card explains why the student was suggested.</p></div>
      <div class="actions"><a class="btn ghost" href="#/profile">${icon('edit', 15)} Edit my profile</a></div></div>
      <div class="method-note">${icon('spark', 18)}<div><b>How the fit score works.</b> It is a rule-based score out of 100 — no external AI service is used, and it is not a probability of success.
        Points come from:<div class="weights">${weightTags}</div></div></div>
      ${data.needsProfile ? '' : `<form class="toolbar" id="matchFilters" role="search">
        <label class="sr-only" for="mq">Search suggestions</label><input class="search" id="mq" name="q" type="search" placeholder="Search by name, skill or interest" value="${esc(filters.q)}">
        <label class="sr-only" for="md">Department</label><select id="md" name="department"><option value="">All departments</option>${RB.DEPARTMENTS.map((d) => `<option ${d === filters.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
        <button class="ghost" type="submit">Apply</button></form>`}
      ${body}`;
    const form = $('#matchFilters');
    if (form) form.addEventListener('submit', (e) => { e.preventDefault(); state.matchFilters = { q: form.q.value.trim(), department: form.department.value }; rerender(); });
  };
  function connectButton(id, name, connection) {
    const st = connection ? connection.state : 'none';
    if (st === 'connected') return `<a class="btn primary small" href="#/messages/${esc(id)}">${icon('chat', 14)} Message</a>`;
    if (st === 'request-sent') return `<span class="pill tone-gold">Request sent</span>${connection.requestId ? `<button class="ghost small" type="button" data-act="answer-collab" data-id="${esc(connection.requestId)}" data-status="cancelled">Cancel collaboration request</button>` : ''}`;
    if (st === 'request-received') return '<a class="btn primary small" href="#/messages">Respond to request</a>';
    return `<button class="primary small" type="button" data-act="connect" data-id="${esc(id)}" data-name="${esc(name)}">${icon('send', 14)} Send collaboration request</button>`;
  }

  /* ======================= STUDENT PROFILE (other) ======================= */
  VIEWS.student = async (id) => {
    const { student: s } = await api(`/api/students/${encodeURIComponent(id)}`);
    content.innerHTML = `<div class="page-head"><div class="person">${avatar(s.fullName, 56, s.avatarUrl)}<div><h1>${esc(s.fullName)}</h1><span>${esc(s.department)}${s.session ? ` · Session ${esc(s.session)}` : ''}</span></div></div>
      <div class="actions">${s.isMe ? '<a class="btn ghost" href="#/profile">Edit my profile</a>' : `${connectButton(s.id, s.fullName, s.connection)}<button class="ghost" type="button" data-act="invite-to-project" data-id="${esc(s.id)}" data-name="${esc(s.fullName)}">Invite to project</button>`}</div></div>
      <div class="grid-2"><div class="card"><h2>About</h2><p class="card-text">${s.bio ? esc(s.bio) : '<span class="muted">No bio yet.</span>'}</p>
        ${s.availability ? `<p class="hint" style="margin-top:10px">${icon('clock', 14)} ${esc(s.availability)}</p>` : ''}
        ${s.phone ? `<p class="hint" style="margin-top:6px">Phone: ${esc(s.phone)}</p>` : ''}</div>
        <div class="card"><h2>Research profile</h2>
          <p class="hint" style="margin-top:10px">Research interests</p><div>${tags(s.interests, 'gold') || '<span class="muted">—</span>'}</div>
          <p class="hint" style="margin-top:10px">Skills</p><div>${tags(s.skills) || '<span class="muted">—</span>'}</div>
          <p class="hint" style="margin-top:10px">Preferred roles</p><div>${tags(s.preferredRoles) || '<span class="muted">—</span>'}</div></div></div>
      <section class="section"><div class="section-head"><h2>Projects</h2></div>${s.projects.length ? `<div class="list">${s.projects.map((p) => `<button class="mini-post" type="button" data-act="open-project" data-id="${esc(p.id)}"><span class="pill tone-gold">${esc(p.area)}</span><h4>${esc(p.title)}</h4></button>`).join('')}</div>` : '<p class="muted">No public projects yet.</p>'}</section>`;
  };

  /* ======================= RESEARCH PROJECTS ======================= */
  VIEWS.projects = async () => {
    const f = state.projectFilters || { q: '', sort: 'relevant' };
    const data = await api(`/api/projects?scope=discover&sort=${f.sort}&q=${encodeURIComponent(f.q)}`);
    content.innerHTML = `<div class="page-head"><div><h1>Research Projects</h1><p>Discover approved projects from verified students, ask to join, or start your own.</p></div>
      <div class="actions"><button class="primary" type="button" data-act="new-project">${icon('plus')} Create project</button></div></div>
      <form class="toolbar" id="projectFilters" role="search"><label class="sr-only" for="pq">Search projects</label>
        <input class="search" id="pq" name="q" type="search" placeholder="Search title, area, skill…" value="${esc(f.q)}">
        <label class="sr-only" for="ps">Sort</label><select id="ps" name="sort"><option value="relevant" ${f.sort === 'relevant' ? 'selected' : ''}>Most relevant to me</option><option value="recent" ${f.sort === 'recent' ? 'selected' : ''}>Most recent</option></select>
        <button class="ghost" type="submit">Apply</button><a class="btn quiet" href="#/teams">${icon('users', 15)} My teams</a></form>
      ${data.projects.length ? `<div class="grid">${data.projects.map((p) => projectCard(p)).join('')}</div>`
        : RB.empty('book', f.q ? 'No projects match your search' : 'No approved projects yet', f.q ? 'Try different words.' : 'Be the first: create a project. It becomes visible to others after Admin review.', '<button class="primary small" type="button" data-act="new-project">Create project</button>')}`;
    const form = $('#projectFilters');
    form.addEventListener('submit', (e) => { e.preventDefault(); state.projectFilters = { q: form.q.value.trim(), sort: form.sort.value }; rerender(); });
    form.sort.addEventListener('change', () => form.requestSubmit());
  };

  function projectForm(p = {}) {
    return `<form class="stack" id="projectForm" novalidate>
      <label class="field">Project title<input name="title" required maxlength="120" value="${esc(p.title || '')}" placeholder="e.g. Low-cost air-quality sensing for Rajshahi"></label>
      <label class="field">Research area<input name="projectArea" required maxlength="100" value="${esc(p.projectArea || '')}" placeholder="e.g. Environmental Science"></label>
      <label class="field"><span>Short description <span class="hint">(optional)</span></span><textarea name="description" maxlength="3000" rows="4" placeholder="What question are you exploring? A sentence or two is enough to start.">${esc(p.description || '')}</textarea></label>
      <div class="form-grid"><label class="field">Research interests<input name="interests" maxlength="700" value="${esc((p.interests || []).join(', '))}" placeholder="air pollution, IoT, public health"><small>Separate with commas (up to 12).</small></label>
        <label class="field">Required skills<input name="requiredSkills" maxlength="700" value="${esc((p.requiredSkills || []).join(', '))}" placeholder="Python, sensors, statistics"><small>Separate with commas (up to 12).</small></label></div>
      <label class="field">Requirements (optional)<textarea name="requirements" maxlength="1500" rows="3" placeholder="Time commitment, equipment, supervisor, expected outcome…">${esc(p.requirements || '')}</textarea></label>
      <label class="field">Team size<select name="capacity">${[2, 3, 4, 5, 6, 8, 10, 12].map((n) => `<option value="${n}" ${Number(p.capacity || 4) === n ? 'selected' : ''}>${n} members</option>`).join('')}</select></label>
      <div class="form-msg"></div>
      <div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">${p.id ? 'Save and resubmit' : 'Submit for review'}</button></div></form>`;
  }
  const projectBody = (f) => ({ title: f.title.value, projectArea: f.projectArea.value, description: f.description.value, interests: csv(f.interests.value), requiredSkills: csv(f.requiredSkills.value), requirements: f.requirements.value, capacity: Number(f.capacity.value) });

  async function openProject(id) {
    const { project: p, members } = await api(`/api/projects/${encodeURIComponent(id)}`);
    const accepted = members.filter((m) => m.status === 'accepted');
    const requests = members.filter((m) => m.status === 'requested');
    const invited = members.filter((m) => m.status === 'invited');
    const memberRow = (m, extra = '') => `<div class="member-row">${avatar(m.fullName, 34, m.avatarUrl)}<div class="grow"><b>${esc(m.fullName)}</b> <span class="hint">${esc(m.department)}</span>
      <div class="hint">${m.role === 'owner' ? 'Project lead' : esc(m.projectRole || 'Member')}${m.message ? ` · “${esc(m.message)}”` : ''}</div></div><div class="acts">${extra}</div></div>`;
    const ownerTools = p.isOwner ? `
      ${p.reviewStatus === 'pending_review' ? RB.notice('Waiting for Admin review. Only you and invited students can see this project until it is approved.', 'warn') : ''}
      ${p.reviewStatus === 'rejected' ? RB.notice(`An Admin asked for changes: ${p.moderationNote || 'no note'}. Edit and resubmit.`, 'error') : ''}
      ${requests.length ? `<h3>Join requests</h3><div>${requests.map((m) => memberRow(m, `<button class="primary small" type="button" data-act="decide-request" data-project="${esc(p.id)}" data-user="${esc(m.id)}" data-decision="accepted">Accept</button><button class="ghost small" type="button" data-act="decide-request" data-project="${esc(p.id)}" data-user="${esc(m.id)}" data-decision="declined">Decline</button>`)).join('')}</div>` : ''}
      ${invited.length ? `<h3>Invitations sent</h3><div>${invited.map((m) => memberRow(m, `<button class="quiet small" type="button" data-act="remove-member" data-project="${esc(p.id)}" data-user="${esc(m.id)}">Cancel invitation</button>`)).join('')}</div>` : ''}` : '';
    const dlg = RB.openModal(`${RB.modalHead(p.title, `${esc(p.projectArea)} · led by ${esc(p.ownerName)}`)}
      <div class="card-top">${pill(p.stage)}${pill(p.status === 'open' ? 'open' : 'closed', p.status === 'open' ? 'Recruiting' : 'Not recruiting')}${p.reviewStatus !== 'approved' ? pill(p.reviewStatus) : ''}<span class="hint">${p.memberCount}/${p.capacity} members</span></div>
      <div class="quote">${esc(p.description)}</div>
      ${p.requirements ? `<div><b>Requirements</b><p class="card-text">${esc(p.requirements)}</p></div>` : ''}
      <div>${p.interests.length ? `<p class="hint">Research interests</p>${tags(p.interests, 'gold')}` : ''}${p.requiredSkills.length ? `<p class="hint" style="margin-top:8px">Skills needed</p>${tags(p.requiredSkills)}` : ''}</div>
      ${ownerTools}
      <h3>Team roster</h3><div>${accepted.map((m) => memberRow(m, p.isOwner && m.role !== 'owner'
        ? `<button class="quiet small" type="button" data-act="set-role" data-project="${esc(p.id)}" data-user="${esc(m.id)}" data-role="${esc(m.projectRole)}">Set role</button><button class="danger-ghost small" type="button" data-act="remove-member" data-project="${esc(p.id)}" data-user="${esc(m.id)}">Remove</button>`
        : !p.isOwner && m.id !== state.user.id && p.myStatus === 'accepted' ? `<a class="btn quiet small" href="#/messages/${esc(m.id)}">Message</a>` : '')).join('')}</div>
      <div class="dialog-actions">
        ${p.isOwner ? `<button class="ghost" type="button" data-act="edit-project" data-id="${esc(p.id)}">${icon('edit', 15)} Edit</button>
          <label class="sr-only" for="stageSel">Stage</label><select id="stageSel" style="width:auto">${['planning', 'in_progress', 'completed'].map((s) => `<option value="${s}" ${p.stage === s ? 'selected' : ''}>${RB.STATUS[s].label}</option>`).join('')}</select>
          <button class="ghost" type="button" data-act="toggle-recruiting" data-id="${esc(p.id)}" data-status="${p.status === 'open' ? 'closed' : 'open'}">${p.status === 'open' ? 'Stop recruiting' : 'Reopen recruiting'}</button>` : ''}
        ${!p.isOwner && p.myStatus === 'accepted' ? `<button class="danger-ghost" type="button" data-act="leave-project" data-id="${esc(p.id)}">Leave team</button>` : ''}
        ${!p.isOwner && p.myStatus === 'requested' ? `<button class="ghost" type="button" data-act="withdraw-request" data-id="${esc(p.id)}">Withdraw request</button>` : ''}
        ${!p.isOwner && p.myStatus === 'invited' ? `<button class="primary" type="button" data-act="answer-invite" data-id="${esc(p.id)}" data-status="accepted">Accept invitation</button><button class="ghost" type="button" data-act="answer-invite" data-id="${esc(p.id)}" data-status="declined">Decline</button>` : ''}
        ${!p.isOwner && !p.myStatus && p.status === 'open' && p.reviewStatus === 'approved' ? `<button class="primary" type="button" data-act="request-join" data-id="${esc(p.id)}">Ask to join</button>` : ''}
      </div>`, { wide: true });
    const stageSel = $('#stageSel', dlg);
    if (stageSel) stageSel.addEventListener('change', async () => {
      try { await api(`/api/projects/${encodeURIComponent(p.id)}/status`, { method: 'PATCH', body: { stage: stageSel.value } }); toast('Stage updated.'); } catch (e) { toast(e.message, 'error'); }
    });
  }

  /* ======================= MY TEAMS ======================= */
  VIEWS.teams = async () => {
    const [mine, inv] = await Promise.all([api('/api/projects?scope=mine'), api('/api/project-invitations')]);
    const led = mine.projects.filter((p) => p.ownerId === state.user.id);
    const member = mine.projects.filter((p) => p.ownerId !== state.user.id && p.myStatus === 'accepted');
    const requested = mine.projects.filter((p) => p.myStatus === 'requested');
    content.innerHTML = `<div class="page-head"><div><h1>My Teams</h1><p>Projects you lead or belong to, invitations you received and requests you sent.</p></div>
      <div class="actions"><button class="primary" type="button" data-act="new-project">${icon('plus')} Create project</button></div></div>
      <section class="section" style="margin-top:0"><div class="section-head"><h2>Invitations <span class="badge soft">${inv.invitations.length}</span></h2></div>
        ${inv.invitations.length ? `<div class="grid">${inv.invitations.map((i) => `<article class="card"><span class="pill tone-gold">Invitation</span><h3>${esc(i.title)}</h3>
          <div class="card-meta"><span>From ${esc(i.ownerName)} · ${esc(i.ownerDepartment)}</span>${i.projectRole ? `<span>Suggested role: ${esc(i.projectRole)}</span>` : ''}</div>
          ${i.message ? `<p class="card-text">“${esc(i.message)}”</p>` : `<p class="card-text clamp">${esc(i.description)}</p>`}
          <div class="card-actions"><button class="primary small" type="button" data-act="answer-invite" data-id="${esc(i.projectId)}" data-status="accepted">Accept</button><button class="ghost small" type="button" data-act="answer-invite" data-id="${esc(i.projectId)}" data-status="declined">Decline</button><button class="quiet small" type="button" data-act="open-project" data-id="${esc(i.projectId)}">Details</button></div></article>`).join('')}</div>`
          : '<p class="muted">No pending invitations.</p>'}</section>
      <section class="section"><div class="section-head"><h2>Projects I lead</h2></div>
        ${led.length ? `<div class="grid">${led.map((p) => projectCard(p) .replace('<div class="card-actions">', `<div class="card-actions">${p.pendingRequests ? `<span class="pill tone-red">${p.pendingRequests} join request(s)</span>` : ''}`)).join('')}</div>`
          : RB.empty('book', 'You do not lead any project yet', 'Create a project, then invite students from Partner Match.', '<button class="primary small" type="button" data-act="new-project">Create project</button>')}</section>
      <section class="section"><div class="section-head"><h2>Teams I belong to</h2></div>
        ${member.length ? `<div class="grid">${member.map((p) => projectCard(p)).join('')}</div>` : '<p class="muted">You have not joined another team yet. Browse <a href="#/projects">Research Projects</a>.</p>'}</section>
      ${requested.length ? `<section class="section"><div class="section-head"><h2>Requests I sent</h2></div><div class="grid">${requested.map((p) => projectCard(p)).join('')}</div></section>` : ''}`;
  };

  /* ======================= CAMPUS COMMUNITY ======================= */
  const COMMUNITY_FILTERS = [['all', 'All posts'], ['general', 'General Campus Community'], ['study-group', 'Study'], ['hackathon', 'Hackathon'], ['competition', 'Competition'], ['skills-services', 'Skill Swap'], ['teammates', 'Looking for Teammates'], ['research-project', 'Research & Study'], ['club', 'Student Clubs'], ['event', 'Events & Volunteers'], ['lost-found', 'Lost & Found'], ['announcement', 'Announcements']];

  /*
   * One feed screen used by Campus Community (all categories, with filter chips), each Collaboration
   * Tools category and Lost & Found (one fixed category). Pending students see it read-only.
   */
  async function renderFeed({ fixedType = null, heading, intro, iconName = 'megaphone' }) {
    const pending = isPending();
    const key = fixedType || 'community';
    state.feedFilters = state.feedFilters || {};
    const f = state.feedFilters[key] || { type: fixedType || 'all', q: '' };
    const data = await api(`/api/posts?type=${f.type}&q=${encodeURIComponent(f.q)}&page=1&limit=10`);
    state.feed = { ...f, key, page: 1, hasMore: data.hasMore };
    const countFor = (k) => Object.entries(data.counts)
      .filter(([t]) => k === 'all' || RB.typeInfo(t).label === RB.typeInfo(k).label)
      .reduce((sum, [, n]) => sum + n, 0);
    const newBtn = pending ? '' : `<button class="primary" type="button" data-act="new-post" ${fixedType ? `data-type="${fixedType}"` : ''}>${icon('plus')} New post</button>`;
    content.innerHTML = `${pending ? pendingBanner() : ''}<div class="page-head"><div><h1>${esc(heading)}</h1><p>${esc(intro)}</p></div>
      <div class="actions">${pending ? '' : `<a class="btn ghost" href="#/community/mine">${icon('file', 15)} My posts</a>`}${newBtn}</div></div>
      <form class="toolbar" id="feedSearch" role="search"><label class="sr-only" for="fq">Search posts</label><input class="search" id="fq" name="q" type="search" placeholder="Search published posts" value="${esc(f.q)}"><button class="ghost" type="submit">Search</button>${f.q ? '<button class="quiet" type="button" data-act="clear-feed-search">Clear</button>' : ''}</form>
      ${fixedType ? '' : `<div class="chips" role="group" aria-label="Filter by category" style="margin-bottom:16px">${COMMUNITY_FILTERS.map(([k, l]) => `<button class="chip" type="button" data-act="feed-filter" data-type="${k}" aria-pressed="${f.type === k}">${esc(l)} <span class="n">${countFor(k) || 0}</span></button>`).join('')}</div>`}
      <div class="list" id="feed">${data.posts.length ? data.posts.map(postCard).join('') : RB.empty(iconName, f.q ? 'Nothing matches your search' : 'No published posts here yet', pending ? 'Approved posts will appear here.' : 'Approved posts appear here. Be the first to share something.', pending ? '' : `<button class="primary small" type="button" data-act="new-post" ${fixedType ? `data-type="${fixedType}"` : ''}>Write a post</button>`)}</div>
      <div class="load-more">${data.hasMore ? '<button class="ghost" type="button" data-act="load-more">Load more</button>' : ''}</div>`;
    $('#feedSearch').addEventListener('submit', (e) => { e.preventDefault(); state.feedFilters[key] = { ...f, q: e.target.q.value.trim() }; rerender(); });
  }
  VIEWS.community = async (param) => {
    if (param === 'mine') { if (isPending()) { content.innerHTML = lockedPage(); return; } return myPosts(); }
    if (param) { await VIEWS.community(''); return openPost(param); }
    return renderFeed({ heading: 'Campus Community', intro: 'Posts from verified students, published after Admin review. Report anything that breaks the rules.' });
  };
  VIEWS.collab = async (param) => {
    const c = COLLAB[param] || COLLAB.study;
    if (!COLLAB[param]) { location.replace('#/collab/study'); return; }
    $('#topTitle').textContent = `Collaboration Tools · ${c.label}`;
    return renderFeed({ fixedType: c.type, heading: c.label, intro: `${c.intro} Every post is reviewed by an Admin before it appears.`, iconName: c.icon });
  };
  VIEWS['lost-found'] = async () => renderFeed({ fixedType: 'lost-found', heading: 'Lost & Found', intro: 'Report lost items or things you found on campus. Never post ID-card numbers or phone numbers here — use Messages instead.', iconName: 'tag' });

  function postCard(p) {
    const official = p.authorRole !== 'student';
    const info = RB.typeInfo(official ? 'announcement' : p.type);
    const own = p.authorId === state.user.id;
    const pending = isPending();
    const who = [p.authorDepartment, p.authorSession].filter(Boolean).map(esc).join(' · ');
    return `<article class="card post ${official ? 'official' : ''}">
      <div class="card-top"><span class="pill tone-${info.tone}">${icon(info.icon, 13)} ${esc(postTypeLabel(p))}</span><span class="hint grow">${esc(RB.when(p.publishedAt))}</span></div>
      <h3>${esc(p.title)}</h3>
      ${p.body && p.body !== p.title ? `<p class="card-text clamp">${esc(p.body)}</p>` : ''}
      <div class="card-foot">${official ? `<span class="role-badge">${icon('shield', 13)} RU Bridge Admin</span>` : own || pending ? `${avatar(p.authorName, 26, p.authorAvatarUrl)}<span><b>${esc(p.authorName)}</b>${who ? ` · ${who}` : ''}</span>` : `<a href="#/student/${esc(p.authorId)}" style="display:inline-flex;align-items:center;gap:8px;color:inherit;text-decoration:none" title="View ${esc(p.authorName)}'s profile">${avatar(p.authorName, 26, p.authorAvatarUrl)}<span><b>${esc(p.authorName)}</b>${who ? ` · ${who}` : ''}</span></a>`}
        <span class="post-actions"><button class="ghost small" type="button" data-act="open-post" data-id="${esc(p.id)}">${icon('chat', 14)} ${p.commentCount} · Read</button>
        ${own || pending || official ? '' : `<a class="btn ghost small" href="#/student/${esc(p.authorId)}">Profile</a><a class="btn primary small" href="#/messages/${esc(p.authorId)}">${icon('chat', 14)} Message</a>`}
        ${own || pending ? '' : `<button class="quiet small" type="button" data-act="report-post" data-id="${esc(p.id)}" aria-label="Report post">${icon('flag', 14)} Report</button>`}</span></div>
    </article>`;
  }
  async function loadMore(button) {
    const f = state.feed;
    RB.busy(button, true, 'Loading…');
    try {
      const data = await api(`/api/posts?type=${f.type}&q=${encodeURIComponent(f.q)}&page=${f.page + 1}&limit=10`);
      f.page += 1; f.hasMore = data.hasMore;
      $('#feed').insertAdjacentHTML('beforeend', data.posts.map(postCard).join(''));
      button.parentElement.innerHTML = data.hasMore ? '<button class="ghost" type="button" data-act="load-more">Load more</button>' : '<span class="hint">You have reached the end.</span>';
    } catch (e) { toast(e.message, 'error'); RB.busy(button, false); }
  }
  async function openPost(id) {
    const { post: p, comments } = await api(`/api/posts/${encodeURIComponent(id)}`);
    const official = p.authorRole !== 'student';
    const pending = isPending();
    const who = official ? 'RU Bridge Admin' : [p.authorName, p.authorDepartment, p.authorSession].filter(Boolean).map(esc).join(' · ');
    const dlg = RB.openModal(`${RB.modalHead(p.title, `${esc(postTypeLabel(p))} · ${who} · ${esc(RB.full(p.publishedAt))}`)}
      ${p.body && p.body !== p.title ? `<div class="quote">${esc(p.body)}</div>` : ''}
      <div><h3>Comments (${comments.length})</h3><div id="comments">${comments.length ? comments.map(commentRow(p.id)).join('') : '<p class="muted" id="noComments">No comments yet.</p>'}</div></div>
      ${pending ? RB.notice('Commenting and reporting open after an Admin verifies your account.', 'warn') : `<form class="stack" id="commentForm"><label class="field">Add a comment<textarea name="body" required maxlength="1000" rows="2" placeholder="Be helpful and respectful."></textarea><small>Comments appear immediately. Moderators remove comments that break the rules.</small></label>
        <div class="form-msg"></div><div class="dialog-actions">${p.authorId !== state.user.id && !official ? `<button class="ghost" type="button" data-act="goto-from-modal" data-href="#/student/${esc(p.authorId)}">View profile</button><button class="ghost" type="button" data-act="goto-from-modal" data-href="#/messages/${esc(p.authorId)}">${icon('chat', 14)} Message</button>` : ''}${p.authorId !== state.user.id ? `<button class="quiet" type="button" data-act="report-post" data-id="${esc(p.id)}">${icon('flag', 14)} Report post</button>` : ''}<button class="primary" type="submit">Comment</button></div></form>`}`, { wide: true });
    const form = $('#commentForm', dlg);
    if (form) RB.bindForm(form, async (f) => {
      const { comment } = await api(`/api/posts/${encodeURIComponent(p.id)}/comments`, { method: 'POST', body: { body: f.body.value } });
      const none = $('#noComments', dlg); if (none) none.remove();
      $('#comments', dlg).insertAdjacentHTML('beforeend', commentRow(p.id)({ ...comment, authorAvatarUrl: state.user.avatarUrl }));
      f.reset();
    });
  }
  const commentRow = (postId) => (c) => `<div class="comment" id="c-${esc(c.id)}">${avatar(c.authorName, 30, c.authorAvatarUrl)}<div class="body"><div class="meta"><b>${esc(c.official ? 'RU Bridge Admin' : c.authorName)}</b>${c.authorDepartment ? ` · ${esc(c.authorDepartment)}` : ''} · ${esc(RB.when(c.createdAt))}</div>${esc(c.body)}</div>
    ${isPending() ? '' : c.mine ? `<button class="quiet small" type="button" data-act="delete-comment" data-id="${esc(c.id)}" aria-label="Delete comment">${icon('trash', 14)}</button>` : `<button class="quiet small" type="button" data-act="report-comment" data-post="${esc(postId)}" data-id="${esc(c.id)}" aria-label="Report comment">${icon('flag', 14)}</button>`}</div>`;

  async function myPosts() {
    const { posts } = await api('/api/my/posts');
    $('#topTitle').textContent = 'My posts';
    content.innerHTML = `<div class="page-head"><div><h1>My posts</h1><p>Track posts waiting for review, published or needing changes. Edited posts are hidden until approved again.</p></div>
      <div class="actions"><a class="btn ghost" href="#/community">${icon('back', 15)} Campus Community</a><button class="primary" type="button" data-act="new-post">${icon('plus')} New post</button></div></div>
      ${posts.length ? `<div class="list">${posts.map((p) => `<article class="card"><div class="card-top"><span class="pill tone-${RB.typeInfo(p.type).tone}">${esc(RB.typeInfo(p.type).label)}</span>${pill(p.status)}<span class="hint grow">Updated ${esc(RB.when(p.updatedAt))}</span></div>
        <h3>${esc(p.title)}</h3>${p.body && p.body !== p.title ? `<p class="card-text clamp">${esc(p.body)}</p>` : ''}
        ${p.moderationNote && ['rejected', 'hidden'].includes(p.status) ? `<div class="note-box"><b>Admin note:</b> ${esc(p.moderationNote)}</div>` : ''}
        ${p.status === 'pending_review' ? '<p class="hint" style="margin-top:8px">Not public yet — an Admin will review it.</p>' : ''}
        <div class="card-actions"><button class="ghost small" type="button" data-act="edit-post" data-id="${esc(p.id)}">${icon('edit', 14)} Edit</button>
        ${p.status === 'approved' ? `<button class="quiet small" type="button" data-act="open-post" data-id="${esc(p.id)}">View & comments</button>` : ''}
        <button class="danger-ghost small" type="button" data-act="delete-post" data-id="${esc(p.id)}">${icon('trash', 14)} Delete</button></div></article>`).join('')}</div>`
        : RB.empty('file', 'You have not posted yet', 'Share an idea, ask for teammates or post a lost item. An Admin reviews each post first.', '<button class="primary small" type="button" data-act="new-post">Write a post</button>')}`;
    state.myPosts = posts;
  }
  /* Only a category and some text are required. The title is optional (the first words are used). */
  function postForm(p = {}, presetType = '') {
    const chosen = p.type || presetType || 'general';
    return `<form class="stack" id="postForm">
      <label class="field">Category<select name="type" required>${RB.STUDENT_TYPES.map((t) => `<option value="${t}" ${chosen === t ? 'selected' : ''}>${esc(RB.typeInfo(t).label)}</option>`).join('')}</select></label>
      <label class="field">What would you like to share?<textarea name="body" required maxlength="5000" rows="5" placeholder="A question, an idea, a request for teammates… even one line is fine.">${esc(p.body && p.body !== p.title ? p.body : p.body || '')}</textarea><small>Do not include ID numbers, phone numbers or photos of identity documents.</small></label>
      <label class="field"><span>Title <span class="hint">(optional)</span></span><input name="title" maxlength="160" value="${esc(p.id && p.body !== p.title ? p.title : '')}" placeholder="Leave empty to use your first words"></label>
      <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">${p.id ? 'Save and resubmit' : 'Submit for review'}</button></div></form>`;
  }
  function reportDialog(postId, commentId) {
    const dlg = RB.openModal(`${RB.modalHead(commentId ? 'Report comment' : 'Report post', 'Moderators review every report. Your name is not shown to the author.')}
      <form class="stack" id="reportForm"><label class="field">What is wrong?<select name="category"><option value="spam">Spam or advertising</option><option value="privacy">Shares private information</option><option value="conduct">Harassment or harmful behaviour</option><option value="other">Something else</option></select></label>
      <label class="field"><span>Details <span class="hint">(optional)</span></span><textarea name="reason" maxlength="1000" placeholder="Anything that helps the moderators"></textarea></label>
      <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="danger" type="submit">Send report</button></div></form>`);
    RB.bindForm($('#reportForm', dlg), async (f) => {
      const r = await api('/api/reports', { method: 'POST', body: { postId, commentId, category: f.category.value, reason: f.reason.value } });
      RB.closeModal(); toast(r.message);
    });
  }

  /* ======================= CLUBS ======================= */
  const CLUB_CATS = [['research', 'Research'], ['academic', 'Academic'], ['technology', 'Technology'], ['culture', 'Culture & arts'], ['sports', 'Sports'], ['volunteering', 'Volunteering'], ['other', 'Other']];
  VIEWS.clubs = async () => {
    const { clubs } = await api('/api/clubs');
    state.clubs = clubs;
    const managed = clubs.filter((c) => c.isOwner);
    const others = clubs.filter((c) => !c.isOwner);
    const clubCard = (c) => `<article class="card accent"><div class="card-top"><span class="pill tone-gold">${esc((CLUB_CATS.find(([k]) => k === c.category) || [, c.category])[1])}</span>${c.status !== 'approved' ? pill(c.status) : ''}${c.myMembershipStatus === 'active' && !c.isOwner ? pill('active', 'Member') : ''}${c.myMembershipStatus === 'pending' ? pill('pending', 'Request pending') : ''}</div>
      <h3>${esc(c.name)}</h3><div class="card-meta"><span>Managed by ${esc(c.ownerName)}</span><span>${c.memberCount} member${c.memberCount === 1 ? '' : 's'}</span></div>
      <p class="card-text clamp">${esc(c.description)}</p>${c.moderationNote && c.isOwner && c.status === 'rejected' ? `<div class="note-box"><b>Admin note:</b> ${esc(c.moderationNote)}</div>` : ''}
      <div class="card-actions">${c.isOwner ? `<button class="ghost small" type="button" data-act="club-members" data-id="${esc(c.id)}">Manage members${c.pendingCount ? ` <span class="badge">${c.pendingCount}</span>` : ''}</button>${c.status !== 'archived' ? `<button class="quiet small" type="button" data-act="edit-club" data-id="${esc(c.id)}">${icon('edit', 14)} Edit</button><button class="quiet small" type="button" data-act="archive-club" data-id="${esc(c.id)}">Archive</button>` : ''}`
        : c.myMembershipStatus === 'active' ? `<button class="ghost small" type="button" data-act="leave-club" data-id="${esc(c.id)}">Leave club</button>`
        : c.myMembershipStatus === 'pending' ? `<button class="ghost small" type="button" data-act="leave-club" data-id="${esc(c.id)}">Cancel request</button>`
        : `<button class="primary small" type="button" data-act="join-club" data-id="${esc(c.id)}">Request to join</button>`}</div></article>`;
    content.innerHTML = `<div class="page-head"><div><h1>Clubs</h1><p>Student clubs approved by RU Bridge Admins. Request membership; club managers approve members.</p></div>
      <div class="actions"><button class="primary" type="button" data-act="new-club">${icon('plus')} Propose a club</button></div></div>
      ${managed.length ? `<section class="section" style="margin-top:0"><div class="section-head"><h2>Clubs I manage</h2></div><div class="grid">${managed.map(clubCard).join('')}</div></section>` : ''}
      <section class="section" ${managed.length ? '' : 'style="margin-top:0"'}><div class="section-head"><h2>All clubs</h2></div>
        ${others.length ? `<div class="grid">${others.map(clubCard).join('')}</div>` : RB.empty('flag', 'No clubs listed yet', 'Clubs proposed by students appear here after Admin approval.', '<button class="primary small" type="button" data-act="new-club">Propose a club</button>')}</section>`;
  };
  function clubForm(c = {}) {
    return `<form class="stack" id="clubForm" novalidate><label class="field">Club name<input name="name" required minlength="2" maxlength="100" value="${esc(c.name || '')}"></label>
      <label class="field">Category<select name="category">${CLUB_CATS.map(([v, l]) => `<option value="${v}" ${c.category === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field"><span>What does the club do? <span class="hint">(optional)</span></span><textarea name="description" maxlength="1500" rows="4">${esc(c.description || '')}</textarea></label>
      <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">${c.id ? 'Submit changes' : 'Submit for review'}</button></div></form>`;
  }
  async function clubMembers(id) {
    const { club, members } = await api(`/api/clubs/${encodeURIComponent(id)}/members`);
    RB.openModal(`${RB.modalHead(`Members of ${club.name}`, 'Approve or decline requests, or end a membership.')}
      <div>${members.map((m) => `<div class="member-row">${avatar(m.fullName, 34)}<div class="grow"><b>${esc(m.fullName)}</b><div class="hint">${[m.department, m.session].filter(Boolean).map(esc).join(' · ')} · ${m.role === 'founder' ? 'Manager' : esc(RB.STATUS[m.status === 'active' ? 'active' : 'pending'].label)}</div></div>
        <div class="acts">${m.role === 'founder' ? '' : m.status === 'pending' ? `<button class="primary small" type="button" data-act="club-decide" data-club="${esc(club.id)}" data-user="${esc(m.id)}" data-status="active">Approve</button><button class="ghost small" type="button" data-act="club-decide" data-club="${esc(club.id)}" data-user="${esc(m.id)}" data-status="declined">Decline</button>` : `<button class="danger-ghost small" type="button" data-act="club-decide" data-club="${esc(club.id)}" data-user="${esc(m.id)}" data-status="removed">Remove</button>`}</div></div>`).join('') || '<p class="muted">No members yet.</p>'}</div>`, { wide: true });
  }

  /* ======================= EVENTS & VOLUNTEERING ======================= */
  VIEWS.events = async () => {
    const f = state.eventFilters || { scope: 'upcoming', kind: '' };
    const { events } = await api(`/api/events?scope=${f.scope}&kind=${f.kind}`);
    const eventCard = (e) => {
      const d = RB.dateParts(e.startsAt);
      const started = new Date(e.startsAt).getTime() <= Date.now();
      const full = e.capacity != null && e.registrationCount >= e.capacity;
      let action = '';
      if (e.isOrganizer) action = `<button class="ghost small" type="button" data-act="event-registrations" data-id="${esc(e.id)}">Registrations (${e.registrationCount})</button>${['approved', 'pending_review'].includes(e.status) && !started ? `<button class="danger-ghost small" type="button" data-act="cancel-event" data-id="${esc(e.id)}">Cancel event</button>` : ''}`;
      else if (e.status === 'approved' && !started) {
        if (e.myRegistrationStatus === 'registered') action = `${pill('registered')}<button class="ghost small" type="button" data-act="event-unregister" data-id="${esc(e.id)}">Cancel registration</button>`;
        else action = full ? '<span class="pill tone-slate">Full</span>' : `<button class="primary small" type="button" data-act="event-register" data-id="${esc(e.id)}">${e.kind === 'volunteer' ? 'Volunteer' : 'Register'}</button>`;
      } else if (e.myRegistrationStatus) action = pill(e.myRegistrationStatus);
      return `<article class="card event-card ${e.kind}"><div class="event-date" aria-hidden="true"><span>${esc(d.month)}</span><b>${esc(d.day)}</b><span>${esc(d.weekday)}</span></div>
        <div><div class="card-top"><span class="pill ${e.kind === 'volunteer' ? 'tone-gold' : 'tone-blue'}">${e.kind === 'volunteer' ? 'Volunteer opportunity' : 'Campus event'}</span>${e.status !== 'approved' ? pill(e.status) : ''}${e.creatorRole !== 'student' ? `<span class="role-badge">${icon('shield', 12)} Official</span>` : ''}${started && e.status === 'approved' ? '<span class="pill tone-slate">Ended / started</span>' : ''}</div>
        <h3>${esc(e.title)}</h3><div class="card-meta"><span>${icon('clock', 13)} ${esc(RB.full(e.startsAt))}</span><span>${esc(e.venue)}</span><span>${e.registrationCount}${e.capacity ? `/${e.capacity}` : ''} registered</span>${e.clubName ? `<span>${esc(e.clubName)}</span>` : ''}</div>
        <p class="card-text clamp">${esc(e.description)}</p>${e.moderationNote && e.isOrganizer && e.status !== 'approved' ? `<div class="note-box">${esc(e.moderationNote)}</div>` : ''}
        <div class="card-actions">${action}</div></div></article>`;
    };
    content.innerHTML = `<div class="page-head"><div><h1>Events & Volunteering</h1><p>Approved campus events and volunteer opportunities. Register, cancel, or host your own (reviewed by an Admin first).</p></div>
      <div class="actions"><button class="primary" type="button" data-act="new-event">${icon('plus')} Host an event</button></div></div>
      <div class="toolbar"><div class="tabs" role="group" aria-label="Which events">${[['upcoming', 'Upcoming'], ['mine', 'My events'], ['past', 'Past']].map(([k, l]) => `<button type="button" data-act="event-scope" data-scope="${k}" aria-pressed="${f.scope === k}">${l}</button>`).join('')}</div>
        <div class="tabs" role="group" aria-label="Type">${[['', 'All'], ['event', 'Events'], ['volunteer', 'Volunteering']].map(([k, l]) => `<button type="button" data-act="event-kind" data-kind="${k}" aria-pressed="${f.kind === k}">${l}</button>`).join('')}</div></div>
      ${events.length ? `<div class="grid-2">${events.map(eventCard).join('')}</div>` : RB.empty('calendar', f.scope === 'mine' ? 'No events yet' : f.scope === 'past' ? 'No past events' : 'No upcoming events', f.scope === 'mine' ? 'Events you register for or host appear here.' : 'Approved events will appear here.', '<button class="primary small" type="button" data-act="new-event">Host an event</button>')}`;
  };
  async function eventForm() {
    if (!state.clubs) { try { state.clubs = (await api('/api/clubs')).clubs; } catch (_) { state.clubs = []; } }
    const myClubs = state.clubs.filter((c) => c.isOwner && c.status === 'approved');
    const dlg = RB.openModal(`${RB.modalHead('Host an event', 'An Admin reviews it before students can register.')}
      <form class="stack" id="eventForm" novalidate><label class="field">Title<input name="title" required maxlength="120"></label>
      <div class="form-grid"><label class="field">Type<select name="kind"><option value="event">Campus event</option><option value="volunteer">Volunteer opportunity</option></select></label>
        <label class="field">Date & time<input name="startsAt" type="datetime-local" required></label></div>
      <div class="form-grid"><label class="field">Venue<input name="venue" required maxlength="150" placeholder="Building, room or online"></label>
        <label class="field">Capacity (optional)<input name="capacity" type="number" min="2" max="5000" placeholder="No limit"></label></div>
      <label class="field"><span>Description <span class="hint">(optional)</span></span><textarea name="description" maxlength="2000" rows="3"></textarea></label>
      ${myClubs.length ? `<label class="field">Hosted by club (optional)<select name="clubId"><option value="">Independent</option>${myClubs.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>` : ''}
      <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Submit for review</button></div></form>`);
    RB.bindForm($('#eventForm', dlg), async (f) => {
      const startsAt = new Date(f.startsAt.value);
      const r = await api('/api/events', { method: 'POST', body: { title: f.title.value, kind: f.kind.value, startsAt: startsAt.toISOString(), venue: f.venue.value, capacity: f.capacity.value, description: f.description.value, clubId: f.clubId ? f.clubId.value : '' } });
      RB.closeModal(); toast(r.message); state.eventFilters = { scope: 'mine', kind: '' }; rerender();
    });
  }
  async function eventRegistrations(id) {
    const { event, registrations } = await api(`/api/events/${encodeURIComponent(id)}/registrations`);
    const started = new Date(event.startsAt).getTime() <= Date.now();
    RB.openModal(`${RB.modalHead(`Registrations — ${event.title}`, `${registrations.length} student(s). ${started ? 'Mark who attended.' : 'Attendance can be recorded once the event starts.'}`)}
      <div>${registrations.map((r) => `<div class="member-row">${avatar(r.fullName, 32)}<div class="grow"><b>${esc(r.fullName)}</b><div class="hint">${[r.department, r.session].filter(Boolean).map(esc).join(' · ')}</div></div><div class="acts">${pill(r.status)}${started ? `<button class="ghost small" type="button" data-act="mark-attendance" data-event="${esc(id)}" data-user="${esc(r.userId)}" data-status="${r.status === 'attended' ? 'registered' : 'attended'}">${r.status === 'attended' ? 'Undo' : 'Mark attended'}</button>` : ''}</div></div>`).join('') || '<p class="muted">No registrations yet.</p>'}</div>`, { wide: true });
  }

  /* ======================= MESSAGES ======================= */
  let chatTimer = null;
  VIEWS.messages = async (withId) => {
    clearInterval(chatTimer);
    const [conv, reqs] = await Promise.all([api('/api/conversations'), api('/api/collaboration-requests')]);
    const requestsHtml = reqs.incoming.length || reqs.outgoing.length ? `<section class="section" style="margin-top:0;margin-bottom:18px"><div class="section-head"><h2>Collaboration requests</h2></div><div class="grid-2">
      ${reqs.incoming.map((r) => `<div class="card request-card">${avatar(r.otherName, 40)}<div class="grow"><b>${esc(r.otherName)}</b> <span class="hint">${esc(r.otherDepartment)} · ${esc(RB.when(r.createdAt))}</span>${r.message ? `<p class="card-text">“${esc(r.message)}”</p>` : ''}
        <div class="card-actions"><button class="primary small" type="button" data-act="answer-collab" data-id="${esc(r.id)}" data-status="accepted">Accept</button><button class="ghost small" type="button" data-act="answer-collab" data-id="${esc(r.id)}" data-status="declined">Decline</button><button class="quiet small" type="button" data-act="open-student" data-id="${esc(r.otherId)}">Profile</button></div></div></div>`).join('')}
      ${reqs.outgoing.map((r) => `<div class="card request-card">${avatar(r.otherName, 40)}<div class="grow"><b>${esc(r.otherName)}</b> <span class="pill tone-gold">Waiting for reply</span>${r.message ? `<p class="card-text">“${esc(r.message)}”</p>` : ''}
        <div class="card-actions"><button class="quiet small" type="button" data-act="answer-collab" data-id="${esc(r.id)}" data-status="cancelled">Cancel collaboration request</button></div></div></div>`).join('')}
      </div></section>` : '';
    const list = conv.conversations;
    content.innerHTML = `<div class="page-head"><div><h1>Messages</h1><p>Message students who accepted your collaboration request, share a team with you, or wrote a post you replied to.</p></div><div class="actions"><a class="btn ghost" href="#/match">${icon('compass', 15)} Find partners</a></div></div>
      ${requestsHtml}
      ${list.length || withId ? `<div class="chat ${withId ? 'thread-open' : ''}" id="chat"><div class="chat-list" role="list">${list.map((c) => `<a class="btn chat-item" role="listitem" href="#/messages/${esc(c.userId)}" ${c.userId === withId ? 'aria-current="true"' : ''}>${avatar(c.fullName, 36, c.avatarUrl)}<span class="txt"><b>${esc(c.fullName)}</b><small>${c.lastMessage ? `${c.lastMessage.mine ? 'You: ' : ''}${esc(c.lastMessage.body)}` : esc(c.department)}</small></span>${c.unread ? `<span class="badge">${c.unread}</span>` : ''}</a>`).join('')}</div>
        <div class="chat-thread" id="thread">${withId ? RB.skeleton(2) : `<div class="empty" style="margin:auto;border:0">${icon('chat', 30)}<b>Select a conversation</b></div>`}</div></div>`
        : RB.empty('chat', 'No conversations yet', 'Send a collaboration request from Partner Match. Once accepted, you can message each other. Team members can also message each other.', '<a class="btn primary" href="#/match">Find research partners</a>')}`;
    if (withId) await openThread(withId);
  };
  async function openThread(userId) {
    const thread = $('#thread');
    const load = async () => {
      const data = await api(`/api/messages/${encodeURIComponent(userId)}`);
      const box = $('#msgs');
      const html = data.messages.map((m) => `<div class="bubble ${m.mine ? 'mine' : ''}">${esc(m.body)}<time datetime="${esc(m.createdAt)}">${esc(RB.when(m.createdAt))}</time></div>`).join('') || '<p class="muted" style="margin:auto">Say hello and share what you want to work on.</p>';
      if (box) { const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40; box.innerHTML = html; if (atBottom) box.scrollTop = box.scrollHeight; }
      return data;
    };
    try {
      const data = await api(`/api/messages/${encodeURIComponent(userId)}`);
      thread.innerHTML = `<div class="chat-head"><a class="btn quiet small back" href="#/messages">${icon('back', 15)}</a>${avatar(data.with.fullName, 34, data.with.avatarUrl)}<div class="person"><div><b>${esc(data.with.fullName)}</b><span>${esc(data.with.department)}</span></div></div>
        <button class="quiet small" style="margin-left:auto" type="button" data-act="open-student" data-id="${esc(userId)}">Profile</button></div>
        <div class="chat-msgs" id="msgs" aria-live="polite"></div>
        <form class="chat-form" id="msgForm"><label class="sr-only" for="msgBody">Message</label><textarea id="msgBody" name="body" required maxlength="2000" placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"></textarea><button class="primary" type="submit" aria-label="Send">${icon('send', 16)}</button></form>`;
      await load();
      $('#msgs').scrollTop = $('#msgs').scrollHeight;
      const form = $('#msgForm');
      form.body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = form.body.value.trim();
        if (!body) return;
        form.body.disabled = true;
        try { await api(`/api/messages/${encodeURIComponent(userId)}`, { method: 'POST', body: { body } }); form.body.value = ''; await load(); $('#msgs').scrollTop = $('#msgs').scrollHeight; } catch (err) { toast(err.message, 'error'); } finally { form.body.disabled = false; form.body.focus(); }
      });
      chatTimer = setInterval(() => { if (state.route === 'messages' && !document.hidden) load().catch(() => clearInterval(chatTimer)); else clearInterval(chatTimer); }, 10000);
      refreshSummary();
    } catch (error) {
      thread.innerHTML = `<div style="padding:20px">${RB.notice(error.message, 'error')}</div>`;
    }
  }

  /* ======================= NOTIFICATIONS ======================= */
  const NOTIF_ICON = (type) => (type.includes('message') ? 'chat' : type.includes('project') ? 'book' : type.includes('club') ? 'flag' : type.includes('event') ? 'calendar' : type.includes('collab') ? 'hand' : type.includes('post') || type.includes('comment') || type.includes('moderation') ? 'megaphone' : 'bell');
  VIEWS.notifications = async () => {
    const { notifications, hasMore } = await api('/api/notifications?limit=50');
    content.innerHTML = `<div class="page-head"><div><h1>Notifications</h1><p>Updates about your posts, projects, clubs, events and messages.</p></div>
      <div class="actions">${notifications.some((n) => !n.read) ? '<button class="ghost" type="button" data-act="read-all">Mark all as read</button>' : ''}</div></div>
      ${notifications.length ? `<div class="card" style="padding:0">${notifications.map((n) => `<a class="notif ${n.read ? '' : 'unread'}" href="${esc(n.link && n.link.startsWith('#/') ? n.link : '#/notifications')}" data-notif="${esc(n.id)}">
        <span class="ic-wrap">${icon(NOTIF_ICON(n.type), 17)}</span><span><b>${esc(n.title)}</b>${n.body ? `<p>${esc(n.body)}</p>` : ''}<time datetime="${esc(n.createdAt)}">${esc(RB.when(n.createdAt))}</time></span></a>`).join('')}</div>${hasMore ? '<p class="hint" style="margin-top:10px">Showing the latest 50 notifications.</p>' : ''}`
        : RB.empty('bell', 'No notifications yet', 'You will be notified when someone responds to your posts, projects or requests.')}`;
  };

  /* ======================= PROFILE & SETTINGS ======================= */
  VIEWS.profile = async () => {
    const { profile: p } = await api('/api/profile');
    state.profile = p;
    const u = state.user;
    const pending = isPending();
    const lockedField = (label, value) => `<div class="locked-field"><small>${icon('lock', 12)} ${esc(label)}</small><span>${esc(value || '—')}</span></div>`;
    const sw = (name, checked, title, help) => `<div class="toggle-row"><span>${esc(title)}<small>${esc(help)}</small></span><label class="switch"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} aria-label="${esc(title)}"><span></span></label></div>`;
    const statusPill = pending ? `<span class="pill tone-gold">${icon('clock', 12)} Awaiting verification</span>` : `<span class="pill tone-green">${icon('shield', 12)} Verified student</span>`;
    content.innerHTML = `${pending ? pendingBanner() : ''}<div class="page-head"><div class="person">${avatar(u.fullName, 60, u.avatarUrl)}<div><h1>${esc(u.fullName)}</h1><span>${esc(u.department)} · Session ${esc(u.session)} · ${statusPill}</span></div></div>
      <div class="actions">${pending ? '' : `<button class="ghost" type="button" data-act="open-student" data-id="${esc(u.id)}">${icon('eye', 15)} See my public profile</button>`}</div></div>
      <div class="grid-2" style="align-items:start">
      <div class="stack">
        <section class="card stack" aria-labelledby="picHead"><h2 id="picHead">Profile picture</h2>
          <div class="avatar-edit">${avatar(u.fullName, 84, u.avatarUrl)}<div class="stack" style="gap:8px;align-items:flex-start">
            ${pending ? '<p class="hint">You can add a picture after verification.</p>' : `<label class="btn ghost small" for="avatarInput" style="cursor:pointer">${icon('camera', 15)} ${u.avatarUrl ? 'Change picture' : 'Upload picture'}</label>
            <input id="avatarInput" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only">
            ${u.avatarUrl ? '<button class="quiet small" type="button" data-act="remove-avatar">Remove picture</button>' : ''}
            <span class="hint">JPG, PNG or WebP, up to 2 MB. Shown only to signed-in RU Bridge users.</span>`}</div></div>
          <div class="form-msg" id="avatarMsg"></div></section>
        <form class="card stack" id="profileForm" novalidate><div><h2>Edit profile</h2><p class="hint">Your research profile is used for Partner Match and project suggestions.</p></div>
          <div class="locked-grid">${lockedField('Full name', u.fullName)}${lockedField('Department', u.department)}${lockedField('Session', u.session)}${lockedField('Roll number (private)', u.rollNumber)}</div>
          <p class="hint" style="margin-top:-4px">${icon('lock', 12)} These details were checked against your ID card${pending ? '' : ' and are locked'}. If something is wrong, ask an RU Bridge Admin to correct it.</p>
          <fieldset ${pending ? 'disabled' : ''} style="border:0;padding:0;margin:0" class="stack">
          <label class="field">Short bio<textarea name="bio" maxlength="800" rows="4" placeholder="What do you study and what would you like to work on?">${esc(p.bio)}</textarea></label>
          <label class="field">Research interests<input name="interests" maxlength="800" value="${esc(p.interests.join(', '))}" placeholder="renewable energy, machine learning, public health"><small>Separate with commas (up to 12). These carry the most weight in matching.</small></label>
          <label class="field">Skills <input name="skills" maxlength="700" value="${esc(p.skills.join(', '))}" placeholder="Python, survey design, MATLAB"><small>Add new skills any time (up to 12).</small></label>
          <label class="field">Preferred collaboration roles<input name="preferredRoles" maxlength="300" value="${esc(p.preferredRoles.join(', '))}" placeholder="Data analysis, writing, fieldwork"></label>
          <div class="form-grid"><label class="field"><span>Availability <span class="hint">(optional)</span></span><input name="availability" maxlength="120" value="${esc(p.availability)}" placeholder="e.g. weekends"></label>
            <label class="field"><span>Phone <span class="hint">(optional, private)</span></span><input name="phone" type="tel" maxlength="20" value="${esc(p.phone)}" placeholder="+8801…"></label></div>
          <div><h3 style="margin-bottom:4px">Who can see what</h3><p class="hint">Other verified students always see your name and department. You choose the rest. Your email and roll number are never shown to students.</p>
            ${sw('showSession', p.visibility.session, 'Show my academic session', 'On posts and your profile card')}
            ${sw('showAvailability', p.visibility.availability, 'Show my availability', 'On your profile and in Partner Match')}
            ${sw('showPhone', p.visibility.phone, 'Show my phone number', 'Only on your profile page, to verified students (off by default)')}</div>
          <div class="card-actions" style="margin-top:0"><button class="quiet small" type="button" data-act="bio-draft">${icon('spark', 14)} Draft a bio from my profile</button><span class="hint">Local template — nothing is sent to an AI service.</span></div>
          <div class="form-msg"></div><button class="primary" type="submit">Save profile</button></fieldset></form>
      </div>
      <div class="stack">
        <div class="card"><h2>Account</h2><dl class="kv" style="margin-top:12px"><dt>Email (private)</dt><dd>${esc(u.email)}</dd><dt>Status</dt><dd>${pending ? 'Awaiting Admin verification' : 'Verified'}</dd><dt>Member since</dt><dd>${esc(RB.full(u.createdAt))}</dd></dl></div>
        <form class="card stack" id="passwordForm" novalidate><h2>Change password</h2>
          <label class="field">Current password<input type="password" name="currentPassword" autocomplete="current-password" required></label>
          <label class="field">New password<input type="password" name="newPassword" minlength="12" maxlength="128" autocomplete="new-password" required><small>12–128 characters with letters and numbers. Other devices will be signed out.</small></label>
          <div class="form-msg"></div><button class="ghost" type="submit">Change password</button></form>
        <div class="card"><h2>Sign out or delete account</h2><p class="hint" style="margin:6px 0 12px">Deleting removes your name, email, roll number, ID-card image, picture, profile and messages. Moderation records are kept without personal details.</p>
          <div class="card-actions" style="margin-top:0"><button class="ghost" type="button" data-act="sign-out">${icon('logout', 15)} Sign out</button>${pending ? '' : `<button class="danger-ghost" type="button" data-act="delete-account">${icon('trash', 15)} Delete my account</button>`}</div></div>
      </div></div>`;
    if (!pending) {
      RB.bindForm($('#profileForm'), async (f) => {
        const r = await api('/api/profile', { method: 'PUT', body: {
          bio: f.bio.value, interests: csv(f.interests.value), skills: csv(f.skills.value), preferredRoles: csv(f.preferredRoles.value),
          availability: f.availability.value, phone: f.phone.value,
          visibility: { session: f.showSession.checked, availability: f.showAvailability.checked, phone: f.showPhone.checked }
        } });
        state.profile = r.profile; $('.form-msg', f).innerHTML = RB.notice('Profile saved. Changes are visible right away.', 'good');
      });
      const input = $('#avatarInput');
      if (input) input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;
        const msg = $('#avatarMsg');
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { msg.innerHTML = RB.notice('Choose a JPG, PNG or WebP image.', 'error'); return; }
        if (file.size > 2 * 1024 * 1024) { msg.innerHTML = RB.notice('The picture must be 2 MB or smaller.', 'error'); return; }
        const fd = new FormData(); fd.append('avatar', file);
        msg.innerHTML = RB.notice('Uploading…', 'info');
        try { const r = await api('/api/profile/avatar', { method: 'POST', body: fd }); state.user.avatarUrl = r.avatarUrl; toast(r.message); renderFoot(); rerender(); } catch (e) { msg.innerHTML = RB.notice(e.message, 'error'); }
      });
    }
    RB.bindForm($('#passwordForm'), async (f) => {
      const r = await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value } });
      f.reset(); $('.form-msg', f).innerHTML = RB.notice(r.message, 'good');
    });
  };

  /* ======================= actions ======================= */
  const refreshAfter = async (promise, message) => { const r = await promise; toast(message || r.message); RB.closeModal(); await refreshSummary(); rerender(); return r; };
  const safe = (fn) => async (el) => { try { await fn(el); } catch (e) { if (e.status !== 401) toast(e.message, 'error'); } };

  const ACTIONS = {
    'sign-out': () => RB.signOut(),
    'open-student': (el) => go(`#/student/${el.dataset.id}`),
    'goto-from-modal': (el) => { RB.closeModal(); go(el.dataset.href); },
    'open-project': (el) => openProject(el.dataset.id),
    'area-search': (el) => { state.projectFilters = { q: el.dataset.q, sort: 'relevant' }; go('#/projects'); },
    'open-post': (el) => openPost(el.dataset.id),
    'new-project': () => {
      const dlg = RB.openModal(`${RB.modalHead('Create a research project', 'An Admin reviews new projects before other students can discover them. You can invite collaborators right away.')}${projectForm()}`, { wide: true });
      RB.bindForm($('#projectForm', dlg), async (f) => { const r = await api('/api/projects', { method: 'POST', body: projectBody(f) }); RB.closeModal(); toast(r.message); go('#/teams'); });
    },
    'edit-project': async (el) => {
      const { project } = await api(`/api/projects/${encodeURIComponent(el.dataset.id)}`);
      const dlg = RB.openModal(`${RB.modalHead('Edit project', 'Saving sends the project back to Admin review; it is hidden from discovery until approved.')}${projectForm(project)}`, { wide: true });
      RB.bindForm($('#projectForm', dlg), async (f) => refreshAfter(api(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'PUT', body: projectBody(f) })));
    },
    'toggle-recruiting': (el) => refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.id)}/status`, { method: 'PATCH', body: { status: el.dataset.status } })),
    'request-join': (el) => {
      const dlg = RB.openModal(`${RB.modalHead('Ask to join this project', 'The project lead will see your message and research profile.')}
        <form class="stack" id="joinForm"><label class="field"><span>Message to the project lead <span class="hint">(optional)</span></span><textarea name="message" maxlength="600" placeholder="Your relevant skills, time you can give, and why this interests you."></textarea></label>
        <label class="field">Role you would like (optional)<input name="projectRole" maxlength="60" placeholder="e.g. Data analysis"></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Send request</button></div></form>`);
      RB.bindForm($('#joinForm', dlg), (f) => refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.id)}/join-requests`, { method: 'POST', body: { message: f.message.value, projectRole: f.projectRole.value } })));
    },
    'withdraw-request': (el) => refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.id)}/join-requests`, { method: 'DELETE' })),
    'decide-request': (el) => refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.project)}/requests/${encodeURIComponent(el.dataset.user)}`, { method: 'PATCH', body: { decision: el.dataset.decision } })),
    'answer-invite': (el) => refreshAfter(api(`/api/project-invitations/${encodeURIComponent(el.dataset.id)}`, { method: 'PATCH', body: { status: el.dataset.status } })),
    'remove-member': async (el) => { if (await RB.confirm('Remove from team?', 'This removes the member or cancels the invitation.', { confirmLabel: 'Remove', danger: true })) await refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.project)}/members/${encodeURIComponent(el.dataset.user)}`, { method: 'DELETE' })); },
    'leave-project': async (el) => { if (await RB.confirm('Leave this team?', 'You can ask to join again later.', { confirmLabel: 'Leave team', danger: true })) await refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.id)}/leave`, { method: 'DELETE' })); },
    'set-role': (el) => {
      const dlg = RB.openModal(`${RB.modalHead('Set project role')}<form class="stack" id="roleForm"><label class="field">Role<input name="projectRole" maxlength="60" value="${esc(el.dataset.role || '')}" placeholder="e.g. Literature review"></label><div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Save</button></div></form>`);
      RB.bindForm($('#roleForm', dlg), (f) => refreshAfter(api(`/api/projects/${encodeURIComponent(el.dataset.project)}/members/${encodeURIComponent(el.dataset.user)}`, { method: 'PATCH', body: { projectRole: f.projectRole.value } })));
    },
    'invite-to-project': async (el) => {
      const { projects } = await api('/api/projects?scope=mine');
      const open = projects.filter((p) => p.ownerId === state.user.id && p.status === 'open');
      if (!open.length) { toast('Create a project first, then invite collaborators.', 'error'); return ACTIONS['new-project'](); }
      const dlg = RB.openModal(`${RB.modalHead(`Invite ${el.dataset.name}`, 'They will get a notification and can accept or decline.')}
        <form class="stack" id="inviteForm"><label class="field">Project<select name="projectId">${open.map((p) => `<option value="${esc(p.id)}">${esc(p.title)} (${p.memberCount}/${p.capacity})</option>`).join('')}</select></label>
        <label class="field">Suggested role (optional)<input name="projectRole" maxlength="60"></label><label class="field">Message (optional)<textarea name="message" maxlength="600" rows="3"></textarea></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Send invitation</button></div></form>`);
      RB.bindForm($('#inviteForm', dlg), async (f) => { const r = await api(`/api/projects/${encodeURIComponent(f.projectId.value)}/invitations`, { method: 'POST', body: { targetUserId: el.dataset.id, projectRole: f.projectRole.value, message: f.message.value } }); RB.closeModal(); toast(r.message); });
    },
    connect: (el) => {
      const dlg = RB.openModal(`${RB.modalHead(`Collaborate with ${el.dataset.name}`, 'Introduce yourself. If they accept, you can message each other.')}
        <form class="stack" id="connectForm"><label class="field"><span>Introduction <span class="hint">(optional)</span></span><textarea name="message" maxlength="600" placeholder="Who you are, what you want to work on together, and why."></textarea></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="primary" type="submit">Send request</button></div></form>`);
      RB.bindForm($('#connectForm', dlg), (f) => refreshAfter(api('/api/collaboration-requests', { method: 'POST', body: { recipientId: el.dataset.id, message: f.message.value } })));
    },
    'answer-collab': (el) => refreshAfter(api(`/api/collaboration-requests/${encodeURIComponent(el.dataset.id)}`, { method: 'PATCH', body: { status: el.dataset.status } })),
    'new-post': (el) => {
      const dlg = RB.openModal(`${RB.modalHead('New post', 'Every post is reviewed by an Admin before it becomes visible.')}${postForm({}, el && el.dataset.type)}`, { wide: true });
      RB.bindForm($('#postForm', dlg), async (f) => { const r = await api('/api/posts', { method: 'POST', body: { type: f.type.value, title: f.title.value, body: f.body.value } }); RB.closeModal(); toast(r.message); go('#/community/mine'); });
    },
    'edit-post': (el) => {
      const p = (state.myPosts || []).find((x) => x.id === el.dataset.id); if (!p) return;
      const dlg = RB.openModal(`${RB.modalHead('Edit post', p.status === 'approved' ? 'This post is public. After saving it is hidden until an Admin approves the new version.' : 'After saving, the post goes back to the review queue.')}${postForm(p)}`, { wide: true });
      RB.bindForm($('#postForm', dlg), (f) => refreshAfter(api(`/api/posts/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { type: f.type.value, title: f.title.value, body: f.body.value } })));
    },
    'delete-post': async (el) => { if (await RB.confirm('Delete this post?', 'It will be removed from Campus Community. This cannot be undone.', { confirmLabel: 'Delete', danger: true })) await refreshAfter(api(`/api/posts/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' })); },
    'report-post': (el) => reportDialog(el.dataset.id, null),
    'report-comment': (el) => reportDialog(el.dataset.post, el.dataset.id),
    'delete-comment': async (el) => { await api(`/api/comments/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' }); const row = document.getElementById(`c-${el.dataset.id}`); if (row) row.remove(); toast('Comment deleted.'); },
    'feed-filter': (el) => { state.feedFilters.community = { ...(state.feedFilters.community || { q: '' }), type: el.dataset.type }; rerender(); },
    'clear-feed-search': () => { const k = state.feed.key; state.feedFilters[k] = { ...(state.feedFilters[k] || {}), q: '' }; rerender(); },
    'load-more': (el) => loadMore(el),
    'new-club': () => { const dlg = RB.openModal(`${RB.modalHead('Propose a club', 'Clubs become visible after Admin approval. You will manage memberships.')}${clubForm()}`); RB.bindForm($('#clubForm', dlg), (f) => refreshAfter(api('/api/clubs', { method: 'POST', body: { name: f.name.value, category: f.category.value, description: f.description.value } }))); },
    'edit-club': (el) => { const c = state.clubs.find((x) => x.id === el.dataset.id); const dlg = RB.openModal(`${RB.modalHead('Edit club', 'Changes go back to Admin review.')}${clubForm(c)}`); RB.bindForm($('#clubForm', dlg), (f) => refreshAfter(api(`/api/clubs/${encodeURIComponent(c.id)}`, { method: 'PUT', body: { name: f.name.value, category: f.category.value, description: f.description.value } }))); },
    'archive-club': async (el) => { if (await RB.confirm('Archive this club?', 'It will no longer be listed. Members keep their history.', { confirmLabel: 'Archive', danger: true })) await refreshAfter(api(`/api/clubs/${encodeURIComponent(el.dataset.id)}/archive`, { method: 'POST' })); },
    'join-club': (el) => refreshAfter(api(`/api/clubs/${encodeURIComponent(el.dataset.id)}/join`, { method: 'POST' })),
    'leave-club': async (el) => { if (await RB.confirm('Leave this club?', 'You can request to join again later.', { confirmLabel: 'Leave' })) await refreshAfter(api(`/api/clubs/${encodeURIComponent(el.dataset.id)}/membership`, { method: 'DELETE' })); },
    'club-members': (el) => clubMembers(el.dataset.id),
    'club-decide': async (el) => { const r = await api(`/api/clubs/${encodeURIComponent(el.dataset.club)}/members/${encodeURIComponent(el.dataset.user)}`, { method: 'PATCH', body: { status: el.dataset.status } }); toast(r.message); await refreshSummary(); clubMembers(el.dataset.club); },
    'new-event': () => eventForm(),
    'event-scope': (el) => { state.eventFilters = { ...(state.eventFilters || { kind: '' }), scope: el.dataset.scope }; rerender(); },
    'event-kind': (el) => { state.eventFilters = { ...(state.eventFilters || { scope: 'upcoming' }), kind: el.dataset.kind }; rerender(); },
    'event-register': (el) => refreshAfter(api(`/api/events/${encodeURIComponent(el.dataset.id)}/register`, { method: 'POST' })),
    'event-unregister': async (el) => { if (await RB.confirm('Cancel registration?', 'Your place will be released for someone else.', { confirmLabel: 'Cancel registration' })) await refreshAfter(api(`/api/events/${encodeURIComponent(el.dataset.id)}/register`, { method: 'DELETE' })); },
    'event-registrations': (el) => eventRegistrations(el.dataset.id),
    'mark-attendance': async (el) => { await api(`/api/events/${encodeURIComponent(el.dataset.event)}/registrations/${encodeURIComponent(el.dataset.user)}`, { method: 'PATCH', body: { status: el.dataset.status } }); eventRegistrations(el.dataset.event); },
    'cancel-event': (el) => {
      const dlg = RB.openModal(`${RB.modalHead('Cancel event', 'Registered students will be notified.')}<form class="stack" id="cancelForm"><label class="field"><span>Reason <span class="hint">(optional)</span></span><textarea name="reason" maxlength="500"></textarea></label><div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Keep event</button><button class="danger" type="submit">Cancel event</button></div></form>`);
      RB.bindForm($('#cancelForm', dlg), (f) => refreshAfter(api(`/api/events/${encodeURIComponent(el.dataset.id)}/cancel`, { method: 'POST', body: { reason: f.reason.value } })));
    },
    'read-all': () => refreshAfter(api('/api/notifications/read', { method: 'POST', body: {} })),
    'remove-avatar': async () => { const r = await api('/api/profile/avatar', { method: 'DELETE' }); state.user.avatarUrl = null; toast(r.message); renderFoot(); rerender(); },
    'bio-draft': () => {
      const f = $('#profileForm');
      const interests = csv(f.interests.value); const skills = csv(f.skills.value); const roles = csv(f.preferredRoles.value);
      if (!interests.length && !skills.length) { toast('Add at least one interest or skill first.', 'error'); return; }
      f.bio.value = `I am a ${state.user.department} student${interests.length ? ` interested in ${interests.slice(0, 3).join(', ')}` : ''}.${skills.length ? ` I can contribute ${skills.slice(0, 4).join(', ')}.` : ''}${roles.length ? ` I enjoy working on ${roles.slice(0, 2).join(' and ').toLowerCase()}.` : ''}${f.availability.value.trim() ? ` Available: ${f.availability.value.trim()}.` : ''} I am looking for research partners and project teams.`.slice(0, 800);
      toast('Draft added — edit it before saving.');
    },
    'delete-account': () => {
      const dlg = RB.openModal(`${RB.modalHead('Delete your account', 'This permanently removes your personal data and cannot be undone.')}
        <form class="stack" id="deleteForm"><label class="field">Your password<input type="password" name="password" required autocomplete="current-password"></label>
        <label class="field">Type DELETE to confirm<input name="confirm" required pattern="DELETE" autocomplete="off"></label>
        <div class="form-msg"></div><div class="dialog-actions"><button class="ghost" type="button" data-dismiss-modal>Cancel</button><button class="danger" type="submit">Delete my account</button></div></form>`);
      RB.bindForm($('#deleteForm', dlg), async (f) => { await api('/api/auth/delete-account', { method: 'POST', body: { password: f.password.value, confirm: f.confirm.value } }); location.assign('/'); });
    }
  };
  Object.keys(ACTIONS).forEach((k) => { ACTIONS[k] = safe(ACTIONS[k]); });

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-act]');
    if (el && ACTIONS[el.dataset.act]) { event.preventDefault(); ACTIONS[el.dataset.act](el); return; }
    const notif = event.target.closest('[data-notif]');
    if (notif) api('/api/notifications/read', { method: 'POST', body: { ids: [notif.dataset.notif] } }).then(refreshSummary).catch(() => {});
  });
  $('#menuBtn').addEventListener('click', () => {
    const open = $('#sidebar').classList.toggle('open');
    $('#sideBackdrop').classList.toggle('show', open);
    $('#menuBtn').setAttribute('aria-expanded', String(open));
    if (open) { const first = $('#nav a'); if (first) first.focus(); }
  });
  $('#sideBackdrop').addEventListener('click', closeMenu);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#sidebar').classList.contains('open')) { closeMenu(); $('#menuBtn').focus(); } });
  window.addEventListener('hashchange', route);

  /* ======================= start ======================= */
  function renderFoot() {
    const status = isPending() ? '<span class="status-chip tone-gold">Awaiting verification</span>' : '<span class="status-chip tone-green">Verified student</span>';
    $('#sideFoot').innerHTML = `<div class="person">${avatar(state.user.fullName, 32, state.user.avatarUrl)}<div><b>${esc(state.user.fullName)}</b><span>${esc(state.user.department)}</span></div></div>${status}<button class="ghost small" type="button" data-act="sign-out">${icon('logout', 15)} Sign out</button>`;
  }
  async function boot() {
    $('#brand').innerHTML = `${RB.logo(40)}<span><b>RU Bridge</b><small>University of Rajshahi</small></span>`;
    $('#menuBtn').innerHTML = icon('menu', 22);
    try {
      const { user } = await api('/api/auth/me');
      if (user.role !== 'student') { location.replace('/admin'); return; }
      state.user = user;
    } catch (_) { return; }
    renderFoot();
    await refreshSummary();
    await route();
    watchVerification();
    setInterval(() => { if (!document.hidden) refreshSummary(); }, 60000);
  }
  boot();
})();
