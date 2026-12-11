// related: whole-tree web/features/pr-watch/
// PR watch as React (Stage 3.3j, 3.4k; React since Stage 8.3g): web/features/pr-watch in happy-dom with a fake api and a
// fake vanilla page (its hub, overlay registry, /watch, the notice line). Replaces tests/ui-pr-watch.test.ts's
// "registrations ..." and "the pill and the icon ..." tests and its /watch stop (prwFind) new Function run, and
// pr-watch's row of tests/ui-sheets.test.ts: the same things, run. Chrome: tests/e2e.d/pr-watch.ts.
// Run: bun test tests/web-pr-watch.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { cssRules, decls, pageDoc, spriteDoc } from "./helpers/sheet.ts";
import { code } from "./helpers/code-ast.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = {
  hooks: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  commands: new Map<string, (arg: unknown, sid: string) => any>(),
  layers: [] as string[],
  notices: [] as string[],
  ext: [] as string[],
  current: "s1",
  last: null as any,
};
const app = document.createElement("div");
app.id = "app";
const sched = document.createElement("button");
sched.id = "sched-chip";
app.append(sched);
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
document.body.append(opener);
await standInPage({
  on: (name: string, fn: any, order: number) => page.hooks.set(`${name} ${order}`, fn),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  command: (name: string, run: any) => page.commands.set(name, run),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  sheetOpener: () => { for (const [, on, close] of page.overlays) if (on["open:overlay"]) close(); const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { n?.focus(); return !!n; },
  currentSession: () => page.current,
  lastState: () => page.last,
  notice: (m: () => string) => page.notices.push(m()),
  openExtension: (id: string) => page.ext.push(id),
});
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/pr-watch/index.ts"); });
// (Stage 8.9h, D438) the pill's part (place topbar.beforeSched: drawn here in a box right before #sched-chip) and the
// dialog's (place layers: it portals itself to the body), drawn for the whole file as the page keeps them
const beforeSched = document.createElement("span"), layers = document.createElement("div");
sched.before(beforeSched);
document.body.append(layers);
await W.partsKept("topbar.beforeSched", beforeSched);
await W.partsKept("layers", layers);
const S = { ...(await import("../web/features/pr-watch/store.ts")), ...(await import("../web/features/pr-watch/actions.ts")) };
const { setApi } = await import("../web/core/api.ts");

const watch = (id: number, number: number, o: Record<string, unknown> = {}) => ({ id, repo: "o/n", number, url: `https://github.com/o/n/pull/${number}`, title: `<b>T${number}</b>`, branch: "feat-x", status: "watching", by: "user", checks: "passed", sent: 0, max: 10, createdAt: 1, ...o });
type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let ws: any[] = [];
let enabled = true;
let fail: Error | null = null;
beforeEach(() => {
  calls = []; page.notices = []; page.ext = []; page.current = "s1"; page.last = null; ws = []; enabled = true; fail = null;
  S.field.typed = "";
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (fail && c.method !== "GET") { const e = fail; fail = null; throw e; }
    let id: number | undefined;
    if (c.method === "POST") { const n = Number(c.body.pr ?? 7); id = 100 + n; ws = [...ws, watch(id, n)]; }
    let stopped = false;
    if (c.method === "DELETE") { const wid = Number(path.split("/").pop()); stopped = ws.some((w) => w.id === wid && w.status === "watching"); ws = ws.filter((w) => w.id !== wid); }
    return { enabled, maxSent: 10, maxPerSession: 2, prWatches: ws, ...(id ? { id } : {}), ...(c.method === "DELETE" ? { stopped } : {}) };
  });
});
afterEach(async () => { await act(async () => { S.resetPrWatch(); }); });
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const btn = (act: string, id?: number) => document.querySelector(`#prw-body [data-prw-act="${act}"]${id ? `[data-prw-id="${id}"]` : ""}`) as HTMLButtonElement | null;
const state = (...list: any[]) => act(() => { page.hooks.get("state 196")!({ prWatches: list }); });
async function open() {
  opener.focus();
  await act(async () => { S.openPrWatch(); });
  await waitFor(() => expect(S.prw.getState().dlg?.loading).toBe(false));
  await waitFor(() => expect(!!$("prw-body").firstChild).toBe(true));
}

