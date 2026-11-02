// Stage 4.7c (D220): host-mode projects (public/app.d/host-mode.js) in Chrome on the fragment server. Settings >
// Projects shows the seeded project's sandbox line ("Runs in the sandbox") and, while the host-projects switch is off, no
// button; turned on from the page, the rows come again with the button (the switch's event), which asks first: the dialog names the project and its folder and warns about --auth off;
// OK turns the sandbox off (the row says the tools run on this computer, the button turns it back on, the focus stays
// on it; Stage 4.7g: the topbar's project chip carries the shield with a slash and says so, and the folder picker
// says a folder that is not a project yet would be added without a sandbox — not the project's own folder), and a
// second click turns it on again at once (the chip loses its mark). No command runs on the host here (tests/host-mode.test.ts does
// that with a temporary HOME). The module leaves the project sandboxed and turns the switch off again.
import { expect } from "bun:test";
import { freshSession, postFromPage, tr, type E2EStep } from "../helpers/e2e.ts";

const row = `document.querySelector('#sp-list .sp-row')`;
const line = `${row}?.querySelector(".sp-sandbox")`;
const btn = `${row}?.querySelector('[data-act="sandbox"]')`;

export default [
  {
    name: "host-mode (Stage 4.7c): the row's sandbox line; switch on: the dialog, then off on this computer, then on again",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(`location.hash = "#settings/projects"`);
      await page.until(`!!${line}`, "the project's sandbox line");
      // the switch off: the line only (nothing to offer)
      expect(await page.eval(`[${line}.className, ${line}.textContent, !!${btn}]`)).toEqual(["sp-sandbox ok", await tr(page, "hm.line.sandbox"), false]);
      expect(await postFromPage(page, "/api/extensions", { id: "host-projects", on: true })).toBe(200);
      try {
        await page.until(`!!${btn}`, "the button, once the switch's event came (the rows again)");
        expect(await page.eval(`${btn}.getAttribute("aria-label")`)).toBe(await tr(page, "hm.turnOff"));
        await page.eval(`${btn}.click()`);
        await page.until(`!document.getElementById("confirm").hidden`, "the confirmation");
        const name = await page.eval<string>(`projectLabel((spRows || projects)[0])`);
        const path = await page.eval<string>(`(spRows || projects)[0].path`);
        expect(await page.eval(`[document.getElementById("cf-title").textContent, document.querySelector("#cf-body .hm-path").textContent, document.getElementById("cf-body").textContent.includes(PiaynI18n.t("hm.confirmAuth")), document.getElementById("cf-ok").textContent]`))
          .toEqual([await tr(page, "hm.confirmTitle", { name }), path, true, await tr(page, "hm.confirmOk")]);
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`${line}?.classList.contains("host") && document.activeElement === ${btn}`, "the row on this computer, the focus on its button");
        expect(await page.eval(`[${line}.textContent, ${btn}.getAttribute("aria-label")]`)).toEqual([await tr(page, "hm.line.host"), await tr(page, "hm.turnOn")]);
        // (Stage 4.7g) the topbar's project chip says it too: the shield with a slash, its label
        await page.until(`!!document.querySelector("#proj-chip.host .hm-chip")`, "the chip's mark");
        expect(await page.eval(`document.getElementById("proj-chip").getAttribute("aria-label").endsWith(PiaynI18n.t("hm.line.host"))`)).toBe(true);
        // (Stage 4.7g) the folder picker: a folder that is not a project yet would start without a sandbox
        await page.eval(`openPicker("add"); pickerGo(${JSON.stringify(path.replace(/\/[^/]+$/, ""))})`);
        await page.until(`pk && pk.listing && !pk.listing.projectId && !!document.querySelector("#pk-sel-why .hm-pk-note")`, "the picker's note on a folder that is not a project");
        expect(await page.eval(`document.querySelector("#pk-sel-why .hm-pk-note").textContent`)).toBe(await tr(page, "hm.pickerNote"));
        await page.eval(`pickerGo(${JSON.stringify(path)})`); // the project's own folder: no note
        await page.until(`pk && pk.listing && pk.listing.projectId && !document.querySelector("#pk-sel-why .hm-pk-note")`, "no note on a project's folder");
        await page.eval(`closePicker()`);
        await page.until(`document.getElementById("picker").hidden`, "the picker closed");
        // on again: no dialog
        await page.eval(`${btn}.click()`);
        await page.until(`${line}?.classList.contains("ok")`, "the row sandboxed again");
        expect(await page.eval(`document.getElementById("confirm").hidden`)).toBe(true);
        await page.until(`!document.querySelector("#proj-chip .hm-chip") && !document.getElementById("proj-chip").classList.contains("host")`, "the chip without the mark");
      } finally {
        await postFromPage(page, `/api/projects/${await page.eval<string>(`(spRows || projects)[0].id`)}/sandbox`, { sandbox: true });
        await postFromPage(page, "/api/extensions", { id: "host-projects", on: null });
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
