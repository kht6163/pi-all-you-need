// Stage 3.0i: the UI hooks. lib.js hookRegistry runs; app.js's hub functions only emit, and every handler is a one-line
// top-level App.on(...) next to its feature, whose run order (by order number) is pinned here: the order the hub
// functions called them in before the hooks. The lists are checked as ordered subsequences, so a later feature that
// registers a handler (at a free number between the ones it must follow and precede) does not touch this file: its own
// test checks its registration. (Stage 8.9b) The lists are the hub's at run time (tests/helpers/web-registries.ts). Stage 3.0o added the lists' hooks (launcher, the
// menus, submit), Stage 3.0p the session's end (sessionForget, sessionClose); the login form's overlaysClose (3.0p) became
// the overlay registry's "login" occasion in Stage 3.0s (tests/ui-overlays.test.ts). (Stage 8.8k, D431) The hub's lists
// themselves - every hook name declared, no number twice, the menus' and the launcher's entries in order - are read at
// runtime by tests/web-registries.test.ts (the page loaded in happy-dom), not from source lines.
import { describe, expect, test } from "bun:test";
import { aliasOf, fnNode, paramsOf } from "./helpers/fn-ast.ts";
import { headSource, loadLib, missingFrom } from "./helpers/source.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

const { hookRegistry } = loadLib();

describe("hookRegistry", () => {
  test("runs by order, not by registration; equal orders in registration order; the default order is 50", () => {
    const h = hookRegistry(["a"]), seen: string[] = [];
    h.on("a", () => seen.push("30"), 30);
    h.on("a", () => seen.push("10"), 10);
    h.on("a", () => seen.push("50"));
    h.on("a", () => seen.push("30b"), 30);
    h.on("a", () => seen.push("5"), 5);
    h.emit("a");
    expect(seen).toEqual(["5", "10", "30", "30b", "50"]);
    expect(h.orders("a")).toEqual([5, 10, 30, 30, 50]);
  });

  test("passes the arguments; a nested emit runs; a handler added during an emit runs from the next one", () => {
    const h = hookRegistry(["a", "b"]), seen: unknown[] = [];
    h.on("b", (x: unknown) => seen.push(["b", x]), 10);
    h.on("a", (x: unknown, y: unknown) => { seen.push(["a", x, y]); h.emit("b", x); h.on("a", () => seen.push("late"), 99); }, 10);
    h.emit("a", 1, 2);
    expect(seen).toEqual([["a", 1, 2], ["b", 1]]);
    seen.length = 0;
    h.emit("b", 3);
    expect(seen).toEqual([["b", 3]]);
  });

  test("a throwing handler stops the rest (as one function body did); unknown names, non-functions and bad orders throw", () => {
    const h = hookRegistry(["a"]), seen: number[] = [];
    h.on("a", () => seen.push(1), 1);
    h.on("a", () => { throw new Error("boom"); }, 2);
    h.on("a", () => seen.push(3), 3);
    expect(() => h.emit("a")).toThrow("boom");
    expect(seen).toEqual([1]);
    expect(() => h.on("nope", () => {})).toThrow("unknown hook: nope");
    expect(() => h.emit("nope")).toThrow("unknown hook: nope");
    expect(() => h.on("a", null)).toThrow("not a function");
    expect(() => h.on("a", () => {}, NaN)).toThrow("order must be a number");
    expect(() => h.on("a", () => {}, "1" as any)).toThrow("order must be a number");
  });

  test("first (Stage 3.0o): runs in order until a handler returns something truthy, returns it (not awaited); the rest do not run", () => {
    const h = hookRegistry(["a"]), seen: string[] = [];
    expect(h.first("a", 1)).toBeUndefined(); // no handler
    h.on("a", (x: string) => { seen.push(`20:${x}`); return x === "take" && Promise.resolve("took"); }, 20);
    h.on("a", (x: string) => { seen.push(`10:${x}`); return x === "ten" ? 10 : 0; }, 10);
    h.on("a", (x: string) => { seen.push(`30:${x}`); return ""; }, 30);
    expect(h.first("a", "msg")).toBeUndefined(); // none took it: every handler ran
    expect(seen).toEqual(["10:msg", "20:msg", "30:msg"]);
    seen.length = 0;
    const p = h.first("a", "take");
    expect(p).toBeInstanceOf(Promise);
    expect(seen).toEqual(["10:take", "20:take"]); // 30 never ran
    seen.length = 0;
    expect(h.first("a", "ten")).toBe(10);
    expect(seen).toEqual(["10:ten"]);
    h.on("a", () => { throw new Error("boom"); }, 5);
    expect(() => h.first("a", "x")).toThrow("boom");
    expect(() => h.first("nope")).toThrow("unknown hook: nope");
  });
});

