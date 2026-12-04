// The log's basic item views as React (Stage 8.6e; web/features/transcript/items.tsx): a stored user message (its time,
// Edit / Resend, a long one folded), a note's parts, an answer (its markdown through fillMarkdown, Copy, Fork only when
// forkable, nothing while it streams), thinking and a tool card (open by status, a reader's toggle kept by key, Keep
// activity folded), a script's calls with the gap, a clipped output loaded in full, toolCard parts after each draw, a
// tool-call group (its line, open / folded, the cut and Show earlier, members keyed in its body), a type nobody
// registered drawn as a note. Replaces app.js fill* checks (tests/ui-item-types.test.ts fake-DOM ones; source pins moved
// in ui-groups, ui-diff, ui-providers, fork, ui-goals, resend, live-line, images, ui-memory-call, ui-viewer,
// transcript-stamps, ui-context, export, history). Chrome: tests/e2e.d/group-fold.ts, activity-fold.ts, render.ts, find.
// Run: bun test tests/web-items.test.tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { itemView, NoteView } = await import("../web/features/transcript/items.tsx");
const folds = await import("../web/features/transcript/folds.ts");
const { stores } = await import("../web/core/store.ts");

const g = globalThis as any;
const md: string[] = [];
let fold = false;
const legacy: Record<string, unknown> = {
  fillMarkdown: (n: HTMLElement, text: string) => { md.push(text); n.textContent = text; },
  copyText: async () => true,
  foldActivity: () => fold,
  api: async (p: string) => ({ text: `full of ${p}`, truncated: false }),
  handlers: () => [],
};
g.PiaynBridge = { ready: Promise.resolve(), resolve() {}, legacy };

const island = { make: () => document.createElement("div"), fill: () => {} };
const views = (item: any) => itemView(item) ?? (item?.type === "mystery" ? NoteView : undefined);
function draw(items: [string, any][]) {
  const col = document.createElement("div");
  document.body.append(col);
  const rows = (list: [string, any][]) => list.map(([key, item]) => ({ key, item, sig: `en${JSON.stringify(item)}` }));
  const r = render(createElement(KeyedRows, { container: col, rows: rows(items), island, views }), { container: document.createElement("div") });
  return { col, again: (list: [string, any][]) => act(() => { r.rerender(createElement(KeyedRows, { container: col, rows: rows(list), island, views })); }), done: () => { r.unmount(); col.remove(); } };
}
const at = Date.UTC(2026, 0, 2, 3, 4);

