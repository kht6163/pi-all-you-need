// Composer conveniences (Stage 2.4e): lib.js draftKey / readDraft / writeDraft / readSent / rememberSent / historyList /
// browseHistory with a Map-backed (and a throwing) Storage, and source checks of app.js (where the drafts are written
// and read, the ↑/↓ key before Enter sends, the desktop focus on open). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { appSource, fnBody, hookFns, loadLib } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
const UI = loadLib();

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}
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

describe("composer drafts / history / focus in the page (source checks)", () => {
  const app = appSource();

  test("the ↑/↓ history key comes after the @ popup's keys and before Enter sends", () => {
    const keydown = app.slice(app.indexOf("text.onkeydown = (e) => {"), app.indexOf("\n};\n", app.indexOf("text.onkeydown = (e) => {")));
    const m = keydown.indexOf("if (mentionKey(e)) return;"), h = keydown.indexOf("if (historyKey(e)) return;");
    expect(m).toBeGreaterThan(-1);
    expect(h).toBeGreaterThan(m);
    expect(h).toBeLessThan(keydown.indexOf("requestSubmit()"));
    const hk = fnBody(app, "historyKey");
    for (const s of ["e.isComposing", "e.keyCode === 229", "e.ctrlKey", '!$("mention").hidden', "text.selectionStart !== text.selectionEnd", "browseHistory(", "sessionSent()", "readSent(store())", "e.preventDefault()"]) expect(hk).toContain(s);
    expect(fnBody(app, "sessionSent")).toContain('.msg-user:not(.queued)');
  });
  test("drafts: debounced writes on input, flushed on pagehide and on a switch; restored on open; removed on send / delete", () => {
    expect(app).toContain("browsing = null; updateMention(); scheduleDraft(); });");
    expect(app).toContain('addEventListener("pagehide", flushDraft);');
    expect(fnBody(app, "scheduleDraft")).toContain("setTimeout(flushDraft");
    const open = fnBody(app, "openSession");
    expect(open.indexOf("flushDraft()")).toBeLessThan(open.indexOf("readDraft(store(), id)"));
    expect(open).toContain("texts.get(id) ?? readDraft(store(), id)");
    expect(open).toContain("if (opened && desktop()) text.focus();");
    expect(hookFns(app, "sessionForget")).toContain('(id) => { texts.delete(id); if (draftFor === id) { clearTimeout(draftTimer); draftFor = undefined; } writeDraft(store(), id, ""); }'); // forgetSession (Stage 3.0p)
    // a recalled history text is never stored or parked as the draft
    expect(fnBody(app, "flushDraft")).toContain("sid === current ? composerDraft()");
    expect(open.indexOf("text.value = browsing.draft")).toBeLessThan(open.indexOf("flushDraft()"));
    expect(fnBody(app, "historyKey").indexOf("if (!browsing) flushDraft();")).toBeLessThan(fnBody(app, "historyKey").indexOf("text.value = r.text"));
    // a #id that no longer exists: its composer text becomes the no-session one, its stored draft goes
    const refresh = fnBody(app, "refreshSessions"), missing = refresh.slice(refresh.indexOf('usable === "missing"'));
    expect(missing).toContain("shownFor = null;");
    expect(missing).toContain('writeDraft(store(), checked, "")');
    expect(refresh).toContain("pruneStaleDrafts()");
    const prune = fnBody(app, "pruneStaleDrafts");
    expect(prune).toContain("sessionListFull(sessionList, sessionMore)");
    expect(prune).toContain("sessionListFull(archived, more)");
    const submit = app.slice(app.indexOf('$("form").onsubmit'), app.indexOf("\n};\n", app.indexOf('$("form").onsubmit')));
    expect(submit).toContain("rememberSent(store(), full)"); // the sent text, pastes expanded (Stage 2.5n)
    expect(submit).toContain("writeDraft(store(), sid,");
    expect(fnBody(app, "showNewDraft")).toContain("readDraft(store(), null)");
    // drafts are stored through lib.js only (Stage 4.6b: a finished upload's reference too, tests/ui-attached.test.ts)
    expect(app).not.toMatch(/localStorage\.setItem\([^)]*draft/i);
    expect(app).toContain('const coarse = matchMedia("(pointer: coarse)");');
  });
});
