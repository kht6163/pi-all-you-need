// Stage 3.0i: the UI hooks. lib.js hookRegistry runs; app.js's hub functions only emit, and every handler is a one-line
// top-level App.on(...) next to its feature, whose run order (by order number) is pinned here: the order the hub
// functions called them in before the hooks. The lists are checked as ordered subsequences, so a later feature that
// registers a handler (at a free number between the ones it must follow and precede) does not touch this file: its own
// test checks its registration (hookFns from tests/helpers/source.ts). Stage 3.0o added the lists' hooks (launcher, the
// menus, submit), Stage 3.0p the session's end (sessionForget, sessionClose); the login form's overlaysClose (3.0p) became
// the overlay registry's "login" occasion in Stage 3.0s (tests/ui-overlays.test.ts). (Stage 8.8k, D431) The hub's lists
// themselves - every hook name declared, no number twice, the menus' and the launcher's entries in order - are read at
// runtime by tests/web-registries.test.ts (the page loaded in happy-dom), not from source lines.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, headSource, pageSource, between, fnBody, hookFns, hooks, loadLib, missingFrom, sessionsSource } from "./helpers/source.ts";

const { hookRegistry } = loadLib();
const app = appSource();
const ss = sessionsSource(); // (Stage 8.8j, D429: the session lists, opening one, a state's way)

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

