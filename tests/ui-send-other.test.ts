// Send the other way (Stage 4.1l, D199; lib.d/send-other.js, app.js's composer keydown and form submit): Ctrl/⌘+Enter
// swaps Steer and Queue for one message (Interrupt stays), and the shortcuts list names it. The send itself runs in the
// browser: tests/e2e.d/queue-modes.ts (Stage 4.1l step).
// Run: bun test tests/ui-send-other.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, loadLib } from "./helpers/source.ts";

const L = loadLib();

describe("send the other way (lib.d/send-other.js)", () => {
  test("otherMode swaps steer and followUp; interrupt and anything else stay", () => {
    expect(["steer", "followUp", "interrupt", "", undefined].map((m) => L.otherMode(m))).toEqual(["followUp", "steer", "interrupt", "", undefined]);
  });
  test("sendOtherKey: Enter with Ctrl or ⌘ only (no Shift, no Alt, not composing)", () => {
    const k = (o: object) => L.sendOtherKey({ key: "Enter", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false, ...o });
    expect([k({ ctrlKey: true }), k({ metaKey: true }), k({}), k({ ctrlKey: true, shiftKey: true }), k({ metaKey: true, altKey: true }), k({ ctrlKey: true, isComposing: true }), k({ ctrlKey: true, key: "a" })])
      .toEqual([true, true, false, false, false, false, false]);
    expect(L.sendOtherKey(undefined)).toBe(false);
  });
  test("listed in the composer's shortcuts", () => {
    const rows = L.SHORTCUTS.find(([s]: any) => s === "keys.composer")[1];
    expect(rows).toContainEqual(["Mod Enter", "keys.sendOther"]);
  });
  test("app.js: the chord sets the flag before the submit, which takes it at once and swaps whenBusy", () => {
    const src = appSource();
    expect(src).toContain("if (window.PiaynLib.sendOtherKey(e)) { e.preventDefault(); sendOther = true; e.target.form.requestSubmit(); return; }");
    expect(src).toContain("whenBusy: other ? window.PiaynLib.otherMode(sendMode()) : sendMode()");
    const at = src.indexOf('$("form").onsubmit = async (e) => {');
    expect(src.slice(at, at + 200)).toContain("const other = sendOther;");
  });
});
