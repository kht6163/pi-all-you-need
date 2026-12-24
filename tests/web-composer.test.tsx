// The composer (Stage 8.7a, D427; was app.js's composer section and public/app.d/drafts.js — the source pins of
// tests/ui-composer.test.ts, ui-paste.test.ts, ui-send-other.test.ts, ui-queue-modes.test.ts and hooks.test.ts's submit
// went here): web/core/composer.ts's actions over the `composer` store with web/features/composer's parts. The keys
// (Stage 4.8j, D245: Enter a new line, ⌘/Ctrl+Enter sends, with Shift the other way, a touch screen only the button;
// nothing while an IME composes - isComposing or keyCode 229; the / popup, the @ popup and the history first), the box
// holding still while its message is on its way (Stage 4.6b; a put waits for that send, 4.9d), drafts (400 ms after the
// last keystroke, at once on pagehide; parked per session), the history (↑/↓), long pastes (Stage 2.5n), Send and Stop,
// Esc twice, the send modes (Stage 3.8b: Interrupt one use, never stored) and the notice line. The browser flows:
// tests/e2e.d/composer-send.ts, composer-ime.ts (a real IME composition over CDP), queue-modes.ts.
// Run: bun test tests/web-composer.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { MemStorage } from "./helpers/fakedom.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const { createStores, stores } = await import("../web/core/store.ts");
const C = await import("../web/core/composer.ts");
const { SEND_IDS_KEY, sendFingerprint } = await import("../web/lib/send-id.ts");
const { setPage } = await import("../web/core/page-ref.ts");
const { setApi } = await import("../web/core/api.ts");
const { newSession } = await import("../web/features/new-session/model.ts");
const { clearText } = await import("../web/features/composer/commands.ts");
const { ComposerBox, EscHint, NoticeLine, SendStop } = await import("../web/features/composer/Composer.tsx");
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

type Env = Parameters<typeof C.createComposer>[2];
let storage: MemStorage, tab: MemStorage | null, timers: { f: () => void; ms: number; id: number }[], clock: number, calls: [string, any][];
let answer: (path: string) => unknown;
let rec: { order: string[]; emits: [string, any][]; took: unknown };
let touch = false, compacting = false;
let gate = { ready: true, blocked: "", pending: false, failed: false, done: false };
beforeEach(() => {
  storage = new MemStorage(); tab = new MemStorage(); timers = []; clock = 1000; calls = []; touch = false; compacting = false;
  gate = { ready: true, blocked: "", pending: false, failed: false, done: false };
  answer = () => ({});
  rec = { order: [], emits: [], took: false };
  document.body.replaceChildren();
});
/** The pending timers run (the draft's debounce, the Esc hint's second). */
const runTimers = () => { for (const t of timers.splice(0)) t.f(); };
let timerId = 0;

/** A page: #form with the box's host and Send / Stop's, the notice and the Esc hint; the composer's actions over the test's stores. */
function page(over: Partial<Env> = {}) {
  W.stores();
  const form = document.createElement("form");
  form.id = "form";
  const box = document.createElement("span"), send = document.createElement("span"), notice = document.createElement("div"), esc = document.createElement("div");
  form.append(box, send);
  document.body.append(esc, notice, form);
  const env: Env = {
    el: () => document.getElementById("text") as HTMLTextAreaElement | null, form: () => form, storage: () => storage as unknown as Storage, tab: () => tab as unknown as Storage | null,
    t: T, mac: () => false, touch: () => touch,
    commandKey: () => { rec.order.push("cmd"); return false; }, mentionKey: () => { rec.order.push("mention"); return false; },
    popupShown: () => false, closePopups: () => { rec.order.push("close"); },
    gate: () => gate, sessionSent: () => ["first sent", "second sent"],
    first: (name) => { rec.order.push(name); return rec.took; }, emit: (name, x) => { rec.emits.push([name, { ...(x as object) }]); },
    refreshMe: async () => {}, blockText: () => "no provider", creating: () => null, ensureSession: async () => "new1", rawTitle: (s) => s,
    api: async (path, init) => {
      calls.push([path, init?.body ? JSON.parse(String(init.body)) : null]);
      const v = answer(path);
      if (v instanceof Error) throw v;
      return v instanceof Promise ? v : v;
    },
    uuid: () => "req-1", requestErrorText: (_c, m) => String(m), askedForProject: () => false, vision: () => true,
    later: (f, ms) => { const id = ++timerId; timers.push({ f, ms, id }); return id; }, clear: (id) => { timers = timers.filter((t) => t.id !== id); },
    now: () => clock, stopCompaction: () => { const was = compacting; compacting = false; return was; },
    ...over,
  };
  const c = C.createComposer(stores().composer, stores().session, env);
  C.setPageComposer(c);
  form.onsubmit = (e) => { e.preventDefault(); void c.submit(); };
  render(<ComposerBox />, { container: box });
  render(<SendStop />, { container: send });
  render(<NoticeLine />, { container: notice });
  render(<EscHint />, { container: esc });
  const text = () => document.getElementById("text") as HTMLTextAreaElement;
  const q = (sel: string) => document.querySelector<HTMLElement>(sel)!;
  /** Types `v` into the box (its value, then the input event React hears). */
  const type = async (v: string) => { await act(async () => { text().value = v; text().dispatchEvent(new Event("input", { bubbles: true })); }); };
  /** A keydown on the box: `o` the key's fields (isComposing and keyCode set on the event as a browser does). */
  const key = async (o: { key: string; ctrlKey?: boolean; shiftKey?: boolean; metaKey?: boolean; altKey?: boolean; isComposing?: boolean; keyCode?: number }) => {
    const e = new KeyboardEvent("keydown", { key: o.key, ctrlKey: !!o.ctrlKey, shiftKey: !!o.shiftKey, metaKey: !!o.metaKey, altKey: !!o.altKey, bubbles: true, cancelable: true });
    Object.defineProperty(e, "isComposing", { value: !!o.isComposing });
    Object.defineProperty(e, "keyCode", { value: o.keyCode ?? (o.key === "Enter" ? 13 : 0) });
    await act(async () => { text().dispatchEvent(e); });
    return e;
  };
  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
  return { c, env, form, text, q, type, key, settle };
}
const sent = () => calls.filter(([p]) => p.endsWith("/messages"));

describe("the keys", () => {
  test("while an IME composes nothing is taken: Ctrl+Enter, Enter, Esc and ↑ (isComposing, or keyCode 229) neither send nor reach the popups or the history; after it, Ctrl+Enter sends", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: true }); });
    await p.type("한글");
    for (const o of [{ key: "Enter", ctrlKey: true, isComposing: true }, { key: "Enter", ctrlKey: true, keyCode: 229 }, { key: "Enter", isComposing: true }, { key: "Escape", isComposing: true }, { key: "ArrowUp", keyCode: 229 }]) {
      const e = await p.key(o);
      p.c.escKey(e);
      expect([o.key, e.defaultPrevented]).toEqual([o.key, false]);
    }
    await p.settle();
    expect([rec.order, sent().length, p.text().value, stores().composer.getState().escHint]).toEqual([[], 0, "한글", ""]);
    const e = await p.key({ key: "Enter", ctrlKey: true });
    await p.settle();
    expect([e.defaultPrevented, rec.order, sent().map(([, b]) => [b.text, b.whenBusy])]).toEqual([true, ["cmd", "mention", "submit"], [["한글", "steer"]]]);
    expect(p.text().value).toBe(""); // (cleared once the server took it)
  });

  test("the order: the / popup, the @ popup, the history, then sendKey; a popup that took the key ends it there", async () => {
    const p = page({ mentionKey: () => { rec.order.push("mention"); return true; } });
    act(() => { stores().session.setState({ sid: "s1" }); });
    await p.type("x @a");
    await p.key({ key: "Enter", ctrlKey: true });
    await p.settle();
    expect([rec.order, sent().length]).toEqual([["cmd", "mention"], 0]);
  });

  test("Enter is a new line, Ctrl+Shift+Enter sends the other way; on a touch screen no key sends (the button only)", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: true }); });
    await p.type("hi");
    expect((await p.key({ key: "Enter" })).defaultPrevented).toBe(false);
    await p.key({ key: "Enter", ctrlKey: true, shiftKey: true });
    await p.settle();
    expect(sent().map(([, b]) => b.whenBusy)).toEqual(["followUp"]);
    touch = true;
    await p.type("on a phone");
    for (const o of [{ key: "Enter" }, { key: "Enter", ctrlKey: true }, { key: "Enter", metaKey: true }]) expect((await p.key(o)).defaultPrevented).toBe(false);
    await p.settle();
    expect(sent().length).toBe(1);
  });
  test("Alt+Enter sends the other way (Stage 9.9c, D466, Q4) beside Ctrl+Enter and Ctrl+Shift+Enter; not while an IME composes", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: true }); });
    await p.type("one");
    expect((await p.key({ key: "Enter", altKey: true, isComposing: true })).defaultPrevented).toBe(false);
    expect((await p.key({ key: "Enter", altKey: true })).defaultPrevented).toBe(true);
    await p.settle();
    await p.type("two");
    await p.key({ key: "Enter", ctrlKey: true });
    await p.settle();
    expect(sent().map(([, b]) => [b.text, b.whenBusy])).toEqual([["one", "followUp"], ["two", "steer"]]);
  });
});

