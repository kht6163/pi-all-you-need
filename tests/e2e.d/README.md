# tests/e2e.d: browser e2e step modules

`tests/e2e.test.ts` starts one headless Chrome and two stub servers and runs its own steps on them (the app's shared
flows, then the fragment registries). Since Stage 3.3b (D95) a feature's browser steps live here, one file per
feature, instead of in that file: the main file loads every module (`loadE2ESteps` in `tests/helpers/e2e.ts`) and runs
their steps after its own, before its last test (`no console errors`). A new feature adds a file here and touches no
shared line: not `tests/e2e.test.ts`, not its header comment, not another module.

Each step is its own bun test, named `<module>: <step name>`, with its own timeout, so a failing step fails only its
test and the later modules still run (each starts afresh). Without Chrome the main file registers one skip and loads no
module; `tests/helpers.test.ts` still loads every module and checks its shape, so a broken module fails there too.

## A module

`tests/e2e.d/<feature>.ts` (lowercase letters, digits and dashes; named after the feature, e.g. `teams.ts`, `pip.ts`,
`pr-watch.ts`). Its default export is the steps, in the order they run; `serverEnv` is optional.

```ts
// Stage 3.3x: <what the steps prove> (the module's own header comment)
import { expect } from "bun:test";
import { freshSession, layers, tr, type E2EStep } from "../helpers/e2e.ts";

/** Optional: env for the fragment server (merged with the other modules' in tests/e2e.test.ts' beforeAll). */
export const serverEnv = { PIAYN_SAMPLE_MS: "50" };

export default [
  {
    name: "sample (Stage 3.3x): the pill opens the list, Esc closes it",
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      // ...
      expect(page.errors).toEqual([]); // optional: blames this step for an error rather than the final check
    },
  },
] satisfies E2EStep[];
```

`ctx` (`E2ECtx`, filled before the first step runs; read it inside `run`, never at load):

| field | what |
|---|---|
| `page` | the one shared page (CDP: `eval`, `until`, `send`, `key`, `errors`) |
| `fragSrv` | the fragment server: a copy of `public/` with the `zz-e2e` fragments of the main file, the seeded `TEST_PROJECT`, every module's `serverEnv`; the page's origin there is in Korean |
| `srv` | the main server: the project made in the picker at `projDir` (a git repo by then); the page's origin there is in English |
| `tmp`, `projDir`, `sid` | the file's temp root, the main server's project folder and its first session |

Helpers in `tests/helpers/e2e.ts`: `freshSession(ctx, server?)`, `layers(n)`, `shown`, `listed`, `menuActs(id)`,
`headMenu(page)`, `submit(page, text)` (the composer), `tr(page, key, params?)` (`PiaynI18n.t` in the page),
`postFromPage(page, path, body)` (a POST that is meant to succeed), `E2E_STEP_MS`.

## Rules

Checked by `tests/helpers.test.ts` ("browser e2e step modules") unless marked *(by hand)*.

1. **Steps only.** A module calls no `test()` / `describe()` / `beforeAll()` (they would register outside the browser
   describe), imports only `expect` (and types) from `bun:test`, and does nothing at load: no servers (`startServer`,
   `spawnServe`, `freePort`), no `launchBrowser`, no `tmpHome`, no file writes, nothing that needs Chrome. It reads no
   `public/` file by its path (`appSource()` and friends). (File writes and Chrome-only imports: by hand.)
2. **Entry: each module's first step starts with `await freshSession(ctx)`** (or `freshSession(ctx, ctx.srv)`). It
   loads the server's app afresh, clicks New and returns the new session's id. A module never relies on where an
   earlier module left the page; steps inside one module may chain (they run in array order). `freshSession`
   guarantees only the core app: a step waits for a fragment's own visible sign (e.g. `#pip-btn`) before it uses it.
   Chained steps run as a module (`-t '<module>:'`); only a first or non-chaining step is expected to pass alone.
