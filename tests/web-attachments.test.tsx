// The composer's attachments (Stage 8.7b; was public/app.d/attachments.js — the source pins of tests/ui-attached.test.ts,
// ui-queue-modes.test.ts's putAttachments, ui-projects.test.ts's chipFor / addFiles and ui-sheets.test.ts's fake-DOM
// attachmentChip came here): web/core/attachments.ts over the `composer` store with web/features/composer's AttCard
// (Stage 12.4p, D639: the chips row is gone — each file is a token in the text, its card over the token; here the
// cards are drawn as a list, what the token's popover holds).
// The upload queue (one at a time, its progress), the size limit, at most MAX_ATTACH, no provider, a pasted file's
// name, the chips (thumbnail, meta, Retry, Remove; dimmed and kept while their message is on its way, Stage 4.6b), a
// sign-in that ended, the references kept in piayn.attached and put back by the session's first state (Stage 4.6b,
// D213), files put back with a queued message (Stage 4.1g), the sent ones leaving, drag and drop. The browser flows:
// tests/e2e.d/attachments.ts, queue-modes.ts (Edit), pip.ts.
// Run: bun test tests/web-attachments.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { MemStorage } from "./helpers/fakedom.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const { stores } = await import("../web/core/store.ts");
const AT = await import("../web/core/attachments.ts");
const { AttCard, TokenMirror, TokenText } = await import("../web/features/att-tokens/AttTokens.tsx");
const { useStore } = await import("../web/core/store.ts");
const { unsaved, unsavedInput } = await import("../web/core/chunk.ts");
const { createRef } = await import("react");

/** The draft's cards (what each token's popover shows) as a list: the old chips' place in these tests. */
function Cards(): any {
  const atts = useStore(stores().composer, (s) => s.atts), hold = useStore(stores().composer, (s) => s.hold);
  return <>{atts.map((a) => { const going = !!hold && hold.going.has(a.key); return <li key={a.key} className="card" data-going={going ? "" : undefined}><AttCard a={a} sid={a.sid} draft going={going} /></li>; })}</>;
}
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const L = () => W.lib;

