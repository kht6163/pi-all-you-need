// Stage 11.1e (D563): Settings > Skills in Chrome. A project skill (.pi/skills/e2e-skill in the main server's project)
// shows in the project's view, which the project header's ⋯ > Skills opens (the tab right after MCP); Off posts the
// project's override (the session's "/" list leaves the skill out), [Default] takes it away again (listed again). At
// 390 px the tab does not scroll sideways. The skill folder is removed at the end (later modules see none).
import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, headMenu, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const NAME = "e2e-skill";
const row = `document.querySelector('#ssk-list [data-skill="${NAME}"]')`;
const key = (k: string) => `document.querySelector('#st-skills [data-ui-key="${k}"]')`;
const dir = (projDir: string) => join(projDir, ".pi", "skills", NAME);
const listed = (sid: string) => `fetch("/api/sessions/${sid}/commands").then((r) => r.json()).then((j) => j.commands.some((c) => c.name === "skill:${NAME}"))`;

let sid = "";
export default [
  {
    name: "skills (Stage 11.1e): ⋯ > Skills opens the project's view after MCP; Off posts its override (not offered by /), Default takes it away",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      sid = await freshSession(ctx, ctx.srv);
      mkdirSync(dir(ctx.projDir), { recursive: true });
      writeFileSync(join(dir(ctx.projDir), "SKILL.md"), `---\nname: ${NAME}\ndescription: An e2e skill that checks the skills tab and is long enough to be cut on a narrow screen\n---\nSay E2E-SKILL.\n`);
      expect(await page.eval<boolean>(listed(sid))).toBe(true);
      await headMenu(page);
      await page.eval(`document.querySelector('#project-head-menu [data-act="skills"]').click()`);
      await page.until(`!document.getElementById("settings").hidden && location.hash === "#settings/skills" && !!${row}`, "Settings > Skills, the project's view with its skill");
      expect(await page.eval(`(() => { const t = [...document.querySelectorAll("#st-tabs [role=tab]")].map((b) => b.dataset.tab); return t.slice(t.indexOf("mcp"), t.indexOf("mcp") + 2); })()`)).toEqual(["mcp", "skills"]);
      expect(await page.eval(`[${row}.querySelector(".ssk-source").textContent, ${row}.dataset.mode, ${key(`mode:${NAME}:auto`)}.getAttribute("aria-checked"), !!${key(`reset:${NAME}`)}]`))
        .toEqual([await tr(page, "skills.source.project"), "auto", "true", false]);
      await page.eval(`${key(`mode:${NAME}:off`)}.click()`);
      await page.until(`${row}?.dataset.mode === "off" && !!${key(`reset:${NAME}`)}`, "off, the project's override");
      expect(await page.eval<string>(`document.getElementById("ssk-msg").textContent`)).toBe(await tr(page, "skills.changed", { name: NAME }));
      expect(await page.eval<string>(`${row}.querySelector(".ssk-from").textContent`)).toBe(await tr(page, "skills.from.project"));
      expect(await page.eval<boolean>(listed(sid))).toBe(false);
      await page.eval(`${key(`reset:${NAME}`)}.click()`);
      await page.until(`${row}?.dataset.mode === "auto" && !${key(`reset:${NAME}`)}`, "back to its default");
      expect(await page.eval<boolean>(listed(sid))).toBe(true);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "skills (Stage 11.1e): at 390 px the tab does not scroll sideways; the skill removed",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && !document.getElementById("st-skills").hidden && !!${row}`, "390 px, the tab");
        expect(await page.eval(`(() => { const s = document.getElementById("st-skills"), r = ${row}; return [s.scrollWidth <= s.clientWidth, r.scrollWidth <= r.clientWidth, document.documentElement.scrollWidth <= innerWidth]; })()`)).toEqual([true, true, true]);
        expect(await page.eval<boolean>(`(() => { const d = ${row}.querySelector(".ssk-desc"); return d.scrollWidth > d.clientWidth; })()`)).toBe(true); // (one line, cut)
      } finally {
        await viewport(page, null);
        rmSync(dir(ctx.projDir), { recursive: true, force: true });
      }
      await page.eval(`location.hash = ""`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true"`, "the Recent view again");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
