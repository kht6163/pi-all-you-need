// This browser's display choices (Stage 8.7i; app.js's theme, thinking, keep-folded and appearance parts until then):
// Settings > General picks them (web/features/general), the ui store holds them (themePref, showThinking, foldActivity,
// appearance — app.js's store-backed names), localStorage keeps them, <html> shows them. No React: lib.js carries this
// (web/core/early.ts), so app.js applies the saved ones while it loads (prefsInit), as before; theme.js already put the
// theme and the appearance on <html> before the first paint.
// - theme: dark by default (index.html); light, dark or system (no data-theme: web/styles/tokens.css follows prefers-color-scheme);
//   the theme-color meta follows it (and the OS's scheme under "system")
// - thinking: the model's reasoning blocks shown (folded, the default) or hidden altogether (<html>.hide-thinking: a
//   switch needs no redraw)
// - keep activity folded (Stage 3.9z2, D185; off by default, piayn.foldActivity): thinking, tool cards and tool groups stay
//   on their one line until opened by hand; a switch refolds or reopens what the log shows, except what the reader
//   opened or closed by hand
// - appearance (Stage 2.5u): text size, content width, density as data-font / data-width / data-density on <html> (no
//   attribute = the default), piayn.<kind>; (Stage 12.0c, D609) the width's default is wide, and a "normal" saved while it
//   was the default counts only with piayn.width.picked (a width chosen since: setAppearance)
import { pageStores } from "./stores.ts";
import { callPort } from "./ports.ts";
import { foldActivityChoice, themeChoice, thinkingChoice, thinkingShown } from "../lib/core-models.ts";
import { toolOpen } from "../lib/core-tools.ts";
import { APPEARANCE, appearanceChoice } from "../lib/core-ui.ts";

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* storage disabled */ } };
const ui = () => pageStores().ui;
const html = (): HTMLElement => document.documentElement;
let os: MediaQueryList | null = null;

function syncThemeColor(): void {
  const pref = ui().getState().themePref, dark = pref === "system" ? !!os?.matches : pref === "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0a0a0a" : "#ffffff");
}

/** The saved choices into the ui store and onto <html> (once, while app.js loads; again: nothing). */
export function prefsInit(): void {
  if (os) return;
  const stored = (k: string): string | null => (k === "width" && read("piayn.width.picked") !== "1" && read("piayn.width") === "normal" ? null : read(`piayn.${k}`));
  const appearance = Object.fromEntries(Object.keys(APPEARANCE).map((k) => [k, appearanceChoice(k, stored(k)) ?? APPEARANCE[k][0]]));
  ui().setState({ themePref: themeChoice(read("piayn-theme")), showThinking: thinkingChoice(read("piayn.showThinking")), foldActivity: foldActivityChoice(read("piayn.foldActivity")), appearance });
  html().classList.toggle("hide-thinking", !ui().getState().showThinking);
  os = matchMedia("(prefers-color-scheme: dark)");
  os.addEventListener("change", syncThemeColor);
  syncThemeColor();
}

/** Theme "light" | "dark" | "system": shown, stored. */
export function setTheme(v: string): void {
  ui().setState({ themePref: v });
  if (v === "system") delete html().dataset.theme; else html().dataset.theme = v;
  write("piayn-theme", v);
  syncThemeColor();
}

/** Reasoning blocks shown or hidden. */
export function setShowThinking(on: boolean): void {
  ui().setState({ showThinking: !!on });
  html().classList.toggle("hide-thinking", !on);
  write("piayn.showThinking", on ? "1" : "0");
}

/** Keep activity folded: stored, then the log's folds follow (its React rows; a vanilla fold card a feature drew). */
export function setFoldActivity(on: boolean): void {
  const fold = !!on;
  ui().setState({ foldActivity: fold });
  write("piayn.foldActivity", fold ? "1" : "0");
  callPort("foldsChanged"); // (web/features/transcript; web/core/ports.ts)
  const log = document.getElementById("log");
  if (!log) return;
  for (const d of log.querySelectorAll<HTMLDetailsElement & { __item?: { status: string }; __auto?: unknown }>("details.tool, details.reasoning")) {
    if (d.dataset.user) continue;
    if (d.classList.contains("tool")) { if (d.__item) d.open = toolOpen(d.__item.status, fold); } else d.open = thinkingShown(d.__auto, fold);
  }
}

/** Appearance `kind` (font, width, density) to `v` (an unknown one: nothing). */
export function setAppearance(kind: string, v: string): void {
  const c = appearanceChoice(kind, v);
  if (c === undefined) return;
  ui().setState((u) => ({ appearance: { ...u.appearance, [kind]: c } }));
  if (c === APPEARANCE[kind][0]) delete html().dataset[kind]; else html().dataset[kind] = c;
  write(`piayn.${kind}`, c);
  if (kind === "width") write("piayn.width.picked", "1");
}