describe("the box", () => {
  test("the box: textarea#text, one row, Enter key hint \"enter\"; a combobox whose list is the @ popup (#mention), named", () => {
    const ta = page().text();
    expect([ta.tagName, ta.getAttribute("rows"), ta.getAttribute("enterkeyhint"), ta.getAttribute("role"), ta.getAttribute("aria-label"), ta.getAttribute("aria-autocomplete"), ta.getAttribute("aria-controls")])
      .toEqual(["TEXTAREA", "1", "enter", "combobox", T("composer.label"), "list", "mention"]);
  });
});

describe("the send and stop buttons (Stage 9.9c, D466)", () => {
  test("send = ↑ icon, disabled = no fill; Stop is an outlined circle with a square, never filled", async () => {
    // (Stage 11.7e, D585) composer.css parsed (tests/helpers/sheet.ts): a selector's declarations at the top level
    const { decls, rulesFor } = await import("./helpers/sheet.ts");
    const CSS = "features/composer/composer.css";
    const decl = (sel: string) => decls(sel, { file: CSS });
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: true }); });
    await p.type("x");
    const send = p.q("#send"), stop = p.q("#stop");
    expect([send.className, send.querySelector("use")?.getAttribute("href")?.endsWith("#i-arrow-up"), stop.className, stop.hidden]).toEqual(["send", true, "stop", false]);
    expect(decl(".send")?.background).toBe("var(--primary)");
    const off = decl(".send:disabled")!;
    expect([off.background, off.color, off.opacity]).toEqual(["var(--active)", "var(--fg-subtle)", undefined]);
    const st = decl(".stop")!;
    expect([st.background, st["box-shadow"], st.color]).toEqual(["none", "inset 0 0 0 1px var(--border-strong)", "var(--fg)"]);
    // (review R98) while the session asks (an Ask card's main button in the log) Send is outlined, not filled: one filled button
    await act(async () => { stores().session.setState({ state: { asks: [{ id: "a1", questions: [] }] } as any }); });
    expect([p.q("#send").className, decl(".send.quiet")?.background]).toEqual(["send quiet", "none"]);
    await act(async () => { stores().session.setState({ state: { asks: [] } as any }); });
    expect(p.q("#send").className).toBe("send");
    // (review R98) a phone keeps the text field the whole width: the tools' row is never dissolved into the box's line
    expect(rulesFor(".composer-row", { file: CSS, wrap: null }).filter((r) => r.decls.display === "contents")).toEqual([]);
  });
  test("(Stage 10.1r, review R100 fix 3) while the Changes band shows its primary button (Commit, Send n comments: useFootPrimary), Send is outlined; a band button that does not want it, or none, Send is filled", async () => {
    const slots = await import("../web/features/changes/slots.ts");
    slots.resetChangesSlots();
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: false, state: { asks: [] } as any }); });
    await p.type("a draft");
    function Band({ want }: { want: number }) { const on = slots.useFootPrimary("commit", want); return <button type="button" className={on ? "btn btn-primary" : "btn"}>Commit</button>; }
    const host = document.createElement("div");
    document.body.append(host);
    const band = render(<Band want={0} />, { container: host });
    expect(p.q("#send").className).toBe("send");
    band.rerender(<Band want={20} />);
    await p.settle();
    expect([host.querySelector("button")!.className, p.q("#send").className]).toEqual(["btn btn-primary", "send quiet"]);
    band.unmount();
    await p.settle();
    expect(p.q("#send").className).toBe("send");
    slots.resetChangesSlots();
  });
});

