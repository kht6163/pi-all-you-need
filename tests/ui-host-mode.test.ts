// Host-mode projects in the UI, Stage 4.7c (D220): lib.d/host-mode.js (a row's sandbox line and button, the dialog's
// lines, the route's error codes) and app.d/host-mode.js's part of Settings > Projects (its hook, the dialog's
// arguments, the folder the confirmation sends), the projectRow hook in spRow, the four dictionaries. Browser-less;
// tests/e2e.d/host-mode.ts turns a project's sandbox off and on in a real page.
// Run: bun test tests/ui-host-mode.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, loadLib } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
const UI = loadLib();

describe("lib.d/host-mode.js", () => {
  test("hostModeLine / hostModeAction by the row's sandbox; the dialog's lines; the error codes localized", () => {
    expect([null, undefined, "x"].map((v) => UI.hostModeLine(v))).toEqual([null, null, null]);
    expect(UI.hostModeLine({ set: false, active: false })).toEqual({ key: "hm.line.sandbox", params: {}, tone: "ok" });
    expect(UI.hostModeLine({ set: true, active: true })).toEqual({ key: "hm.line.host", params: {}, tone: "host" });
    expect(UI.hostModeLine({ set: true, active: false, reason: "switch_off" })).toEqual({ key: "hm.line.switchOff", params: { project: "?" }, tone: "warn" });
    expect(UI.hostModeLine({ set: true, active: false, reason: "unsafe_project", project: "home" })).toEqual({ key: "hm.line.unsafe", params: { project: "home" }, tone: "warn" });
    expect(UI.hostModeLine({ set: true, active: false, reason: "overlap", project: "sub" })).toEqual({ key: "hm.line.overlap", params: { project: "sub" }, tone: "warn" });
    // the button: off while not set off; on again once set; none while the switch is off and nothing is set
    expect([{ set: false }, { set: true, active: false }, undefined, { set: false, reason: "overlap" }].map((v) => UI.hostModeAction(v)?.act)).toEqual(["off", "on", "off", "off"]);
    expect([UI.hostModeAction({ set: false, active: false, reason: "switch_off" }), UI.hostModeAction({ set: true, active: false, reason: "switch_off" })?.act]).toEqual([null, "on"]);
    // (Stage 4.7d) a shield with a slash to turn it off, a shield with a check to turn it on: never the shell's terminal
    expect([UI.hostModeAction({ set: false })?.icon, UI.hostModeAction({ set: true })?.icon]).toEqual(["shield-off", "shield-check"]);
    const rows = UI.hostModeConfirmRows({ path: "/work/piayn" }, (k: string) => `<${k}>`);
    expect(rows).toEqual([["hm-path", "/work/piayn"], ["", "<hm.confirmWhat>"], ["", "<hm.confirmAuth>"], ["", "<hm.confirmBack>"]]);
    expect(UI.requestErrorText("host_unsafe_project", "x", { project: "home" })).toBe(I18N.t("err.host_unsafe_project", { project: "home" }));
    expect(UI.requestErrorText("host_overlap", "x", { project: "sub" })).toBe(I18N.t("err.host_overlap", { project: "sub" }));
    for (const c of ["host_projects_off", "sandbox_confirm", "bad_sandbox", "host_remote_project"]) expect(UI.requestErrorText(c, "server words")).toBe(I18N.t(`err.${c}`));
  });

  test("every locale has the switch, the lines and the dialog; the switch's text and the dialog warn about --auth off", () => {
    for (const l of I18N_LOCALES) {
      for (const k of ["ext.host-projects.title", "ext.host-projects.desc", "hm.line.host", "hm.confirmTitle", "hm.confirmAuth", "hm.confirmOk", "err.host_unsafe_project"]) expect([l, k, typeof dicts[l]?.[k]]).toEqual([l, k, "string"]);
      expect([l, dicts[l]!["ext.host-projects.desc"]!.includes("--auth off"), dicts[l]!["hm.confirmAuth"]!.includes("--auth off"), dicts[l]!["hm.confirmTitle"]!.includes("{name}")]).toEqual([l, true, true, true]);
    }
    // (Stage 4.7d) the switch's text says a project added while it is on starts without a sandbox
    expect([dicts.ko!["ext.host-projects.desc"]!.includes("새로 추가하는 로컬 프로젝트는 샌드박스 없이 시작"), dicts.en!["ext.host-projects.desc"]!.includes("a local project you add starts without a sandbox")]).toEqual([true, true]);
  });
});

