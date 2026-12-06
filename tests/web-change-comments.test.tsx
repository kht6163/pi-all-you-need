// Stage 9.9g (D479-D480; design 9.8 §6.3c-d; mockup d4): web/features/change-comments in the Changes tab (happy-dom,
// a fake api that records each request's method and body): a comment made from a diff line's number cell (a click; the
// keyboard: ↓ then c), edited, deleted; a row's "n comments"; the band's "Send n comments" — the primary — sends one
// message through POST /messages (the busy mode, a request id) and then marks the same ids sent with the same request
// id; sent ones fold. The words are text (no HTML). Pure half: tests/change-comments-lib.test.ts; Chrome:
// tests/e2e.d/change-comments.ts.
// Run: bun run t tests/web-change-comments.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
const sid = "7";
const app = document.createElement("div");
app.id = "app";
const aside = document.createElement("div");
aside.id = "aside";
aside.className = "aside";
aside.hidden = true;
app.append(aside);
const host = document.createElement("div");
host.id = "changes";
host.className = "changes";
host.hidden = true;
document.body.append(app, host);
setPage({
  on: () => {}, overlay: () => {},
  backStack: { open: () => {}, close: async () => {}, has: () => false },
  closeOverlays: () => {}, currentSession: () => sid, focusBack: () => false, syncInert: () => {}, leaveSettings: () => {},
  busyMode: "followUp", uuid: () => "rid-1",
});
afterAll(() => { setPage(null); });
W.keep(() => sessionStores().session.setState({ sid }));
await act(async () => { await import("../web/features/aside/index.ts"); await import("../web/features/changes/index.ts"); await import("../web/features/change-comments/index.ts"); });
await W.partsKept("changes", host); await W.partsKept("aside", aside);
const { openChanges, closeChanges } = await import("../web/features/changes/store.ts");
const { setApi } = await import("../web/core/api.ts");
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;

