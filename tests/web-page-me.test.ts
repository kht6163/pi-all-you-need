// The page's /api/me, send gate, sign-in marks, composer part and model commands (Stage 8.8i, D429): web/core/page/me.ts
// pageMe, page/composer.ts pageComposerPart and page/commands.ts pageModelCommands, what app.js takes by name, run in
// happy-dom on the page's lib with a recording page. Replaces the app.js source checks of ui-providers (the send gate,
// the expired sign-in's notice), ui-projects (the gate's project default) and ui-thinking (thinkingArgs) as behavior.
// Run: bun test tests/web-page-me.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const t = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const H = await import("../web/core/page-head.ts");
const M = await import("../web/core/page/me.ts");
const C = await import("../web/core/page/composer.ts");
const K = await import("../web/core/page/commands.ts");
const { GONE_KEY } = await import("../web/core/home-draft.ts");
const { pageStores } = await import("../web/core/stores.ts");
const { pageList } = await import("../web/core/list.ts");
pageList({ api: async () => ({}), storage: () => null } as any); // (the page's list, made before any event reaches pageMe)
const g = globalThis as any;

document.body.innerHTML = `<div id="app"><button id="settings-btn"></button><button id="st-tab-providers"></button>
<div id="setup-bar"><span id="setup-text"></span><button id="setup-link"></button><button id="setup-cta"></button></div>
<p id="empty-sub"></p><div id="col"></div><form id="form"><textarea id="text"></textarea><button id="attach"></button></form>
<button class="chip-btn">Hello</button><div id="model-menu" hidden></div><input id="model-search" hidden></div>`;

const log: unknown[][] = [];
const projects: Record<string, any> = { p1: { id: "p1", defaultModel: { provider: "pp", modelId: "pm" }, defaultModelState: "needs_sign_in" } };
let target: string | null = "p1", flow = false;
const calls: string[] = [];
const api = async (path: string, init?: RequestInit) => {
  calls.push(`${init?.method ?? "GET"} ${path}`);
  if (path === "/api/models") return { models: [{ provider: "a", id: "r", name: "R", reasoning: true, thinkingLevels: ["off", "low", "high"] }, { provider: "a", id: "n", name: "N" }] };
  if (path.endsWith("/model")) return { model: { provider: "a", modelId: "r" }, state: "ok", thinkingLevel: init?.body && JSON.parse(String(init.body)).thinkingLevel };
  throw new Error(`no fake for ${path}`);
};
const { standInPorts, resetPorts } = await import("./helpers/ports.ts");
let refuse: (() => string) | undefined;
standInPorts({
  flowActive: () => flow, loadProviders: () => log.push(["loadProviders"]), modelMenuOpen: () => log.push(["menu"]), openSettings: (t: string) => log.push(["settings", t]),
  runCompact: async (sid: string, arg: string, started?: () => void) => { log.push(["runCompact", sid, arg, ...(started ? [started] : [])]); return refuse; }, runReset: async (sid: string, arg: string) => { log.push(["runReset", sid, arg]); return refuse; },
  editInstructions: async (sid: string) => { log.push(["editInstructions", sid]); },
  modelsTaken: (r: unknown) => log.push(["modelsTaken", r]),
});

H.resetPageHead(); M.resetPageMe(); C.resetPageComposer();
const head = H.pageHead({ current: () => null, resume: () => null, render: () => {}, setStatus: () => {}, showLogin: () => log.push(["login"]), probe: async () => "ok", setDrawer: () => {} });
const me = M.pageMe({
  api, currentProjectId: () => target, newTarget: () => target, projectById: (id) => (id ? projects[id] : undefined),
  ensureSession: async () => "s1", askedForProject: () => false, loadProjects: async () => { log.push(["projects"]); }, showLogin: () => log.push(["login"]),
  loggedOut: () => false, readyModelText: () => "ready-model", syncComposer: () => cp.syncComposer(),
  notice: (msg, kind, action) => cp.notice(msg, kind as string, action as any), noticeAction: () => cp.noticeNow().action,
});
localStorage.setItem("piayn-busy-mode", "followUp"); // (the remembered busy mode the part loads as it is made)
const cp = C.pageComposerPart({
  api, uuid: () => "u1", first: (n, a) => head.App.first(n, a), emit: (n, a) => head.App.emit(n, a), showLogin: () => {},
  mac: () => false, touch: () => false, mobile: () => false, creating: () => null, ensureSession: async () => "s1", askedForProject: () => false, refreshSessions: () => {},
});
const { thinkingArgs } = K.pageModelCommands({ api, knownSessions: () => [{ id: "s1", title: "One" }] });
const noticeText = () => { const n: any = pageStores().composer.getState().notice; return n && (typeof n.msg === "function" ? n.msg() : n.msg); };
afterAll(() => { H.resetPageHead(); M.resetPageMe(); C.resetPageComposer(); resetPorts(); for (const k of [...M.ME_VARS, "text"]) delete g[k]; });