describe("app.d/host-mode.js", () => {
  const app = appSource();
  test("spRow emits projectRow after its own actions; the handler is the fragment's at 17", () => {
    const sp = fnBody(app, "spRow");
    expect(sp.indexOf('App.emit("projectRow", p, txt, acts)')).toBeGreaterThan(sp.indexOf("acts.append(colorBtn, modelBtn, rename, remove)"));
    expect(hookFns(app, "projectRow")).toContain("hmProjectRow");
    expect(app).toContain('App.on("projectRow", hmProjectRow, 17);');
    expect(app).toContain('App.onSse("extensions", hmSwitch, { stream: "both", order: 147 });'); // the switch changed: the rows again
  });
  test("off asks first (danger, every argument a function) and sends the folder it showed; on goes at once; server strings as text", () => {
    const off = fnBody(app, "hmTurnOff");
    expect(off).toMatch(/confirmDanger\(\{\s*title: \(\) =>[\s\S]*body: \(\) => hostModeConfirmRows\(p, t\)[\s\S]*ok: \(\) =>[\s\S]*cancel: \(\) =>/);
    expect(off).not.toContain("plain");
    expect(off).toContain("{ sandbox: false, path: p.path }");
    expect(fnBody(app, "hmProjectRow")).toContain('{ sandbox: true }');
    for (const f of ["hmProjectRow", "hmTurnOff", "hmSet"]) expect([f, /innerHTML|insertAdjacentHTML|outerHTML/.test(fnBody(app, f))]).toEqual([f, false]);
    expect(cssSource()).toContain(".sp-sandbox.host{");
    // (Stage 4.7g) the topbar's project chip and the folder picker's foot: their hooks emitted, the fragment's handlers
    const chip = fnBody(app, "syncProjectChip");
    expect(chip.includes('App.emit("projectChip", null, chip); return;')).toBe(true);
    expect(chip.indexOf('App.emit("projectChip", p, chip);')).toBeGreaterThan(chip.indexOf('chip.classList.toggle("warn", down);')); // after the label
    const foot = fnBody(app, "syncPickerFoot");
    expect(foot.indexOf('App.emit("pickerFoot", tg, p, $("pk-sel-why"))')).toBeGreaterThan(foot.indexOf('$("pk-sel-why").textContent ='));
    expect([app.includes('App.on("projectChip", hmProjectChip, 17);'), app.includes('App.on("pickerFoot", hmPickerFoot, 17);'), app.includes('App.onSse("open", hmStreamOpen, { stream: "both", order: 177 });')]).toEqual([true, true, true]);
    // the chip's mark only for a project on this computer now (the row's sandbox), the picker's note only for a local
    // folder that is not a project yet while the switch is on
    expect(fnBody(app, "hmProjectChip")).toContain('hostModeLine(p.sandbox)?.tone === "host"');
    // a stream's open asks for the switch with the GET the other switches and Settings > Extensions share (Stage 5.3k: one
    // request, tests/e2e.d/ext-switches.ts; also while that tab shows)
    expect(fnBody(app, "hmStreamOpen")).toContain("try { r = await extSwitches(); } catch { return; }");
    expect(fnBody(app, "hmPickerFoot")).toContain("if (hmOn !== true || !tg || tg.projectId || (pk && pk.host)) return;");
    for (const f of ["hmProjectChip", "hmPickerFoot"]) expect([f, /innerHTML|insertAdjacentHTML|outerHTML/.test(fnBody(app, f))]).toEqual([f, false]);
    for (const l of I18N_LOCALES) expect([l, typeof dicts[l]?.["hm.pickerNote"]]).toEqual([l, "string"]);
    // the host line's icon is the same shield with a slash (Stage 4.7d), in the sprite
    expect(fnBody(app, "hmProjectRow")).toContain('icon(line.tone === "host" ? "shield-off" : "triangle-alert")');
    expect(require("node:fs").readFileSync(new URL("../public/index.html", import.meta.url), "utf8")).toContain('<symbol id="i-shield-off" viewBox="0 0 24 24">');
  });
});
