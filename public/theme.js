/* RU Bridge — applies the saved Light/Dark theme before the page is drawn (no flash).
   Loaded in <head> on every page. The choice is stored in this browser only. */
(function () {
  'use strict';
  var KEY = 'ru-bridge-theme';
  function saved() { try { return localStorage.getItem(KEY); } catch (_) { return null; } }
  function apply(theme) {
    var t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
    return t;
  }
  var initial = saved() || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  apply(initial);
  window.RBTheme = {
    get: function () { return document.documentElement.getAttribute('data-theme') || 'light'; },
    set: function (theme) { var t = apply(theme); try { localStorage.setItem(KEY, t); } catch (_) { /* storage blocked: theme lasts for this page only */ } document.dispatchEvent(new CustomEvent('rb-theme', { detail: t })); return t; },
    toggle: function () { return this.set(this.get() === 'dark' ? 'light' : 'dark'); }
  };
})();