describe("pageMe", () => {
  test("one per page; /api/me's values are window accessors (read and written by name: __piayn's lastMe)", () => {
    expect(M.pageMe({} as any)).toBe(me);
    expect(M.meMade()).toBe(me);
    for (const k of M.ME_VARS) expect([k, g[k]]).toEqual([k, (me.s as any)[k]]);
    g.lastMe = { x: 1 };
    expect(me.s.lastMe).toEqual({ x: 1 });
    g.lastMe = null;
  });

  test("applyMe: the counts, the default, the pin, the upload cap; a new answer counts once (relocalize's lastMe again does not)", () => {
    const seq = g.meSeq;
    const answer = { model: "a/n", vision: false, uploadMax: 123, provider: { configured: true, modelState: "ok", default: { provider: "a", modelId: "n" } }, providers: { configured: 2, needsSignIn: 0 } };
    target = null; // (no project: the global default's state)
    me.applyMe(answer);
    me.applyMe(answer);
    expect([g.meSeq, g.anyConfigured, me.s.meConfigured, g.meDefault, g.mePinned, g.providerReady, g.lastModel, g.uploadMax, g.vision]).toEqual([seq + 1, true, 2, { provider: "a", modelId: "n" }, false, true, "a/n", 123, false]);
    expect([document.getElementById("setup-bar")!.hidden, document.getElementById("empty-sub")!.textContent, document.getElementById("attach")!.title.length > 0]).toEqual([true, "ready-model", true]);
    // an old server without the fields: configured means ready
    me.applyMe({});
    expect([g.anyConfigured, me.s.meState, g.providerReady, g.uploadMax]).toEqual([true, "ok", true, 123]);
    // the React parts' me store (Stage 8.9i: the page's stores, imported; was window.PiaynBridge.stores)
    me.applyMe({ model: "m" });
    expect((pageStores().me.getState() as any).me).toEqual({ model: "m" });
  });

  test("the send gate: the open session's own model, else its project's default (unless pinned), else the global one", () => {
    me.applyMe({ provider: { configured: true, modelState: "ok" } });
    target = "p1";
    expect(me.blockState()).toBe("needs_sign_in"); // the target project's default
    me.syncReady();
    expect([g.providerReady, document.getElementById("setup-bar")!.hidden, (document.getElementById("attach") as HTMLButtonElement).disabled]).toEqual([false, false, true]);
    expect(document.getElementById("setup-text")!.textContent).toBe(me.blockText());
    me.applyMe({ provider: { configured: true, modelState: "ok", pinned: true } });
    expect(me.blockState()).toBe("ok"); // pinned: the project's default does not count
    pageStores().session.setState({ sid: "s1" } as any);
    const meVision = !!(me.s as any).meVision;
    pageStores().me.setState({ sessionModel: { sid: "s1", state: "needs_sign_in", vision: !meVision } } as any);
    expect(me.blockState()).toBe("needs_sign_in");
    // images follow the open session's model once known (it may differ from the default's, /api/me's)
    me.syncReady();
    expect(!!g.vision).toBe(!meVision);
    pageStores().me.setState({ sessionModel: null } as any);
    me.syncReady();
    expect(!!g.vision).toBe(meVision);
    pageStores().session.setState({ sid: null } as any);
    target = null;
    me.applyMe({ provider: { configured: false } });
    expect([g.anyConfigured, me.blockState(), document.getElementById("setup-cta")!.hidden, document.getElementById("settings-btn")!.hasAttribute("data-unread")]).toEqual([false, "provider_unconfigured", false, true]);
    // the gear goes to the providers tab while something needs attention there
    document.getElementById("settings-btn")!.click();
    expect(log.at(-1)).toEqual(["settings", "providers"]);
    me.applyMe({ provider: { configured: true, modelState: "ok" } });
  });

  test("(Stage 13.3g, D675) the storage closed: the setup bar says why and what to do before anything else, its link opens General's restart (none without a supervisor); a later answer without it takes it away", () => {
    const el = (id: string) => document.getElementById(id)!;
    const bar = () => [el("setup-bar").hidden, el("setup-text").textContent, el("setup-link").hidden, el("setup-link").textContent];
    const ok = { supervised: true, provider: { configured: true, modelState: "ok" } };
    me.applyMe(ok);
    expect(bar().slice(0, 2)).toEqual([true, ""]);
    const seq = g.meSeq;
    me.followMe({ ...ok }); // (the same about the storage: not taken)
    me.followMe(null);
    expect(g.meSeq).toBe(seq);
    me.followMe({ ...ok, storage: "failed" });
    expect(bar()).toEqual([false, t("storage.failed"), false, t("settings.restart.button")]);
    expect(g.providerReady).toBe(true);
    log.length = 0;
    el("setup-link").click();
    expect(log).toEqual([["settings", "general"]]);
    me.followMe({ ...ok, storage: "full" });
    expect(bar()[1]).toBe(t("storage.full"));
    me.applyMe({ provider: { configured: false }, storage: "failed" });
    expect(bar().slice(0, 3)).toEqual([false, t("storage.failedHand"), true]);
    me.followMe({ provider: { configured: false }, storage: "full" });
    expect(bar()[1]).toBe(t("storage.fullHand"));
    me.followMe({ provider: { configured: false } }); // (restarted: what else is missing shows again)
    expect(bar()).toEqual([false, me.blockText(), false, t("setup.link")]);
    me.followMe({ ...ok, storage: "failed" });
    me.followMe(ok);
    expect(bar().slice(0, 2)).toEqual([true, ""]);
  });

  test("(Stage 10.9o, D548) a newer release: the gear's dot (not the providers tab's), the gear opens General; the SSE event sets and clears it, the me store's update with it", () => {
    const dot = (id: string) => document.getElementById(id)!.hasAttribute("data-unread");
    const U = { available: true, version: "2026.12.11" };
    me.applyMe({ provider: { configured: true, modelState: "ok" }, update: U });
    expect([dot("settings-btn"), dot("st-tab-providers")]).toEqual([true, false]);
    log.length = 0;
    document.getElementById("settings-btn")!.click();
    expect(log.at(-1)).toEqual(["settings", "general"]);
    const ms = () => pageStores().me.getState() as any;
    me.onUpdate(JSON.stringify({ available: false, restartNeeded: true }));
    expect([dot("settings-btn"), g.lastMe.update, ms().me.update, ms().update]).toEqual([false, undefined, undefined, { available: false, restartNeeded: true }]);
    me.onUpdate(JSON.stringify({ available: true, version: "2026.12.12", restartNeeded: false }));
    expect([dot("settings-btn"), g.lastMe.update, ms().me.update]).toEqual([true, { available: true, version: "2026.12.12" }, { available: true, version: "2026.12.12" }]);
    me.onUpdate("{not json"); // (dropped)
    expect(dot("settings-btn")).toBe(true);
    // the providers' attention comes first: their tab
    me.applyMe({ provider: { configured: false }, update: U });
    expect([dot("settings-btn"), dot("st-tab-providers")]).toEqual([true, true]);
    document.getElementById("settings-btn")!.click();
    expect(log.at(-1)).toEqual(["settings", "providers"]);
    me.applyMe({ provider: { configured: true, modelState: "ok" } });
    expect(dot("settings-btn")).toBe(false);
  });

  test("an expired sign-in: the notice names it with its link and stays through a send's clear; it moves to the next mark and goes with the last", () => {
    log.length = 0;
    const ev = (id: string, on: boolean, count: number) => JSON.stringify({ provider: { id, name: id.toUpperCase() }, needsSignIn: on, count });
    me.onSignInChange(ev("x", true, 1));
    expect([g.meNeedsSignIn, noticeText()?.includes("X"), log.some((l) => l[0] === "loadProviders")]).toEqual([1, true, true]);
    cp.clearNotice();
    expect(noticeText()?.includes("X")).toBe(true); // keepNotice: its mark still stands
    me.onSignInChange(ev("y", true, 2));
    me.onSignInChange(ev("y", false, 1));
    expect(noticeText()?.includes("X")).toBe(true); // handed back to the mark still standing
    flow = true; log.length = 0;
    me.onSignInChange(ev("x", false, 0));
    expect([noticeText() ?? "", g.meNeedsSignIn, log.some((l) => l[0] === "loadProviders")]).toEqual(["", 0, false]); // (a running sign-in refreshes when it ends)
    flow = false;
  });
});