describe("app.js registrations", () => {
  test("relocalize: only emits; the handlers run in the old body's order", () => {
    expect(fnBody(app, "relocalize")).toBe('function relocalize() { App.emit("relocalize");');
    expect(app).toContain("I18N.onChange(relocalize);");
    expect(missingFrom(hookFns(app, "relocalize"), [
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

  test("state: render reconciles the log, then emits; the handlers run in the old body's order", () => {
    // (Stage 8.6d) the log is drawn by web/features/transcript before render goes on (transcriptDraw: synchronous; the
    // earlier part, was syncEarlier 10, in the same draw; the end it follows, state 70 / 80, its onState lines)
    // (Stage 8.8j) app.js's render, the binding a test double replaces, calls web/core/page/sessions.ts drawState
    expect(app).toContain("let render = (state: any, cached?: boolean): void => { drawState(state, cached); };"); // (Stage 8.8m: web/core/page/app.ts, the page object's render accessor)
    const r = fnBody(ss, "drawState");
    expect(r).toContain('if (!call("transcriptDraw", take)) take();');
    expect(r.trimEnd().endsWith('head().App.emit("state", state);')).toBe(true);
    expect(r.indexOf("transcriptDraw")).toBeLessThan(r.indexOf('App.emit("state"'));
    expect(missingFrom(hookFns(app, "state"), [
      // (syncForked 20: the lineage line, web/features/fork/Lineage.tsx since Stage 8.6i: the stores)
      // (syncDayTimer 30: web/features/transcript/Transcript.tsx useNewDay since Stage 8.6k, tests/web-transcript.test.tsx)
      "syncHeader",
      "(state) => setView(!state.items.length && !working(state))", // (was setView(items.length === 0): no item, no working row)
      // (syncOwnRow 90: web/features/sidebar/marks.ts since Stage 8.5f, the same list: tests/web-sidebar.test.tsx)
      "syncBusy",
      // (the meter 120 and the instructions chip 130: the session store, web/features/ctx, Stage 8.7e; watchCompaction
      // 160 is its onState line)
      "(state) => TOPBAR.tip(state)", // (the title's tooltip: web/core/topbar.ts, Stage 8.7j)
      // (syncComposer 180: Send and Stop follow the session store, web/features/composer, Stage 8.7a)
    ])).toEqual([]);
    // busy is set before what reads it (the Esc hint, the status word, the composer's Stop) and after what ran before
    expect(fnBody(ss, "syncBusy")).toContain("const busy = !!state.busy;\n  if (S().session.getState().busy !== busy) S().session.setState({ busy });\n  // (compacting is set in render)");
  });

  test("sessionOpen: openSession parks the composer text, emits, then opens the stream; the handlers run in the old order", () => {
    // (Stage 8.6a, D424: the order is web/core/session.ts open's — park, sid, emit, focus, stream: tests/web-session.test.ts)
    expect(fnBody(ss, "openSession")).toContain("SESSION().open(id, title as any);");
    expect(fnBody(app, "parkComposer")).toContain("return COMPOSER.park(id);"); // (Stage 8.7a, D427: tests/web-composer.test.tsx)
    const env = between(app, "const SESSION: any = pageSession({", "\n  } as any);\n");
    for (const w of ['opened: (id: string) => App.emit("sessionOpen", id),', "focus: (opened: boolean) => { if (opened && desktop()) $(\"text\")?.focus(); }", "stream: (id: string) => hub.openSession(id),"]) expect(env).toContain(w); // (Stage 5.7r; the SSE hub's since 8.5c)
    expect(missingFrom(hookFns(app, "sessionOpen"), [
      // (closeMention 10 and the @ file lists 30: web/features/composer/mentions.ts onOpen 10, Stage 8.7b; closeCommands 20 there too, 8.7c)
      "syncHash",
      // (markOpenRow 60: the list's rows read the open session from the store, web/features/sidebar, Stage 8.5d)
      // (syncRowStates 70: web/features/sidebar/marks.ts since Stage 8.5f)
      "() => { hub.session?.close(); SESSION.opening(); }", // (8.6a: the state and queue, web/core/session.ts; 3.8b's unused Interrupt and the Esc hint 90 go with the session store's id, web/core/composer.ts, Stage 8.7a)
      // (renderAttachments 100: the chips follow the session store's id, web/core/attachments.ts, Stage 8.7b)
      "resetEarlier", // (the log itself: one per open session, web/features/transcript, Stage 8.6d)
      "() => { P.liveSeen = undefined; }", // (the working row's tick: React, Stage 8.6f)
      "() => { P.stick = true; setView(true); }",
      // (the meter 160 and the instructions chip 170: the session store, web/features/ctx, Stage 8.7e)
      "refreshSessionModel",
    ])).toEqual([]);
  });

  // (launcher and sessionMenu / headMenu entries in their old order, one numbering for app.js and React, rename's
  // refocus false: tests/web-registries.test.ts at runtime since Stage 8.8k; the menus' host: tests/web-menus.test.tsx)
  test("sessionMenu / headMenu (Stage 3.0o): openMenu / openHeadMenu hand the menu to its host (Stage 8.5g: web/features/menus)", () => {
    expect(fnBody(app, "openMenu")).toContain('bridgeCall("menuOpen", "session", s, btn, at);');
    expect(fnBody(app, "openHeadMenu")).toContain('bridgeCall("menuOpen", "head", p, btn);');
  });

  test("submit (Stage 3.0o): the composer asks the handlers first; slash commands are one; none took it: the message", () => {
    // (Stage 8.7a, D427: the submit is web/core/composer.ts's; the order - the hook, then a message on its way - in tests/web-composer.test.tsx)
    // (Stage 8.8i, D429: the page's composer part, web/core/page/composer.ts, with app.js's App in its env)
    expect(pageSource()).toContain('$("form").onsubmit = (e: Event) => { e.preventDefault(); return COMPOSER.submit(); };');
    expect(pageSource()).toContain("keepNotice: M.keepNotice, first: env.first, emit: env.emit,");
    expect(app).toContain("first: App.first, emit: App.emit,");
    // (Stage 8.7c) slash commands: web/features/composer's hook("submit", 100, CMD.submitCommand), tests/web-commands.test.tsx
    expect((require("node:fs").readFileSync(require("node:path").join(import.meta.dir, "..", "web", "features", "composer", "commands.ts"), "utf8") as string)).toContain("return cmd ? run(cmd, value) : false;");
  });

  test("sessionForget / sessionClose (Stage 3.0p): forgetSession only emits; the handlers run in the old body's order", () => {
    // the session's data goes for any session; the rest only when it was the open one (render false: the caller renders)
    expect(fnBody(ss, "forgetSession").split("\n").slice(1).join("\n")).toBe('  head().App.emit("sessionForget", id);\n  if (current() !== id) { if (render) renderSessions(); return; }\n  head().App.emit("sessionClose", id);');
    expect(missingFrom(hookFns(app, "sessionForget"), [
      "(id) => LIST.forget(id)", // (Stage 8.5a, D421: the lists, its own title and the left-out mark, web/core/list.ts)
      "(id) => ATTS.forget(id)", // (Stage 8.7b: its uploads and kept references, web/core/attachments.ts)
      "(id) => COMPOSER.dropDraft(id)", // (Stage 8.7a: its text, parked or stored, web/core/composer.ts)
      "(id) => COMPOSER.forgetPastes(id)",
    ])).toEqual([]);
    expect(missingFrom(hookFns(app, "sessionClose"), [
      "() => { hub.closeSession(); SESSION.closed(); P.shownFor = null; }", // (Stage 8.6a: current and lastState, web/core/session.ts)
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
    ])).toEqual([]);
    // current is cleared first (syncHash, renderSessions and the hub's syncList read it); the list's feed opens last
    expect(hooks(app, "sessionClose")[0]!.fn).toContain("SESSION.closed();");
    expect(hookFns(app, "sessionClose").at(-1)).toBe("() => hub.syncList()");
  });

  test("a handler named by itself takes the hook's arguments as its own: only one whose parameters match them", () => {
    // state handlers get (state), sessionOpen ones (id), relocalize ones nothing, launcher ones (L), the menus' (menu, s)
    // / (menu, p), submit ones ({ value, full }), sessionForget / sessionClose ones (id), settingsTab ones (tab),
    // sessionRow ones (s, line, row), deleteConfirm ones (s, add) (Stage 3.4b): a
    // named function must take that (or a prefix of it) or none. Every
    // declared hook is listed, so a new one gets its parameters here too.
    // (Stage 8.8i, D429) a name app.js takes from web/core/page/*.ts: its function, arrow or (renamed when taken from the
    // composer or the models, `sync: syncComposer`) method there; (Stage 8.8j) a function web/core/page/sessions.ts
    // declares; types left out
    const page = pageSource() + ["models", "composer"].map((f) => readFileSync(join(ROOT, `web/core/${f}.ts`), "utf8")).join("\n");
    const own = (n: string) => new RegExp(`\\b(\\w+): ${n}\\b`).exec(pageSource())?.[1] ?? n;
    const fn = (name: string) => new RegExp(`(?:async )?function ${name}\\(([^)]*)\\)`);
    const params = (name: string) => (fn(name).exec(app) ?? fn(name).exec(ss) ?? new RegExp(`(?:function |const |^ +(?:async )?)${own(name)}(?: = (?:async )?)?\\(([^)]*)\\)`, "m").exec(page))![1]!.replace(/\??: [^,)]+/g, "");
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
    const declared = JSON.parse(/hookRegistry\((\[[^\]]*\])\)/.exec(headSource())![1]!);
    expect(Object.keys(ok).sort()).toEqual([...declared].sort());
    for (const hook of Object.keys(ok)) {
      for (const fn of hookFns(app, hook).filter((f) => /^\w+$/.test(f))) expect([hook, fn, ok[hook]!.includes(params(fn))]).toEqual([hook, fn, true]);
    }
  });

  test("App is made before any top-level code that registers (the hooks' list is declared once)", () => {
    // (Stage 8.8e, D429) the page head (web/core/page-head.ts) makes it; app.js's first line takes it
    const made = app.indexOf("const { $, I18N, backStack, App: AppAny, hub, api,");
    expect(made).toBeGreaterThan(0);
    expect(app.search(/^  App\.on\(/m)).toBeGreaterThan(made);
    expect([app.split("hookRegistry(").length, headSource().split("hookRegistry(").length]).toEqual([2, 2]); // (appSource holds the head since Stage 8.8m)
  });
});
