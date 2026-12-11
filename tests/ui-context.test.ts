// Web UI of the session's context by hand (Stage 2.2d): the session ⋯ menu entries, the usage meter as a button, the
// instructions chip, #ctx-dialog (a modal with a text field) and its three flows (editInstructions, compactDialog,
// resetDialog), the reset note's handoff, the compaction status and its end (watchCompaction), error texts and keys in
// every locale. Browser-less: lib.js / i18n under no DOM plus source checks of index.html / app.js / app.css. The dialog,
// its flows, the chip and the compaction's end are React since Stage 8.7e: tests/web-ctx.test.tsx.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { MAX_HANDOFF, MAX_INSTRUCTIONS } from "../src/agent.ts";
import { CX_MAX } from "../web/features/ctx/late.ts";
import { loadLib, missingFrom, withLocale } from "./helpers/source.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { hasRule, pageDoc, spriteIds } from "./helpers/sheet.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("the session's context in the UI", () => {
  // (Stage 11.7e, D585) the page and the stylesheet parsed (tests/helpers/sheet.ts), not their text
  const doc = pageDoc();
  const attrs = (id: string) => Object.fromEntries([...doc.getElementById(id)!.attributes].map((a) => [a.name, a.value]));

  test("index.html: menu entries before delete, the meter's and #ctx-dialog's places, the chip; the caps are the server's", () => {
    // the context group's entries (Stage 3.0o; web/features/ctx entry() lines since Stage 8.7e — the whole menu's order: tests/hooks.test.ts)
    // (Stage 8.9c: the menu as the page and the features build it, tests/helpers/web-registries.ts; their icons and labels:
    // tests/web-ctx.test.tsx "registered at app.d's numbers")
    expect(missingFrom(pageRegistries().menus.sessionMenu, ["-", "instructions", "compact", "reset", "-", "delete"])).toEqual([]);
    expect(spriteIds()).toContain("i-shrink");
    // (Stage 8.7e: #meter and #ctx-dialog's inside are React's, web/features/ctx: tests/web-ctx.test.tsx, web-ctx.test.tsx)
    expect([doc.getElementById("meter")!.tagName, attrs("meter"), doc.getElementById("meter")!.childNodes.length]).toEqual(["BUTTON", { id: "meter", class: "meter", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", hidden: "" }, 0]);
    expect([doc.getElementById("instr-chip")!.tagName, attrs("instr-chip"), doc.getElementById("instr-chip")!.textContent]).toEqual(["BUTTON", { id: "instr-chip", class: "pill instr-chip", type: "button", title: "ctx.instructionsEdit", hidden: "" }, "pill.instructions"]); // (Stage 8.8t: web/core/Shell.tsx, its texts t()'s)
    const dlg = doc.getElementById("ctx-dialog")!;
    expect([dlg.tagName, attrs("ctx-dialog"), dlg.childNodes.length]).toEqual(["DIV", { id: "ctx-dialog", class: "confirm", hidden: "" }, 0]);
    expect(doc.getElementById("confirm")!.compareDocumentPosition(dlg) & 4).toBe(4); // (after #confirm)
    expect([hasRule(".note .handoff"), hasRule(".cx-panel")]).toEqual([true, true]);
    // the caps the dialog counts against are the server's (Stage 10.9c: the first chunk's side's)
    expect(CX_MAX).toEqual({ instructions: MAX_INSTRUCTIONS, compact: MAX_INSTRUCTIONS, reset: MAX_HANDOFF });
  });

  test("render: compacting status, the chip, the compaction's end; the reset note shows its handoff as text", () => {
    // (Stage 8.9c, D439) the compacting status: tests/web-page-sessions.test.ts (syncBusy run); syncBusy on every state:
    // tests/web-page-app.test.ts "state: the busy status (110) …"; take setting compacting: tests/web-session.test.ts
    // (the instructions chip, watchCompaction, compactEnded, runCompact's 202 and Stop's stopCompaction: web/features/ctx
    // since Stage 8.7e, tests/web-ctx.test.tsx)
    // the composer's env forwards Stop to the port (web/core/page/composer.ts since Stage 8.8i; the port's run:
    // tests/web-ctx.test.tsx provided.stopCompaction, the env's use: tests/web-composer.test.tsx) — parsed (Stage 11.7e, D585)
    expect(callsOf(code(["web/core/page/composer.ts"]), "callPort", "stopCompaction").length).toBe(1);
    // (Stop shows during a compaction of an idle session too: tests/web-composer.test.tsx "Send and Stop")
    // (Stage 8.6e: the note is React; its handoff drawn as text, never HTML: tests/web-items.test.tsx "notes: … the handoff")
    expect(code(["web/features/transcript/items.tsx"]).names.has("innerHTML")).toBe(false);
  });

  test("error texts and the new keys in every locale (real translations)", () => {
    withLocale("en", () => {
      expect(UI.requestErrorText("text_too_long", "", { max: 8000 })).toBe("Too long (at most 8,000 characters)");
      expect(UI.requestErrorText("compacting", "")).toBe("A compaction is already running; try again when it is done");
      expect(UI.requestErrorText("instructions_masked", "")).toBe(I18N.t("err.instructions_masked"));
      expect(UI.requestErrorText("provider_unconfigured", "")).toBe(I18N.t("err.provider_unconfigured"));
      expect(UI.requestErrorText("model_unavailable", "")).toBe(I18N.t("err.model_unavailable"));
    });
    const L = (globalThis as any).PiaynLocales;
    const keys = Object.keys(L.ko).filter((k) => /^(ctx\.|menu\.(instructions|compact|reset)$|pill\.instructions$|status\.compacting$|note\.reset_handoff$|meter\.clickDetail$|err\.(text_too_long|bad_text|compacting|instructions_masked)$)/.test(k));
    expect(keys.length).toBeGreaterThanOrEqual(43); // (43 as of Stage 3.0k; a later ctx.* key is checked by the loop below too)
    for (const k of keys) {
      const texts = I18N_LOCALES.map((l: string) => withLocale(l, () => I18N.t(k, { title: "T", count: 1, max: 2, error: "E" })));
      for (const x of texts) expect([k, x]).not.toEqual([k, k]);
      // ko / ja / zh-CN each differ from en (ja and zh-CN may share a word: 保存)
      const by = Object.fromEntries(I18N_LOCALES.map((l: string, i: number) => [l, texts[i]]));
      for (const l of ["ko", "ja", "zh-CN"]) expect([k, l, by[l] === by.en]).toEqual([k, l, false]);
    }
  });
});
