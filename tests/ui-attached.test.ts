// Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): the composer's finished uploads kept with the stored draft and the
// box held still while a message is on its way. lib.js attachedKey / readAttached / writeAttached (references only,
// checked, at most ATTACHED_MAX) / attachedBack (a reload puts back only unsent files the server still has) /
// pruneDrafts (kept references of deleted sessions go) with a Map-backed (and a throwing) Storage; source checks of the
// app.js wiring (where the references are written and put back, the send's hold) and the CSS. Browser-less; the
// browser steps are tests/e2e.d/attachments.ts.
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, hookFns, loadLib } from "./helpers/source.ts";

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
const chip = (name: string, more: object = {}) => ({ key: 1, sid: "5", file: null, name, display: name, size: 70, image: name.endsWith(".png"), status: "done", ...more });

describe("lib.js kept attachments", () => {
  test("writeAttached / readAttached: references only (name, display, size, image), per session, a name once, at most ATTACHED_MAX; none removes the key", () => {
    const s = new MemStorage();
    expect(UI.attachedKey("12")).toBe("piayn.attached.12");
    expect(UI.readAttached(s, "5")).toEqual([]);
    expect(UI.writeAttached(s, "5", [chip("a.png", { display: "화면.png", xhr: {}, li: {}, progress: 1 }), chip("notes.txt", { size: 6 }), chip("a.png")])).toBe(true);
    expect(JSON.parse(s.getItem("piayn.attached.5")!)).toEqual([{ name: "a.png", display: "화면.png", size: 70, image: true }, { name: "notes.txt", display: "notes.txt", size: 6, image: false }]);
    expect(UI.readAttached(s, "5")).toEqual([{ name: "a.png", display: "화면.png", size: 70, image: true }, { name: "notes.txt", display: "notes.txt", size: 6, image: false }]);
    expect(UI.readAttached(s, "6")).toEqual([]);
    UI.writeAttached(s, "5", Array.from({ length: UI.ATTACHED_MAX + 3 }, (_, i) => chip(`f${i}.txt`)));
    expect(UI.readAttached(s, "5").length).toBe(UI.ATTACHED_MAX);
    expect(UI.writeAttached(s, "5", [])).toBe(true);
    expect(s.m.has("piayn.attached.5")).toBe(false);
    // no session: nothing (a file needs one)
    expect([UI.writeAttached(s, null, [chip("a.png")]), UI.readAttached(s, null), s.m.size]).toEqual([false, [], 0]);
  });

  test("readAttached checks every stored reference: a stored upload name, a display of at most 200 characters, a size; garbage reads as none", () => {
    const s = new MemStorage();
    s.setItem("piayn.attached.5", JSON.stringify([
      { name: "../etc/passwd" }, { name: ".hidden" }, { name: "a b.png" }, { name: 7 }, null, "a.png",
      { name: "ok.png", display: "x".repeat(201), size: -1, image: "yes" },
      { name: "fine.txt", display: "<b>보고서</b>.txt", size: 12, image: false },
    ]));
    expect(UI.readAttached(s, "5")).toEqual([{ name: "ok.png", display: "ok.png", size: 0, image: false }, { name: "fine.txt", display: "<b>보고서</b>.txt", size: 12, image: false }]);
    for (const v of ["{not json", JSON.stringify({ name: "a.png" }), "42"]) { s.setItem("piayn.attached.5", v); expect(UI.readAttached(s, "5")).toEqual([]); }
    expect([UI.readAttached(throwing, "5"), UI.writeAttached(throwing, "5", [chip("a.png")]), UI.readAttached(null, "5"), UI.writeAttached(null, "5", [])]).toEqual([[], false, [], false]);
  });

  test("attachedBack: only files still stored (their size now) and not sent or queued from this session's folder", () => {
    const kept = [{ name: "a.png", display: "a.png", size: 70, image: true }, { name: "b.txt", display: "b.txt", size: 3, image: false }, { name: "sent.png", display: "sent.png", size: 9, image: true }, { name: "gone.png", display: "gone.png", size: 1, image: true }, { name: "fork.png", display: "fork.png", size: 4, image: true }];
    const items = [
      { type: "user", text: "x", attachments: [{ name: "sent.png", owner: "5" }] },
      { type: "user", text: "inherited", attachments: [{ name: "fork.png", owner: "3" }] }, // another session's folder: not this one's
      { type: "assistant", text: "a.png", attachments: [{ name: "a.png" }] },
      { type: "user", text: "queued", queued: true, attachments: [{ name: "b.txt" }] },
    ];
    const present = [{ name: "a.png", size: 71 }, { name: "b.txt", size: 3 }, { name: "sent.png", size: 9 }, { name: "fork.png", size: 4 }];
    expect(UI.attachedBack(kept, items, present, "5")).toEqual([{ name: "a.png", display: "a.png", size: 71, image: true }, { name: "fork.png", display: "fork.png", size: 4, image: true }]);
    expect(UI.attachedBack(kept, undefined, undefined, "5")).toEqual([]);
    expect(UI.attachedBack(undefined, items, present, "5")).toEqual([]);
  });

  test("pruneDrafts also removes kept attachments of sessions not kept; others stay", () => {
    const s = new MemStorage();
    UI.writeAttached(s, "a", [chip("x.png")]);
    UI.writeAttached(s, "gone", [chip("y.png")]);
    UI.writeDraft(s, "a", "text");
    s.setItem("piayn.attachedness", "other key"); // not a kept-attachments key of a session: a prefix of its own
    expect(UI.pruneDrafts(s, ["a"])).toBe(1);
    expect([...s.m.keys()].sort()).toEqual(["piayn.attached.a", "piayn.attachedness", "piayn.draft.a"]);
  });
});