describe("the send", () => {
  test("while its message is on its way the box holds still (readOnly, #form data-sending and aria-busy, at once); another submit says so; a put for that session waits and goes above what is left", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1" }); });
    let take!: (v: unknown) => void;
    answer = (path) => (path.endsWith("/messages") ? new Promise((r) => { take = r; }) : {});
    await p.type("first words");
    await act(async () => { p.form.requestSubmit(); });
    // (set by the action itself, not a later render: the quote strip's MutationObserver and a put read them at once)
    expect([p.text().readOnly, p.form.hasAttribute("data-sending"), p.form.getAttribute("aria-busy"), (p.q("#send") as HTMLButtonElement).disabled]).toEqual([true, true, "true", true]);
    await act(async () => { p.form.requestSubmit(); });
    expect([p.q("#notice").textContent, p.q("#notice").hidden, p.text().value, sent().length]).toEqual([T("send.stillSending"), false, "first words", 1]); // (not sent a second time)
    await act(async () => { p.c.put("s1", { text: "> quoted" }); });
    expect(p.text().value).toBe("first words"); // (waits: the send clears the box only while it still holds its words)
    await act(async () => { take({}); });
    await p.settle();
    expect([p.text().readOnly, p.form.hasAttribute("data-sending"), p.text().value, p.q("#notice").hidden]).toEqual([false, false, "> quoted", true]);
    expect(rec.emits.map(([n, x]) => [n, x.phase, x.text])).toEqual([["composeText", "send", "first words"], ["composeText", "put", "> quoted"]]);
    expect(sent()[0]![1]).toEqual({ text: "first words", whenBusy: "steer", requestId: "req-1" });
  });

  // (Stage 4.9d, D248; was tests/e2e.d/composer-send.ts' first step) the server's taking it once by request id: tests/interrupt.test.ts "a retried request id …"
  test("a send whose answer was lost (a network error) keeps its request id: Send again goes with it; a 2xx ends it (the same words later: a new id), and so do edited words", async () => {
    let n = 0;
    const p = page({ uuid: () => `req-${++n}` });
    act(() => { stores().session.setState({ sid: "s1" }); });
    let lose = true;
    answer = (path) => (path.endsWith("/messages") && lose ? new TypeError("Failed to fetch") : {});
    const send = async () => { await act(async () => { p.form.requestSubmit(); }); await p.settle(); };
    await p.type("only once");
    await send();
    expect([p.text().value, p.text().readOnly, !!storage.getItem(SEND_IDS_KEY)]).toEqual(["only once", false, true]); // (kept for another try)
    lose = false;
    await send();
    expect([p.text().value, storage.getItem(SEND_IDS_KEY)]).toEqual(["", null]);
    await p.type("only once"); // taken: the same words later are a new message
    await send();
    lose = true;
    await p.type("edit me");
    await send();
    lose = false;
    await p.type("edit me too"); // (its input event drops the kept id: typed back to the same words, still a new one)
    await p.type("edit me");
    await send();
    expect(sent().map(([, b]) => `${b.text}:${b.requestId}`)).toEqual(["only once:req-1", "only once:req-1", "only once:req-2", "edit me:req-3", "edit me:req-4"]);
    expect([p.text().value, storage.getItem(SEND_IDS_KEY)]).toEqual(["", null]); // (nothing kept once known sent)
  });

  test("no project: the picker asks (askedForProject); the words stay, no notice, nothing sent", async () => {
    const err = Object.assign(new Error("no project"), { code: "x" });
    const p = page({ ensureSession: async () => { throw err; }, askedForProject: (e) => e === err });
    act(() => { stores().session.setState({ sid: null }); });
    await p.type("for later");
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([p.text().value, p.q("#notice").hidden, sent().length]).toEqual(["for later", true, 0]);
  });

  test("a send clears the notice line (not one the page keeps)", async () => {
    let kept = false;
    const p = page({ keepNotice: () => kept });
    act(() => { stores().session.setState({ sid: "s1" }); });
    act(() => { p.c.notice("old"); });
    await p.type("hi");
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([sent().length, p.q("#notice").hidden]).toEqual([1, true]);
    kept = true;
    act(() => { p.c.notice("kept", "info", { label: () => "Open", run: () => {} }); });
    await p.type("again");
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([sent().length, p.q("#notice").hidden, p.q("#notice").textContent]).toEqual([2, false, "kept Open"]);
  });

  test("a refused send keeps the words and says why; a submit hook that took the text ends it (a command)", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1" }); });
    answer = (path) => (path.endsWith("/messages") ? Object.assign(new Error("boom"), { code: "x" }) : {});
    await p.type("keep me");
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([p.text().value, p.q("#notice").textContent, p.q("#notice").className]).toEqual(["keep me", T("send.failed", { error: "boom" }), "notice"]);
    rec.took = Promise.resolve(true);
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([sent().length, p.text().value]).toEqual([1, "keep me"]);
  });

  test("Send and Stop: an empty box cannot send; while the agent works an empty box shows Stop (its label says the queue is held); a provider not ready: its reason as the title and the placeholder", async () => {
    const p = page();
    // (Stage 10.1c, mock d2 / p2) the home's box (no session open) asks what to hand over
    act(() => { stores().session.setState({ sid: null }); });
    expect(p.text().placeholder).toBe(T("home.placeholder"));
    act(() => { stores().session.setState({ sid: "s1" }); });
    const send = () => p.q("#send") as HTMLButtonElement, stop = () => p.q("#stop") as HTMLButtonElement;
    expect([send().disabled, send().hidden, stop().hidden, p.text().placeholder]).toEqual([true, false, true, T("composer.placeholder")]);
    await p.type("x");
    expect(send().disabled).toBe(false);
    await p.type("");
    await act(async () => { stores().session.setState({ busy: true, queuedCount: 2 }); });
    expect([send().hidden, stop().hidden, stop().title, p.text().placeholder]).toEqual([true, false, T("stop.withQueue"), T("composer.busySteer")]);
    await act(async () => { stop().click(); });
    expect(calls.map(([path]) => path)).toEqual(["/api/sessions/s1/abort"]);
    await act(async () => { stores().session.setState({ busy: false, compacting: true }); });
    expect(stop().hidden).toBe(false); // (a compaction of an idle session: Stop cancels it)
    compacting = true;
    await act(async () => { stop().click(); });
    await p.settle();
    expect([p.q("#notice").textContent, p.q("#notice").className]).toEqual([T("ctx.compactAborted"), "notice info"]);
    await act(async () => { stores().session.setState({ busy: true, compacting: false }); p.c.notice(""); });
    gate = { ...gate, ready: false, blocked: "no provider" };
    await act(async () => { stores().session.setState({ busy: false }); p.c.sync(); });
    await p.type("y");
    expect([send().disabled, send().title, p.text().placeholder]).toEqual([true, "no provider", "no provider"]);
  });

  test("the send modes: steer / followUp remembered; Interrupt one use, never stored, ended by idle and by another session", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: true }); });
    act(() => { p.c.setBusyMode("followUp"); p.c.setBusyMode("interrupt"); });
    expect([p.c.sendMode(), storage.getItem("piayn-busy-mode")]).toEqual(["interrupt", "followUp"]);
    act(() => { p.c.setBusyMode("interrupt"); }); // (a second press puts it back)
    expect(p.c.sendMode()).toBe("followUp");
    act(() => { p.c.setBusyMode("interrupt"); });
    expect(p.text().placeholder).toBe(T("composer.busyInterrupt")); // (the composer says so)
    await p.type("now");
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([sent()[0]![1].whenBusy, p.c.sendMode(), p.text().placeholder]).toEqual(["interrupt", "followUp", T("composer.busyFollowUp")]);
    act(() => { p.c.setBusyMode("interrupt"); });
    act(() => { stores().session.setState({ busy: false }); });
    expect(p.c.sendMode()).toBe("followUp");
    act(() => { stores().session.setState({ busy: true }); });
    expect(p.text().placeholder).toBe(T("composer.busyFollowUp")); // (the unused Interrupt went back when idle)
    act(() => { stores().session.setState({ busy: true }); p.c.setBusyMode("interrupt"); });
    act(() => { stores().session.setState({ sid: "s2" }); });
    expect(p.c.sendMode()).toBe("followUp");
    storage.setItem("piayn-busy-mode", "interrupt");
    act(() => { stores().composer.setState({ busyMode: "steer" }); p.c.loadMode(); });
    expect(p.c.sendMode()).toBe("steer");
  });
});

describe("Esc twice", () => {
  test("while the agent works: the first Esc shows the hint (the queue's when there is one), the second within 1 s stops; later, auto-repeat, composing or taken: a new first; idle: nothing", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: "s1", busy: true, queuedCount: 1 }); });
    const esc = (o: Partial<KeyboardEvent> & { isComposing?: boolean; keyCode?: number; taken?: boolean } = {}) => {
      const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, repeat: !!o.repeat });
      if (o.isComposing) Object.defineProperty(e, "isComposing", { value: true });
      if (o.keyCode) Object.defineProperty(e, "keyCode", { value: o.keyCode });
      if (o.taken) e.preventDefault(); // (an Esc another part took: a menu, the drawer)
      act(() => { p.c.escKey(e); });
      return e;
    };
    esc();
    expect([p.q("#esc-hint").hidden, p.q("#esc-hint").textContent]).toEqual([false, T("esc.hintQueue", { count: 1 })]);
    clock += 1500;
    esc(); // (too late: a new first press)
    esc({ repeat: true });
    esc({ isComposing: true });
    esc({ keyCode: 229 }); // (Stage 11.7g, D585: an IME's Esc by its keyCode; was unit-sessions' text check of composer.ts)
    esc({ taken: true });
    expect(calls.length).toBe(0);
    clock += 500;
    const e = esc();
    expect([e.defaultPrevented, calls.map(([path]) => path), p.q("#esc-hint").hidden]).toEqual([true, ["/api/sessions/s1/abort"], true]);
    act(() => { stores().session.setState({ busy: false }); });
    esc();
    expect(p.q("#esc-hint").hidden).toBe(true);
  });
});

