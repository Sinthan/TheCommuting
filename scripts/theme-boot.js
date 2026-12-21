/* Resolve the theme before first paint, otherwise light-mode visitors get a
   black flash. Loaded synchronously in <head>, before any stylesheet paints;
   it lives in a file (not inline) so the pages' CSP can forbid inline script. */
(function () {
  var p = null;
  try { p = localStorage.getItem('tc-theme'); } catch (e) {}
  if (p !== 'light' && p !== 'dark') {
    p = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', p);
})();
