# web/lib: the page's helpers

Helpers without page side effects (Stage 8.1f–8.1g; `public/lib.js` and `public/lib.d/*.js` before). Nothing here
parses HTML: every node is built with createElement / createTextNode. Every helper is a top-level declaration and a
named export (Stage 8.8c–8.8f, D433): a caller imports it from the module that has it, and the bundle keeps only what
the page uses. (Stage 11.4s) The old one-object form (`install(root)` per module, `index.ts` putting every helper on
`window.PiaynLib`) is gone; the e2e's `window.PiaynLib` is `web/core/test-window-late.ts`'s, the names its steps read.

`core.ts` (Stage 8.8c, D433; 8.9a, D437) holds what every helper shares: the i18n lookup `t` (`web/core/i18n.ts`'s)
and `I18N()` (the runtime, `window.PiaynI18n`, read at call time) and `api` / `lateLib` (the names core reads late,
handed in by `web/core/lib-setup.ts`). Core's helpers are in
`core-<topic>.ts` by topic (Stage 8.9a: names used together in one module, and the first screen's share apart from
what only panes use): the first screen's in `core-tools` (tool cards, groups), `core-highlight`, `core-markdown`,
`core-paths` (paths in text, Changes rows), `core-sessions` (list, projects, titles, row status), `core-errors` (uploads,
`REQUEST_ERRORS`, `registerErrors`), `core-models` (model rows, settings routes), `core-composer` (mentions, `COMMANDS`,
plan / goal / schedule, drafts, pastes), `core-ui` (find, `layerStack`, hook registries, shortcuts); what only panes and
lazy chunks use in `core-pane.ts` and `core-pane-providers.ts` (`tests/web-build.test.ts` D432 fails when one is in the
first chunk: a chunk takes a module whole). (Stage 9.1h, D442) `core-highlight-langs.ts` (the grammars: language tables
and the lexer) is a lazy chunk too: `web/core/highlight.ts` imports it right after the first draw; until then
`core-highlight.ts` draws code plain and marks it (`data-hl-wait`), and the grammars' arrival paints it in place. Import a helper from the module that has it; no module
re-exports another's. The registries' own entries
(`registerCommand` for plan / until / schedule, `registerErrors`) stay at the top level of their registry's module
(`core-composer`, `core-errors`), so they fill in the order they did.

The feature modules (Stage 8.8f, D433) have the same shape: helpers at the top level, each a named export; a helper of
core or of another feature is a named import (`import { fmtClock } from "./core-sessions"`; no import cycles). (Stage
8.8v) A module's registry calls are its `export function register()` (once per module copy): the page calls them all
through `web/core/lib-setup.ts` in the byte order of the modules' file names, which also hands core the names it reads
late (`lateLib`: mcp's badge, math) — so the registries fill in that order (a top-level call would fill them in import
order). (Stage 8.8w2, D432) The bundle's chunks take a module whole: a first-screen module (lib-setup, an eager store)
that imports one name of X.ts puts all of X.ts that any lazy chunk uses in the first chunk. So what the first screen
takes of a module (its `register`, the names eager code reads, and what those reach) is in `X-first.ts` (X.ts imports
those names back and exports them, so lazy code imports from X.ts as before), and first-screen code imports from
`X-first.ts` (`tests/web-build.test.ts` D432 fails when X.ts is in the first chunk). The registries take entries through
`registerCommand`, `registerErrors`, `registerSettingsTab` and `registerShortcut`:

```ts
// <feature> (Stage …): what it is
import { t } from "./core";
import { registerCommand } from "./core-composer";
import { registerErrors } from "./core-errors";
import { fmtClock } from "./core-sessions";
/** … */
export function myHelper(x: any) { return t("my.key", { x, at: fmtClock(x.at) }); }

/** What this module registers in core's registries (once per module copy): the page calls it (web/core/lib-setup.ts). */
export function register(): void {
  registerCommand({ name: "mine", args: true, session: true }); // its runner: command("mine", …) in web/features/<f>
  registerErrors({ my_code: "my.err.code" }); // only a code whose text is not its err.<code>
}
```

Strict TypeScript (`web/lib/tsconfig.json`); the types are wide for now (`any` where the old code had none). Tests
import a helper from its module, or take `libObject()` (`tests/helpers/web-lib.ts`: every module's named exports on one
object, after lib-setup's registrations; `loadLib()` in `tests/helpers/source.ts` is the same object); `libSource()` is
web/lib's source text.
