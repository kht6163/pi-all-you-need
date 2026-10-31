// Stage 4.2d (D201): the design canvas's System view (public/app.d/design-system.js). A design system written into the
// new session's project (.pi/design/tokens.json, tokens.dark.json, guidelines.md) shows as the design picker's first row
// "Design system"; choosing it puts the view in the board's place (no frame, no panel): its sections with their counts,
// a swatch colored by the view's own sheet under the app's CSP, an alias and "same as default", the contrast badge, the
// problems, the guidelines as plain text; the mode seg switches the values; choosing the design brings its frame back,
// /design-open system and the pill open the view again; at 390 px nothing overflows sideways. The files and the switch go
// back in any case.
import { expect } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, submit, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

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
] satisfies E2EStep[];
