// Stage 11.1e (D563): Settings > Skills in Chrome. A project skill (.pi/skills/e2e-skill in the main server's project)
// shows in the project's view, which the project header's ⋯ > Skills opens (the tab right after MCP); Off posts the
// project's override (the session's "/" list leaves the skill out), [Default] takes it away again (listed again). At
// 390 px the tab does not scroll sideways. The skill folder is removed at the end (later modules see none).
// (Stage 11.1h) With the "skills-install" switch on, [Add skill]'s sheet previews a loopback git repository
// (tests/helpers/git-remote.ts, anonymous; the test servers take loopback http: NO_SKILLS), shows the skill's executable,
// installs it into the main server's $PIAYN_HOME/skills; its row says git and its commit. Removed through ⋯ > Remove
// (asked first), the switch back to its default.
// (Stage 11.1h c2) On the fragment server, whose npx skills CLI is the fake (tests/fixtures/fake-skills-cli.mjs, copied
// with its fake-config.json beside it at the module's load; its repository o__r has e2e-npx): the sheet's npx tab previews
// o/r, installs e2e-npx (its row: npx, no Previous version in ⋯), Remove takes it away again.
import { expect } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removedAtEnd } from "../helpers/env.ts";
import { freshSession, headMenu, postFromPage, setValue, tr, viewport, type E2EStep } from "../helpers/e2e.ts";
import { commitSkillRepo, gitHttpRemote, HTTP_BACKEND } from "../helpers/git-remote.ts";

const NAME = "e2e-skill";
const row = `document.querySelector('#ssk-list [data-skill="${NAME}"]')`;
const key = (k: string) => `document.querySelector('#st-skills [data-ui-key="${k}"]')`;
const dir = (projDir: string) => join(projDir, ".pi", "skills", NAME);
const listed = (sid: string) => `fetch("/api/sessions/${sid}/commands").then((r) => r.json()).then((j) => j.commands.some((c) => c.name === "skill:${NAME}"))`;

