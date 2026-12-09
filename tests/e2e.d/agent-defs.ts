// Stage 3.9l (D174): agent definitions in Chrome (web/features/agent-defs since Stage 8.2i; public/app.d/agent-defs.js). Settings > Agent definitions sits right
// after Subagents & team and opens on the open session's project; New agent opens the editor (thinking lowest first,
// the caller's level first), a save lists the card (its chips) and writes the project's file; the composer's @ lists
// the definition above the files at the start of the text, a pick writes "@<name> ", and sending it starts the subagent
// at once (the person's call and the card with its definition line in the log, the report after it). At 390 px the
// editor does not scroll sideways and its bar stays in sight. The definition is deleted at the end (later modules see
// none). No refused request from the page.
import { expect } from "bun:test";
import { freshSession, setValueAt, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const NAME = "e2e-rev";
const col = `document.getElementById("sag-col")`;
// (null-safe: React draws #sag-col once the tab's chunk came, Stage 8.2i)
const card = `${col}?.querySelector('.ag-card[data-agent="${NAME}"]')`;
const key = (k: string) => `${col}?.querySelector('[data-ui-key="${k}"]')`;
const typeIn = (sel: string, v: string) => setValueAt(sel, v, { focus: true });

export default [
  {
    name: "agent-defs (Stage 3.9l): the tab after Subagents & team; New agent, thinking lowest first; a save lists the card",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(`location.hash = "#settings/agent-defs"`);
      await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-agent-defs").hidden && !!${key("ag-add")} && !!${col}?.querySelector(".ag-where")`, "Settings > Agent definitions, loaded");
      expect(await page.eval(`(() => { const t = [...document.querySelectorAll("#st-tabs [role=tab]")].map((b) => b.dataset.tab); return t.slice(t.indexOf("agent-models"), t.indexOf("agent-models") + 2); })()`)).toEqual(["agent-models", "agent-defs"]);
      expect(await page.eval<string>(`${col}.querySelector(".ag-where code").textContent`)).toEndWith("/.piayn/agents"); // (the session's project)
      await page.eval(`${key("ag-add")}.click()`);
      await page.until(`!!${key("ag-name")} && document.activeElement === ${key("ag-name")}`, "the editor, the name focused");
      const levels = await page.eval<string[]>(`[...${col}.querySelectorAll('.ag-think [role=radio]')].map((b) => b.dataset.value)`);
      expect(levels).toEqual(["", "off", "minimal", "low", "medium", "high", "xhigh"]);
      expect(await page.eval(`${key("ag-save")}.disabled`)).toBe(true); // (no name, no description yet)
      await page.eval(typeIn(key("ag-name"), NAME));
      await page.eval(typeIn(key("ag-desc"), "an e2e reviewer"));
      await page.eval(`${key("ag-toolset:read-only")}.click()`);
      await page.until(`${key("ag-toolset:read-only")}.getAttribute("aria-checked") === "true"`, "read-only chosen");
      await page.eval(`${key("ag-thinking:low")}.click()`);
      await page.eval(setValueAt(key("ag-instructions"), "Review. Say E2E-DEF."));
      const file1 = `---\nname: ${NAME}\ndescription: "an e2e reviewer"\nthinking: low\ntoolset: read-only\nuse: [subagent, team]\n---\nReview. Say E2E-DEF.\n`;
      await page.until(`${col}.querySelector(".ag-file-text").textContent === ${JSON.stringify(file1)}`, "the file as it will be written"); // (React: drawn on a later tick)
      await page.eval(`${key("ag-save")}.click()`);
      await page.until(`!!${card} && !${key("ag-name")}`, "the card in the list");
      expect(await page.eval<string>(`${card}.querySelector(".ag-desc").textContent`)).toBe("an e2e reviewer");
      expect(await page.eval<number>(`${card}.querySelectorAll(".ag-chip").length`)).toBe(4); // caller's model, thinking, read-only, who
      expect(await page.eval<string>(`${col}.querySelector("#sag-msg").textContent`)).toBe(await tr(page, "agents.saved", { name: NAME }));
      const pid = await page.eval<string>(`__piayn.agScope`);
      const file = await page.eval<any>(`fetch("/api/agents?scope=${pid}").then((r) => r.json())`);
      expect(file.defs.map((d: any) => [d.name, d.toolset, d.thinking])).toEqual([[NAME, "read-only", "low"]]);
      await page.eval(`location.hash = ""`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "agent-defs (Stage 3.9l): @ lists it above the files; a pick and a send start it at once; the call and its card",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await page.eval(typeIn(`document.getElementById("text")`, "@e2e"));
      await page.eval(`(() => { const x = document.getElementById("text"); x.setSelectionRange(4, 4); x.dispatchEvent(new Event("input")); })()`);
      await page.until(`!document.getElementById("mention").hidden && !!document.querySelector("#mention .ag-mn")`, "the @ list with the agent");
      expect(await page.eval(`[document.querySelector("#mention .cmd-head").textContent, document.querySelector("#mention .ag-mn .mn-name").textContent, document.querySelector("#mention .ag-mn").getAttribute("aria-selected")]`))
        .toEqual([await tr(page, "mention.agents"), NAME, "true"]);
      await page.key("Enter", "Enter", 13);
      await page.until(`document.getElementById("text").value === "@${NAME} " && document.getElementById("mention").hidden`, "picked: @name and a space");
      await submit(page, `@${NAME} STUB_CWD`);
      await page.until(`!!document.querySelector("#col .ag-call") && !!document.querySelector("#col .sa-card .sa-open[data-peek-agent]") && !!document.querySelector("#col .sa-report, #col [data-itype='subagent-report']")`, "the call, the card, the report", 30000);
      expect(await page.eval<string>(`document.querySelector("#col .ag-call .ag-at").textContent`)).toBe(`@${NAME}`);
      // (Stage 10.8e, SM) the definition's line is the preview's head's, not the row's
      expect(await page.eval(`!!document.querySelector("#col .sa-card .ag-def")`)).toBe(false);
      await page.eval(`document.querySelector("#col .sa-card .sa-open[data-peek-agent]").click()`);
      await page.until(`!document.getElementById("peek").hidden && !!document.querySelector("#peek .peek-head .ag-def")`, "the preview, its head's definition line", 15000);
      expect(await page.eval<string>(`document.querySelector("#peek .peek-head .ag-def").textContent`)).toBe(await tr(page, "agents.card.byPerson", { name: NAME, scope: await tr(page, "agents.scope.project") }));
      await page.eval(`document.getElementById("peek-close").click()`);
      await page.until(`document.getElementById("peek").hidden`, "the preview closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "agent-defs (Stage 3.9l): at 390 px the editor fits and its bar is in sight; the definition deleted",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390`, "390 px");
        await page.eval(`location.hash = "#settings/agent-defs"`);
        await page.until(`!document.getElementById("st-agent-defs").hidden && !!${card}`, "the tab and the card");
        await page.eval(`${key(`ag-edit:${NAME}`)}.click()`);
        await page.until(`!!${key("ag-name")}`, "the editor");
        const m = await page.eval<number[]>(`(() => { const pane = document.getElementById("st-agent-defs"), bar = ${col}.querySelector(".ag-actions").getBoundingClientRect();
          return [pane.scrollWidth <= pane.clientWidth + 1 ? 1 : 0, document.documentElement.scrollWidth <= innerWidth ? 1 : 0, bar.bottom <= innerHeight + 1 && bar.top >= 0 ? 1 : 0]; })()`);
        expect(m).toEqual([1, 1, 1]);
        await page.eval(`${key("ag-delete")}.click()`);
        await page.until(`!document.getElementById("confirm").hidden`, "the confirmation");
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`!${card} && !${key("ag-name")}`, "deleted");
      } finally {
        await viewport(page, null);
        await page.eval(`location.hash = ""`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
