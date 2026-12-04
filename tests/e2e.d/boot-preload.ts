// Stage 8.8m (D429): the boot is the module bundle's (web/core/boot.ts), which runs once the bundle is parsed; /api/me
// starts before that through the page's <link rel="preload" as="fetch" href="/api/me" crossorigin> (public/index.html),
// and boot's fetch (cors, same-origin credentials: the preload's mode) takes that response. The step counts the
// requests for /api/me the reloaded document sends to the server (DevTools Network requestWillBeSent, by the new
// document's loader; the old page's own, an ended stream's sign-in check, is not counted): one, the preload's. A fetch
// that did not match it would be a second one (and Chrome would warn that the preload went unused).
import { expect } from "bun:test";
import { freshSession, leave, type E2EStep } from "../helpers/e2e.ts";

export default [
  {
    name: "boot-preload (Stage 8.8m): one /api/me request per load reaches the server (the head's preload, taken by boot's fetch); the app shows",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const sent: { loader: string; type: string }[] = [];
      const off = page.on("Network.requestWillBeSent", (p: any) => { if (new URL(p.request.url).pathname === "/api/me") sent.push({ loader: p.loaderId, type: p.type }); });
      await page.send("Network.enable", {});
      let loader = "";
      try {
        await leave(page);
        await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && !!window.__piayn`, "the app after the reload");
        await Bun.sleep(200);
        loader = (await page.send("Page.getFrameTree", {}) as any).frameTree.frame.loaderId;
      } finally { off(); await page.send("Network.disable", {}); }
      expect(sent.filter((s) => s.loader === loader).map((s) => s.type)).toEqual(["Other"]); // (a link preload: "Other"; a fetch of its own: "Fetch")
      // what ended: the preload (a fetch of its own would be a second entry, "fetch")
      expect(await page.eval<string[]>(`performance.getEntriesByType("resource").filter((e) => new URL(e.name).pathname === "/api/me").map((e) => e.initiatorType)`)).toEqual(["link"]);
    },
  },
] satisfies E2EStep[];