/** A fake XHR: what was sent, and the test answers it. */
class Xhr {
  upload: { onprogress: ((e: any) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null; onerror: (() => void) | null = null; onabort: (() => void) | null = null;
  status = 0; responseText = ""; url = ""; body = ""; aborted = false;
  open(_m: string, url: string) { this.url = url; }
  setRequestHeader() {}
  send(body: string) { this.body = body; }
  abort() { this.aborted = true; this.onabort?.(); }
  answer(status: number, body: object) { this.status = status; this.responseText = JSON.stringify(body); this.onload?.(); }
}

let storage: MemStorage, notices: [string, string | undefined][], ready: boolean, logins: number, answer: (path: string) => unknown, focused: number;
let inserted: [string, string[]][], removedToks: [string, string][];
beforeEach(() => {
  storage = new MemStorage(); notices = []; ready = true; logins = 0; focused = 0; inserted = []; removedToks = [];
  answer = () => ({ files: [] });
  document.body.replaceChildren();
});

function page(sid: string | null = "11", over: Partial<Parameters<typeof AT.createAttachments>[2]> = {}) {
  W.stores();
  act(() => { stores().session.setState({ sid }); });
  const form = document.createElement("form");
  form.id = "form";
  const ul = document.createElement("ul");
  ul.id = "attachments";
  ul.hidden = true;
  form.append(ul);
  document.body.append(form);
  const a = AT.createAttachments(stores().composer, stores().session, {
    t: T, storage: () => storage as unknown as Storage, notice: (msg, kind) => { notices.push([typeof msg === "function" ? msg() : msg, kind]); },
    ready: () => ready, uploadMax: () => 100, ensureSession: async () => stores().session.getState().sid || "new1",
    askedForProject: () => false, showLogin: () => { logins++; }, api: async (path) => answer(path), focusBox: () => { focused++; },
    form: () => form, xhr: () => { const x = new Xhr(); xhrs.push(x); return x as unknown as XMLHttpRequest; },
    insertTokens: (id, toks) => { inserted.push([id, toks]); }, tokenRemoved: (id, tok) => { removedToks.push([id, tok]); },
    ...over,
  });
  // (Stage 8.8y) this page's own requests: a file read late by an earlier test's queue (its FileReader is happy-dom's,
  // slower in a loaded worker) never lands in this test's list
  const xhrs: Xhr[] = [];
  AT.setPageAttachments(a);
  render(<Cards />, { container: ul });
  const nameOf = (li: Element) => li.querySelector(".att-name")!.lastChild!.textContent;
  const chips = () => [...ul.querySelectorAll<HTMLElement>(".card")].map((li) => `${li.querySelector<HTMLElement>(".att-card")!.dataset.status}:${nameOf(li)}:${li.querySelector(".att-meta")!.textContent}${li.hasAttribute("data-going") ? ":going" : ""}`);
  const button = (name: string, i: number) => [...ul.querySelectorAll<HTMLElement>(".card")].find((li) => nameOf(li) === name)!.querySelectorAll<HTMLButtonElement>("button")[i]!;
  const toks = () => stores().composer.getState().atts.map((v) => v.token);
  // FileReader is the browser's (happy-dom: async); the queue runs one file at a time. (Stage 8.8y) Wait until the queue
  // has made its n-th request (a fixed number of ticks was too few in a loaded worker: a late read changed the chips
  // outside act, or after the test). Every test ends with its queue waiting on an unanswered request or empty.
  const settle = (n: number) => W.waitFor(() => expect(xhrs.length).toBe(n));
  return { a, ul, form, chips, button, settle, xhrs, toks };
}
const file = (name: string, size = 10, type = "text/plain") => new File(["x".repeat(size)], name, { type });

describe("the upload queue and the chips", () => {
  test("one at a time: reading, uploading n %, then done (its size, the image's thumbnail); the next starts after", async () => {
    const p = page();
    await act(async () => { await p.a.add([file("a.png", 10, "image/png"), file("b.txt", 20)], false); });
    expect(p.chips()).toEqual([`reading:a.png:${T("att.reading")}`, `reading:b.txt:${T("att.reading")}`]);
    // (Stage 12.4p, D639) each file its token, numbered per kind, all of them into the text at once
    expect([p.toks(), inserted]).toEqual([["[Image#1]", "[File#1]"], [["11", ["[Image#1]", "[File#1]"]]]]);
    await p.settle(1);
    const x = p.xhrs[0]!;
    expect([x.url, JSON.parse(x.body).name, p.chips()[0]]).toEqual(["/api/sessions/11/uploads", "a.png", `uploading:a.png:${T("att.uploading", { percent: 0 })}`]);
    await act(async () => { x.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 2 }); });
    expect(p.chips()[0]).toBe(`uploading:a.png:${T("att.uploading", { percent: 50 })}`);
    await act(async () => { x.answer(201, { name: "a-1.png", display: "a.png", size: 70, image: true }); });
    await p.settle(2);
    expect([p.chips()[0], p.ul.querySelector("img.att-preview")!.getAttribute("src"), p.xhrs.length]).toEqual([`done:a.png:${L().formatBytes(70)} · PNG`, L().uploadUrl("11", "a-1.png"), 2]);
    // (the composer's Send follows: a done chip)
    expect(stores().composer.getState().atts.map((v) => v.status)).toEqual(["done", "uploading"]);
  });

  test("(Stage 13.1i) a file on its way or failed is what a reload would lose (web/core/chunk.ts unsaved); uploaded or taken off, not", async () => {
    unsaved.clear(); // (the earlier tests' pages)
    const p = page();
    expect(unsavedInput()).toBe(false);
    await act(async () => { await p.a.add([file("a.txt"), file("b.txt")], false); });
    expect(unsavedInput()).toBe(true);
    await p.settle(1);
    await act(async () => { p.xhrs[0]!.answer(201, { name: "a-1.txt", display: "a.txt", size: 10 }); });
    await p.settle(2);
    expect(unsavedInput()).toBe(true); // (the second)
    await act(async () => { p.xhrs[1]!.onerror!(); });
    expect(unsavedInput()).toBe(true); // (its Retry has the file)
    act(() => { p.a.remove(stores().composer.getState().atts[1]!.key); });
    expect(unsavedInput()).toBe(false);
  });

  test("over the size limit: an error chip, nothing sent; at most MAX_ATTACH, then why; no provider: why, no chip", async () => {
    const p = page();
    await act(async () => { await p.a.add([file("big.bin", 1000)], false); });
    expect([p.chips(), p.xhrs.length]).toEqual([[`error:big.bin:${L().uploadErrorText("too_large")}`], 0]);
    await act(async () => { await p.a.add(Array.from({ length: 12 }, (_, i) => file(`f${i}.txt`)), false); });
    expect([p.chips().length, notices]).toEqual([AT.MAX_ATTACH, [[L().uploadErrorText("too_many_attachments"), undefined]]]);
    await p.settle(1); // (the first of them uploading, the rest after it)
    ready = false;
    const q = page("12");
    await act(async () => { await q.a.add([file("x.txt")], false); });
    expect([q.chips(), notices.at(-1), inserted.map(([id, t]) => [id, t.length])]).toEqual([[], [T("att.noProvider"), "info"], [["11", 1], ["11", AT.MAX_ATTACH - 1]]]);
  });

  test("no session yet: ensureSession gets the files (they wait in the picker); a project asked for: no notice, no chip; another failure: why", async () => {
    const got: unknown[][] = [];
    const err = Object.assign(new Error("no project"), { code: "x" });
    let asked = true;
    const p = page(null, { ensureSession: async (...a: unknown[]) => { got.push(a); throw err; }, askedForProject: (e: unknown) => asked && e === err });
    const f = file("a.txt");
    await act(async () => { await p.a.add([f], true); });
    expect([got, p.chips(), notices]).toEqual([[[undefined, { files: [f], pasted: true }]], [], []]);
    asked = false;
    await act(async () => { await p.a.add([f], false); });
    expect([p.chips(), notices]).toEqual([[], [[T("att.sessionFailed", { error: L().requestErrorText("x", "no project") }), undefined]]]);
  });

  test("a pasted file is named by its time; a failed upload's Retry queues it again; Remove takes it off (its token out of the text) and gives the box the focus", async () => {
    const p = page();
    await act(async () => { await p.a.add([file("image.png", 10, "image/png")], true); });
    const name = stores().composer.getState().atts[0]!.display;
    expect(name.startsWith("paste-")).toBe(true);
    await p.settle(1);
    await act(async () => { p.xhrs[0]!.onerror!(); });
    expect(p.chips()).toEqual([`error:${name}:${L().uploadErrorText("network")}`]);
    await act(async () => { p.button(name, 0).click(); }); // Retry
    await p.settle(2);
    expect([p.xhrs.length, p.chips()[0]!.split(":")[0]]).toEqual([2, "uploading"]);
    await act(async () => { p.button(name, 0).click(); }); // Remove (no Retry while it uploads)
    expect([p.chips(), p.xhrs[1]!.aborted, focused, removedToks]).toEqual([[], true, 1, [["11", "[Image#1]"]]]);
  });

  test("a sign-in that ended: the chip says so, the login shows", async () => {
    const p = page();
    await act(async () => { await p.a.add([file("a.txt")], false); });
    await p.settle(1);
    await act(async () => { p.xhrs[0]!.answer(401, {}); });
    expect([p.chips(), logins]).toEqual([[`error:a.txt:${T("att.loginRequired")}`], 1]);
  });

  test("while its message is on its way a card has no Remove and remove() does nothing; one added meanwhile does; sent ones leave, others stay; the numbers start again", async () => {
    const p = page();
    act(() => { p.a.put("11", [{ name: "a-1.png", display: "a.png", size: 5, image: true }, { name: "b-1.txt", display: "b.txt", size: 6 }]); });
    const [ka, kb] = stores().composer.getState().atts.map((v) => v.key);
    act(() => { stores().composer.setState({ hold: { sid: "11", going: new Set([ka!, kb!]) } }); });
    await act(async () => { await p.a.add([file("c.txt")], false); });
    expect(p.chips().map((c) => c.endsWith(":going"))).toEqual([true, true, false]);
    expect([p.button("a.png", 0), p.button("c.txt", 0).getAttribute("aria-label")]).toEqual([undefined, T("att.removeLabel", { name: "c.txt" })]);
    await act(async () => { p.a.remove(ka!); await p.a.tokensGone("11", ["[Image#1]"]); });
    expect([p.chips().length, p.toks()]).toEqual([3, ["[Image#1]", "[File#1]", "[File#2]"]]);
    act(() => { stores().composer.setState({ hold: null }); p.a.sent("11", new Set([ka!, kb!])); });
    expect(p.chips().map((c) => c.split(":")[1])).toEqual(["c.txt"]);
    await p.settle(1);
    await act(async () => { await p.a.tokensGone("11", ["[File#2]"]); }); // (its upload called off: not kept aside)
    expect([p.toks(), p.xhrs[0]!.aborted]).toEqual([[], true]);
    await act(async () => { await p.a.add([file("d.png", 5, "image/png")], false); });
    expect(p.toks()).toEqual(["[Image#1]"]); // (a draft sent: from 1 again)
    await p.settle(2);
  });
});

