// related: whole-tree web/core/
// Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): the composer's finished uploads kept with the stored draft and the
// box held still while a message is on its way. lib.js attachedKey / readAttached / writeAttached (references only,
// checked, at most ATTACHED_MAX) / attachedBack (a reload puts back only unsent files the server still has) /
// pruneDrafts (kept references of deleted sessions go) with a Map-backed (and a throwing) Storage; source checks of the
// page's wiring and the CSS (where the references are written and put back: tests/web-attachments.test.tsx, Stage 8.7b). Browser-less; the
// browser steps are tests/e2e.d/attachments.ts.
import { describe, expect, test } from "bun:test";
import { MemStorage } from "./helpers/fakedom.ts";
import { loadLib } from "./helpers/source.ts";
import { decls } from "./helpers/sheet.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";

const UI = loadLib();

const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("blocked"); } };
const chip = (name: string, more: object = {}) => ({ key: 1, sid: "5", file: null, name, display: name, size: 70, image: name.endsWith(".png"), status: "done", ...more });

describe("lib.js kept attachments", () => {
  test("writeAttached / readAttached: references only (name, display, size, image, token), per session, a name once, at most ATTACHED_MAX; none removes the key", () => {
    const s = new MemStorage();
    expect(UI.attachedKey("12")).toBe("piayn.attached.12");
    expect(UI.readAttached(s, "5")).toEqual([]);
    expect(UI.writeAttached(s, "5", [chip("a.png", { display: "화면.png", xhr: {}, li: {}, progress: 1 }), chip("notes.txt", { size: 6, token: "[File#2]" }), chip("a.png"), chip("b.txt", { token: "[File#2] x" })])).toBe(true);
    // (Stage 12.4p, D639) its token in the text kept with it, when it is one
    const kept = [{ name: "a.png", display: "화면.png", size: 70, image: true }, { name: "notes.txt", display: "notes.txt", size: 6, image: false, token: "[File#2]" }, { name: "b.txt", display: "b.txt", size: 70, image: false }];
    expect(JSON.parse(s.getItem("piayn.attached.5")!)).toEqual(kept);
    expect(UI.readAttached(s, "5")).toEqual(kept);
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

describe("the page's wiring (the attachments themselves: tests/web-attachments.test.tsx since Stage 8.7b)", () => {
  // (Stage 8.9c, D439) the session's first state putting the references back: tests/e2e.d/attachments.ts "finished uploads
  // come back after a reload"; a deleted session's going: tests/web-page-app.test.ts "sessionForget" (the page's hooks, run)
  test("the page writes no storage of its own: the references through lib.js only", () => {
    expect(names(pageFiles()).calls.filter((c) => /(^|\.)setItem$/.test(c))).toEqual([]);
  });

  test("a message on its way: the box holds still in its session; its files dim and take no clicks (CSS)", () => {
    // (the hold itself, its chips' data-going and Remove refused: tests/web-composer.test.tsx "while its message is on its
    // way the box holds still", tests/web-attachments.test.tsx)
    // (Stage 11.7e, D585: the stylesheet parsed)
    for (const s of [".composer[data-sending] #text", ".att-chip[data-going]"]) expect([s, decls(s)?.opacity]).toEqual([s, ".5"]);
    expect(decls(".att-chip[data-going] .icon-btn")?.["pointer-events"]).toBe("none");
  });
});
