# web/lib: the page's helpers (`PiaynLib`)

Helpers without page side effects (Stage 8.1f–8.1g; `public/lib.js` and `public/lib.d/*.js` before). Nothing here
parses HTML: every node is built with createElement / createTextNode. `index.ts` installs `core.ts`, then every other
module in the byte order of its file name, on one object, and exports it (`PiaynLib`, default). The server builds
`index.ts` as a classic IIFE served in lib.js's place (`src/web-build.ts`; the vanilla page reads `window.PiaynLib` on
load); the React code imports it as ESM and gets the same object.

A module is one `install(root)` that adds to the object; a new one is one import line and one list line in
`index.ts`, in that order (`tests/web-lib.test.ts`). Exports go through `Object.assign(api, { … })`, the form
`tests/lib-exports.test.ts` reads (a name exported twice fails there).

`core.ts` (Stage 8.8c, D433; 8.9a, D437) holds what every helper shares: the module's `root` (the page; read at
call time only), the export object `api`, the i18n lookup `t` / `I18N` and `lateLib`. Its `install(root)` sets that
root and `root.PiaynLib = api`, nothing else. Core's helpers (each name of PiaynLib also a named export) are in
`core-<topic>.ts` by topic (Stage 8.9a: names used together in one module, and the first screen's share apart from
what only panes use): the first screen's in `core-tools` (tool cards, groups), `core-highlight`, `core-markdown`,
`core-paths` (paths in text, Changes rows), `core-sessions` (list, projects, titles, row status), `core-errors` (uploads,
`REQUEST_ERRORS`, `registerErrors`), `core-models` (model rows, settings routes), `core-composer` (mentions, `COMMANDS`,
plan / goal / schedule, drafts, pastes), `core-ui` (find, `layerStack`, hook registries, shortcuts); what only panes and
lazy chunks use in `core-pane.ts` and `core-pane-providers.ts` (`tests/web-build.test.ts` D432 fails when one is in the
first chunk: a chunk takes a module whole). (Stage 9.1h, D442) `core-highlight-langs.ts` (the grammars: language tables
and the lexer) is a lazy chunk too: `web/core/highlight.ts` imports it right after the first draw; until then
`core-highlight.ts` draws code plain and marks it (`data-hl-wait`), and the grammars' arrival paints it in place. Import a helper from the module that has it; no module
re-exports another's. Each core-*.ts has an install like a feature's (below). The registries' own entries
(`registerCommand` for plan / until / schedule, `registerErrors`) stay at the top level of their registry's module
(`core-composer`, `core-errors`), so they fill in the order they did.

The feature modules (Stage 8.8f, D433) have the same shape: helpers at the top level, each name of PiaynLib also a
named export; a helper of core or of another feature is a named import (`import { fmtClock } from "./core-sessions"`; no
import cycles: `runLibOn` refuses one). Their `install(root)` holds `const api = root.PiaynLib;`, `register();` and the
`Object.assign(api, { … })` lines. (Stage 8.8v) A module's registry calls are its `export function register()` (once
per module copy): its install calls it, and the page, which no longer loads `index.ts` (every part imports the helpers
it reads, so the bundle keeps only those), calls them all through `web/core/lib-setup.ts` in `index.ts`'s order, which
also hands core the names it reads late (`lateLib`: mcp's badge, math) — so the registries fill in install order, as
before (a top-level call would fill them in import order). `index.ts` is the tests' since. (Stage 8.8w2, D432) The
bundle's chunks take a module whole: a first-screen module (lib-setup, an eager store) that imports one name of X.ts puts
all of X.ts that any lazy chunk uses in the first chunk. So what the first screen takes of a module (its `register`, the
names eager code reads, and what those reach) is in `X-first.ts` (an install of its own, in `index.ts`'s byte order;
X.ts imports those names back and exports them, so lazy code imports from X.ts as before), and first-screen code
imports from `X-first.ts` (`tests/web-build.test.ts` D432 fails when X.ts is in the first chunk). A module that reads `root` (its `t` /
`I18N`) has core's `let root` and its install sets it. The registries take entries through `registerCommand`,
`registerErrors`, `registerSettingsTab` and `registerShortcut`:

```ts
// <feature> (Stage …): what it is
import { fmtClock } from "./core-sessions";
let root: any = typeof window !== "undefined" ? window : globalThis;
const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
/** … */
export function myHelper(x: any) { return t("my.key", { x, at: fmtClock(x.at) }); }

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  api.registerCommand({ name: "mine", args: true, session: true }); // its runner: App.command("mine", …) in app.d
  api.registerErrors({ my_code: "my.err.code" }); // only a code whose text is not its err.<code>
  Object.assign(api, { myHelper });
}
```

Strict TypeScript (`web/lib/tsconfig.json`); the types are wide for now (`any` where the old code had none). Tests load
it through `loadLib()` (`tests/helpers/source.ts`); `libSource()` is its source text, `runLibOn(root)`
(`tests/helpers/web-lib.ts`) runs a fresh copy on a root of its own.
