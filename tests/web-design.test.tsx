// Design mode's canvas and cards (Stage 4.0b–4.0f, D189; Stage 3.8q's archify card; React since Stage 8.3l, D420):
// web/features/design in happy-dom with a fake api and a fake vanilla page (its hub, SSE, overlays, back stack,
// pnlNote, the composer). Replaces the fragment checks of tests/ui-design.test.ts (the registrations at the 4.0a
// table's orders, the overlays, SSE, /design-open, the viewer's hook; the frame's sandbox, referrer and own URL; the
// bridge: a port on the first load only, only the port listened to, checked messages, picks only in comment mode;
// text edits; versions, compare and its sources parsed inertly; Send to Pi's sent mark) and ui-panels' design lines
// (only a person's open and close recorded). New: D420 — drawing again keeps the frame. Chrome: tests/e2e.d/design*.ts,
// archify-card.ts. The lib's pieces, the CSS and the keys stay in tests/ui-design.test.ts.
// Run: bun test tests/web-design.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor } = W;
const g = globalThis as any;
// (happy-dom loads no frame: the test says when one loaded; its line saying so is dropped)
const consoleError = console.error;
console.error = (...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) consoleError(...a); };
afterAll(() => { console.error = consoleError; });

const page = {
  hooks: [] as [string, number, (...a: any[]) => any][],
  sse: [] as [string, string, number, (ev: { data: unknown }) => unknown][],
  commands: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as string[],
  log: [] as unknown[][],
  current: "5",
  confirm: true,
};
const main = document.createElement("main");
main.className = "main";
const sched = document.createElement("button");
sched.id = "sched-chip";
const text = document.createElement("textarea");
text.id = "text";
document.body.append(sched, main, text);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order, fn]); },
  onSse: (event: string, fn: any, o: { stream: string; order: number }) => { page.sse.push([event, o.stream, o.order, fn]); },
  command: (name: string, run: any) => { page.commands.set(name, run); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: {
    open: (key: string) => { page.layers.push(key); },
    close: async (key: string) => { page.layers = page.layers.filter((k) => k !== key); },
    has: (key: string) => page.layers.includes(key),
  },
  currentSession: () => page.current,
  openSession: (id: string) => { page.log.push(["openSession", id]); page.current = id; },
  notice: (m: string | (() => string), kind?: string) => page.log.push(["notice", typeof m === "function" ? m() : m, kind ?? "error"]),
  pnlNote: (sid: string, k: string, v: unknown) => page.log.push(["pnlNote", sid, k, v]),
  closeOverlays: (o: string) => page.log.push(["closeOverlays", o]),
  confirmDanger: async () => page.confirm,
  extEventBody: (ev: { data: unknown }) => { page.log.push(["extEventBody"]); try { return JSON.parse(String(ev.data)); } catch { return null; } },
  extSwitches: async () => { page.log.push(["extSwitches"]); return { extensions: [{ id: "design", on: true }] }; },
  openExtension: (id: string) => page.log.push(["openExtension", id]),
  leaveSettings: () => page.log.push(["leaveSettings"]),
});
afterAll(() => { setPage(null); });

const { setApi } = await import("../web/core/api.ts");
const { exposed } = await import("../web/core/test-window.ts");
const { port } = await import("../web/core/ports.ts");
const store = await import("../web/features/design/store.ts");
await act(async () => { await import("../web/features/design/index.ts"); });
await W.partsKept("topbar.beforeSched"); // (Stage 8.9g: the pill and the canvas are parts of places)
await W.partsKept("main.end", main);
await import("../web/features/design/Canvas.tsx");
const actions = await import("../web/features/design/actions.ts");
const { dz, memOf, openDesign, close, render } = store;