describe("Stage 8.3g: PR watch (React)", () => {
  test("registrations at pr-watch.js's orders; the overlay's occasions; /watch; the pill before #sched-chip; the icon in the sprite; CSS; text only", () => {
    expect([...page.hooks.keys()].sort()).toEqual(["launcher 66", "sessionClose 166", "sessionOpen 196", "state 196"]);
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["pr-watch", { login: 66, hashchange: 26, "open:overlay": 16, "open:menu": 16, "open:launcher": 36, "open:settings": 46, settings: 36 }]]);
    expect([...page.commands.keys()]).toEqual(["watch"]);
    expect([$("prw-chip").parentElement === beforeSched && beforeSched.nextElementSibling?.id, $("prw-chip").className, $("prw-chip").hidden, $("prw-chip").getAttribute("aria-haspopup")]).toEqual(["sched-chip", "pill prw-chip", true, "dialog"]);
    expect([$("prw-dialog").hidden, $("prw-dialog").className, document.querySelector("#prw-dialog .cf-panel")!.className]).toEqual([true, "confirm prw-dialog", "cf-panel prw-panel"]);
    // (Stage 11.7e, D585) the sprite and the page parsed, the feature's code as names, the CSS as rules
    expect(spriteDoc().querySelector("symbol#i-git-pull-request")?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(pageDoc().querySelector('[id^="prw-"], [class*="prw-"]')).toBeNull();
    const dir = "web/features/pr-watch", names = code(readdirSync(join(ROOT, dir)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`)).names;
    for (const bad of ["innerHTML", "dangerouslySetInnerHTML", "autoFocus", "style", "confirmDanger"]) expect([bad, names.has(bad)]).toEqual([bad, false]);
    for (const sel of [".prw-panel", ".tool.prw-card .prw-card-text", ".prw-facts"]) expect([sel, !!decls(sel)]).toEqual([sel, true]);
    // (Stage 9.9a, D464) the pill is hidden in the top bar (the overview's PR watch row): its own rules went
    expect([cssRules().some((r) => r.sels.includes(".prw-chip")), decls(".topbar > #prw-chip")?.display]).toEqual([false, "none"]);
    // (the incoming sheet's button reaches the dialog by importing openPrWatch (Stage 8.9g); the card: web/features/transcript/more.tsx, Stage 8.6f)
  });

  test("the pill: the state's watches while a session is open (one: PR #7; several: PR #7 +1, the worst checks), its title; a press opens the dialog", async () => {
    state(watch(1, 7, { checks: "pending" }));
    const b = $("prw-chip");
    expect([b.hidden, b.textContent, b.dataset.status, b.dataset.checks, b.title === b.getAttribute("aria-label")]).toEqual([false, tt("prw.chip", { number: 7 }), "watching", "pending", true]);
    state(watch(1, 7, { checks: "passed" }), watch(2, 8, { checks: "failed" }));
    expect([b.textContent, b.dataset.checks, b.title]).toEqual([tt("prw.chipMore", { number: 7, more: 1 }), "failed", tt("prw.chipTitleMany", { count: 2 })]);
    ws = [watch(1, 7), watch(2, 8)];
    await act(async () => { b.click(); });
    await waitFor(() => expect(document.querySelectorAll("#prw-body .prw-row").length).toBe(2));
    expect([page.layers, $("prw-dialog").hidden]).toEqual([["pr-watch"], false]);
    await act(async () => { page.hooks.get("sessionOpen 196")!(); });
    expect([b.hidden, $("prw-dialog").hidden]).toEqual([true, true]);
  });

  test("the dialog: rows (link with no opener, text only, facts), Stop asks in its row (Cancel focused; Cancel keeps, Stop ends it), start from the field (Enter too), the field emptied, full, the switch off", async () => {
    ws = [watch(1, 7), watch(2, 8, { status: "merged" })];
    state(...ws);
    await open();
    const a = document.querySelector("#prw-body .prw-link") as HTMLAnchorElement;
    expect([a.href, a.target, a.rel, document.querySelector("#prw-body .prw-pr-title")!.textContent, (document.querySelector("#prw-body .prw-status") as HTMLElement).dataset.status]).toEqual(["https://github.com/o/n/pull/7", "_blank", "noopener noreferrer", "<b>T7</b>", "watching"]);
    expect([!!btn("stop", 1), !!btn("dismiss", 2), document.activeElement?.id]).toEqual([true, true, "prw-pr"]);
    await act(async () => { fireEvent.click(btn("stop", 1)!); });
    expect([!!$("prw-ask"), document.activeElement === btn("keep", 1), calls.filter((c) => c.method === "DELETE").length]).toEqual([true, true, 0]);
    await act(async () => { fireEvent.click(btn("keep", 1)!); });
    expect([$("prw-ask"), document.activeElement === btn("stop", 1)]).toEqual([null, true]);
    await act(async () => { fireEvent.click(btn("stop", 1)!); });
    await act(async () => { fireEvent.click(btn("stop-yes", 1)!); });
    await waitFor(() => expect($("prw-msg").textContent).toBe(tt("prw.stopped", { number: 7 })));
    expect([calls.at(-1)!.method, calls.at(-1)!.path, $("prw-msg").hidden, document.querySelectorAll("#prw-body .prw-row").length]).toEqual(["DELETE", "/api/sessions/s1/watch/1", false, 1]);
    // the field: Enter starts it; the field empty again, ready for another
    const f = $("prw-pr") as HTMLInputElement;
    // (Stage 10.2c, FC pr-watch) beside an empty field Watch is an outline; something typed: the filled one
    const look = () => [btn("start")!.classList.contains("btn-primary"), btn("start")!.classList.contains("btn-outline")];
    expect(look()).toEqual([false, true]);
    f.value = "12";
    await act(async () => { fireEvent.input(f); });
    expect(look()).toEqual([true, false]);
    await act(async () => { fireEvent.keyDown(f, { key: "Enter" }); });
    await waitFor(() => expect($("prw-msg").textContent).toBe(tt("prw.started", { number: 12 })));
    expect([calls.at(-1)!.body, ($("prw-pr") as HTMLInputElement).value]).toEqual([{ pr: "12" }, ""]);
    // full: no field (maxPerSession 2: #12 and a new one)
    ($("prw-pr") as HTMLInputElement).value = "";
    await act(async () => { fireEvent.click(btn("start")!); });
    await waitFor(() => expect(!!document.querySelector("#prw-body .prw-full")).toBe(true));
    expect([calls.at(-1)!.body, $("prw-pr")]).toEqual([{}, null]);
    // a refusal says why (error kind)
    await act(async () => { fireEvent.click(btn("stop", 112)!); });
    fail = Object.assign(new Error("x"), { code: "prw_gh_busy" });
    await act(async () => { fireEvent.click(btn("stop-yes", 112)!); });
    await waitFor(() => expect($("prw-msg").className).toBe("pv-meta prw-msg error"));
    // Esc closes it, the focus back to where it was opened from
    fireEvent.keyDown($("prw-body"), { key: "Escape" });
    await waitFor(() => expect($("prw-dialog").hidden).toBe(true));
    expect([document.activeElement?.id, page.layers]).toEqual(["opener", []]);
    // the switch off: the line and its button (Settings > Extensions), no field
    enabled = false;
    await open();
    expect([document.querySelector("#prw-body .prw-off")!.textContent, $("prw-pr")]).toEqual([tt("prw.off"), null]);
    await act(async () => { fireEvent.click(btn("extensions")!); });
    expect([page.ext, $("prw-dialog").hidden]).toEqual([["pr-watch"], true]);
  });

  test("/watch: start (the branch's PR, a number), list (the dialog), stop (the only one, one by number, several: which; none; not watched), usage", async () => {
    const run = page.commands.get("watch")!;
    expect((await run("nonsense words here", "s1"))()).toBe(tt("prw.cmdUsage"));
    await act(async () => { await run("", "s1"); });
    expect([calls.at(-1)!.body, page.notices.at(-1)]).toEqual([{}, tt("prw.started", { number: 7 })]);
    await act(async () => { await run("8", "s1"); });
    expect(calls.at(-1)!.body).toEqual({ pr: "8" });
    expect((await run("stop", "s1"))()).toBe(tt("err.prw_which", { numbers: "#7, #8" }));
    expect((await run("stop 9", "s1"))()).toBe(tt("prw.notWatched", { number: 9 }));
    await act(async () => { await run("stop 8", "s1"); });
    expect([calls.at(-1)!.path, page.notices.at(-1)]).toEqual(["/api/sessions/s1/watch/108", tt("prw.stopped", { number: 8 })]);
    await act(async () => { await run("list", "s1"); });
    expect($("prw-dialog").hidden).toBe(false);
    await act(async () => { S.closePrWatch(); });
    await act(async () => { await run("stop", "s1"); });
    expect((await run("stop", "s1"))()).toBe(tt("prw.none"));
    // prwFind by repository and host (Stage 3.4j/3.4k)
    const w = (id: number, number: number, repo = "o/n", host = "") => ({ id, number, repo, host }) as any;
    const twins = [w(1, 7, "o/n"), w(2, 7, "up/n"), w(3, 7, "o/n", "ghe.example.com")];
    const find = (a: string) => S.prwFind(twins, W.lib.prWatchArg(a));
    expect(find("stop 7")).toEqual({ which: "#7, #7, #7" });
    expect([find("stop UP/n#7"), find("stop ghe.example.com/o/n#7"), find("stop https://ghe.example.com/o/n/pull/7"), find("stop github.com/o/n#7")]).toEqual([{ w: twins[1] }, { w: twins[2] }, { w: twins[2] }, { w: twins[0] }]);
  });

  test("the launcher: the open session's, not a subagent's", () => {
    const acts: string[] = [];
    const L = { act: (label: string) => acts.push(label) };
    page.hooks.get("launcher 66")!(L);
    page.last = { subagentOf: "3" };
    page.hooks.get("launcher 66")!(L);
    page.last = null; page.current = "";
    page.hooks.get("launcher 66")!(L);
    expect(acts).toEqual([tt("prw.menu")]);
  });
});