describe("kept with the draft (Stage 4.6b, D213) and put back (Stage 4.1g)", () => {
  test("put: done chips after those there, a name once, at most MAX_ATTACH; the done ones are stored as references; another session's draft keeps its own", async () => {
    const p = page();
    act(() => { p.a.put("11", [{ name: "a-1.png", display: "a.png", size: 5, image: true }, { name: "a-1.png" }, null, { display: "no name" }]); });
    expect(p.chips()).toEqual([`done:a.png:${L().formatBytes(5)} · PNG`]);
    expect(L().readAttached(storage, "11").map((x: any) => x.name)).toEqual(["a-1.png"]);
    act(() => { p.a.put("19", [{ name: "z-1.txt", display: "z.txt", size: 1 }]); });
    expect([p.chips().length, p.a.list("19").map((x) => x.name)]).toEqual([1, ["z-1.txt"]]);
    act(() => { stores().session.setState({ sid: "19" }); });
    expect(p.chips().map((c) => c.split(":")[1])).toEqual(["z.txt"]);
    act(() => { p.a.forget("19"); });
    expect([p.chips(), L().readAttached(storage, "19")]).toEqual([[], []]);
  });

  test("(Stage 12.4p, D639) tokens: put keeps a file's own, renames one the draft has, gives one to a file without; stored with the reference; deleted text takes the file off, an undo brings it back", async () => {
    const p = page();
    act(() => { p.a.put("11", [{ name: "a-1.png", display: "a.png", size: 5, image: true, token: "[Image#1]" }]); });
    let r: any;
    act(() => { r = p.a.put("11", [{ name: "b-1.png", display: "b.png", size: 5, image: true, token: "[Image#1]" }, { name: "c-1.txt", display: "c.txt", size: 1, token: "[File#4]" }, { name: "d-1.txt", display: "d.txt", size: 1 }, { name: "e-1.txt", token: "nope" }]); });
    expect([p.toks(), r]).toEqual([["[Image#1]", "[Image#2]", "[File#4]", "[File#5]", "[File#6]"], { renames: { "[Image#1]": "[Image#2]" }, added: ["[File#5]", "[File#6]"] }]);
    expect(L().readAttached(storage, "11").map((x: any) => x.token)).toEqual(["[Image#1]", "[Image#2]", "[File#4]", "[File#5]", "[File#6]"]);
    // the text lost "[Image#2]" and "[File#4]": they leave (kept aside); typing them back (an undo) brings them back
    await act(async () => { await p.a.tokensGone("11", ["[Image#2]", "[File#4]", "[File#9]"]); });
    expect([p.toks(), L().readAttached(storage, "11").length]).toEqual([["[Image#1]", "[File#5]", "[File#6]"], 3]);
    await act(async () => { await p.a.add([file("f.png", 5, "image/png")], false); }); // (a number kept aside is not given again)
    expect(p.toks().at(-1)).toBe("[Image#3]");
    await act(async () => { await p.a.tokensBack("11", ["[File#4]", "[Image#7]"]); });
    expect(p.chips().map((c) => c.split(":")[1])).toEqual(["a.png", "d.txt", "e-1.txt", "f.png", "c.txt"]);
    // (Stage 12.4w, D641) a recalled text holds [Image#1] and [Image#4]: the draft's [Image#1] takes the next number free
    // of the draft, the files kept aside ([Image#2]) and that text; stored so
    let map: any;
    act(() => { map = p.a.renumber("11", ["[Image#1]", "[File#9]"], ["[Image#1]", "[Image#4]"]); });
    expect([map, p.toks()]).toEqual([{ "[Image#1]": "[Image#5]" }, ["[Image#5]", "[File#5]", "[File#6]", "[Image#3]", "[File#4]"]]);
    expect(L().readAttached(storage, "11").map((x: any) => x.token)).toContain("[Image#5]");
    await p.settle(1);
  });

  test("the session's first state puts back the stored ones the server still has, before those added since; once per load", async () => {
    L().writeAttached(storage, "11", [{ name: "old-1.png", display: "old.png", size: 9, image: true }, { name: "gone-1.txt", display: "gone.txt", size: 3 }]);
    const asked: string[] = [];
    answer = (path) => { asked.push(path); return { files: [{ name: "old-1.png", size: 9 }] }; };
    const p = page();
    act(() => { p.a.put("11", [{ name: "new-1.txt", display: "new.txt", size: 2 }]); });
    // (a chip added before the check is stored with the old ones)
    expect(L().readAttached(storage, "11").map((x: any) => x.name)).toEqual(["old-1.png", "gone-1.txt", "new-1.txt"]);
    await act(async () => { await p.a.restore({ items: [] }); });
    expect([asked, p.chips().map((c) => c.split(":")[1])]).toEqual([["/api/sessions/11/uploads?names=old-1.png,gone-1.txt"], ["old.png", "new.txt"]]);
    // (Stage 12.4p) one kept before tokens gets one, into the text
    expect([p.toks(), inserted]).toEqual([["[Image#1]", "[File#1]"], [["11", ["[Image#1]"]]]]);
    await act(async () => { await p.a.restore({ items: [] }); });
    expect(asked.length).toBe(1);
  });
});