describe("drafts and the history", () => {
  test("a draft is written 400 ms after the last keystroke (one write for many), at once on a flush (pagehide); parked per session and back on its open; text typed with no session moves into the first one", async () => {
    const p = page();
    await p.type("before any");
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); }); // (opened: shownFor was undefined, the box had text)
    expect([storage.getItem("piayn.draft.s1"), p.text().value]).toEqual(["before any", "before any"]);
    await p.type("a"); await p.type("ab"); await p.type("abc");
    expect([timers.length, timers[0]!.ms, storage.getItem("piayn.draft.s1")]).toEqual([1, C.DRAFT_MS, "before any"]);
    runTimers();
    expect(storage.getItem("piayn.draft.s1")).toBe("abc");
    await p.type("abcd");
    p.c.flushDraft(); // (app.js: pagehide and a hidden tab)
    expect([storage.getItem("piayn.draft.s1"), timers.length]).toEqual(["abcd", 0]);
    act(() => { p.c.park("s2"); stores().session.setState({ sid: "s2" }); });
    expect(p.text().value).toBe("");
    await p.type("in two");
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    expect([p.text().value, storage.getItem("piayn.draft.s2"), p.c.texts.get("s2")]).toEqual(["abcd", "in two", "in two"]);
    p.c.dropDraft("s2");
    expect([storage.getItem("piayn.draft.s2"), p.c.texts.has("s2")]).toEqual([null, false]);
  });

  // (Stage 13.1h) a session's own draft is never written over by words typed with none open
  const LONG = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
  const pasteIn = (p: ReturnType<typeof page>, v: string) => act(async () => { p.c.paste({ clipboardData: { files: [], getData: () => v }, preventDefault() {} } as unknown as ClipboardEvent); });
  const open = (p: ReturnType<typeof page>, id: string) => act(() => { p.c.park(id); stores().session.setState({ sid: id }); });
  /** What the page does with the open session: deleted (sessionForget 30 and 40, then the close), or left for the home (sessionClosed). */
  const remove = (p: ReturnType<typeof page>, id: string) => act(() => { p.c.dropDraft(id); p.c.forgetPastes(id); stores().session.setState({ sid: null }); p.c.closed(); });
  const leave = (p: ReturnType<typeof page>) => act(() => { stores().session.setState({ sid: null }); p.c.home(); p.c.closed(); });

  test("(Stage 13.1h) typed with no session, then a session with a draft (parked or stored) opened: both stay, long pastes too; the home shows the kept words again and the session keeps its own", async () => {
    const p = page();
    storage.setItem("piayn.draft.s1", "[Pasted #1: 2 lines] mine");
    storage.setItem("piayn.pastes.s1", JSON.stringify({ 1: "s1's own" }));
    await pasteIn(p, LONG);
    const kept = p.text().value;
    open(p, "s1");
    expect([p.text().value, p.c.pastesOf("s1"), storage.getItem("piayn.draft.s1")]).toEqual(["[Pasted #1: 2 lines] mine", { 1: "s1's own" }, "[Pasted #1: 2 lines] mine"]);
    expect([storage.getItem("piayn.draft.new"), JSON.parse(storage.getItem("piayn.pastes.new")!)]).toEqual([kept, { 1: LONG }]);
    await p.type("[Pasted #1: 2 lines] mine, more"); // (its debounced write still pending when it is left)
    leave(p);
    expect([p.text().value, p.c.pastesOf(null), storage.getItem("piayn.draft.s1")]).toEqual([kept, { 1: LONG }, "[Pasted #1: 2 lines] mine, more"]);
    open(p, "s1"); // (now its draft is this tab's parked copy)
    expect([p.text().value, storage.getItem("piayn.draft.new")]).toEqual(["[Pasted #1: 2 lines] mine, more", kept]);
    leave(p);
    open(p, "s2"); // (an empty one: the words move in, as before)
    expect([p.text().value, p.c.pastesOf("s2"), p.c.pastesOf(null), storage.getItem("piayn.draft.s2"), storage.getItem("piayn.draft.new")]).toEqual([kept, { 1: LONG }, {}, kept, null]);
  });

  const KEPT = () => [T("composer.draftKept"), "info"];
  const said = () => { const n = stores().composer.getState().notice, m = n.msg as unknown; return [typeof m === "function" ? m() : m, n.kind]; };
  /** The person's New session (web/features/new-session): the server makes `id`, the page opens it. */
  const pressNew = async (p: ReturnType<typeof page>, id: string) => {
    setApi((async () => ({ id })) as never);
    setPage({ leaveSettings() {}, closeProjectMenu() {}, emit() {}, setDrawer() {}, refreshSessions: async () => {}, currentSession: () => stores().session.getState().sid, currentProjectId: () => "", notice: p.c.notice, sessionProjects: {}, openSessionAs: (x: string) => open(p, x) });
    try { await act(async () => { expect(await newSession("p1")).toBe(id); }); } finally { setPage(null); }
  };
  test("(Stage 13.1q) words that wait (said when they are kept) come into the session New session makes, their long paste too, a reload between or not; the one it was pressed in keeps its own; the next one is empty; no other session takes them", async () => {
    for (const [reload, own] of [[false, true], [true, true], [true, false]]) { // (Stage 13.3f: a browser with no sessionStorage too)
      storage = new MemStorage(); tab = own ? new MemStorage() : null;
      let p = page();
      storage.setItem("piayn.draft.s1", "mine");
      await pasteIn(p, LONG);
      const kept = p.text().value;
      open(p, "s1");
      expect(said()).toEqual(KEPT());
      if (reload) { document.body.replaceChildren(); p = page(); open(p, "s1"); }
      open(p, "s2"); // (an empty one that was there, a fork: not theirs)
      expect([p.text().value, storage.getItem("piayn.draft.new")]).toEqual(["", kept]);
      open(p, "s1");
      await p.type("mine, more");
      await pressNew(p, "n1");
      expect([p.text().value, p.c.pastesOf("n1"), storage.getItem("piayn.draft.n1"), JSON.parse(storage.getItem("piayn.pastes.n1")!)]).toEqual([kept, { 1: LONG }, kept, { 1: LONG }]);
      expect([storage.getItem("piayn.draft.new"), storage.getItem("piayn.pastes.new"), storage.getItem("piayn.draft.s1"), said()[0]]).toEqual([null, null, "mine, more", ""]);
      await pressNew(p, "n2");
      expect([p.text().value, p.c.pastesOf("n2"), storage.getItem("piayn.draft.n1")]).toEqual(["", {}, kept]);
    }
  });
  // (Stage 13.3f) several tabs: each its own box, stores and sessionStorage over the one `storage`
  const clone = (s: MemStorage) => { const n = new MemStorage(); for (const [k, v] of s.m) n.m.set(k, v); return n; };
  /** No write fits in `s` any more; brim: none that makes it larger than it is now. */
  const full = (s: MemStorage) => { s.setItem = () => { throw new Error("full"); }; };
  const brim = (s: MemStorage) => {
    const size = () => [...s.m].reduce((n, [k, v]) => n + k.length + v.length, 0), cap = size();
    s.setItem = (k, v) => { const had = s.m.get(k); if (size() - (had === undefined ? 0 : k.length + had.length) + k.length + v.length > cap) throw new Error("full"); s.m.set(k, v); };
  };
  const tabs = (env: Env) => {
    /** A tab loaded at the home over its sessionStorage `own` (null: the browser has none; a used one: a reload, a duplicate, a restored tab). */
    const load = (own: MemStorage | null = new MemStorage()) => {
      const S = createStores(), el = document.createElement("textarea");
      const open = (id: string) => { c.park(id); S.session.setState({ sid: id }); };
      const c = C.createComposer(S.composer, S.session, { ...env, el: () => el, form: () => null, tab: () => own as unknown as Storage | null, uuid: () => crypto.randomUUID(), ensureSession: async () => { open("9"); return "9"; } });
      el.addEventListener("input", () => c.input());
      c.showNewDraft();
      return {
        c, el, own, open,
        type(v: string) { el.value = v; c.input(); runTimers(); },
        paste(v: string) { c.paste({ clipboardData: { files: [], getData: () => v }, preventDefault() {} } as unknown as ClipboardEvent); runTimers(); },
        /** The person's New session, made as `id`. */
        newSession(id: string) { open(id); c.takeNew(id); },
        /** Its words and their pastes at the home, and its notice. */
        has: () => [el.value, c.pastesOf(null)],
        said: () => { const m = S.composer.getState().notice.msg; return typeof m === "function" ? m() : m; },
        reload() { c.hide(); return load(own); },
      };
    };
    return load;
  };
  test("(Stage 13.3f) three tabs with words and a long paste of their own at the home: each has them again after a reload, waiting behind a session too; a tab that sent its words has none, the others keep theirs; all closed, a new tab shows the browser's", async () => {
    const load = tabs(page().env), pasted = (n: string) => `${LONG}\n${n}`;
    const three = [load(), load(), load()];
    storage.setItem("piayn.draft.1", "mine");
    three.forEach((t, i) => { t.type(`${"abc"[i]} words `); t.el.setSelectionRange(8, 8); t.paste(pasted("abc"[i]!)); if (!i) t.open("1"); });
    const own = (n: string) => [`${n} words [Pasted #1: 301 lines]`, { 1: pasted(n) }];
    expect(three.map((t) => t.has())).toEqual([["mine", own("a")[1]], own("b"), own("c")]);
    let [a, b, c] = three.map((t) => t.reload());
    expect([a, b, c].map((t) => t!.has())).toEqual(["a", "b", "c"].map(own));
    // c (stored last) sends its words: none after a reload; a's and b's stay theirs
    await c!.c.submit();
    expect(sent().map(([u, x]) => [u, x.text])).toEqual([["/api/sessions/9/messages", `c words ${pasted("c")}`]]);
    c = c!.reload();
    expect([c.has(), storage.getItem("piayn.draft.new"), storage.getItem("piayn.pastes.new")]).toEqual([["", {}], null, null]);
    for (const t of [a, b]) t!.c.newGone();
    // clearing the box is that tab's own too
    c.type("c again"); a!.type("");
    expect([storage.getItem("piayn.draft.new"), b!.has()]).toEqual(["c again", own("b")]);
    c.type("");
    b!.c.hide(); // (closed: nothing else is stored since)
    expect(load().has()).toEqual(own("b"));
    // (Stage 13.3q) two that read the same, each a paste of its own: the later one, its tab closed, stays when the other is sent
    storage = new MemStorage();
    const p = load(), q = load(), other = LONG.replaceAll("line", "row");
    p.paste(LONG); q.paste(other); q.c.hide();
    expect(p.el.value).toBe(q.el.value);
    await p.c.submit();
    expect([sent().at(-1)![1].text, load().has()]).toEqual([LONG, [q.el.value, { 1: other }]]);
  });
  test("(Stage 13.3f) words that went into a session are nowhere else: a tab showing the same ones, a duplicated tab (its notice says so), one that waits, one restored later; more typed there, words that only read the same and a session's copy not whole take nothing away", async () => {
    const load = tabs(page().env);
    let a = load();
    a.type("hello");
    const dup = load(clone(a.own!)), more = load(clone(a.own!)), late = clone(a.own!), other = load(), wait = load(clone(a.own!));
    expect([dup, more, other, wait].map((t) => t.el.value)).toEqual(["hello", "hello", "hello", "hello"]);
    storage.setItem("piayn.draft.1", "mine");
    wait.open("1");
    await a.c.submit();
    expect([sent().length, a.reload().has(), load(late).has()]).toEqual([1, ["", {}], ["", {}]]);
    more.el.value = "hello, more"; more.c.input(); // (its draft not written yet)
    for (const t of [dup, more, other, wait]) t.c.newGone();
    expect([dup, more, other, wait].map((t) => [t.el.value, t.said()])).toEqual([["", T("composer.draftMoved")], ["hello, more", ""], ["", T("composer.draftMoved")], ["mine", ""]]);
    expect([dup, more, other, wait].map((t) => t.own!.getItem("piayn.draft.new"))).toEqual([null, "hello, more", null, null]);
    more.type("");
    wait.newSession("8");
    expect(wait.el.value).toBe("");
    // the same version in two tabs, only cleared in one: the other's stay
    const one = load(); one.type("both");
    const two = load(clone(one.own!)); one.type(""); two.c.newGone();
    expect([two.el.value, two.reload().el.value]).toEqual(["both", "both"]);
    // taken by New session in a tab that shows the browser's: gone here, with the paste; the same words typed here: not
    storage = new MemStorage();
    a = load();
    const same = load();
    same.paste(LONG); a.paste(LONG);
    const b = load();
    b.newSession("7");
    expect([storage.getItem("piayn.draft.7"), JSON.parse(storage.getItem("piayn.pastes.7")!)]).toEqual([b.el.value, { 1: LONG }]);
    a.c.newGone(); same.c.newGone();
    expect([a.has(), same.has()]).toEqual([["", {}], [b.el.value, { 1: LONG }]]);
    storage = new MemStorage();
    storage.setItem("piayn.draft.5", "ok");
    a = load();
    const c = load();
    a.type("ok"); c.type("ok"); c.newSession("6");
    a.c.newGone();
    expect([a.el.value, a.said(), a.reload().el.value]).toEqual(["ok", "", "ok"]);
    // (Stage 13.3q) sent with the storage full to the brim: the room its copy leaves is enough to say so to the other tab
    storage = new MemStorage();
    storage.setItem("piayn.draft.9", "mine");
    a = load(); a.type("hello");
    const twin = load(clone(a.own!));
    brim(storage);
    await a.c.submit();
    twin.c.newGone();
    expect([a.el.value, twin.el.value]).toEqual(["mine", ""]);
    // the session's copy lost the paste (the storage is full): the other tab keeps its own
    storage = new MemStorage();
    a = load();
    a.paste(LONG);
    const d = load(), set = storage.setItem;
    storage.setItem = function (k: string, v: string) { if (k === "piayn.pastes.7") throw new Error("full"); set.call(this, k, v); };
    d.newSession("7");
    a.c.newGone();
    expect([d.c.pastesOf("7"), a.has()]).toEqual([{ 1: LONG }, [d.el.value, { 1: LONG }]]);
  });
  test("(Stage 13.3f) no sessionStorage, or a full one: the browser's copy, never an older one of the tab's; pasted text that fits in neither is said, one that fits in either is not", async () => {
    const load = tabs(page().env);
    let t = load(null);
    t.type("see "); t.el.setSelectionRange(4, 4); t.paste(LONG);
    expect(t.reload().has()).toEqual(["see [Pasted #1: 300 lines]", { 1: LONG }]);
    storage = new MemStorage();
    t = load(); t.type("one");
    full(t.own!);
    t.type("one two");
    expect([t.said(), t.reload().el.value]).toEqual(["", "one two"]);
    t = load(clone(t.own!)); full(storage); t.type(""); t.paste(LONG);
    expect([t.said(), t.reload().has()]).toEqual(["", ["[Pasted #1: 300 lines]", { 1: LONG }]]);
    full(t.own!); t.type(""); t.paste(`${LONG}\n2`);
    expect(t.said()).toBe(T("composer.pasteNotKept"));
    // (Stage 13.3o) the browser's copy is an older version, what was typed since did not fit: it goes with the words sent,
    // after a reload, with no sessionStorage and in a tab that had it from there too; what another tab stored since stays
    for (const how of ["typed", "reloaded", "no sessionStorage", "shown", "another tab's since"]) {
      storage = new MemStorage();
      t = load(how === "no sessionStorage" ? null : new MemStorage()); t.type("hello");
      if (how === "shown") t = load();
      if (how === "another tab's since") load().type("theirs");
      full(storage);
      t.type("hello world");
      if (how === "reloaded") t = t.reload();
      expect([how, t.el.value, storage.getItem("piayn.draft.new")]).toEqual([how, "hello world", how === "another tab's since" ? "theirs" : "hello"]);
      await t.c.submit();
      expect([how, sent().at(-1)![1].text, storage.getItem("piayn.draft.new"), t.reload().el.value]).toEqual([how, "hello world", ...(how === "another tab's since" ? ["theirs", "theirs"] : [null, ""])]);
    }
    // (Stage 13.3q) moved into a session whose copy does not fit in the browser's storage: this tab keeps it, that session's
    // after a reload (not the home's), until it is sent; the send refused, or none yet, a long paste too
    for (const refused of [true, false]) {
      storage = new MemStorage();
      t = load(); t.type("hello");
      full(storage);
      t.type("hello world "); t.el.setSelectionRange(12, 12); t.paste(LONG);
      const [words] = t.has();
      if (refused) { answer = () => new Error("down"); await t.c.submit(); answer = () => ({}); } else t.open("9");
      t = t.reload();
      expect([refused, t.el.value]).toEqual([refused, ""]);
      t.open("9");
      expect([t.el.value, t.c.pastesOf("9"), t.said()]).toEqual([words, { 1: LONG }, ""]);
      t.type(`${words} more`);
      t = t.reload(); t.open("9");
      expect(t.el.value).toBe(`${words} more`);
      await t.c.submit();
      expect(sent().at(-1)![1].text).toBe(`hello world ${LONG} more`);
      t = t.reload();
      expect([t.el.value, [...t.own!.m.keys()]]).toEqual(["", []]);
      t.open("9");
      expect([t.el.value, t.c.pastesOf("9")]).toEqual(["", {}]);
    }
    // the room the home's copy leaves is enough: the session's is in the browser's storage, not in the tab's
    storage = new MemStorage();
    t = load(); t.type("hello");
    brim(storage);
    t.type("hello world"); t.open("9");
    expect([...storage.m, ...t.own!.m].filter(([k]) => /draft/.test(k))).toEqual([["piayn.draft.9", "hello world"]]);
  });
  test("(Stage 13.3f) a command run at the home leaves no draft", async () => {
    const p = page();
    await p.type("/pip hi");
    runTimers();
    expect(storage.getItem("piayn.draft.new")).toBe("/pip hi");
    act(() => { clearText(null, "/pip hi"); });
    expect([p.text().value, storage.getItem("piayn.draft.new"), tab!.getItem("piayn.draft.new")]).toEqual(["", null, null]);
  });
  test("(Stage 13.1q) words on their way from the home do not go into a session made meanwhile too; a missing #id does not add the home's words to themselves, nor lose their paste", async () => {
    let made!: (id: string) => void;
    const p = page({ ensureSession: () => new Promise((r) => { made = r; }) });
    storage.setItem("piayn.draft.s1", "mine");
    await p.type("go");
    await act(async () => { p.form.requestSubmit(); });
    open(p, "s1");
    await pressNew(p, "n1");
    expect(p.text().value).toBe("");
    await act(async () => { made("s1"); });
    await p.settle();
    expect([sent().map(([, b]) => b.text), storage.getItem("piayn.draft.new"), storage.getItem("piayn.draft.n1")]).toEqual([["go"], null, null]);
    // signed out at the home, the address edited to a session that is not there: signed in, the refresh drops it
    act(() => { stores().session.setState({ sid: null }); p.c.closed(); });
    await pasteIn(p, LONG);
    runTimers();
    const words = p.text().value;
    act(() => { stores().session.setState({ sid: "999" }); });
    act(() => { stores().session.setState({ sid: null }); p.c.missing("999"); });
    expect([p.text().value, storage.getItem("piayn.draft.new"), p.c.pastesOf(null)]).toEqual([words, words, { 1: LONG }]);
  });

  test("(Stage 13.1h) the session written in is deleted and another with a draft opens by itself: both stay; words kept already join them, their pastes renumbered; nothing waiting: a left session's words stay in the box as before", async () => {
    const p = page();
    storage.setItem("piayn.draft.s2", "two's"); storage.setItem("piayn.draft.s3", "three's");
    open(p, "s1");
    await pasteIn(p, LONG);
    const one = p.text().value;
    remove(p, "s1");
    open(p, "s2");
    expect([p.text().value, storage.getItem("piayn.draft.s2"), storage.getItem("piayn.draft.new"), p.c.pastesOf(null)]).toEqual(["two's", "two's", one, { 1: LONG }]);
    expect(said()).toEqual(KEPT()); // (Stage 13.1q)
    await p.type("");
    await pasteIn(p, `${LONG}\ntwo`);
    remove(p, "s2");
    open(p, "s3");
    expect([p.text().value, storage.getItem("piayn.draft.new")]).toEqual(["three's", `${one}\n[Pasted #2: 301 lines]`]);
    expect(p.c.pastesOf(null)).toEqual({ 1: LONG, 2: `${LONG}\ntwo` });
    await p.type("");
    remove(p, "s3"); // (an empty box, none left to open: refreshSessions' showNewDraft)
    act(() => { p.c.showNewDraft(); });
    expect(p.text().value).toBe(`${one}\n[Pasted #2: 301 lines]`);
    open(p, "s4");
    leave(p);
    expect([p.text().value.startsWith(one), storage.getItem("piayn.draft.new")]).toEqual([true, null]);
    open(p, "s4"); // (its own words, still its draft: opened again, its pastes with it)
    expect([p.text().value.startsWith(one), p.c.pastesOf("s4")]).toEqual([true, { 1: LONG, 2: `${LONG}\ntwo` }]);
    // two drafts that read the same, each a paste of its own
    await p.type("");
    remove(p, "s4");
    storage.setItem("piayn.draft.s5", one); storage.setItem("piayn.pastes.s5", JSON.stringify({ 1: "other" }));
    await pasteIn(p, LONG);
    open(p, "s5");
    expect([p.text().value, p.c.pastesOf("s5"), storage.getItem("piayn.draft.new"), p.c.pastesOf(null)]).toEqual([one, { 1: "other" }, one, { 1: LONG }]);
  });

  test("(Stage 13.1h) a send from the home that lands in a session opened meanwhile with its own draft: the words go once, that draft stays; one waiting for a session being made sends nothing else", async () => {
    let made!: (id: string) => void, making: Promise<string> | null = null;
    const p = page({ creating: () => making, ensureSession: () => new Promise((r) => { made = r; }) });
    storage.setItem("piayn.draft.s1", "mine");
    await p.type("go");
    await act(async () => { p.form.requestSubmit(); });
    open(p, "s1");
    await act(async () => { made("s1"); });
    await p.settle();
    expect([sent().map(([u, b]) => [u, b.text]), p.text().value, storage.getItem("piayn.draft.s1"), storage.getItem("piayn.draft.new")]).toEqual([[["/api/sessions/s1/messages", "go"]], "mine", "mine", null]);
    await p.type("");
    remove(p, "s1");
    storage.setItem("piayn.draft.s2", "two's");
    making = new Promise((r) => { made = r; });
    await p.type("again");
    await act(async () => { p.form.requestSubmit(); });
    open(p, "s2");
    act(() => { p.c.notice(""); });
    await act(async () => { made("s2"); });
    await p.settle();
    expect(said()).toEqual(KEPT()); // (Stage 13.1q) not sent: said
    expect([sent().length, p.text().value, storage.getItem("piayn.draft.new")]).toEqual([1, "two's", "again"]);
  });

  test("↑ in an empty box recalls the session's sent texts, newest first, then this browser's; ↓ comes back to the typed draft; not with a modifier, a selection or a held box; a recall is not stored as the draft", async () => {
    const p = page();
    storage.setItem("piayn.sent", JSON.stringify(["from elsewhere"]));
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    await p.type("");
    expect((await p.key({ key: "ArrowUp", ctrlKey: true })).defaultPrevented).toBe(false);
    const seq: string[] = [];
    for (const k of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown"]) { await p.key({ key: k }); seq.push(p.text().value); }
    expect(seq).toEqual(["second sent", "first sent", "from elsewhere", "first sent", "second sent", ""]);
    await p.type("typed");
    p.text().setSelectionRange(0, 0);
    await p.key({ key: "ArrowUp" });
    expect([p.text().value, stores().composer.getState().browsing?.draft]).toEqual(["second sent", "typed"]);
    runTimers();
    p.c.flushDraft();
    expect(storage.getItem("piayn.draft.s1")).toBe("typed");
    expect(rec.order.filter((x) => x === "close").length).toBeGreaterThan(0); // (the popups close on a recall)
  });
});

