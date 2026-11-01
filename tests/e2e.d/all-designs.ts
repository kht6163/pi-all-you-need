// Stage 4.5b (D209): one list of every design in every session (public/app.d/all-designs.js). With the "design" switch
// on, two sessions get designs (POST …/design/open {path} from files in the fragment server's project: "ad-e2e-alpha"
// twice, so its current version is 2, in the first; "ad-e2e-beta" in the second, made after it). The launcher's "All
// designs" opens the list over the app (#app inert, one back-stack layer): a card per session, the second session's
// first (its design is the newest), the first's row says v2; the search keeps the matching designs, Esc clears it, the
// arrow moves from the search to the first stop; a row opens its session's canvas on that design and version (also
// another session's: the list closes, the session opens, the canvas shows that version); /designs opens it too, a
// session's title link opens that session, Esc closes it. At 390 px it fills the screen, nothing wider than it, Close
// closes it, and a tapped row opens the canvas over the chat. The last step turns the switch off, removes the files and deletes the two
// sessions (their design folders go with them) from the test process, after a fresh session (nothing shows them).
import { expect } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, submit, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

async function projectOf(ctx: E2ECtx, sid: string): Promise<{ id: string; path: string }> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`all-designs: no project folder for session ${sid}`);
  return proj;
}

const page = (s: string) => `<!doctype html><title>${s}</title><body><h1 data-pid="t">${s}</h1></body>`;
const listShown = `!document.getElementById("all-designs").hidden`;
const group = (sid: string) => `document.querySelector('#ad-body .ad-group[data-sid="${sid}"]')`;
const row = (sid: string, did: string) => `document.querySelector('#ad-body .ad-row[data-sid="${sid}"][data-did="${did}"]')`;
const canvasOn = (sid: string, did: string, n: number) => `(() => { const b = document.getElementById("design"), f = document.querySelector("#design iframe.dsn-frame"); return !!b && !b.hidden && !!f && new URL(f.src).pathname === "/api/sessions/${sid}/design/${did}/v/${n}/page"; })()`;
let first = "", second = "", files: string[] = [];

/** Opens the list from the launcher's entry. */
async function fromLauncher(ctx: E2ECtx) {
  const { page: p } = ctx;
  await p.eval(`document.getElementById("launch-btn").click()`);
  await p.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
  const label = await tr(p, "ad.menu");
  await p.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
  await p.until(`${listShown} && document.getElementById("launcher").hidden && ${layers(1)} && document.getElementById("app").inert && ${group(first)} && ${group(second)}`, "the list with both sessions");
}

