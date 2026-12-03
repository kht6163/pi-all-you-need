// Settings > Extensions > No progress (Stage 5.6d, D255 and D265 supplement; review R7 G5): public/app.d/no-progress.js —
// one card at the top of the extensions tab, outside the list renderExtensions draws again, with the subagents' and team
// members' stalled time and background tasks' quiet limit (their files, routes and error codes as they were); the
// subagents' and the background switch's cards no longer carry them; the words: "No progress" wherever a person reads
// it (the board's mark, a background task stopped for its silence, the two refusals); the times' names; the reads and
// saves (an older read never undoes a save, a failure on the card's line). Browser-less (tests/e2e.d/no-progress.ts
// picks both in Chrome). Run: bun test tests/ui-no-progress.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, fnBody, hookFns, hooks, loadLib, missingKeys, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/no-progress.js");
const dict = (loc: string) => (globalThis as any).PiaynLocales[loc] as Record<string, string>;
/** Runs `code` (the fragment's functions) with `env` as its globals; returns `ret`. */
function run(code: string, env: Record<string, any>, ret: string): any {
  return new Function("env", `with (env) { return (() => {\n${code}\nreturn ${ret};\n})(); }`)(env);
}
/** The functions named, whole (fnBody leaves out the closing brace). */
const fns = (...names: string[]) => names.map((n) => `${fnBody(app, n)}\n}\n`).join("");