3. **Exit** *(by hand)*. A module need not close its overlays (the next module loads the page again). Restore a global
   it monkeypatched if a later step of the same module needs it. A server-wide setting it changes (an Extensions switch
   turned on, say) may stay only if it is harmless to the other modules: say so in the module's header comment.
4. **Server env.** A module that needs an env variable on the fragment server names it in `serverEnv` (strings only).
   All modules share one fragment server, so two modules may not give one key different values (the loader throws).
   Env for the main server, a new fragment or a third server is a change to `tests/e2e.test.ts` (rare; say why in the
   stage's log).
5. **"!" texts** *(by hand)*. The fragment server's `zz-e2e` submit handler takes every composer text that starts with
   `!` (nothing is sent): test `!` commands on `ctx.srv` (`freshSession(ctx, ctx.srv)`).
6. **Refusals from the test process** *(by hand)*. The final test fails on any console error, and a 4xx response the
   page receives is one. A request meant to fail goes `fetch(ctx.fragSrv.base + …)` from the test process, not from
   the page.
7. **Names and timeouts.** Step names are unique across all modules (the loader throws on a repeat). A step's
   `timeout` is an integer from 1000 to 120000 ms (default `E2E_STEP_MS`, 20000).
8. **Order.** Modules run in byte order of their file names; with rule 2 that order does not matter. A name the loader
   does not take (`Upper.ts`, `_draft.ts`) fails the shape test instead of being skipped quietly; `README.md` is the
   only other file here.
9. **POSTs from the test process carry an Origin** *(by hand)*. The server refuses a state-changing request without an
   `Origin` header (403 `origin required`, src/server.ts), and Bun's `fetch` sends none. Pass
   `headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }` (or `ctx.srv.base` for the main server),
   or use `client(base).post` from `tests/helpers/http.ts`, which adds both. From the page, `postFromPage` needs none (the
   browser adds the page's origin). Example: `pr-watch.ts`.
10. **A `serverEnv` executable is a committed fixture** *(by hand)*. The fragment server starts in the main file's
    `beforeAll`, before any step runs, and a module writes no file at load (rule 1), so a program the server should run
    (a fake `gh`, say) cannot be made by the module: commit it under `tests/fixtures/` with its executable bit
    (`git update-index --chmod=+x` when the file system does not keep it) and name it by an absolute path built from
    `import.meta.dir` (`join(import.meta.dir, "..", "fixtures", "fake-gh")`). A fake stands in for any program that
    would reach the network or read the developer's credentials (also point their config at a folder that does not
    exist, e.g. `GH_CONFIG_DIR`). Example: `pr-watch.ts`.
11. **A module that needs git makes its own project and removes it at the end** *(by hand)*. The fragment server's
    seeded project (`TEST_PROJECT`, `<home>/workspace`) is not a git repository, and the main server's project is the
    main file's own. A module that needs one (a branch, a remote, commits) makes a repository under `ctx.tmp` in a step
    (host git with a `HOME` of its own, `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1`, so the developer's
    `~/.gitconfig` is not read), adds it with `POST /api/projects` and makes its session there from the test process
    (rule 9). Its last step deletes that session and removes the project (`POST /api/projects/<id>/remove`), even when an
    earlier step failed (keep the ids in a module variable; return early when there are none), and turns off any switch
    it turned on: later modules click New in the fragment server's own project. Example: `pr-watch.ts`.
12. **A width change waits for the app's sign, not `innerWidth`** *(by hand)*. After `Emulation.setDeviceMetricsOverride`
    `innerWidth` is new at once, but the app's media query listeners run at the next rendering update (app.js `mobile`
    "change" closes the drawer). Wait for what the listener does (at 390 px: `#sidebar` inert), and measure a panel
    that slides in once `getAnimations()` on it is empty. Example: `teams.ts` (Stage 3.6c).

Run: `bun test tests/e2e.test.ts` (all modules; `CHROME_BIN=/path/to/chrome` when Chrome is not on PATH), and
`bun test tests/helpers.test.ts -t "e2e step modules"` for the shape alone.
