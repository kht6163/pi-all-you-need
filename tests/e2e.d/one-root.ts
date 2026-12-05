// Stage 8.9i (D438; design 8.9 S1 §5.3): the page is one React root. After a load with an empty session the only React
// container (a node createRoot marked: a "__reactContainer$…" key) is #root — the frame's hosts, the sheets in the body
// and #layers are portals of it, not roots; a log card's small root (web/core/dom-root.ts) comes only with such a card.
// The settings dialog drawn: still one. window.PiaynBridge is the test window's { provided } alone (web/core/bridge.ts and
// its islands, mount and stores went in Stage 8.9i). The source side: tests/lint-web-roots.test.ts.
import { expect } from "bun:test";
import { freshSession, leave, type E2EStep } from "../helpers/e2e.ts";

/** The ids (or tag names) of the nodes React made a root of, in document order (the body's subtree). */
const ROOTS = `[...document.querySelectorAll("*")].filter((n) => Object.keys(n).some((k) => k.startsWith("__reactContainer$"))).map((n) => n.id || n.tagName.toLowerCase())`;

export default [
  {
    name: "one-root (Stage 8.9i): one React root (#root) after a load and with the settings dialog open; window.PiaynBridge is { provided } only",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await leave(page);
      await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && !!window.__piayn`, "the app after the reload");
      expect(await page.eval<string[]>(ROOTS)).toEqual(["root"]);
      expect(await page.eval<unknown>(`[Object.keys(window.PiaynBridge), typeof window.PiaynBridge.provided.extensions]`)).toEqual([["provided"], "object"]);
      await page.eval(`location.hash = "#settings/general"`);
      await page.until(`!!document.querySelector("#settings .st-panel") && !document.getElementById("settings").hidden`, "the settings dialog");
      expect(await page.eval<string[]>(ROOTS)).toEqual(["root"]);
      await page.eval(`history.back()`);
      await page.until(`document.getElementById("settings").hidden`, "the settings dialog closed");
    },
  },
] satisfies E2EStep[];
