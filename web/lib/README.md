# web/lib: the page's helpers (`PiaynLib`)

Helpers without page side effects (Stage 8.1f–8.1g; `public/lib.js` and `public/lib.d/*.js` before). Nothing here
parses HTML: every node is built with createElement / createTextNode. `index.ts` installs `core.ts`, then every other
module in the byte order of its file name, on one object, and exports it (`PiaynLib`, default). The server builds
`index.ts` as a classic IIFE served in lib.js's place (`src/web-build.ts`; the vanilla page reads `window.PiaynLib` on
load); the React code imports it as ESM and gets the same object.

A module is one `install(root)` that adds to the object; a new one is one import line and one list line in
`index.ts`, in that order (`tests/web-lib.test.ts`). Exports go through `Object.assign(api, { … })`, the form
`tests/lib-exports.test.ts` reads (a name exported twice fails there).

`core.ts` (Stage 8.8c, D433) has its helpers at the top level, each name of PiaynLib also a named export
(`export function x`, `export const X`), and the module's `root` (the page; read at call time only). Its
`install(root)` at the end of the file sets that root and holds only the `Object.assign(api, { … })` lines, one per
section in the sections' order, then `root.PiaynLib = api` — so a caller that imports one helper does not keep the
rest (`tests/lib-exports.test.ts` checks both). The registries' own entries (`registerCommand` for plan / until /
schedule, `registerErrors`) stay next to their sections at the top level. The other modules still use the closure
form below.

The registries take entries through
`registerCommand`, `registerErrors`, `registerSettingsTab` and `registerShortcut`:

```ts
// <feature> (Stage …): what it is
export function install(root: any): void {
  const api = root.PiaynLib;
  const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
  /** … */
  function myHelper(x: any) { return t("my.key", { x }); }
  api.registerCommand({ name: "mine", args: true, session: true }); // its runner: App.command("mine", …) in app.d
  api.registerErrors({ my_code: "my.err.code" }); // only a code whose text is not its err.<code>
  Object.assign(api, { myHelper });
}
```

Strict TypeScript (`web/lib/tsconfig.json`); the types are wide for now (`any` where the old code had none). Tests load
it through `loadLib()` (`tests/helpers/source.ts`); `libSource()` is its source text, `runLibOn(root)`
(`tests/helpers/web-lib.ts`) runs a fresh copy on a root of its own.
