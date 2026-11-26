// The composer's send keys (Stage 4.8j, D245) and sending the other way (Stage 4.1l, D199; lib.d/send-other.js, app.js's
// composer keydown and form submit, app.d/pip.js's composer): Enter is a new line, ⌘+Enter on a Mac / Ctrl+Enter
// elsewhere sends, with Shift it swaps Steer and Queue for one message (Interrupt stays); a touch screen sends only with
// the button; the shortcuts list names them. The sends themselves run in the browser: tests/e2e.d/queue-modes.ts.
// Run: bun test tests/ui-send-other.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, loadLib } from "./helpers/source.ts";
import { readFileSync } from "node:fs";

const L = loadLib();
const ev = (o: object) => ({ key: "Enter", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false, keyCode: 13, ...o });

describe("send keys (lib.d/send-other.js)", () => {
  test("otherMode swaps steer and followUp; interrupt and anything else stay", () => {
    expect(["steer", "followUp", "interrupt", "", undefined].map((m) => L.otherMode(m))).toEqual(["followUp", "steer", "interrupt", "", undefined]);
  });
  test("sendKey elsewhere: Ctrl+Enter sends, Ctrl+Shift+Enter the other way; Enter, Shift+Enter, ⌘+Enter, Alt, IME are nothing", () => {
    const k = (o: object) => L.sendKey(ev(o), { mac: false, touch: false });
    expect([k({ ctrlKey: true }), k({ ctrlKey: true, shiftKey: true }), k({}), k({ shiftKey: true }), k({ metaKey: true }), k({ metaKey: true, shiftKey: true }),
      k({ ctrlKey: true, metaKey: true }), k({ ctrlKey: true, altKey: true }), k({ ctrlKey: true, isComposing: true }), k({ ctrlKey: true, keyCode: 229 }), k({ ctrlKey: true, key: "a" })])
      .toEqual(["send", "other", null, null, null, null, null, null, null, null, null]);
    expect(L.sendKey(ev({ ctrlKey: true }))).toBe("send"); // (no env: not a Mac, not touch)
  });
  test("sendKey on a Mac: ⌘ is the modifier, Ctrl+Enter is nothing", () => {
    const k = (o: object) => L.sendKey(ev(o), { mac: true, touch: false });
    expect([k({ metaKey: true }), k({ metaKey: true, shiftKey: true }), k({ ctrlKey: true }), k({ ctrlKey: true, shiftKey: true }), k({})])
      .toEqual(["send", "other", null, null, null]);
  });
  test("sendKey on a touch screen: no key sends (the button only), hardware keyboard or not", () => {
    for (const mac of [false, true]) for (const o of [{}, { ctrlKey: true }, { metaKey: true }, { ctrlKey: true, shiftKey: true }, { metaKey: true, shiftKey: true }])
      expect(L.sendKey(ev(o), { mac, touch: true })).toBeNull();
    expect(L.sendKey(undefined)).toBeNull();
  });
  test("the other chord is sendKey's \"other\" (Stage 5.3a: sendOtherKey, which only this test called, is gone)", () => {
    const other = (e: any, env?: object) => L.sendKey(e, env) === "other";
    expect([other(ev({ ctrlKey: true, shiftKey: true })), other(ev({ ctrlKey: true })), other(ev({ metaKey: true, shiftKey: true }), { mac: true }),
      other(ev({ ctrlKey: true, shiftKey: true }), { touch: true }), other(undefined)]).toEqual([true, false, true, false, false]);
  });
  test("listed in the composer's shortcuts", () => {
    const rows = L.SHORTCUTS.find(([s]: any) => s === "keys.composer")[1];
    for (const r of [["Mod Enter", "keys.send"], ["Enter", "keys.newline"], ["Mod Shift Enter", "keys.sendOther"]]) expect(rows).toContainEqual(r);
    expect(rows.some(([k]: any) => k === "Shift Enter")).toBe(false);
  });
  test("app.js and pip.js: the keys go through sendKey (Mac, touch); the flag is set before the submit, which takes it at once", () => {
    const src = appSource();
    expect(src).toContain('const send = window.PiaynLib.sendKey(e, { mac: isMac, touch: coarse.matches });');
    expect(src).toContain('if (send) { e.preventDefault(); sendOther = send === "other"; e.target.form.requestSubmit(); }');
    expect(src).toContain("whenBusy: other ? window.PiaynLib.otherMode(sendMode()) : sendMode()");
    const at = src.indexOf('$("form").onsubmit = async (e) => {');
    expect(src.slice(at, at + 200)).toContain("const other = sendOther;");
    const pip = readFileSync(new URL("../public/app.d/pip.js", import.meta.url), "utf8");
    expect(pip).toContain("if (window.PiaynLib.sendKey(e, { mac: isMac, touch: coarse.matches })) { e.preventDefault(); pipSend(); }");
    expect(pip).toContain('text.setAttribute("enterkeyhint", "enter");');
    expect(readFileSync(new URL("../public/index.html", import.meta.url), "utf8")).toContain('<textarea id="text" rows="1" enterkeyhint="enter"');
  });
});
