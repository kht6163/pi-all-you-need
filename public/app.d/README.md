# public/app.d: app.js fragments

`src/static.ts` serves `public/app.js` followed by every `*.js` file here (sorted by the bytes of the name, dot files
left out) as one script, `/assets/app.<hash>.js` (`assetBody`, `fragmentFiles`). The same holds for `public/css.d/`
(`*.css`, after `app.css`). With no fragments the asset is the file as is. (Stage 8.1g) `lib.js` is `web/lib` built
(`web/lib/index.ts`: `core.ts`, then one module per feature, each an `install(root)` adding to `PiaynLib`; it was
`public/lib.js` and `public/lib.d/`).
Between two script parts comes a newline (when the part lacks one) and a `;` line, so a fragment whose last statement
has no semicolon never runs into the next one's leading `(`, `[` or `` ` ``. A directory or a dangling link named like a
fragment is skipped.

A new feature can put its UI code in its own fragment (`app.d/<feature>.js`) instead of the middle of `app.js`, so two
branches that add features rarely edit the same lines. Rules (checked by `tests/fragments.test.ts`):

- A fragment is part of app.js's script: it shares its top-level scope and `"use strict"`, and may call any app.js
  function and read its variables from inside functions.
- No top-level name (function, `let`, `const`, `class`) declared twice across app.js and its fragments. To
  use a `PiaynLib` export that app.js already destructures, use that name; destructure only names nobody has yet.
