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
// (Stage 9.8d, D460) transparency / contrast: the glass opaque (data-transparency=reduce) or opaque with strong edges
// (data-contrast=more); "auto" sets nothing and web/styles/glass.css follows the OS's media queries.
// (Stage 12.0c, D609) the width's default is wide; a "normal" saved while it was the default (no piayn.width.picked:
// choosing it changed nothing then) follows the new default (web/core/prefs.ts reads it the same way).
try {
  const kinds = { font: ["m", "s", "l"], width: ["wide", "normal", "full"], density: ["comfortable", "compact"], transparency: ["auto", "reduce"], contrast: ["auto", "more"] };
  for (const k of Object.keys(kinds)) {
    const v = localStorage.getItem(`piayn.${k}`);
    if (k === "width" && v === "normal" && localStorage.getItem("piayn.width.picked") !== "1") continue;
    if (kinds[k].includes(v) && v !== kinds[k][0]) document.documentElement.dataset[k] = v;
  }
} catch { /* storage disabled: the defaults */ }
