// Web UI of the session's context by hand (Stage 2.2d): the session ⋯ menu entries, the usage meter as a button, the
// instructions chip, #ctx-dialog (a modal with a text field) and its three flows (editInstructions, compactDialog,
// resetDialog), the reset note's handoff, the compaction status and its end (watchCompaction), error texts and keys in
// every locale. Browser-less: lib.js / i18n under no DOM plus source checks of index.html / app.js / app.css.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { MAX_HANDOFF, MAX_INSTRUCTIONS } from "../src/agent.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntries, menuEntry, missingFrom, overlayNames, overlayRegs, withLocale, itemsSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("the session's context in the UI", () => {
  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: menu entries before delete, the meter is a button, the chip, #ctx-dialog outside #app", () => {
    // the context group's entries (Stage 3.0o: App.on("sessionMenu", ...) lines; the whole menu's order: tests/hooks.test.ts)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(missingFrom(acts, ["-", "instructions", "compact", "reset", "-", "delete"])).toEqual([]);
    expect(menuEntry(app, "sessionMenu", "compact")).toContain('icon: "shrink", label: "menu.compact"');
    expect(html).toContain('<symbol id="i-shrink"');
    expect(html).toMatch(/<button id="meter" class="meter" type="button" aria-haspopup="dialog" aria-expanded="false" hidden>/);
    for (const id of ["meter-tokens", "meter-ctx", "meter-fill", "meter-pct"]) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<button id="instr-chip" class="pill instr-chip" type="button" data-i18n="pill.instructions" data-i18n-title="ctx.instructionsEdit" hidden>/);
    const d = html.slice(html.indexOf('<div id="ctx-dialog"'));
    expect(html.indexOf('<div id="ctx-dialog"')).toBeGreaterThan(html.indexOf('<div id="confirm"'));
    expect(d).toContain('role="dialog" aria-modal="true" aria-labelledby="cx-title" aria-describedby="cx-lead"');
    for (const id of ["cx-backdrop", "cx-form", "cx-title", "cx-lead", "cx-label", "cx-text", "cx-count", "cx-msg", "cx-cancel", "cx-ok"]) expect(d).toContain(`id="${id}"`);
    expect(d).toContain('<label id="cx-label" class="cx-label" for="cx-text">');
    expect(d).toMatch(/id="cx-ok" type="submit"/);
    expect(css).toMatch(/\.meter\[hidden\]\{ display:none; \}/); // a button's display would otherwise beat [hidden]
    expect(css).toContain(".note .handoff{");
    expect(css).toContain(".cx-panel{");
  });

  test("app.js: menu clicks, the meter's panel (Stage 3.9i) and chip open the dialogs; the dialog traps focus, closes on Esc / login, re-renders on a language switch", () => {
    for (const [act, run] of [["instructions", "editInstructions(s.id)"], ["compact", "compactDialog(s.id)"], ["reset", "resetDialog(s.id)"]]) expect(menuEntry(app, "sessionMenu", act!)).toContain(`run: (s) => ${run} })`);
    // (Stage 3.9i: the meter opens the context panel, app.d/context-panel.js, whose buttons open these dialogs)
    expect(app).toContain('$("meter").onclick = () => { if (current) openCtxPanel(current); };');
    expect(app).toContain('$("instr-chip").onclick = () => { if (current) editInstructions(current); };');
    const open = fnBody(app, "openCtxDialog");
    for (const s of ["closeCtxDialog();\n  App.closeOverlays(\"open:ctx-dialog\");", '$("app").inert = true', '$("cx-text").focus()']) expect(open).toContain(s);
    expect(missingFrom(overlayNames(app, "open:ctx-dialog"), ["confirm", "session-menu", "project-menu"])).toEqual([]); // (Stage 3.0s)
    expect(fnBody(app, "closeCtxDialog")).toContain("syncInert()");
    const keys = app.slice(app.indexOf('$("ctx-dialog").addEventListener("keydown"'));
    expect(keys.slice(0, 900)).toMatch(/e\.key === "Escape" && !e\.isComposing\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeCtxDialog\(\); \}/);
    expect(keys.slice(0, 900)).toContain('[...$("cx-list").querySelectorAll("button"), $("cx-text"), $("cx-opt-box"), $("cx-cancel"), $("cx-ok")].filter((x) => !x.disabled && !x.closest("[hidden]"))');
    expect(overlayRegs(app).find((r) => r.name === "ctx-dialog")).toMatchObject({ close: "closeCtxDialog", closeOn: { login: 30 } }); // showLogin (Stage 3.0s)
    expect(hookFns(app, "relocalize")).toContain("renderCtxDialog");
    // the caps the dialog counts against are the server's
    expect(app).toContain(`const CX_MAX = { instructions: ${MAX_INSTRUCTIONS}, compact: ${MAX_INSTRUCTIONS}, reset: ${MAX_HANDOFF} };`);
    expect(fnBody(app, "syncCtxCount")).toContain('$("cx-ok").disabled = cx.busy || n > max');
  });

  test("the three flows call their routes; an empty optional field sends no text", () => {
    const ins = fnBody(app, "editInstructions");
    expect(ins).toContain("api(`/api/sessions/${id}/instructions`)");
    expect(ins).toContain("submit: (text) => saveInstructions(id, text),"); // (shared with /instructions: Stage 2.5d)
    expect(fnBody(app, "saveInstructions")).toContain('api(`/api/sessions/${id}/instructions`, { method: "POST", body: JSON.stringify({ text }) })');
    expect(ins).toContain('...(masked ? [["cf-warn", t("ctx.instructionsMasked")]] : [])'); // hidden parts: said before
    expect(fnBody(app, "compactDialog")).toContain("submit: (text) => runCompact(id, text),");
    const cp = fnBody(app, "runCompact");
    expect(cp).toContain('api(`/api/sessions/${id}/compact`, { method: "POST", body: JSON.stringify(text.trim() ? { instructions: text } : {}) })');
    for (const o of ['"started"', '"done"', '"nothing"', '"aborted"']) expect(cp).toContain(`r.outcome === ${o}`);
    const rs = fnBody(app, "resetDialog");
    expect(rs).toContain("submit: (text) => runReset(id, text),");
    expect(fnBody(app, "runReset")).toContain('api(`/api/sessions/${id}/reset`, { method: "POST", body: JSON.stringify(text.trim() ? { handoff: text } : {}) })');
    expect(rs).toContain('t("ctx.resetWarn")'); // the earlier messages leave the view: said before
  });

  test("render: compacting status, the chip, the compaction's end; the reset note shows its handoff as text", () => {
    expect(fnBody(app, "syncBusy")).toContain('setStatus(state.compacting ? "status.compacting" : busy ? "status.working" : "status.idle", busy || !!state.compacting)');
    const st = hookFns(app, "state");
    expect(st).toContain('(state) => { $("instr-chip").hidden = !state.instructions; }');
    expect(st).toContain("syncBusy");
    expect(st).toContain("watchCompaction");
    const w = fnBody(app, "watchCompaction");
    // the first state of a session only learns the failure already there; a new one is shown once
    expect(w).toContain("if (known === undefined) seenFailures.set(current, fid);");
    expect(w).toContain('t("ctx.compactFailed", { error: f.error || "" })');
    // a pending manual compaction (by session, with its task id) is told from the state, also when opened later
    expect(w).toContain("if (compactPending.has(current)) compactEnded(current, compactPending.get(current), state);");
    const e = fnBody(app, "compactEnded");
    expect(e).toContain("if (f && f.taskId === task) {");
    expect(e).toContain("if (seenFailures.get(id) !== task) { seenFailures.set(id, task);"); // not shown twice
    expect(e).toContain("if (state.compacting) return false;");
    // the 202: armed by task id; an end already in the open session's state is told from it, without "Compacting…"
    const cp = fnBody(app, "runCompact");
    expect(cp).toContain("compactPending.set(sid, r.task);");
    expect(cp).toContain("if (sid === current && lastState && !lastState.compacting && compactEnded(sid, r.task, lastState)) return;");
    // Stop aborts a running manual compaction: its end reads as cancelled, not as compacted
    // (Stage 8.7a: web/core/composer.ts stop asks the page's stopCompaction first; its notice: tests/web-composer.test.tsx)
    expect(app).toContain("stopCompaction: (id) => compactPending.delete(id),");
    // Stop shows during a compaction of an idle session too (it is not busy)
    expect(fnBody(app, "render")).toContain("const take = () => SESSION.take(state, !!cached);"); // (Stage 8.6a: take sets compacting, tests/web-session.test.ts)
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
