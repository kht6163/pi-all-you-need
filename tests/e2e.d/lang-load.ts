// Stage 5.7t2 / 5.7t3 (D309): the page carries one dictionary, the server's pick by the piayn-lang cookie (else
// Accept-Language: this Chrome's is ko). A pick in Settings > General fetches another one and switches when it has come
// (localStorage and the cookie say it); a reload then carries that one only. A saved choice the page did not come with
// (localStorage ja, the cookie ko) is fetched before the app shows: when #app is shown the language is already ja (boot
// waits for I18N.ready()). The module puts ko back (saved, the cookie too) for the modules after it.
// (Stage 8.8n, D432) With the web build the page's dictionary is its language's first part (dict-<l>-<hash>.js); the
// rest comes when the page is idle (once), and a pick fetches both parts of another language.
// (Stage 5.8e) Chrome fetches the web app manifest after every load. A reload within that fetch cut it, and Chrome then
// logged "Manifest: Line: 1, column: 1, Syntax error." (twice in full runs: the fragment server stalled between the
// fetch and this step's reload): each reload here waits for the fetch of the page it leaves first (manifestFetched),
// and so does the step's end (the next module's freshSession leaves the page). The second reload is made with that
// fetch held back: the page stays until it is let go.
import { expect } from "bun:test";
import { holdRequests, type Hold, type Page } from "../helpers/browser.ts";
import { freshSession, leave, manifestFetched, setValue, type E2EStep } from "../helpers/e2e.ts";
import { steady } from "../helpers/poll.ts";

const DICTS = `Object.keys(window.PiaynLocales || {}).sort().join()`;
const COOKIE = `(document.cookie.split("; ").find((c) => c.startsWith("piayn-lang=")) || "").slice(11)`;
/** The page's own dictionary scripts (the runtime's fetched parts have no defer). */
const TAGS = `[...document.querySelectorAll('script[defer][src*="/assets/web/dict-"]')].length`;
/** The rest scripts fetched, by language. */
const RESTS = `[...document.querySelectorAll('script[src*="/assets/web/dict-"][src*="-rest-"]')].map((s) => s.src.split("/dict-")[1].split("-rest-")[0]).sort().join()`;
const PICK = (l: string) => setValue("#lang-select", l, { events: ["change"] });
/** (Stage 9.1f, D442) Settings > General shown (its pane, the picker, is a lazy chunk drawn when the tab first shows). */
async function general(page: Page): Promise<void> {
  await page.eval(`__piayn.openSettings("general")`);
  await page.until(`!document.getElementById("st-general").hidden && !!document.getElementById("lang-select")`, "Settings > General");
}
/** Settings closed (Back through its entry), before a reload. */
async function shut(page: Page): Promise<void> {
  await page.eval(`__piayn.closeSettings()`);
  await page.until(`document.getElementById("settings").hidden && !location.hash.startsWith("#settings")`, "settings closed");
}
const LOADED = `!window.__e2eLangStale && document.readyState === "complete" && !document.getElementById("app").hidden && window.PiaynLib`;
/** A reload once the manifest fetch of the page it leaves is done (Stage 5.8e; since 5.9b the shared leave()). */
const reload = (page: Page) => leave(page);

export default [
  {
    name: "lang-load (Stage 5.7t3, D309): the page carries the cookie's dictionary only; a pick fetches another, the cookie follows, a reload carries it alone; a saved choice the page lacks is there before the app shows",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      expect(await page.eval<[string, string, number, string]>(`[${DICTS}, ${COOKIE}, ${TAGS}, document.documentElement.lang]`)).toEqual(["ko", "ko", 1, "ko"]);
      // (Stage 8.8n) the rest of ko once (the idle load and rest() share it)
      await page.eval(`window.PiaynI18n.rest().then((ok) => { window.__e2eRest = ok; })`);
      await page.until(`window.__e2eRest === true`, "ko's rest");
      expect(await page.eval<string>(RESTS)).toBe("ko");
      let watch: string | undefined, held: Hold | undefined;
      try {
        // a pick: en is fetched, then the switch
        await general(page);
        await page.eval(PICK("en"));
        await page.until(`document.documentElement.lang === "en" && document.getElementById("st-title").textContent === "Settings"`, "English after its dictionary came");
        expect(await page.eval<[string, string, string, string]>(`[${DICTS}, ${COOKIE}, localStorage.getItem("piayn-lang"), ${RESTS}]`)).toEqual(["en,ko", "en", "en", "en,ko"]);
        await shut(page);
        // a reload: the page carries en only (the new page's manifest fetch held back, for the second reload; this
        // page's is done before the hold)
        await manifestFetched(page);
        held = await holdRequests(page, "*/manifest.webmanifest");
        await page.eval(`window.__e2eLangStale = true`);
        await reload(page);
        await page.until(LOADED, "the app after the reload");
        expect(await page.eval<[string, number, string, string]>(`[${DICTS}, ${TAGS}, document.documentElement.lang, document.querySelector("#new span").textContent]`)).toEqual(["en", 1, "en", "New session"]);
        // a saved choice the page did not come with: ja saved, the cookie ko; the app shows in ja, never before
        watch = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `new MutationObserver((ms) => { for (const m of ms) if (m.target.id === "app" && !m.target.hidden && window.__e2eLangShown === undefined) window.__e2eLangShown = document.documentElement.lang; }).observe(document, { subtree: true, attributes: true, attributeFilter: ["hidden"] });` })).identifier;
        await page.eval(`localStorage.setItem("piayn-lang", "ja"); document.cookie = "piayn-lang=ko; Path=/; SameSite=Lax"; window.__e2eLangStale = true`);
        // (Stage 5.8e) the reload waits for this page's manifest fetch: held back, the page stays
        await held.paused();
        const going = reload(page);
        going.catch(() => {}); // (awaited below; when the check fails first, the step's end refuses its late reload)
        expect(await steady("the page while its manifest fetch is held back", () => page.eval<boolean>(`window.__e2eLangStale === true`), 300)).toBe(true);
        await held.release();
        await going;
        await page.until(LOADED, "the app after the second reload");
        expect(await page.eval<[string, string, string, string]>(`[window.__e2eLangShown, document.documentElement.lang, ${DICTS}, ${COOKIE}]`)).toEqual(["ja", "ja", "ja,ko", "ja"]);
      } finally {
        await held?.release(Math.max(1, held.ids.length), 500).catch(() => {});
        if (watch) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: watch });
        // ko again, saved (the modules after this one start in ko)
        await general(page);
        await page.eval(PICK("ko"));
        await page.until(`document.documentElement.lang === "ko"`, "Korean again");
        await shut(page);
      }
      expect(await page.eval<[string, string]>(`[${COOKIE}, localStorage.getItem("piayn-lang")]`)).toEqual(["ko", "ko"]);
      await manifestFetched(page); // (Stage 5.8e) the next module's freshSession leaves this page
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
