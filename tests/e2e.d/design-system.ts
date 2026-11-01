// Stage 4.2d (D201): the design canvas's System view (public/app.d/design-system.js). A design system written into the
// new session's project (.pi/design/tokens.json, tokens.dark.json, guidelines.md) shows as the design picker's first row
// "Design system"; choosing it puts the view in the board's place (no frame, no panel): its sections with their counts,
// a swatch colored by the view's own sheet under the app's CSP, an alias and "same as default", the contrast badge, the
// problems, the guidelines as plain text; the mode seg switches the values; choosing the design brings its frame back,
// /design-open system and the pill open the view again; at 390 px nothing overflows sideways. The files and the switch go
// back in any case.
// Stage 4.5d (D211): Edit mode — a field per token for the chosen mode, the view following the typing (the field keeps
// the focus), an alias following its target, Undo, an invalid value blocking Save, a mode given its own value, 390 px;
// Save writes the files in place (every other byte kept) and a reload shows the saved values.
// Stage 4.6c (D214): a folder without a system shows the way to one (Ask Pi to scan puts the request in the composer,
// not sent); Edit adds a token with a dark value of its own, renames one (Enter), refuses to remove one others refer
// to (saying which), removes another (struck until saved; Undo brings it back), and Save writes it all; 390 px.
import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, submit, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`design-system: no project folder for session ${sid}`);
  return proj.path;
}

const TOKENS = {
  color: {
    $type: "color",
    ink: { $value: "#111111" },
    paper: { $value: "#ffffff" },
    text: { $value: "{color.ink}", $extensions: { piayn: { contrast: { on: "{color.paper}", min: 4.5 } } } },
    brand: { $value: "#1a73e8" },
  },
  font: { body: { $type: "fontFamily", $value: ["Inter", "sans-serif"] }, bold: { $type: "fontWeight", $value: 700 } },
  space: { $type: "dimension", s: { $value: "8px" }, l: { $value: "2rem" } },
  shadow: { card: { $type: "shadow", $value: { color: "{color.ink}", offsetX: "0", offsetY: "2px", blur: "8px", spread: "0" } } },
  motion: { fast: { $type: "duration", $value: "120ms" } },
  odd: { $type: "gradient", $value: "x" },
};
const DARK = { color: { ink: { $value: "#f5f5f5" }, paper: { $value: "#121212" } } };
const GUIDE = "# Rules\n<b>plain text</b>";

const shown = `(!!document.getElementById("design") && !document.getElementById("design").hidden)`;
const frame = `document.querySelector("#design iframe.dsn-frame")`;
const view = `document.getElementById("dss")`;
const pick = async (ctx: E2ECtx, value: string) => {
  const { page } = ctx;
  await page.eval(`document.querySelector('#design [data-ui-key="dsn-pick"]').click()`);
  await page.until(`!!document.querySelector('#design .smc-listbox [role="option"][data-value=${JSON.stringify(value)}]')`, `the picker's row ${value}`);
  await page.eval(`document.querySelector('#design .smc-listbox [role="option"][data-value=${JSON.stringify(value)}]').click()`);
};
const swatch = (name: string) => `getComputedStyle(document.querySelector('#dss [data-token="${name}"] .dss-swc')).backgroundColor`;

