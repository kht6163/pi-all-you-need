// The Changes view (Stage 2.5a; React since Stage 8.3e; #aside's tab since Stage 9.9b, D465, with its places D481):
// web/features/changes (and web/features/aside, its panel) in happy-dom with a fake api and a fake
// vanilla page (its hub, overlay registry, back stack, #confirm's confirmDanger, focusBack / syncInert). Replaces the
// source checks of tests/ui-changes.test.ts (index.html's #changes and header button, the overlay line, the hooks
// state 100 / sessionOpen 40 / sessionClose 160 / sessionForget 41 / relocalize 230, the menu and launcher entries,
// Revert through #confirm, the filter's storage) and of tests/unit-sessions.test.ts's deleted-session look. Chrome:
// tests/e2e.d/changes-tab.ts, header.ts and the files tile steps of tests/e2e.test.ts.
// Run: bun test tests/web-changes.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { createElement, useState } from "react";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
const g = globalThis as any;

const page = {
  deleting: null as string | null,
  hooks: [] as [string, number][],
  hookFns: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as [string, () => void][],
  log: [] as unknown[][],
  // (Stage 8.8r) the open session: the session store's sid (what the q–z features read; W.keep puts it back after
  // each test's fresh stores) and the stand-in's currentSession
  sid: "",
  get current() { return this.sid; },
  set current(sid: string) { this.sid = sid; sessionStores().session.setState({ sid }); },
  confirm: [] as Record<string, any>[],
  answer: true,
};
const app = document.createElement("div");
app.id = "app";
const btn = document.createElement("button");
btn.id = "changes-btn";
btn.className = "icon-btn changes-btn";
btn.hidden = true;
const opener = document.createElement("button");
opener.id = "opener";
const aside = document.createElement("div");
aside.id = "aside";
aside.className = "aside";
aside.hidden = true;
app.append(btn, opener, aside);
const host = document.createElement("div");
host.id = "changes";
host.className = "confirm changes";
host.hidden = true;
document.body.append(app, host);
setPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.hookFns.set(name, fn); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  closeOverlays: (o: string) => page.log.push(["closeOverlays", o]),
  currentSession: () => page.current,
  deletingNow: () => page.deleting,
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); if (n && n.isConnected) { n.focus(); return true; } return false; },
  syncInert: () => page.log.push(["syncInert"]),
  leaveSettings: () => page.log.push(["leaveSettings"]),
  confirmDanger: async (o: Record<string, any>) => { page.confirm.push(o); return page.answer; },
});
afterAll(() => { setPage(null); });
W.keep(() => sessionStores().session.setState({ sid: page.sid }));