// ---- a fake server: the list, the comments, the sources; every request kept with its body
const SID = "5";
const base = `/api/sessions/${SID}/design`;
const v = (n: number, extra: Record<string, unknown> = {}) => ({ n, at: 1000 * n, origin: "pi", size: 2048, ...extra });
const html = { id: "h-landing", source: "html", name: "landing", title: "Landing", versions: [v(1), v(2)] };
const arc = { id: "a-flow", source: "archify", name: "flow", type: "workflow", versions: [v(1)] };
const reqs: { path: string; method: string; body: any }[] = [];
let comments: any[] = [];
const answers: Record<string, (body: any) => unknown> = {
  [base]: () => ({ on: true, designs: [html, arc], comments: {} }),
  [`${base}/open`]: (b) => (b.path ? { design: "h-landing", version: 2, added: false } : b.archify ? { design: "a-flow", version: 1, added: true } : {}),
  [`${base}/system`]: () => ({}),
  [`${base}/h-landing/comments`]: (b) => (b ? {} : { comments }),
  [`${base}/a-flow/comments`]: () => ({ comments: [] }),
  [`${base}/h-landing/edit`]: () => ({ version: 3, added: true }),
  [`${base}/h-landing/v/1/source`]: () => ({ text: '<h1 data-pid="t">Old</h1><script>window.__ran = 1</script><p data-pid="gone">x</p>' }),
  [`${base}/h-landing/v/2/source`]: () => ({ text: '<h1 data-pid="t">New  title</h1><p data-pid="fresh">y</p>' }),
};
function serve(): void {
  setApi(async (path, init) => {
    const body = init && typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    reqs.push({ path, method: init?.method ?? "GET", body });
    const key = path.replace(/\/comments\/[^/]+$/, "/comments");
    const f = answers[key];
    if (!f) throw new Error("HTTP 404");
    return f(body);
  });
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const frames = () => [...document.querySelectorAll("#design iframe")] as (HTMLIFrameElement & { __loaded?: boolean })[];
const hookOf = (name: string, order: number) => page.hooks.find(([n, o]) => n === name && o === order)![2];
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
async function settle(): Promise<void> { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
/** Session 5's canvas opened on its HTML design (the switch on, the list and comments read). */
async function shown(want: object = { path: "/p/landing.html" }): Promise<void> {
  serve();
  page.current = SID;
  await act(async () => { await openDesign(SID, want); });
  await waitFor(() => { if (!frames().length && !$("#dsn-board .dsn-empty") && !$("#dss")) throw new Error("not drawn"); });
  await settle();
}
async function shut(): Promise<void> {
  await act(async () => { close(false); });
  reqs.length = 0;
  page.log.length = 0;
  comments = [];
  for (const sid of [SID, "6"]) Object.assign(memOf(sid), { did: null, n: null, want: null, mode: "view", tab: "comments", sys: false, sheet: false });
}
/** The frame loaded (its window a stub that keeps what was posted to it). */
function loaded(f: HTMLIFrameElement): { posted: any[]; port: () => MessagePort } {
  const posted: any[] = [];
  Object.defineProperty(f, "contentWindow", { configurable: true, value: { postMessage: (m: unknown, o: string, ports: MessagePort[]) => posted.push([m, o, ports]) } });
  f.dispatchEvent(new Event("load"));
  return { posted, port: () => posted[0][2][0] };
}
/** A message from the page through its port (as the inspector sends it). */
async function say(port: MessagePort, msg: unknown): Promise<void> {
  await act(async () => { port.postMessage(msg); await new Promise((r) => setTimeout(r, 20)); });
}
const T = { kind: "pid", id: "hero-title", tag: "h1", text: "Hello", at: { x: 0.25, y: 0.5 } };

describe("design mode (web/features/design)", () => {
  test("its registrations at the 4.0a table's orders (toolCard 49 and relocalize 281 gone), the overlays, SSE, /design-open", () => {
    const of = (name: string) => page.hooks.filter(([n]) => n === name).map(([, o]) => o);
    expect(["state", "sessionOpen", "sessionClose", "sessionForget", "sessionMenu", "launcher", "deleteConfirm", "submit", "fileViewer", "toolCard", "relocalize"].map((n) => [n, of(n)]))
      .toEqual([["state", [181]], ["sessionOpen", [181]], ["sessionClose", [181]], ["sessionForget", [61]], ["sessionMenu", [81]], ["launcher", [81]], ["deleteConfirm", [32]], ["submit", [61]], ["fileViewer", [11]], ["toolCard", [48, 51]], ["relocalize", []]]);
    expect(page.sse.map(([e, s, o]) => [e, s, o])).toEqual([["extensions", "both", 161], ["open", "both", 171]]);
    expect(page.overlays.map(([n, on]) => [n, on])).toEqual([["design", { login: 91 }], ["design-compare", { login: 92 }]]);
    expect([...page.commands.keys()]).toEqual(["design-open"]);
    // (Stage 8.9g) the page's port, what the e2e reads, what web/features/panels imports
    expect([typeof port("designOpen"), ["openDesign", "design"].filter((k) => !(k in exposed())), [store.dsnNow, store.dsnSwitch, store.dsnSeenOf].map((f) => typeof f)]).toEqual(["function", [], ["function", "function", "function"]]);
  });

  test("open (POST …/open {path}), a person's open and close recorded, Back's layer, the pill; quiet: nothing recorded; another session: closed", async () => {
    await act(async () => { hookOf("state", 181)({ design: { count: 2, rev: 1 } }); });
    await shown();
    expect(reqs.filter((r) => r.method === "POST").map((r) => [r.path, r.body])).toEqual([[`${base}/open`, { path: "/p/landing.html" }]]);
    expect([store.cv?.sid, memOf(SID).did, memOf(SID).n, page.layers, main.classList.contains("dsn-open"), $("#design").hidden, $("#design-grip").hidden, main.dataset.dsnSplit]).toEqual([SID, "h-landing", 2, ["design"], true, false, false, "38"]);
    expect(page.log.filter((l) => l[0] === "pnlNote")).toEqual([["pnlNote", SID, "d", 1]]);
    await W.waitFor(() => expect($("#design-btn .dsn-pill-text")).not.toBeNull()); // (Stage 12.1e: the pill is a lazy chunk)
    expect([$("#design-btn").hidden, $("#design-btn").getAttribute("aria-pressed"), $("#design-btn .dsn-pill-text").textContent]).toEqual([false, "true", tt("design.pillCount", { count: 2 })]);
    // Esc on the canvas: a person's close (recorded, the focus to the pill)
    await act(async () => { $("#design").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect([store.cv, page.layers, main.classList.contains("dsn-open"), $("#design").hidden, $("#design").childElementCount, page.log.at(-1), document.activeElement?.id]).toEqual([null, [], false, true, 0, ["pnlNote", SID, "d", 0], "design-btn"]);
    expect($("#design-btn").getAttribute("aria-pressed")).toBe("false");
    // (Stage 12.1h) the pill's lazy chunk not drawn yet: its button as its host makes it (hidden, no click). A person's
    // close leaves it hidden (shown, a click on it was lost: tests/e2e.d/design-phone.ts "the same design again") and
    // focuses the composer; the drawn pill is not touched
    const real = $("#design-btn"), bare = document.createElement("button");
    bare.id = "design-btn";
    bare.hidden = true;
    real.replaceWith(bare);
    try {
      await shown();
      await act(async () => { close(true); });
      expect([bare.hidden, bare.onclick, document.activeElement?.id, store.cv]).toEqual([true, null, "text", null]);
    } finally { bare.replaceWith(real); }
    await act(async () => { render(); });
    expect([real.hidden, real.getAttribute("aria-pressed")]).toEqual([false, "false"]);
    // quiet (a session's panels put back): nothing recorded; another session's open closes it, unrecorded
    page.log.length = 0;
    await shown({ quiet: true });
    await act(async () => { hookOf("sessionOpen", 181)("6"); });
    expect([store.cv, page.log.filter((l) => l[0] === "pnlNote")]).toEqual([null, []]);
    await shut();
  });

  test("the frame: its own URL only, sandbox allow-scripts (Archify: + allow-downloads), never allow-same-origin, no referrer", async () => {
    await shown();
    const [f] = frames();
    expect([f!.getAttribute("src"), f!.getAttribute("sandbox"), f!.getAttribute("referrerpolicy"), f!.getAttribute("loading"), f!.title, f!.getAttribute("width")])
      .toEqual([`${base}/h-landing/v/2/page`, "allow-scripts", "no-referrer", "lazy", tt("design.frameTitle", { name: "Landing", n: 2 }), "390"]);
    await act(async () => { actions.pick("a-flow"); });
    await settle();
    expect(frames().map((x) => [x.getAttribute("src"), x.getAttribute("sandbox")])).toEqual([[`${base}/a-flow/v/1/page`, "allow-scripts allow-downloads"]]);
    expect(document.querySelector("#design")!.innerHTML).not.toContain("allow-same-origin");
    await shut();
  });

  test("D420: drawing again keeps the frame (the ground, the panel, its tabs, the size, a language change, a state); another version or a reload is a new one", async () => {
    await shown();
    const f = frames()[0]!;
    loaded(f);
    const p = store.cv!.port;
    expect(p).not.toBe(null);
    const click = async (sel: string) => { await act(async () => { $(sel).click(); }); await settle(); };
    for (const a of ["bg", "panel", "tab-info", "panel", "tab-comments", "bg"]) await click(`#design [data-act="${a}"]`);
    await click('#design [data-ui-key="dsn-size:tablet"]');
    expect(frames()[0]!.getAttribute("width")).toBe("820");
    await act(async () => { W.I18N.setLocale("en", { persist: false }); render(); hookOf("state", 181)({ design: { count: 2, rev: 1 } }); });
    await settle();
    expect([frames().length, frames()[0] === f, store.cv!.port === p, store.cv!.navigated]).toEqual([1, true, true, false]);
    // the label and the note before it keep their places: the frame is the board's last child, the same node
    expect([...$("#dsn-board").children].map((x) => x.className)).toEqual(["dsn-label", "dsn-note", "dsn-frame"]);
    // another version: a new frame (and the old port let go); a reload too
    await click('#design .dsn-ver[data-n="1"]');
    const f1 = frames()[0]!;
    expect([f1 === f, f1.getAttribute("src"), store.cv!.port]).toEqual([false, `${base}/h-landing/v/1/page`, null]);
    await act(async () => { loaded(f1); loaded(f1); }); // (a second load: the page went elsewhere by itself)
    await settle();
    expect([store.cv!.navigated, $("#dsn-note").hidden, $("#dsn-note").textContent]).toEqual([true, false, tt("design.navigated") + tt("design.reload")]);
    await click('#dsn-note [data-act="reload"]');
    expect([frames()[0] === f1, store.cv!.navigated, $("#dsn-note").hidden]).toEqual([false, false, true]);
    await click('#design [data-ui-key="dsn-size:phone"]');
    await shut();
  });

  test("the bridge: a port with the hello on the first load only; only the port listened to; checked messages; picks only in comment mode", async () => {
    await shown();
    const f = frames()[0]!;
    const { posted, port } = loaded(f);
    expect([posted.length, posted[0][0], posted[0][1], posted[0][2].length]).toEqual([1, { type: "piayn-design-hello", v: 1 }, "*", 1]);
    const p = port();
    const got: unknown[] = [];
    p.onmessage = (e) => got.push(e.data);
    await say(p, { type: "piayn-design-ready", ids: { pid: ["hero-title"] } });
    expect([store.cv!.ready.pid, got[0]]).toEqual([["hero-title"], { type: "piayn-design-mode", mode: "view" }]);
    // a window message (not the port) and a malformed one are dropped; a pick in view mode too
    await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { type: "piayn-design-picked", target: T, rect: { x: 0, y: 0, w: 1, h: 1 } } })); });
    await say(p, { type: "piayn-design-picked", target: { ...T, kind: "constructor" }, rect: { x: 0, y: 0, w: 1, h: 1 } });
    await say(p, { type: "piayn-design-picked", target: T, rect: { x: 0, y: 0, w: 1, h: 1 } });
    expect(store.cv!.draft).toBe(null);
    // comment mode: the pick opens a new comment on it, focused; Pin posts it
    await act(async () => { $('#design [data-ui-key="dsn-mode:comment"]').click(); });
    await say(p, { type: "piayn-design-picked", target: T, rect: { x: 0, y: 0, w: 1, h: 1 } });
    await settle();
    expect([store.cv!.draft.target.id, $("#design .cm-new .cm-h").textContent, document.activeElement?.id]).toEqual(["hero-title", tt("design.newComment", { target: "h1 [hero-title]" }), "dsn-new-text"]);
    (document.getElementById("dsn-new-text") as HTMLTextAreaElement).value = "  Shorter  ";
    await act(async () => { $('#design [data-act="pin"]').click(); });
    await settle();
    expect(reqs.filter((r) => r.method === "POST" && r.path.endsWith("/comments")).map((r) => r.body)).toEqual([{ version: 2, target: T, text: "Shorter" }]);
    await shut();
  });

  test("text edits: taken in Text mode only and of the design's kind; the bar; Apply's request; Discard loads the page again", async () => {
    await shown();
    const { port } = loaded(frames()[0]!);
    const p = port();
    await say(p, { type: "piayn-design-ready", ids: { pid: ["t"] } });
    const edited = (kind: string, id = "t", after = "New") => ({ type: "piayn-design-edited", target: { ...T, kind, id }, before: "Old", after });
    await say(p, edited("pid"));
    expect(store.cv!.edits.size).toBe(0); // (view mode)
    await act(async () => { $('#design [data-ui-key="dsn-mode:edit"]').click(); });
    await say(p, edited("node"));
    await say(p, edited("pid"));
    await settle();
    expect([[...store.cv!.edits.values()], $("#dsn-edits").hidden, $("#dsn-edits .dsn-edits-n").textContent, memOf(SID).n]).toEqual([[{ kind: "pid", id: "t", before: "Old", after: "New" }], false, tt("design.edits", { count: 1 }), 2]);
    const f = frames()[0];
    await act(async () => { $('#design [data-act="txt-discard"]').click(); });
    await settle();
    expect([store.cv!.edits.size, frames()[0] === f]).toEqual([0, false]);
    const p2 = loaded(frames()[0]!).port();
    await say(p2, edited("pid", "t", "Newer"));
    await act(async () => { $('#design [data-act="txt-apply"]').click(); });
    await settle();
    expect(reqs.filter((r) => r.path.endsWith("/edit")).map((r) => r.body)).toEqual([{ version: 2, edits: [{ kind: "pid", id: "t", before: "Old", after: "Newer" }] }]);
    expect(page.log.find((l) => l[0] === "notice")).toEqual(["notice", tt("design.editApplied", { v: 3 }), "info"]);
    await shut();
  });

  test("compare: two frames side by side (no bridge), its Back layer, the changed texts from sources parsed inertly", async () => {
    await shown();
    await act(async () => { $('#design [data-act="compare"]').click(); });
    await settle();
    expect([frames().map((f) => f.getAttribute("src")), page.layers, frames().every((f) => f.getAttribute("sandbox") === "allow-scripts")]).toEqual([[`${base}/h-landing/v/1/page`, `${base}/h-landing/v/2/page`], ["design", "design-compare"], true]);
    expect([...document.querySelectorAll("#design .dsn-diff")].map((x) => x.textContent)).toEqual(["t- Old+ New title", "fresh+ y", "gone- x"]);
    expect(g.__ran).toBeUndefined();
    await act(async () => { page.overlays.find(([n]) => n === "design-compare")![2](); });
    await settle();
    expect([frames().length, page.layers]).toEqual([1, ["design"]]);
    await shut();
  });

  test("Send to Pi: the open comments into the composer; sent (hook submit 61) marks them", async () => {
    comments = [{ id: "c1", design: "h-landing", version: 2, target: T, text: "Shorter title", createdAt: 1 }];
    await shown();
    await say(loaded(frames()[0]!).port(), { type: "piayn-design-ready", ids: { pid: ["hero-title"] } });
    text.value = "draft first";
    await act(async () => { $('#design [data-act="send"]').click(); });
    expect(text.value.startsWith("draft first\n\n")).toBe(true);
    expect(hookOf("submit", 61)({ value: "other" })).toBe(false);
    expect(hookOf("submit", 61)({ value: text.value })).toBe(false);
    await settle();
    expect(reqs.filter((r) => r.method === "PATCH").map((r) => [r.path, r.body])).toEqual([[`${base}/h-landing/comments/c1`, { sent: true }]]);
    text.value = "";
    await shut();
  });

  test("(Stage 11.6g, RV4 #4) a sent mark that did not land says so once (the comments stay open: the next Send to Pi has them again); every mark still asked", async () => {
    const asked: string[] = [];
    setApi(async (path, init) => { if (init?.method === "PATCH") { asked.push(path); if (!path.endsWith("/c2")) throw new Error("HTTP 502"); } return {}; });
    await act(async () => { actions.markSent({ sid: SID, did: "h-landing", ids: ["c1", "c2", "c3"] }); });
    await settle();
    expect([asked, page.log]).toEqual([["c1", "c2", "c3"].map((c) => `${base}/h-landing/comments/${c}`), [["notice", tt("design.commentFailed", { error: "HTTP 502" }), "error"]]]);
    page.log.length = 0;
  });

  test("a list answer that is not a list, or a cut reply (api()'s bad_json since Stage 8.8s): the list before it kept, or read again; nothing throws", async () => {
    const errs: unknown[] = [];
    const onErr = (e: Event) => errs.push((e as ErrorEvent).error ?? e);
    window.addEventListener("error", onErr);
    const good = answers[base]!;
    try {
      // the first read cut (api() throws code bad_json: Stage 8.8s), the second not a list: no list yet; it is read again and the canvas draws the design
      let cut = 2;
      answers[base] = (b) => { cut--; if (cut === 1) throw Object.assign(new Error("not JSON"), { code: "bad_json" }); return cut === 0 ? {} : good(b); };
      await shown();
      await act(async () => { await actions.loading; }); // (Stage 9.4d: the reads again come 200 and 400 ms later — their end, not RTL's 1 s)
      await waitFor(() => { if (!frames().length) throw new Error("not drawn"); });
      expect([actions.current().d?.id, reqs.filter((r) => r.path === base).length, errs]).toEqual(["h-landing", 3, []]);
      // a list there, a later read cut (a state's rev grew while the page reloaded): the list before it stays
      const f = frames()[0];
      answers[base] = () => ({});
      await act(async () => { hookOf("state", 181)({ design: { count: 2, rev: 2 } }); });
      await settle();
      expect([store.cv!.list.designs.length, actions.current().d?.id, frames()[0] === f, errs]).toEqual([2, "h-landing", true, []]);
      answers[base] = () => { throw Object.assign(new Error("not JSON"), { code: "bad_json" }); };
      await act(async () => { hookOf("state", 181)({ design: { count: 2, rev: 3 } }); });
      await settle();
      expect([store.cv!.list.designs.length, store.cv!.error, frames()[0] === f, errs]).toEqual([2, "", true, []]);
    } finally {
      answers[base] = good;
      window.removeEventListener("error", onErr);
    }
    await shut();
  });

  test("the cards: an archify call's gates and Preview, its Open in Design only with the switch on; a design call's outcome and Open in Design (a mark)", async () => {
    await shut();
    serve();
    const card = () => { const n = document.createElement("details"), body = document.createElement("div"); n.append(body); document.body.append(n); return { n, body }; };
    const a = card();
    const item = { name: "archify", archify: { status: "pass", type: "workflow", artifact: "/h/data/archify/5/flow-x/flow-x.html", gates: { validate: "pass", deliver: "pass", check: "pass", "browser-check": "skipped" } } };
    await act(async () => { dz.setState({ on: false }); hookOf("toolCard", 48)(a.n, item, a.body); });
    await waitFor(() => { if (!a.body.querySelector(".arc-call .arc-status")) throw new Error("not drawn"); }); // (a lazy part since Stage 8.8g2)
    const box = a.body.querySelector(".arc-call") as HTMLElement;
    expect([box.dataset.state, box.querySelector(".arc-status")!.textContent, [...box.querySelectorAll(".arc-gate")].map((x) => `${x.textContent}:${(x as HTMLElement).dataset.result}`), !!box.querySelector(".arc-note"), !!box.querySelector(".arc-preview"), !!box.querySelector(".arc-design")])
      .toEqual(["pass", tt("archify.card.ready", { type: "workflow" }), ["validate:pass", "deliver:pass", "check:pass", "browser-check:skipped"], true, true, false]);
    await act(async () => { dz.setState({ on: true }); });
    expect([box.querySelector(".arc-preview + .arc-design")?.textContent, (box.querySelector(".arc-design") as HTMLElement).dataset.name]).toEqual([tt("design.openIn"), "flow-x"]);
    await act(async () => { (box.querySelector(".arc-design") as HTMLElement).click(); });
    await settle();
    expect(reqs.find((r) => r.method === "POST")?.body).toEqual({ archify: "flow-x" });
    await shut();
    serve();
    const d = card();
    await act(async () => { hookOf("toolCard", 51)(d.n, { name: "design", design: { action: "save", design: "h-landing", name: "landing", version: 2, check: { status: "fail", errors: 1, blocked: 0, overflow: 2 } } }, d.body); });
    await waitFor(() => { if (!d.body.querySelector(".dsg-call .dsg-status")) throw new Error("not drawn"); });
    const dbox = d.body.querySelector(".dsg-call") as HTMLElement;
    expect([dbox.dataset.state, dbox.querySelector(".dsg-status")!.textContent, dbox.querySelector(".dsg-name")!.textContent, !!dbox.querySelector(".dsg-issues")])
      .toEqual(["fail", `${tt("design.card.saved", { n: 2 })} · ${tt("design.card.fail")}`, "landing", true]);
    await act(async () => { (dbox.querySelector(".dsg-open") as HTMLElement).click(); });
    await settle();
    expect([reqs.find((r) => r.method === "POST")?.body, memOf(SID).n]).toEqual([{ design: "h-landing" }, 2]);
    a.n.remove();
    d.n.remove();
    await shut();
  });

  test("the switch: an event's (parsed once: extEventBody), a stream's open (the shared GET: extSwitches); the menu's entry, the delete note; /design-open's name check", async () => {
    page.log.length = 0;
    await act(async () => { page.sse.find(([e]) => e === "extensions")![3]({ data: JSON.stringify({ extensions: [{ id: "design", on: false }] }) }); });
    expect(dz.getState().on).toBe(false);
    await act(async () => { await page.sse.find(([e]) => e === "open")![3]({ data: "" }); });
    expect([dz.getState().on, page.log]).toEqual([true, [["extEventBody"], ["extSwitches"]]]);
    const items: any[] = [];
    hookOf("sessionMenu", 81)({ item: (o: object) => items.push(o) }, { id: "9" });
    await act(async () => { dz.setState({ on: false }); });
    hookOf("sessionMenu", 81)({ item: (o: object) => items.push(o) }, { id: "9" });
    hookOf("sessionMenu", 81)({ item: (o: object) => items.push(o) }, { id: SID });
    expect(items.map((x) => [x.act, x.hidden])).toEqual([["design", false], ["design", true], ["design", false]]); // (session 5 has designs)
    const notes: (() => [string, string])[] = [];
    hookOf("deleteConfirm", 32)({ id: SID }, (f: () => [string, string]) => notes.push(f));
    hookOf("deleteConfirm", 32)({ id: "9" }, (f: () => [string, string]) => notes.push(f));
    expect(notes.map((f) => f())).toEqual([["", tt("design.deleteNote", { count: 2 })]]);
    expect(String((await page.commands.get("design-open")!("Bad Name", SID))())).toBe(tt("design.badName"));
    await act(async () => { dz.setState({ on: true }); });
    hookOf("sessionForget", 61)(SID);
    expect(store.seen.has(SID)).toBe(false);
  });

  // (Stage 11.7i: J2a2 left this to the e2e's restore only — web/features/panels designOk/waitState) A session's
  // recorded canvas waits while neither the switch nor the session's design count is known: a state that tells them
  // (state 194), or the 250 ms tick when the switch comes without a state, opens it quietly; off with no designs, or
  // another session meanwhile, lets it go; never under 900 px. (Imported here, last: its hooks join the page's.)
  test("(Stage 11.7i) web/features/panels: the recorded canvas waits for the switch or the session's designs, then opens quietly or is let go", async () => {
    serve();
    const panels = await import("../web/features/panels/index.ts");
    const { stores } = await import("../web/core/store.ts");
    const { PANELS_KEY, panelsPut } = await import("../web/lib/panels.ts");
    const at = (sid: string) => { page.current = sid; stores().session.setState({ sid }); };
    const known = async (on: boolean | null, count?: number) => {
      await act(async () => {
        dz.setState({ on });
        if (count === undefined) store.seen.delete(SID); else store.seen.set(SID, { count, rev: 1 } as any);
      });
    };
    sessionStorage.setItem(PANELS_KEY, panelsPut(null, SID, { d: 1 }, false));
    expect([hookOf("sessionOpen", 194), hookOf("state", 194)]).toEqual([panels.pnlRestore, panels.waitState]);
    page.log.length = 0;
    // nothing known: it waits; the switch off with no count yet still waits; the session's designs arrive with a state
    at(SID);
    await known(null);
    await act(async () => { panels.pnlRestore(SID); });
    await settle();
    expect(store.cv).toBe(null);
    await known(false);
    await act(async () => { panels.waitState(); });
    await settle();
    expect(store.cv).toBe(null);
    await known(false, 2);
    await act(async () => { panels.waitState(); });
    await waitFor(() => { if (!store.cv) throw new Error("not open"); });
    expect([store.cv!.sid, page.log.filter((l) => l[0] === "pnlNote")]).toEqual([SID, []]); // (quiet: not recorded)
    await shut();
    // the switch comes without a state: the 250 ms tick opens it
    serve();
    await known(null);
    await act(async () => { panels.pnlRestore(SID); });
    await known(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await waitFor(() => { if (!store.cv) throw new Error("not open"); });
    await shut();
    // off and the session has no designs: let go (a later switch on does not open it)
    serve();
    await known(null);
    await act(async () => { panels.pnlRestore(SID); });
    await known(false, 0);
    await act(async () => { panels.waitState(); });
    await known(true, 2);
    await act(async () => { panels.waitState(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await settle();
    expect(store.cv).toBe(null);
    // another session meanwhile: let go
    await known(null);
    await act(async () => { panels.pnlRestore(SID); });
    at("6");
    await act(async () => { panels.waitState(); });
    at(SID);
    await known(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await settle();
    expect(store.cv).toBe(null);
    // never under 900 px (the record stays)
    const w = innerWidth;
    (globalThis as any).innerWidth = 899;
    try {
      await act(async () => { panels.pnlRestore(SID); });
      await settle();
      expect([store.cv, panels.panelsOf(SID)]).toEqual([null, { d: 1 }]);
    } finally { (globalThis as any).innerWidth = w; }
    // the switch already on: opened at once
    await act(async () => { panels.pnlRestore(SID); });
    await waitFor(() => { if (!store.cv) throw new Error("not open"); });
    await shut();
    sessionStorage.removeItem(PANELS_KEY);
    await known(true);
  });
});
