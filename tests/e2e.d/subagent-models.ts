// Stage 3.4r (D111): Settings > Models' card "Subagent and team member models" (public/app.d/subagent-models.js) in
// Chrome: the card appended to the Models tab (no pin banner: the fragment server has no --model), the stub model's
// checkbox clicked on (saved: GET /api/settings/subagent-models lists it, the summary names it), still checked after
// settings is closed and opened again (a fresh load), then clicked off (the list empty again: the server's default, so
// the later modules see none), and at 390 px the card (a long unbroken key included) fits with no sideways page scroll.
// No refused request from the page (a 4xx would be a console error).
import { expect } from "bun:test";
import { freshSession, tr, type E2EStep } from "../helpers/e2e.ts";

const BOX = `document.querySelector('#sml-list input[name="sml-model"][value="piayn-stub/stub"]')`;
const listed = `fetch("/api/settings/subagent-models").then((r) => r.json()).then((j) => JSON.stringify(j.subagentModels))`;

export default [
  {
    name: "subagent models (Stage 3.4r): the Models card, a model allowed and kept across a reload, allowed no more",
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const openModels = async () => {
        await page.eval(`document.getElementById("settings-btn").click()`);
        await page.until(`!document.getElementById("settings").hidden`, "settings open");
        await page.eval(`document.getElementById("st-tab-models").click()`);
        await page.until(`location.hash === "#settings/models" && !document.getElementById("st-models").hidden && !!${BOX}`, "the Models tab with the card's rows");
      };
      await openModels();
      // the card sits in the Models tab's column, after the built-in cards; no pin here
      expect(await page.eval(`(() => { const c = document.getElementById("sml-card"); return [c.parentElement.matches("#st-models .pv-col"), c.previousElementSibling && c.previousElementSibling.classList.contains("card"), document.getElementById("sml-pin").hidden, document.getElementById("sml-h").textContent]; })()`))
        .toEqual([true, true, true, await tr(page, "sml.title")]);
      expect(await page.eval(`document.getElementById("sml-sum").textContent`)).toBe(await tr(page, "sml.none"));
      expect(await page.eval(`${BOX}.checked`)).toBe(false);
      // allow it: shown at once, saved, the summary names it
      await page.eval(`${BOX}.click()`);
      await page.until(`${BOX}.checked && ${BOX}.closest("label").classList.contains("selected")`, "checked at once");
      for (let end = Date.now() + 5000; Date.now() < end && (await page.eval(listed)) !== '["piayn-stub/stub"]';) await Bun.sleep(20);
      expect(await page.eval(listed)).toBe('["piayn-stub/stub"]');
      await page.until(`document.getElementById("sml-sum").textContent === PiaynI18n.t("sml.some", { count: 1, names: "stub" })`, "the summary names it");
      // close settings and open it again: a fresh load keeps it checked
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "settings closed");
      await openModels();
      await page.until(`${BOX}.checked`, "still allowed after a reload");
      expect(await page.eval(`document.querySelectorAll("#sml-card").length`)).toBe(1); // built once
      // allowed no more (back to the server's default)
      await page.eval(`${BOX}.click()`);
      await page.until(`!${BOX}.checked`, "unchecked at once");
      for (let end = Date.now() + 5000; Date.now() < end && (await page.eval(listed)) !== "[]";) await Bun.sleep(20);
      expect(await page.eval(listed)).toBe("[]");
      await page.until(`document.getElementById("sml-sum").textContent === PiaynI18n.t("sml.none")`, "the summary: none");
      // a phone (390 px): the card fits, a long provider/modelId key in its rows included, no sideways page scroll
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && !!${BOX}`, "390 px, the card's rows");
        // a long key with no break in it, drawn as a "gone" row (page-only: the server's list is not touched)
        await page.eval(`smlState = { ...smlState, list: ["piayn-stub/" + "x".repeat(200)] }; smlRender()`);
        await page.until(`document.querySelectorAll("#sml-list .tag.warn").length === 1`, "the long gone row drawn");
        expect(await page.eval(`(() => { const c = document.getElementById("sml-card"), r = c.getBoundingClientRect(); const inside = [c, ...c.querySelectorAll("*")].every((n) => { const b = n.getBoundingClientRect(); return b.width === 0 || (b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && (n.clientWidth === 0 || n.scrollWidth <= n.clientWidth + 1)); }); return [document.documentElement.scrollWidth <= innerWidth, r.width > 0, r.left >= 0, r.right <= innerWidth, inside]; })()`))
          .toEqual([true, true, true, true, true]);
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        await page.eval(`smlState = { ...smlState, list: [] }; smlRender()`);
      }
      await page.until(`innerWidth > 899`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed again");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