describe("messages, notes and answers", () => {
  test("a stored user message: its bubble, Edit / Resend and its time; the node keeps __entryId / __text; a queued one is not a view", () => {
    act(() => { stores().session.setState({ sid: "1" }); });
    const d = draw([["u", { type: "user", text: "hi <b>", entryId: 3, at }]]);
    const u = d.col.firstElementChild as HTMLElement & Record<string, unknown>;
    expect([u.className, u.dataset.key, u.dataset.eid, u.dataset.itype, u.querySelector(".bubble")!.textContent, !!u.querySelector("b")]).toEqual(["msg-user", "u", "3", "user", "hi <b>", false]);
    expect([!!u.querySelector(".user-actions .msg-edit"), !!u.querySelector(".msg-resend[aria-haspopup=menu]"), !!u.querySelector(".user-actions time.msg-time"), u.__entryId, u.__text]).toEqual([true, true, true, 3, "hi <b>"]);
    expect(itemView({ type: "user", queued: true })).toBeUndefined();
    d.done();
  });

  test("a long message folds with Show more; opened, it stays open while its text is the same", () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const d = draw([["u", { type: "user", text, entryId: 1 }]]);
    const more = () => d.col.querySelector(".msg-more") as HTMLButtonElement;
    expect([d.col.querySelector(".bubble")!.className, more().getAttribute("aria-expanded")]).toEqual(["bubble long folded", "false"]);
    act(() => { more().click(); });
    expect([d.col.querySelector(".bubble")!.className, more().getAttribute("aria-expanded"), more().textContent]).toEqual(["bubble long", "true", W.I18N.t("chat.showLess")]);
    d.again([["u", { type: "user", text, entryId: 1, at }]]);
    expect(d.col.querySelector(".bubble")!.className).toBe("bubble long");
    d.done();
  });

  test("notes: a server code in the UI language, the handoff, a folded summary in a focusable region, a Retry; the time as its title; an unknown type as a note", () => {
    const d = draw([
      ["a", { type: "note", code: "aborted", text: "x", at }],
      ["b", { type: "note", text: "Compacted", summary: "S <i>" }],
      ["c", { type: "note", text: "n", handoff: "H" }],
      ["d", { type: "note", text: "fail", retryable: true, entryId: 9 }],
      ["e", { type: "mystery", text: "plain", summary: "ignored" }],
    ]);
    const n = [...d.col.children] as HTMLElement[];
    expect([n[0]!.textContent, n[0]!.title !== ""]).toEqual([W.I18N.t("note.aborted"), true]);
    const box = n[1]!.querySelector("details.summary .summary-text") as HTMLElement;
    expect([box.textContent, box.tabIndex, box.getAttribute("role"), box.getAttribute("aria-label")]).toEqual(["S <i>", 0, "region", W.I18N.t("note.compaction_summary")]);
    expect(n[2]!.querySelector(".handoff")!.textContent).toBe("H");
    expect([!!n[3]!.querySelector("button.note-retry"), (n[3] as any).__entryId]).toEqual([true, 9]);
    expect([n[4]!.className, n[4]!.textContent]).toEqual(["note", "plain"]);
    d.done();
  });

  test("an answer: its markdown filled, Copy then Copied; Fork only when forkable; while it streams no actions", async () => {
    md.length = 0;
    const d = draw([["a", { type: "assistant", text: "**hi**", live: true }]]);
    expect([md, !!d.col.querySelector(".answer-actions"), d.col.firstElementChild!.className]).toEqual([["**hi**"], false, "msg-assistant live"]);
    d.again([["a", { type: "assistant", text: "**hi** there", entryId: 4, at, forkable: false }]]);
    expect([md, !!d.col.querySelector(".ans-copy"), !!d.col.querySelector(".ans-fork")]).toEqual([["**hi**", "**hi** there"], true, false]);
    await act(async () => { (d.col.querySelector(".ans-copy") as HTMLButtonElement).click(); await Promise.resolve(); });
    expect(d.col.querySelector(".ans-copy span")!.textContent).toBe(W.I18N.t("code.copied"));
    d.again([["a", { type: "assistant", text: "**hi** there", entryId: 4, at, forkable: true }]]);
    expect([!!d.col.querySelector(".ans-fork[aria-haspopup=menu]"), md.length]).toEqual([true, 2]); // (the same text: not filled again)
    d.done();
  });
});

