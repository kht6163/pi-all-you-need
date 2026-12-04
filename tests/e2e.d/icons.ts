// Stage 8.8h (D430): the icons' sprite is a file. The page preloads /assets/icons.<hash>.svg (#icons) and has no inline
// sprite; every icon on the page (the static markup's, React's, lib icon()'s) is <use href="<that URL>#i-x">. In Chrome
// the icons are drawn: their <use> has a box (> 0, the symbol came from the file) and every id named is a symbol of the
// served file. The CSP is unchanged (same origin): a violation would fail the file's "no console errors".
import { expect } from "bun:test";
import { freshSession, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

export default [
  {
    name: "icons (Stage 8.8h, D430): the sprite is the preloaded file; the shown icons are drawn (a box > 0) and each id is in it",
    timeout: 30_000,
    async run(ctx: E2ECtx) {
      const { page } = ctx;
      await freshSession(ctx);
      const url = await page.eval<string>(`document.getElementById("icons")?.getAttribute("href") ?? ""`);
      expect(url).toMatch(/^\/assets\/icons\.[0-9a-f]{12}\.svg$/);
      expect(await page.eval(`[document.querySelectorAll("symbol").length, !!document.querySelector("svg.sprite"), document.getElementById("icons").rel, document.getElementById("icons").getAttribute("as")]`)).toEqual([0, false, "preload", "image"]);
      // the shown icons (the sidebar's New session, the settings button, ...): drawn from the file
      const shown = `[...document.querySelectorAll("svg.i > use")].filter((u) => { const r = u.parentElement.getBoundingClientRect(); return r.width > 0 && r.height > 0; })`;
      await page.until(`${shown}.length > 3 && ${shown}.every((u) => { const b = u.getBBox(); return b.width > 0 && b.height > 0; })`, "the shown icons drawn");
      const [n, hrefs, newBtn] = await page.eval<[number, string[], number[]]>(`(() => { const s = ${shown}, b = document.querySelector("#new svg.i > use").getBBox();
        return [s.length, [...new Set([...document.querySelectorAll("use")].map((u) => u.getAttribute("href")))], [b.width, b.height]]; })()`);
      expect([n > 3, newBtn.every((x) => x > 0)]).toEqual([true, true]);
      // every <use> on the page names the file, and a symbol of it
      const sprite = await page.eval<string>(`fetch(${JSON.stringify(url)}).then((r) => r.text())`);
      const ids = new Set([...sprite.matchAll(/<symbol id="([a-z0-9-]+)"/g)].map((m) => m[1]!));
      expect(hrefs.filter((h) => !h.startsWith(`${url}#`) || !ids.has(h.slice(url.length + 1)))).toEqual([]);
      expect(hrefs.length).toBeGreaterThan(5);
    },
  },
] satisfies E2EStep[];
