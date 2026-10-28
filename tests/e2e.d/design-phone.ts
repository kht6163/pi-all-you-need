// Stage 4.0b (D189): design mode's canvas on a 390 px phone with touch (public/app.d/design.js). The canvas covers the
// chat (the whole screen; its ← and Chat go back), the size seg offers phone, tablet and fit (no desktop) with fit first,
// the panel is a bottom sheet whose tab opens it, Chat closes the canvas while the header's Design pill keeps the design
// and opens it again, Back closes it, and its touch targets are 44 px. The page is made with POST …/design/open {path}
// from a file in the new session's project (removed at the end); the emulation and the switch go back in any case.
import { expect } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`design-phone: no project folder for session ${sid}`);
  return proj.path;
}

const shown = `(!!document.getElementById("design") && !document.getElementById("design").hidden)`;
const hidden = `(!document.getElementById("design") || document.getElementById("design").hidden)`;
const frame = `document.querySelector("#design iframe.dsn-frame")`;

export default [
  {
    name: "design-phone (Stage 4.0b): at 390 px the canvas covers the chat, fits the frame, keeps its design through Chat and the pill, Back closes it, 44 px targets",
    timeout: 40000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const file = join(await projectOf(ctx, sid), "phone-page.html");
      writeFileSync(file, `<!doctype html><title>phone page</title><body><h1 data-pid="t">Hello</h1></body>`);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && matchMedia("(pointer: coarse)").matches`, "390 px with touch");
        await page.eval(`App.design.open({ path: ${JSON.stringify(file)} }, ${JSON.stringify(sid)})`);
        await page.until(`${shown} && ${frame} && ${layers(1)}`, "the canvas");
        // over the whole screen: the chat's composer is under it
        expect(await page.eval(`(() => { const r = document.getElementById("design").getBoundingClientRect(), s = document.getElementById("send").getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), document.getElementById("design").contains(document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2))]; })()`))
          .toEqual([0, 0, 390, 844, true]);
        // the size seg: phone, tablet, fit (fit chosen), the frame the board's size
        expect(await page.eval(`[...document.querySelectorAll('#design [data-ui-key^="dsn-size:"]')].map((b) => b.dataset.value + (b.getAttribute("aria-checked") === "true" ? "*" : ""))`)).toEqual(["phone", "tablet", "fit*"]);
        await page.until(`${frame}.getAttribute("width") === String(document.getElementById("dsn-board").clientWidth - 32)`, "fit: the board's width");
        // phone: 390 wide in a board under 390: scaled down
        await page.eval(`document.querySelector('#design [data-ui-key="dsn-size:phone"]').click()`);
        await page.until(`${frame}.getAttribute("width") === "390" && Number(${frame}.dataset.scale) < 100 && !document.getElementById("dsn-scale").hidden`, "the phone frame scaled");
        expect(await page.eval(`(() => { const r = ${frame}.getBoundingClientRect(); return r.left >= 0 && r.right <= 390; })()`)).toBe(true);
        // the sheet: folded, a tab opens it
        expect(await page.eval(`document.getElementById("design").dataset.sheet`)).toBe("closed");
        await page.eval(`document.querySelector('#design [data-act="tab-info"]').click()`);
        await page.until(`document.getElementById("design").dataset.sheet === "open" && document.querySelector("#design .dsn-info dl")`, "the sheet open");
        // 44 px: the back button, Chat, the tab, the handle at least 28
        const t = await page.eval<number[]>(`[".dsn-back", ".dsn-chat", ".dsn-tab"].map((s) => Math.round(document.querySelector("#design " + s).getBoundingClientRect().height))`);
        expect(t.filter((h) => h < 44)).toEqual([]);
        // Chat: back to the chat; the pill keeps the design and opens it again
        await page.eval(`document.querySelector("#design .dsn-chat").click()`);
        await page.until(`${hidden} && ${layers(0)} && !document.getElementById("design-btn").hidden`, "the chat with the pill");
        await page.eval(`document.getElementById("design-btn").click()`);
        await page.until(`${shown} && ${frame} && new URL(${frame}.src).pathname.endsWith("/h-phone-page/v/1/page") && ${layers(1)}`, "the same design again");
        await page.eval(`history.back()`);
        await page.until(`${hidden} && ${layers(0)}`, "Back closed it");
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design-phone (Stage 4.0d): the sheet's Versions tab, and compare one over the other (Q8)",
    timeout: 40000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const file = join(await projectOf(ctx, sid), "phone-vers.html");
      writeFileSync(file, `<!doctype html><h1 data-pid="t">One</h1>`);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        expect(await postFromPage(page, `/api/sessions/${sid}/design/open`, { path: file })).toBe(200);
        writeFileSync(file, `<!doctype html><h1 data-pid="t">Two</h1>`);
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390`, "390 px");
        await page.eval(`App.design.open({ path: ${JSON.stringify(file)} })`);
        await page.until(`${shown} && ${frame} && ${frame}.src.endsWith("/v/2/page")`, "v2 in the canvas");
        // the version row is the sheet's tab here
        expect(await page.eval(`document.querySelector("#design .dsn-versions").hidden`)).toBe(true);
        await page.eval(`document.querySelector('#design [data-act="tab-versions"]').click()`);
        await page.until(`document.querySelectorAll("#design .dsn-side .dsn-ver").length === 2`, "the Versions tab");
        await page.eval(`document.querySelector("#design .dsn-cmp-btn").click()`);
        await page.until(`document.querySelectorAll("#design .dsn-cmp-cell").length === 2 && ${layers(2)}`, "the compare");
        const [a, b] = await page.eval<{ top: number; bottom: number; left: number }[]>(`[...document.querySelectorAll("#design .dsn-cmp-cell")].map((c) => { const r = c.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left }; })`);
        expect([b!.top >= a!.bottom - 1, Math.abs(a!.left - b!.left) < 2]).toEqual([true, true]);
        await page.eval(`history.back()`);
        await page.until(`!document.querySelector("#design .dsn-cmp") && ${shown} && ${layers(1)}`, "Back left the compare");
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
] satisfies E2EStep[];