- Load-time references across files only through function calls: top-level code of a fragment never reads another
  fragment's `let`/`const` (the order between fragments is by name; a read before the declaration throws).
  `tests/fragments.test.ts` "load order" (Stage 5.7a) finds such a read in the served order, also through the functions
  the top-level code calls (tests/helpers/load-order.ts); it does not see a function stored and called through
  something else (`App.x = ...`, a hook's handler an emit at load runs), so keep `App.*` definitions where they are.
- Boot runs after every fragment (app.js ends with `queueMicrotask(async () => { ... })`), so registrations made at a
  fragment's top level are in place before the first `/api/me`.
- To take part in what app.js's hub functions do, register on their hooks (Stage 3.0i) instead of editing them:
  `App.on("state", fn, order)` (`render(state)`, after the log is reconciled: `fn(state)`), `App.on("sessionOpen", fn,
  order)` (`openSession`, once the composer holds the new session's text: `fn(id)`), `App.on("relocalize", fn, order)` (a
  language switch: `fn()`), and since Stage 3.0p `App.on("sessionForget", fn, order)` (`forgetSession`, a session
  deleted, open or not: drop what the feature keeps for it, `fn(id)`) and `App.on("sessionClose", fn, order)` (right after,
  only when it was the open one: reset what showed it; `current` is already `null`, `fn(id)`), and since Stage 3.4b
  `App.on("settingsTab", fn, order)` (`selectTab`, and `catchUp` while settings is open: add to a built-in tab, `fn(tab)`;
  check `tab`), `App.on("sessionRow", fn, order)` (`sessionRow`, before the status mark: a mark of the feature's own,
  `fn(s, line, row)`) and `App.on("deleteConfirm", fn, order)` (`removeSession`, before the confirmation: `fn(s, add)`,
  `add(promise of () => [class, text])` adds a line, waited for at most 1.5 s; the other hooks: the comment over the
  hook list in app.js). One line at column 0
  each; the order is a number not yet taken in that hook, placed between
  the handlers it must follow and precede (`tests/hooks.test.ts` pins today's order; the feature's own test checks its
  registration with `hookFns`).
- An entry in one of the app's lists is a registration on its hook too (Stage 3.0o), one line at column 0 next to the
  feature's code, at a free order between the entries it must follow and precede (`tests/hooks.test.ts` pins today's
  order as a subsequence):
  - the Ctrl+K launcher: `App.on("launcher", (L) => L.act(t("<key>"), "<icon>", () => run(), { keys, keywords, detail }), order)`
    (`L.add(item)` for a session or project row). Asked each time the launcher opens, so a condition (`if (current)`)
    goes inside the handler.
  - the session menu (a row's ⋯) and the project header menu: `App.on("sessionMenu", (menu, s) => menu.item({ act:
    "<act>", icon: "<icon>", label: "<i18n key>", run: (s, row) => ... }), order)` (`headMenu`: `(menu, p)`, `run(p)`).
    `text` instead of `label` for a text worked out when it opens, `hidden` to keep it in the menu but not shown
    (in both menus the arrow keys and the first focus skip it),
    `cls: "danger"`, `refocus: false` when `run` places the focus itself; `menu.sep()` is a separator line. The menu is
    collected from the hook each time it opens (`web/core/menus.ts`; drawn by `web/features/menus`, Stage 8.5g); an `act` taken twice throws. A feature's test checks its line
    with `menuEntry(appSource(), "sessionMenu", "<act>")` (`tests/helpers/source.ts`).
  - the composer's send: `App.on("submit", ({ value, full }) => ..., order)` runs before the message path (`App.first`):
    return something truthy (the promise of what it does, or `true`) to take the text, so nothing after it runs and no
    message is sent; return a falsy value to leave it to the next handler. `value` is the box's text, `full` the same
    with its paste tokens put back. Slash commands are the handler at 100 (`submitCommand`, web/features/composer/commands.ts
    since Stage 8.7c); a handler for another prefix ("!cmd": web/features/shell, 60) takes a free number before it.
    Emptying the box, the draft and the history is the handler's to do (as `run` does through `clearText`).
- A new dialog, sheet, menu or popup is an overlay (Stage 3.0s): it registers once, on the line right after its close
  function, with the occasions that close it and its order in each:
  `App.overlay("<name>", { close: () => closeX(false), closeOn: { login: 45, hashchange: 15, "open:overlay": 5 } });`
  (one line at column 0; `close` is called with no arguments: the quiet close, no focus moved; it returns early when the
  overlay is not open). The places that close several overlays at once call `App.closeOverlays("<occasion>")`, which
  runs that occasion's closes by ascending order: `login` (`showLogin`, before the login form: every modal, sheet and
  popup; the 3.0p `overlaysClose` hook), `hashchange` (another route: what must not stay over it), `settings`
  (`showSettings`), and the openers' `open:<what>`: `open:menu` (the project chooser, the find bar: the session menu
  closes), `open:overlay` (the header, fork and resend menus, the viewer, Changes, a confirmation, the shortcuts list:
  the session and project menus close), `open:ctx-dialog`, `open:launcher`, `open:picker`, `open:settings`. A new
  opener calls `App.closeOverlays("open:overlay")` (or a new `open:<name>` that overlays then name; an occasion nobody
  registered for closes nothing). A name registered twice throws at load. Back and Esc are not occasions: the overlay's
  open calls `backStack.open("<key>", close)` and its close `backStack.close("<key>")` after the early return, as
  before. Its test checks the line with `overlayRegs` / `overlayNames` (`tests/helpers/source.ts`);
  `tests/ui-overlays.test.ts` pins today's occasions.
- A new kind of log row (an `item.type` the server sends) is an item type (Stage 3.0n), not a branch in `makeItem` /
  `fillItem`: define its `fill(n, item)` (fills the row and refills it when the item changes; set `n.className` and the
  children yourself, as the row node is reused) and, when the row is not a plain `<div>`, a `make(item, key, parent)`
  that builds it and fills it (`makeFoldCard` for a `<details>` card that keeps the user's toggle), then register it on
  the line right after the fill function: `App.itemType("<type>", { make: makeX, fill: fillX });` (`make` optional;
  one line at column 0). `fillItem` sets the entry marks (`data-eid`/`data-itype`) for every type first. A type
  registered twice throws at load; a type nobody registered shows as a note line (`fillNote`: its text). Its test
  checks the line with `itemTypeRegs` (`tests/helpers/source.ts`); `tests/ui-item-types.test.ts` pins today's types.
- A handler for a server-sent event (`event: <name>` on the app's streams) is a registration too (Stage 3.0r), not an
  `addEventListener` line where a stream opens: `App.onSse("<event>", (ev) => ..., { stream: "both", order: 60 });`
  (one line at column 0 next to the feature's code, both options written out). `stream` is `"session"` (an open
  session's stream, opened by `openSession`), `"list"` (the list's own feed, open while no session is: `hub.syncList`)
  or `"both"`; `fn(ev)` gets the event (`ev.data` is its text). Each stream takes the handlers registered when it
  opens (the SSE hub, `web/core/sse.ts`, Stage 8.5c), in order (ascending, a number not yet taken on that stream), so register at load. Today:
  `sessions` 10, `providers` 20, `title` 30 (both), `logout` 40 (one per stream: each closes its own), `gone` 50
  (session). A new event needs only this line (in the feature's fragment) and the server's `notify(data, "<event>")`. Its
  test checks the line with `sseFns(appSource(), "session", "<event>")`; `tests/ui-sse.test.ts` pins today's handlers.
- A panel that streams another session beside the open one (Stage 3.3d, D96: PiP, a preview) does not open its own
  EventSource and never calls `render` / `fillItem` with that state: it declares its kind once, `App.auxStream("<kind>",
  { state: (s, h) => ..., open, down, closed });` (one line at column 0), and opens with `App.openAux("<kind>", id)` ->
  handle (`h.close()` when the panel closes). At most 2 per tab (a third throws `code: "aux_full"`); `gone` / `logout`
  / the login form end it (`closed(h, why)`); hidden a minute, parked and reopened on show. Notes: `docs/aux-streams.md`.
- A settings tab of its own (Stage 3.1a): the name in lib's `SETTINGS_TABS` (`api.registerSettingsTab("<tab>")` in the
  feature's web/lib module: before general), its tab button and empty panel in index.html (`#st-tab-<tab>` /
  `#st-<tab>`, before general's; `tests/ui-providers.test.ts` checks the markup of every tab), its name
  `t("settings.<tab>")`, and its loader from the app.d fragment: `App.settingsPane("<tab>", { load: loadX });` (one
  line at column 0). `selectTab` runs `load()` each time the tab is selected and `catchUp` when the browser tab comes
  back; the launcher lists the tab by itself. A tab registered twice or missing from SETTINGS_TABS / index.html throws
  at load. Example: `app.d/extensions.js`.
- A slash command of its own (Stage 3.2b), two lines and no app.js edit:
  `api.registerCommand({ name: "<name>", args: true, session: true });` in the feature's web/lib module (the popup's
  entry: its description `t("cmd.<name>")`, with `args` its hint `t("cmd.<name>.args")`) and
  `App.command("<name>", async (arg, sid) => { ... });` in its app.d fragment (what it does; the first line at column
  0, the body may go on). `run(arg, sid)` gets the argument (`""` for none) and the open session's id; it returns
  nothing when done (the box empties), a function giving the text of why it did nothing (an info notice, the text
  stays), or throws when a request failed (`cmd.failed`). A name registered twice throws at load;
  `tests/ui-commands.test.ts` checks that every entry has exactly one runner and every runner an entry (the
  feature's test checks its line with `commandRunner(appSource(), "<name>")`).
- The source-check tests read the served bytes (`appSource()` in `tests/helpers/source.ts`), so they see fragments too.