await act(async () => { await import("../web/features/aside/index.ts"); await import("../web/features/changes/index.ts"); });
await W.partsKept("changes", host); await W.partsKept("changes-btn", btn); await W.partsKept("aside", aside); // (Stage 8.9f, D438: the places' parts in this page)
const asideReg = await import("../web/features/aside/aside.ts");
const { part } = await import("../web/core/places.tsx");
const { MODALS } = await import("../web/core/host-modal.ts");
const store = await import("../web/features/changes/store.ts");
const { changes, changeLooks, closeChanges, openChanges, refreshChangeCount } = store;
const { viewer } = await import("../web/features/viewer/store.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const L = () => W.lib;
const LIST = {
  git: true, more: 2,
  files: [
    { path: "src/a.ts", status: "M", added: 3, removed: 1, byPi: true },
    { path: "notes.txt", status: "??", added: 1, removed: 0, byPi: false },
    { path: "b2.txt", from: "b.txt", status: "R", byPi: false },
    { path: "gone.txt", status: "D", added: 0, removed: 4 },
  ],
  piOnly: [{ path: "done.md", entryId: 7 }, { path: "[REDACTED].txt", entryId: 9, masked: true }],
};
const DIFF = { diff: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n" };
const URL7 = "/api/sessions/7/changes";
const diffUrl = (p: string) => `/api/sessions/7/changes/diff?path=${encodeURIComponent(p)}`;
const rowTexts = () => [...document.querySelectorAll<HTMLButtonElement>("#ch-body .ch-row")].map((b) => [b.querySelector(".ch-st")!.textContent, b.querySelector(".ch-path")!.textContent, !!b.querySelector(".ch-pi"), b.querySelector(".ch-n")!.textContent, b.disabled]);
const row = (path: string) => [...document.querySelectorAll<HTMLButtonElement>("#ch-body .ch-row")].find((b) => b.querySelector(".ch-path")!.textContent!.endsWith(path))!;
const key = async (k: string, target: Element = document.activeElement!) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };

async function enter(sid: string, answers: Record<string, unknown>) {
  W.fakeApi(answers);
  page.current = sid;
  await act(async () => { page.hookFns.get("sessionOpen")!(sid); });
}
async function openView(answers: Record<string, unknown> = { [URL7]: LIST }) {
  W.fakeApi(answers);
  opener.focus();
  await act(async () => { openChanges(); });
  await waitFor(() => expect(document.querySelectorAll("#ch-body .ch-row").length).toBeGreaterThan(0));
}
async function shut() { await act(async () => { closeChanges(); }); page.log.length = 0; }

describe("registrations and the header button", () => {
  test("the hub's hooks at app.js's orders, the overlay (login 70, hashchange 30); nothing drawn while closed", () => {
    expect(page.hooks).toEqual([["state", 100], ["sessionOpen", 40], ["sessionClose", 160], ["sessionForget", 41], ["sessionMenu", 50], ["launcher", 40]]);
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["changes", { login: 70, hashchange: 30 }]]);
    expect([host.hidden, host.children.length]).toEqual([true, 0]);
  });

  test("the button: hidden with no session; a session opened shows it and asks for its count, the badge and the label follow", async () => {
    expect(btn.hidden).toBe(true);
    expect(btn.querySelector("use")!.getAttribute("href")).toBe("#i-file-diff");
    await enter("7", { [URL7]: LIST });
    await waitFor(() => expect($("changes-count").hidden).toBe(false));
    expect([btn.hidden, $("changes-count").textContent, btn.title, btn.getAttribute("aria-label"), W.calls]).toEqual([false, "6", tt("changes.openCount", { count: 6 }), tt("changes.openCount", { count: 6 }), [URL7]]);
    await act(async () => { changes.setState((s) => ({ counts: { ...s.counts, 7: 120 } })); });
    expect($("changes-count").textContent).toBe("99+");
    await act(async () => { changes.setState((s) => ({ counts: { ...s.counts, 7: 0 } })); });
    expect([$("changes-count").hidden, btn.title]).toEqual([true, tt("changes.open")]);
  });

  test("the session menu's entry and the launcher's (only with a session open; it leaves settings first)", async () => {
    const items: Record<string, any>[] = [];
    page.hookFns.get("sessionMenu")!({ item: (o: Record<string, any>) => items.push(o) });
    expect(items.map(({ act: a, icon, label }) => [a, icon, label])).toEqual([["changes", "file-diff", "changes.open"]]);
    const acts: unknown[][] = [];
    page.current = "";
    page.hookFns.get("launcher")!({ act: (...a: unknown[]) => acts.push(a) });
    expect(acts).toEqual([]);
    page.current = "7";
    page.hookFns.get("launcher")!({ act: (...a: unknown[]) => acts.push(a) });
    expect([acts[0]![0], acts[0]![1], acts[0]![3]]).toEqual([tt("changes.open"), "file-diff", { keywords: "diff git" }]);
    W.fakeApi({ [URL7]: LIST });
    await act(async () => { (acts[0]![2] as () => void)(); });
    expect(page.log).toContainEqual(["leaveSettings"]);
    expect([changes.getState().open, changes.getState().sid]).toEqual([true, "7"]);
    await shut();
    // the menu's run opens the row's session
    W.fakeApi({ "/api/sessions/9/changes": LIST });
    await act(async () => { items[0]!.run({ id: "9" }); });
    expect(changes.getState().sid).toBe("9");
    await shut();
  });
});

