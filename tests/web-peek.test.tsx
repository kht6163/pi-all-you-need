// The session preview and the rows it shares with PiP (Stage 5.8s, D320; React since Stage 8.4a): web/features/peek and
// web/ui/pip-rows.tsx in happy-dom with a fake api and a fake vanilla side (the hub's overlay and aux registries, the
// back stack, the sheet helpers, every answer's renderer). Replaces tests/ui-peek.test.ts's source checks of app.d/peek.js
// (the click delegate, the sheet and its layer over another sheet, the registrations, a send that is the composer's) and
// tests/ui-pip.test.ts's fake-DOM runs of app.d/pip-rows.js (the rows, a bubble's images, an answer's Copy).
// Chrome: tests/e2e.d/peek.ts. Run: bun test tests/web-peek.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const g = globalThis as any;
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const app = document.createElement("div");
app.id = "app";
document.body.append(app);

const rec = {
  overlays: [] as [string, () => void, Record<string, number>][], aux: [] as [string, any][], opened: [] as string[], closedAux: [] as string[],
  stack: [] as string[], occasions: [] as string[], focused: [] as unknown[], copied: [] as string[], full: false, h: null as any,
  forget: null as null | ((id: string) => void),
};
const V: Record<string, any> = {
  on: (name: string, fn: (id: string) => void) => { if (name === "sessionForget") rec.forget = fn; },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => rec.overlays.push([name, o.close, o.closeOn]),
  auxStream: (kind: string, h: any) => rec.aux.push([kind, h]),
  openAux: (kind: string, id: string) => {
    if (rec.full) throw Object.assign(new Error("full"), { code: "aux_full" });
    rec.opened.push(`${kind}:${id}`);
    return (rec.h = { kind, id, close: () => rec.closedAux.push(id) });
  },
  backStack: { open: (k: string) => { rec.stack.push(k); }, close: async (k: string) => { rec.stack = rec.stack.filter((x) => x !== k); }, has: (k: string) => rec.stack.includes(k) },
  sheetOpener: () => { rec.occasions.push("open:overlay"); const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { rec.focused.push(n); n?.focus(); return !!n; },
  syncInert: () => {}, closeOverlays: (o: string) => rec.occasions.push(o),
  currentSession: () => "5", knownSessions: () => [{ id: "21", title: "listed one" }],
  busyMode: "steer", uuid: () => "u-1", desktop: () => true,
  copyText: async (s: string) => { rec.copied.push(s); return !s.includes("FAIL"); },
  handlers: () => [], notice: () => {},
};
setPage(V);
afterAll(() => { setPage(null); });
await act(async () => { await import("../web/features/peek/index.ts"); });
const S = await import("../web/features/peek/store.ts");
const Body = await import("../web/features/peek/Body.tsx");
const R = await import("../web/ui/pip-rows.tsx");
// (Stage 8.9h, D438) the sheet is a part of place "layers" (it portals itself to the body's end): drawn for each test
const layers = document.createElement("div");
beforeEach(async () => { await W.partsIn("layers", layers); });
const { setApi } = await import("../web/core/api.ts");

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
/** The Copy label's 1.5 s timers a step makes are held (run by hand); any other timer as before. */
function holdTimers() {
  const held: (() => void)[] = [], real = g.setTimeout;
  g.setTimeout = (fn: () => void, ms?: number, ...a: unknown[]) => { if (ms !== 1500) return real(fn, ms, ...a); held.push(fn); return held.length; };
  return { held, done: () => { g.setTimeout = real; } };
}
function api(post: (path: string, body: any) => unknown = () => ({})) {
  const posts: [string, any][] = [];
  setApi(async (path, init) => { const body = init?.body ? JSON.parse(String(init.body)) : null; posts.push([path, body]); const a = await post(path, body); if (a instanceof Error) throw a; return a; });
  return posts;
}
async function fresh() {
  await act(async () => { S.peekClose(false); S.resetPeek(); });
  Object.assign(rec, { opened: [], closedAux: [], stack: [], occasions: [], focused: [], copied: [], full: false });
  V.busyMode = "steer";
  V.desktop = () => true;
  localStorage.clear();
}
/** A link to session `id` in the page (its plain click opens the preview). */
function link(id: string, more: Record<string, string> = {}) {
  const a = document.createElement("a");
  a.href = `#${id}`;
  a.dataset.peek = id;
  Object.assign(a.dataset, more);
  a.textContent = "Open";
  document.body.append(a);
  return a;
}
const handlers = () => rec.aux[0]![1];
/** The handle openAux gave the preview last (its stream's callbacks name it). */
const handle = () => rec.h;

describe("the rows (web/ui/pip-rows.tsx)", () => {
  const draw = (row: any, sid?: string) => render(<div>{[row].map((r) => <R.PipRow key={R.rowKey(r)} row={r} sid={sid} />)}</div>).container.firstElementChild!.firstElementChild as HTMLElement;
  const strip = (n: Element) => n.outerHTML.replace(/ (title|datetime|aria-hidden)="[^"]*"/g, "").replace(/<use href="#i-(\w+)"><\/use>/g, "$1");

  test("a user bubble (scheduled, queued: its mode; its time), a steps line, an answer (markdown, no folder, #12 linked; Copy and its time once finished), a report with its links, a note, working, the welcome, loading", () => {
    expect(strip(draw({ kind: "user", key: "u", text: "hi", queued: true, mode: "steer", scheduled: true, attachments: 0 })))
      .toBe(`<div class="pip-msg pip-user queued" data-kind="user"><div class="pip-mark">${T("sched.mark")}</div><div class="pip-bubble">hi</div><div class="pip-mark">${T("queue.metaSteer")}</div></div>`);
    const timed = draw({ kind: "user", key: "u2", text: "", attachments: 2, at: 5000 });
    expect([timed.querySelector(".pip-bubble")!.textContent, timed.querySelector("time.msg-time")!.getAttribute("datetime")]).toEqual([T("pip.attachments", { count: 2 }), new Date(5000).toISOString()]);
    expect(strip(draw({ kind: "steps", key: "s", count: 3, name: "session_read", running: true, failed: 1 })))
      .toBe(`<div class="pip-steps running" data-kind="steps"><svg class="i">loader</svg><span>${T("pip.steps", { count: 3 })} · ${T("pip.tool.session_read")} · ${T("pip.stepsFailed", { count: 1 })}</span></div>`);
    expect(draw({ kind: "steps", key: "s2", count: 4, name: "other_tool", running: false, failed: 0 }).textContent).toBe(`${T("pip.steps", { count: 4 })} · other_tool`);
    // an answer: through the page's renderer with no folder, then its #12 linked; Copy (and its time) once it is finished
    const ans = draw({ kind: "answer", key: "a", text: "see #12 now ![p](p.png)", live: false, at: 7000 });
    expect([ans.querySelector(".pip-md")!.textContent, ans.querySelector('.pip-md img[src^="/api/"]')]).toEqual(["see #12 now p", null]); // (no folder: no image route, a path chip)
    const ref = ans.querySelector(".pip-md a.pip-ref") as HTMLAnchorElement;
    expect([ref.getAttribute("href"), ref.dataset.sid, ref.textContent, ans.querySelector(".pip-acts .pip-copy")!.getAttribute("aria-label"), !!ans.querySelector(".pip-acts time")]).toEqual(["#12", "12", "#12", T("answer.copy"), true]);
    const rep = draw({ kind: "report", key: "r", reports: [{ sessionId: "12", title: "Fix", status: "answered" }, { sessionId: "13", title: "", status: "failed" }], text: "[report] x #12" });
    expect([rep.tagName, rep.querySelector("summary")!.textContent, [...rep.querySelectorAll(".pip-report-list a.pip-ref")].map((a) => [a.textContent, a.getAttribute("href")]), [...rep.querySelectorAll(".pip-status")].map((s) => s.className), rep.querySelectorAll(".pip-report-text a.pip-ref").length])
      .toEqual(["DETAILS", T("pip.reports", { count: 2 }), [["Fix (#12)", "#12"], ["#13", "#13"]], ["pip-status answered", "pip-status failed"], 1]);
    expect([draw({ kind: "note", key: "n", text: "Stopped", code: "aborted", params: {} }).textContent, draw({ kind: "note", key: "n2", text: "plain", code: "", params: {} }).textContent]).toEqual([T("note.aborted"), "plain"]);
    expect(draw({ kind: "working", key: "w", compacting: true }).textContent).toBe(T("live.compacting"));
    const hello = draw({ kind: "welcome", key: "welcome" });
    expect([...hello.querySelectorAll("button.pip-suggest")].map((b) => (b as HTMLElement).dataset.text)).toEqual([T("pip.suggest.status"), T("pip.suggest.start"), T("pip.suggest.follow")]);
    expect(draw({ kind: "loading", key: "loading" }).textContent).toBe(T("pip.loading"));
  });

  test("a streaming answer has no Copy row; finished, it gets one, the markdown node staying in place; a row whose kind changed is drawn anew", () => {
    const rows = (r: any[]) => <div>{r.map((x) => <R.PipRow key={R.rowKey(x)} row={x} />)}</div>;
    const v = render(rows([{ kind: "answer", key: "a", text: "part", live: true, at: 6 }]));
    const md = v.container.querySelector(".pip-md");
    expect(v.container.querySelector(".pip-acts")).toBeNull();
    v.rerender(rows([{ kind: "answer", key: "a", text: "part done", live: false, at: 7 }]));
    expect([v.container.querySelector(".pip-md") === md, md!.textContent, v.container.querySelectorAll(".pip-acts").length]).toEqual([true, "part done", 1]);
    v.rerender(rows([{ kind: "user", key: "a", text: "now a bubble", attachments: 0 }]));
    expect([v.container.querySelector(".pip-md"), v.container.firstElementChild!.children.length, v.container.querySelector(".pip-bubble")!.textContent]).toEqual([null, 1, "now a bubble"]);
  });

  test("a bubble's images (Stage 3.5f): thumbnails from PiP's folder after the bubble; one that fails to load becomes an icon; none without a folder", () => {
    const n = draw({ kind: "user", key: "u", text: "", attachments: 3, images: [{ name: "a.png", display: "화면.png" }, { name: "b.png", display: "b.png" }], at: 5 }, "77");
    const imgs = [...n.querySelectorAll(".pip-thumbs img.pip-thumb")] as HTMLImageElement[];
    expect(imgs.map((i) => [i.getAttribute("src"), i.alt, i.title, i.getAttribute("loading")])).toEqual([["/api/sessions/77/uploads/a.png", "화면.png", "화면.png", "lazy"], ["/api/sessions/77/uploads/b.png", "b.png", "b.png", "lazy"]]);
    expect([...n.children].map((c) => c.className)).toEqual(["pip-bubble", "pip-thumbs", "msg-time"]);
    fireEvent.error(imgs[0]!);
    const gone = n.querySelector(".pip-thumbs")!.firstElementChild as HTMLElement;
    expect([gone.tagName, gone.className, gone.getAttribute("role"), gone.getAttribute("aria-label"), gone.title, n.querySelectorAll("img").length]).toEqual(["SPAN", "pip-thumb gone", "img", "화면.png", "화면.png", 1]);
    expect(draw({ kind: "user", key: "u", text: "hi", attachments: 1, images: [{ name: "a.png", display: "a" }] }).querySelector(".pip-thumbs")).toBeNull();
  });

  test("an answer's Copy (Stage 3.4q): its markdown copied, the label says so (or that it failed), then Copy again", async () => {
    const v = render(<R.PipRow row={{ kind: "answer", key: "a", text: "**the** answer", live: false }} />);
    const b = v.container.querySelector(".pip-copy") as HTMLButtonElement;
    expect([b.type, b.textContent, b.querySelector("use")!.getAttribute("href")]).toEqual(["button", T("code.copy"), "#i-copy"]);
    const tm = holdTimers();
    try {
      await act(async () => { b.click(); await Promise.resolve(); });
      await waitFor(() => expect(b.textContent).toBe(T("code.copied")));
      expect([rec.copied.at(-1), b.querySelector("use")!.getAttribute("href")]).toEqual(["**the** answer", "#i-check"]);
      await act(async () => { tm.held.at(-1)!(); });
      expect(b.textContent).toBe(T("code.copy"));
    } finally { tm.done(); }
    const f = render(<R.PipRow row={{ kind: "answer", key: "f", text: "FAIL", live: false }} />).container.querySelector(".pip-copy") as HTMLButtonElement;
    await act(async () => { f.click(); });
    await waitFor(() => expect([f.textContent, f.querySelector("use")!.getAttribute("href")]).toEqual([T("code.copyFailed"), "#i-alert"]));
  });

  test("rowsClick: a suggestion's text, a code block's fold and Copy (its source); anything else is not taken", async () => {
    const wrap = document.createElement("div");
    wrap.className = "codeblock";
    wrap.dataset.fold = "closed";
    (wrap as any).__code = "let a = 1;";
    const foldLabel = document.createElement("span");
    (wrap as any).__fold = { button: document.createElement("button"), label: foldLabel, lines: 9 }; // (lib codeBlock's)
    const fold = document.createElement("button"), copy = document.createElement("button"), label = document.createElement("span"), sug = document.createElement("button"), other = document.createElement("p");
    fold.className = "cb-fold";
    copy.className = "cb-copy";
    copy.append(label);
    sug.className = "pip-suggest";
    sug.dataset.text = "status?";
    wrap.append(fold, copy);
    document.body.append(wrap, sug, other);
    const said: string[] = [];
    const at = (n: Element) => R.rowsClick({ target: n } as unknown as Event, (s) => said.push(s));
    expect([at(sug), said]).toEqual([true, ["status?"]]);
    expect([at(fold), wrap.dataset.fold, (wrap as any).__fold.user, foldLabel.textContent]).toEqual([true, "open", true, T("code.fold")]);
    expect([at(copy), at(other)]).toEqual([true, false]);
    await waitFor(() => expect(label.textContent).toBe(T("code.copied")));
    expect(rec.copied.at(-1)).toBe("let a = 1;");
    wrap.remove(); sug.remove(); other.remove();
  });
});

describe("the preview (web/features/peek)", () => {
  test("registered: the frame in the body (hidden, its backdrop's id), the overlay's occasions (orders ending in 9), the aux kind, the store exposed", async () => {
    expect([$("peek").parentElement === document.body, $("peek").hidden, $("peek").className, $("peek-backdrop").className]).toEqual([true, true, "confirm peek", "cf-backdrop"]);
    const [name, , closeOn] = rec.overlays[0]!;
    expect([name, closeOn]).toEqual(["peek", { login: 49, hashchange: 49, "open:overlay": 49, "open:launcher": 49, "open:settings": 49, settings: 59 }]);
    expect(rec.aux.map(([k]) => k)).toEqual(["peek"]);
    expect((await W.exposed()).peek).toEqual({ store: S.peekStore, open: S.peekOpen });
  });

  test("a link's plain click opens it (never a modified click, nor the open session's): its stream, its name and icon, the state's rows; Esc closes it, the focus back on the link, the stream closed", async () => {
    await fresh();
    const a = link("16", { peekName: "helper", peekKind: "team" });
    a.focus();
    // a Ctrl+click is the browser's; the open session's own link opens nothing
    fireEvent.click(a, { ctrlKey: true });
    const own = link("5");
    fireEvent.click(own);
    expect([S.peekStore.getState().open, rec.opened]).toEqual([false, []]);
    await act(async () => { fireEvent.click(a); });
    await waitFor(() => expect($("peek-log")).not.toBeNull());
    expect([$("peek").hidden, rec.opened, rec.stack, app.inert, document.activeElement === $("peek-text"), $("peek").nextElementSibling]).toEqual([false, ["peek:16"], ["peek"], true, true, null]);
    expect([document.querySelector("#peek-title .peek-name")!.textContent, document.querySelector("#peek-title use")!.getAttribute("href"), $("peek-go").getAttribute("href"), $("peek-log").textContent, $("peek-state").hidden])
      .toEqual(["helper", "#i-users", "#16", T("peek.loading"), true]);
    // (Stage 10.2c, FC peek) the head's Go to session is a text button beside × (no second box)
    expect([$("peek-go").classList.contains("btn-outline"), $("peek-go").classList.contains("btn")]).toEqual([false, true]);
    // its state, drawn as the main log draws it (Stage 11.3j, D574): an answer (its images from the child's folder), working
    await act(async () => { handlers().state({ busy: true, items: [{ type: "user", text: "do a", at: 10 }, { type: "assistant", text: "done ![p](p.png)", at: 20 }] }, handle()); });
    expect([[...document.querySelector("#peek-log .peek-col")!.children].map((n) => n.className), document.querySelector("#peek-log .msg-assistant img")!.getAttribute("src")])
      .toEqual([["msg-user", "msg-assistant", "thinking live"], "/api/sessions/16/raw?path=p.png"]); // (the child's folder)
    expect([$("peek-state").hidden, $("peek-state").textContent, $("peek-state").dataset.busy, ($("peek-text") as HTMLTextAreaElement).placeholder]).toEqual([false, T("status.working"), "1", T("peek.placeholderBusy", { name: "helper", mode: T("queue.steer") })]);
    // another handle's state is not this one's; the stream down: Reconnecting
    await act(async () => { handlers().state({ busy: false, items: [] }, { id: "16", close() {} }); handlers().down(); });
    expect([document.querySelector("#peek-log .peek-col")!.children.length, $("peek-state").textContent]).toEqual([3, T("status.reconnecting")]);
    // Esc (stopped at the sheet): closed, the focus back on the link, its stream closed
    let reached = 0;
    const onWin = () => { reached++; };
    addEventListener("keydown", onWin);
    await act(async () => { fireEvent.keyDown($("peek-text"), { key: "Escape" }); });
    removeEventListener("keydown", onWin);
    expect([$("peek").hidden, reached, document.activeElement === a, rec.closedAux, rec.stack, app.inert, $("peek-log")]).toEqual([true, 0, true, ["16"], [], false, null]);
    a.remove(); own.remove();
  });

  test("(Stage 10.8e, SM) a spawn card's link names its agent definition: the head's line says which and what the call replaced; another link's preview has none; the busy box's words one line", async () => {
    await fresh();
    const def = { name: "reviewer", scope: "global", by: "agent", over: ["model", "thinking"] };
    const a = link("16", { peekName: "helper", peekKind: "subagent", peekAgent: JSON.stringify(def) });
    await act(async () => { fireEvent.click(a); });
    await waitFor(() => expect($("peek-log")).not.toBeNull());
    const line = document.querySelector("#peek .peek-head .ag-def") as HTMLElement;
    expect([line?.textContent, [...document.querySelectorAll("#peek .peek-head .ag-over .chip")].map((c) => c.textContent), document.querySelector("#peek .ag-over-t")?.textContent])
      .toEqual([T("agents.card.def", { name: "reviewer", scope: T("agents.scope.global") }), [T("agents.over.model"), T("agents.over.thinking")], T("agents.card.replaced")]);
    // a person's call: its own words; a link inside switches to another session: that one's (none)
    const b = link("17", { peekName: "mine", peekAgent: JSON.stringify({ name: "reviewer", scope: "project", by: "person" }) });
    await act(async () => { fireEvent.click(b); });
    expect([document.querySelector("#peek .ag-def")?.textContent, document.querySelector("#peek .ag-over")]).toEqual([T("agents.card.byPerson", { name: "reviewer", scope: T("agents.scope.project") }), null]);
    const c = link("18", { peekName: "plain" }), d = link("19", { peekName: "odd", peekAgent: "{not json" });
    await act(async () => { fireEvent.click(c); });
    expect(document.querySelector("#peek .ag-def")).toBeNull();
    await act(async () => { fireEvent.click(d); });
    expect([document.querySelector("#peek .peek-name")!.textContent, document.querySelector("#peek .ag-def")]).toEqual(["odd", null]);
    // (R104 #17) the busy box's words: no second clause after a middle dot (the head says it works already)
    // (Stage 11.7d, D585: the loaded dictionaries' texts, not their files)
    expect(["en", "ko", "ja", "zh-CN"].map((l) => [l, (globalThis as any).PiaynLocales[l]["peek.placeholderBusy"].includes("·")])).toEqual([["en", false], ["ko", false], ["ja", false], ["zh-CN", false]]);
    await act(async () => { S.peekClose(false); });
    a.remove(); b.remove(); c.remove(); d.remove();
  });

  test("a third aux stream is refused: the line says so, no loading row; a deleted session says so and takes nothing, the focus moved off its box to Close", async () => {
    await fresh();
    rec.full = true;
    await act(async () => { S.peekOpen("16"); });
    await waitFor(() => expect($("peek-line")).not.toBeNull());
    expect([$("peek-line").hidden, $("peek-line").textContent, $("peek-log").textContent, document.querySelector("#peek-title .peek-name")!.textContent]).toEqual([false, T("pip.full"), "", "#16"]);
    await act(async () => { S.peekClose(false); });
    // listed: its title; deleted (the stream's "gone")
    rec.full = false;
    await act(async () => { S.peekOpen("21"); });
    await waitFor(() => expect($("peek-text")).not.toBeNull());
    expect(document.querySelector("#peek-title .peek-name")!.textContent).toBe("listed one");
    $("peek-text").focus();
    await act(async () => { handlers().closed(handle(), "gone"); });
    expect([$("peek-log").textContent, ($("peek-text") as HTMLTextAreaElement).disabled, ($("peek-send") as HTMLButtonElement).disabled, document.activeElement === $("peek-close")]).toEqual([T("peek.gone"), true, true, true]);
  });

  test("a send is the composer's: the busy mode (the other with Shift), one request id per message, dropped once taken; the box emptied; a failure's line; the box holds still meanwhile", async () => {
    await fresh();
    let hold: (v: unknown) => void = () => {};
    const posts = api((_p, body) => (body.text === "bad" ? Object.assign(new Error("nope"), { code: "" }) : new Promise((r) => { hold = r; })));
    await act(async () => { S.peekOpen("16", { label: "c" }); });
    await waitFor(() => expect($("peek-text")).not.toBeNull());
    const ta = $("peek-text") as HTMLTextAreaElement;
    expect(($("peek-send") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { fireEvent.change(ta, { target: { value: "hello" } }); });
    expect([($("peek-send") as HTMLButtonElement).disabled, S.drafts.get("16")]).toEqual([false, "hello"]);
    // (Stage 13.1i) what a reload would lose, until it is sent; words left in a closed preview too
    const { unsavedInput } = await import("../web/core/chunk.ts");
    expect(unsavedInput()).toBe(true);
    // ⌘/Ctrl+Shift+Enter: the other mode
    await act(async () => { const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); fireEvent.keyDown(ta, { key: "Enter", ctrlKey: !mac, metaKey: mac, shiftKey: true }); });
    await waitFor(() => expect(posts.length).toBe(1));
    expect([ta.readOnly, $("peek-form").hasAttribute("data-sending"), ($("peek-send") as HTMLButtonElement).disabled]).toEqual([true, true, true]);
    expect(posts[0]).toEqual(["/api/sessions/16/messages", { text: "hello", whenBusy: "followUp", requestId: "u-1" }]);
    await act(async () => { hold({}); });
    await waitFor(() => expect(ta.value).toBe(""));
    expect([ta.readOnly, S.drafts.has("16"), JSON.parse(localStorage.getItem("piayn.sendIds") || "{}")["16"]]).toEqual([false, false, undefined]);
    expect(unsavedInput()).toBe(false);
    // a failure: its line, the words kept
    await act(async () => { fireEvent.change(ta, { target: { value: "bad" } }); });
    await act(async () => { fireEvent.submit($("peek-form")); });
    await waitFor(() => expect($("peek-line").hidden).toBe(false));
    expect([$("peek-line").textContent, ta.value, posts.at(-1)![1].whenBusy]).toEqual([T("send.failed", { error: "nope" }), "bad", "steer"]);
    await act(async () => { S.peekClose(false); });
    expect(unsavedInput()).toBe(true);
    // (Stage 13.1q) the session deleted: its words go; a subagent's with the session it came from; one found gone too
    const write = async (id: string, last?: unknown) => {
      await act(async () => { S.peekOpen(id); });
      if (last) await act(async () => { handlers().state(last, handle()); });
      await act(async () => { S.setText("words"); });
    };
    await act(async () => { rec.forget!("15"); });
    expect(unsavedInput()).toBe(true);
    await act(async () => { rec.forget!("16"); });
    expect(unsavedInput()).toBe(false);
    await write("17", { items: [], subagentOf: { sessionId: "3", name: "a" } });
    await act(async () => { S.peekClose(false); });
    expect(unsavedInput()).toBe(true);
    await act(async () => { rec.forget!("3"); });
    expect([unsavedInput(), S.drafts.size]).toEqual([false, 0]);
    await write("18");
    await act(async () => { handlers().closed(handle(), "gone"); });
    expect(S.drafts.size).toBe(0);
    await act(async () => { S.peekClose(false); });
    expect(unsavedInput()).toBe(false);
    // (Stage 13.2m) deleted elsewhere: only the server's own word lets them go (a subagent's is in no list; an error, a proxy's 404: kept)
    const answers: Record<string, () => Response> = {
      "30": () => Response.json({ error: "no such session" }, { status: 404 }), "31": () => Response.json({ items: [] }),
      "32": () => new Response("<h1>404</h1>", { status: 404 }), "33": () => { throw new TypeError("network"); },
    };
    for (const id of Object.keys(answers)) { await write(id); await act(async () => { S.peekClose(false); }); }
    const { unsavedAsk } = await import("../web/core/chunk.ts"), fetch0 = g.fetch;
    g.fetch = async (u: string) => answers[/^\/api\/sessions\/(\d+)\/state$/.exec(u)![1]!]!();
    try { for (const f of unsavedAsk) await f(); } finally { g.fetch = fetch0; }
    expect([...S.drafts.keys()]).toEqual(["31", "32", "33"]);
    S.drafts.clear();
  });

  test("over another sheet (a board): that one stays, inert behind it, the preview after it; closed, #app stays inert while it shows; Go to session closes the layer first, then the route", async () => {
    await fresh();
    const board = document.createElement("div");
    board.className = "confirm rn-board";
    board.id = "rn-board";
    document.body.append(board);
    app.inert = true;
    const open = document.createElement("button");
    board.append(open);
    open.focus();
    await act(async () => { S.peekOpen("16", { opener: open }); });
    await waitFor(() => expect($("peek-text")).not.toBeNull());
    expect([board.inert, board.compareDocumentPosition($("peek")) & Node.DOCUMENT_POSITION_FOLLOWING, rec.occasions]).toEqual([true, Node.DOCUMENT_POSITION_FOLLOWING, []]); // (no sheetOpener: the board stays)
    await act(async () => { fireEvent.click($("peek-backdrop")); });
    expect([$("peek").hidden, board.inert, app.inert, document.activeElement === open]).toEqual([true, false, true, true]);
    // Go to session: the layer's close, then the overlays of a route change, then the route once Back landed
    await act(async () => { S.peekOpen("16"); });
    await waitFor(() => expect($("peek-go")).not.toBeNull());
    rec.occasions = [];
    await act(async () => { fireEvent.click($("peek-go")); });
    await flush();
    expect([rec.occasions, location.hash]).toEqual([["hashchange"], "#16"]);
    board.remove();
    app.inert = false;
    location.hash = "";
  });

  test("a phone: the focus on Close (its keyboard comes up only when asked for); a link inside it shows that session in its place", async () => {
    await fresh();
    V.desktop = () => false;
    await act(async () => { S.peekOpen("16", { label: "one" }); });
    await waitFor(() => expect($("peek-close")).not.toBeNull());
    expect(document.activeElement === $("peek-close")).toBe(true);
    await act(async () => { S.peekOpen("17", { label: "two", kind: "workflow" }); });
    expect([rec.opened, rec.closedAux, document.querySelector("#peek-title .peek-name")!.textContent, document.querySelector("#peek-title use")!.getAttribute("href"), rec.stack]).toEqual([["peek:16", "peek:17"], ["16"], "two", "#i-activity", ["peek"]]);
    void Body;
  });
});

// (Stage 11.3j, D574; the user, 2026-12-10: "it looks cut short, only the last report — show what it does, the same as
// the main session"; "no context use in the modal") the preview's log is the main log's rows and row views, in a
// LogScope of the previewed session; its head has the main meter's inside for that session's usage.
const TR = await import("../web/features/transcript/Transcript.tsx");
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const folds = await import("../web/features/transcript/folds.ts");
const { registerTranscriptView, transcriptView } = await import("../web/features/transcript/views.ts");
const items = await import("../web/features/transcript/items.tsx");
const { stores } = await import("../web/core/store.ts");
const { meterView } = await import("../web/lib/core-models.ts");
describe("the preview's log is the main log's (Stage 11.3j, D574)", () => {
  // a feature's row view (as subagents' and teams' register theirs): the session it is drawn for
  if (!transcriptView("e2e-said")) registerTranscriptView("e2e-said", ({ item, rowKey, rowRef }) => <div ref={rowRef} className="e2e-said" data-key={rowKey} data-sid={items.useSid() ?? ""}>{item.text}</div>);
  const tool = (id: string, name: string, more: Record<string, unknown> = {}) => ({ type: "tool", id, name, args: { command: `echo ${id}` }, status: "done", output: id, ...more });
  const work = [
    { type: "user", text: "look", at: 5 },
    { type: "thinking", text: "first I read" },
    tool("a", "bash"), tool("b", "bash"), tool("c", "bash", { status: "error" }),
    { type: "assistant", text: "half way", at: 9 },
    { type: "thinking", text: "then" },
    tool("d", "bash"),
    { type: "e2e-said", text: "from a feature" },
    { type: "note", text: "Stopped", code: "aborted", params: {} },
    { type: "assistant", text: "done", at: 20 },
  ];
  const col = () => document.querySelector("#peek-log .peek-col") as HTMLElement;
  async function open(state: any) {
    await fresh();
    await act(async () => { S.peekOpen("16", { label: "kid" }); });
    await waitFor(() => expect($("peek-log")).not.toBeNull());
    await act(async () => { handlers().state(state, handle()); });
  }

  test("every row as the main log draws it (thinking, tool cards, their group, a feature's view, notes, answers), keyed apart from the open session's", async () => {
    await open({ busy: false, items: work });
    // the main log's draw of the same state (the open session 16 for once), its row keys without the preview's prefix
    await act(async () => { stores().session.setState({ sid: "16" }); });
    const main = document.createElement("div");
    document.body.append(main);
    const r = render(<KeyedRows container={main} rows={TR.liveRows({ items: work }, { compacting: false, liveActive: false, loc: "x" })} views={TR.views} />);
    const html = (n: Element) => n.innerHTML.replace(/data-key="pk16:/g, 'data-key="').replace(/g:pk16:/g, "g:");
    expect([...col().children].map((n) => n.className)).toEqual(["msg-user", "tool-group open", "msg-assistant", "reasoning", "tool tr", "e2e-said", "note", "msg-assistant"]);
    expect(html(col())).toBe(html(main));
    expect([col().querySelector(".reasoning summary")!.textContent, col().querySelectorAll(".tool-group .tool.tr").length, (col().querySelector(".e2e-said") as HTMLElement).dataset.sid, col().querySelector(".tool-group")!.getAttribute("data-key")])
      .toEqual(["Thinking", 3, "16", "pk16:g:t:a"]);
    r.unmount(); main.remove();
    await act(async () => { stores().session.setState({ sid: "5" }); });
    // a group's line folds it: the reader's choice kept by the preview's key, not the open session's row of that key
    const head = col().querySelector(".tool-group .tool-group-head") as HTMLButtonElement;
    await act(async () => { fireEvent.click(head); });
    expect([head.getAttribute("aria-expanded"), folds.groupChoice("pk16:g:t:a"), folds.groupChoice("g:t:a")]).toEqual(["false", false, undefined]);
  });

  test("the working row with its time while it works; Load earlier messages from that session's history above its rows", async () => {
    const posts = api((path) => (path.includes("/history?before=30") ? { items: [{ type: "user", text: "older", entryId: 12, at: 1 }, { type: "assistant", text: "older answer", entryId: 13, at: 2 }], hasMore: false } : {}));
    const now = Date.now();
    await open({ busy: true, earlier: true, live: { now, startedAt: now - 65_000 }, items: [{ type: "user", text: "go", entryId: 30, at: 3 }, { type: "thinking", text: "hm", entryId: 31 }] });
    const w = col().querySelector(".thinking.live") as HTMLElement;
    expect([!!w, w.querySelector("[role=status]")!.textContent, w.querySelector(".live-time")!.textContent!.length > 0, col().lastElementChild === w]).toEqual([true, "Thinking…", true, true]);
    const btn = document.querySelector("#peek-log .peek-earlier .earlier-btn") as HTMLButtonElement;
    expect(btn.textContent).toBe(T("log.loadEarlier"));
    await act(async () => { fireEvent.click(btn); });
    await waitFor(() => expect(document.querySelectorAll("#peek-log .peek-earlier .hist > [data-key]").length).toBe(2));
    expect([posts.map((p) => p[0]), [...document.querySelectorAll("#peek-log .hist > [data-key]")].map((n) => (n as HTMLElement).dataset.key), document.querySelector("#peek-log .earlier-btn")])
      .toEqual([["/api/sessions/16/history?before=30"], ["pk16:h:s/0:user", "pk16:h:s/1:assistant"], null]);
    // (Stage 13.0k) the masking switch changed: the loaded items go, and the button is back
    const { maskingChanged } = await import("../web/features/transcript/earlier.ts");
    V.refreshSessions = async () => {};
    await act(async () => { maskingChanged(); });
    expect([document.querySelectorAll("#peek-log .hist > [data-key]").length, !!document.querySelector("#peek-log .earlier-btn")]).toEqual([0, true]);
  });

  test("(Stage 13.2h, 13.2s) the live window moved past the loaded items: no line while they are asked for; the request failed: they stay, a line stands for the missing ones; asked again after waits that grow, without a new state, never while hidden", async () => {
    const answer: ((ok: boolean) => void)[] = [];
    const posts = api((path) => (path.includes("before=30") ? { items: [{ type: "user", text: "older", entryId: 12, at: 1 }], hasMore: false }
      : new Promise((r) => { answer.push((ok) => r(ok ? { items: [{ type: "user", text: "thirty", entryId: 30, at: 3 }], hasMore: true } : new Error("HTTP 502"))); })));
    const live = (...ids: number[]) => ({ busy: false, earlier: true, items: ids.map((n) => ({ type: "user", text: `n${n}`, entryId: n, at: 3 })) });
    const hist = () => [...document.querySelectorAll("#peek-log .hist > [data-key]")].map((n) => n.textContent!.match(/older|thirty|could not be shown yet/)?.[0]);
    const LINE = ["older", "could not be shown yet"];
    // a clock of the test's own; the gap's waits (over 4 s) held, run by hand
    const real = { now: Date.now, set: g.setTimeout, clear: g.clearTimeout };
    let now = Date.now(), n = 0;
    const held = new Map<string, { f: () => void; ms: number }>();
    const waits = () => [...held.values()].map((x) => Math.floor(x.ms / 1000));
    const due = async () => { const [[k, x]] = [...held] as [[string, { f: () => void; ms: number }]]; held.delete(k); now += x.ms; await act(async () => { x.f(); }); await flush(); };
    const hide = async (on: boolean) => { Object.defineProperty(document, "hidden", { configurable: true, get: () => on }); await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await flush(); };
    const reply = async (ok: boolean) => { await act(async () => { answer.shift()!(ok); }); await flush(); };
    try {
      Date.now = () => now;
      await open(live(30, 31));
      await act(async () => { fireEvent.click(document.querySelector("#peek-log .earlier-btn")!); });
      await waitFor(() => expect(hist()).toEqual(["older"]));
      g.setTimeout = (f: () => void, ms?: number, ...a: unknown[]) => { if (!(ms! > 4000 && ms! < 61_000)) return real.set(f, ms, ...a); const k = `held${n++}`; held.set(k, { f, ms: ms! }); return k; };
      g.clearTimeout = (k: any) => { if (!held.delete(k)) real.clear(k); };
      // filled at once: no line at any time
      await act(async () => { handlers().state(live(31, 32), handle()); });
      expect([posts.length, hist()]).toEqual([2, ["older"]]);
      await reply(false);
      expect([hist(), waits()]).toEqual([LINE, [5]]);
      // new states meanwhile ask nothing, one timer
      for (let i = 33; i < 36; i++) await act(async () => { handlers().state(live(31, i), handle()); });
      expect([posts.length, hist(), waits()]).toEqual([2, LINE, [5]]);
      // no new state from here on: the wait over, asked again (the line stays), then after a longer wait
      await due();
      expect([posts.length, hist(), waits()]).toEqual([3, LINE, []]);
      await reply(false);
      expect([hist(), waits()]).toEqual([LINE, [10]]);
      // hidden: no timer, no request, a new state's draw neither; shown, its wait long over: at once
      await hide(true);
      expect(waits()).toEqual([]);
      now += 3_600_000;
      await act(async () => { handlers().state(live(31, 36), handle()); });
      await flush();
      expect(posts.length).toBe(3);
      await hide(false);
      await waitFor(() => expect(posts.length).toBe(4));
      await reply(true);
      expect([posts.map((p) => p[0].split("?")[1]), hist(), waits()]).toEqual([["before=30", ...Array(3).fill("before=31&limit=60")], ["older", "thirty"], []]);
    } finally { Object.assign(Date, { now: real.now }); g.setTimeout = real.set; g.clearTimeout = real.clear; delete (document as any).hidden; }
  });

  test("what only the open session can do shows none: Edit / Resend, Retry, Fork, a path's viewer, the parts features add to a card", async () => {
    await open({ busy: false, items: [
      { type: "user", text: "mine", entryId: 3, at: 3 },
      { type: "note", text: "failed", code: "x", retryable: true, entryId: 4 },
      tool("r", "read", { args: { path: "src/a.ts" } }),
      { type: "assistant", text: "ok", entryId: 6, forkable: true, at: 7 },
    ] });
    const u = col().querySelector(".msg-user") as HTMLElement;
    expect([!!u.querySelector(".msg-edit"), !!u.querySelector(".msg-resend"), !!u.querySelector("time.msg-time"), !!col().querySelector(".note-retry"), !!col().querySelector(".ans-fork"), !!col().querySelector(".ans-copy")])
      .toEqual([false, false, true, false, false, true]);
    const tg = col().querySelector(".tool .target") as HTMLElement;
    expect([tg.textContent, tg.hasAttribute("data-path"), tg.getAttribute("role")]).toEqual(["src/a.ts", false, null]);
    // the same rows in the main log keep them
    await act(async () => { stores().session.setState({ sid: "16" }); });
    const main = document.createElement("div");
    const r = render(<KeyedRows container={main} rows={TR.liveRows({ items: [{ type: "user", text: "mine", entryId: 3, at: 3 }, tool("r", "read", { args: { path: "src/a.ts" } })] }, { compacting: false, liveActive: false, loc: "x" })} views={TR.views} />);
    expect([!!main.querySelector(".msg-edit"), main.querySelector(".tool .target")!.getAttribute("data-path")]).toEqual([true, "src/a.ts"]);
    r.unmount();
    await act(async () => { stores().session.setState({ sid: "5" }); });
  });

  test("the head's context use: the main meter's ring, % and word for that session's usage, its numbers as its name; none without usage", async () => {
    const usage = { input: 1200, output: 300, context: 90_000, contextWindow: 100_000, compactAt: 95_000, compactBackgroundAt: 80_000 };
    await open({ busy: false, usage, items: [{ type: "assistant", text: "x", at: 1 }] });
    const m = $("peek-meter"), v = meterView(usage)!;
    expect([m.closest(".peek-head") !== null, m.dataset.level, m.querySelector(".meter-pct")!.textContent, m.querySelector(".meter-word")!.textContent, m.getAttribute("aria-label"), m.querySelector(".meter-tokens")!.textContent, m.querySelectorAll("[id]").length])
      .toEqual([true, "warn", "90%", T("meter.soon"), v.title, v.short, 0]);
    expect(m.querySelector(".meter-fill")!.getAttribute("stroke-dasharray")).toBe("90 100");
    await act(async () => { handlers().state({ busy: false, items: [] }, handle()); });
    expect(document.getElementById("peek-meter")).toBeNull();
  });
});
