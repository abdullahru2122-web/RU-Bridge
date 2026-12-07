/* RU Bridge shared browser helpers (student workspace and Admin workspace). */
(function () {
  'use strict';
  const RB = (window.RB = {});

  RB.esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  RB.$ = (selector, root = document) => root.querySelector(selector);
  RB.$$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  /* ---------- API: JSON in/out, security header on every change ---------- */
  RB.api = async function api(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    let body = options.body;
    if (method !== 'GET') headers['X-RU-Bridge'] = '1';
    if (body && !(body instanceof FormData) && typeof body !== 'string') {
      body = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    let response;
    try {
      response = await fetch(url, { method, headers, body, credentials: 'same-origin' });
    } catch (_) {
      const error = new Error('Cannot reach the server. Check that "npm start" is still running.');
      error.status = 0;
      throw error;
    }
    let data = null;
    try { data = await response.json(); } catch (_) { /* no JSON body */ }
    if (!response.ok) {
      const error = new Error((data && data.error) || 'Something went wrong. Please try again.');
      error.status = response.status;
      error.code = data && data.code;
      if (response.status === 401 && !options.allow401) { RB.sessionEnded(); }
      throw error;
    }
    return data;
  };
  RB.sessionEnded = () => {
    if (RB._ending) return;
    RB._ending = true;
    RB.toast('Your session has ended. Please sign in again.', 'error');
    setTimeout(() => location.assign('/#signin'), 1200);
  };

  /* ---------- icons (inline SVG, no external files) ---------- */
  const ICONS = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2.5.6 4 2.4 4 5.2"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h3l8 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M19 9a4 4 0 0 1 0 6"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    book: '<path d="M4 4h6a3 3 0 0 1 2 1 3 3 0 0 1 2-1h6v15h-6a3 3 0 0 0-2 1 3 3 0 0 0-2-1H4z"/><path d="M12 5v15"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1"/>',
    inbox: '<path d="M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1 3h6l1-3h5"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z"/>',
    send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
    heart: '<path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
    code: '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>',
    swap: '<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
    camera: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
    hand: '<path d="M7 11V5a2 2 0 0 1 4 0v5M11 10V4a2 2 0 0 1 4 0v6M15 9a2 2 0 0 1 4 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.3L3 14.5a2 2 0 0 1 3.4-2L7 13.5"/>'
  };
  RB.icon = (name, size = 18) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
  RB.logo = (size = 40) => `<span class="logo-mark" style="width:${size}px;height:${size}px"><img src="/assets/ru-logo.png" alt="" width="${size}" height="${size}"></span>`;

  /* ---------- community post types (labels match the server) ---------- */
  RB.TYPES = {
    general: { label: 'General Campus Community', icon: 'home', tone: 'blue' },
    club: { label: 'Student Clubs', icon: 'flag', tone: 'gold' },
    teammates: { label: 'Looking for Teammates', icon: 'users', tone: 'blue' },
    'lost-found': { label: 'Lost & Found', icon: 'tag', tone: 'red' },
    event: { label: 'Events & Volunteers', icon: 'calendar', tone: 'gold' },
    'research-project': { label: 'Research & Study', icon: 'book', tone: 'green' },
    'study-group': { label: 'Study', icon: 'book', tone: 'green' },
    hackathon: { label: 'Hackathon', icon: 'code', tone: 'blue' },
    competition: { label: 'Competition', icon: 'trophy', tone: 'gold' },
    'skills-services': { label: 'Skill Swap', icon: 'swap', tone: 'slate' },
    announcement: { label: 'Official Announcement', icon: 'megaphone', tone: 'red' },
    'community-post': { label: 'General Campus Community', icon: 'home', tone: 'blue' },
    'volunteer-opportunities': { label: 'Events & Volunteers', icon: 'calendar', tone: 'gold' }
  };
  RB.typeInfo = (type) => RB.TYPES[type] || { label: type || 'Post', icon: 'file', tone: 'slate' };
  RB.STUDENT_TYPES = ['general', 'study-group', 'hackathon', 'competition', 'skills-services', 'teammates', 'research-project', 'club', 'event', 'lost-found'];
  RB.ADMIN_TYPES = ['announcement', ...RB.STUDENT_TYPES];

  RB.STATUS = {
    pending_review: { label: 'Waiting for review', tone: 'gold' },
    approved: { label: 'Published', tone: 'green' },
    rejected: { label: 'Not approved', tone: 'red' },
    hidden: { label: 'Hidden', tone: 'slate' },
    removed: { label: 'Removed', tone: 'red' },
    draft: { label: 'Draft', tone: 'slate' },
    pending: { label: 'Pending', tone: 'gold' },
    suspended: { label: 'Suspended', tone: 'red' },
    active: { label: 'Active', tone: 'green' },
    open: { label: 'Open', tone: 'blue' },
    closed: { label: 'Closed', tone: 'slate' },
    resolved: { label: 'Resolved', tone: 'green' },
    dismissed: { label: 'Dismissed', tone: 'slate' },
    archived: { label: 'Archived', tone: 'slate' },
    cancelled: { label: 'Cancelled', tone: 'red' },
    invited: { label: 'Invitation pending', tone: 'gold' },
    requested: { label: 'Request pending', tone: 'gold' },
    accepted: { label: 'Member', tone: 'green' },
    declined: { label: 'Declined', tone: 'slate' },
    registered: { label: 'Registered', tone: 'green' },
    attended: { label: 'Attended', tone: 'green' },
    planning: { label: 'Planning', tone: 'blue' },
    in_progress: { label: 'In progress', tone: 'gold' },
    completed: { label: 'Completed', tone: 'green' }
  };
  RB.pill = (status, labelOverride) => {
    const info = RB.STATUS[status] || { label: String(status || '').replace(/_/g, ' '), tone: 'slate' };
    return `<span class="pill tone-${info.tone}">${RB.esc(labelOverride || info.label)}</span>`;
  };
  RB.ROLES = { super_admin: 'Super Admin', verification_admin: 'Verification Admin', content_moderator: 'Content Moderator', student: 'Student' };
  RB.DEPARTMENTS = ['Accounting & Information Systems', 'Anthropology', 'Applied Chemistry & Chemical Engineering', 'Arabic', 'Banking & Insurance', 'Bangla', 'Biochemistry & Molecular Biology', 'Botany', 'Chemistry', 'Computer Science & Engineering', 'Criminology', 'Economics', 'Electrical & Electronic Engineering', 'English', 'Environmental Science', 'Finance', 'Fisheries', 'Genetic Engineering & Biotechnology', 'Geography & Environmental Studies', 'Geology & Mining', 'History', 'Information & Communication Engineering', 'Islamic Studies', 'Law', 'Management', 'Marketing', 'Mathematics', 'Microbiology', 'Pharmacy', 'Philosophy', 'Physics', 'Political Science', 'Population Science', 'Psychology', 'Public Administration', 'Social Work', 'Sociology', 'Statistics', 'Theatre & Performance Studies', 'Zoology'];

  /* ---------- dates & names ---------- */
  RB.when = (iso) => {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    const diff = (Date.now() - date.getTime()) / 1000;
    if (diff >= 0) {
      if (diff < 60) return 'Just now';
      if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
      if (diff < 86400) return `${Math.floor(diff / 3600)} hr ago`;
      if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d ago`;
    }
    return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  };
  RB.full = (iso) => { if (!iso) return '—'; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };
  RB.dateParts = (iso) => { const d = new Date(iso); return { day: d.toLocaleDateString([], { day: '2-digit' }), month: d.toLocaleDateString([], { month: 'short' }), time: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), weekday: d.toLocaleDateString([], { weekday: 'short' }) }; };
  RB.initials = (name) => String(name || '?').replace(/\[[^\]]*\]/g, '').trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  RB.firstName = (name) => String(name || '').replace(/\[[^\]]*\]/g, '').trim().split(/\s+/)[0] || 'there';
  /** Profile picture when one exists (served only to signed-in users), otherwise initials. */
  RB.avatar = (name, size = 36, url = null) => (url
    ? `<span class="avatar has-img" style="width:${size}px;height:${size}px" aria-hidden="true"><img src="${RB.esc(url)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async"></span>`
    : `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px" aria-hidden="true">${RB.esc(RB.initials(name))}</span>`);
  /** Light/Dark switch button (theme.js applies and remembers the choice). */
  RB.themeButton = () => {
    const dark = window.RBTheme && RBTheme.get() === 'dark';
    return `<button class="quiet icon-btn theme-btn" type="button" data-theme-toggle aria-pressed="${dark}" aria-label="${dark ? 'Switch to light mode' : 'Switch to dark mode'}" title="${dark ? 'Light mode' : 'Dark mode'}">${RB.icon(dark ? 'sun' : 'moon', 19)}</button>`;
  };
  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-theme-toggle]');
    if (!btn || !window.RBTheme) return;
    RBTheme.toggle();
    RB.$$('[data-theme-toggle]').forEach((b) => { b.outerHTML = RB.themeButton(); });
  });
  RB.list = (text) => String(text || '').split(',').map((x) => x.trim()).filter(Boolean);
  RB.tags = (items, cls = '') => (items || []).map((x) => `<span class="tag ${cls}">${RB.esc(x)}</span>`).join('');

  /* ---------- toast ---------- */
  let toastTimer;
  RB.toast = (message, kind = 'ok') => {
    const el = RB.$('#toast');
    if (!el) return;
    el.textContent = message;
    el.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
  };

  /* ---------- accessible modal dialog ---------- */
  let lastFocus = null;
  RB.openModal = (html, { wide = false } = {}) => {
    const root = RB.$('#modalRoot');
    lastFocus = document.activeElement;
    root.innerHTML = `<div class="backdrop" data-close-modal><div class="dialog ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
    document.body.classList.add('modal-open');
    const dialog = RB.$('.dialog', root);
    const heading = RB.$('h2', dialog);
    if (heading) { if (!heading.id) heading.id = `dialog-title-${Date.now()}`; dialog.setAttribute('aria-labelledby', heading.id); }
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const focusable = RB.$$('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', dialog)
        .filter((el) => !el.hidden && el.getClientRects().length);
      if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    const first = RB.$('input:not([type=hidden]), select, textarea', dialog) || RB.$('button.primary', dialog);
    (first || dialog).focus();
    return dialog;
  };
  RB.closeModal = () => {
    const root = RB.$('#modalRoot');
    if (root) root.innerHTML = '';
    document.body.classList.remove('modal-open');
    if (lastFocus && lastFocus.isConnected && lastFocus.focus) lastFocus.focus();
    lastFocus = null;
  };
  RB.modalHead = (title, sub = '') => `<div class="dialog-head"><div><h2>${RB.esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button class="quiet icon-btn" type="button" data-dismiss-modal aria-label="Close">${RB.icon('x')}</button></div>`;
  document.addEventListener('click', (event) => {
    if (event.target.matches('[data-close-modal]') || event.target.closest('[data-dismiss-modal]')) RB.closeModal();
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && RB.$('#modalRoot .dialog')) RB.closeModal(); });

  /** Confirmation dialog that returns a Promise<boolean> (replaces window.confirm). */
  RB.confirm = (title, text, { confirmLabel = 'Confirm', danger = false } = {}) => new Promise((resolve) => {
    const dlg = RB.openModal(`${RB.modalHead(title)}<p class="muted">${RB.esc(text)}</p>
      <div class="dialog-actions"><button class="ghost" type="button" data-answer="no">Cancel</button><button class="${danger ? 'danger' : 'primary'}" type="button" data-answer="yes">${RB.esc(confirmLabel)}</button></div>`);
    let answered = false;
    RB.$$('[data-answer]', dlg).forEach((b) => b.addEventListener('click', () => { answered = true; RB.closeModal(); resolve(b.dataset.answer === 'yes'); }));
    const observer = new MutationObserver(() => { if (!dlg.isConnected) { observer.disconnect(); if (!answered) resolve(false); } });
    observer.observe(RB.$('#modalRoot'), { childList: true });
  });

  /* ---------- small UI pieces ---------- */
  RB.empty = (icon, title, text, action = '') => `<div class="empty">${RB.icon(icon, 30)}<b>${RB.esc(title)}</b><span>${RB.esc(text)}</span>${action}</div>`;
  RB.skeleton = (n = 3) => `<div class="skeleton-list" aria-busy="true" aria-label="Loading">${'<div class="skeleton"></div>'.repeat(n)}</div>`;
  RB.notice = (text, kind = 'info') => `<div class="notice ${kind}" role="${kind === 'error' ? 'alert' : 'status'}">${RB.icon(kind === 'error' ? 'alert' : kind === 'good' ? 'check' : 'spark', 17)}<span>${RB.esc(text)}</span></div>`;
  RB.busy = (button, on, label) => {
    if (!button) return;
    if (on) { button.dataset.label = button.innerHTML; button.disabled = true; button.setAttribute('aria-busy', 'true'); button.textContent = label || 'Please wait…'; } else { button.disabled = false; button.removeAttribute('aria-busy'); if (button.dataset.label) button.innerHTML = button.dataset.label; }
  };
  RB.debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /** Submits a form inside a dialog with busy state and inline errors. */
  RB.bindForm = (form, handler) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      const button = RB.$('button[type=submit]', form);
      const msg = RB.$('.form-msg', form);
      if (msg) msg.innerHTML = '';
      RB.busy(button, true, 'Saving…');
      try { await handler(form); } catch (error) { if (msg) msg.innerHTML = RB.notice(error.message, 'error'); else RB.toast(error.message, 'error'); } finally { if (button.isConnected) RB.busy(button, false); }
    });
  };

  RB.signOut = async () => {
    try { await RB.api('/api/auth/logout', { method: 'POST', allow401: true }); } catch (_) { /* ignore */ }
    location.assign('/');
  };
})();
