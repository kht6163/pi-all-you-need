// Stage 8.1d (D415): the first React island in the real page. The bundle (web/main.tsx, track B's build) runs after
// app.js, fills window.PiaynBridge; since Stage 8.7g (D426) the settings dialog is React (island "settings") and
// Settings > General's pane draws the about card in its #sg-about-card; it shows GET /api/version's rows there with the vanilla card's ids, classes and ARIA, and a language switch redraws it
// through useT.
import { expect } from "bun:test";
import { freshSession, tr, type E2EStep } from "../helpers/e2e.ts";

const CARD = `(() => {
  const s = document.getElementById("sg-about-card"), h = document.getElementById("sg-about-h"), m = document.getElementById("sg-about-msg");
  return { labelled: s.getAttribute("aria-labelledby"), kids: [...s.children].map((n) => n.tagName + "#" + n.id + "." + n.className),
    h: h.textContent, rows: [...document.querySelectorAll("#sg-about > *")].map((n) => n.tagName + ":" + n.textContent),
    msg: [m.getAttribute("role"), m.hidden], islands: !!document.querySelector("#settings .st-panel") }; // (Stage 8.9f, D438: the dialog is a part, no islands)
})()`;

export default [
  {
    name: "about card: React draws Settings > General > About from /api/version (Stage 8.1d)",
    run: async (ctx) => {
      const { page } = ctx;
      await freshSession(ctx); // a fresh load of the app (an earlier module may leave about:blank)
      const v = await page.eval<{ version: string; commit?: string; bun: string; install: string }>(`fetch("/api/version").then((r) => r.json())`);
      await page.eval(`location.hash = "#settings/general"`);
      await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-general").hidden && document.querySelectorAll("#sg-about dd").length === 4 && !!document.getElementById("sg-update")`, "Settings > General with the about rows and the update block");
      const commit = v.commit ?? await tr(page, "about.noCommit");
      expect(await page.eval(CARD)).toEqual({
        labelled: "sg-about-h", kids: ["H3#sg-about-h.card-title", "DL#sg-about.about-list", "P#sg-about-msg.pv-meta error", "DIV#sg-update.sg-update"], // (Stage 10.9o: the update block)
        h: await tr(page, "settings.about"),
        rows: [`DT:${await tr(page, "about.version")}`, `DD:${v.version}`, `DT:${await tr(page, "about.commit")}`, `DD:${commit}`, `DT:${await tr(page, "about.install")}`, `DD:${await tr(page, `about.install.${v.install}`)}` /* (Stage 10.9o, D551: how it was installed) */, `DT:${await tr(page, "about.bun")}`, `DD:${v.bun}`],
        msg: ["status", true], islands: true,
      });
      // a language switch: React redraws the title (no relocalize handler)
      const lang = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        await page.eval(`PiaynI18n.setLocale("ja", { persist: false })`);
        await page.until(`PiaynI18n.locale() === "ja" && document.getElementById("sg-about-h").textContent === PiaynI18n.t("settings.about")`, "the title in Japanese");
      } finally { await page.eval(`PiaynI18n.setLocale(${JSON.stringify(lang)}, { persist: false })`); }
      await page.until(`PiaynI18n.locale() === ${JSON.stringify(lang)} && document.getElementById("sg-about-h").textContent === PiaynI18n.t("settings.about")`, "the title back");
      // (Stage 8.2a, D417) a React settings tab: empty until it first shows, then its lazy chunk draws the pane (CSP: an
      // own-origin module chunk) — Settings > LSP, no server used yet
      expect(await page.eval(`[document.getElementById("st-lsp").childElementCount, !!document.querySelector("#settings .st-panel")]`)).toEqual([0, true]);
      await page.eval(`document.getElementById("st-tab-lsp").click()`);
      await page.until(`location.hash === "#settings/lsp" && !document.getElementById("st-lsp").hidden && document.getElementById("slsp-list")?.textContent === PiaynI18n.t("lsp.empty")`, "Settings > LSP drawn by its chunk");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
