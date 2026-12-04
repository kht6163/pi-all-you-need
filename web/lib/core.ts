// piayn UI helpers without page side effects (served before app.js as web/lib's build; unit-tested under bun with a tiny
// fake DOM). Nothing here ever parses HTML: every node is built with createElement/createTextNode.
// (Stage 8.8c, D433) Every helper is a top-level declaration and a named export, so a caller that imports it alone lets
// the bundler leave the rest out. (Stage 8.9a, D437) The helpers are in web/lib/core-<topic>.ts by topic (each at most
// 600 lines, tests/line-cap.test.ts), the first screen's apart from the panes' (core-pane-*.ts: a chunk takes a module
// whole): import a name from the module that has it. This module keeps what they all share: the lib's window (root),
// the export object (api) and the i18n lookup (t). install(root) (called by web/lib/index.ts, tests only, before the
// other modules') sets root and root.PiaynLib; each core-*.ts's install then puts its names on it, as a feature's
// does. A new helper goes into the core-*.ts of its topic (or a module of its own, web/lib/<feature>.ts; see
// web/lib/README.md), never in a module that re-exports others.
/** The page (window; install's root, a test's own root under runLibOn): read at call time, never at load. */
let root: any = typeof window !== "undefined" ? window : globalThis;
/** What a feature module reads of its root (Stage 8.8f): the i18n runtime (its `t`) and, in install, PiaynLib. */
export type LibRoot = { PiaynI18n?: any; PiaynLib?: any };
/** The exports (globalThis.PiaynLib), filled by the installs. */
export const api: any = {};
/**
 * (Stage 8.8v, D433) What core reads late of other modules when they are there (mcp's mcpToolBadge, math's mathAt /
 * blockMath / renderKind): their installs put them on the export object; the page, which installs nothing
 * (web/core/lib-setup.ts), hands them in here.
 */
export function lateLib(o: Record<string, unknown>): void { Object.assign(api, o); }
// UI texts come from the i18n runtime (web/core/i18n.ts, window.PiaynI18n + public/i18n/*.js), looked up at call time so a language
// switch applies to everything built afterwards. Without the runtime (never in the page) a key shows as itself.
export const t = (key: string, params?: object): string => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
export const I18N = () => root.PiaynI18n;

/** Makes `r` the module's root, sets `r`.PiaynLib to the export object (core-*.ts and the feature modules add their names after) and returns it. Once per module copy. */
export function install(r: any): any {
  root = r;
  root.PiaynLib = api;
  return api;
}
