// Stage 8.1d (D415): the first React island in the real page. The bundle (web/main.tsx, track B's build) runs after
// app.js, fills window.PiaynBridge; since Stage 8.7g (D426) the settings dialog is React (island "settings") and
// Settings > General's pane draws the about card in its #sg-about-card; it shows GET /api/version's rows there with the vanilla card's ids, classes and ARIA, and a language switch redraws it
// through useT.
import { expect } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, setValueAt, tr, type E2EStep } from "../helpers/e2e.ts";

const CARD = `(() => {
  const s = document.getElementById("sg-about-card"), h = document.getElementById("sg-about-h"), m = document.getElementById("sg-about-msg");
  return { labelled: s.getAttribute("aria-labelledby"), kids: [...s.children].map((n) => n.tagName + "#" + n.id + "." + n.className),
    h: h.textContent, rows: [...document.querySelectorAll("#sg-about > *")].map((n) => n.tagName + ":" + n.textContent),
    msg: [m.getAttribute("role"), m.hidden], islands: !!document.querySelector("#settings .st-panel") }; // (Stage 8.9f, D438: the dialog is a part, no islands)
})()`;

export default [
  {
    name: "about card: React draws Settings > General > About from /api/version (Stage 8.1d)",
    run: async (ctx) => {
      const { page } = ctx;
      await freshSession(ctx); // a fresh load of the app (an earlier module may leave about:blank)
      const v = await page.eval<{ version: string; commit?: string; bun: string; install: string }>(`fetch("/api/version").then((r) => r.json())`);
      await page.eval(`location.hash = "#settings/general"`);
      await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-general").hidden && document.querySelectorAll("#sg-about dd").length === 4 && !!document.getElementById("sg-update")`, "Settings > General with the about rows and the update block");
      const commit = v.commit ?? await tr(page, "about.noCommit");
      expect(await page.eval(CARD)).toEqual({
        labelled: "sg-about-h", kids: ["H3#sg-about-h.card-title", "DL#sg-about.about-list", "P#sg-about-msg.pv-meta error", "DIV#sg-update.sg-update"], // (Stage 10.9o: the update block)
        h: await tr(page, "settings.about"),
        rows: [`DT:${await tr(page, "about.version")}`, `DD:${v.version}`, `DT:${await tr(page, "about.commit")}`, `DD:${commit}`, `DT:${await tr(page, "about.install")}`, `DD:${await tr(page, `about.install.${v.install}`)}` /* (Stage 10.9o, D551: how it was installed) */, `DT:${await tr(page, "about.bun")}`, `DD:${v.bun}`],
        msg: ["status", true], islands: true,
      });
      // a language switch: React redraws the title (no relocalize handler)
      const lang = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        await page.eval(`PiaynI18n.setLocale("ja", { persist: false })`);
        await page.until(`PiaynI18n.locale() === "ja" && document.getElementById("sg-about-h").textContent === PiaynI18n.t("settings.about")`, "the title in Japanese");
      } finally { await page.eval(`PiaynI18n.setLocale(${JSON.stringify(lang)}, { persist: false })`); }
      await page.until(`PiaynI18n.locale() === ${JSON.stringify(lang)} && document.getElementById("sg-about-h").textContent === PiaynI18n.t("settings.about")`, "the title back");
      // (Stage 8.2a, D417) a React settings tab: empty until it first shows, then its lazy chunk draws the pane (CSP: an
      // own-origin module chunk) — Settings > LSP, no server used yet
      expect(await page.eval(`[document.getElementById("st-lsp").childElementCount, !!document.querySelector("#settings .st-panel")]`)).toEqual([0, true]);
      await page.eval(`document.getElementById("st-tab-lsp").click()`);
      await page.until(`location.hash === "#settings/lsp" && !document.getElementById("st-lsp").hidden && document.getElementById("slsp-list")?.textContent === PiaynI18n.t("lsp.empty")`, "Settings > LSP drawn by its chunk");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
    },
  },
  {
    // (Stage 11.1l; D564's files) Settings > General: the global SYSTEM.md / APPEND_SYSTEM.md; Settings > Projects: each
    // project's (its .piayn/ file winning), the path's copy button the size of the row's other icon buttons
    name: "about card: the SYSTEM.md / APPEND_SYSTEM.md in use, global and per project, with Copy path (Stage 11.1l), Edit (12.5h) and another tab's save (12.5j)",
    run: async (ctx) => {
      const { page } = ctx;
      const home = realpathSync(join(ctx.tmp, "frag-home")), proj = join(home, "workspace");
      const sys = join(home, "SYSTEM.md"), app = join(proj, ".piayn", "APPEND_SYSTEM.md");
      writeFileSync(sys, "global system words");
      mkdirSync(join(proj, ".piayn"), { recursive: true });
      writeFileSync(app, "project append words");
      const lines = (sel: string) => `[...document.querySelectorAll(${JSON.stringify(sel)} + " .sysf-line .sysf-text")].map((n) => n.textContent)`;
      try {
        await freshSession(ctx);
        await page.eval(`location.hash = "#settings/general"`);
        await page.until(`${lines("#sg-system-card")}.length === 2`, "Settings > General's two lines");
        expect(await page.eval(`[document.getElementById("sg-system-h").textContent, ${lines("#sg-system-card")}]`)).toEqual([
          await tr(page, "sysfiles.title"),
          [`SYSTEM.md: ${await tr(page, "sysfiles.global")} · ${sys}`, `APPEND_SYSTEM.md: ${await tr(page, "sysfiles.none")}`],
        ]);
        await page.eval(`document.getElementById("st-tab-projects").click()`);
        const row = `[...document.querySelectorAll(".sp-row")].find((r) => r.querySelector(".sp-path")?.textContent === ${JSON.stringify(proj)})`;
        await page.until(`(${row})?.querySelectorAll(".sysf-line").length === 2`, "the project's two lines");
        expect(await page.eval(`[...(${row}).querySelectorAll(".sysf-line .sysf-text")].map((n) => n.textContent)`)).toEqual([
          `SYSTEM.md: ${await tr(page, "sysfiles.global")} · ${sys}`, `APPEND_SYSTEM.md: ${await tr(page, "sysfiles.project")} · ${app}`,
        ]);
        // the copy button: the row's icon-btn size; a click copies the path (the page's copyText, replaced here)
        expect(await page.eval(`(() => { const r = ${row}, a = r.querySelector('[data-sysf-copy="append"]').getBoundingClientRect(), b = r.querySelector(".sp-actions .icon-btn").getBoundingClientRect(); return [a.width === b.width, a.height === b.height]; })()`)).toEqual([true, true]);
        await page.eval(`(() => { window.__realCopy = window.copyText; window.copyText = async (s) => { window.__copied = s; return true; }; (${row}).querySelector('[data-sysf-copy="append"]').click(); })()`);
        try {
          await page.until(`window.__copied === ${JSON.stringify(app)} && !(${row}).querySelector(".sysf-msg").hidden`, "the path copied");
        } finally { await page.eval(`(() => { window.copyText = window.__realCopy; delete window.__copied; delete window.__realCopy; })()`); }
        // (Stage 12.5h, D646) Edit: the editor opens below the lines with the file's text, focused, inside the row (no
        // page overflow); Save writes the file and the status line says so
        await page.eval(`(${row}).querySelector('[data-sysf-editbtn="append"]').click()`);
        const area = `(${row}).querySelector("textarea.sysf-area")`;
        await page.until(`${area}?.value === "project append words"`, "the editor with the file's text");
        await page.until(`document.activeElement === ${area}`, "the editor focused");
        expect(await page.eval(`(() => { const a = ${area}.getBoundingClientRect(), r = (${row}).getBoundingClientRect(); return [a.left >= r.left - 0.5, a.right <= r.right + 0.5, document.documentElement.scrollWidth <= document.documentElement.clientWidth]; })()`)).toEqual([true, true, true]);
        await page.eval(setValueAt(area, "edited in the browser"));
        await page.eval(`(${row}).querySelector("button.sysf-save").click()`);
        await page.until(`!(${row}).querySelector(".sysf-edit") && (${row}).querySelector(".sysf-msg").textContent !== ""`, "saved");
        expect(readFileSync(app, "utf8")).toBe("edited in the browser");
        // (Stage 12.5j) a save in another tab (another client's PUT here) reaches this one over its stream at once: an
        // open editor not typed in shows the new text; one typed in keeps its text and says the file changed; the
        // lines follow a removal without the pane shown again
        const base = ctx.fragSrv.base;
        const pid = String(((await (await fetch(`${base}/api/projects`)).json()) as any).projects.find((x: any) => x.path === proj)?.id);
        const F = `${base}/api/system-files/file?kind=append&project=${pid}`;
        const other = async (text: string) => {
          const version = ((await (await fetch(F)).json()) as any).version;
          expect((await fetch(F, { method: "PUT", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ text, version }) })).status).toBe(200);
        };
        await page.eval(`(${row}).querySelector('[data-sysf-editbtn="append"]').click()`);
        await page.until(`${area}?.value === "edited in the browser"`, "the editor again");
        await other("from another tab");
        await page.until(`${area}?.value === "from another tab"`, "the untouched editor shows the other tab's text");
        await page.eval(setValueAt(area, "typed here"));
        await other("from another tab again");
        await page.until(`(${row}).querySelector(".sysf-changed") !== null`, "the edited editor says the file changed");
        expect(await page.eval(`${area}.value`)).toBe("typed here");
        await page.eval(`(${row}).querySelector("button.sysf-cancel").click()`);
        await other("");
        await page.until(`(${row}).querySelector('[data-sysf-kind="append"] .sysf-text').textContent === ${JSON.stringify(`APPEND_SYSTEM.md: ${await tr(page, "sysfiles.none")}`)}`, "the lines follow the removal");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden`, "settings closed");
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(sys, { force: true });
        rmSync(app, { force: true });
      }
    },
  },
] satisfies E2EStep[];
