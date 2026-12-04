// Composer conveniences (Stage 2.4e): lib.js draftKey / readDraft / writeDraft / readSent / rememberSent / historyList /
// browseHistory with a Map-backed (and a throwing) Storage, and source checks of app.js (where the drafts are written
// and read, the ↑/↓ key before Enter sends, the desktop focus on open). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { MemStorage } from "./helpers/fakedom.ts";
import { loadLib, pageSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
const UI = loadLib();

const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("blocked"); } };

describe("lib.js drafts", () => {
  test("draftKey: per session, \"new\" with no session", () => {
    expect(UI.draftKey("12")).toBe("piayn.draft.12");
    expect(UI.draftKey(7)).toBe("piayn.draft.7");
    expect(UI.draftKey(null)).toBe("piayn.draft.new");
    expect(UI.draftKey(undefined)).toBe("piayn.draft.new");
  });
  test("writeDraft / readDraft: round trip, blank removes, long text is cut at DRAFT_MAX", () => {
    const s = new MemStorage();
    expect(UI.readDraft(s, "1")).toBe("");
    expect(UI.writeDraft(s, "1", "hello\nworld")).toBe(true);
    expect(UI.readDraft(s, "1")).toBe("hello\nworld");
    expect(UI.readDraft(s, "2")).toBe("");
    UI.writeDraft(s, null, "no session yet");
    expect(s.getItem("piayn.draft.new")).toBe("no session yet");
    UI.writeDraft(s, "1", "  \n ");
    expect(s.m.has("piayn.draft.1")).toBe(false);
    UI.writeDraft(s, "3", "x".repeat(UI.DRAFT_MAX + 10));
    expect(UI.readDraft(s, "3").length).toBe(UI.DRAFT_MAX);
  });
  test("storage that throws or is missing: no exception, nothing read", () => {
    expect(UI.readDraft(throwing, "1")).toBe("");
    expect(UI.writeDraft(throwing, "1", "a")).toBe(false);
    expect(UI.readDraft(null, "1")).toBe("");
    expect(UI.writeDraft(null, "1", "a")).toBe(false);
    expect(UI.readSent(throwing)).toEqual([]);
    expect(() => UI.rememberSent(throwing, "a")).not.toThrow();
    expect(() => UI.rememberSent(null, "a")).not.toThrow();
  });
});

describe("lib.js pruneDrafts", () => {
  test("removes drafts of sessions not kept; \"new\" and other keys stay", () => {
    const s = new MemStorage();
    for (const id of ["a", "b", "gone1", "gone2"]) UI.writeDraft(s, id, `text ${id}`);
    UI.writeDraft(s, null, "no session");
    s.setItem("piayn.sent", "[]");
    s.setItem("piayn.theme", "dark");
    expect(UI.pruneDrafts(s, ["a", "b", null, undefined])).toBe(2);
    expect([...s.m.keys()].sort()).toEqual(["piayn.draft.a", "piayn.draft.b", "piayn.draft.new", "piayn.sent", "piayn.theme"]);
    expect(UI.pruneDrafts(s, ["a", "b"])).toBe(0);
  });
  test("storage without key(), throwing or missing: nothing removed, no exception", () => {
    expect(UI.pruneDrafts(null, [])).toBe(0);
    expect(UI.pruneDrafts(throwing, [])).toBe(0);
    expect(UI.pruneDrafts({ ...throwing, key() { throw new Error("blocked"); }, length: 1 }, [])).toBe(0);
  });
});

