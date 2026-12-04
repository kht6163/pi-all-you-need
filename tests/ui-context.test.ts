// Web UI of the session's context by hand (Stage 2.2d): the session ⋯ menu entries, the usage meter as a button, the
// instructions chip, #ctx-dialog (a modal with a text field) and its three flows (editInstructions, compactDialog,
// resetDialog), the reset note's handoff, the compaction status and its end (watchCompaction), error texts and keys in
// every locale. Browser-less: lib.js / i18n under no DOM plus source checks of index.html / app.js / app.css. The dialog,
// its flows, the chip and the compaction's end are React since Stage 8.7e: tests/web-ctx.test.tsx.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { MAX_HANDOFF, MAX_INSTRUCTIONS } from "../src/agent.ts";
import { readFileSync } from "node:fs";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntries, menuEntry, missingFrom, withLocale, itemsSource, pageSource, spriteSource, sessionsSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("the session's context in the UI", () => {
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: menu entries before delete, the meter's and #ctx-dialog's places, the chip; the caps are the server's", () => {
    // the context group's entries (Stage 3.0o; web/features/ctx entry() lines since Stage 8.7e — the whole menu's order: tests/hooks.test.ts)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(missingFrom(acts, ["-", "instructions", "compact", "reset", "-", "delete"])).toEqual([]);
    expect(menuEntry(app, "sessionMenu", "compact")).toContain('icon: "shrink", label: "menu.compact"');
    expect(spriteSource()).toContain('<symbol id="i-shrink"');
    // (Stage 8.7e: #meter and #ctx-dialog's inside are React's, web/features/ctx: tests/web-ctx.test.tsx, web-ctx.test.tsx)
    expect(html).toContain('<button id="meter" class="meter" type="button" aria-haspopup="dialog" aria-expanded="false" hidden></button>');
    expect(html).toContain('<button id="instr-chip" class="pill instr-chip" type="button" title="ctx.instructionsEdit" hidden>pill.instructions</button>'); // (Stage 8.8t: web/core/Shell.tsx, its texts t()'s)
    expect(html.indexOf('<div id="ctx-dialog" class="confirm" hidden></div>')).toBeGreaterThan(html.indexOf('<div id="confirm"'));
    expect(css).toMatch(/\.meter\[hidden\]\{ display:none; \}/); // a button's display would otherwise beat [hidden]
    expect(css).toContain(".note .handoff{");
    expect(css).toContain(".cx-panel{");
    // the caps the dialog counts against are the server's
    const dialog = readFileSync(join(ROOT, "web", "features", "ctx", "dialog.ts"), "utf8");
    expect(dialog).toContain(`export const CX_MAX = { instructions: ${MAX_INSTRUCTIONS}, compact: ${MAX_INSTRUCTIONS}, reset: ${MAX_HANDOFF} } as const;`);
  });

  test("render: compacting status, the chip, the compaction's end; the reset note shows its handoff as text", () => {
    expect(fnBody(sessionsSource(), "syncBusy")).toContain('TOPBAR().status(state.compacting ? "status.compacting" : busy ? "status.working" : "status.idle", busy || !!state.compacting)'); // (Stage 8.8j)
    // (the instructions chip, watchCompaction, compactEnded, runCompact's 202 and Stop's stopCompaction: web/features/ctx
    // since Stage 8.7e, tests/web-ctx.test.tsx)
    expect(hookFns(app, "state")).toContain("syncBusy");
    expect(pageSource()).toContain('stopCompaction: (id) => bridgeCall("stopCompaction", id),'); // (the composer's env: web/core/page/composer.ts since Stage 8.8i)
    // Stop shows during a compaction of an idle session too (it is not busy)
    expect(fnBody(sessionsSource(), "drawState")).toContain("const take = () => SESSION().take(state, !!cached);"); // (Stage 8.6a: take sets compacting, tests/web-session.test.ts)
    expect(require("node:fs").readFileSync(join(ROOT, "web", "features", "composer", "Composer.tsx"), "utf8")).toContain("hidden={!(busy || compacting)}");
    const fill = itemsSource(); // (Stage 8.6e: the note is React — text, never HTML)
    expect(fill).toContain('<div className="handoff">{item.handoff}</div>');
    expect(fill).not.toMatch(/innerHTML/);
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
