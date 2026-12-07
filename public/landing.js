/* RU Bridge — public landing page and sign-in screen.
 * Based on the approved Before Login design. Uses the real server API:
 *   POST /api/auth/login, POST /api/auth/register, GET /api/auth/me, GET /api/public/highlights
 * Screens: landing (#home) and sign-in (#signin, #signup, #signin-admin). The browser Back button
 * moves between them.
 */
(function () {
  'use strict';
  const root = document.getElementById('ruBeforeLogin');
  if (!root) return;
  const $ = (sel, el = root) => el.querySelector(sel);
  const $$ = (sel, el = root) => Array.from(el.querySelectorAll(sel));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const landing = $('#landingPage');
  const auth = $('#authPage');
  const title = $('#authTitle');
  const subtitle = $('#authSubtitle');
  const status = $('#statusMessage');
  const formTitle = {
    login: ['Welcome back', 'Sign in to continue to your RU Bridge workspace.'],
    signup: ['Join RU Bridge', 'Create your student account. You can browse right away; an Admin checks your ID card to unlock all features.'],
    admin: ['Admin access', 'Administrator sign-in is separate from student accounts.']
  };
  const tabHash = { login: '#signin', signup: '#signup', admin: '#signin-admin' };
  let signedInUser = null;
  let cameFromLanding = false;

  /* ---------- logo fallback (no inline handlers: the Content Security Policy blocks them) ---------- */
  $$('.brand-logo').forEach((img) => img.addEventListener('error', () => {
    img.hidden = true;
    const fallback = img.nextElementSibling;
    if (fallback) fallback.hidden = false;
  }));

  /* ---------- Light / Dark switch (theme.js applies and remembers it) ---------- */
  function paintThemeButtons() {
    const dark = window.RBTheme && RBTheme.get() === 'dark';
    $$('[data-theme-toggle]', document).forEach((b) => {
      b.textContent = dark ? '☀' : '☾';
      b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      b.setAttribute('title', dark ? 'Light mode' : 'Dark mode');
      b.setAttribute('aria-pressed', String(dark));
    });
  }
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-theme-toggle]') && window.RBTheme) { RBTheme.toggle(); paintThemeButtons(); }
  });
  paintThemeButtons();

  /* ---------- status messages ---------- */
  function announce(message, kind = 'info') {
    status.textContent = message;
    status.dataset.kind = kind;
    status.classList.add('show');
  }
  function clearStatus() {
    status.textContent = '';
    status.classList.remove('show');
    delete status.dataset.kind;
  }

  /* ---------- screens and tabs ---------- */
  function setTab(tab, focus = false) {
    if (!formTitle[tab]) tab = 'login';
    $$('.auth-tab[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    });
    $$('form[data-form]').forEach((form) => {
      const active = form.dataset.form === tab;
      form.hidden = !active;
      form.setAttribute('aria-hidden', String(!active));
    });
    title.textContent = formTitle[tab][0];
    subtitle.textContent = formTitle[tab][1];
    clearStatus();
    if (focus) {
      const input = $(`form[data-form="${tab}"] input:not([type="hidden"]), form[data-form="${tab}"] select`);
      if (input) input.focus({ preventScroll: true });
    }
  }
  function setHash(hash, method = 'push') {
    try {
      if (method === 'replace') history.replaceState({ ruBridgeScreen: hash }, '', hash);
      else if (location.hash !== hash) history.pushState({ ruBridgeScreen: hash }, '', hash);
    } catch (_) { location.hash = hash; }
  }
  const scrollTop = () => window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });

  function openAuth(tab = 'login', push = true) {
    if (signedInUser) { goToWorkspace(); return; }
    landing.hidden = true;
    auth.hidden = false;
    carousel.stop();
    setTab(tab, false);
    if (push) { setHash(tabHash[tab] || '#signin', 'push'); cameFromLanding = true; }
    scrollTop();
    const back = $('.mobile-back');
    if (back) back.focus({ preventScroll: true });
  }
  function openLanding(replaceHash = true) {
    auth.hidden = true;
    landing.hidden = false;
    if (replaceHash) setHash('#home', 'replace');
    scrollTop();
    carousel.start();
  }
  function screenFromHash() {
    const hash = location.hash;
    if (hash === '#signin') return openAuth('login', false);
    if (hash === '#signup') return openAuth('signup', false);
    if (hash === '#signin-admin') return openAuth('admin', false);
    if (!auth.hidden) { auth.hidden = true; landing.hidden = false; carousel.start(); }
  }

  $$('[data-auth]').forEach((el) => el.addEventListener('click', (event) => {
    event.preventDefault();
    openAuth(el.dataset.auth || 'login');
  }));
  $$('[data-tab]').forEach((el) => el.addEventListener('click', () => {
    const tab = el.dataset.tab;
    setTab(tab, !el.classList.contains('auth-tab'));
    setHash(tabHash[tab], 'replace');
  }));
  $$('[data-back]').forEach((el) => el.addEventListener('click', (event) => {
    event.preventDefault();
    // If the sign-in screen was opened from the landing page, step back in history (so Forward works too).
    if (cameFromLanding) { cameFromLanding = false; history.back(); } else openLanding(true);
  }));
  $$('[data-home]').forEach((el) => el.addEventListener('click', (event) => {
    if (!auth.hidden) { event.preventDefault(); openLanding(true); }
  }));
  $$('[data-toggle-password]').forEach((btn) => btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.togglePassword);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} password`);
    btn.setAttribute('aria-pressed', String(show));
  }));

  // Keyboard support for the tab list (arrow keys, Home, End).
  const tabs = $$('.auth-tab[data-tab]');
  tabs.forEach((tab, index) => tab.addEventListener('keydown', (event) => {
    const keys = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next = tabs[(keys[event.key] + tabs.length) % tabs.length];
    next.click();
    next.focus();
  }));

  /* ---------- API ---------- */
  async function api(url, options = {}) {
    const headers = { Accept: 'application/json', ...(options.method && options.method !== 'GET' ? { 'X-RU-Bridge': '1' } : {}) };
    let body = options.body;
    if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    let response;
    try {
      response = await fetch(url, { method: options.method || 'GET', credentials: 'same-origin', headers, body });
    } catch (_) {
      const error = new Error('Could not reach RU Bridge. Check that the server is running (npm start) and try again.');
      error.status = 0;
      throw error;
    }
    let data = {};
    try { data = await response.json(); } catch (_) { /* empty body */ }
    if (!response.ok) {
      const error = new Error(data.error || 'The request could not be completed. Please try again.');
      error.status = response.status;
      error.code = data.code;
      throw error;
    }
    return data;
  }

  function setBusy(button, busy, label) {
    if (busy) {
      button.dataset.label = button.innerHTML;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = label;
    } else {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (button.dataset.label) button.innerHTML = button.dataset.label;
    }
  }

  async function submitLogin(form, expectedRole, button) {
    setBusy(button, true, 'Signing in…');
    clearStatus();
    try {
      const result = await api('/api/auth/login', {
        method: 'POST',
        body: { email: form.elements.email.value.trim(), password: form.elements.password.value, expectedRole }
      });
      announce('Signed in. Opening your workspace…', 'success');
      window.location.assign(result.redirect || (result.user.role === 'student' ? '/app' : '/admin'));
    } catch (error) {
      const info = false;
      announce(error.message, info ? 'info' : 'error');
      form.elements.password.value = '';
      setBusy(button, false);
    }
  }

  async function submitSignup(form, button) {
    const file = form.elements.studentIdCard.files && form.elements.studentIdCard.files[0];
    if (!file) { announce('Please upload your university ID-card image.', 'error'); form.elements.studentIdCard.focus(); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { announce('Use a JPG, PNG or WebP image for your ID card.', 'error'); form.elements.studentIdCard.focus(); return; }
    if (file.size > 5 * 1024 * 1024) { announce('Your ID-card image must be 5 MB or smaller.', 'error'); form.elements.studentIdCard.focus(); return; }
    const password = form.elements.password.value;
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) { announce('Your password needs at least one letter and one number.', 'error'); form.elements.password.focus(); return; }
    setBusy(button, true, 'Submitting…');
    clearStatus();
    try {
      const result = await api('/api/auth/register', { method: 'POST', body: new FormData(form) });
      form.reset();
      announce(`${result.message} Opening your workspace…`, 'success');
      setTimeout(() => window.location.assign(result.redirect || '/app'), 900);
    } catch (error) {
      announce(error.message, 'error');
    } finally {
      setBusy(button, false);
    }
  }

  $$('form[data-form]').forEach((form) => form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const button = $('button[type="submit"]', form);
    if (form.dataset.form === 'signup') submitSignup(form, button);
    else submitLogin(form, form.dataset.form === 'admin' ? 'admin' : 'student', button);
  }));

  /* ---------- already signed in? ---------- */
  function goToWorkspace() {
    window.location.assign(signedInUser.role === 'student' ? '/app' : '/admin');
  }
  async function detectSession() {
    try {
      const { user } = await api('/api/auth/session');
      if (!user) return;
      signedInUser = user;
      const actions = $('#navActions');
      actions.innerHTML = `<button class="theme-toggle" data-theme-toggle type="button"></button><span class="signed-in-note"><span class="dot" aria-hidden="true"></span>${esc(user.fullName)}</span>
        <a class="btn btn-primary" href="${user.role === 'student' ? '/app' : '/admin'}">Open workspace <span class="icon-arrow">↗</span></a>`;
      paintThemeButtons();
      if (!auth.hidden) goToWorkspace();
    } catch (_) { /* signed out: keep the public buttons */ }
  }

  /* ---------- live, Admin-approved content ---------- */
  async function loadHighlights() {
    const projectsBox = $('#liveProjects');
    const postsBox = $('#livePosts');
    const statsBox = $('#liveStats');
    try {
      const data = await api('/api/public/highlights');
      const stats = [
        [data.stats.verifiedStudents, 'student accounts'],
        [data.stats.openProjects, 'open research projects'],
        [data.stats.clubs, 'student clubs'],
        [data.stats.upcomingEvents, 'upcoming events']
      ].filter(([n]) => n > 0);
      statsBox.innerHTML = stats.map(([n, label]) => `<span class="live-stat"><b>${Number(n)}</b>${esc(label)}</span>`).join('');
      statsBox.hidden = !stats.length;
      projectsBox.innerHTML = data.projects.length
        ? data.projects.map((p) => `<button class="live-item" data-auth="login" type="button">
            <span class="card-category">${esc(p.area)}</span><h4>${esc(p.title)}</h4><p>${esc(p.summary)}</p>
            <span class="live-meta">${p.department ? `<span>${esc(p.department)}</span>` : ''}${p.skills.map((s) => `<span>${esc(s)}</span>`).join('')}</span></button>`).join('')
        : '<div class="live-empty"><b>No public projects yet</b>Verified students can propose research projects after signing in. They appear here once an Admin approves them.</div>';
      postsBox.innerHTML = data.posts.length
        ? data.posts.map((p) => `<button class="live-item" data-auth="login" type="button">
            <span class="card-category">${esc(p.official ? 'Official announcement' : p.typeLabel)}</span><h4>${esc(p.title)}</h4><p>${esc(p.summary)}</p></button>`).join('')
        : '<div class="live-empty"><b>No community posts yet</b>Campus posts appear here after an Admin approves them.</div>';
      $$('[data-auth]', projectsBox.parentElement.parentElement).forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); openAuth('login'); }));
    } catch (_) {
      statsBox.hidden = true;
      const msg = '<div class="live-empty"><b>Content is unavailable right now</b>Please refresh the page in a moment.</div>';
      projectsBox.innerHTML = msg;
      postsBox.innerHTML = msg;
    }
  }

  /* ---------- six-photo campus carousel: 3 s interval, pauses on hover/focus, respects reduced motion ---------- */
  const carousel = (function setupCarousel() {
    const frame = $('#campusCarousel');
    const noop = { start() {}, stop() {} };
    if (!frame) return noop;
    const slides = $$('.hero-slide', frame);
    const dots = $$('[data-carousel-to]', frame);
    const counter = $('.carousel-counter', frame);
    let current = 0;
    let timer = null;
    let paused = false;
    function show(index) {
      current = (index + slides.length) % slides.length;
      slides.forEach((slide, i) => {
        const active = i === current;
        slide.classList.toggle('active', active);
        slide.setAttribute('aria-hidden', String(!active));
        const img = $('img', slide);
        if (active && img && img.loading === 'lazy') img.loading = 'eager';
      });
      dots.forEach((dot, i) => {
        dot.classList.toggle('active', i === current);
        if (i === current) dot.setAttribute('aria-current', 'true'); else dot.removeAttribute('aria-current');
      });
      if (counter) counter.textContent = `${current + 1} / ${slides.length}`;
    }
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    function start() {
      stop();
      if (reducedMotion || document.hidden || landing.hidden || paused) return;
      timer = setInterval(() => show(current + 1), 3000);
    }
    $('[data-carousel-prev]', frame).addEventListener('click', () => { show(current - 1); start(); });
    $('[data-carousel-next]', frame).addEventListener('click', () => { show(current + 1); start(); });
    dots.forEach((dot) => dot.addEventListener('click', () => { show(Number(dot.dataset.carouselTo)); start(); }));
    frame.addEventListener('mouseenter', () => { paused = true; stop(); });
    frame.addEventListener('mouseleave', () => { paused = false; start(); });
    frame.addEventListener('focusin', () => { paused = true; stop(); });
    frame.addEventListener('focusout', (event) => { if (!frame.contains(event.relatedTarget)) { paused = false; start(); } });
    frame.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') { event.preventDefault(); show(current + 1); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); show(current - 1); }
    });
    document.addEventListener('visibilitychange', start);
    show(0);
    return { start, stop };
  })();

  window.addEventListener('popstate', screenFromHash);
  window.addEventListener('hashchange', screenFromHash);
  screenFromHash();
  carousel.start();
  detectSession();
  loadHighlights();
})();