// (Stage 8.9b, D439) the page's handlers as the hub holds them at run time (tests/helpers/web-registries.ts: the page
// loaded in happy-dom), not app.js's source lines: a page handler is named by its function's name or its text, a
// feature's by its file. What the hub functions do around the emit is run in tests/web-page-sessions.test.ts (drawState,
// syncBusy, forgetSession, renderSessions), tests/web-session.test.ts (open's order), tests/web-page-app.test.ts (render).
describe("the page's registrations (at run time)", () => {
  const reg = pageRegistries();
  const whos = (hook: string) => (reg.hooks[hook] ?? []).map((h) => h.who);

  test("relocalize: the handlers run in the old body's order", () => {
    // (relocalize only emits, on every language change: tests/web-page-app.test.ts "__piayn.render's setter …" runs its
    // 100; the e2e language step (tests/e2e.test.ts ko -> en) the rest)
    expect(missingFrom(whos("relocalize"), [
      // (syncLangPickers 10, renderConfirm 190, the login error 260: React since Stage 8.7i, web/features/frame — drawn in the language shown)
      // (syncSideView 20: the sidebar's view tabs follow the language themselves, web/features/sidebar, Stage 8.5d)
      // (the status word 40: web/features/topbar says it in the page's language, Stage 8.7j)
      // (hideEscHint 50: the hint follows the composer's store, web/core/composer.ts, Stage 8.7a)
      "() => { if (M().s.lastMe) applyMe(M().s.lastMe); }",
      "renderSessions",
      // (the header's "New session" 80: web/features/topbar, Stage 8.7j)
      // (the attachment chips 90: web/features/composer, Stage 8.7b)
      "() => { if (P.current && P.lastState) render(P.lastState); }",
      "syncComposer",
      // (Settings > Providers' card 120 and the limits card 252: web/features/providers and limits since Stage 8.7h)
      "syncReady", // (was relocalizeProviders, which only called it: web/core/page/me.ts since Stage 8.8i)
      // (the restart card's line: web/features/general since Stage 8.7g, drawn in the language shown)
      // (the context dialog 200 and panel 291: web/features/ctx, Stage 8.7e, useT)
      // (the @ popup 240: web/features/composer, Stage 8.7b)
      // (the / popup 250: web/features/composer, Stage 8.7c)
      // (the notice line 270: web/features/composer draws it again in the new language, Stage 8.7a)
    ])).toEqual([]);
  });

  test("state: the handlers run in the old body's order", () => {
    // (render reconciles the log, then emits; a cached state stops after the log: tests/web-page-sessions.test.ts
    // "drawState …"; render is the binding a test double replaces: tests/web-page-app.test.ts "__piayn.render's setter …")
    expect(missingFrom(whos("state"), [
      // (syncForked 20: the lineage line, web/features/fork/Lineage.tsx since Stage 8.6i: the stores)
      // (syncDayTimer 30: web/features/transcript/Transcript.tsx useNewDay since Stage 8.6k, tests/web-transcript.test.tsx)
      "syncHeader",
      "(state) => setView(!state.items.length && !working(state))", // (was setView(items.length === 0): no item, no working row)
      // (syncOwnRow 90: web/features/sidebar/marks.ts since Stage 8.5f, the same list: tests/web-sidebar.test.tsx)
      "syncBusy", // (busy before what reads it: tests/web-page-sessions.test.ts "syncBusy and setView …")
      // (the meter 120 and the instructions chip 130: the session store, web/features/ctx, Stage 8.7e; watchCompaction
      // 160 is its onState line)
      "(state) => TOPBAR.tip(state)", // (the title's tooltip: web/core/topbar.ts, Stage 8.7j)
      // (syncComposer 180: Send and Stop follow the session store, web/features/composer, Stage 8.7a)
    ])).toEqual([]);
  });

  test("sessionOpen: the handlers run in the old order", () => {
    // (Stage 8.6a, D424: openSession's order is web/core/session.ts open's — park, sid, emit, focus, stream:
    // tests/web-session.test.ts "the order: notAPage, …"; the park: tests/web-composer.test.tsx)
    expect(missingFrom(whos("sessionOpen"), [
      // (closeMention 10 and the @ file lists 30: web/features/composer/mentions.ts onOpen 10, Stage 8.7b; closeCommands 20 there too, 8.7c)
      "syncHash",
      // (markOpenRow 60: the list's rows read the open session from the store, web/features/sidebar, Stage 8.5d)
      // (syncRowStates 70: web/features/sidebar/marks.ts since Stage 8.5f)
      "() => { hub.session?.close(); SESSION.opening(); }", // (8.6a: the state and queue, web/core/session.ts)
      "() => hub.sessionOpened()",
      // (renderAttachments 100: the chips follow the session store's id, web/core/attachments.ts, Stage 8.7b)
      "resetEarlier", // (the log itself: one per open session, web/features/transcript, Stage 8.6d)
      "() => { P.liveSeen = undefined; }", // (the working row's tick: React, Stage 8.6f)
      "() => { P.stick = true; setView(true); }",
      // (the meter 160 and the instructions chip 170: the session store, web/features/ctx, Stage 8.7e)
      "refreshSessionModel",
    ])).toEqual([]);
  });

  // (launcher and sessionMenu / headMenu entries in their old order, one numbering for app.js and React, rename's
  // refocus false: tests/web-registries.test.ts at runtime since Stage 8.8k; the menus' host: tests/web-menus.test.tsx;
  // a row's ⋯ opening the session menu: the e2e core-menus and push steps)
  // (submit, Stage 3.0o: the composer asks the handlers first, slash commands are one: tests/web-composer.test.tsx "a
  // refused send keeps the words …; a submit hook that took the text ends it", tests/web-commands.test.tsx)

  test("sessionForget / sessionClose (Stage 3.0p): the handlers run in the old body's order; current is cleared first, the list's feed last", () => {
    // (forgetSession emits sessionForget for any, sessionClose for the open one: tests/web-page-sessions.test.ts "forgetSession: …")
    expect(missingFrom(whos("sessionForget"), [
      "(id) => LIST.forget(id)", // (Stage 8.5a, D421: the lists, its own title and the left-out mark, web/core/list.ts)
      "(id) => ATTS.forget(id)", // (Stage 8.7b: its uploads and kept references, web/core/attachments.ts)
      "(id) => COMPOSER.dropDraft(id)", // (Stage 8.7a: its text, parked or stored, web/core/composer.ts)
      "(id) => COMPOSER.forgetPastes(id)",
    ])).toEqual([]);
    const close = [
      // (Stage 8.6a: current and lastState, web/core/session.ts; Stage 10.6at: the person's home unless forgetSession's)
      "() => { hub.closeSession(); SESSION.closed(); P.shownFor = null; S.sessionClosed(); }",
      "syncHash",
      "() => SESSION.idle()", // (busy, compacting, queuedCount)
      // (hideEscHint 40: the session store's id, web/core/composer.ts, Stage 8.7a)
      '() => setStatus("status.idle", false)',
      // (renderAttachments 60: the session store's id, Stage 8.7b)
      // (the header's title 70: syncHeader with none open says "New session", web/core/topbar.ts, Stage 8.7j)
      "() => resetEarlier(null)",
      "() => { P.liveSeen = undefined; }", // (the working row's tick: React, Stage 8.6f)
      // (the meter 120 and the instructions chip 130: the session store, web/features/ctx, Stage 8.7e)
      "() => setView(true)",
      "renderSessions",
      "() => hub.syncList()",
    ];
    expect(missingFrom(whos("sessionClose"), close)).toEqual([]);
    // current is cleared first (syncHash, renderSessions and the hub's syncList read it); the list's feed opens last
    expect([whos("sessionClose")[0], whos("sessionClose").at(-1)]).toEqual([close[0], close.at(-1)]);
  });

  test("a handler named by itself takes the hook's arguments as its own: only one whose parameters match them", () => {
    // state handlers get (state), sessionOpen ones (id), relocalize ones nothing, launcher ones (L), the menus' (menu, s)
    // / (menu, p), submit ones ({ value, full }), sessionForget / sessionClose ones (id), settingsTab ones (tab),
    // sessionRow ones (s, line, row), deleteConfirm ones (s, add) (Stage 3.4b): a named function must take that (or a
    // prefix of it) or none. Every declared hook is listed, so a new one gets its parameters here too. (Stage 8.9b) The
    // function is found by the parser in web/core/page/*.ts, or, taken renamed from the composer or the models
    // (`sync: syncComposer`), in web/core/composer.ts / models.ts.
    const page = ["sessions", "me", "composer", "commands", "lent", "app"].map((f) => `web/core/page/${f}.ts`), core = ["web/core/composer.ts", "web/core/models.ts"];
    const find = (files: string[], name: string) => { for (const f of files) { try { return fnNode(f, name); } catch {} } return undefined; };
    const params = (name: string) => {
      const alias = page.map((f) => aliasOf(f, name)).find(Boolean);
      const fn = alias ? find(core, alias) : find([...page, ...core], name);
      if (!fn) throw new Error(`no function ${name}`);
      return paramsOf(fn);
    };
    const ok: Record<string, string[]> = {
      state: ["", "state"], sessionOpen: ["", "id", "sid"], relocalize: [""], launcher: ["", "L"],
      sessionMenu: ["", "menu", "menu, s"], headMenu: ["", "menu", "menu, p"], submit: ["", "{ value }", "{ value, full }"],
      sessionForget: ["", "id", "sid"], sessionClose: ["", "id", "sid"],
      toolCard: ["", "n", "n, item", "n, item, body"], // (Stage 3.2f)
      userCard: ["", "n", "n, item"], // (Stage 3.3i)
      settingsTab: ["", "tab"], // (Stage 3.4b)
      sessionRow: ["", "s", "s, line", "s, line, row"], // (Stage 3.4b; line: the row's slot part since Stage 8.5d)
      deleteConfirm: ["", "s", "s, add"], // (Stage 3.4b)
      // (modelChip, Stage 3.6i: gone with app.d/think-chip.js — both chips are web/features/model-chip since Stage 8.7d)
      sessionFilter: [""], sessionCreated: ["", "id", "sid"], // (Stage 3.8h)
      mentionItems: ["", "{ sid, m }"], // (Stage 3.9l)
      extCard: ["", "row", "row, card"], // (Stage 3.9v)
      fileViewer: ["", "v", "v, head"], // (Stage 4.0b)
      composeText: ["", "x"], // (Stage 4.1h)
      notAPage: ["", "id", "id, state"], // (Stage 4.7z)
      quoteOffer: ["", "row", "row, passage"], // (Stage 5.0u)
      quoteStrips: ["", "row", "row, sid", "row, sid, count"], // (Stage 5.6n)
    };
    expect(Object.keys(ok).sort()).toEqual([...reg.declared].sort());
    let named = 0;
    for (const hook of Object.keys(ok)) {
      for (const fn of whos(hook).filter((f) => /^\w+$/.test(f))) { named++; expect([hook, fn, ok[hook]!.includes(params(fn))]).toEqual([hook, fn, true]); }
    }
    expect(named).toBeGreaterThan(5);
  });

  test("the hooks' list is declared once, in the page head; the page loads with every registration after it", () => {
    // (a registration before App was made would throw while the page loads: tests/web-registries.test.ts "the page loads: …")
    expect(reg.error).toBeNull();
    expect(headSource().split("hookRegistry(").length).toBe(2);
  });
});