let sid = "";
// the fake npx skills CLI of the fragment server (made at load: its env names the copy)
const NPX = removedAtEnd(mkdtempSync(join(tmpdir(), `piayn-e2e-skills-${process.pid}-`)));
const CLI = join(NPX, "cli", "cli.mjs");
mkdirSync(join(NPX, "cli"), { recursive: true });
mkdirSync(join(NPX, "repos", "o__r", "skills", "e2e-npx"), { recursive: true });
copyFileSync(join(import.meta.dir, "..", "fixtures", "fake-skills-cli.mjs"), CLI);
writeFileSync(join(NPX, "cli", "fake-config.json"), JSON.stringify({ log: join(NPX, "log.jsonl"), repos: join(NPX, "repos") }));
writeFileSync(join(NPX, "repos", "o__r", "skills", "e2e-npx", "SKILL.md"), "---\nname: e2e-npx\ndescription: A skill the fake npx skills CLI installs\n---\nSay E2E-NPX.\n");
export const serverEnv = { PIAYN_SKILLS_CLI: CLI };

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
    name: "skills (Stage 11.1h): the switch on, [Add skill] previews a loopback git repository and installs it (its row: git, its commit); ⋯ > Remove asks, then removes it",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      if (!HTTP_BACKEND) return;
      const remote = gitHttpRemote(join(ctx.tmp, "skills-remote"), null);
      try {
        const commit = commitSkillRepo(remote, "skills-e2e", {
          "skills/e2e-git/SKILL.md": "---\nname: e2e-git\ndescription: A skill installed from git by the e2e\n---\nSay E2E-GIT.\n",
          "skills/e2e-git/run.sh": { text: "#!/bin/sh\necho e2e\n", exec: true },
        });
        expect(await postFromPage(page, "/api/extensions", { id: "skills-install", on: true })).toBe(200);
        // (the tab reads the switch when it shows: another tab, then this one)
        await page.eval(`document.querySelector('#st-tabs [data-tab="mcp"]').click()`);
        await page.until(`!document.getElementById("st-mcp").hidden`, "Settings > MCP");
        await page.eval(`document.querySelector('#st-tabs [data-tab="skills"]').click()`);
        await page.until(`!!${key("add")} && !document.getElementById("ssk-off")`, "[Add skill] with the switch on");
        await page.eval(`${key("add")}.click()`);
        await page.until(`!document.getElementById("ssk-add")?.hidden && document.activeElement?.id === "ssk-add-url"`, "the add sheet, its URL focused");
        await page.eval(setValue("#ssk-add-url", `${remote.base}skills-e2e.git`));
        await page.eval(`document.getElementById("ssk-add-preview").click()`);
        const pv = `document.querySelector('#ssk-add-list [data-skill="e2e-git"]')`;
        await page.until(`!!${pv}`, "the preview's skill", 30000);
        expect(await page.eval(`[${pv}.querySelector("input").checked, ${pv}.querySelector(".ssk-pv-exec code").textContent, document.querySelector("#ssk-add .ssk-add-commit").textContent.includes(${JSON.stringify(commit.slice(0, 12))})]`))
          .toEqual([true, "run.sh", true]);
        await page.eval(`document.getElementById("ssk-add-go").click()`);
        const r = `document.querySelector('#ssk-list [data-skill="e2e-git"]')`;
        await page.until(`document.getElementById("ssk-add").hidden && !!${r}`, "installed: the sheet closed, its row", 30000);
        expect(await page.eval(`[${r}.dataset.kind, ${r}.querySelector(".ssk-source").textContent, ${r}.querySelector(".ssk-version").textContent, document.getElementById("ssk-msg").textContent]`))
          .toEqual(["git", "git", commit.slice(0, 12), await tr(page, "skills.installed", { names: "e2e-git" })]);
        // ⋯ > Remove: asked (#confirm), then gone
        await page.eval(`${key("more:e2e-git")}.click()`);
        await page.until(`!!${key("remove:e2e-git")}`, "⋯ with Remove");
        await page.eval(`${key("remove:e2e-git")}.click()`);
        await page.until(`!document.getElementById("confirm").hidden`, "the question");
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`!${r} && document.getElementById("ssk-msg").textContent === ${JSON.stringify(await tr(page, "skills.removed", { name: "e2e-git" }))}`, "removed");
      } finally {
        await postFromPage(page, "/api/extensions", { id: "skills-install", on: null });
        // (a step that failed before its Remove: the skill goes too — from here, not the page: no page error for a 404)
        await fetch(`${ctx.srv.base}/api/skills/managed/git%3Ae2e-git`, { method: "DELETE", headers: { "content-type": "application/json" } }).catch(() => {});
        remote.stop();
      }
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
  {
    name: "skills (Stage 11.1h c2): the sheet's npx tab previews o/r with the (fake) CLI and installs e2e-npx (its row: npx, ⋯ without Previous version); Remove",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "skills-install", on: true })).toBe(200);
        await page.eval(`localStorage.setItem("piayn.skills.scope", ""); location.hash = "#settings/skills"`);
        await page.until(`!document.getElementById("settings").hidden && !!${key("add")}`, "Settings > Skills, [Add skill]");
        await page.eval(`${key("add")}.click()`);
        await page.until(`!document.getElementById("ssk-add")?.hidden && !!document.querySelector('[data-ui-key="ssk-add-tab:npx"]')`, "the add sheet");
        await page.eval(`document.querySelector('[data-ui-key="ssk-add-tab:npx"]').click()`);
        await page.until(`!!document.getElementById("ssk-add-npx") && !document.getElementById("ssk-add-cli")`, "the npx tab, its CLI ready");
        await page.eval(setValue("#ssk-add-npx", "o/r"));
        await page.eval(`document.getElementById("ssk-add-preview").click()`);
        const pv = `document.querySelector('#ssk-add-list [data-skill="e2e-npx"]')`;
        await page.until(`!!${pv} && ${pv}.querySelector("input").checked`, "the CLI's skill, ticked", 30000);
        await page.eval(`document.getElementById("ssk-add-go").click()`);
        const r = `document.querySelector('#ssk-list [data-skill="e2e-npx"]')`;
        await page.until(`document.getElementById("ssk-add").hidden && !!${r}`, "installed: the sheet closed, its row", 30000);
        expect(await page.eval(`[${r}.dataset.kind, ${r}.querySelector(".ssk-source").textContent]`)).toEqual(["npx", "npx"]);
        await page.eval(`${key("more:e2e-npx")}.click()`);
        await page.until(`!!${key("remove:e2e-npx")}`, "⋯ with Remove");
        expect(await page.eval(`[!!${key("update:e2e-npx")}, !!${key("rollback:e2e-npx")}]`)).toEqual([true, false]);
        await page.eval(`${key("remove:e2e-npx")}.click()`);
        await page.until(`!document.getElementById("confirm").hidden`, "the question");
        await page.eval(`document.getElementById("cf-ok").click()`);
        await page.until(`!${r}`, "removed", 30000);
      } finally {
        await fetch(`${ctx.fragSrv.base}/api/skills/managed/npx%3Ae2e-npx`, { method: "DELETE", headers: { "content-type": "application/json" } }).catch(() => {});
        await postFromPage(page, "/api/extensions", { id: "skills-install", on: null });
      }
      await page.eval(`location.hash = ""`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
