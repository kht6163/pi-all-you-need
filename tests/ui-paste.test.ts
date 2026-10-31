// Long pastes and long user messages (Stage 2.5n): lib.js isLongPaste / pasteLabel / nextPasteId / expandPastes /
// keptPastes / hasPastes / pastesKey / readPastes / writePastes / pruneDrafts (pastes too) / longMessage with a
// Map-backed (and a throwing) Storage, the i18n texts, and source checks of app.js (the paste handler, the expansion
// before a command or a send, where the pastes are dropped or moved, the folded bubble). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
const UI = loadLib();
const LOCALES = ["ko", "en", "ja", "zh-CN"];
for (const l of LOCALES) require(`../public/i18n/${l}.js`);
const DICT = (globalThis as any).PiaynLocales;

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}
const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("blocked"); } };
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

describe("lib.js long pastes", () => {
  test("isLongPaste: over 1000 characters or over 20 lines (a trailing newline is not a line)", () => {
    expect([UI.PASTE_CHARS, UI.PASTE_LINES]).toEqual([1000, 20]);
    expect(UI.isLongPaste("x".repeat(1000))).toBe(false);
    expect(UI.isLongPaste("x".repeat(1001))).toBe(true);
    expect(UI.isLongPaste(lines(20))).toBe(false);
    expect(UI.isLongPaste(lines(20) + "\n")).toBe(false);
    expect(UI.isLongPaste(lines(21))).toBe(true);
    expect(UI.isLongPaste("")).toBe(false);
    expect(UI.isLongPaste(undefined)).toBe(false);
  });
  test("pasteLabel: lines, or characters for one long line; nextPasteId: one past the highest", () => {
    expect(UI.pasteLabel(1, lines(300))).toBe("[Pasted #1: 300 lines]");
    expect(UI.pasteLabel(2, lines(300) + "\n")).toBe("[Pasted #2: 300 lines]");
    expect(UI.pasteLabel(3, "x".repeat(1500))).toBe("[Pasted #3: 1500 chars]");
    expect(UI.nextPasteId({})).toBe(1);
    expect(UI.nextPasteId(undefined)).toBe(1);
    expect(UI.nextPasteId({ 1: "a", 4: "b" })).toBe(5);
  });
  test("expandPastes: each known token becomes its text (any label tail, the bare form too); unknown ones stay", () => {
    const p = { 1: "FIRST\nTEXT", 2: "SECOND $& $1" };
    expect(UI.expandPastes("look: [Pasted #1: 2 lines] and [Pasted #2: 9 chars]!", p)).toBe("look: FIRST\nTEXT and SECOND $& $1!");
    expect(UI.expandPastes("[Pasted #1] [Pasted #1: 2 lines]", p)).toBe("FIRST\nTEXT FIRST\nTEXT");
    expect(UI.expandPastes("[Pasted #3: 5 lines] [Pasted #x] [Pasted #1", p)).toBe("[Pasted #3: 5 lines] [Pasted #x] [Pasted #1");
    expect(UI.expandPastes("[Pasted #constructor]", p)).toBe("[Pasted #constructor]");
    expect(UI.expandPastes("plain", undefined)).toBe("plain");
    // a localized label tail still matches (the token is made in English; one typed by hand may differ)
    expect(UI.expandPastes("[Pasted #1: 2줄]", p)).toBe("FIRST\nTEXT");
  });
  test("keptPastes / hasPastes: a deleted token drops its paste; the same object when nothing went", () => {
    const p = { 1: "a", 2: "b" };
    expect(UI.keptPastes(p, "x [Pasted #1: 1 lines] [Pasted #2: 1 lines]")).toBe(p);
    expect(UI.keptPastes(p, "x [Pasted #2: 1 lines]")).toEqual({ 2: "b" });
    expect(UI.keptPastes(p, "")).toEqual({});
    const none = {};
    expect(UI.keptPastes(none, "anything")).toBe(none);
    expect(UI.hasPastes("[Pasted #2: 1 lines]", p)).toBe(true);
    expect(UI.hasPastes("[Pasted #9: 1 lines]", p)).toBe(false);
    expect(UI.hasPastes("[Pasted #1: 1 lines]", {})).toBe(false);
    expect(UI.hasPastes("", p)).toBe(false);
  });
  test("a token taken out and put back (undo, cut + paste, a drag) still expands; its number is not reused meanwhile", () => {
    // the composer keeps every paste until the message is sent (no pruning on input), so the same object is used here
    const p = { 1: "LONG TEXT" };
    const typed = "see [Pasted #1: 1 lines] here", moved = "[Pasted #1: 1 lines] see  here";
    expect(UI.expandPastes("see  here", p)).toBe("see  here"); // taken out: nothing to expand, the paste stays
    expect(UI.nextPasteId(p)).toBe(2); // a new paste meanwhile gets its own number
    expect(UI.expandPastes(typed, p)).toBe("see LONG TEXT here");
    expect(UI.expandPastes(moved, p)).toBe("LONG TEXT see  here");
    expect(UI.keptPastes(p, "")).toEqual({}); // after the send, the sent ones go
  });
  test("pastesKey / readPastes / writePastes: per session, \"new\" with none, none removes, bad or blocked storage", () => {
    expect(UI.pastesKey("12")).toBe("piayn.pastes.12");
    expect(UI.pastesKey(null)).toBe("piayn.pastes.new");
    const s = new MemStorage();
    expect(UI.writePastes(s, "12", { 1: "long text", 2: "more" })).toBe(true);
    expect(UI.readPastes(s, "12")).toEqual({ 1: "long text", 2: "more" });
    expect(UI.readPastes(s, "13")).toEqual({});
    expect(UI.writePastes(s, "12", {})).toBe(true);
    expect(s.m.has("piayn.pastes.12")).toBe(false);
    s.setItem("piayn.pastes.new", "{not json");
    expect(UI.readPastes(s, null)).toEqual({});
    s.setItem("piayn.pastes.new", JSON.stringify({ 1: "ok", x: "bad key", 2: 5, __proto__: "y" }));
    expect(UI.readPastes(s, null)).toEqual({ 1: "ok" });
    s.setItem("piayn.pastes.new", "[1,2]");
    expect(UI.readPastes(s, null)).toEqual({});
    expect(UI.writePastes(throwing, "1", { 1: "a" })).toBe(false);
    expect(UI.writePastes(null, "1", { 1: "a" })).toBe(false);
    expect(UI.readPastes(throwing, "1")).toEqual({});
    expect(UI.readPastes(null, "1")).toEqual({});
  });
  test("pruneDrafts also removes stored pastes of sessions not kept (the \"new\" ones stay)", () => {
    const s = new MemStorage();
    for (const id of ["a", "gone"]) { UI.writeDraft(s, id, `text ${id}`); UI.writePastes(s, id, { 1: id }); }
    UI.writePastes(s, null, { 1: "no session" });
    UI.writePastes(s, "orphan", { 1: "pastes without a draft" });
    expect(UI.pruneDrafts(s, ["a"])).toBe(3);
    expect([...s.m.keys()].sort()).toEqual(["piayn.draft.a", "piayn.pastes.a", "piayn.pastes.new"]);
  });
});

