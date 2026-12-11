// The composer's attachments (Stage 8.7b; was public/app.d/attachments.js — the source pins of tests/ui-attached.test.ts,
// ui-queue-modes.test.ts's putAttachments, ui-projects.test.ts's chipFor / addFiles and ui-sheets.test.ts's fake-DOM
// attachmentChip came here): web/core/attachments.ts over the `composer` store with web/features/composer's AttChips.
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
const { AttChips } = await import("../web/features/composer/AttChips.tsx");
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
beforeEach(() => {
  storage = new MemStorage(); notices = []; ready = true; logins = 0; focused = 0;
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
    ...over,
  });
  // (Stage 8.8y) this page's own requests: a file read late by an earlier test's queue (its FileReader is happy-dom's,
  // slower in a loaded worker) never lands in this test's list
  const xhrs: Xhr[] = [];
  AT.setPageAttachments(a);
  render(<AttChips host={ul} />, { container: ul });
  const chips = () => [...ul.querySelectorAll<HTMLElement>(".att-chip")].map((li) => `${li.dataset.status}:${li.querySelector(".att-name")!.textContent}:${li.querySelector(".att-meta")!.textContent}${li.hasAttribute("data-going") ? ":going" : ""}`);
  const button = (name: string, i: number) => [...ul.querySelectorAll<HTMLElement>(".att-chip")].find((li) => li.querySelector(".att-name")!.textContent === name)!.querySelectorAll<HTMLButtonElement>("button")[i]!;
  // FileReader is the browser's (happy-dom: async); the queue runs one file at a time. (Stage 8.8y) Wait until the queue
  // has made its n-th request (a fixed number of ticks was too few in a loaded worker: a late read changed the chips
  // outside act, or after the test). Every test ends with its queue waiting on an unanswered request or empty.
  const settle = (n: number) => W.waitFor(() => expect(xhrs.length).toBe(n));
  return { a, ul, form, chips, button, settle, xhrs };
}
const file = (name: string, size = 10, type = "text/plain") => new File(["x".repeat(size)], name, { type });

describe("the upload queue and the chips", () => {
  test("one at a time: reading, uploading n %, then done (its size, the image's thumbnail); the next starts after", async () => {
    const p = page();
    await act(async () => { await p.a.add([file("a.png", 10, "image/png"), file("b.txt", 20)], false); });
    expect([p.ul.hidden, p.chips()]).toEqual([false, [`reading:a.png:${T("att.reading")}`, `reading:b.txt:${T("att.reading")}`]]);
    await p.settle(1);
    const x = p.xhrs[0]!;
    expect([x.url, JSON.parse(x.body).name, p.chips()[0]]).toEqual(["/api/sessions/11/uploads", "a.png", `uploading:a.png:${T("att.uploading", { percent: 0 })}`]);
    await act(async () => { x.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 2 }); });
    expect(p.chips()[0]).toBe(`uploading:a.png:${T("att.uploading", { percent: 50 })}`);
    await act(async () => { x.answer(201, { name: "a-1.png", display: "a.png", size: 70, image: true }); });
    await p.settle(2);
    expect([p.chips()[0], p.ul.querySelector("img.att-thumb")!.getAttribute("src"), p.xhrs.length]).toEqual([`done:a.png:${L().formatBytes(70)}`, L().uploadUrl("11", "a-1.png"), 2]);
    // (the composer's Send follows: a done chip)
    expect(stores().composer.getState().atts.map((v) => v.status)).toEqual(["done", "uploading"]);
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
    expect([q.chips(), notices.at(-1)]).toEqual([[], [T("att.noProvider"), "info"]]);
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

  test("a pasted file is named by its time; a failed upload's Retry queues it again; Remove takes it off and gives the box the focus", async () => {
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
    expect([p.chips(), p.xhrs[1]!.aborted, focused, p.ul.hidden]).toEqual([[], true, 1, true]);
  });

  test("a sign-in that ended: the chip says so, the login shows", async () => {
    const p = page();
    await act(async () => { await p.a.add([file("a.txt")], false); });
    await p.settle(1);
    await act(async () => { p.xhrs[0]!.answer(401, {}); });
    expect([p.chips(), logins]).toEqual([[`error:a.txt:${T("att.loginRequired")}`], 1]);
  });

  test("while its message is on its way a chip dims and Remove does nothing; one added meanwhile does not; sent ones leave, others stay", async () => {
    const p = page();
    act(() => { p.a.put("11", [{ name: "a-1.png", display: "a.png", size: 5, image: true }, { name: "b-1.txt", display: "b.txt", size: 6 }]); });
    const [ka, kb] = stores().composer.getState().atts.map((v) => v.key);
    act(() => { stores().composer.setState({ hold: { sid: "11", going: new Set([ka!, kb!]) } }); });
    await act(async () => { await p.a.add([file("c.txt")], false); });
    expect(p.chips().map((c) => c.endsWith(":going"))).toEqual([true, true, false]);
    await act(async () => { p.button("a.png", 0).click(); });
    expect(p.chips().length).toBe(3);
    act(() => { stores().composer.setState({ hold: null }); p.a.sent("11", new Set([ka!, kb!])); });
    expect(p.chips().map((c) => c.split(":")[1])).toEqual(["c.txt"]);
    await p.settle(1);
  });
});

describe("kept with the draft (Stage 4.6b, D213) and put back (Stage 4.1g)", () => {
  test("put: done chips after those there, a name once, at most MAX_ATTACH; the done ones are stored as references; another session's draft keeps its own", async () => {
    const p = page();
    act(() => { p.a.put("11", [{ name: "a-1.png", display: "a.png", size: 5, image: true }, { name: "a-1.png" }, null, { display: "no name" }]); });
    expect(p.chips()).toEqual([`done:a.png:${L().formatBytes(5)}`]);
    expect(L().readAttached(storage, "11").map((x: any) => x.name)).toEqual(["a-1.png"]);
    act(() => { p.a.put("19", [{ name: "z-1.txt", display: "z.txt", size: 1 }]); });
    expect([p.chips().length, p.a.list("19").map((x) => x.name)]).toEqual([1, ["z-1.txt"]]);
    act(() => { stores().session.setState({ sid: "19" }); });
    expect(p.chips().map((c) => c.split(":")[1])).toEqual(["z.txt"]);
    act(() => { p.a.forget("19"); });
    expect([p.chips(), L().readAttached(storage, "19")]).toEqual([[], []]);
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