describe("long pastes", () => {
  test("a long text goes in as a token at the caret (kept per session, in memory and storage; the hint shows); the send puts it back and drops it; files go to the attachments' add", async () => {
    const files: unknown[] = [];
    const p = page({ attachments: () => ({ list: () => [], sent: () => {}, put: () => {}, add: (f, pasted) => { files.push([f.length, pasted]); } }) });
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    await p.type("see ");
    p.text().setSelectionRange(4, 4);
    const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
    const ev = (data: string, fl: unknown[] = []) => ({ clipboardData: { files: fl, getData: () => data }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
    const e1 = ev(long);
    await act(async () => { p.c.paste(e1 as unknown as ClipboardEvent); });
    const label = W.I18N ? W.lib.pasteLabel(1, long) : "";
    expect([e1.defaultPrevented, p.text().value, p.q("#paste-hint").hidden, JSON.parse(storage.getItem("piayn.pastes.s1")!)]).toEqual([true, `see ${label}`, false, { 1: long }]);
    const e2 = ev("short", [{}]);
    await act(async () => { p.c.paste(e2 as unknown as ClipboardEvent); });
    expect([e2.defaultPrevented, files]).toEqual([false, [[1, true]]]);
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([sent()[0]![1].text, p.c.pastesOf("s1"), p.q("#paste-hint").hidden]).toEqual([`see ${long}`, {}, true]);
  });
});

describe("(Stage 12.4p, D639) attachment tokens in the text", () => {
  test("new files' tokens go in at the caret (a space where words touch); deleting one's text takes its file off, an undo brings it back; a recall is no edit; Remove takes the text out; put renames; the send gives each file its token", async () => {
    const A: { gone: string[][]; back: string[][]; list: any[]; put: any[] } = { gone: [], back: [], list: [{ key: 1, status: "done", name: "a-1.png", display: "a.png", token: "[Image#1]" }, { key: 2, status: "done", name: "n-1.md", display: "n.md" }], put: [] };
    const p = page({ attachments: () => ({ list: () => A.list, sent: () => {}, add: () => {}, tokensGone: (_s, t) => { A.gone.push(t); }, tokensBack: (_s, t) => { A.back.push(t); },
      put: (_s, atts) => { A.put.push(atts); return { renames: { "[Image#1]": "[Image#3]" }, added: ["[File#2]"] }; } }) });
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    await p.type("see this");
    p.text().setSelectionRange(3, 3);
    await act(async () => { await p.c.insertTokens("s1", ["[Image#1]", "[File#1]"]); });
    expect(p.text().value).toBe("see [Image#1] [File#1] this");
    p.text().setSelectionRange(p.text().value.length, p.text().value.length);
    await act(async () => { await p.c.insertTokens("s1", ["[File#2]"]); });
    expect([p.text().value, stores().composer.getState().value, A.gone, A.back]).toEqual(["see [Image#1] [File#1] this [File#2] ", "see [Image#1] [File#1] this [File#2] ", [], [["[Image#1]", "[File#1]"], ["[File#2]"]]]); // (back: the draft's own, nothing to bring)
    A.back.length = 0;
    await p.type("see [File#1] this [File#2] ");
    await p.type("see [Image#1] [File#1] this [File#2] ");
    expect([A.gone, A.back]).toEqual([[["[Image#1]"]], [["[Image#1]"]]]);
    // a recalled text (↑) replaces the words without an edit: nothing leaves (Stage 12.4w: the draft's files' tokens after it)
    await p.type("");
    expect(A.gone.at(-1)).toEqual(["[Image#1]", "[File#1]", "[File#2]"]);
    await p.key({ key: "ArrowUp" });
    expect([p.text().value, A.gone.length]).toEqual(["second sent [Image#1]", 2]);
    await p.type("[Image#1] x [File#1] y");
    await act(async () => { await p.c.removeToken("s1", "[File#1]"); });
    expect([p.text().value, stores().composer.getState().value]).toEqual(["[Image#1] x y", "[Image#1] x y"]);
    // another session: its parked words get them
    await act(async () => { await p.c.insertTokens("s9", ["[File#1]"]); });
    expect(p.c.texts.get("s9")).toBe("[File#1] ");
    // put: the words follow the renames, a file without a token gets its own after them
    await act(async () => { p.c.put("s1", { text: "look [Image#1]", attachments: [{ name: "q-1.png" }] }); });
    expect([A.put.length, p.text().value.split("\n")[0]]).toEqual([1, "look [Image#3] [File#2]"]);
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect(sent()[0]![1].attachments).toEqual([{ name: "a-1.png", display: "a.png", token: "[Image#1]" }, { name: "n-1.md", display: "n.md" }]);
  });

  /** (Stage 12.4w, D641) A draft's attachments as the real ones renumber: a clash takes the next number free of the list and `avoid`. */
  const draftAtts = (list: any[]) => ({
    list: () => list, sent: () => {}, add: () => {}, put: () => ({ renames: {}, added: [] }), tokensGone: () => {}, tokensBack: () => {},
    renumber: (_s: string, clash: string[], avoid: string[]) => {
      const map: Record<string, string> = {};
      for (const a of list) if (clash.includes(a.token)) {
        const kind = a.token.slice(1, 6) === "Image" ? "Image" : "File";
        let n = 1;
        while ([...list.map((b) => b.token), ...avoid].includes(`[${kind}#${n}]`)) n++;
        map[a.token] = a.token = `[${kind}#${n}]`;
      }
      return map;
    },
  });

  test("(Stage 12.4w, D641) a change that is no typing (a recall, a fill, a put) and the send put back the tokens the text lost; a recalled text's token the draft has: the draft's file takes the next number; ↓ back to the draft: no token twice", async () => {
    const list = [{ key: 1, status: "done", name: "a-1.png", display: "a.png", token: "[Image#1]" }];
    const p = page({ attachments: () => draftAtts(list), sessionSent: () => ["plain old", "old [Image#1] text"] });
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    await p.type("look [Image#1]");
    p.text().setSelectionRange(0, 0);
    await p.key({ key: "ArrowUp" });
    // the old text's [Image#1] is another file: the draft's is [Image#2] now, in the kept draft too, and after the words
    expect([p.text().value, list[0]!.token, stores().composer.getState().browsing?.draft, stores().composer.getState().value]).toEqual(["old [Image#1] text [Image#2]", "[Image#2]", "look [Image#2]", "old [Image#1] text [Image#2]"]);
    expect(p.text().selectionStart).toBe(p.text().value.length);
    p.c.flushDraft();
    expect(storage.getItem("piayn.draft.s1")).toBe("look [Image#2]");
    await p.key({ key: "ArrowUp" });
    expect(p.text().value).toBe("plain old [Image#2]");
    await p.key({ key: "ArrowDown" });
    await p.key({ key: "ArrowDown" });
    expect([p.text().value, stores().composer.getState().browsing, list[0]!.token]).toEqual(["look [Image#2]", null, "[Image#2]"]);
    // a fill: after its words (the caret at their end)
    act(() => { p.c.fill("suggested"); });
    expect([p.text().value, p.text().selectionStart]).toEqual(["suggested [Image#2]", 9]);
    // a put into a box that lost them (set with no input)
    act(() => { p.text().value = ""; p.c.put("s1", { text: "> quoted" }); });
    expect(p.text().value).toBe("> quoted [Image#2]");
    // the send: the box's words lost them (no input heard): they go with the words
    act(() => { p.text().value = "just words"; });
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([sent()[0]![1].text, sent()[0]![1].attachments]).toEqual(["just words [Image#2]", [{ name: "a-1.png", display: "a.png", token: "[Image#2]" }]]);
  });

  test("(Stage 12.4x, D641) Backspace right after a token of the draft's (Delete right before one) takes the whole token (its file off); not inside one, with a selection or a modifier, while composing, or a token no file has; a touch keyboard's beforeinput too", async () => {
    const list = [{ key: 1, status: "done", name: "a-1.png", display: "a.png", token: "[Image#1]" }, { key: 2, status: "done", name: "b-1.txt", display: "b.txt", token: "[File#1]" }];
    const gone: string[][] = [];
    const p = page({ attachments: () => ({ ...draftAtts(list), tokensGone: (_s: string, t: string[]) => { gone.push(t); } }) });
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    await p.type("a [Image#1] b [File#1] [File#7]");
    const at = async (s: number, e = s) => { p.text().setSelectionRange(s, e); };
    const none = async (o: Parameters<typeof p.key>[0], s: number, e = s) => { await at(s, e); expect((await p.key(o)).defaultPrevented).toBe(false); };
    await none({ key: "Backspace" }, 6); // (inside it)
    await none({ key: "Backspace" }, 2, 11); // (a selection)
    await none({ key: "Backspace", ctrlKey: true }, 11); // (a modifier: the browser's word delete)
    await none({ key: "Backspace", isComposing: true }, 11);
    await none({ key: "Delete" }, 11); // (Delete after it)
    await none({ key: "Backspace" }, 31); // ([File#7]: no file)
    await at(11);
    expect((await p.key({ key: "Backspace" })).defaultPrevented).toBe(true);
    expect([p.text().value, p.text().selectionStart, gone]).toEqual(["a  b [File#1] [File#7]", 2, [["[Image#1]"]]]);
    await at(5);
    expect((await p.key({ key: "Delete" })).defaultPrevented).toBe(true);
    expect([p.text().value, gone.at(-1)]).toEqual(["a  b  [File#7]", ["[File#1]"]]);
    // a touch keyboard: no key event, its beforeinput (not while composing)
    list.push({ key: 3, status: "done", name: "c-1.txt", display: "c.txt", token: "[File#7]" });
    const before = async (inputType: string, isComposing = false) => {
      const e = new Event("beforeinput", { bubbles: true, cancelable: true });
      Object.assign(e, { inputType, isComposing });
      await act(async () => { p.text().dispatchEvent(e); });
      return e.defaultPrevented;
    };
    await at(14);
    expect([await before("deleteContentBackward", true), await before("insertText"), p.text().value]).toEqual([false, false, "a  b  [File#7]"]);
    expect([await before("deleteContentBackward"), p.text().value, gone.at(-1)]).toEqual([true, "a  b  ", ["[File#7]"]]);
  });

  test("(Stage 12.4w, D641) a file added while a message is on its way: its token goes in when that send ends, not when its file was taken off meanwhile", async () => {
    const list: any[] = [];
    const p = page({ attachments: () => draftAtts(list) });
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    let take!: (v: unknown) => void;
    answer = (path) => (path.endsWith("/messages") ? new Promise((r) => { take = r; }) : {});
    await p.type("first words");
    await act(async () => { p.form.requestSubmit(); });
    list.push({ key: 5, status: "done", name: "b-1.txt", display: "b.txt", token: "[File#1]" }, { key: 6, status: "done", name: "c-1.txt", display: "c.txt", token: "[File#2]" });
    await act(async () => { await p.c.insertTokens("s1", ["[File#1]", "[File#2]"]); });
    expect(p.text().value).toBe("first words");
    list.splice(0, 1); // ([File#1]'s card: Remove)
    await act(async () => { take({}); });
    await p.settle();
    expect(p.text().value).toBe("[File#2]");
  });
});

describe("(Stage 11.7f, D585) what ui-paste, ui-quote-reply and ui-commands read as source", () => {
  test("a no-session paste moves into the first session opened; a missing #id's go back to no session", async () => {
    const p = page();
    act(() => { stores().session.setState({ sid: null }); });
    await p.type("see ");
    p.text().setSelectionRange(4, 4);
    const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
    await act(async () => { p.c.paste({ clipboardData: { files: [], getData: () => long }, preventDefault() {} } as unknown as ClipboardEvent); });
    expect(p.c.pastesOf(null)).toEqual({ 1: long });
    act(() => { p.c.park("s1"); stores().session.setState({ sid: "s1" }); });
    expect([p.c.pastesOf("s1"), p.c.pastesOf(null)]).toEqual([{ 1: long }, {}]);
    act(() => { p.c.missing("s1"); });
    expect([p.c.pastesOf(null), p.c.pastesOf("s1")]).toEqual([{ 1: long }, {}]);
  });

  test("composeText's send: before the body is made (a handler's text is what goes), its sent callbacks hear the session once the server took it", async () => {
    const heard: string[] = [];
    const p = page({ emit: (name, x: any) => { rec.emits.push([name, { ...x }]); if (name === "composeText" && x.phase === "send") { x.text = `> q\n\n${x.text}`; x.sent.push((id: string) => heard.push(id)); } } });
    act(() => { stores().session.setState({ sid: "s1" }); });
    let take!: (v: unknown) => void;
    answer = (path) => (path.endsWith("/messages") ? new Promise((r) => { take = r; }) : {});
    await p.type("reply");
    await act(async () => { p.form.requestSubmit(); });
    expect([sent().map(([, b]) => b.text), heard]).toEqual([["> q\n\nreply"], []]);
    // (Stage 5.0t, restored 11.7i) the quotes are in the request id's fingerprint (4.9d, D248): the id kept while the
    // answer is on its way is the one of the words that went, quotes and all — a retry with them is one message
    const [, b] = sent()[0]!;
    expect([b.requestId, JSON.parse(storage.getItem(SEND_IDS_KEY)!)]).toEqual(["req-1", [{ sid: "s1", fp: sendFingerprint(["messages", "> q\n\nreply", [], b.whenBusy]), id: "req-1" }]]);
    await act(async () => { take({}); });
    await p.settle();
    expect(heard).toEqual(["s1"]);
  });

  test("a submit a 'submit' handler took closes no popup; any other closes the / popup first, one that only says it is still sending too", async () => {
    let closed = 0;
    const p = page({ closeCommands: () => { closed++; } });
    act(() => { stores().session.setState({ sid: "s1" }); });
    rec.took = Promise.resolve();
    await p.type("/stop");
    await act(async () => { p.form.requestSubmit(); });
    await p.settle();
    expect([closed, sent().length]).toEqual([0, 0]);
    rec.took = false;
    let take!: (v: unknown) => void;
    answer = (path) => (path.endsWith("/messages") ? new Promise((r) => { take = r; }) : {});
    await p.type("/review x");
    await act(async () => { p.form.requestSubmit(); });
    expect([closed, sent().map(([, b]) => b.text)]).toEqual([1, ["/review x"]]);
    await act(async () => { p.form.requestSubmit(); });
    expect([closed, p.q("#notice").textContent]).toEqual([2, T("send.stillSending")]);
    await act(async () => { take({}); });
    await p.settle();
  });
});

describe("the notice line", () => {
  test("an error by default, info neutral; a text function drawn again in another language; an action's link runs and clears it; clearNotice keeps one the page keeps", async () => {
    let kept = false;
    const p = page({ keepNotice: () => kept });
    act(() => { p.c.notice(() => T("send.waitUpload")); });
    expect([p.q("#notice").hidden, p.q("#notice").className, p.q("#notice").textContent]).toEqual([false, "notice", T("send.waitUpload")]);
    const before = W.I18N.locale();
    await act(async () => { W.I18N.setLocale(before === "en" ? "ko" : "en", { persist: false }); });
    expect(p.q("#notice").textContent).toBe(T("send.waitUpload"));
    await act(async () => { W.I18N.setLocale(before, { persist: false }); });
    let ran = 0;
    act(() => { p.c.notice("expired", "info", { label: () => "Open", run: () => { ran++; } }); });
    expect([p.q("#notice").className, p.q("#notice").textContent]).toEqual(["notice info", "expired Open"]);
    kept = true;
    act(() => { p.c.clearNotice(); });
    expect(p.q("#notice").hidden).toBe(false);
    await act(async () => { p.q(".notice-act").click(); });
    expect([ran, p.q("#notice").hidden]).toEqual([1, true]);
  });
});
