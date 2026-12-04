// Loaded synchronously in <head> (an external file: the CSP allows no inline script) so a saved theme is applied before
// the first paint. Dark is the default and is already set on <html> by index.html, so it never flashes. "system" drops
// the attribute: web/styles/tokens.css then follows prefers-color-scheme (its :root:not([data-theme=light]) block).
"use strict";
try {
  const t = localStorage.getItem("piayn-theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else if (t === "system") delete document.documentElement.dataset.theme;
} catch { /* storage disabled: stay dark */ }
// Appearance (Stage 2.5u, settings > general): text size, content width, density as data-font / data-width /
// data-density, so the page never paints at the default size first. Only a non-default choice sets an attribute. These
// lists are public/lib.js APPEARANCE (this file runs before it; a test checks they agree), the first being the default.
try {
  const kinds = { font: ["m", "s", "l"], width: ["normal", "wide", "full"], density: ["comfortable", "compact"] };
  for (const k of Object.keys(kinds)) {
    const v = localStorage.getItem(`piayn.${k}`);
    if (kinds[k].includes(v) && v !== kinds[k][0]) document.documentElement.dataset[k] = v;
  }
} catch { /* storage disabled: the defaults */ }
