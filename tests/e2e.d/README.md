# tests/e2e.d: browser e2e step modules

`tests/e2e.test.ts` starts one headless Chrome and two stub servers and runs its own steps on them (the app's shared
flows, then the fragment registries). Since Stage 3.3b (D95) a feature's browser steps live here, one file per
feature, instead of in that file. Since Stage 4.6g the modules run in the module files `tests/e2e-1.test.ts` ..
`tests/e2e-<E2E_FILES>.test.ts` (`tests/helpers/e2e-suite.ts`, `E2E_FILES` = 3), which `bun run test` runs side by
side: each loads every module (`loadE2ESteps` in `tests/helpers/e2e.ts`), starts its own Chrome and two stub servers,
runs its share of the modules (`e2eShare`: in byte order of the file names, every third from its own place) and ends
with its own `no console errors`. A new feature adds a file here and touches no shared line: not the e2e test files,
not their header comments, not another module; it lands in a module file by its name.

Each step is its own bun test, named `<module>: <step name>`, with its own timeout, so a failing step fails only its
test and the later modules still run (each starts afresh). (Stage 4.8b) `runStep` (`tests/helpers/e2e.ts`) ends a step
at its own timeout (bun's is `E2E_RECOVER_MS` later) and then refuses its late page calls, prints the page's and the
servers' state (times, latencies, running and limit-waiting sessions, the servers' event-loop stalls from
`tests/helpers/lag-probe.ts`, a crashed renderer or a dialog), undoes the step's device and touch emulation (Stage
6.2s: its own finally is one of those late calls; the module's next steps would start at a phone's size), and before
the next module's first step
`recoverAfterFailure` stops every run still going on both servers, drops the limit gates and resets the page (no device
or touch emulation, no paused requests, `about:blank`): what one module left cannot fail the next. (Stage 4.8f) A page
error fails the step it came in (`runStep` checks `page.errors` at every step's end, so one that comes late lands on
the step under way) and is then taken out of `page.errors` (`takeErrors`, kept in `reportedErrors`), as are those that
came during a failure's recovery: reported once, it does not fail every later step that checks `page.errors`. (Stage
11.4k) So a step does not end with `expect(page.errors).toEqual([])`: runStep's check is that one. Without Chrome each e2e file registers one skip and runs no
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
      expect(page.errors).toEqual([]); // only in a step's middle ("no error up to here"): runStep checks at its end
      // ...
    },
  },
] satisfies E2EStep[];
```

`ctx` (`E2ECtx`, filled before the first step runs; read it inside `run`, never at load):

| field | what |
|---|---|
| `page` | the module file's one shared page (CDP: `eval`, `until`, `send`, `key`, `errors`) |
| `fragSrv` | the fragment server: its web build has the test feature folder `tests/fixtures/web-feature` in it (`E2E_FEATURE_ENV`: `PIAYN_WEB_EXTRA`, Stage 8.8b), the seeded `TEST_PROJECT`, every module's `serverEnv`; the page's origin there is in Korean |
| `srv` | the main server: the seeded `TEST_PROJECT` at `projDir` (not a git repository), no fragments; the page's origin there is in Korean |
| `tmp`, `projDir`, `sid` | the file's temp root, the main server's project folder and a session made there over HTTP |

Helpers in `tests/helpers/e2e.ts`: `freshSession(ctx, server?)`, `layers(n)`, `shown`, `listed`, `menuActs(id)`,
`headMenu(page)`, `submit(page, text)` (the composer: since Stage 9.3c it first waits for `!__piayn.sending`, the page's
last send answered — while a POST /messages is on its way the composer takes no other message; a step that means to
send while one is on its way calls `requestSubmit` itself), `tr(page, key, params?)` (`PiaynI18n.t` in the page),
`postFromPage(page, path, body)` (a POST that is meant to succeed), `viewport(page, size | null, { until? })` (rule 12),
`leave(page, url?)` (rule 14), `E2E_STEP_MS`.

## Rules

Checked by `tests/helpers.test.ts` ("browser e2e step modules") unless marked *(by hand)*.

1. **Steps only.** A module calls no `test()` / `describe()` / `beforeAll()` (they would register outside the browser
   describe), imports only `expect` (and types) from `bun:test`, and does nothing at load: no servers (`startServer`,
   `spawnServe`, `freePort`), no `launchBrowser`, no `tmpHome`, no file writes, nothing that needs Chrome. It reads no
   `public/` file by its path (`publicSource()` and friends). (File writes and Chrome-only imports: by hand.)
2. **Entry: each module's first step starts with `await freshSession(ctx)`** (or `freshSession(ctx, ctx.srv)`). It
   loads the server's app afresh, clicks New and returns the new session's id. A module never relies on where an
   earlier module left the page; steps inside one module may chain (they run in array order). `freshSession`
   guarantees only the core app: a step waits for a fragment's own visible sign (e.g. `#pip-btn`) before it uses it.
   Chained steps run as a module (`-t '<module>:'`); only a first or non-chaining step is expected to pass alone.
   (Stage 10.6az) A later step may start with `newSession(ctx)` (freshSession's end: New clicked, no load) in place of
   freshSession when a new document costs it more than it proves, only after a step of the module that passed and
   with freshSession otherwise (`tests/e2e.d/pip.ts` nextSession: its lazy panel drawn again each load). (Stage 11.4l)
   `laterSession(ctx, server?)` does that choice for any later step (runStep keeps whether the step before, of the same
   module, passed): a later step starts with it unless the load is what it checks or what it needs (a file the page
   reads only at its load, state an earlier step left in the document — say so where it keeps freshSession).
3. **Exit** *(by hand)*. A module need not close its overlays (the next module loads the page again). Restore a global
   it monkeypatched if a later step of the same module needs it. A server-wide setting it changes (an Extensions switch
   turned on, say) may stay only if it is harmless to the other modules: say so in the module's header comment.
4. **Server env.** A module that needs an env variable on the fragment server names it in `serverEnv` (strings only).
   Every module file's fragment server gets every module's `serverEnv` (as when they shared one server), so two modules
   may not give one key different values (the loader throws). Env for the main server, a new fragment or a third server
   is a change to `tests/helpers/e2e-suite.ts` (rare; say why in the stage's log).
5. **"!" texts** *(by hand)*. The fragment server's test feature's submit handler takes every composer text that starts with
   `!` (nothing is sent): test `!` commands on `ctx.srv` (`freshSession(ctx, ctx.srv)`).
6. **Refusals from the test process** *(by hand)*. The final test fails on any console error, and a 4xx response the
   page receives is one. A request meant to fail goes `fetch(ctx.fragSrv.base + …)` from the test process, not from
   the page.
7. **Names and timeouts.** Step names are unique across all modules (the loader throws on a repeat). A step's
   `timeout` is an integer from 1000 to 120000 ms (default `E2E_STEP_MS`, 20000).
8. **Order.** Modules are spread over the module files by the byte order of their file names and run in that order in
   each; with rule 2 neither the order nor the file matters (a new module moves later ones to another file). A name
   the loader does not take (`Upper.ts`, `_draft.ts`) fails the shape test instead of being skipped quietly;
   `README.md` is the only other file here.
9. **POSTs from the test process carry an Origin** *(by hand)*. The server refuses a state-changing request without an
   `Origin` header (403 `origin required`, src/server.ts), and Bun's `fetch` sends none. Pass
   `headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }` (or `ctx.srv.base` for the main server),
   or use `client(base).post` from `tests/helpers/http.ts`, which adds both. From the page, `postFromPage` needs none (the
   browser adds the page's origin). Example: `pr-watch.ts`.
10. **A `serverEnv` executable is a committed fixture** *(by hand)*. The fragment server starts in the module file's
    `beforeAll`, before any step runs, and a module writes no file at load (rule 1), so a program the server should run
    (a fake `gh`, say) cannot be made by the module: commit it under `tests/fixtures/` with its executable bit
    (`git update-index --chmod=+x` when the file system does not keep it) and name it by an absolute path built from
    `import.meta.dir` (`join(import.meta.dir, "..", "fixtures", "fake-gh")`). A fake stands in for any program that
    would reach the network or read the developer's credentials (also point their config at a folder that does not
    exist, e.g. `GH_CONFIG_DIR`). Example: `pr-watch.ts`.
11. **A module that needs git makes its own project and removes it at the end** *(by hand)*. The fragment server's
    seeded project (`TEST_PROJECT`, `<home>/workspace`) is not a git repository, nor is the main server's. A module that needs one (a branch, a remote, commits) makes a repository under `ctx.tmp` in a step
    (host git with a `HOME` of its own, `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1`, so the developer's
    `~/.gitconfig` is not read), adds it with `POST /api/projects` and makes its session there from the test process
    (rule 9). Its last step deletes that session and removes the project (`POST /api/projects/<id>/remove`), even when an
    earlier step failed (keep the ids in a module variable; return early when there are none), and turns off any switch
    it turned on: later modules click New in the fragment server's own project. Example: `pr-watch.ts`. Before the
    removal the page's requests for those sessions are answered: the page is on a session elsewhere and
    `changeLooks.size === 0` (a session opening counts its changes with git in its folder, and the page opens the list's
    first row on its own once its session goes; removing the project kills that git: 404 or 409, a console error).
    Examples: `pr-comment.ts` (Stage 6.6l), `worktree-later.ts` (Stage 6.9o). A session the page has open whose run
    just ended: first `seenSettled(server, sid)` (tests/helpers/e2e.ts) while it is still open — the page POSTs /seen
    for that run end, and a delete landing before it answers 404, a console error. Examples: `pr-comment.ts`,
    `ssh.ts`, `mcp-remote.ts` (Stage 12.3i, 12.3u).
12. **A size change goes through `viewport(page, size)`** (`null`: the window's own size again; Stage 5.9a).
    After `Emulation.setDeviceMetricsOverride` `innerWidth` is new at once, but the resize event and the app's media
    query listeners (app.js `mobile` "change" closes the drawer and the menus) run at the next rendering update, which
    headless Chrome delays by 1.3-1.6 s after a tab's first phone emulation: `viewport()` waits for the resize at the
    new size and two frames after it (then its `until`), in the step's `finally` too. A module never sends the two
    Emulation commands itself (`incoming.ts` still does, with its own wait: Stage 5.8c). Measure a panel that slides
    in once `getAnimations()` on it is empty. Example: `teams.ts` (Stage 3.6c).
13. **A request held back with DevTools goes through `holdRequests`** *(by hand)*. `holdRequests(page, pattern)`
    (`tests/helpers/browser.ts`) turns the Fetch domain on; wait for `hold.paused()` before judging what the page shows
    without the request, and let it go with `hold.release()` (it continues each paused request by its id, then turns
    Fetch off). Never a bare `Fetch.disable` for it: a request that has started but that Chrome has not paused yet hangs
    for good when the domain goes off (Stage 4.8c: device-cache's stream under load). Example: `device-cache.ts`.
14. **The page leaves its document through `leave(page, url?)`** (Stage 5.9b). Chrome fetches the web app manifest
    after every load, and a reload or a navigation while that fetch is under way cuts it: "Manifest: Line: 1, column:
    1, Syntax error." when its answer had reached the page (Stage 5.8e, lang-load). `leave()` waits for that fetch
    (`manifestFetched`), reloads (or goes to `url`) and returns once the new document has committed; `freshSession`
    waits for it too. A module never sends `Page.reload` or `Page.navigate` itself; a change of the hash alone is
    `location.hash = ...` in the page (it loads nothing).
15. **The OS's media settings go through `osMedia(page, features?)`** (Stage 10.6n). Headless Chrome takes reduced
    motion, reduced transparency, contrast and forced colors from the OS (GitHub's mac runner has Reduce motion and
    Reduce transparency on: the glass was opaque, the rings stood still). The suite fixes them at `OS_MEDIA`
    (no preference); a step that needs another value calls `osMedia(page, [{ name, value }])` and `osMedia(page)` in its
    `finally` (back to `OS_MEDIA`, not the OS's: `Emulation.setEmulatedMedia`'s `features: []` is never sent). A chord
    with the app's modifier uses `MOD` (⌘ on a Mac, Ctrl elsewhere; `OTHER_MOD` the other), and a key's
    `nativeVirtualKeyCode` (a Windows code) is not sent on macOS (`tests/helpers/browser.ts` drops it there).

Run: `bun test --parallel tests/e2e` (the main file and the module files side by side, about 30 s;
`CHROME_BIN=/path/to/chrome` when Chrome is not on PATH), `bun test tests/e2e -t '<module>:'` for one module (only the
file that has it starts Chrome; the others' tests are filtered out), and
`bun test tests/helpers.test.ts -t "e2e step modules"` for the shape alone.