describe("app.d/no-progress.js", () => {
  test("its card: made once before the extensions list (not in it), on the tab's showing; a language switch writes it again", () => {
    expect(hooks(frag, "settingsTab")).toEqual([{ fn: '(tab) => { if (tab === "extensions") { npCard(); npRender(); void npLoad(); } }', order: 11 }]);
    expect(hooks(frag, "relocalize")).toEqual([{ fn: '() => { if ($("np-card")) npRender(); }', order: 181 }]);
    // (Stage 8.2b) the tab (React) draws the empty #np-card before #se-list; this fragment fills it once, also when the
    // pane is first drawn (its chunk comes after the hook): tests/web-extensions.test.tsx draws it
    const card = fnBody(app, "npCard");
    for (const s of ['const card = $("np-card");', 'if (!card || card.firstChild) return card;', 'msg.setAttribute("role", "status");']) expect([s, card.includes(s)]).toEqual([s, true]);
    expect(frag).toContain("window.PiaynBridge.legacy.extensionsDrawn = npRender;");
    expect(fnBody(app, "npRender")).toContain("const card = npCard();");
    // the rows: the stall watch's time (the old key, sb-stall), the quiet limit (bg-quiet); the focus and an open listbox kept
    const render = fnBody(app, "npRender");
    for (const s of ['npRow("sb-stall", t("np.agents"), t("np.agentsHint"), np.stall, ', 'npRow("bg-quiet", t("np.bg"), t("np.bgHint"), np.quiet, ', 'const keep = keepFocus(card, "uiKey");', "const taken = mcpListboxTake(card);", "mcpListboxKeep(taken, card);"]) expect([s, render.includes(s)]).toEqual([s, true]);
    expect(fnBody(app, "npRow")).toContain("mcpSelect({ key, label: \"\", name: label, options, ");
    // both reads at once, to the routes they always had
    expect(fnBody(app, "npLoad")).toContain('await Promise.allSettled([api("/api/subagents/settings"), api("/api/background")]);');
    expect(fnBody(app, "npSaveStall")).toContain('npSave("/api/subagents/settings", { stalledMinutes: n }, ');
    expect(fnBody(app, "npSaveQuiet")).toContain('npSave("/api/background", { quietMinutes: n }, ');
    expect(frag).not.toMatch(/\.style\b|style=|setProperty|innerHTML|insertAdjacentHTML|<select/);
    expect(cssSource()).toContain(".np-row{ display:grid; grid-template-columns:minmax(0, 1fr) auto;");
  });

  test("the switches' cards no longer carry the two times (the subagents' extCard 12 gone, background's count stays)", () => {
    expect(hookFns(app, "extCard")).not.toContain("sbStallCard");
    expect([app.includes("function sbStallCard"), app.includes("function sbSaveStall"), app.includes("function bgSaveQuiet"), app.includes("let bgQuiet")]).toEqual([false, false, false, false]);
    expect(readFileSync(join(ROOT, "web/features/background/index.ts"), "utf8")).not.toContain("bg-quiet"); // (background's card part: React since Stage 8.2l, hook extCard 13)
    // the lib's choices stay (the card asks them)
    expect([UI.stallChoices(45), UI.bgQuietChoices(0)]).toEqual([[10, 15, 30, 45, 60, 120, 240], [0, 15, 30, 60, 120, 240, 480]]);
  });

  test("the times' names: never, whole hours, minutes", () => {
    const npSpan = run(fns("npSpan"), { t: (k: string, p?: any) => I18N.t(k, p) }, "npSpan");
    expect(withLocale("en", () => [0, 30, 60, 90, 120].map(npSpan))).toEqual(["Never", "30 minutes", "1 hour", "90 minutes", "2 hours"]);
    expect(withLocale("ko", () => [0, 15, 240].map(npSpan))).toEqual(["멈추지 않음", "15분", "4시간"]);
  });

  test("the words: \"No progress\" wherever a person reads it; the old keys gone; the card's keys in every language", () => {
    expect(missingKeys(["np.title", "np.lede", "np.agents", "np.agentsHint", "np.bg", "np.bgHint", "np.never", "np.minutes", "np.hours", "np.failed", "np.loadFailed"])).toEqual([]);
    const en = dict("en"), ko = dict("ko");
    expect([en["sb.stalled"], ko["sb.stalled"], en["np.title"], ko["np.title"]]).toEqual([en["rn.stalled"], ko["rn.stalled"], en["rn.stalled"], ko["rn.stalled"]]);
    expect([en["bg.status.quiet"], ko["bg.status.quiet"]]).toEqual(["stopped: no progress", "진행 없어 멈춤"]);
    for (const k of ["sb.stalledTitle", "err.bad_stall_setting", "err.bad_background_quiet"]) expect([k, /no.progress/i.test(en[k]), ko[k].includes("진행 없음")]).toEqual([k, true, true]);
    for (const loc of ["en", "ko", "ja", "zh-CN"]) {
      const gone = Object.keys(dict(loc)).filter((k) => /^ext\.subagents\.(stalled|minutes|hours)|^bg\.quiet/.test(k));
      expect([loc, gone]).toEqual([loc, []]);
    }
  });

  test("reads and saves: an older read never undoes a save; a failed save says so on the card and keeps the saved time", async () => {
    const held: { path: string; go: (v: any) => void; fail: (e: any) => void }[] = [];
    const env: Record<string, any> = {
      np: { stall: null, quiet: null, busy: false, msg: null, seq: 0 }, renders: 0,
      api: (path: string) => new Promise((go, fail) => held.push({ path, go, fail })),
      npRender: () => { env.renders++; }, loggedOut: (e: any) => e.message === "unauthorized" && !e.code,
      requestErrorText: (code: string, msg: string) => `${code}:${msg}`, t: (k: string, p?: any) => `${k}${p ? JSON.stringify(p) : ""}`,
    };
    const p = run(fns("npLoad", "npSave", "npSaveStall", "npSaveQuiet"), env, "{ npLoad, npSaveStall, npSaveQuiet }");
    const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
    // a read (the tab shown), then a save before its answer: the read's answer, older, is left out
    const load = p.npLoad();
    held[0].go({ stalledMinutes: 30 });
    await flush();
    env.np.stall = 30; // (the row shows 30: the save below is a change)
    const save = p.npSaveStall(60);
    expect(held.map((h) => h.path)).toEqual(["/api/subagents/settings", "/api/background", "/api/subagents/settings"]);
    held[2].go({ stalledMinutes: 60 });
    await save;
    held[1].go({ quietMinutes: 15 });
    await load;
    expect([env.np.stall, env.np.quiet]).toEqual([60, null]);
    // a failed save: the card's line, the saved time kept; the next save clears the line
    env.np.quiet = 60;
    const bad = p.npSaveQuiet(0);
    held[3].fail(Object.assign(new Error("no"), { code: "bad_background_quiet", params: { max: 10080 } }));
    await bad;
    expect([env.np.quiet, env.np.msg.kind, env.np.msg.fn()]).toEqual([60, "error", 'np.failed{"error":"bad_background_quiet:no"}']);
    const ok = p.npSaveQuiet(0);
    held[4].go({ quietMinutes: 0 });
    await ok;
    expect([env.np.quiet, env.np.msg]).toEqual([0, null]);
    // the same time picked again, or one while a save runs: nothing sent
    expect([p.npSaveQuiet(0), held.length]).toEqual([undefined, 5]);
  });
});
