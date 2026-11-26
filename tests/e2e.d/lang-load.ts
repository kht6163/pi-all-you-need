// Stage 5.7t2 / 5.7t3 (D309): the page carries one dictionary, the server's pick by the piayn-lang cookie (else
// Accept-Language: this Chrome's is ko). A pick in Settings > General fetches another one and switches when it has come
// (localStorage and the cookie say it); a reload then carries that one only. A saved choice the page did not come with
// (localStorage ja, the cookie ko) is fetched before the app shows: when #app is shown the language is already ja (boot
// waits for I18N.ready()). The module puts ko back (saved, the cookie too) for the modules after it.
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

const DICTS = `Object.keys(window.PiaynLocales || {}).sort().join()`;
const COOKIE = `(document.cookie.split("; ").find((c) => c.startsWith("piayn-lang=")) || "").slice(11)`;
const TAGS = `[...document.querySelectorAll('script[src*="/assets/i18n/"]')].length`;
const PICK = (l: string) => `(() => { const s = document.getElementById("lang-select"); s.value = ${JSON.stringify(l)}; s.dispatchEvent(new Event("change")); })()`;
const LOADED = `!window.__e2eLangStale && document.readyState === "complete" && !document.getElementById("app").hidden && window.PiaynLib`;

export default [
  {
    name: "lang-load (Stage 5.7t3, D309): the page carries the cookie's dictionary only; a pick fetches another, the cookie follows, a reload carries it alone; a saved choice the page lacks is there before the app shows",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      expect(await page.eval<[string, string, number, string]>(`[${DICTS}, ${COOKIE}, ${TAGS}, document.documentElement.lang]`)).toEqual(["ko", "ko", 1, "ko"]);
      let watch: string | undefined;
      try {
        // a pick: en is fetched, then the switch
        await page.eval(PICK("en"));
        await page.until(`document.documentElement.lang === "en" && document.getElementById("st-title").textContent === "Settings"`, "English after its dictionary came");
        expect(await page.eval<[string, string, string]>(`[${DICTS}, ${COOKIE}, localStorage.getItem("piayn-lang")]`)).toEqual(["en,ko", "en", "en"]);
        // a reload: the page carries en only
        await page.eval(`window.__e2eLangStale = true`);
        await page.send("Page.reload", {});
        await page.until(LOADED, "the app after the reload");
        expect(await page.eval<[string, number, string, string]>(`[${DICTS}, ${TAGS}, document.documentElement.lang, document.querySelector("#new span").textContent]`)).toEqual(["en", 1, "en", "New session"]);
        // a saved choice the page did not come with: ja saved, the cookie ko; the app shows in ja, never before
        watch = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `new MutationObserver((ms) => { for (const m of ms) if (m.target.id === "app" && !m.target.hidden && window.__e2eLangShown === undefined) window.__e2eLangShown = document.documentElement.lang; }).observe(document, { subtree: true, attributes: true, attributeFilter: ["hidden"] });` })).identifier;
        await page.eval(`localStorage.setItem("piayn-lang", "ja"); document.cookie = "piayn-lang=ko; Path=/; SameSite=Lax"; window.__e2eLangStale = true`);
        await page.send("Page.reload", {});
        await page.until(LOADED, "the app after the second reload");
        expect(await page.eval<[string, string, string, string]>(`[window.__e2eLangShown, document.documentElement.lang, ${DICTS}, ${COOKIE}]`)).toEqual(["ja", "ja", "ja,ko", "ja"]);
      } finally {
        if (watch) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: watch });
        // ko again, saved (the modules after this one start in ko)
        await page.eval(PICK("ko"));
        await page.until(`document.documentElement.lang === "ko"`, "Korean again");
      }
      expect(await page.eval<[string, string]>(`[${COOKIE}, localStorage.getItem("piayn-lang")]`)).toEqual(["ko", "ko"]);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