describe("lib.js long messages", () => {
  test("longMessage: over 600 characters or over 15 lines", () => {
    expect([UI.FOLD_CHARS, UI.FOLD_LINES]).toEqual([600, 15]);
    expect(UI.longMessage("x".repeat(600))).toBe(false);
    expect(UI.longMessage("x".repeat(601))).toBe(true);
    expect(UI.longMessage(lines(15))).toBe(false);
    expect(UI.longMessage(lines(16))).toBe(true);
    expect(UI.longMessage("")).toBe(false);
    expect(UI.longMessage(undefined)).toBe(false);
  });
});

describe("i18n and app.js wiring", () => {
  const app = appSource();
  const html = htmlSource();
  test("texts in every language", () => {
    for (const l of LOCALES) for (const k of ["composer.pasteHint", "composer.pasteNotKept", "chat.showMore", "chat.showLess"]) expect([l, k, typeof DICT[l][k]]).toEqual([l, k, "string"]);
    for (const l of LOCALES) expect(DICT[l]["composer.pasteHint"]).toContain("[Pasted #…]");
  });
  test("paste: a long text goes in as a token at the caret, its text kept per session (memory + storage)", () => {
    const paste = app.slice(app.indexOf('text.addEventListener("paste"'), app.indexOf("\n});\n", app.indexOf('text.addEventListener("paste"')));
    expect(paste).toContain("if (value && isLongPaste(value)) { e.preventDefault(); insertPaste(value); }");
    expect(paste).toContain("if (files.length) { if (!value) e.preventDefault(); addFiles(files, true); }");
    const ins = fnBody(app, "insertPaste");
    expect(ins).toContain("setPastes(current, { ...have, [n]: value });");
    expect(ins.indexOf("setPastes(")).toBeLessThan(ins.indexOf('execCommand("insertText"')); // kept before the input event prunes
    expect(ins).toContain('text.setRangeText(label, text.selectionStart, text.selectionEnd, "end");');
    expect(ins).toContain('text.dispatchEvent(new Event("input"));');
    expect(fnBody(app, "setPastes")).toContain("writePastes(store(), k, obj)");
    expect(fnBody(app, "pastesOf")).toContain("readPastes(store(), k)");
    expect(html).toContain('<p id="paste-hint" class="paste-hint" data-i18n="composer.pasteHint" hidden></p>');
    expect(fnBody(app, "syncComposer")).toContain('$("paste-hint").hidden = !hasPastes(text.value, pastesOf(current));');
  });
  test("a deleted token keeps its paste until the send; a command, a forgotten session drop them; no-session ones move in", () => {
    // not on input: undo / cut + paste / a drag brings a token back after its input event
    const input = app.slice(app.indexOf('text.addEventListener("input"'), app.indexOf("\n", app.indexOf('text.addEventListener("input"')));
    expect(input).toContain("autosize(); syncComposer();");
    expect(input).not.toContain("Pastes(");
    expect(app.split("keepPastes(").length - 1).toBe(2); // its definition and the send
    const submit = app.slice(app.indexOf('$("form").onsubmit'), app.indexOf("\n};\n", app.indexOf('$("form").onsubmit')));
    expect(submit).toContain('App.first("submit", { value: text.value, full: expandPastes(text.value, pastesOf(current)) })'); // (a command: submitCommand parses `full`)
    expect(submit).toContain('const cx = { phase: "send", sid: current, text: expandPastes(value, pastesOf(current)), sent: [] };'); // (Stage 4.1h: then composeText)
    expect(submit).toContain("const full = cx.text;");
    expect(submit.indexOf("const full = cx.text;")).toBeLessThan(submit.indexOf("await ensureSession("));
    expect(submit).toContain("const body = { text: full,");
    expect(submit).toContain("rawTitle(full.slice(0, 80))");
    expect(submit).toContain('keepPastes(sid, sid === current ? composerDraft() : texts.get(sid) || "");');
    expect(submit.indexOf("keepPastes(sid")).toBeGreaterThan(submit.indexOf("/messages`"));
    const clr = fnBody(app, "clearCommandText");
    expect(clr.split("setPastes(sid, {});").length - 1).toBe(2);
    // forgetSession (Stage 3.0p): a "sessionForget" handler, which runs for any session, before the open one's close
    expect(hookFns(app, "sessionForget")).toContain("(id) => { if (current === id) setPastes(null, pastesOf(id)); setPastes(id, {}); }"); // the open one's text stays
    const fs = fnBody(app, "forgetSession");
    expect(fs.indexOf('App.emit("sessionForget", id);')).toBeLessThan(fs.indexOf("if (current !== id)"));
    expect(app).toContain('writeDraft(store(), checked, "");\n    setPastes(null, pastesOf(checked)); setPastes(checked, {});'); // a #id gone missing
    expect(fnBody(app, "openSession")).toContain("setPastes(id, pastesOf(null)); setPastes(null, {});");
  });
  test("a long user message: folded bubble + Show more (delegated click), find unfolds it, the text stays whole", () => {
    const ub = fnBody(app, "userBubble");
    expect(ub).toContain("if (!longMessage(value)) return [b];");
    expect(ub).toContain('b.classList.toggle("folded", !open);');
    expect(ub).toContain('el("button", "link-btn msg-more", t(open ? "chat.showLess" : "chat.showMore"))');
    expect(app).toContain('kids.push(...userBubble(n, item.text || ""));');
    expect(app).toContain('n.__text = cmd ? cmd.typed : item.text || "";');
    expect(fnBody(app, "setUserFold")).toContain("u.__unfolded = open ? u.__text : null;");
    expect(app).toContain('if (mo) { const u = mo.closest(".msg-user"); setUserFold(u, mo.getAttribute("aria-expanded") !== "true"); return; }');
    expect(fnBody(app, "findGo")).toContain('if (node.classList.contains("msg-user")) setUserFold(node, true);');
    const css = cssSource();
    expect(css).toContain(".bubble.long.folded{ max-height:");
    // a folded one that fits after all: no fade, no Show more (measured as its size changes)
    expect(css).toContain(".bubble.long.folded.fits{ -webkit-mask-image:none; mask-image:none; }");
    expect(ub).toContain("if (foldWatch) foldWatch.observe(b);");
    const ff = fnBody(app, "foldFits");
    expect(ff).toContain("const fits = b.scrollHeight <= b.clientHeight + 2;");
    expect(ff).toContain('b.classList.toggle("fits", fits);');
    expect(ff).toContain("if (more) more.hidden = fits;");
    expect(ff.indexOf("!b.clientHeight")).toBeLessThan(ff.indexOf("const fits")); // hidden (0 high): not decided
  });
});