describe("(Stage 11.7g, D585; was tests/titles.test.ts) GET /api/models' answer and Settings > Models", () => {
  test("each answer goes to the tab's store (port modelsTaken); there, autoTitles is taken unless a save of it is in flight", async () => {
    log.length = 0;
    await me.loadModels(true);
    const got = log.filter((x) => x[0] === "modelsTaken");
    expect([got.length, (got[0]![1] as any).models.map((m: any) => m.id)]).toEqual([1, ["r", "n"]]);
    const T = await import("../web/features/models-tab/store.ts");
    const before = T.mt.getState();
    try {
      T.mt.setState({ autoTitles: false, titlesBusy: false });
      T.modelsTaken({ autoTitles: true });
      expect(T.mt.getState().autoTitles).toBe(true);
      T.mt.setState({ titlesBusy: true }); // (the person's choice on screen while it saves)
      T.modelsTaken({ autoTitles: false, codeMode: "on" });
      expect([T.mt.getState().autoTitles, T.mt.getState().codeMode]).toEqual([true, { mode: "on", pinned: false }]);
    } finally { T.mt.setState(before); }
  });
});

describe("(Stage 11.6x) afterProviderChange", () => {
  test("a GET of the projects on its way before it is not taken (projectsWritten); the projects are loaded again", async () => {
    const had = g.__piaynPageList;
    delete g.__piaynPageList;
    try {
      const held: ((v: unknown) => void)[] = [];
      let taken = 0;
      const L = pageList({ api: () => new Promise((go) => held.push(go)), storage: () => null, onProjects: () => { taken++; } } as any);
      const before = L.loadProjects();
      log.length = 0;
      me.afterProviderChange();
      held[0]!({ projects: [] }); // the answer from before the change
      await before;
      expect([taken, log.filter((x) => x[0] === "projects")]).toEqual([0, [["projects"]]]);
    } finally { g.__piaynPageList = had; }
  });
});

