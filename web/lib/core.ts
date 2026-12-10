// piayn UI helpers without page side effects (served before app.js as web/lib's build; unit-tested under bun with a tiny
// fake DOM). Nothing here ever parses HTML: every node is built with createElement/createTextNode.
// (Stage 8.8c, D433) Every helper is a top-level declaration and a named export, so a caller that imports it alone lets
// the bundler leave the rest out. (Stage 8.9a, D437) The helpers are in web/lib/core-<topic>.ts by topic (names used
// together), the first screen's apart from what only panes use (core-pane*.ts: a chunk takes a module whole): import a
// name from the module that has it. This module keeps what they all share: the i18n lookup (t: web/core/i18n.ts's;
// I18N: the runtime, window.PiaynI18n) and the late names (api, lateLib). A new helper goes into the core-*.ts of its
// topic (or a module of its own, web/lib/<feature>.ts; see web/lib/README.md), never in a module that re-exports others.
// (Stage 11.4s) The install(root) that put every helper on one object (window.PiaynLib, lib.js's; web/lib/index.ts, the
// tests' only reader) is gone: tests take the modules' named exports too (tests/helpers/web-lib.ts libObject).
import { i18nApi } from "../core/globals.ts";
export { t } from "../core/i18n.ts";
/** The i18n runtime (window.PiaynI18n; undefined without one), read at call time. */
export const I18N = (): any => i18nApi();
/**
 * (Stage 8.8v, D433) What core reads late of other modules (mcp's mcpToolBadge, math's mathAt / blockMath /
 * renderKind): the page (web/core/lib-setup.ts) hands them in here, so core does not import those modules.
 */
export const api: any = {};
export function lateLib(o: Record<string, unknown>): void { Object.assign(api, o); }
