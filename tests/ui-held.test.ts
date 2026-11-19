// Stage 5.0d (D263): the held bar's page code (app.d/held.js, lib.d/held.js, css.d/held.css): state.held made safe to
// draw, the registrations, the error codes, text put in as text only, the Stop and Esc wording, and the four languages.
// The browser flow: tests/e2e.d/held.ts. Run: bun test tests/ui-held.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, hookFns, loadLib, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("held bar (Stage 5.0d)", () => {
  test("heldItems keeps well-formed items in order; a mode or an author it does not know reads as followUp / a person's", () => {
    expect(UI.heldItems(undefined)).toEqual([]);
    expect(UI.heldItems([null, { key: "x" }, { key: "12", mode: "steer", text: "a", from: "webhook", editable: true }, { key: "13", mode: "nope", from: "evil", text: 5 }])).toEqual([
      { key: "12", mode: "steer", text: "a", from: "webhook", editable: true },
      { key: "13", mode: "followUp", text: "", from: "person", editable: false },
    ]);
    expect(UI.HELD_FROM).toEqual(["person", "team", "schedule", "webhook", "subagent", "pip", "background", "prWatch", "agent"]);
  });

  test("registered on state, sessionOpen, sessionClose and relocalize; the route's codes; text only; the bar before the queue bar", () => {
    const app = appSource();
    for (const [hook, fn] of [["state", "heldState"], ["sessionOpen", "() => { heldNow = []; heldOpen = false; heldPaint(); }"], ["sessionClose", "() => { heldNow = []; heldOpen = false; heldPaint(); }"], ["relocalize", "() => heldPaint()"]] as const) {
      expect(hookFns(app, hook)).toContain(fn);
    }
    const frag = readFileSync(join(ROOT, "public", "app.d", "held.js"), "utf8");
    expect(frag).not.toMatch(/innerHTML|insertAdjacentHTML|\.style\./);
    expect(frag).toContain('$("queue-bar").before(bar)');
    for (const code of ["held_gone", "held_not_editable", "held_text_masked", "held_queue_full", "bad_held_action"]) {
      expect(UI.requestErrorText(code, "x", { max: 10 })).not.toBe("x");
    }
    expect(cssSource()).toContain(".held-bar{");
  });

  test("every held key in the four languages, a real translation each; Stop and Esc say the queue is held", () => {
    const keys = ["held.region", "held.view", "held.hide", "held.sendAll", "held.send", "held.edit", "held.drop", "held.mode.steer", "held.mode.followUp", "held.from.person", "held.from.subagent", "held.from.agent", "held.err.full"];
    for (const k of keys) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { max: 10 })));
      for (const x of texts) expect(x).not.toBe(k);
    }
    expect(withLocale("en", () => I18N.t("held.count", { count: 2 }))).toBe("2 messages held");
    expect(withLocale("en", () => I18N.t("stop.withQueue"))).toBe("Stop (queued messages are held for you to send)");
    expect(withLocale("en", () => I18N.t("esc.hintQueue", { count: 1 }))).toContain("held");
    expect(withLocale("ko", () => I18N.t("esc.hintQueue", { count: 3 }))).toContain("보류");
  });
});