describe("pageComposerPart", () => {
  test("one per page; its names call the composer's; the form's submit is the composer's (no suggestion chips since Stage 9.8d)", () => {
    expect(C.pageComposerPart({} as any)).toBe(cp);
    expect(C.composerMade()).toBe(cp);
    cp.notice("hello", "info");
    expect([noticeText(), cp.noticeNow().kind]).toEqual(["hello", "info"]);
    cp.notice("");
    expect(g.text).toBe(document.getElementById("text"));
    (document.querySelector(".chip-btn") as HTMLElement).click(); // (a chip elsewhere fills nothing)
    expect((document.getElementById("text") as HTMLTextAreaElement).value).toBe("");
    expect(typeof (document.getElementById("form") as HTMLFormElement).onsubmit).toBe("function");
  });

  test("(Stage 11.7f) made: the remembered busy mode loaded; setBusyMode the composer's; a draft written at once on pagehide and a hidden tab (was ui-queue-modes' and ui-composer's source checks)", () => {
    const S = pageStores();
    expect(S.composer.getState().busyMode).toBe("followUp");
    cp.setBusyMode("steer");
    expect(S.composer.getState().busyMode).toBe("steer");
    localStorage.removeItem("piayn-busy-mode");
    const box = document.getElementById("text") as HTMLTextAreaElement;
    S.session.setState({ sid: "s9" } as any);
    const typed = (v: string) => { box.value = v; cp.COMPOSER.scheduleDraft(); };
    try {
      typed("on its way out");
      expect(localStorage.getItem("piayn.draft.s9")).toBeNull(); // (400 ms later, else)
      window.dispatchEvent(new Event("pagehide"));
      expect(localStorage.getItem("piayn.draft.s9")).toBe("on its way out");
      typed("tab hidden");
      document.dispatchEvent(new Event("visibilitychange")); // (shown: nothing yet)
      expect(localStorage.getItem("piayn.draft.s9")).toBe("on its way out");
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(localStorage.getItem("piayn.draft.s9")).toBe("tab hidden");
      // (Stage 13.3f) the home's words are this tab's too (sessionStorage); another tab's "gone" (its "storage" event, or
      // one missed in the page cache: pageshow) takes them out of the box, any other key's does not
      for (const heard of [() => new StorageEvent("storage", { key: GONE_KEY }), () => new Event("pageshow")]) {
        S.session.setState({ sid: null } as any);
        localStorage.removeItem(GONE_KEY); // (this page's uuid is always "u1": the same words, the same id)
        typed("at home");
        window.dispatchEvent(new Event("pagehide"));
        expect([localStorage, sessionStorage].map((s) => s.getItem("piayn.draft.new"))).toEqual(["at home", "at home"]);
        localStorage.setItem(GONE_KEY, JSON.stringify([sessionStorage.getItem("piayn.home.id")]));
        window.dispatchEvent(new StorageEvent("storage", { key: "piayn.draft.new" }));
        expect(box.value).toBe("at home");
        window.dispatchEvent(heard());
        expect([box.value, noticeText(), sessionStorage.getItem("piayn.draft.new")]).toEqual(["", t("composer.draftMoved"), null]);
      }
    } finally {
      cp.notice("");
      localStorage.removeItem(GONE_KEY);
      delete (document as any).visibilityState;
      box.value = "";
      localStorage.removeItem("piayn.draft.s9");
      S.session.setState({ sid: null } as any);
    }
  });
});

