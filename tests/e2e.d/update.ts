// Stage 10.9o (D548, D549): Settings > General > About's update block in Chrome, on the fragment server with a loopback
// GitHub (tests/helpers/fake-github.ts on the port this module chose at load: never GitHub) and a temporary checkout (a
// clone of the fake's anonymous git-http-backend repository, at a path chosen at load under the test run's TMPDIR, made
// and removed by the steps; the server takes both from PIAYN_UPDATE_SOURCE / PIAYN_UPDATE_ROOT, stub only). The
// checkout's HEAD says 0.0.0 (the server found no checkout when it started: no restart to show before the update), two
// releases are newer. The steps: the daily look off (the server's first look is an hour away, PIAYN_UPDATE_FIRST_MS:
// nothing tried the port before the fake listened, nothing makes [Check] too soon); [Check for updates] in the page;
// the gear's dot (the providers' dot, no colour) and the gear opening General; the notes folded, then open, their
// markup text; [Update] -> the confirmation (its button outlined, red) -> the server is not supervised, so "restart it yourself", the checkout's HEAD at the tag,
// the dot gone; 390 px: nothing wider than the window. It leaves the daily look off (harmless: this server's other
// modules check nothing). Without git-http-backend the steps check nothing. (Stage 11.4k) A changed file (no [Update],
// the reason, what to run by hand) is the component's (tests/web-update.test.tsx) and the server's
// (tests/update-apply.test.ts "refused before anything moves") to check: here it cost a 10 s wait for the status's cache.
import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshSession, viewport, type E2EStep } from "../helpers/e2e.ts";
import { fakeGithub, ghRelease, type FakeGithub } from "../helpers/fake-github.ts";
import { gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "../helpers/git-remote.ts";

/** The loopback GitHub's port, chosen at load outside the kernel's ephemeral range (the server starts after the load). */
const GH_PORT = 20000 + Math.floor(Math.random() * 12000);
const REPO = "piayn-e2e/piayn";
/** The checkout the server updates (made by the first step; nothing is written at load). */
const CHECKOUT = join(tmpdir(), `piayn-e2e-update-${process.pid}-${GH_PORT}`);
export const serverEnv = { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${GH_PORT}/piayn-e2e/piayn`, PIAYN_UPDATE_ROOT: CHECKOUT, PIAYN_UPDATE_FIRST_MS: "3600000" }; // (REPO)

/** Markup a release note may hold: drawn as text, never as elements. */
const EVIL = `Fixes.\n<script>window.__updPwned = 1</script>\n<img src=x onerror="window.__updPwned = 2">\n[link](javascript:alert(1))`;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const vis = (id: string) => `(() => { const n = document.getElementById(${JSON.stringify(id)}); return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
const txt = (id: string) => `(document.getElementById(${JSON.stringify(id)}) || {}).textContent`;
const general = `!document.getElementById("settings").hidden && !document.getElementById("st-general").hidden && location.hash === "#settings/general"`;
let made: { gh: FakeGithub; remote: GitHttpRemote; tag: string } | undefined;

export default [
  {
    name: "update (Stage 10.9o): [Check for updates] -> a newer release; the notes folded, their markup text; the gear's dot opens General",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      if (!HTTP_BACKEND) return;
      const base = ctx.fragSrv.base;
      const remote = gitHttpRemote(join(ctx.tmp, "upd-remote"), null);
      let gh: FakeGithub;
      try { gh = fakeGithub({ repo: REPO, git: remote, releases: [ghRelease("v2026.1.2", EVIL), ghRelease("v2026.1.1")], port: GH_PORT }); } catch (e) { remote.stop(); throw new Error(`the loopback GitHub's port ${GH_PORT} (chosen at load) is taken; run again: ${e}`); }
      made = { gh, remote, tag: "" };
      // the official repository: 0.0.0 on main, then two releases (each its package.json at its version)
      const bare = remote.repo(REPO), work = join(ctx.tmp, "upd-work");
      gitIn(ctx.tmp, ["init", "-q", "-b", "main", work]);
      mkdirSync(join(work, "src"));
      writeFileSync(join(work, "src", "start-check.ts"), "process.exit(0);\n"); // (the start check before a restart: it starts)
      const commit = (version: string) => {
        writeFileSync(join(work, "package.json"), JSON.stringify({ name: "piayn-e2e", version }));
        writeFileSync(join(work, "notes.txt"), `at ${version}\n`);
        gitIn(work, ["add", "-A"]);
        gitIn(work, ["commit", "-qm", `at ${version}`]);
      };
      commit("0.0.0");
      const start = gitIn(work, ["rev-parse", "HEAD"]).trim();
      for (const v of ["2026.1.1", "2026.1.2"]) { commit(v); gitIn(work, ["tag", "-a", `v${v}`, "-m", `notes of ${v}`]); }
      gitIn(work, ["push", "-q", bare, `${start}:refs/heads/main`, "--tags"]);
      for (const v of ["2026.1.1", "2026.1.2"]) gh.tagRefs.set(`v${v}`, { sha: gitIn(bare, ["rev-parse", `refs/tags/v${v}`]).trim(), type: "tag" });
      made.tag = gitIn(bare, ["rev-parse", "refs/tags/v2026.1.2^{commit}"]).trim();
      gitIn(ctx.tmp, ["clone", "-q", "--no-tags", bare, CHECKOUT]);
      // the daily look off (the first look is an hour away: nothing checked yet)
      expect((await fetch(`${base}/api/update`, { method: "POST", headers: H(base), body: JSON.stringify({ auto: false }) })).status).toBe(200);
      const st = await (await fetch(`${base}/api/update`)).json() as any;
      expect([st.source, st.available, st.disk, st.checkedAt, st.lastError]).toEqual([REPO, false, { version: "0.0.0" }, undefined, undefined]);
      // Settings > General: the block, nothing checked yet in this server's eyes; [Check for updates] in the page
      await page.eval(`location.hash = "#settings/general"`);
      await page.until(`${general} && ${vis("sg-update-check")} && ${txt("sg-update-status")} !== ""`, "the update block");
      expect(await page.eval(`document.getElementById("settings-btn").hasAttribute("data-unread")`)).toBe(false);
      await page.eval(`document.getElementById("sg-update-check").click()`);
      // a newer release, [Update] (the checkout is clean)
      await page.until(`${txt("sg-update-status")} === PiaynI18n.t("update.available", { version: "2026.1.2" }) && ${vis("sg-update-apply")} && !${vis("sg-update-commands")}`, "a newer release, [Update]");
      // the notes: folded, then open; their markup is text; one link per release (the server's GitHub URL)
      const tg = `document.getElementById("sg-update-notes-toggle")`;
      expect(await page.eval(`[${tg}.getAttribute("aria-expanded"), ${vis("sg-update-notes")}]`)).toEqual(["false", false]);
      await page.eval(`${tg}.click()`);
      await page.until(`${tg}.getAttribute("aria-expanded") === "true" && ${vis("sg-update-notes")}`, "the notes open");
      expect(await page.eval(`(() => { const n = document.getElementById("sg-update-notes"); return [n.querySelectorAll("script, img").length, n.textContent.includes(${JSON.stringify(EVIL)}), [...n.querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.rel]), window.__updPwned ?? null]; })()`))
        .toEqual([0, true, ["v2026.1.2", "v2026.1.1"].map((t) => [`https://github.com/${REPO}/releases/tag/${t}`, "noopener noreferrer"]), null]);
      // closed: the gear has its dot (the SSE event), and opens General (its tab's dot)
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden && document.getElementById("settings-btn").hasAttribute("data-unread")`, "the gear's dot");
      await page.eval(`document.getElementById("settings-btn").click()`);
      await page.until(`${general} && ${vis("sg-update-status")} && document.getElementById("st-tab-general").hasAttribute("data-unread")`, "the gear opened General (its tab's dot)");
    },
  },
  {
    name: "update (Stage 10.9o): [Update] (390 px: it fits) -> the confirmation -> restart it yourself, the checkout at the tag",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      if (!made) return;
      await page.until(`${general} && ${vis("sg-update-apply")} && !${vis("sg-update-commands")}`, "[Update]");
      expect(await page.eval(`[...document.querySelectorAll("#sg-update .btn-primary")].map((b) => b.id)`)).toEqual(["sg-update-apply"]);
      // 390 px: the block, its notes open, fits the window
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`${general} && ${vis("sg-update-notes")}`, "the block at 390 px");
        expect(await page.eval(`(() => { const b = document.getElementById("sg-update"), r = b.getBoundingClientRect(); return [r.right <= innerWidth + 0.5, b.scrollWidth <= b.clientWidth + 1, document.documentElement.scrollWidth <= innerWidth]; })()`)).toEqual([true, true, true]);
      } finally { await viewport(page, null); }
      // [Update]: the confirmation's button is outlined and red (the card's [Update] is the one filled button)
      await page.eval(`document.getElementById("sg-update-apply").click()`);
      await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-ok").textContent === PiaynI18n.t("update.apply")`, "the confirmation");
      expect(await page.eval(`[document.getElementById("cf-ok").className, document.getElementById("cf-body").textContent === PiaynI18n.t("update.confirmManual", { from: "0.0.0", to: "2026.1.2", repo: ${JSON.stringify(REPO)} })]`)).toEqual(["btn btn-outline danger", true]);
      await page.eval(`document.getElementById("cf-ok").click()`);
      // not supervised (a test server): restart it yourself; the checkout at the tag; nothing newer, so no dot
      await page.until(`${txt("sg-update-msg")} === PiaynI18n.t("update.doneManual") && ${txt("sg-update-status")} === PiaynI18n.t("update.restartNeeded", { version: "2026.1.2" })`, "restart it yourself");
      expect(gitIn(CHECKOUT, ["rev-parse", "HEAD"]).trim()).toBe(made.tag);
      await page.until(`!document.getElementById("settings-btn").hasAttribute("data-unread") && !document.getElementById("sg-update-apply")`, "the dot gone");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
    },
  },
  {
    name: "update (Stage 10.9o): the loopback GitHub stops; the checkout goes",
    async run() {
      if (!made) return;
      made.gh.stop();
      made.remote.stop();
      rmSync(CHECKOUT, { recursive: true, force: true });
      made = undefined;
    },
  },
] satisfies E2EStep[];
