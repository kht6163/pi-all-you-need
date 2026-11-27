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
  // (Stage 6.0g, D332) an author it does not know reads as unknown, never a person's
  test("heldItems keeps well-formed items in order; a mode or an author it does not know reads as followUp / unknown", () => {
    expect(UI.heldItems(undefined)).toEqual([]);
    expect(UI.heldItems([null, { key: "x" }, { key: "12", mode: "steer", text: "a", from: "webhook", editable: true }, { key: "13", mode: "nope", from: "evil", text: 5 }])).toEqual([
      { key: "12", mode: "steer", text: "a", from: "webhook", editable: true },
      { key: "13", mode: "followUp", text: "", from: "unknown", editable: false },
    ]);
    expect(UI.HELD_FROM).toEqual(["person", "team", "schedule", "webhook", "subagent", "pip", "background", "prWatch", "agent", "unknown"]);
  });

  test("registered on state, sessionOpen, sessionClose and relocalize; the route's codes; text only; the queue bar's first row", () => {
    const app = appSource();
    for (const [hook, fn] of [["state", "heldState"], ["sessionOpen", "() => { heldNow = []; heldOpen = false; heldPaint(); }"], ["sessionClose", "() => { heldNow = []; heldOpen = false; heldPaint(); }"], ["relocalize", "() => heldPaint()"]] as const) {
      expect(hookFns(app, hook)).toContain(fn);
    }
    const frag = readFileSync(join(ROOT, "public", "app.d", "held.js"), "utf8");
    expect(frag).not.toMatch(/innerHTML|insertAdjacentHTML|\.style\./);
    // (Stage 5.6g, D263 supplement) the queue bar's held group, above the toggle's row (#queue-row); the bar shows while
    // one of its rows does: the hub hides the row, not the bar
    expect(frag).toContain('$("queue-bar").prepend(bar)');
    expect(frag).not.toContain(".before(");
    expect(appSource()).toContain('$("queue-row").hidden = !busy && queuedCount === 0;');
    expect(appSource()).not.toContain('$("queue-bar").hidden');
    expect(cssSource()).toContain(".queue-bar:not(:has(> :not([hidden]))){ display:none; }");
    // × is the queued message's word (cancel sending), the held list's own key gone
    expect(frag).toContain('mk("drop", "×", t("queue.withdraw"))');
    expect(frag).not.toContain("held.drop");
    for (const code of ["held_gone", "held_not_editable", "held_text_masked", "held_queue_full", "bad_held_action"]) {
      expect(UI.requestErrorText(code, "x", { max: 10 })).not.toBe("x");
    }
    expect(cssSource()).toContain(".held-group{");
  });

  test("every held key in the four languages, a real translation each; Stop and Esc say the queue is held", () => {
    const keys = ["held.region", "held.view", "held.hide", "held.sendAll", "held.send", "held.edit", "held.mode.steer", "held.mode.followUp", "held.from.person", "held.from.subagent", "held.from.agent", "held.from.unknown", "held.err.full"];
    for (const k of keys) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { max: 10 })));
      for (const x of texts) expect(x).not.toBe(k);
    }
    expect(withLocale("en", () => I18N.t("held.count", { count: 2 }))).toBe("2 messages held");
    expect(withLocale("en", () => I18N.t("stop.withQueue"))).toBe("Stop (queued messages are held for you to send)");
    expect(withLocale("en", () => I18N.t("esc.hintQueue", { count: 1 }))).toContain("held");
    expect(withLocale("ko", () => I18N.t("esc.hintQueue", { count: 3 }))).toContain("보류");
  });

  // (Stage 5.6g, D263 supplement) one verb for not sending a message: "Cancel sending" / "보내기 취소" (ja and zh-CN
  // used one word for both already); the errors that ask for it say so too
  test("one verb for not sending: the held list's errors and the full queue say cancel, not withdraw", () => {
    expect(I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t("held.drop")))).toEqual(I18N_LOCALES.map(() => "held.drop"));
    for (const k of ["held.err.masked", "held.err.full", "send.err.queue_full"]) {
      expect([k, withLocale("en", () => I18N.t(k, { max: 10 }))]).not.toEqual([k, expect.stringMatching(/withdraw/i)]);
      expect([k, withLocale("ko", () => I18N.t(k, { max: 10 }))]).not.toEqual([k, expect.stringContaining("철회")]);
    }
    expect(withLocale("en", () => I18N.t("held.err.masked"))).toBe("The message holds hidden ([REDACTED]) parts; cancel it and type it again");
    expect(withLocale("en", () => I18N.t("held.err.full", { max: 10 }))).toBe("The queue would pass 10 messages; wait or cancel some");
    expect(withLocale("ko", () => I18N.t("held.err.masked"))).toContain("보내기를 취소하고");
    expect(withLocale("en", () => I18N.t("queue.withdraw"))).toBe("Cancel sending");
    expect(withLocale("ko", () => I18N.t("queue.withdraw"))).toBe("보내기 취소");
  });
});
