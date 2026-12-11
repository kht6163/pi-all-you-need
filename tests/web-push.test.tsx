// related: whole-tree web/features/push/
// Push as React (Stage 3.5e, D116; 3.7w; React since Stage 8.3g): web/features/push in happy-dom with a fake api and a
// fake vanilla page (its hub, overlay registry, SSE, /push, the session menu, extSwitches). Replaces the "app.d/push.js,
// css.d/push.css, the sprite" tests of tests/ui-push.test.ts (registrations, text only and the shared controls with the
// busy flag, the two Stage 3.7w new Function runs of the menu's entry and the joined GET) and its line in
// tests/ui-sheets.test.ts: the same things, run. Security: Push sends exactly the previewed token, sha, acknowledged
// kinds and typed branch; no Enter pushes; Push is never focused by itself; a preview let go of is cancelled on the
// server; a check under way is aborted; the switch turned off cancels a shown preview. Chrome: tests/e2e.d/push.ts.
// Run: bun test tests/web-push.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { decls, spriteDoc } from "./helpers/sheet.ts";
import { code } from "./helpers/code-ast.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = {
  hooks: new Map<string, [number, (...a: any[]) => any]>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  sses: [] as [string, number, string, (ev: any) => unknown][],
  commands: new Map<string, (arg: unknown, sid: string) => unknown>(),
  layers: [] as string[],
  notices: [] as string[],
  ext: [] as string[],
  current: "s1",
  last: null as any,
  switches: [] as { resolve: (v: unknown) => void; reject: (e: unknown) => void }[],
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
document.body.append(opener);
await standInPage({
  on: (name: string, fn: any, order: number) => page.hooks.set(`${name} ${order}`, [order, fn]),
  onSse: (e: string, fn: any, o: { stream: string; order: number }) => page.sses.push([e, o.order, o.stream, fn]),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  command: (name: string, run: any) => page.commands.set(name, run),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  // (app.js sheetOpener: the page's open:overlay overlays close first, this one's among them)
  sheetOpener: () => { for (const [, on, close] of page.overlays) if (on["open:overlay"]) close(); const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { n?.focus(); return !!n; },
  currentSession: () => page.current,
  lastState: () => page.last,
  notice: (m: () => string, kind?: string) => page.notices.push(kind ? `${kind}: ${m()}` : m()),
  openExtension: (id: string) => page.ext.push(id),
  extSwitches: () => new Promise((resolve, reject) => page.switches.push({ resolve, reject })),
  extEventBody: (ev: any) => { try { return JSON.parse(ev.data); } catch { return null; } },
});
afterAll(() => { setPage(null); });

const P = await import("../web/features/push/index.ts");
// (Stage 8.9h, D438) the dialog: a part of place "layers" (it portals itself to the body), drawn for the whole file
const layers = document.createElement("div");
document.body.append(layers);
await W.partsKept("layers", layers);
const S = await import("../web/features/push/store.ts");
const M = await import("../web/core/menus.ts");
// (Stage 8.8y) the body's lazy chunk loaded here, inside act: PushSheet's lazy() then resolves on a microtask of the
// first open's act. Loaded later (slow in a loaded worker), React's retry came outside act and the body stayed empty.
await act(async () => { await import("../web/features/push/dialog.ts"); await import("../web/features/push/Body.tsx"); });
const D = await import("../web/features/push/dialog.ts");

const H = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const ready = (o: Record<string, unknown> = {}) => ({ preview: {
  stage: "ready", token: TOKEN, repo: "acme/api", remote: "origin", remotes: ["origin", "upstream"], private: false, defaultBranch: "main", branch: "release/login", sha: H, newBranch: true,
  target: "same", ahead: 1, commits: [{ sha7: "0123456", subject: "<b>Add</b> login", author: "A", authorEmail: "a@x", committer: "A", committerEmail: "a@x" }], more: 0,
  diffstat: { files: 2, added: 3, removed: 0 }, warnings: [{ kind: "ci_config", path: ".gitmodules" }], needs: { acks: ["ci_config"], retype: "branch" }, expiresAt: 5, ...o,
} });
const target = { preview: { stage: "target", token: TOKEN, repo: "acme/api", private: false, target: "first", needs: { retype: "repo", acks: [] }, expiresAt: 9 } };

type Call = { path: string; method: string; body: any; signal?: AbortSignal };
let calls: Call[] = [];
let answer: (c: Call) => unknown;
beforeEach(() => {
  calls = [];
  page.notices = []; page.ext = [];
  answer = () => { throw new Error("HTTP 404"); };
  W.fakeApi({});
  const { setApi } = require("../web/core/api.ts");
  setApi(async (path: string, init?: RequestInit) => {
    const c: Call = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, signal: init?.signal ?? undefined };
    calls.push(c);
    const v = answer(c);
    return v;
  });
});
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const actBtn = (a: string) => document.querySelector(`#psh-body [data-psh-act="${a}"]`) as HTMLButtonElement | null;
// (Stage 8.8y) the frame draws data-phase before the body's lazy chunk is there (store.ts): a phase counts once the body
// shows it — waiting for the attribute alone read a body not drawn yet when the chunk came late (a loaded worker)
const phase = () => { const b = $("psh-body"); return b?.firstElementChild ? b.dataset.phase : undefined; };
const posts = () => calls.filter((c) => c.method === "POST").map((c) => c.body);
const type = (v: string) => fireEvent.change(document.querySelector('#psh-body [data-ui-key="psh-retype"]')!, { target: { value: v } });
async function close() { await act(async () => { S.closePush(false); }); }
afterEach(close); // (a failed test leaves no dialog open for the next)