const LIST = { git: true, files: [{ path: "src/a.ts", status: "M", added: 2, removed: 1 }, { path: "b.txt", status: "M", added: 1, removed: 0 }], piOnly: [] };
let DIFF = { diff: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,4 @@\n one\n-two\n+2\n+<b>three</b>\n four\n" };
type Req = [string, string, any];
let reqs: Req[] = [];
let items: any[] = [];
let rev = 0, next = 1;
function server() {
  setApi(async (path, init) => {
    const method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : undefined;
    reqs.push([method, path, body]);
    if (path === `/api/sessions/${sid}/changes`) return LIST;
    if (path.startsWith(`/api/sessions/${sid}/changes/diff`)) return DIFF;
    if (path === `/api/sessions/${sid}/messages`) return { ok: true };
    const m = /^\/api\/sessions\/7\/comments(?:\/(\d+))?$/.exec(path);
    if (!m) throw new Error(`HTTP 404 ${path}`);
    if (method === "GET") return { items, rev };
    const cid = m[1] ? Number(m[1]) : undefined;
    rev++;
    if (method === "DELETE") { items = items.filter((c) => c.id !== cid); return { ok: true, rev }; }
    if (cid !== undefined) { items = items.map((c) => (c.id === cid ? { ...c, text: body.text, editedAt: 2 } : c)); return { item: items.find((c) => c.id === cid), rev }; }
    // the server's quote rule (SR2 S4): no control character but tab and CR, no bidi or zero-width mark
    if (body.action === "add" && /(?![\t\r])\p{Cc}|[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(body.quote)) { rev--; throw new Error("HTTP 400 bad_comment"); }
    if (body.action === "add") { const item = { id: next++, path: body.path, side: body.side, line: body.line, quote: body.quote, text: body.text, createdAt: 1 }; items.push(item); return { item, rev }; }
    if (body.action === "sent") { items = items.map((c) => (body.ids.includes(c.id) ? { ...c, sent: { at: 3, requestId: body.requestId } } : c)); return { rev, marked: body.ids.length }; }
    throw new Error("HTTP 400");
  });
}
const row = (p: string) => [...document.querySelectorAll<HTMLButtonElement>("#ch-body .ch-row")].find((b) => b.querySelector(".ch-path")!.textContent === p)!;
const cell = (side: string, line: number) => document.querySelector<HTMLElement>(`#ch-body .ln[data-side="${side}"][data-ln-${side}="${line}"] > .no.cc-cell`)!;
const type = async (text: string) => {
  const ta = document.querySelector<HTMLTextAreaElement>(".cc-box textarea")!;
  await act(async () => { W.fireEvent.change(ta, { target: { value: text } }); });
  await act(async () => { document.querySelector<HTMLButtonElement>(".cc-box .cc-go")!.click(); });
};
const notes = () => [...document.querySelectorAll<HTMLElement>("#ch-body .cc-host .cc-note")].map((n) => [n.parentElement!.previousElementSibling!.getAttribute("data-ln-new") ?? `o${n.parentElement!.previousElementSibling!.getAttribute("data-ln-old")}`, n.querySelector(".cc-words")!.textContent]);

describe("line comments in the Changes tab", () => {
  test("a number cell takes a comment (a click; ↓ then c); each under its line, its words as text; a row's count", async () => {
    server();
    await act(async () => { openChanges(sid); });
    await waitFor(() => expect(row("src/a.ts")).toBeTruthy());
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect(cell("new", 3)).toBeTruthy());
    expect([cell("new", 1).tabIndex, cell("new", 3).getAttribute("aria-label")]).toEqual([0, tt("comments.line", { line: 3 })]);
    await act(async () => { cell("new", 3).click(); });
    await waitFor(() => expect(document.querySelector(".cc-box textarea")).not.toBeNull());
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
    await type("<i>use refine</i>");
    await waitFor(() => expect(notes()).toEqual([["3", "<i>use refine</i>"]]));
    expect(document.querySelector("#ch-body .cc-host i")).toBeNull();
    expect(reqs.filter(([m]) => m === "POST")).toEqual([["POST", "/api/sessions/7/comments", { action: "add", path: "src/a.ts", side: "new", line: 3, quote: "<b>three</b>", text: "<i>use refine</i>" }]]);
    // the keyboard: ↓ moves along the lines' cells, c opens the box (an old-side line: its old number)
    cell("new", 1).focus();
    await act(async () => { cell("new", 1).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(cell("old", 2));
    await act(async () => { cell("old", 2).dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true })); });
    await type("keep two");
    await waitFor(() => expect(notes()).toEqual([["o2", "keep two"], ["3", "<i>use refine</i>"]]));
    expect(reqs.at(-1)![2]).toMatchObject({ side: "old", line: 2, quote: "two" });
    // Esc in a box leaves the box, not the tab
    await act(async () => { cell("new", 1).click(); });
    const ta = document.querySelector<HTMLTextAreaElement>(".cc-box textarea")!;
    await act(async () => { ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([document.querySelector(".cc-box"), $("ch-panel") !== null]).toEqual([null, true]);
    await act(async () => { $("ch-back").click(); });
    await waitFor(() => expect(row("src/a.ts").parentElement!.querySelector(".cc-count")?.textContent).toBe(tt("comments.count", { count: 2 })));
    expect(row("b.txt").parentElement!.querySelector(".cc-count")).toBeNull();
  });

  test("Edit and Delete (\"Me\"), each carrying the list's rev", async () => {
    server(); // (the fake api goes after each test)
    await act(async () => { row("src/a.ts").click(); });
    await waitFor(() => expect(notes().length).toBe(2));
    const note = () => [...document.querySelectorAll<HTMLElement>(".cc-note")].find((n) => n.textContent!.includes("keep "))!;
    expect(note().querySelector(".cc-who > span")!.textContent).toBe(tt("comments.me"));
    await act(async () => { note().querySelector<HTMLButtonElement>(".cc-edit")!.click(); });
    reqs = [];
    await type("keep 2");
    await waitFor(() => expect(notes()).toEqual([["o2", "keep 2"], ["3", "<i>use refine</i>"]]));
    expect(reqs).toEqual([["POST", "/api/sessions/7/comments/2", { text: "keep 2", rev: 2 }]]);
    reqs = [];
    await act(async () => { note().querySelector<HTMLButtonElement>(".cc-del")!.click(); });
    await waitFor(() => expect(notes()).toEqual([["3", "<i>use refine</i>"]]));
    expect(reqs).toEqual([["DELETE", "/api/sessions/7/comments/2", { rev: 3 }]]);
  });

  test("the band: \"Send 1 comment\" the primary; one message through /messages, then the same ids marked sent with its request id; sent ones fold", async () => {
    server();
    const send = $("cc-send");
    expect([send.textContent, send.className]).toEqual([tt("comments.send", { count: 1 }), "btn btn-primary"]);
    reqs = [];
    await act(async () => { send.click(); });
    await waitFor(() => expect(document.getElementById("cc-send")).toBeNull());
    const text = [tt("comments.msgHead", { count: 1 }), "", "src/a.ts:3", "```", "<b>three</b>", "```", "<i>use refine</i>"].join("\n");
    expect(reqs).toEqual([
      ["POST", "/api/sessions/7/messages", { text, whenBusy: "followUp", requestId: "rid-1" }],
      ["POST", "/api/sessions/7/comments", { action: "sent", ids: [1], requestId: "rid-1" }],
    ]);
    expect([notes(), document.querySelector(".cc-sent summary")!.textContent, (document.querySelector(".cc-sent") as HTMLDetailsElement).open]).toEqual([[], tt("comments.showSent", { count: 1 }), false]);
    expect(document.querySelector(".cc-sent .cc-edit")).toBeNull();
    await act(async () => { closeChanges(); });
  });

  test("(9.9g-3) a line with ESC, bidi and zero-width marks: its quote is sent visible (no 400) and the comment stays under its line", async () => {
    server();
    DIFF = { diff: "diff --git a/b.txt b/b.txt\n--- a/b.txt\n+++ b/b.txt\n@@ -1,1 +1,2 @@\n x\n+say \u001b[31mhi\u202e\u200b\n" };
    await act(async () => { openChanges(sid); });
    await waitFor(() => expect(row("b.txt")).toBeTruthy());
    await act(async () => { row("b.txt").click(); });
    await waitFor(() => expect(cell("new", 2)).toBeTruthy());
    await act(async () => { cell("new", 2).click(); });
    await waitFor(() => expect(document.querySelector(".cc-box textarea")).not.toBeNull());
    reqs = [];
    await type("why ESC?");
    await waitFor(() => expect(notes()).toEqual([["2", "why ESC?"]]));
    expect(reqs.filter(([m]) => m === "POST")).toEqual([["POST", "/api/sessions/7/comments", { action: "add", path: "b.txt", side: "new", line: 2, quote: "say ␛[31mhi⟨U+202E⟩⟨U+200B⟩", text: "why ESC?" }]]);
    expect(document.querySelector(".cc-stale")).toBeNull();
    await act(async () => { closeChanges(); });
  });
});