export default [
  {
    name: "all-designs (Stage 4.5b): the launcher opens every session's designs; the cards, v2, the search; a row opens its design (also another session's); /designs, the session link, Esc",
    timeout: 60000,
    async run(ctx) {
      first = await freshSession(ctx);
      const { page: p } = ctx;
      const proj = await projectOf(ctx, first);
      const alpha = join(proj.path, "ad-e2e-alpha.html"), beta = join(proj.path, "ad-e2e-beta.html");
      files = [alpha, beta];
      expect(await postFromPage(p, "/api/extensions", { id: "design", on: true })).toBe(200);
      writeFileSync(alpha, page("alpha one"));
      expect(await postFromPage(p, `/api/sessions/${first}/design/open`, { path: "ad-e2e-alpha.html" })).toBe(200);
      writeFileSync(alpha, page("alpha two"));
      expect(await postFromPage(p, `/api/sessions/${first}/design/open`, { path: "ad-e2e-alpha.html" })).toBe(200);
      expect(await postFromPage(p, `/api/sessions/${first}/rename`, { title: "AD e2e first" })).toBe(200);
      second = await p.eval<string>(`fetch("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: ${JSON.stringify(proj.id)} }) }).then((r) => r.json()).then((j) => String(j.id))`);
      writeFileSync(beta, page("beta"));
      expect(await postFromPage(p, `/api/sessions/${second}/design/open`, { path: "ad-e2e-beta.html" })).toBe(200);
      expect(await postFromPage(p, `/api/sessions/${second}/rename`, { title: "AD e2e second" })).toBe(200);

      await fromLauncher(ctx);
      // the cards: the second session first (the newest design), titles, the rows' versions; the sub line counts
      const m = await p.eval<any>(`(() => {
        const ids = [...document.querySelectorAll("#ad-body .ad-group")].map((g) => g.dataset.sid);
        const a = ${row(first, "h-ad-e2e-alpha")}, b = ${row(second, "h-ad-e2e-beta")};
        return { order: ids.indexOf(${JSON.stringify(second)}) < ids.indexOf(${JSON.stringify(first)}), title: ${group(first)}.querySelector(".ad-session-name").textContent,
          link: ${group(first)}.querySelector(".ad-session").getAttribute("href"), alpha: [a.querySelector(".ad-name").textContent, a.querySelector(".ad-version").textContent, a.querySelector(".ad-what").textContent],
          beta: b.querySelector(".ad-version").textContent, sub: document.getElementById("ad-sub").textContent, focus: document.activeElement === document.querySelector('#all-designs [data-ui-key="ad-q"]') };
      })()`);
      expect(m).toEqual({ order: true, title: "AD e2e first", link: `#${first}`, alpha: ["ad-e2e-alpha.html", "v2", `${await tr(p, "design.src.html")} · ad-e2e-alpha`], beta: "v1", sub: m.sub, focus: true });
      expect(m.sub.length).toBeGreaterThan(0);
      // the search: only the matching design's card; Esc clears it (the list stays); ArrowDown from the search: the first stop
      const q = `document.querySelector('#all-designs [data-ui-key="ad-q"]')`;
      await p.eval(`(() => { const q = ${q}; q.value = "ad-e2e-beta"; q.dispatchEvent(new Event("input")); })()`);
      await p.until(`${group(second)} && !${group(first)}`, "the search kept the beta design");
      await p.key("Escape", "Escape", 27);
      await p.until(`${listShown} && ${q}.value === "" && ${group(first)} && ${group(second)}`, "Esc cleared the search");
      await p.key("ArrowDown", "ArrowDown", 40);
      await p.until(`document.activeElement === document.querySelector("#ad-body .ad-session, #ad-body .ad-row")`, "ArrowDown: the first stop");
      // a row of the open session: the list closes, the canvas shows that design at v2
      await p.eval(`${row(first, "h-ad-e2e-alpha")}.click()`);
      await p.until(`!${listShown} && !document.getElementById("app").inert && ${canvasOn(first, "h-ad-e2e-alpha", 2)}`, "the canvas on alpha v2");
      await p.eval(`document.querySelector("#design .dsn-close").click()`);
      await p.until(`document.getElementById("design").hidden && ${layers(0)}`, "the canvas closed");
      // another session's row: that session opens with its canvas
      await fromLauncher(ctx);
      await p.eval(`${row(second, "h-ad-e2e-beta")}.click()`);
      await p.until(`location.hash === "#${second}" && !${listShown} && ${canvasOn(second, "h-ad-e2e-beta", 1)}`, "the second session's canvas on beta v1");
      // /designs opens it; a session's title opens that session (the list closes on the route change)
      await p.eval(`document.querySelector("#design .dsn-close").click()`);
      await p.until(`document.getElementById("design").hidden && ${layers(0)}`, "the canvas closed again");
      await submit(p, "/designs");
      await p.until(`${listShown} && ${layers(1)} && ${group(first)}`, "/designs opened the list");
      await p.eval(`${group(first)}.querySelector(".ad-session").click()`);
      await p.until(`location.hash === "#${first}" && !${listShown} && !document.getElementById("app").inert`, "the title link opened the first session");
      // Esc closes it, no layer left
      await submit(p, "/designs");
      await p.until(`${listShown} && ${layers(1)}`, "the list again");
      await p.key("Escape", "Escape", 27);
      await p.until(`!${listShown} && ${layers(0)} && !document.getElementById("app").inert`, "Esc closed the list");
      expect(p.errors).toEqual([]);
    },
  },
  {
    name: "all-designs (Stage 4.5b): at 390 px the list fills the screen, nothing wider; a tapped row opens the canvas over the chat",
    timeout: 40000,
    async run(ctx) {
      const { page: p } = ctx;
      try {
        await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await p.until(`window.innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px");
        await submit(p, "/designs");
        await p.until(`${listShown} && ${layers(1)} && ${row(first, "h-ad-e2e-alpha")}`, "the list at 390 px");
        const m = await p.eval<any>(`(() => {
          const panel = document.querySelector("#all-designs .ad-panel").getBoundingClientRect(), r = ${row(first, "h-ad-e2e-alpha")}.getBoundingClientRect();
          const wide = [...document.querySelectorAll("#all-designs .ad-panel *")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > 391).map((n) => n.className);
          const body = document.getElementById("ad-body");
          return { panel: [Math.round(panel.left), Math.round(panel.width), Math.round(panel.height) === innerHeight], wide, scroll: body.scrollWidth <= body.clientWidth, row: r.left >= 0 && r.right <= 390, focus: document.activeElement === document.getElementById("ad-close") };
        })()`);
        expect(m).toEqual({ panel: [0, 390, true], wide: [], scroll: true, row: true, focus: true });
        // Close closes it; /designs again, then a tapped row
        await p.eval(`document.getElementById("ad-close").click()`);
        await p.until(`!${listShown} && ${layers(0)} && !document.getElementById("app").inert`, "Close closed the list");
        await submit(p, "/designs");
        await p.until(`${listShown} && ${layers(1)} && ${row(first, "h-ad-e2e-alpha")}`, "the list at 390 px again");
        await p.eval(`${row(first, "h-ad-e2e-alpha")}.click()`);
        await p.until(`!${listShown} && ${canvasOn(first, "h-ad-e2e-alpha", 2)}`, "the canvas at 390 px");
        expect(await p.eval(`(() => { const r = document.getElementById("design").getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; })()`)).toEqual([0, 390]);
      } finally {
        await p.send("Emulation.clearDeviceMetricsOverride", {});
      }
      expect(p.errors).toEqual([]);
    },
  },
  {
    name: "all-designs (Stage 4.5b): cleanup (the switch off, the files, the two sessions)",
    async run(ctx) {
      await freshSession(ctx);
      const { page: p, fragSrv } = ctx;
      for (const f of files) rmSync(f, { force: true });
      await postFromPage(p, "/api/extensions", { id: "design", on: null });
      for (const id of [first, second].filter(Boolean)) {
        const r = await fetch(`${fragSrv.base}/api/sessions/${id}/delete`, { method: "POST", headers: { origin: fragSrv.base, "content-type": "application/json" }, body: "{}" });
        expect([id, r.status]).toEqual([id, 200]);
      }
      const left = (await (await fetch(`${fragSrv.base}/api/design/all`)).json()) as { sessions: { id: string }[] };
      expect(left.sessions.filter((s) => s.id === first || s.id === second)).toEqual([]);
      expect(p.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