describe("lib.js sent history", () => {
  test("rememberSent: newest last, a repeat moves up, blank and oversized texts are not kept, a ring of SENT_MAX", () => {
    const s = new MemStorage();
    UI.rememberSent(s, "one"); UI.rememberSent(s, "two"); UI.rememberSent(s, "one");
    expect(UI.readSent(s)).toEqual(["two", "one"]);
    UI.rememberSent(s, "   ");
    UI.rememberSent(s, "y".repeat(UI.SENT_TEXT_MAX + 1));
    expect(UI.readSent(s)).toEqual(["two", "one"]);
    for (let i = 0; i < UI.SENT_MAX + 5; i++) UI.rememberSent(s, `m${i}`);
    const list = UI.readSent(s);
    expect(list.length).toBe(UI.SENT_MAX);
    expect(list.at(-1)).toBe(`m${UI.SENT_MAX + 4}`);
  });
  test("readSent: garbage in storage reads as empty, non-strings dropped", () => {
    const s = new MemStorage();
    s.setItem("piayn.sent", "{not json");
    expect(UI.readSent(s)).toEqual([]);
    s.setItem("piayn.sent", JSON.stringify({ a: 1 }));
    expect(UI.readSent(s)).toEqual([]);
    s.setItem("piayn.sent", JSON.stringify(["a", 3, null, "", "b"]));
    expect(UI.readSent(s)).toEqual(["a", "b"]);
  });
  test("historyList: the session's own messages newest first, then the ring's others; blanks and repeats out", () => {
    expect(UI.historyList(["s1", "s2", "", "s3"], ["g1", "s2", "g2"])).toEqual(["s3", "s2", "s1", "g2", "g1"]);
    expect(UI.historyList([], ["g1", "g2"])).toEqual(["g2", "g1"]);
    expect(UI.historyList(null, null)).toEqual([]);
    expect(UI.historyList(["a", "a"], [])).toEqual(["a"]);
  });
  test("browseHistory: ↑ from an empty box or the first line, further back, ↓ forward and back to the draft", () => {
    const list = ["newest", "middle", "oldest"];
    // not browsing: ↑ only on the first line; ↓ is the caret's own
    expect(UI.browseHistory(null, "ArrowUp", "a\nb", 3, list)).toBeNull();
    expect(UI.browseHistory(null, "ArrowDown", "", 0, list)).toBeNull();
    let r = UI.browseHistory(null, "ArrowUp", "draft", 0, list);
    expect(r).toEqual({ state: { index: 0, draft: "draft" }, text: "newest" });
    r = UI.browseHistory(r.state, "ArrowUp", "newest", 6, list);
    expect(r).toEqual({ state: { index: 1, draft: "draft" }, text: "middle" });
    r = UI.browseHistory(r.state, "ArrowUp", "middle", 6, list);
    expect(r.text).toBe("oldest");
    expect(UI.browseHistory(r.state, "ArrowUp", "oldest", 6, list)).toBeNull(); // nothing older
    r = UI.browseHistory(r.state, "ArrowDown", "oldest", 6, list);
    expect(r).toEqual({ state: { index: 1, draft: "draft" }, text: "middle" });
    r = UI.browseHistory(r.state, "ArrowDown", "middle", 6, list);
    r = UI.browseHistory(r.state, "ArrowDown", "newest", 6, list);
    expect(r).toEqual({ state: null, text: "draft" });
  });
  test("browseHistory: a typed draft starts browsing only at caret 0 (a wrapped long line: ↑ moves up its visual rows)", () => {
    const list = ["newest"];
    expect(UI.browseHistory(null, "ArrowUp", "one long line that wraps", 12, list)).toBeNull();
    expect(UI.browseHistory(null, "ArrowUp", "one long line that wraps", 24, list)).toBeNull();
    expect(UI.browseHistory(null, "ArrowUp", "one long line that wraps", 0, list).state.draft).toBe("one long line that wraps");
    expect(UI.browseHistory(null, "ArrowUp", "", 0, list).text).toBe("newest");
  });
  test("browseHistory: a multi-line recalled text moves the caret first; an empty list does nothing", () => {
    const list = ["l1\nl2", "old"];
    const r = UI.browseHistory(null, "ArrowUp", "", 0, list);
    expect(r.text).toBe("l1\nl2");
    expect(UI.browseHistory(r.state, "ArrowUp", "l1\nl2", 5, list)).toBeNull(); // caret on the last line: moves up
    expect(UI.browseHistory(r.state, "ArrowUp", "l1\nl2", 1, list).text).toBe("old");
    expect(UI.browseHistory(r.state, "ArrowDown", "l1\nl2", 1, list)).toBeNull(); // not the last line yet
    expect(UI.browseHistory(null, "ArrowUp", "", 0, [])).toBeNull();
    expect(UI.browseHistory(null, "Enter", "", 0, list)).toBeNull();
  });
});

// (Stage 8.9c, D439) What this read as the page's source lines runs elsewhere: a deleted session's draft dropped:
// tests/web-page-app.test.ts "sessionForget" (the page's hooks, run); parked per session and back on its open, the
// desktop focus after the parts: tests/web-composer.test.tsx "a draft is written 400 ms after …", tests/web-session.test.ts
// "the order: …, the composer, …, the focus, …", tests/e2e.d/page-scroll.ts (the box focused); a touch screen sending
// by the button only: tests/web-composer.test.tsx "Enter is a new line, …"; a missing #id's composer text, the new
// draft and the prune with complete lists: tests/web-page-sessions.test.ts "(was app.d/…)" and "pruneStaleDrafts prunes
// only when …"; no storage written by the page itself: tests/ui-attached.test.ts "the page writes no storage of its own".
describe("composer drafts in the page (the drafts, the history and the keys themselves: tests/web-composer.test.tsx since Stage 8.7a)", () => {
  test("the page's part: flushed on pagehide and a hidden tab", () => {
    // (the composer's page listeners: web/core/page/composer.ts since Stage 8.8i)
    expect(pageSource()).toContain('addEventListener("pagehide", flushDraft);');
    expect(pageSource()).toContain('document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDraft(); });');
  });
});