describe("the view", () => {
  test("opening: the menus close first, #aside's tab \"changes\" as layer \"changes\" (#app not inert), the focus on the tab; the list", async () => {
    await openView();
    expect(page.log[0]).toEqual(["closeOverlays", "open:overlay"]);
    expect([host.hidden, host.matches(MODALS), app.inert, aside.hidden, asideReg.asideOpen(), page.layers.map(([k]) => k)]).toEqual([false, false, false, false, "changes", ["changes"]]);
    await waitFor(() => expect(document.activeElement?.id).toBe("aside-tab-changes"));
    const panel = $("ch-panel");
    expect([panel.closest("#aside-body") !== null, panel.getAttribute("role"), panel.getAttribute("aria-modal"), panel.getAttribute("aria-labelledby"), panel.getAttribute("aria-describedby"), $("ch-body").tabIndex, $("aside-tab-changes").textContent]).toEqual([true, null, null, "ch-title", "ch-meta", 0, tt("changes.tab")]);
    expect([$("ch-title").textContent, $("ch-meta").textContent, $("ch-back").hidden, $("ch-filter").hidden, $("ch-open").hidden, $("ch-revert").hidden]).toEqual([tt("changes.title"), tt("changes.count", { count: 6 }), true, false, true, true]);
    // the changed files, then the agent's without a change (a masked one cannot be asked for)
    expect(rowTexts()).toEqual([
      ["M", "src/a.ts", true, "+3−1", false], ["U", "notes.txt", false, "+1−0", false], ["R", "b.txt → b2.txt", false, "", false], ["D", "gone.txt", false, "+0−4", false],
      ["·", "done.md", true, tt("changes.noChange"), false], ["·", "[REDACTED].txt", true, tt("changes.noChange"), true],
    ]);
    expect([row("[REDACTED].txt").title, row("src/a.ts").querySelector(".ch-st")!.getAttribute("aria-label"), document.querySelector("#ch-body > .fv-note")?.textContent]).toEqual([tt("changes.masked"), tt("changes.status.M"), tt("changes.more", { count: 2 })]);
  });

  test("\"π only\": the agent's files; remembered; the arrows move between the two", async () => {
    const seg = (f: string) => document.querySelector<HTMLButtonElement>(`#ch-filter [data-filter="${f}"]`)!;
    expect([seg("all").getAttribute("aria-checked"), seg("all").tabIndex, seg("pi").tabIndex, seg("pi").title]).toEqual(["true", 0, -1, tt("changes.piOnlyTitle")]);
    await act(async () => { seg("pi").click(); });
    expect([rowTexts().map((r) => r[1]), localStorage.getItem("piayn.changesFilter"), seg("pi").getAttribute("aria-checked"), document.activeElement]).toEqual([["src/a.ts", "done.md", "[REDACTED].txt"], "pi", "true", seg("pi")]);
    await key("ArrowLeft", seg("pi"));
    expect([changes.getState().filter, localStorage.getItem("piayn.changesFilter"), document.activeElement]).toEqual(["all", "all", seg("all")]);
  });

  test("a row opens its diff (the body takes the focus); Backspace goes back to the list, the focus on that row", async () => {
    W.fakeApi({ [URL7]: LIST, [diffUrl("src/a.ts")]: DIFF });
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect(document.querySelector("#ch-body .diff")).not.toBeNull());
    const d = document.querySelector("#ch-body > .diff")!;
    expect([d.getAttribute("role"), d.getAttribute("aria-label"), d.textContent!.includes("two"), document.activeElement?.id]).toEqual(["table", tt("diff.label"), true, "ch-body"]);
    expect([$("ch-title").textContent, $("ch-meta").textContent, $("ch-back").hidden, $("ch-filter").hidden, $("ch-open").hidden, $("ch-revert").hidden]).toEqual(["src/a.ts", `${tt("changes.status.M")} · +3 −1`, false, true, false, false]);
    await key("Backspace", $("ch-body"));
    expect([$("ch-back").hidden, document.activeElement]).toEqual([true, row("src/a.ts")]);
  });

  test("no Revert for a renamed file, no Open for a deleted one; binary, no diff, truncated and a failed diff are notes", async () => {
    W.fakeApi({ [URL7]: LIST, [diffUrl("b2.txt")]: { diff: "diff --git a/b.txt b/b2.txt\nsimilarity index 100%\nrename from b.txt\nrename to b2.txt\n" } });
    await act(async () => { row("b2.txt").click(); });
    await waitFor(() => expect(document.querySelector("#ch-body > .fv-note")?.textContent).toBe(tt("changes.noDiff")));
    expect([$("ch-revert").hidden, $("ch-title").title, !!document.querySelector("#ch-body > .diff")]).toEqual([true, "b.txt → b2.txt", true]);
    await act(async () => { $("ch-back").click(); });
    W.fakeApi({ [URL7]: LIST, [diffUrl("gone.txt")]: { diff: "diff --git a/gone.txt b/gone.txt\nBinary files a/gone.txt and /dev/null differ\n" } });
    await act(async () => { row("gone.txt").click(); });
    await waitFor(() => expect(document.querySelector("#ch-body .fv-note")?.textContent).toBe(tt("changes.binary")));
    expect([$("ch-open").hidden, $("ch-revert").hidden]).toEqual([true, false]);
    await act(async () => { $("ch-back").click(); });
    W.fakeApi({ [URL7]: LIST, [diffUrl("src/a.ts")]: { ...DIFF, truncated: true } });
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect(document.querySelector("#ch-body > .fv-note")?.textContent).toBe(tt("changes.truncated")));
    await act(async () => { $("ch-back").click(); });
    W.fakeApi({ [URL7]: LIST, [diffUrl("src/a.ts")]: Object.assign(new Error("x"), { code: "no_such_change" }) });
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect(document.querySelector("#ch-body .fv-error")?.textContent).toBe(tt("changes.diffFailed", { error: L().requestErrorText("no_such_change", "x") })));
    await act(async () => { $("ch-back").click(); });
  });

  test("a row without a change opens the file viewer (the open session's only: another session's is disabled)", async () => {
    W.fakeApi({ [URL7]: LIST, "/api/sessions/7/view?path=done.md": { kind: "text", path: "/p/done.md", display: "done.md", size: 1, text: "x" } });
    await act(async () => { row("done.md").click(); });
    expect([viewer.getState().open, viewer.getState().path]).toEqual([true, "done.md"]);
    await act(async () => { viewer.setState({ open: false }); });
    page.current = "8";
    await act(async () => { changes.setState({ filter: "all" }); }); // (a draw with the other session open)
    await act(async () => { changes.setState({ data: { ...changes.getState().data! } }); });
    expect([row("done.md").disabled, row("done.md").title]).toEqual([true, tt("changes.otherSession")]);
    page.current = "7";
    await shut();
  });

  test("Revert asks in #confirm first (no: nothing), then POSTs; reverted: back to the list with the note; refused: the error", async () => {
    await openView();
    W.fakeApi({ [URL7]: LIST, [diffUrl("notes.txt")]: DIFF });
    await act(async () => { row("notes.txt").click(); });
    await waitFor(() => expect($("ch-revert").hidden).toBe(false));
    page.answer = false;
    await act(async () => { $("ch-revert").click(); });
    expect([page.confirm.length, page.confirm[0]!.title(), page.confirm[0]!.body(), W.calls.some((c) => c.includes("revert"))]).toEqual([1, tt("changes.revertTitle", { path: "notes.txt" }), [["", tt("changes.revertBodyNew")], ["cf-note", tt("changes.revertNote")]], false]);
    page.answer = true;
    // (Stage 12.5e) the file's diff still under way: Revert waits for it (the button locked) and POSTs after it — else
    // the revert lands first and the diff's GET is a 404 in the console (CI run 49472062610). Old code: POSTed at once
    let diffDone!: (v: unknown) => void;
    W.fakeApi({ [URL7]: LIST, [diffUrl("notes.txt")]: () => new Promise((r) => { diffDone = r; }) });
    await act(async () => { await store.loadChanges(); });
    await act(async () => { $("ch-back").click(); });
    await act(async () => { row("notes.txt").click(); });
    W.fakeApi({ [URL7]: { ...LIST, files: LIST.files.slice(0, 1) }, "/api/sessions/7/changes/revert": () => ({ kind: "deleted" }) });
    await act(async () => { $("ch-revert").click(); });
    expect([W.calls.includes("/api/sessions/7/changes/revert"), ($("ch-revert") as HTMLButtonElement).disabled]).toEqual([false, true]);
    await act(async () => { diffDone(DIFF); });
    await waitFor(() => expect($("ch-meta").textContent).toBe(tt("changes.revertedDeleted", { path: "notes.txt" })));
    expect([$("ch-meta").className, $("ch-back").hidden, W.calls.includes("/api/sessions/7/changes/revert"), document.activeElement?.id]).toEqual(["fv-meta ch-ok", true, true, "ch-body"]);
    W.fakeApi({ [URL7]: LIST, [diffUrl("src/a.ts")]: DIFF, "/api/sessions/7/changes/revert": Object.assign(new Error("busy"), { code: "session_busy" }) });
    await act(async () => { await store.loadChanges(); });
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect($("ch-revert").hidden).toBe(false));
    await act(async () => { $("ch-revert").click(); });
    await waitFor(() => expect($("ch-meta").className).toBe("fv-meta ch-err"));
    expect([$("ch-meta").textContent, ($("ch-revert") as HTMLButtonElement).disabled]).toEqual([tt("changes.revertFailed", { error: L().requestErrorText("session_busy", "busy") }), false]);
    await shut();
  });

  test("Esc closes it (#aside's: the layer off, the focus on the opener); outside git and with no commits: their notes", async () => {
    await openView();
    await key("Escape", $("ch-body"));
    expect([host.hidden, aside.hidden, app.inert, page.layers.length, document.activeElement?.id]).toEqual([true, true, false, 0, "opener"]);
    W.fakeApi({ [URL7]: { git: false, files: [], more: 0, piOnly: [] } });
    await act(async () => { openChanges(); });
    await waitFor(() => expect([...document.querySelectorAll("#ch-body .fv-note")].map((p) => p.textContent)).toEqual([tt("changes.notGit"), tt("changes.nonePi")]));
    expect($("ch-meta").textContent).toBe(""); // (Stage 10.1c: nothing to count — the body says it, once)
    await shut();
  });
  test("(Stage 8.8s) an answer without files / piOnly counts 0 (lib changeCount), drawn without throwing", async () => {
    W.fakeApi({ [URL7]: { git: false } });
    await act(async () => { openChanges(); });
    await waitFor(() => expect([...document.querySelectorAll("#ch-body .fv-note")].pop()?.textContent).toBe(tt("changes.nonePi")));
    expect($("ch-meta").textContent).toBe("");
    await shut();
    W.fakeApi({ [URL7]: { git: true } });
    await act(async () => { openChanges(); });
    await waitFor(() => expect([...document.querySelectorAll("#ch-body .fv-note")].pop()?.textContent).toBe(tt("changes.none")));
    expect($("ch-meta").textContent).toBe("");
    await shut();
  });
  test("(Stage 11.6c, RV2 #2) two loads of one open panel: the older one's late answer neither draws nor counts", async () => {
    page.current = "7";
    await openView();
    let late!: (v: unknown) => void;
    W.fakeApi({ [URL7]: () => new Promise((r) => { late = r; }) });
    let first!: Promise<void>;
    await act(async () => { first = store.loadChanges(); }); // a run ended: its list is slow
    W.fakeApi({ [URL7]: { ...LIST, files: LIST.files.slice(0, 1) } }); // a Revert's list: back first
    await act(async () => { await store.loadChanges(); });
    await act(async () => { late(LIST); await first; });
    expect([document.querySelectorAll("#ch-body .ch-row").length, changes.getState().counts["7"]]).toEqual([3, 3]);
    await shut();
  });
});