describe("app.js wiring (source checks)", () => {
  const app = appSource();

  test("the references are written where the done chips change and put back by the session's first state, once per load", () => {
    expect(app).toContain("const touched = (sid) => { keepAttached(sid); if (sid === current) renderAttachments(); };");
    const keep = fnBody(app, "keepAttached");
    expect(keep).toContain('filter((a) => a.status === "done")'); // a file still uploading ends with the page
    expect(keep).toContain("keptWaiting.get(sid)"); // a reload's list read before it was put back stays stored
    const remove = app.slice(app.indexOf("x.onclick = () => {"), app.indexOf("};", app.indexOf("x.onclick = () => {")));
    expect(remove.indexOf("keepAttached(a.sid)")).toBeGreaterThan(remove.indexOf("list.splice(i, 1)"));
    expect(fnBody(app, "putInComposer")).toContain("keepAttached(sid);");
    const submit = app.slice(app.indexOf('$("form").onsubmit'), app.indexOf("\n};\n", app.indexOf('$("form").onsubmit')));
    expect(submit).toContain("drafts.set(sid, (drafts.get(sid) || []).filter((a) => !sent.has(a.key))); keepAttached(sid);");
    expect(hookFns(app, "state")).toContain("restoreAttached");
    const back = fnBody(app, "restoreAttached");
    for (const s of ["keptChecked.has(sid)", "/uploads?names=", "attachedBack(kept, state && state.items, files, sid)", "list.unshift(", "MAX_ATTACH - list.length", 'status: "done"', "touched(sid)"]) expect(back).toContain(s);
    expect(back).toContain("catch { keptChecked.delete(sid); return; }"); // a failed check asks again; the list stays
    expect(hookFns(app, "sessionForget")).toContain("(id) => { keptWaiting.delete(id); keptChecked.delete(id); writeAttached(store(), id, []); }");
    expect(app).not.toMatch(/localStorage\.setItem\([^)]*attached/i); // through lib.js only
  });

  test("a message on its way: the box holds still (read-only, dimmed, aria-busy) in its session; its files dim and keep their chips; files added meanwhile stay", () => {
    const sync = fnBody(app, "syncComposer");
    expect(sync).toContain("const hold = !!sendHold && sendHold.sid === current;");
    expect(sync).toContain("text.readOnly = hold");
    expect(sync).toContain('$("form").toggleAttribute("data-sending", hold);');
    expect(sync).toContain('a.li.toggleAttribute("data-going", hold && sendHold.going.has(a.key))');
    const submit = app.slice(app.indexOf('$("form").onsubmit'), app.indexOf("\n};\n", app.indexOf('$("form").onsubmit')));
    expect(submit.indexOf("sendHold = { sid: current, going: new Set(done.map((a) => a.key)) };")).toBeLessThan(submit.indexOf("await api(`/api/sessions/${sid}/messages`"));
    expect(submit).toContain("sendHold.sid = sid;");
    expect(submit.slice(submit.indexOf("} finally {"))).toContain("sendHold = null;");
    // nothing else changes the box meanwhile: the ↑/↓ history, a long paste, an empty-state suggestion; a going chip's ✕
    expect(fnBody(app, "historyKey")).toContain("|| text.readOnly) return false;");
    expect(fnBody(app, "insertPaste")).toContain("if (text.readOnly) return;");
    expect(app).toContain('b.onclick = () => { if (text.readOnly) return; text.value = b.textContent;');
    expect(app).toContain("if (sendHold && sendHold.going.has(a.key)) return; // on its way");
    const css = cssSource();
    expect(css).toContain(".composer[data-sending] #text, .att-chip[data-going]{ opacity:.5;");
    expect(css).toContain(".att-chip[data-going] .icon-btn{ pointer-events:none; }");
  });
});