export default [
  {
    name: "design-system (Stage 4.2d): the picker's Design system row shows the System view; sections and counts, the sheet's swatches, the mode seg, back to the design, /design-open system, 390 px",
    timeout: 60000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const root = await projectOf(ctx, sid);
      const dir = join(root, ".pi", "design"), file = join(root, "sys-page.html"), hadPi = existsSync(join(root, ".pi"));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "tokens.json"), JSON.stringify(TOKENS));
      writeFileSync(join(dir, "tokens.dark.json"), JSON.stringify(DARK));
      writeFileSync(join(dir, "guidelines.md"), GUIDE);
      writeFileSync(file, `<!doctype html><title>sys page</title><h1 data-pid="t">Hello</h1>`);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.eval(`App.design.open({ path: ${JSON.stringify(file)} }, ${JSON.stringify(sid)})`);
        await page.until(`${shown} && ${frame} && ${layers(1)} && typeof dsn === "object" && !!dsn && !!dsn.system`, "the canvas with the design and the system read");
        // the picker: "Design system" first, a line, then the design
        await page.eval(`document.querySelector('#design [data-ui-key="dsn-pick"]').click()`);
        await page.until(`document.querySelectorAll('#design .smc-listbox [role="option"]').length === 2`, "the picker's rows");
        expect(await page.eval(`[...document.querySelectorAll('#design .smc-listbox [role="option"]')].map((r) => r.dataset.value)`)).toEqual(["@system", "h-sys-page"]);
        await page.eval(`document.querySelector('#design .smc-listbox [role="option"][data-value="@system"]').click()`);
        await page.until(`${view} && !${frame} && document.getElementById("design").dataset.sys === "on"`, "the System view");
        // in the board's place: no frame, no panel, no size seg
        expect(await page.eval(`[!!document.querySelector('#design [data-ui-key^="dsn-size:"]'), getComputedStyle(document.querySelector("#design .dsn-side")).display, document.querySelector('#design [data-ui-key="dsn-pick"] .smc-select-value').textContent]`))
          .toEqual([false, "none", "디자인 시스템"]);
        // the sections with their counts (Problems: the gradient token left out is a warning)
        expect(await page.eval(`[...document.querySelectorAll("#dss .dss-sec")].map((s) => s.dataset.sec + ":" + (s.querySelector(".dss-n") ? s.querySelector(".dss-n").textContent : ""))`))
          .toEqual(["colors:4", "type:2", "space:2", "shadows:1", "motion:1", "problems:1", "guidelines:"]);
        // the swatches: colored by the view's sheet (the CSP lets it through); the alias and the badge
        expect(await page.eval(`[${swatch("color.ink")}, ${swatch("color.text")}, ${swatch("color.brand")}]`)).toEqual(["rgb(17, 17, 17)", "rgb(17, 17, 17)", "rgb(26, 115, 232)"]);
        expect(await page.eval(`document.querySelector('#dss [data-token="color.text"] .dss-v').textContent`)).toBe("→ color.ink");
        expect(await page.eval(`(() => { const b = document.querySelector('#dss [data-token="color.text"] .dss-badge'); return [b.dataset.status, b.textContent]; })()`)).toEqual(["pass", "18.88:1 AAA"]);
        expect(await page.eval(`[getComputedStyle(document.querySelector('#dss [data-token="font.bold"] .dss-sample')).fontWeight, getComputedStyle(document.querySelector('#dss [data-token="shadow.card"] .dss-shadow')).boxShadow !== "none", document.querySelector('#dss [data-token="space.l"] .dss-bar').getBoundingClientRect().width]`))
          .toEqual(["700", true, 32]);
        // the guidelines as text, not markup; the problem's line
        expect(await page.eval(`[document.querySelector("#dss .dss-guide").textContent, !!document.querySelector("#dss .dss-guide b"), document.querySelector("#dss .dss-issue.warning span").textContent]`))
          .toEqual([GUIDE, false, "tokens.json odd: $type gradient is not compiled here: left out"]);
        expect(await page.eval(`document.querySelectorAll("#dss .dss-same").length`)).toBe(0);
        // the mode seg: dark
        await page.eval(`document.querySelector('#dss [data-ui-key="dss-mode:dark"]').click()`);
        await page.until(`${view} && ${view}.dataset.mode === "dark"`, "the dark mode");
        expect(await page.eval(`[${swatch("color.ink")}, ${swatch("color.text")}, document.querySelector('#dss [data-token="color.brand"] .dss-same') ? "same" : "", document.querySelector('#dss [data-token="color.ink"] .dss-same') ? "same" : ""]`))
          .toEqual(["rgb(245, 245, 245)", "rgb(245, 245, 245)", "same", ""]);
        // the design again: its frame back, the view's sheet emptied
        await pick(ctx, "h-sys-page");
        await page.until(`${frame} && !${view} && document.getElementById("design").dataset.sys === "off"`, "the design again");
        // /design-open system (a UI command), the pill keeps it (and the mode)
        await submit(page, "/design-open system");
        await page.until(`${view} && ${view}.dataset.mode === "dark" && document.getElementById("text").value === ""`, "/design-open system");
        await page.eval(`history.back()`);
        await page.until(`!${shown} && ${layers(0)}`, "Back closed it");
        await page.eval(`document.getElementById("design-btn").click()`);
        await page.until(`${shown} && ${view}`, "the pill opened the view again");
        // 390 px: the sections stack, nothing overflows sideways
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`window.innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px");
        await page.until(`${view} && ${view}.clientWidth <= 390`, "the view at 390 px");
        expect(await page.eval(`(() => { const v = ${view}, d = document.documentElement;
          const wide = [...v.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > 391).map((n) => n.className);
          return [d.scrollWidth <= 390, v.scrollWidth <= v.clientWidth, wide, getComputedStyle(v.querySelector(".dss-list.dss-colors")).gridTemplateColumns.split(" ").length]; })()`))
          .toEqual([true, true, [], 1]);
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        rmSync(hadPi ? dir : join(root, ".pi"), { recursive: true, force: true });
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design-system (Stage 4.5d): Edit a token's value per mode, the view following; Undo; an invalid value blocks Save; Save writes the files in place; a reload shows them; 390 px",
    timeout: 60000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const root = await projectOf(ctx, sid);
      const dir = join(root, ".pi", "design"), hadPi = existsSync(join(root, ".pi"));
      const base = `${JSON.stringify(TOKENS, null, 2)}\n`, dark = `${JSON.stringify(DARK, null, 2)}\n`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "tokens.json"), base);
      writeFileSync(join(dir, "tokens.dark.json"), dark);
      const field = (key: string) => `document.querySelector('#dss [data-ui-key="dse:${key}"]')`;
      const typeIn = async (key: string, text: string) => { await page.eval(`(() => { const i = ${field(key)}; i.focus(); i.select(); })()`); await page.send("Input.insertText", { text }); };
      const status = `document.querySelector("#dse-bar .dse-status").textContent`;
      const none = await tr(page, "design.sys.edit.none", { mode: await tr(page, "design.sys.modeDefault") });
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.eval(`App.design.open({ system: true }, ${JSON.stringify(sid)})`);
        await page.until(`${view} && !!dsn.sysState && !!dsn.sysState.base && !!document.querySelector('#dss [data-act="dse-edit"]')`, "the System view with Edit");
        await page.eval(`document.querySelector('#dss [data-act="dse-edit"]').click()`);
        await page.until(`${view}.dataset.edit === "on" && !!${field("default|color.brand")}`, "the edit fields");
        expect(await page.eval(`[${field("default|color.brand")}.value, ${field("default|space.s")}.value, ${field("default|color.text")}.value, document.querySelector('#dss [data-token="color.brand"] input[type=color]').value, !!document.querySelector('#dss [data-token="font.bold"] .smc-select'), ${status}]`))
          .toEqual(["#1a73e8", "8px", "{color.ink}", "#1a73e8", true, none]);
        // typing: the swatch follows at once, the field keeps the focus, the row and the count say it changed
        await typeIn("default|color.brand", "#ff0000");
        await page.until(`${swatch("color.brand")} === "rgb(255, 0, 0)"`, "the swatch follows the typing");
        expect(await page.eval(`[document.activeElement === ${field("default|color.brand")}, ${status}, document.querySelector('#dss [data-token="color.brand"]').classList.contains("dse-changed")]`))
          .toEqual([true, await tr(page, "design.sys.edit.count", { count: 1 }), true]);
        // an alias follows its target; Undo takes back the last change
        await typeIn("default|color.ink", "#333333");
        await page.until(`${swatch("color.text")} === "rgb(51, 51, 51)"`, "the alias follows");
        await page.eval(`document.querySelector('#dse-bar [data-act="dse-undo"]').click()`);
        await page.until(`${swatch("color.text")} === "rgb(17, 17, 17)" && ${field("default|color.ink")}.value === "#111111" && ${swatch("color.brand")} === "rgb(255, 0, 0)"`, "Undo");
        // a changed row's own undo; Discard all
        await page.eval(`document.querySelector('#dss [data-token="color.brand"] [data-act="dse-revert"]').click()`);
        await page.until(`${swatch("color.brand")} === "rgb(26, 115, 232)" && ${status} === ${JSON.stringify(none)}`, "the row's undo");
        await typeIn("default|space.s", "9px");
        await page.until(`${status} === ${JSON.stringify(await tr(page, "design.sys.edit.count", { count: 1 }))}`, "a change to discard");
        await page.eval(`document.querySelector('#dse-bar [data-act="dse-discard"]').click()`);
        await page.until(`${status} === ${JSON.stringify(none)} && ${field("default|space.s")}.value === "8px"`, "Discard all");
        await typeIn("default|color.brand", "#ff0000");
        await page.until(`${swatch("color.brand")} === "rgb(255, 0, 0)"`, "the brand again");
        // a font weight from the list
        await page.eval(`document.querySelector('#dss [data-token="font.bold"] .smc-select').click()`);
        await page.until(`!!document.querySelector('#dss .smc-listbox [role="option"][data-value="600"]')`, "the weights");
        await page.eval(`document.querySelector('#dss .smc-listbox [role="option"][data-value="600"]').click()`);
        await page.until(`getComputedStyle(document.querySelector('#dss [data-token="font.bold"] .dss-sample')).fontWeight === "600"`, "the weight follows");
        // an invalid value: marked, Save off; then a good one, the bar follows
        await typeIn("default|space.l", "3 rem");
        await page.until(`document.querySelector('#dss [data-token="space.l"]').classList.contains("dse-bad") && document.querySelector('#dse-bar [data-act="dse-save"]').disabled`, "an invalid value blocks Save");
        await typeIn("default|space.l", "3rem");
        await page.until(`!document.querySelector('#dss [data-token="space.l"]').classList.contains("dse-bad") && document.querySelector('#dss [data-token="space.l"] .dss-bar').getBoundingClientRect().width === 48 && !document.querySelector('#dse-bar [data-act="dse-save"]').disabled`, "the bar follows");
        // dark: the edited default shows there; dark gets its own value of a token its file did not have
        await page.eval(`document.querySelector('#dss [data-ui-key="dss-mode:dark"]').click()`);
        await page.until(`${view}.dataset.mode === "dark" && ${field("dark|color.brand")}.value === "#ff0000"`, "dark shows the edited default");
        // (the native color input: its text field follows it)
        await page.eval(`(() => { const p = document.querySelector('#dss [data-token="color.brand"] input[type=color]'); p.value = "#00ff00"; p.dispatchEvent(new Event("input", { bubbles: true })); p.dispatchEvent(new Event("change", { bubbles: true })); })()`);
        await page.until(`${swatch("color.brand")} === "rgb(0, 255, 0)" && ${field("dark|color.brand")}.value === "#00ff00"`, "dark's own value");
        // 390 px: the bar and the fields fit
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`window.innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px");
        await page.until(`${view} && ${view}.clientWidth <= 390 && ${view}.dataset.edit === "on"`, "the edit at 390 px");
        expect(await page.eval(`(() => { const v = ${view};
          const wide = [...v.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > 391).map((n) => n.className);
          return [document.documentElement.scrollWidth <= 390, v.scrollWidth <= v.clientWidth, wide]; })()`)).toEqual([true, true, []]);
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        await page.until(`window.innerWidth > 900 && !document.getElementById("sidebar").inert && ${view} && ${view}.dataset.edit === "on"`, "back to the desktop width");
        // Save: the files in place (every other byte as it was), dark's token added under its groups; the bar empty again
        await page.eval(`document.querySelector('#dse-bar [data-act="dse-save"]').click()`);
        await page.until(`!!dsn.sysState && dsn.sysState.system.tokens.find((t) => t.name === "color.brand").modes.default.css === "#ff0000" && ${status} === ${JSON.stringify(await tr(page, "design.sys.edit.none", { mode: "dark" }))}`, "saved");
        expect(readFileSync(join(dir, "tokens.json"), "utf8")).toBe(base.replace('"$value": "#1a73e8"', '"$value": "#ff0000"').replace('"$value": "2rem"', '"$value": "3rem"').replace('"$value": 700', '"$value": 600'));
        expect(JSON.parse(readFileSync(join(dir, "tokens.dark.json"), "utf8")).color).toEqual({ ink: { $value: "#f5f5f5" }, paper: { $value: "#121212" }, brand: { $value: "#00ff00" } });
        // Done leaves the edit (Edit comes back)
        await page.eval(`document.querySelector('#dse-bar [data-act="dse-done"]').click()`);
        await page.until(`${view}.dataset.edit === "off" && !!document.querySelector('#dss [data-act="dse-edit"]')`, "Done");
        // a reload: the System view shows the saved values (default and dark)
        await page.send("Page.reload", {});
        await page.until(`document.readyState === "complete" && typeof current === "string" && current === ${JSON.stringify(sid)}`, "the session after the reload");
        await page.eval(`App.design.open({ system: true }, ${JSON.stringify(sid)})`);
        await page.until(`${view} && ${view}.dataset.edit === "off" && ${swatch("color.brand")} === "rgb(255, 0, 0)"`, "the saved value after the reload");
        expect(await page.eval(`document.querySelector('#dss [data-token="space.l"] .dss-v').textContent`)).toBe("3rem");
        await page.eval(`document.querySelector('#dss [data-ui-key="dss-mode:dark"]').click()`);
        await page.until(`${view}.dataset.mode === "dark" && ${swatch("color.brand")} === "rgb(0, 255, 0)"`, "dark's saved value after the reload");
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        rmSync(hadPi ? dir : join(root, ".pi"), { recursive: true, force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design-system (Stage 4.6c): no system: Ask Pi to scan fills the composer; Edit adds a token (and its dark value), renames one, refuses a used one's removal, removes one; Save writes them; 390 px",
    timeout: 60000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const root = await projectOf(ctx, sid);
      const dir = join(root, ".pi", "design"), hadPi = existsSync(join(root, ".pi"));
      rmSync(dir, { recursive: true, force: true });
      const field = (key: string) => `document.querySelector('#dss [data-ui-key=${JSON.stringify(key)}]')`;
      const typeIn = async (key: string, text: string) => { await page.eval(`(() => { const i = ${field(key)}; i.focus(); i.select(); })()`); await page.send("Input.insertText", { text }); };
      const row = (name: string) => `document.querySelector('#dss [data-token="${name}"]')`;
      const click = (sel: string) => page.eval(`document.querySelector(${JSON.stringify(sel)}).click()`);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        // no system: the view says what one is and offers the scan
        await page.eval(`App.design.open({ system: true }, ${JSON.stringify(sid)})`);
        await page.until(`${view} && ${view}.classList.contains("dss-blank") && !!document.querySelector('#dss [data-act="dss-scan"]')`, "the way to a system");
        expect(await page.eval(`[document.querySelector('#design [data-ui-key="dsn-pick"] .smc-select-value').textContent, document.querySelector("#dss .dss-empty-none").textContent]`))
          .toEqual([await tr(page, "design.sys.row"), await tr(page, "design.sys.none")]);
        await click('#dss [data-act="dss-scan"]');
        const prompt = await tr(page, "design.sys.scan.prompt");
        await page.until(`document.getElementById("text").value === ${JSON.stringify(prompt)} && document.activeElement === document.getElementById("text")`, "the request in the composer");
        expect(prompt).toContain('design({action: "scan"})');
        expect(await page.eval(shown)).toBe(true); // (the canvas stays; the request waits in the box: not sent)
        await page.eval(`(() => { const x = document.getElementById("text"); x.value = ""; x.dispatchEvent(new Event("input")); })()`);
        // a system: Edit, Add token with a dark value of its own
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "tokens.json"), `${JSON.stringify(TOKENS, null, 2)}\n`);
        writeFileSync(join(dir, "tokens.dark.json"), `${JSON.stringify(DARK, null, 2)}\n`);
        await page.eval(`dsnLoad()`);
        await page.until(`${view} && !${view}.classList.contains("dss-blank") && !!document.querySelector('#dss [data-act="dse-edit"]')`, "the system and Edit");
        await click('#dss [data-act="dse-edit"]');
        await page.until(`${view}.dataset.edit === "on"`, "editing");
        await click('#dse-bar [data-act="dse-add"]');
        await page.until(`!!document.getElementById("dse-add") && document.activeElement === ${field("dse:add:group")}`, "the Add form");
        await typeIn("dse:add:group", "color");
        await typeIn("dse:add:name", "accent");
        await typeIn("dse:add:v:default", "#ff8800");
        await click('#dse-add [data-ui-key="dse:add:also:dark"]');
        await page.until(`!!${field("dse:add:v:dark")}`, "dark's value field");
        expect(await page.eval(`${field("dse:add:v:default")}.value`)).toBe("#ff8800"); // (kept through the redraw)
        await typeIn("dse:add:v:dark", "#0088ff");
        // a name taken first: said, nothing added
        await typeIn("dse:add:name", "brand");
        await click('#dse-add [data-act="dse-add-ok"]');
        await page.until(`!document.querySelector("#dse-add .dse-add-err").hidden`, "the name taken");
        expect(await page.eval(`document.querySelector("#dse-add .dse-add-err").textContent`)).toBe(await tr(page, "design.sys.edit.why.taken", { name: "color.brand" }));
        await typeIn("dse:add:name", "accent");
        await page.key("Enter", "Enter", 13, "\r");
        await page.until(`!document.getElementById("dse-add") && !!${row("color.accent")} && ${swatch("color.accent")} === "rgb(255, 136, 0)"`, "the new token");
        expect(await page.eval(`[${row("color.accent")}.classList.contains("dse-changed"), ${row("color.accent")}.querySelector(".dse-chip").textContent, document.activeElement === ${field("dse:default|+1")}]`)).toEqual([true, await tr(page, "design.sys.edit.added"), true]);
        // a rename (Enter applies it)
        await click('#dss [data-act="dse-rename"][data-id="color.brand"]');
        await page.until(`document.activeElement === ${field("dse:ren:color.brand")}`, "the rename field");
        await page.send("Input.insertText", { text: "color.primary" });
        await page.key("Enter", "Enter", 13, "\r");
        await page.until(`!!${row("color.primary")} && !${row("color.brand")}`, "renamed");
        expect(await page.eval(`[${row("color.primary")}.querySelector(".dss-var").textContent, ${row("color.primary")}.querySelector(".dse-chip").textContent, ${swatch("color.primary")}]`))
          .toEqual(["--color-primary", await tr(page, "design.sys.edit.was", { name: "color.brand" }), "rgb(26, 115, 232)"]);
        // a token others refer to is not removed (the bar says by whom); another is, struck until saved; Undo brings it back
        await click('#dss [data-act="dse-remove"][data-id="color.ink"]');
        await page.until(`!!document.querySelector("#dse-bar .dse-note")`, "the note");
        expect(await page.eval(`[document.querySelector("#dse-bar .dse-note").textContent, ${row("color.ink")}.classList.contains("dse-removed")]`)).toEqual([await tr(page, "design.sys.edit.usedBy", { name: "color.ink", list: "color.text, shadow.card" }), false]);
        await click('#dss [data-act="dse-remove"][data-id="space.l"]');
        await page.until(`${row("space.l")}.classList.contains("dse-removed") && !document.querySelector("#dse-bar .dse-note")`, "removed");
        await click('#dse-bar [data-act="dse-undo"]');
        await page.until(`!${row("space.l")}.classList.contains("dse-removed")`, "Undo");
        await click('#dss [data-act="dse-remove"][data-id="space.l"]');
        await page.until(`${row("space.l")}.classList.contains("dse-removed") && document.querySelector("#dse-bar .dse-status").textContent === ${JSON.stringify(await tr(page, "design.sys.edit.count", { count: 4 }))}`, "four changes");
        // dark: the new token's own value
        await page.eval(`document.querySelector('#dss [data-ui-key="dss-mode:dark"]').click()`);
        await page.until(`${view}.dataset.mode === "dark" && ${swatch("color.accent")} === "rgb(0, 136, 255)"`, "dark's own value");
        // 390 px: the form and the rows fit
        await click('#dse-bar [data-act="dse-add"]');
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`window.innerWidth === 390 && document.getElementById("sidebar").inert && ${view} && ${view}.clientWidth <= 390 && !!document.getElementById("dse-add")`, "390 px");
        expect(await page.eval(`(() => { const v = ${view};
          const wide = [...v.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > 391).map((n) => n.className);
          return [document.documentElement.scrollWidth <= 390, v.scrollWidth <= v.clientWidth, wide]; })()`)).toEqual([true, true, []]);
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        await page.until(`window.innerWidth > 900 && !document.getElementById("sidebar").inert && ${view}.dataset.edit === "on"`, "back to the desktop width");
        await click('#dse-add [data-act="dse-add-cancel"]');
        // Save: the files
        await page.eval(`document.querySelector('#dse-bar [data-act="dse-save"]').click()`);
        await page.until(`!!dsn.sysState && dsn.sysState.system.tokens.some((t) => t.name === "color.primary") && !document.querySelector('#dss .dse-chip')`, "saved");
        const doc = JSON.parse(readFileSync(join(dir, "tokens.json"), "utf8")), dk = JSON.parse(readFileSync(join(dir, "tokens.dark.json"), "utf8"));
        expect([Object.keys(doc.color), doc.color.accent, doc.color.primary, doc.space, dk.color.accent]).toEqual([["$type", "ink", "paper", "text", "primary", "accent"], { $value: "#ff8800" }, { $value: "#1a73e8" }, { $type: "dimension", s: { $value: "8px" } }, { $value: "#0088ff" }]);
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        rmSync(hadPi ? dir : join(root, ".pi"), { recursive: true, force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
] satisfies E2EStep[];