/** The open session's dialog with the switch on and the server's answers: GET, then the previews in turn. */
async function open(previews: unknown[], remote = "") {
  const q = [...previews];
  answer = (c) => {
    if (c.method === "GET") return { enabled: true };
    if (c.body.action === "cancel") return { ok: true };
    if (c.body.action === "push") return { ok: true, pushed: { repo: "acme/api", branch: "release/login", sha: H, newBranch: true, compareUrl: "https://github.com/acme/api/compare/main...release/login" } };
    const n = q.shift();
    if (n instanceof Error) throw n;
    return n;
  };
  opener.focus();
  await act(async () => { P.openPush(remote); });
  await waitFor(() => expect(S.push.getState().open).toBe(true));
}

describe("Stage 8.3g: push (React)", () => {
  test("registrations at push.js's orders; the overlay's occasions; SSE extensions 108 and open 118; /push; the markup, the sprite and the CSS kept", () => {
    expect([...page.hooks.keys()].sort()).toEqual(["launcher 68", "sessionClose 168", "sessionMenu 68", "sessionOpen 178"]);
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["push", { login: 68, hashchange: 28, "open:overlay": 18, "open:menu": 18, "open:launcher": 38, "open:settings": 48, settings: 38 }]]);
    expect(page.sses.map(([e, o, s]) => `${e} ${o} ${s}`)).toEqual(["extensions 108 both", "open 118 both"]);
    expect([...page.commands.keys()]).toEqual(["push"]);
    // the frame is in the page, hidden; the upload icon in index.html's sprite
    expect([$("psh-dialog").hidden, $("psh-dialog").className, document.querySelector("#psh-dialog .cf-panel")!.className]).toEqual([true, "confirm psh-dialog", "cf-panel psh-panel"]);
    // (Stage 11.7e, D585) the sprite parsed, the feature's code as names (JSX tags and attributes too), the CSS as rules
    expect(spriteDoc().querySelector("symbol#i-upload")?.getAttribute("viewBox")).toBe("0 0 24 24");
    const dir = "web/features/push", names = code(readdirSync(join(ROOT, dir)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`)).names;
    for (const bad of ["innerHTML", "dangerouslySetInnerHTML", "autoFocus", "autofocus", "style", "select", "input", "confirmDanger"]) expect([bad, names.has(bad)]).toEqual([bad, false]);
    // CSS: server strings bidi-isolated, phone-width buttons, colours by data-*
    const PSH = { file: "features/push/push.css" };
    expect([".psh-repo-name", ".psh-subject", ".psh-error"].map((s) => [s, decls(s, PSH)?.["unicode-bidi"]])).toEqual([".psh-repo-name", ".psh-subject", ".psh-error"].map((s) => [s, "isolate"]));
    expect([!!decls(".psh-vis[data-vis=public]", PSH), !!decls(".psh-kind[data-kind=new]", PSH), decls(".psh-error[data-tone=info]", PSH)]).toEqual([true, true, { color: "var(--fg)" }]);
    expect(decls(".psh-actions .btn", { ...PSH, wrap: "@media (max-width: 599px)" })).toEqual({ flex: "1 1 auto", "justify-content": "center", height: "44px" });
    // (extListTaken -> the port "pushFromExtList": covered by web-page-app.test.ts "the lent extListTaken hands Settings > Extensions' list to spend, push and session-tags")
  });

  test("Stage 3.7w: the open session menu's Push entry follows the switch (shown, hidden: web/core/menus.ts setHidden; the host places it and moves the focus, tests/web-menus.test.tsx); Settings > Extensions' own list sets it", () => {
    const entries = ["rename", "find", "push"].map((a) => ({ act: a, icon: "x", hidden: a === "push", refocus: true, run: () => {} }));
    const show = (id: string) => M.menuStore.setState({ menu: { kind: "session", arg: { id }, button: opener, at: null, entries, hidden: {}, n: 1 } });
    const pushHidden = () => { const m = M.openMenu(); return !m || M.isHidden(m, entries[2]!); };
    show("s1");
    S.sw.on = null;
    P.takePushOn(true);
    expect(pushHidden()).toBe(false);
    P.takePushOn(false);
    expect(pushHidden()).toBe(true);
    const seq = S.sw.seq;
    P.pushFromExtList({ extensions: [{ id: "push", on: true }] });
    expect([pushHidden(), S.sw.seq]).toEqual([false, seq + 1]);
    // another session's menu (a card's ⋯), a subagent's, a closed menu: no Push
    show("s2"); P.takePushOn(false); P.takePushOn(true);
    expect(pushHidden()).toBe(true);
    show("s1"); page.last = { subagentOf: "p" }; P.takePushOn(false); P.takePushOn(true);
    expect(pushHidden()).toBe(true);
    page.last = null; M.menuStore.setState({ menu: null }); P.takePushOn(false); P.takePushOn(true);
    expect(M.openMenu()).toBe(null);
    // the menu hook builds the entry hidden unless shown; the launcher only while on, not for a subagent
    const built: any[] = [];
    page.hooks.get("sessionMenu 68")![1]({ item: (o: any) => built.push(o) }, { id: "s1" });
    page.hooks.get("sessionMenu 68")![1]({ item: (o: any) => built.push(o) }, { id: "s2" });
    expect(built.map((o) => [o.act, o.icon, o.label, o.hidden])).toEqual([["push", "upload", "push.menu", false], ["push", "upload", "push.menu", true]]);
    const acts: string[] = [];
    page.hooks.get("launcher 68")![1]({ act: (label: string) => acts.push(label) });
    S.sw.on = false;
    page.hooks.get("launcher 68")![1]({ act: (label: string) => acts.push(label) });
    expect(acts).toEqual([tt("push.menu")]);
    // an event's list: extEventBody's parse, a newer seq
    page.sses.find(([e]) => e === "extensions")![3]({ data: JSON.stringify({ extensions: [{ id: "push", on: true }] }) });
    expect(S.sw.on).toBe(true);
    page.sses.find(([e]) => e === "extensions")![3]({ data: "{" });
    expect(S.sw.on).toBe(true);
  });

  test("Stage 3.7w review: a menu opened while the switch is not known joins the GET under way (one request); a failed GET is asked again at the next open", async () => {
    page.switches = []; S.sw.on = null; S.sw.loading = 0;
    const openEv = page.sses.find(([e]) => e === "open")![3];
    const menuHook = page.hooks.get("sessionMenu 68")![1];
    const first = openEv({});
    menuHook({ item() {} }, { id: "s1" }); menuHook({ item() {} }, { id: "s1" });
    expect(page.switches.length).toBe(1);
    page.switches[0]!.resolve({ extensions: [{ id: "push", on: true }] });
    await first;
    expect(S.sw.on).toBe(true);
    S.sw.on = null;
    const f2 = openEv({});
    page.switches[1]!.reject(new Error("net"));
    await f2;
    menuHook({ item() {} }, { id: "s1" }); menuHook({ item() {} }, { id: "s1" });
    expect(page.switches.length).toBe(3);
    page.switches[2]!.resolve({ extensions: [{ id: "push", on: false }] });
    await waitFor(() => expect(S.sw.on).toBe(false));
    // an older GET's late answer is left out after an event
    S.sw.on = null;
    const f3 = openEv({});
    P.pushFromExtList({ extensions: [{ id: "push", on: true }] });
    page.switches[3]!.resolve({ extensions: [{ id: "push", on: false }] });
    await f3;
    expect(S.sw.on).toBe(true);
  });

  test("the target typed (Continue only then), the preview (the warning's check, the branch typed: Push only then; no Enter pushes; Close focused, not Push), Push sends exactly what was previewed; the compare link", async () => {
    await open([target, ready()]);
    await waitFor(() => expect(phase()).toBe("target"));
    expect([document.querySelector("#psh-body .psh-repo-name")!.textContent, (document.querySelector("#psh-body .psh-vis") as HTMLElement).dataset.vis, actBtn("continue")!.disabled, page.layers]).toEqual(["acme/api", "public", true, ["push"]]);
    expect(calls.map((c) => [c.method, c.path, c.body?.action])).toEqual([["GET", "/api/sessions/s1/push", undefined], ["POST", "/api/sessions/s1/push", "preview"]]);
    await act(async () => { type("acme/ap"); });
    expect(actBtn("continue")!.disabled).toBe(true);
    await act(async () => { type("ACME/api"); });
    expect(actBtn("continue")!.disabled).toBe(false);
    // Enter in the field goes nowhere
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    document.querySelector('#psh-body [data-ui-key="psh-retype"]')!.dispatchEvent(ev);
    expect([ev.defaultPrevented, posts().length]).toEqual([true, 1]);
    await act(async () => { fireEvent.click(actBtn("continue")!); });
    await waitFor(() => expect(phase()).toBe("ready"));
    expect(posts().at(-1)).toEqual({ action: "preview", token: TOKEN, retype: "ACME/api" });
    // the ready preview: text only, the remote picker, Close focused (never Push), the panel at its top
    expect([document.querySelector("#psh-body .psh-subject")!.textContent, document.querySelectorAll("#psh-body .psh-subject b").length]).toEqual(["<b>Add</b> login", 0]);
    expect([document.activeElement?.id, actBtn("push")!.disabled, actBtn("push")!.textContent]).toEqual(["psh-close", true, tt("push.pushN", { count: 1 })]);
    // (Stage 10.1c) one way to close (the head's ×, focused): no Cancel beside Push
    expect(actBtn("cancel")).toBe(null);
    expect([...document.querySelectorAll('#psh-body [role="radio"]')].map((b) => [b.getAttribute("data-ui-key"), b.getAttribute("aria-checked")])).toEqual([["psh-remote:origin", "true"], ["psh-remote:upstream", "false"]]);
    await act(async () => { fireEvent.click(document.querySelector('#psh-body [data-ui-key="psh-ack:ci_config"]')!); });
    expect(actBtn("push")!.disabled).toBe(true);
    await act(async () => { type("release/login"); });
    expect(actBtn("push")!.disabled).toBe(false);
    await act(async () => { fireEvent.click(actBtn("push")!); });
    await waitFor(() => expect(phase()).toBe("done"));
    expect(posts().at(-1)).toEqual({ action: "push", token: TOKEN, sha: H, acks: ["ci_config"], retype: "release/login" });
    const a = document.querySelector("#psh-body .psh-compare") as HTMLAnchorElement;
    expect([a.href, a.target, a.rel]).toEqual(["https://github.com/acme/api/compare/main...release/login", "_blank", "noopener noreferrer"]);
    // done: closing cancels nothing; Esc closes, the focus back to where it was opened from
    fireEvent.keyDown($("psh-body"), { key: "Escape" });
    await waitFor(() => expect($("psh-dialog").hidden).toBe(true));
    expect([posts().filter((b) => b.action === "cancel").length, document.activeElement?.id, page.layers]).toEqual([0, "opener", []]);
  });

  test("Stage 9.9f: onPushed after done — an opener's (PR create's) hook runs once, with what landed; a refused push or a close does not run it", async () => {
    const got: unknown[] = [];
    const q = [ready({ needs: { acks: [], retype: "" }, warnings: [] })];
    answer = (c) => (c.method === "GET" ? { enabled: true } : c.body.action === "push" ? { ok: true, pushed: { repo: "acme/api", branch: "release/login", sha: H, newBranch: true, compareUrl: "" } } : c.body.action === "cancel" ? { ok: true } : q.shift());
    opener.focus();
    await act(async () => { P.openPush("", { onPushed: (d) => got.push(d) }); });
    await waitFor(() => expect(phase()).toBe("ready"));
    expect(got).toEqual([]);
    await act(async () => { fireEvent.click(actBtn("push")!); });
    await waitFor(() => expect(phase()).toBe("done"));
    expect(got).toEqual([{ repo: "acme/api", branch: "release/login", sha: H, sha7: H.slice(0, 7), newBranch: true, compareUrl: "" }]);
    await close();
    // closed before its push: nothing
    const got2: unknown[] = [];
    q.push(ready({ needs: { acks: [], retype: "" }, warnings: [] }));
    await act(async () => { P.openPush("", { onPushed: (d) => got2.push(d) }); });
    await waitFor(() => expect(phase()).toBe("ready"));
    await close();
    expect(got2).toEqual([]);
  });

  test("a preview let go of is cancelled on the server: closed, another remote (awaited, before the new one), Check again, an answer not read, the switch turned off; a check under way is aborted", async () => {
    await open([ready({ needs: { acks: [] }, warnings: [] }), ready({ remote: "upstream", needs: { acks: [] }, warnings: [] })]);
    await waitFor(() => expect(phase()).toBe("ready"));
    await act(async () => { fireEvent.click(document.querySelector('#psh-body [data-ui-key="psh-remote:upstream"]')!); });
    await waitFor(() => expect(phase()).toBe("ready"));
    expect(posts().slice(1)).toEqual([{ action: "cancel", token: TOKEN }, { action: "preview", remote: "upstream" }]);
    await close();
    expect(posts().at(-1)).toEqual({ action: "cancel", token: TOKEN });
    // an answer not read: its preview goes too
    calls = [];
    await open([{ preview: { stage: "done", token: "Tok123" } }]);
    await waitFor(() => expect(phase()).toBe("error"));
    await waitFor(() => expect(posts()).toEqual([{ action: "preview" }, { action: "cancel", token: "Tok123" }]));
    await close();
    // the switch turned off while a preview shows: cancelled, "off"; on again: it previews
    calls = [];
    S.sw.on = true;
    await open([ready({ needs: { acks: [] }, warnings: [] }), ready({ needs: { acks: [] }, warnings: [] })]);
    await waitFor(() => expect(phase()).toBe("ready"));
    await act(async () => { P.takePushOn(false); });
    expect([phase(), posts().at(-1)]).toEqual(["off", { action: "cancel", token: TOKEN }]);
    await act(async () => { P.takePushOn(true); });
    await waitFor(() => expect(phase()).toBe("ready"));
    await close();
    // a check under way: Close aborts the request (the server stops its git)
    calls = [];
    let hold: () => void = () => {};
    answer = (c) => (c.method === "GET" ? { enabled: true } : c.body.action === "preview" ? new Promise((_, rej) => { hold = () => rej(new Error("aborted")); c.signal!.addEventListener("abort", () => hold()); }) : { ok: true });
    await act(async () => { P.openPush(); });
    await waitFor(() => expect(phase()).toBe("checking"));
    const sig = calls.at(-1)!.signal!;
    expect(sig.aborted).toBe(false);
    await act(async () => { fireEvent.click(actBtn("cancel")!); });
    expect([sig.aborted, $("psh-dialog").hidden]).toEqual([true, true]);
  });

  test("(Stage 11.6g, RV4 #5) a cancel the server did not hear says so in the notice line (neutral: the preview ends when it expires)", async () => {
    await open([ready({ needs: { acks: [] }, warnings: [] })]);
    await waitFor(() => expect(phase()).toBe("ready"));
    const was = answer;
    answer = (c) => { if (c.method === "POST" && c.body.action === "cancel") throw new Error("HTTP 502"); return was(c); };
    const { pushErrorText } = await import("../web/lib/push.ts");
    await close();
    await waitFor(() => expect(page.notices).toEqual([`info: ${W.I18N.t("push.cancelFailed", { error: pushErrorText(undefined, "HTTP 502", undefined) })}`]));
    expect(posts().at(-1)).toEqual({ action: "cancel", token: TOKEN });
  });

  test("the switch off, a subagent's session, refusals (neutral up to date; the terminal hints); a push refused after the dialog closed goes to the notice line", async () => {
    answer = () => ({ enabled: false });
    await act(async () => { P.openPush(); });
    await waitFor(() => expect(phase()).toBe("off"));
    expect([document.querySelector("#psh-body .psh-off")!.textContent, posts().length]).toEqual([tt("push.off"), 0]);
    await act(async () => { fireEvent.click(actBtn("extensions")!); });
    expect([page.ext, $("psh-dialog").hidden]).toEqual([["push"], true]);
    answer = () => ({ enabled: true, refused: "push_subagent" });
    await act(async () => { P.openPush(); });
    await waitFor(() => expect(phase()).toBe("refused"));
    await close();
    for (const [code, params, role, hint] of [["push_up_to_date", {}, "status", ""], ["push_ci_files", { paths: ["a"] }, "alert", "push.terminalHintCi"], ["push_ci_files", { paths: ["a"], stale: 1 }, "alert", ""], ["push_lfs", {}, "alert", "push.terminalHintLfs"]] as const) {
      await open([Object.assign(new Error("x"), { code, params })]);
      await waitFor(() => expect(phase()).toBe("error"));
      const p = document.querySelector("#psh-body .psh-error") as HTMLElement;
      expect([code, p.getAttribute("role"), p.dataset.tone ?? "", document.querySelector("#psh-body .field-hint")?.textContent ?? ""]).toEqual([code, role, role === "status" ? "info" : "", hint ? tt(hint) : ""]);
      await close();
    }
    // closed while pushing: the refusal is said in the notice line
    let reject: (e: Error) => void = () => {};
    await open([ready({ needs: { acks: [] }, warnings: [] })]);
    await waitFor(() => expect(phase()).toBe("ready"));
    answer = () => new Promise((_, rej) => { reject = rej; });
    await act(async () => { fireEvent.click(actBtn("push")!); });
    expect(phase()).toBe("pushing");
    await close();
    expect(posts().filter((b) => b.action === "cancel").length).toBe(0); // (a push under way is left to finish)
    await act(async () => { reject(Object.assign(new Error("x"), { code: "push_rejected", params: { reason: "stale" } })); });
    await waitFor(() => expect(page.notices.length).toBe(1));
    expect(page.notices[0]).toContain("acme/api");
  });

  test("/push [origin|upstream]: the dialog with that remote, a usage line otherwise; another session or none closes it", async () => {
    const run = page.commands.get("push")!;
    expect(String((await run("fork", "s1") as () => string)())).toBe(tt("push.cmdUsage"));
    answer = (c) => (c.method === "GET" ? { enabled: true } : new Promise(() => {}));
    await act(async () => { await run("upstream", "s1"); });
    await waitFor(() => expect(posts()).toEqual([{ action: "preview", remote: "upstream" }]));
    await act(async () => { page.hooks.get("sessionOpen 178")![1](); });
    expect($("psh-dialog").hidden).toBe(true);
    page.current = "";
    await act(async () => { P.openPush(); });
    expect(S.push.getState().open).toBe(false);
    page.current = "s1";
  });
});
