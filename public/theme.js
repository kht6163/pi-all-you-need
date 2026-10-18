// Loaded synchronously in <head> (an external file: the CSP allows no inline script) so a saved light theme is applied
// before the first paint. Dark is the default and is already set on <html> by index.html, so it never flashes.
"use strict";
try {
  const t = localStorage.getItem("piayn-theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch { /* storage disabled: stay dark */ }
