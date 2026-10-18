// Loaded synchronously in <head> (an external file: the CSP allows no inline script) so a saved theme is applied before
// the first paint. Dark is the default and is already set on <html> by index.html, so it never flashes. "system" drops
// the attribute: app.css then follows prefers-color-scheme (its :root:not([data-theme=light]) block).
"use strict";
try {
  const t = localStorage.getItem("piayn-theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else if (t === "system") delete document.documentElement.dataset.theme;
} catch { /* storage disabled: stay dark */ }
