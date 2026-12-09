// Stage 3.7h (D142; docs/mcp-design.md §7.4 step 1): Settings > MCP in a real page, with no MCP runtime (nothing is
// started: the "mcp" switch stays off, so the tab shows #smc-off). A command line pasted into the add card (a secret env
// value first: it leaves the text before anything is sent and fills the secret field), parsed, renamed, added: the card
// (global, stdio · host, needs approval, its button) holds no secret value. Approve opens #confirm with the resolved
// command, its arguments, the secret env's name and the hash's 12 characters (no value either); [OK] approves and turns
// it on. An argument edited: "changed: approve again". The project view (the view listbox, by keyboard): the global
// server off in this project and on again. An edit that changes the name with the secret field left empty keeps the
// secret. Delete (confirmed) empties the list. At 390, 360 and 320 px the nine settings tabs' bar scrolls on its own
// (Stage 3.7k), never the page, with the chosen tab whole and in view (the last one too) and icon tabs 40 px wide. The project
// header's ⋯ > MCP opens the tab in that project's view. Stage 3.7r: the off banner's link lands on the MCP card of
// Settings > Extensions (on screen, its switch focused); the view listbox shows every name whole; the tool card's
// "· host" keeps its space. Every
// request from the page succeeds (refusals are tests/mcp-routes.test.ts's). It leaves no server and no switch changed.
// Stage 3.7i (D142; §7.4 steps 2 and 3), with real runtimes: the "mcp" switch on (POST /api/extensions), a command
// server running tests/fixtures/fake-mcp.ts on the host (made and approved over HTTP from the test process —
// approveForTest, the same route the dialog uses), turned on and Tested in the tab (its tools listed), its status
// following event: mcp with no GET of the list (a stop and a start from the test process), then a session's
// STUB_TOOL:mcp__e2e__echo whose card shows the server icon, "echo" and the badge "MCP · e2e · host" (also at 390 px:
// nothing wider than the card), Stop in the tab. Then an npm server installed by the fake npm (tests/fixtures/fake-npm,
// node = bun) pinned at 0.0.1, "check for updates" against a loopback fake registry (Bun.serve in the step, on a port
// fixed when the module loads — the fragment server's env names it before any step runs), "update to 0.0.2", approved
// in the dialog (the package and 0.0.2 shown), installed again and pinned at 0.0.2. Each step deletes its servers and
// turns the switch off again, also when it fails (cleanup).
import { expect } from "bun:test";
import { join } from "node:path";
import { freshSession, headMenu, postFromPage, setValueAt, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";
import { client } from "../helpers/http.ts";
import { approveForTest, MCP_TEST_BUN } from "../helpers/mcp.ts";
import type { E2ECtx } from "../helpers/e2e.ts";

/**
 * The fake registry's port (step 3), fixed at load: the fragment server starts before any step with this env (rule 10's
 * forms; tests/helpers.test.ts checks the values). Below the kernel's ephemeral range (32768-60999), so no port another
 * test's server got from the kernel can be it.
 */
const REGISTRY_PORT = 20000 + Math.floor(Math.random() * 12000);
export const serverEnv = {
  PIAYN_MCP_NPM: join(import.meta.dir, "..", "fixtures", "fake-npm"),
  PIAYN_MCP_NODE: "/usr/local/bin/bun",
  PIAYN_MCP_REGISTRY: `http://127.0.0.1:${REGISTRY_PORT}/`,
};

const q = (sel: string) => `document.querySelector(${JSON.stringify(sel)})`;
/** The card of server `id` in the tab (an expression). */
const cardOf = (id: string) => `document.querySelector('#smc-list [data-mcp-id="${id}"]')`;
/** Settings > MCP open, its list drawn (a card for `id` when given). */
async function openTab(ctx: E2ECtx, id?: string) {
  const { page } = ctx;
  await page.eval(`document.getElementById("settings-btn").click()`);
  await page.until(`!document.getElementById("settings").hidden`, "settings open");
  await page.eval(`document.getElementById("st-tab-mcp").click()`);
  await page.until(`location.hash === "#settings/mcp" && !document.getElementById("st-mcp").hidden && !!document.getElementById("smc-list")?.firstChild${id ? ` && !!${cardOf(id)}` : ""}`, "the MCP tab");
}
async function closeTab(ctx: E2ECtx) {
  await ctx.page.eval(`document.getElementById("st-close").click()`);
  await ctx.page.until(`document.getElementById("settings").hidden`, "settings closed");
}
/**
 * Every MCP server deleted and the switch off (from the test process: also after a failed step). Each is tried; what
 * did not answer 200 fails the step that `passed` (Stage 7.7a: a DELETE without a JSON content-type was refused 415 and
 * left its servers, unseen) — after a failed step it is only written to the log, so it never takes the step's own error's
 * place.
 */
async function cleanup(ctx: E2ECtx, passed: boolean) {
  const c = client(ctx.fragSrv.base);
  const bad: string[] = [];
  const list = await c.get("/api/mcp");
  if (list.status !== 200) bad.push(`GET /api/mcp ${list.status}`);
  for (const s of list.j?.servers ?? []) {
    const r = await c.del(`/api/mcp/${s.id}`);
    if (r.status !== 200) bad.push(`DELETE ${s.id} ${r.status} ${r.j?.code ?? ""}`);
  }
  const off = await c.post("/api/extensions", { id: "mcp", on: false });
  if (off.status !== 200) bad.push(`the switch off ${off.status}`);
  if (!bad.length) return;
  const text = `mcp cleanup: ${bad.join("; ")}`;
  if (passed) throw new Error(text);
  console.error(`[e2e] ${text} (after the step's own failure)`);
}
/** A server made over HTTP (the add card's own path is step 1's): its id. */
async function create(ctx: E2ECtx, body: Record<string, unknown>): Promise<string> {
  const r = await client(ctx.fragSrv.base).post("/api/mcp", body);
  if (r.status !== 201 || typeof r.j?.server?.id !== "string") throw new Error(`POST /api/mcp answered ${r.status} ${JSON.stringify(r.j)}`);
  return r.j.server.id;
}

export default [
  {
    name: "mcp: the tab — off banner, a pasted command parsed and added, approved in the confirm dialog, project view switch, edit keeps a secret, delete",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const fixture = join(import.meta.dir, "..", "fixtures", "fake-mcp.ts");
      const secret = `e2e-mcp-secret-${"k".repeat(17)}`; // 32 characters
      const q = (sel: string) => `document.querySelector(${JSON.stringify(sel)})`;
      const type = (sel: string, v: string) => page.eval(setValueAt(q(sel), v));
      const get = async (path: string) => (await (await fetch(`${ctx.fragSrv.base}${path}`)).json()) as any;
      await page.eval(`document.getElementById("settings-btn").click()`);
      await page.until(`!document.getElementById("settings").hidden`, "settings open");
      await page.eval(`document.getElementById("st-tab-mcp").click()`);
      await page.until(`location.hash === "#settings/mcp" && !document.getElementById("st-mcp").hidden && document.getElementById("smc-off")?.hidden === false && !!document.querySelector("#smc-list .smc-empty")`, "the MCP tab: the switch-off banner, no server");
      // (Stage 3.7r) the banner's link: Settings > Extensions with the MCP card on screen and its switch focused
      await page.eval(`document.querySelector("#smc-off .link-btn").click()`);
      await page.until(`location.hash === "#settings/extensions" && !!document.activeElement.closest && !!document.activeElement.closest('section[data-ext="mcp"]')`, "the Extensions tab, the MCP card's switch focused");
      expect(await page.eval(`(() => { const r = document.querySelector('section[data-ext="mcp"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`)).toBe(true);
      await page.eval(`document.getElementById("st-tab-mcp").click()`);
      await page.until(`location.hash === "#settings/mcp" && !document.getElementById("st-mcp").hidden && !!document.querySelector("#smc-list .smc-empty")`, "the MCP tab again");
      // add: paste, parse (the secret moves into its field), rename, add
      await page.eval(`document.getElementById("smc-add-btn").click()`);
      await page.until(`!!document.getElementById("smc-paste") && document.activeElement === document.getElementById("smc-paste")`, "the add card, the paste box focused");
      await type("#smc-paste", `API_TOKEN=${secret} ${fixture} --name e2e`);
      await page.eval(`${q('[data-ui-key="a:parse"]')}.click()`);
      await page.until(`!!document.querySelector("#smc-add .smc-cand")`, "the parsed server");
      expect(await page.eval(`[document.getElementById("smc-paste").value.includes(${JSON.stringify(secret)}), ${q('[data-ui-key="a:0:env:API_TOKEN"]')}.value === ${JSON.stringify(secret)}, ${q('[data-ui-key="a:0:env:API_TOKEN"]')}.type]`)).toEqual([false, true, "password"]);
      await type('[data-ui-key="a:0:name"]', "e2e");
      await page.eval(`${q('[data-ui-key="a:ok"]')}.click()`);
      await page.until(`document.getElementById("smc-add").hidden && document.querySelectorAll("#smc-list .smc-card").length === 1 && ${q("#smc-list .smc-name")}.textContent === "e2e"`, "the new card");
      const id = await page.eval<string>(`${q("#smc-list .smc-card")}.dataset.mcpId`);
      const card = `document.querySelector('#smc-list [data-mcp-id="${id}"]')`;
      const text = await page.eval<string>(`${card}.textContent`);
      for (const k of ["mcp.scope.global", "mcp.tr.stdio", "mcp.st.switch_off", "mcp.ap.needed", "mcp.approveOn"]) expect([k, text.includes(await tr(page, k))]).toEqual([k, true]);
      expect(await page.eval(`document.getElementById("st-mcp").outerHTML.includes(${JSON.stringify(secret)})`)).toBe(false);
      const hash12 = await page.eval<string>(`${card}.querySelector(".smc-hash").textContent`);
      expect(hash12).toMatch(/^[0-9a-f]{12}$/);
      // approve in the confirm dialog (both auth modes alike; this server runs auth off)
      await page.eval(`${q(`[data-ui-key="approve:${id}"]`)}.click()`);
      await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-body").children.length > 10`, "the approve dialog");
      const body = await page.eval<string>(`document.getElementById("cf-body").textContent`);
      for (const s of [fixture, "--name", "e2e", "API_TOKEN", hash12]) expect([s, body.includes(s)]).toEqual([s, true]);
      expect(await page.eval(`document.getElementById("cf-body").lastElementChild.textContent`)).toBe(hash12);
      expect(await page.eval(`document.getElementById("confirm").outerHTML.includes(${JSON.stringify(secret)})`)).toBe(false);
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!!${card} && ${card}.querySelector(".smc-ap").dataset.state === "approved" && !!${card}.querySelector('[data-ui-key="on:${id}:true"][aria-checked="true"]')`, "approved and on");
      // an argument edited: approve again
      await page.eval(`${q(`[data-ui-key="edit:${id}"]`)}.click()`);
      await page.until(`!!document.querySelector(".smc-editing") && document.activeElement === ${q('[data-ui-key="e:name"]')}`, "the edit form, its name focused");
      expect(await page.eval(`document.getElementById("smc-reapprove").hidden`)).toBe(true);
      await type('[data-ui-key="e:line"]', `${fixture} --name e2e-two`);
      expect(await page.eval(`document.getElementById("smc-reapprove").hidden`)).toBe(false);
      await page.eval(`${q('[data-ui-key="e:save"]')}.click()`);
      // (Stage 8.3y) the save's end: the list fetched again and the focus back on the card's edit button. The card shows
      // "approve again" from the change's own reload before that fetch ends; opening the view listbox in that gap let
      // the save's late focus take the focus from the listbox (e2e mcp under load, twice in wave 8.3)
      await page.until(`!document.querySelector(".smc-editing") && ${card}.querySelector(".smc-ap").dataset.state === "needed" && ${card}.textContent.includes(PiaynI18n.t("mcp.ap.again")) && document.activeElement === ${q(`[data-ui-key="edit:${id}"]`)}`, "changed: approve again, the focus back on edit");
      // the project view (the listbox by keyboard): off in this project, then on again
      const pid = await page.eval<string>(`__piayn.projects[0].id`);
      await page.eval(`${q('[data-ui-key="scope"]')}.click()`);
      await page.until(`!!document.querySelector(".smc-listbox") && document.activeElement.getAttribute("role") === "option" && document.activeElement.getAttribute("aria-selected") === "true"`, "the view listbox, the chosen view focused");
      // (Stage 3.7r) every option's name whole (the folder's path gives way first), the popup within the window
      expect(await page.eval(`(() => { const lb = document.querySelector(".smc-listbox"), r = lb.getBoundingClientRect();
        return [[...lb.querySelectorAll(".smc-option-label")].every((l) => l.scrollWidth <= l.clientWidth), r.right <= innerWidth - 15, [...lb.querySelectorAll("[role=option]")].every((o) => !!o.title)]; })()`)).toEqual([true, true, true]);
      await page.key("ArrowDown", "ArrowDown", 40);
      expect(await page.eval(`document.activeElement.dataset.value`)).toBe(pid);
      await page.key("Enter", "Enter", 13);
      await page.until(`!document.querySelector(".smc-listbox") && document.activeElement === ${q('[data-ui-key="scope"]')} && !!document.querySelector('.smc-grow[data-mcp-id="${id}"]')`, "the project's view, the focus back on the trigger");
      await page.eval(`${q(`[data-ui-key="here:${id}:false"]`)}.click()`);
      await page.until(`!!document.querySelector('[data-ui-key="here:${id}:false"][aria-checked="true"]')`, "off in this project");
      expect((await get(`/api/mcp?project=${pid}`)).servers.find((s: any) => s.id === id).projectsOff).toEqual([pid]);
      await page.eval(`${q(`[data-ui-key="here:${id}:true"]`)}.click()`);
      await page.until(`!!document.querySelector('[data-ui-key="here:${id}:true"][aria-checked="true"]')`, "on in this project again");
      expect((await get(`/api/mcp?project=${pid}`)).servers.find((s: any) => s.id === id).projectsOff).toEqual([]);
      // back to the global view (pointer this time), edit the name with the secret's field left empty: the secret stays
      await page.eval(`${q('[data-ui-key="scope"]')}.click()`);
      await page.until(`!!document.querySelector('.smc-listbox [data-value=""]')`, "the listbox again");
      await page.eval(`${q('.smc-listbox [data-value=""]')}.click()`);
      await page.until(`!!${card} && !document.querySelector(".smc-grow")`, "the global view");
      await page.eval(`${q(`[data-ui-key="edit:${id}"]`)}.click()`);
      await page.until(`!!document.querySelector(".smc-editing")`, "the edit form again");
      expect(await page.eval(`[${q('[data-ui-key="e:env:0:value"]')}.value, ${q('[data-ui-key="e:env:0:value"]')}.type]`)).toEqual(["", "password"]);
      await type('[data-ui-key="e:name"]', "e2e-b");
      await page.eval(`${q('[data-ui-key="e:save"]')}.click()`);
      await page.until(`!document.querySelector(".smc-editing") && ${card}.querySelector(".smc-name").textContent === "e2e-b"`, "renamed");
      expect((await get("/api/mcp")).servers.find((s: any) => s.id === id).secrets.env).toEqual([{ name: "API_TOKEN", set: true, short: false }]);
      // delete (confirmed): the list is empty again
      await page.eval(`${q(`[data-ui-key="more:${id}"]`)}.click()`);
      await page.until(`!!${q(`[data-ui-key="delete:${id}"]`)}`, "the card's ⋯ part");
      await page.eval(`${q(`[data-ui-key="delete:${id}"]`)}.click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the delete confirmation");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!!document.querySelector("#smc-list .smc-empty")`, "no server");
      expect((await get("/api/mcp")).servers).toEqual([]);
      // a phone (Stage 3.7k: 390, 360 and 320 px): the nine tabs' bar scrolls on its own, never the page; the chosen tab
      // shows its whole name and stays in the bar's view (also the last one, tapped), an icon tab is at least 40 px wide
      const tabBar = (tab: string) => `(() => { const t = document.getElementById("st-tabs"), s = document.getElementById("st-tab-${tab}"), r = s.getBoundingClientRect(), tr = t.getBoundingClientRect(), span = s.querySelector("span"), p = document.getElementById("st-mcp");
        const icons = [...t.querySelectorAll(".st-tab:not([aria-selected=true])")].map((x) => x.getBoundingClientRect().width);
        return [document.documentElement.scrollWidth <= innerWidth, r.left >= tr.left - 0.5 && r.right <= tr.right + 0.5, span.scrollWidth <= span.clientWidth, Math.min(...icons) >= 40, p.scrollWidth <= p.clientWidth]; })()`;
      try {
        for (const w of [390, 360, 320]) {
          await viewport(page, { width: w, height: 844, deviceScaleFactor: 1, mobile: true });
          await page.until(`innerWidth === ${w} && getComputedStyle(document.getElementById("st-tabs")).flexDirection === "row"`, `${w} px`);
          // (waited for, Stage 3.9r: since Stage 3.9p's LSP tab the chosen tab may come into view a frame after the click)
          await page.eval(`document.getElementById("st-tab-mcp").click()`);
          await page.until(`(${tabBar("mcp")}).every(Boolean)`, `${w} px: mcp in view`).catch(() => {});
          // (Stage 10.6n) where the tab and the bar are when it is not in view (once on macOS's runner)
          const where = `(() => { const t = document.getElementById("st-tabs"), r = document.getElementById("st-tab-mcp").getBoundingClientRect(), tr = t.getBoundingClientRect(); return [r.left, r.right, tr.left, tr.right, t.scrollLeft, t.scrollWidth, t.clientWidth, document.activeElement && document.activeElement.id].map((x) => typeof x === "number" ? Math.round(x * 10) / 10 : x).join(" "); })()`;
          const mcpNow = await page.eval<boolean[]>(tabBar("mcp"));
          expect([w, "mcp", mcpNow, mcpNow.every(Boolean) ? "" : await page.eval<string>(where)]).toEqual([w, "mcp", [true, true, true, true, true], ""]);
          await page.eval(`document.getElementById("st-tab-general").click()`); // the last tab: it grows past the bar's edge, then comes into view
          await page.until(`(${tabBar("general")}).every(Boolean)`, `${w} px: general in view`).catch(() => {});
          expect([w, "general", await page.eval(tabBar("general"))]).toEqual([w, "general", [true, true, true, true, true]]);
        }
        // the ResizeObserver (no tab chosen): the bar scrolled away from the chosen tab, then resized (a page opened
        // straight from the URL, a turned phone): the chosen tab comes back into view
        // (scrolled again on every poll, Stage 3.8r: under load the app's own late scroll — the ResizeObserver of the
        // widths set above, or the general click's — could land after a single scrollTo and bring the tab back for good;
        // seen once in four full runs)
        await page.until(`(() => { const t = document.getElementById("st-tabs"); t.scrollTo({ left: 0, behavior: "instant" }); return document.getElementById("st-tab-general").getBoundingClientRect().right > t.getBoundingClientRect().right; })()`, "the chosen tab out of the bar's view");
        await viewport(page, { width: 330, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 330 && (${tabBar("general")})[1]`, "the chosen tab in view after a resize");
        // 590 px (the widest with icon tabs): Stage 3.9f's twelve visible tabs filled 560 there; since Stage 3.9l's Agent
        // definitions the bar scrolls at every icon width: the chosen tab is in view, whole, the others 40 px or more
        await viewport(page, { width: 590, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 590`, "590 px");
        await page.eval(`document.getElementById("st-tab-mcp").click()`);
        await page.until(`(${tabBar("mcp")}).every(Boolean)`, "the chosen tab in view at 590 px");
      } finally {
        await viewport(page, null);
      }
      // (the media query's change event, which closes menus (setDrawer(false) > closeMenu), lands after innerWidth: wait for
      // it — the settings tab bar's orientation is set in the same dispatch — or it closes the header menu opened next)
      await page.until(`innerWidth > 899 && document.getElementById("st-tabs").getAttribute("aria-orientation") === "vertical"`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      // the project header's ⋯ > MCP (headMenu 27): the tab in that project's view; back to the global view (the view
      // is kept per browser) and to the sidebar's Recent view
      await headMenu(page);
      await page.eval(`document.querySelector('#project-head-menu [data-act="mcp"]').click()`);
      await page.until(`!document.getElementById("settings").hidden && location.hash === "#settings/mcp" && !!document.querySelector("#smc-title .smc-title-proj") && !!document.querySelector("#smc-list .smc-empty")`, "MCP from the project header: the project's view");
      await page.eval(`${q('[data-ui-key="scope"]')}.click()`);
      await page.until(`!!document.querySelector('.smc-listbox [data-value=""]')`, "the listbox");
      await page.eval(`${q('.smc-listbox [data-value=""]')}.click()`);
      await page.until(`!document.querySelector("#smc-title .smc-title-proj")`, "the global view again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed again");
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true"`, "the Recent view again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "mcp: approved fake server — Test lists tools, live status, an MCP tool card, Stop",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const c = client(base);
      const fixture = join(import.meta.dir, "..", "fixtures", "fake-mcp.ts");
      let passed = false;
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "mcp", on: true })).toBe(200);
        // a name as long as the config allows (20): the badge's "MCP · <server>" part gives way at 390 px, "· host" never
        const NAME = "e2e-long-server-name", KEY = "mcp__e2e_long_server_name__";
        const id = await create(ctx, { name: NAME, scope: "global", transport: "stdio", stdio: { line: `${MCP_TEST_BUN} ${fixture} --name e2e` } });
        await approveForTest(base, id);
        await openTab(ctx, id);
        const card = cardOf(id);
        // on (approved already): it starts once by itself and lists its tools (Stage 3.7u: no Test needed); the card loads
        // them from the event that carries the tools (lib mcpMerge: a server never listed), the ⋯ part lists them
        await page.eval(`${q(`[data-ui-key="on:${id}:true"]`)}.click()`);
        await page.until(`!!${card} && !!${card}.querySelector('[data-ui-key="more:${id}"]')`, "on");
        await page.eval(`${card}.querySelector('[data-ui-key="more:${id}"]').click()`);
        await page.until(`!!${card}.querySelector(".smc-detail .smc-details")`, "the ⋯ part");
        await page.eval(`${card}.querySelector(".smc-detail .smc-details > summary").click()`);
        await page.until(`[...${card}.querySelectorAll(".smc-tool-name")].some((n) => n.textContent === "${KEY}echo")`, "the tools listed by the auto-list: echo");
        expect((await c.get("/api/mcp")).j.servers.find((x: any) => x.id === id).instances.map((i: any) => i.state)).toEqual(["ready"]);
        // Test as before: the running server lists them again
        await page.until(`!!${card}.querySelector('[data-ui-key="test:${id}"]:not([disabled])')`, "Test offered");
        // (the line says "turned on" until Test's own line comes)
        await page.eval(`${card}.querySelector('[data-ui-key="test:${id}"]').click()`);
        await page.until(`document.getElementById("smc-msg").className.includes("ok") && document.getElementById("smc-msg").textContent.startsWith(PiaynI18n.t("mcp.testOk", { count: 8, ms: 0 }).split(" · ")[0])`, "Test passed");
        // the status follows event: mcp with no GET of the list: a stop and a start the page did not ask for
        const statusIs = (key: string) => `${card}.querySelector(".smc-status-text").textContent.startsWith(PiaynI18n.t(${JSON.stringify(key)}).split(" · ")[0])`;
        await page.eval(`window.__mcpGets = 0; window.__mcpObs = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (/\\/api\\/mcp(\\?|$)/.test(e.name)) window.__mcpGets++; }); window.__mcpObs.observe({ type: "resource" })`);
        expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
        await page.until(statusIs("mcp.st.stopped"), "stopped, from the event");
        expect((await c.post(`/api/mcp/${id}/start`, {})).status).toBe(200);
        await page.until(statusIs("mcp.st.running"), "running, from the event");
        const t0 = await page.eval<number>(`performance.now()`);
        await page.until(`performance.now() > ${t0 + 300}`, "a moment for a late GET to show");
        expect(await page.eval(`(window.__mcpObs.takeRecords().filter((e) => /\\/api\\/mcp(\\?|$)/.test(e.name)).length + window.__mcpGets)`)).toBe(0);
        await page.eval(`window.__mcpObs.disconnect()`);
        await closeTab(ctx);
        // the session calls the tool: its card shows the server icon, the server's tool name and the badge
        await page.until(`location.hash === "#${sid}"`, "back in the session");
        await submit(page, `STUB_TOOL:${KEY}echo {"text":"e2e"}`);
        const tc = `[...document.querySelectorAll("#log .tool")].find((n) => n.querySelector(".smc-tc") && n.querySelector(".verb").textContent === "echo")`;
        await page.until(`!!(${tc}) && (${tc}).dataset.status === "done"`, "the MCP tool card, done", 30000);
        const host = await tr(page, "mcp.card.host", { server: NAME });
        expect(host).toContain(NAME);
        expect(await page.eval(`(() => { const n = ${tc}, s = n.querySelector("summary"), kids = [...s.children];
          return [n.querySelector(".smc-tc").textContent, n.querySelector(".verb").textContent, n.querySelector(":scope > summary .ti, :scope > summary .st"), // (Stage 9.9d: a Trace row, no icons)
            kids.indexOf(n.querySelector(".smc-tc")) === kids.indexOf(n.querySelector(".verb")) + 1, n.querySelector("pre.term").textContent.includes('tool="echo">\\ne2e\\n'),
            document.querySelectorAll("#log .smc-tc").length]; })()`)).toEqual([host, "echo", null, true, true, 1]);
        // (Stage 3.7r) the "· host" tail keeps its leading space on screen (a flex item's line-start space was collapsed:
        // "MCP · e2e· host"): the range over that space has a width
        expect(await page.eval(`(() => { const b = (${tc}).querySelector(".smc-tc-b"), r = document.createRange(); r.setStart(b.firstChild, 0); r.setEnd(b.firstChild, 1);
          return [b.firstChild.data.startsWith(" "), r.getBoundingClientRect().width > 1]; })()`)).toEqual([true, true]);
        // a phone: the card's summary keeps its width (the name gives way first, then the badge's "MCP · <server>" part,
        // never its "· host" part), its chevron on screen, no sideways page scroll — at 390 px, then at 360 px where the
        // 20-character server's badge has to give way
        /** [summary within its width, chevron on screen, the badge (if any) on screen with its "· host" tail whole, page]. */
        // (Stage 10.5m) measured once the card's own transitions have ended: a call that turns done closes its card, and
        // the chevron turns back from 90° for 120 ms (transcript.css .chev) — the turning icon's box (up to 14√2 px) is in
        // the summary's scrollable overflow, so under load a measure inside that turn read scrollWidth 360 > 358
        const fits = async (n: string) => {
          await page.until(`!(${n}).getAnimations({ subtree: true }).length`, "the card's transitions ended");
          return page.eval(`(() => { const n = ${n}, s = n.querySelector("summary"), ch = s.querySelector(".chev").getBoundingClientRect(), p = n.querySelector(".smc-tc");
          const tail = p && p.querySelector(".smc-tc-b"), pr = p && p.getBoundingClientRect(), tr = tail && tail.getBoundingClientRect();
          return [s.scrollWidth <= s.clientWidth, ch.right <= innerWidth + 0.5, !p || (pr.right <= innerWidth && pr.width > 20 && !!tail && tr.right <= pr.right + 0.5 && tail.scrollWidth <= Math.ceil(tr.width) && p.textContent.endsWith(tail.textContent)), document.documentElement.scrollWidth <= innerWidth]; })()`);
        };
        const ok = [true, true, true, true];
        const phone = async (width: number) => {
          await viewport(page, { width, height: 844, deviceScaleFactor: 1, mobile: true });
          await page.until(`innerWidth === ${width} && document.getElementById("sidebar").inert`, `${width} px, the app's phone layout (the drawer closed)`);
        };
        const byVerb = (...names: string[]) => `[...document.querySelectorAll("#log .tool")].find((n) => ${JSON.stringify(names)}.includes(n.querySelector(".verb").textContent))`;
        try {
          await phone(390);
          expect(await fits(tc)).toEqual(ok);
          await phone(360);
          expect(await fits(tc)).toEqual(ok);
          // (Stage 3.7m) a running call has its badge from its start (item.mcp from the project's index): the server's
          // tool name as the verb, never the mcp__… name first (the verb does not switch when the result comes)
          await submit(page, `STUB_TOOL:${KEY}sleep {"ms":2500}`);
          const sl = byVerb(`${KEY}sleep`, "sleep");
          await page.until(`!!(${sl}) && (${sl}).dataset.status === "running"`, "the sleep call running", 15000);
          expect(await page.eval(`[(${sl}).querySelector(".verb").textContent, !!(${sl}).querySelector(".smc-tc")]`)).toEqual(["sleep", true]);
          expect(await fits(sl)).toEqual(ok);
          await page.until(`(${sl}).dataset.status === "done" && !!(${sl}).querySelector(".smc-tc")`, "the sleep call done, its badge", 30000);
          expect(await page.eval(`(${sl}).querySelector(".verb").textContent`)).toBe("sleep");
          expect(await fits(sl)).toEqual(ok);
          // a failed call: the status badge too
          await submit(page, `STUB_TOOL:${KEY}fail {}`);
          const fl = byVerb("fail");
          await page.until(`!!(${fl}) && (${fl}).dataset.status === "error" && !!(${fl}).querySelector(".smc-tc") && !!(${fl}).querySelector("summary .badge")`, "the failed call, its badges", 30000);
          expect(await fits(fl)).toEqual(ok);
        } finally {
          await viewport(page, null);
        }
        await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
        // Stop in the tab
        await openTab(ctx, id);
        await page.until(`!!${card}.querySelector('[data-ui-key="stop:${id}"]:not([disabled])')`, "Stop offered (running)");
        await page.eval(`${card}.querySelector('[data-ui-key="stop:${id}"]').click()`);
        await page.until(`${statusIs("mcp.st.stopped")} && !!${card}.querySelector('[data-ui-key="start:${id}"]')`, "stopped");
        await closeTab(ctx);
        expect(page.errors).toEqual([]);
        passed = true;
      } finally {
        await cleanup(ctx, passed);
      }
    },
  },
  {
    name: "mcp: npx install pinned with a fake npm, check and update",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const hits: string[] = [];
      // the fake registry (src/mcp/install.ts registryUrl: <base>npm/<pkg>/latest)
      let reg: ReturnType<typeof Bun.serve>;
      try {
        reg = Bun.serve({ hostname: "127.0.0.1", port: REGISTRY_PORT, fetch(req) {
          const p = new URL(req.url).pathname;
          hits.push(p);
          return p === "/npm/@piayn-test%2Ffake-mcp/latest" ? Response.json({ name: "@piayn-test/fake-mcp", version: "0.0.2" }) : new Response("not found", { status: 404 });
        } });
      } catch (e) {
        throw new Error(`the fake registry's port ${REGISTRY_PORT} (chosen at load) is taken; run again: ${e}`);
      }
      let passed = false;
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "mcp", on: true })).toBe(200);
        const id = await create(ctx, { name: "e2e-npm", scope: "global", transport: "stdio", stdio: { line: "npx -y @piayn-test/fake-mcp@0.0.1" } });
        await approveForTest(base, id);
        expect((await client(base).post(`/api/mcp/${id}/enable`, { on: true })).status).toBe(200);
        await openTab(ctx, id);
        const card = cardOf(id);
        const get = async () => (await client(base).get("/api/mcp")).j.servers.find((s: any) => s.id === id);
        /** Install (its confirm dialog), until the card shows the pinned version and offers Test. */
        const install = async (version: string) => {
          await page.until(`!!${card}.querySelector('[data-ui-key="install:${id}"]:not([disabled])')`, "Install offered");
          await page.eval(`${card}.querySelector('[data-ui-key="install:${id}"]').click()`);
          await page.until(`!document.getElementById("confirm").hidden`, "the install dialog");
          expect(await page.eval<string>(`document.getElementById("cf-body").textContent`)).toContain(`@piayn-test/fake-mcp@${version}`);
          await page.eval(`document.getElementById("cf-ok").click()`);
          // the job ends (the event: the pseudo-instance goes, the list loads again): pinned, Test offered, no Install
          await page.until(`!!${card} && (${card}.querySelector(".smc-inst") || {}).textContent?.includes(${JSON.stringify(version)}) && !!${card}.querySelector('[data-ui-key="test:${id}"]') && !${card}.querySelector('[data-ui-key="install:${id}"]')`, `pinned at ${version}`, 30000);
          expect(await get()).toMatchObject({ install: { state: "installed", version }, status: { config: "ok" } });
        };
        await install("0.0.1");
        expect(hits).toEqual([]); // creating, approving and installing ask no registry
        // it runs (0.0.1) while 0.0.2 installs: the manager then shows its real row, not the "installing" pseudo-instance,
        // and the card still leaves "installing" when the job ends (mcpMerge)
        expect((await client(base).post(`/api/mcp/${id}/start`, {})).status).toBe(200);
        // check for updates: the newest, 0.0.2; update to it (⋯) — a new approval is needed
        await page.eval(`${card}.querySelector('[data-ui-key="check:${id}"]').click()`);
        const latest = await tr(page, "mcp.inst.latest", { version: "0.0.2" });
        await page.until(`document.getElementById("smc-msg").textContent === ${JSON.stringify(latest)} && (${card}.querySelector(".smc-inst") || {}).textContent?.includes(${JSON.stringify(latest)})`, "latest 0.0.2");
        expect(hits).toEqual(["/npm/@piayn-test%2Ffake-mcp/latest"]);
        await page.eval(`${card}.querySelector('[data-ui-key="more:${id}"]').click()`);
        await page.until(`!!${card}.querySelector('[data-ui-key="update:${id}"]')`, "Update to 0.0.2 offered");
        await page.eval(`${card}.querySelector('[data-ui-key="update:${id}"]').click()`);
        await page.until(`${card}.querySelector(".smc-ap").dataset.state === "needed" && !!${card}.querySelector('[data-ui-key="approve:${id}"]')`, "updated: approve again");
        await page.eval(`${card}.querySelector('[data-ui-key="more:${id}"]').click()`);
        // approve in the dialog: the package and its new version
        await page.eval(`${card}.querySelector('[data-ui-key="approve:${id}"]').click()`);
        await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-body").children.length > 10`, "the approve dialog");
        const rows = await page.eval<string[]>(`[...document.getElementById("cf-body").children].map((n) => n.textContent)`);
        expect(rows).toContain("@piayn-test/fake-mcp");
        expect(rows).toContain("0.0.2");
        expect(rows).not.toContain("0.0.1");
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`${card}.querySelector(".smc-ap").dataset.state === "approved"`, "approved");
        expect((await get()).instances.map((i: any) => i.state)).toEqual(["ready"]); // the old version, still running
        await install("0.0.2");
        await closeTab(ctx);
        expect(page.errors).toEqual([]);
        passed = true;
      } finally {
        reg.stop(true);
        await cleanup(ctx, passed);
      }
    },
  },
  {
    // (Stage 10.8f, D531) Settings > MCP's runtime path fields: a path that an approved npm server would run asks first
    // (#confirm names it), then the card says approve again; cleared from the test process the card is approved again by
    // `event: mcp` alone; set from there and cleared in the tab: nothing approved to lose, so no question
    name: "mcp: a runtime path chosen in the tab — #confirm names the approved server, the card says approve again; cleared elsewhere, approved again (event: mcp); cleared in the tab with no question",
    timeout: 45000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      let passed = false;
      try {
        const id = await create(ctx, { name: "e2e-rt", scope: "global", transport: "stdio", stdio: { line: "npx -y @piayn-test/fake-mcp@0.0.1" } });
        await approveForTest(base, id);
        await openTab(ctx, id);
        const card = cardOf(id);
        const state = (s: string) => `${card}.querySelector(".smc-ap").dataset.state === ${JSON.stringify(s)}`;
        await page.until(state("approved"), "approved");
        await page.eval(`${q('[data-ui-key="rt:paths"]')}.click()`);
        await page.until(`!!document.getElementById("smc-rt-paths")`, "the runtime paths");
        await page.eval(setValueAt(q('[data-ui-key="rt:node"]'), MCP_TEST_BUN));
        await page.eval(`${q('[data-ui-key="rt:save:node"]')}.click()`);
        await page.until(`!document.getElementById("confirm").hidden`, "the runtime path's dialog");
        const body = await page.eval<string[]>(`[...document.getElementById("cf-body").children].map((n) => n.textContent)`);
        expect(body).toEqual([await tr(page, "mcp.rt.lose", { count: 1, names: "e2e-rt" }), MCP_TEST_BUN]);
        await page.eval(`document.getElementById("cf-ok").click()`);
        const lost = await tr(page, "mcp.rt.savedLost", { name: "node", count: 1 });
        await page.until(`${state("needed")} && document.getElementById("smc-msg").textContent === ${JSON.stringify(lost)} && !!${q('[data-ui-key="rt:clear:node"]')}`, "saved: approve again");
        expect((await client(base).get("/api/mcp")).j.runtimeSet).toEqual({ node: { path: MCP_TEST_BUN, servers: 0 } });
        expect((await client(base).post("/api/mcp/runtimes", { node: null })).status).toBe(200);
        await page.until(`${state("approved")} && !${q('[data-ui-key="rt:clear:node"]')}`, "cleared elsewhere: approved again");
        expect((await client(base).post("/api/mcp/runtimes", { node: MCP_TEST_BUN })).status).toBe(200);
        await page.until(`${state("needed")} && !!${q('[data-ui-key="rt:clear:node"]')}`, "set elsewhere: approve again");
        // (Stage 10.8n, SR10 S2) this server runs PIAYN_MCP_NODE (serverEnv): [clear] and its line name that, not the PATH
        expect(await page.eval(`${q('[data-ui-key="rt:clear:node"]')}.textContent`)).toBe(await tr(page, "mcp.rt.clearEnv"));
        await page.eval(`${q('[data-ui-key="rt:clear:node"]')}.click()`);
        const cleared = await tr(page, "mcp.rt.clearedEnv", { name: "node", env: "PIAYN_MCP_NODE" });
        await page.until(`${state("approved")} && document.getElementById("smc-msg").textContent === ${JSON.stringify(cleared)}`, "cleared in the tab");
        expect(await page.eval(`document.getElementById("confirm").hidden`)).toBe(true);
        await closeTab(ctx);
        expect(page.errors).toEqual([]);
        passed = true;
      } finally {
        await client(base).post("/api/mcp/runtimes", { node: null }).catch(() => undefined);
        await cleanup(ctx, passed);
      }
    },
  },
] satisfies E2EStep[];