describe("pageModelCommands", () => {
  test("the runners are on the page's registry once; /stop says why when nothing works", async () => {
    expect(() => K.pageModelCommands({ api, knownSessions: () => [] })).toThrow(); // (once per page: a name twice throws)
    for (const n of ["compact", "reset", "instructions", "model", "thinking", "stop", "changes", "plan", "until", "export"]) expect([n, head.App.commandNames().includes(n)]).toEqual([n, true]);
    const why = await head.App.commandRun("stop")("", "s1");
    expect(typeof why).toBe("function");
    // (Stage 11.7f, was ui-commands' source check) /compact, /reset and /instructions are the dialogs' requests (the
    // ports runCompact / runReset / editInstructions, web/features/ctx's); a refusal's words come back as the error's why
    const ran = () => log.filter((x) => /^(runCompact|runReset|editInstructions)$/.test(String(x[0])));
    // (Stage 12.3h) /compact's `accepted` goes to runCompact (its text leaves the box once the compaction runs)
    const accepted = () => {};
    for (const n of ["compact", "reset", "instructions"]) await head.App.commandRun(n)("short", "s1", accepted);
    expect(ran()).toEqual([["runCompact", "s1", "short", accepted], ["runReset", "s1", "short"], ["editInstructions", "s1"]]);
    refuse = () => "too small";
    try {
      for (const n of ["compact", "reset"]) expect(await head.App.commandRun(n)("", "s1").then(() => null, (e: any) => e.why)).toBe(refuse);
    } finally { refuse = undefined; }
  });

  test("thinkingArgs: null while the list loads (then again); the chip's model's levels, or the models that have them", async () => {
    pageStores().me.setState({ models: null, modelsAt: 0 } as any);
    let again = 0;
    expect(thinkingArgs("", () => again++)).toBe(null);
    await new Promise((r) => setTimeout(r, 0));
    expect(again).toBe(1);
    // no levels (the global default is a model without them): the reasoning models instead
    me.applyMe({ provider: { configured: true, modelState: "ok", default: { provider: "a", modelId: "n" } } });
    const none: any = thinkingArgs("", () => {});
    expect([none.items.map((i: any) => `${i.fill}|${i.label}`), none.note.text, none.head]).toEqual([["/model a/r|R"], t("cmd.noThinking", { model: "N" }), t("think.listHead", { model: "N" })]);
    me.applyMe({ provider: { configured: true, modelState: "ok", default: { provider: "a", modelId: "r" } } });
    // (was tests/e2e.d/thinking.ts' 3.6h step) the model's levels in order under its head, the current one marked; typing filters
    const all: any = thinkingArgs("", () => {});
    expect([all.head, all.note, all.items.map((i: any) => `${i.name}|${i.now}`)]).toEqual([t("think.listHead", { model: "R" }), null, ["off|true", "low|false", "high|false"]]);
    const some: any = thinkingArgs("h", () => {});
    expect(some.items.map((i: any) => i.fill)).toEqual(["/thinking high"]);
  });

  test("/thinking <level> posts the open session's model with the level and says so", async () => {
    pageStores().session.setState({ sid: "s1" } as any);
    calls.length = 0;
    const gen = (pageStores().me.getState() as any).sessionModelGen;
    expect(await head.App.commandRun("thinking")("low", "s1")).toBeUndefined();
    expect(calls).toContain("POST /api/sessions/s1/model");
    expect([(pageStores().me.getState() as any).sessionModelGen, (pageStores().me.getState() as any).sessionModel.thinkingLevel]).toEqual([gen + 1, "low"]);
    expect(noticeText()).toBeTruthy();
    pageStores().session.setState({ sid: null } as any);
  });
});