describe("folding cards", () => {
  test("a tool card opens while it runs and folds when done; a reader's toggle is kept by key; Keep activity folded folds what nobody chose", () => {
    act(() => { stores().session.setState({ sid: "2" }); });
    fold = false;
    const tool = (status: string) => ({ type: "tool", id: "a", name: "bash", args: { command: "ls" }, status, output: "out" });
    const d = draw([["t:a", tool("running")]]);
    const card = () => d.col.firstElementChild as HTMLDetailsElement;
    expect([card().tagName, card().open, card().dataset.status, card().querySelector("summary .target")!.textContent, card().querySelector(".term")!.textContent]).toEqual(["DETAILS", true, "running", "$ ls", "out"]);
    d.again([["t:a", tool("done")]]);
    expect(card().open).toBe(false);
    // the reader opens it: kept when it changes again
    act(() => { card().open = true; card().dispatchEvent(new Event("toggle")); });
    expect(folds.cardChoice("t:a")).toBe(true);
    d.again([["t:a", { ...tool("done"), output: "more" }]]);
    expect([card().open, card().dataset.user]).toEqual([true, "1"]);
    // Keep activity folded: a running card nobody chose stays folded
    const d2 = draw([["t:b", { ...tool("running"), id: "b" }]]);
    fold = true;
    act(() => { folds.foldsChanged(); });
    expect([(d2.col.firstElementChild as HTMLDetailsElement).open, card().open]).toEqual([false, true]);
    fold = false;
    d.done(); d2.done();
  });

  test("a clipped output loads in full on its button (and by its __load, as find does); a path is marked for the viewer; toolCard parts after each draw", async () => {
    // a vanilla toolCard handler (the hub's): called with the card, the item and its body after each draw of a new item
    const seen: string[] = [];
    legacy.handlers = (name: string) => (name === "toolCard" ? [{ order: 63, fn: (n: HTMLElement, it: any, body: HTMLElement) => { seen.push(`${n.tagName}:${it.status}:${body.className}`); } }] : []);
    act(() => { stores().session.setState({ sid: "2" }); });
    const item = { type: "tool", id: "c", name: "read", args: { path: "src/a.ts" }, status: "done", output: "tail", truncated: true, resultEntryId: 12 };
    const d = draw([["t:c", item]]);
    const b = d.col.querySelector(".tool-full") as HTMLButtonElement & { __load?: () => Promise<void> };
    expect([d.col.querySelector("code.target")!.getAttribute("data-path"), b.dataset.entry, typeof b.__load]).toEqual(["src/a.ts", "12", "function"]);
    await act(async () => { await b.__load!(); });
    expect([d.col.querySelector(".term")!.textContent, !!d.col.querySelector(".tool-full")]).toEqual(["full of /api/sessions/2/entry/12", false]);
    expect(seen[0]).toBe("DETAILS:done:tool-body");
    legacy.handlers = () => [];
    d.done();
  });

  test("a script card: its calls in rows, the gap after the server's first 50, an error folded behind its first line", () => {
    const calls = Array.from({ length: 52 }, (_, i) => ({ id: i + 1, name: "read", target: `f${i}`, path: `f${i}`, status: i === 51 ? "error" : "ok", error: i === 51 ? "bad\nmore" : undefined }));
    const d = draw([["t:s", { type: "tool", id: "s", name: "codemode", args: { code: "await read('x')" }, status: "done", calls, callsDropped: 9, output: "" }]]);
    const lis = [...d.col.querySelectorAll("ol.calls > li")];
    expect([lis.length, lis[50]!.className, lis[50]!.textContent, d.col.querySelector(".codeblock.script") !== null || d.col.querySelector(".tool-body > div")!.className.includes("codeblock")]).toEqual([53, "calls-more", W.I18N.t("tool.callsDropped", { count: 9 }), true]);
    expect([lis[52]!.querySelector("details.call-err summary")!.textContent, lis[52]!.dataset.status]).toEqual(["bad", "error"]);
    d.done();
  });

  test("a group: its line with the failed count, open in the newest turn, a click keeps the choice; a long one draws its newest 24 with Show earlier", () => {
    act(() => { stores().session.setState({ sid: "3" }); });
    const member = (i: number, status = "done") => ({ type: "tool", id: `m${i}`, name: "bash", args: { command: `c${i}` }, status });
    const group = (n: number, recent: boolean) => ({ type: "group", members: Array.from({ length: n }, (_, i) => member(i, i === 0 ? "error" : "done")), memberKeys: Array.from({ length: n }, (_, i) => `t:m${i}`), live: false, recent });
    const d = draw([["g:t:m0", group(3, true)]]);
    const gEl = () => d.col.firstElementChild as HTMLElement & { __item?: unknown };
    expect([gEl().className, gEl().querySelector(".badge-danger")!.textContent, [...gEl().querySelectorAll(".tool-group-body > details.tool")].map((c) => (c as HTMLElement).dataset.key), !!gEl().__item]).toEqual(["tool-group open", W.I18N.t("toolGroup.failed", { count: 1 }), ["t:m0", "t:m1", "t:m2"], true]);
    act(() => { (gEl().querySelector(".tool-group-head") as HTMLButtonElement).click(); });
    expect([gEl().className, gEl().querySelector(".tool-group-head")!.getAttribute("aria-expanded"), (gEl().querySelector(".tool-group-body") as HTMLElement).hidden]).toEqual(["tool-group", "false", true]);
    d.again([["g:t:m0", group(30, true)]]);
    expect(gEl().className).toBe("tool-group"); // (the choice holds)
    act(() => { (gEl().querySelector(".tool-group-head") as HTMLButtonElement).click(); });
    const earlier = gEl().querySelector(".tool-group-earlier") as HTMLButtonElement;
    expect([gEl().querySelectorAll(".tool-group-body > *").length, earlier.hidden, earlier.textContent]).toEqual([24, false, W.I18N.t("toolGroup.earlier", { count: 6 })]);
    act(() => { earlier.click(); });
    expect([gEl().querySelectorAll(".tool-group-body > *").length, earlier.hidden, folds.groupWholeHas(folds.foldKey("g:t:m0"))]).toEqual([30, true, true]);
    d.done();
  });
});