describe("the paperclip and drag and drop", () => {
  test("a drop with files anywhere: the form marked while over it, the files added; without files: the browser's; over the login: none", async () => {
    const p = page();
    const attach = document.createElement("button"), input = document.createElement("input");
    attach.id = "attach"; input.id = "file-input"; input.type = "file";
    document.body.append(attach, input);
    p.a.install(document);
    let picked = 0;
    input.click = () => { picked++; };
    attach.click();
    const drag = (type: string, files: File[] | null) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: files ? { types: ["Files"], files, dropEffect: "" } : { types: ["text/plain"], files: [] } });
      window.dispatchEvent(e);
      return e;
    };
    const over = drag("dragover", [file("d.txt")]);
    expect([picked, over.defaultPrevented, p.form.classList.contains("dragover")]).toEqual([1, true, true]);
    expect(drag("dragover", null).defaultPrevented).toBe(false);
    await act(async () => { drag("drop", [file("d.txt")]); await new Promise((r) => setTimeout(r, 0)); });
    expect([p.form.classList.contains("dragover"), p.chips().map((c) => c.split(":")[1])]).toEqual([false, ["d.txt"]]);
    await p.settle(1);
  });
});

describe("(Stage 12.4p, D639) the tokens drawn", () => {
  test("the box's mirror: a span per token of the draft's files (its state, its progress), none without one; a mouse over one opens its card, Remove there takes the file off", async () => {
    const p = page();
    const box = createRef<HTMLTextAreaElement>();
    const host = document.createElement("div");
    document.body.append(host);
    render(<><TokenMirror box={box} /><textarea ref={box} /></>, { container: host });
    act(() => { stores().composer.setState({ value: "see [Image#1] and [File#3]" }); });
    expect(host.querySelector(".att-mirror")).toBe(null); // (no file has those tokens)
    await act(async () => { await p.a.add([file("a.png", 10, "image/png")], false); });
    act(() => { stores().composer.setState({ value: "see [Image#1] and [File#3]\n" }); });
    const m = host.querySelector<HTMLElement>(".att-mirror")!;
    expect([m.getAttribute("aria-hidden"), [...m.querySelectorAll<HTMLElement>(".att-tok")].map((s) => [s.dataset.tok, s.dataset.status, s.style.getPropertyValue("--p")]), m.textContent]).toEqual(["true", [["[Image#1]", "reading", "0%"]], "see [Image#1] and [File#3]\n\u200b"]);
    // (happy-dom lays nothing out: every rect is 0,0 — the pointer at 0,0 is over the span)
    act(() => { box.current!.dispatchEvent(Object.assign(new Event("pointermove"), { pointerType: "mouse", clientX: 0, clientY: 0 })); });
    const pop = document.body.querySelector<HTMLElement>(".att-pop")!;
    expect([pop.getAttribute("role"), pop.querySelector(".att-card-tok")!.textContent, pop.querySelector<HTMLElement>(".att-card")!.dataset.status]).toEqual(["tooltip", "[Image#1]", "reading"]);
    await p.settle(1);
    act(() => { pop.querySelector<HTMLButtonElement>(".att-card-remove")!.click(); });
    expect([p.toks(), removedToks, p.xhrs[0]!.aborted, host.querySelector(".att-mirror"), document.body.querySelector(".att-pop")]).toEqual([[], [["11", "[Image#1]"]], true, null, null]);
  });

  test("(Stage 12.4x, D641) the box's caret on a token opens its card (not while typing, composing or selecting; off it: closed); Tab to its button, Shift+Tab or Esc back to the caret; Esc in the box closes only the card; a screen reader hears it", async () => {
    const p = page();
    const box = createRef<HTMLTextAreaElement>();
    const host = document.createElement("div");
    document.body.append(host);
    render(<><TokenMirror box={box} /><textarea ref={box} /></>, { container: host });
    await act(async () => { await p.a.add([file("a.png", 10, "image/png")], false); });
    await p.settle(1);
    await act(async () => { p.xhrs[0]!.answer(201, { name: "a-1.png", size: 10, image: true }); });
    const el = box.current!;
    act(() => { el.value = "see [Image#1] x"; stores().composer.setState({ value: el.value }); el.focus(); });
    const card = () => document.body.querySelector<HTMLElement>(".att-pop .att-card-tok")?.textContent ?? null;
    const live = () => host.querySelector<HTMLElement>(".att-live")!;
    const caret = (s: number, e = s, ev = "keyup") => act(() => { el.setSelectionRange(s, e); el.dispatchEvent(new Event(ev)); });
    const key = (k: string, o: KeyboardEventInit = {}, at: Element = el) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); act(() => { at.dispatchEvent(e); }); return e; };
    caret(1);
    expect([card(), live().textContent]).toEqual([null, ""]);
    caret(6); // (inside it)
    expect([card(), live().getAttribute("aria-live"), live().textContent]).toEqual(["[Image#1]", "polite", T("att.caretCard", { token: "[Image#1]", name: "a.png", meta: `${L().formatBytes(10)} · PNG` })]);
    caret(0, 0, "click");
    expect(card()).toBe(null);
    caret(13, 13, "click"); // (its end)
    expect(card()).toBe("[Image#1]");
    caret(4, 8);
    expect(card()).toBe(null); // (a selection)
    // typing right after it: no card until a caret key moves
    act(() => { el.setSelectionRange(13, 13); el.dispatchEvent(new Event("input")); });
    caret(13);
    expect(card()).toBe(null);
    key("ArrowLeft");
    caret(12);
    expect(card()).toBe("[Image#1]");
    act(() => { el.dispatchEvent(new Event("compositionstart")); });
    caret(12);
    expect(card()).toBe(null);
    act(() => { el.dispatchEvent(new Event("compositionend")); });
    key("ArrowRight");
    caret(13);
    // Tab: its first button (the focus leaves the box, the card stays); Shift+Tab there: back at the same caret
    const tab = key("Tab");
    expect([tab.defaultPrevented, document.activeElement?.classList.contains("att-card-remove"), card()]).toEqual([true, true, "[Image#1]"]);
    key("Tab", { shiftKey: true }, document.activeElement!);
    caret(el.selectionStart);
    expect([document.activeElement, el.selectionStart, card()]).toEqual([el, 13, "[Image#1]"]);
    // Esc in the box: the card only (taken: Esc twice does not count it); it stays closed while the caret stays on it
    const esc = key("Escape");
    caret(12);
    expect([esc.defaultPrevented, card(), live().textContent]).toEqual([true, null, ""]);
    caret(0);
    caret(5);
    key("Tab");
    key("Escape", {}, document.activeElement!);
    caret(el.selectionStart);
    expect([document.activeElement, el.selectionStart, card()]).toEqual([el, 5, null]);
    caret(0);
    expect([key("Tab").defaultPrevented, key("Escape").defaultPrevented]).toEqual([false, false]); // (no card: as ever)
  });

  test("a sent message's text: its files' tokens as tokens (a mouse or a tap opens the card: the image, its name and size), other text and unknown tokens as they are", () => {
    W.stores();
    const host = document.createElement("div");
    document.body.append(host);
    const atts = [{ name: "a-1.png", display: "a.png", size: 70, image: true, token: "[Image#1]" }, { name: "n-1.md", display: "n.md", size: 5, token: "[File#1]" }];
    render(<div className="bubble"><TokenText text="look [Image#1], [File#1] not [File#2]" atts={atts} sid="11" /></div>, { container: host });
    const spans = [...host.querySelectorAll<HTMLElement>(".att-tok")];
    expect([host.textContent, spans.map((s) => s.dataset.tok)]).toEqual(["look [Image#1], [File#1] not [File#2]", ["[Image#1]", "[File#1]"]]);
    act(() => { spans[0]!.dispatchEvent(Object.assign(new Event("pointerover", { bubbles: true }), { pointerType: "mouse" })); spans[0]!.click(); });
    const card = document.body.querySelector<HTMLElement>(".att-pop .att-card")!;
    expect([card.querySelector("img")!.getAttribute("src"), card.querySelector(".att-meta")!.textContent, card.querySelectorAll("button").length]).toEqual([L().uploadUrl("11", "a-1.png"), `${L().formatBytes(70)} · PNG`, 0]);
    act(() => { spans[1]!.click(); });
    expect([document.body.querySelector(".att-pop .att-card-tok")!.textContent, !!document.body.querySelector(".att-pop img")]).toEqual(["[File#1]", false]);
    const none = document.createElement("div");
    document.body.append(none);
    render(<TokenText text="old [Image#1]" atts={[{ name: "a-1.png", image: true }]} sid="11" />, { container: none });
    expect([none.innerHTML]).toEqual(["old [Image#1]"]);
  });
});
