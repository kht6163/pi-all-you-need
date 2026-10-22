// Stage 3.7h (D142; docs/mcp-design.md §7.4 step 1): Settings > MCP in a real page, with no MCP runtime (nothing is
// started: the "mcp" switch stays off, so the tab shows #smc-off). A command line pasted into the add card (a secret env
// value first: it leaves the text before anything is sent and fills the secret field), parsed, renamed, added: the card
// (global, stdio · host, needs approval, its button) holds no secret value. Approve opens #confirm with the resolved
// command, its arguments, the secret env's name and the hash's 12 characters (no value either); [OK] approves and turns
// it on. An argument edited: "changed: approve again". The project view (the view listbox, by keyboard): the global
// server off in this project and on again. An edit that changes the name with the secret field left empty keeps the
// secret. Delete (confirmed) empties the list. At 390 px the nine settings tabs fit with no sideways scroll. The project
// header's ⋯ > MCP opens the tab in that project's view. Every
// request from the page succeeds (refusals are tests/mcp-routes.test.ts's). It leaves no server and no switch changed.
import { expect } from "bun:test";
import { join } from "node:path";
import { freshSession, headMenu, tr, type E2EStep } from "../helpers/e2e.ts";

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
      const type = (sel: string, v: string) => page.eval(`(() => { const n = ${q(sel)}; n.value = ${JSON.stringify(v)}; n.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      const get = async (path: string) => (await (await fetch(`${ctx.fragSrv.base}${path}`)).json()) as any;
      await page.eval(`document.getElementById("settings-btn").click()`);
      await page.until(`!document.getElementById("settings").hidden`, "settings open");
      await page.eval(`document.getElementById("st-tab-mcp").click()`);
      await page.until(`location.hash === "#settings/mcp" && !document.getElementById("st-mcp").hidden && !document.getElementById("smc-off").hidden && !!document.querySelector("#smc-list .smc-empty")`, "the MCP tab: the switch-off banner, no server");
      // add: paste, parse (the secret moves into its field), rename, add
      await page.eval(`document.getElementById("smc-add-btn").click()`);
      await page.until(`!!document.getElementById("smc-paste") && document.activeElement === document.getElementById("smc-paste")`, "the add card, the paste box focused");
      await type("#smc-paste", `API_TOKEN=${secret} ${fixture} --name e2e`);
      await page.eval(`${q('[data-smc-key="a:parse"]')}.click()`);
      await page.until(`!!document.querySelector("#smc-add .smc-cand")`, "the parsed server");
      expect(await page.eval(`[document.getElementById("smc-paste").value.includes(${JSON.stringify(secret)}), ${q('[data-smc-key="a:0:env:API_TOKEN"]')}.value === ${JSON.stringify(secret)}, ${q('[data-smc-key="a:0:env:API_TOKEN"]')}.type]`)).toEqual([false, true, "password"]);
      await type('[data-smc-key="a:0:name"]', "e2e");
      await page.eval(`${q('[data-smc-key="a:ok"]')}.click()`);
      await page.until(`document.getElementById("smc-add").hidden && document.querySelectorAll("#smc-list .smc-card").length === 1 && ${q("#smc-list .smc-name")}.textContent === "e2e"`, "the new card");
      const id = await page.eval<string>(`${q("#smc-list .smc-card")}.dataset.mcpId`);
      const card = `document.querySelector('#smc-list [data-mcp-id="${id}"]')`;
      const text = await page.eval<string>(`${card}.textContent`);
      for (const k of ["mcp.scope.global", "mcp.tr.stdio", "mcp.st.switch_off", "mcp.ap.needed", "mcp.approveOn"]) expect([k, text.includes(await tr(page, k))]).toEqual([k, true]);
      expect(await page.eval(`document.getElementById("st-mcp").outerHTML.includes(${JSON.stringify(secret)})`)).toBe(false);
      const hash12 = await page.eval<string>(`${card}.querySelector(".smc-hash").textContent`);
      expect(hash12).toMatch(/^[0-9a-f]{12}$/);
      // approve in the confirm dialog (both auth modes alike; this server runs auth off)
      await page.eval(`${q(`[data-smc-key="approve:${id}"]`)}.click()`);
      await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-body").children.length > 10`, "the approve dialog");
      const body = await page.eval<string>(`document.getElementById("cf-body").textContent`);
      for (const s of [fixture, "--name", "e2e", "API_TOKEN", hash12]) expect([s, body.includes(s)]).toEqual([s, true]);
      expect(await page.eval(`document.getElementById("cf-body").lastElementChild.textContent`)).toBe(hash12);
      expect(await page.eval(`document.getElementById("confirm").outerHTML.includes(${JSON.stringify(secret)})`)).toBe(false);
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!!${card} && ${card}.querySelector(".smc-ap").dataset.state === "approved" && !!${card}.querySelector('[data-smc-key="on:${id}:true"][aria-checked="true"]')`, "approved and on");
      // an argument edited: approve again
      await page.eval(`${q(`[data-smc-key="edit:${id}"]`)}.click()`);
      await page.until(`!!document.querySelector(".smc-editing") && document.activeElement === ${q('[data-smc-key="e:name"]')}`, "the edit form, its name focused");
      expect(await page.eval(`document.getElementById("smc-reapprove").hidden`)).toBe(true);
      await type('[data-smc-key="e:line"]', `${fixture} --name e2e-two`);
      expect(await page.eval(`document.getElementById("smc-reapprove").hidden`)).toBe(false);
      await page.eval(`${q('[data-smc-key="e:save"]')}.click()`);
      await page.until(`!document.querySelector(".smc-editing") && ${card}.querySelector(".smc-ap").dataset.state === "needed" && ${card}.textContent.includes(PiaynI18n.t("mcp.ap.again"))`, "changed: approve again");
      // the project view (the listbox by keyboard): off in this project, then on again
      const pid = await page.eval<string>(`projects[0].id`);
      await page.eval(`${q('[data-smc-key="scope"]')}.click()`);
      await page.until(`!!document.querySelector(".smc-listbox") && document.activeElement.getAttribute("role") === "option" && document.activeElement.getAttribute("aria-selected") === "true"`, "the view listbox, the chosen view focused");
      await page.key("ArrowDown", "ArrowDown", 40);
      expect(await page.eval(`document.activeElement.dataset.value`)).toBe(pid);
      await page.key("Enter", "Enter", 13);
      await page.until(`!document.querySelector(".smc-listbox") && document.activeElement === ${q('[data-smc-key="scope"]')} && !!document.querySelector('.smc-grow[data-mcp-id="${id}"]')`, "the project's view, the focus back on the trigger");
      await page.eval(`${q(`[data-smc-key="here:${id}:false"]`)}.click()`);
      await page.until(`!!document.querySelector('[data-smc-key="here:${id}:false"][aria-checked="true"]')`, "off in this project");
      expect((await get(`/api/mcp?project=${pid}`)).servers.find((s: any) => s.id === id).projectsOff).toEqual([pid]);
      await page.eval(`${q(`[data-smc-key="here:${id}:true"]`)}.click()`);
      await page.until(`!!document.querySelector('[data-smc-key="here:${id}:true"][aria-checked="true"]')`, "on in this project again");
      expect((await get(`/api/mcp?project=${pid}`)).servers.find((s: any) => s.id === id).projectsOff).toEqual([]);
      // back to the global view (pointer this time), edit the name with the secret's field left empty: the secret stays
      await page.eval(`${q('[data-smc-key="scope"]')}.click()`);
      await page.until(`!!document.querySelector('.smc-listbox [data-value=""]')`, "the listbox again");
      await page.eval(`${q('.smc-listbox [data-value=""]')}.click()`);
      await page.until(`!!${card} && !document.querySelector(".smc-grow")`, "the global view");
      await page.eval(`${q(`[data-smc-key="edit:${id}"]`)}.click()`);
      await page.until(`!!document.querySelector(".smc-editing")`, "the edit form again");
      expect(await page.eval(`[${q('[data-smc-key="e:env:0:value"]')}.value, ${q('[data-smc-key="e:env:0:value"]')}.type]`)).toEqual(["", "password"]);
      await type('[data-smc-key="e:name"]', "e2e-b");
      await page.eval(`${q('[data-smc-key="e:save"]')}.click()`);
      await page.until(`!document.querySelector(".smc-editing") && ${card}.querySelector(".smc-name").textContent === "e2e-b"`, "renamed");
      expect((await get("/api/mcp")).servers.find((s: any) => s.id === id).secrets.env).toEqual([{ name: "API_TOKEN", set: true, short: false }]);
      // delete (confirmed): the list is empty again
      await page.eval(`${q(`[data-smc-key="more:${id}"]`)}.click()`);
      await page.until(`!!${q(`[data-smc-key="delete:${id}"]`)}`, "the card's ⋯ part");
      await page.eval(`${q(`[data-smc-key="delete:${id}"]`)}.click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the delete confirmation");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!!document.querySelector("#smc-list .smc-empty")`, "no server");
      expect((await get("/api/mcp")).servers).toEqual([]);
      // a phone: the nine tabs fit their bar, no sideways page scroll
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && getComputedStyle(document.getElementById("st-tabs")).flexDirection === "row"`, "390 px");
        expect(await page.eval(`(() => { const t = document.getElementById("st-tabs"), p = document.getElementById("st-mcp"); return [t.scrollWidth <= t.clientWidth, document.documentElement.scrollWidth <= innerWidth, p.scrollWidth <= p.clientWidth]; })()`)).toEqual([true, true, true]);
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
      }
      await page.until(`innerWidth > 899`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      // the project header's ⋯ > MCP (headMenu 27): the tab in that project's view; back to the global view (the view
      // is kept per browser) and to the sidebar's Recent view
      await headMenu(page);
      await page.eval(`document.querySelector('#project-head-menu [data-act="mcp"]').click()`);
      await page.until(`!document.getElementById("settings").hidden && location.hash === "#settings/mcp" && !!document.querySelector("#smc-title .smc-title-proj") && !!document.querySelector("#smc-list .smc-empty")`, "MCP from the project header: the project's view");
      await page.eval(`${q('[data-smc-key="scope"]')}.click()`);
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
] satisfies E2EStep[];