describe("the tab in #aside (Stage 9.9b, D465) and its places (D481)", () => {
  test("a tab in #aside: #app not inert, Esc closes, the focus back; the tab row's close, another tab, the tab picked", async () => {
    await openView();
    expect([app.inert, host.matches(MODALS), aside.hidden]).toEqual([false, false, false]);
    // not modal: the focus may leave it (no Tab ring) and it stays open
    opener.focus();
    await key("Tab", opener);
    expect([changes.getState().open, document.activeElement?.id]).toEqual([true, "opener"]);
    // Esc in the tab closes it; the focus back where it opened from
    await act(async () => { $("aside-tab-changes").focus(); });
    await key("Escape", $("aside-tab-changes"));
    expect([changes.getState().open, host.hidden, aside.hidden, page.layers.length, document.activeElement?.id]).toEqual([false, true, true, 0, "opener"]);
    // the tab row's close
    await openView();
    await act(async () => { aside.querySelector<HTMLButtonElement>(".ph-close")!.click(); });
    expect([changes.getState().open, host.hidden, aside.hidden, document.activeElement?.id]).toEqual([false, true, true, "opener"]);
    // another tab: the view closes (#changes hidden), #aside stays; the Changes tab picked again: it opens on the session
    // (order: the tab row ascending — Changes is 20, a tab at 10 comes before it, one at 30 after)
    await act(async () => { asideReg.asideTab("t-other", () => "Other", async () => ({ default: () => createElement("p", { id: "t-other-body" }, "other") }), 30); asideReg.asideTab("t-first", () => "First", async () => ({ default: () => null }), 10); });
    expect(asideReg.tabs.map((x) => [x.name, x.order])).toEqual([["t-first", 10], ["changes", 20], ["t-other", 30]]);
    await openView();
    await act(async () => { $("aside-tab-t-other").click(); });
    await waitFor(() => expect(document.getElementById("t-other-body")).not.toBeNull());
    expect([changes.getState().open, host.hidden, aside.hidden, page.layers.length]).toEqual([false, true, false, 0]);
    W.fakeApi({ [URL7]: LIST });
    await act(async () => { $("aside-tab-changes").click(); });
    await waitFor(() => expect(document.querySelectorAll("#ch-body .ch-row").length).toBeGreaterThan(0));
    expect([changes.getState().open, changes.getState().sid, host.hidden]).toEqual([true, "7", false]);
    await shut();
    expect([aside.hidden, asideReg.asideOpen()]).toEqual([true, null]);
  });

  test("the tab's places: rowLead / rowTail / foot parts drawn, a diff decorator sees each line's side and numbers, one primary", async () => {
    const slots = await import("../web/features/changes/slots.ts");
    const Lead = ({ row: r, sid }: { row: { path: string }; sid: string }) => createElement("input", { type: "checkbox", className: "t-lead", "data-p": r.path, "data-sid": sid });
    const Tail = ({ row: r }: { row: { path: string } }) => createElement("span", { className: "t-tail" }, r.path);
    const Foot = ({ id, start }: { id: string; start: number }) => {
      const [want, setWant] = useState(start);
      return createElement("button", { type: "button", id: `t-${id}`, className: slots.useFootLook(id, want), onClick: () => setWant(30) }, id);
    };
    const seen: unknown[] = [];
    let undone = 0;
    const off = slots.onDiffDrawn((root, info) => {
      seen.push([info, [...root.querySelectorAll<HTMLElement>(".ln")].map((l) => [l.dataset.side, l.dataset.lnOld, l.dataset.lnNew, [...l.querySelectorAll<HTMLElement>(".no")].map((n) => n.tabIndex)])]);
      return () => { undone++; };
    });
    await act(async () => {
      part(slots.ROW_LEAD, Lead, { order: 12 });
      part(slots.ROW_TAIL, Tail, { order: 16 });
      part(slots.FOOT, () => createElement(Foot, { id: "b", start: 0 }), { order: 24 });
      part(slots.FOOT, () => createElement(Foot, { id: "a", start: 20 }), { order: 22 });
      part(slots.DIFF_PARTS, ({ root, drawn, path }: { root: HTMLElement | null; drawn: number; path: string }) => createElement("span", { id: "t-dp" }, `${path}:${drawn}:${root ? root.querySelectorAll(".ln").length : 0}`), { order: 16 });
    });
    await openView();
    // a row: its lead, its button, its tail — the lead never inside the button
    const li = row("src/a.ts").parentElement!;
    expect([li.tagName, li.className, [...li.children].map((c) => c.className)]).toEqual(["LI", "ch-item", ["t-lead", "ch-row", "t-tail"]]);
    expect([(li.firstElementChild as HTMLElement).dataset.p, (li.firstElementChild as HTMLElement).dataset.sid, row("src/a.ts").querySelector("input")]).toEqual(["src/a.ts", "7", null]);
    // the band: in order, one primary (the largest want); a larger want takes it
    const band = document.querySelector("#ch-panel > .pf")!;
    expect([...band.querySelectorAll("button")].map((b) => [b.id, b.className])).toEqual([["t-a", "btn btn-primary"], ["t-b", "btn"]]);
    await act(async () => { $("t-b").click(); });
    expect([...band.querySelectorAll("button")].map((b) => b.className)).toEqual(["btn", "btn btn-primary"]);
    // (Stage 10.8e, R104 #16) a sheet over the band (push's, commit's, a PR's) has the screen's one filled button: the
    // band's is outlined while one shows (a hairline, not filled), and filled again once it closed
    const { Sheet } = await import("../web/core/sheet.tsx");
    const sheetAt = document.createElement("div");
    document.body.append(sheetAt);
    const sheet = (open: boolean) => createElement(Sheet, { id: "t-sheet", box: "t-box", panel: "t-pnl", title: "t-title", layer: "t-sheet", state: { open, opener: null, refocus: false }, onBack: () => {} });
    const shown = W.render(sheet(true), { container: sheetAt });
    expect([...band.querySelectorAll("button")].map((b) => b.className)).toEqual(["btn", "btn btn-outline"]);
    await act(async () => { shown.rerender(sheet(false)); });
    expect([...band.querySelectorAll("button")].map((b) => b.className)).toEqual(["btn", "btn btn-primary"]);
    await act(async () => { shown.rerender(sheet(true)); });
    expect(band.querySelector(".btn-primary")).toBeNull();
    await act(async () => { shown.unmount(); });
    expect([...band.querySelectorAll("button")].map((b) => b.className)).toEqual(["btn", "btn btn-primary"]);
    sheetAt.remove();
    // a diff: each line's side and numbers, its number cells focusable by a click; the parts see its root
    W.fakeApi({ [URL7]: LIST, [diffUrl("src/a.ts")]: DIFF });
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect(seen.length).toBe(1));
    expect(seen[0]).toEqual([{ sid: "7", path: "src/a.ts", status: "M" }, [["new", "1", "1", [-1, -1]], ["old", "2", undefined, [-1, -1]], ["new", undefined, "2", [-1, -1]]]]);
    expect([$("t-dp").textContent, undone]).toEqual(["src/a.ts:1:3", 0]);
    await act(async () => { $("ch-back").click(); });
    expect([undone, document.getElementById("t-dp")]).toEqual([1, null]);
    off();
    await shut();
  });
});

describe("the count after a run", () => {
  test("an idle state with a newer tool call counts again (not busy -> idle alone); a session opened mid-run counts at its first idle", async () => {
    const state = page.hookFns.get("state")!;
    await enter("7", { [URL7]: LIST });
    await waitFor(() => expect(changeLooks.size).toBe(0));
    W.calls.length = 0;
    await act(async () => { state({ busy: false, items: [{ entryId: 3, type: "answer" }] }); }); // (just opened: seen)
    await act(async () => { state({ busy: false, items: [{ entryId: 3, type: "answer" }, { entryId: 4, type: "answer" }] }); });
    expect(W.calls).toEqual([]);
    await act(async () => { state({ busy: false, items: [{ entryId: 5, type: "tool" }] }); });
    expect(W.calls).toEqual([URL7]);
    await waitFor(() => expect(changeLooks.size).toBe(0));
    // (Stage 11.7v) a run's end heard while this tab deletes the session: not asked (it would land after the delete: a 404)
    page.deleting = "7";
    try { await act(async () => { state({ busy: false, items: [{ entryId: 6, type: "tool" }] }); }); } finally { page.deleting = null; }
    await waitFor(() => expect(changeLooks.size).toBe(0));
    expect(W.calls).toEqual([URL7]);
    await enter("7", { [URL7]: LIST });
    await waitFor(() => expect(changeLooks.size).toBe(0));
    W.calls.length = 0;
    await act(async () => { state({ busy: true, items: [] }); state({ busy: false, items: [{ entryId: 1, type: "answer" }] }); });
    expect(W.calls).toEqual([URL7]);
    await waitFor(() => expect(changeLooks.size).toBe(0));
  });

  test("a count asked while one runs: once more after it; a deleted session's look asks nothing again and counts nothing", async () => {
    let release: (v: unknown) => void = () => {};
    W.fakeApi({ [URL7]: () => new Promise((r) => { release = r; }) });
    W.calls.length = 0;
    await act(async () => { refreshChangeCount("7"); refreshChangeCount("7"); });
    expect([W.calls.length, changeLooks.get("7")?.again]).toEqual([1, true]);
    W.fakeApi({ [URL7]: LIST });
    await act(async () => { release(LIST); });
    await waitFor(() => expect(W.calls.filter((c) => c === URL7).length).toBe(2)); // (the first, then the asked-again one)
    await waitFor(() => expect(changeLooks.size).toBe(0));
    W.fakeApi({ [URL7]: () => new Promise((r) => { release = r; }) });
    await act(async () => { refreshChangeCount("7"); refreshChangeCount("7"); });
    await act(async () => { page.hookFns.get("sessionForget")!("7"); });
    expect([changeLooks.size, "7" in changes.getState().counts]).toEqual([0, false]);
    W.calls.length = 0;
    await act(async () => { release({ ...LIST, files: [] }); await Promise.resolve(); });
    expect([W.calls, "7" in changes.getState().counts]).toEqual([[], false]);
  });

  test("the open session closed: its count goes, its open view closes, the button hides", async () => {
    await enter("7", { [URL7]: LIST });
    await openView();
    page.current = "";
    await act(async () => { page.hookFns.get("sessionClose")!("7"); });
    expect([changes.getState().open, "7" in changes.getState().counts, btn.hidden]).toEqual([false, false, true]);
  });
});
