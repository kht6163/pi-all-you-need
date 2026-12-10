// Stage 11.1r: a bare file name in an answer (Stage 11.1n: no "/" in it, `a.html` in a table under its folder
// `docs/x/`) opens in the viewer from the folder the answer names; a file of that name at the session folder's top wins;
// `name:150` scrolls to its line. The stub model echoes the message, so its answer holds the paths. A name the answer gives no folder for opens
// the project's one file of that name (Stage 11.1s: the list asked fresh — the composer's, made when the session opened,
// before the file, is kept for 2 s at least). Runs on the fragment server; the files,
// made in the new session's project (its folder: the session's), are removed at the end. The names that are not where
// they were first looked for (the session folder's top) are 404s of /view: the browser's network log entries (taken
// here), not the app's errors.
import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, laterSession, layers, submit, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`bare-paths: no project folder for session ${sid}`);
  return proj.path;
}

/** The answer holding `mark` (the stub's echo). */
const answer = (mark: string) => `[...document.querySelectorAll("#col .msg-assistant")].find((n) => n.textContent.includes(${JSON.stringify(mark)}))`;
const TITLE = `document.getElementById("fv-title")?.textContent`;

/** Clicks `answer`'s inline code naming `path` (as the page marks it), then waits for the viewer's title `title`. */
async function openFrom(ctx: E2ECtx, ans: string, path: string, title: string): Promise<void> {
  const { page } = ctx;
  await page.eval(`(() => { const c = ${ans}.querySelector(${JSON.stringify(`code[data-path="${path}"]`)}); if (!c) throw new Error("no code for ${path}"); c.click(); })()`);
  await page.until(`${TITLE} === ${JSON.stringify(title)} && !document.querySelector("#fv-body .fv-error") && ${layers(1)}`, `the viewer on ${title}`).catch(async (e: any) => {
    const shown = await page.eval<string>(`JSON.stringify([${TITLE}, document.querySelector("#fv-body")?.textContent?.slice(0, 200)])`).catch(() => "(no answer)");
    throw new Error(`${e?.message ?? e}; the viewer shows ${shown}`);
  });
}
async function closeViewer(ctx: E2ECtx): Promise<void> {
  await ctx.page.key("Escape", "Escape", 27);
  await ctx.page.until(`document.getElementById("viewer").hidden && ${layers(0)}`, "the viewer closed");
}
/** The page's errors after a step, less the /view 404s of the session `sid` (a bare name looked for where it is not). */
function otherErrors(ctx: E2ECtx, sid: string): string[] {
  const re = new RegExp(`^log \\(network\\): Failed to load resource: the server responded with a status of 404 \\(Not Found\\) \\S+/api/sessions/${sid}/view\\?path=\\S+$`);
  return ctx.page.errors.splice(0).filter((e) => !re.test(e));
}

export default [
  {
    name: "bare-paths (Stage 11.1n): a bare name in an answer's table opens from the folder the answer names, its line too; one at the top wins",
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const root = await projectOf(ctx, sid);
      const tag = `bp${Date.now().toString(36)}`;
      const dir = join(root, tag);
      const top = join(root, `${tag}-top.md`);
      mkdirSync(join(dir, "x"), { recursive: true });
      writeFileSync(join(dir, "x", "a.html"), "<!doctype html><title>a</title><p>bare a</p>\n");
      writeFileSync(join(dir, "x", "c.txt"), Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
      writeFileSync(join(dir, "x", `${tag}-top.md`), "# in the folder\n");
      writeFileSync(top, "# at the top\n");
      try {
        const mark = `${tag} table`;
        await submit(page, [`${mark}: see \`${tag}/x/\``, "", "| file | text | top |", "| --- | --- | --- |", `| \`a.html\` | \`c.txt:150\` | \`${tag}-top.md\` |`].join("\n"));
        await page.until(`!__piayn.busy && ${answer(mark)} && ${answer(mark)}.querySelectorAll("td code[data-path]").length === 3`, "the answer with its table");
        await openFrom(ctx, answer(mark), "a.html", `${tag}/x/a.html`);
        await closeViewer(ctx);
        await openFrom(ctx, answer(mark), "c.txt:150", `${tag}/x/c.txt`);
        await page.until(`document.getElementById("fv-body").scrollTop > 0 && document.querySelector("#fv-body .fv-code")`, "the text scrolled to its line");
        await closeViewer(ctx);
        await openFrom(ctx, answer(mark), `${tag}-top.md`, `${tag}-top.md`);
        await page.until(`document.getElementById("fv-body").textContent.includes("at the top")`, "the top's file");
        await closeViewer(ctx);
        expect(otherErrors(ctx, sid)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(top, { force: true });
      }
    },
  },
  {
    name: "bare-paths (Stage 11.1s): a name the answer gives no folder for opens the project's one file of that name",
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx;
      const root = await projectOf(ctx, sid);
      const tag = `bp${Date.now().toString(36)}`;
      const dir = join(root, tag);
      const name = `${tag}-only.txt`;
      mkdirSync(join(dir, "deep", "y"), { recursive: true });
      writeFileSync(join(dir, "deep", "y", name), "the only one\n");
      try {
        const mark = `${tag} lone`;
        await submit(page, `${mark}: see \`${name}\``);
        await page.until(`!__piayn.busy && ${answer(mark)} && ${answer(mark)}.querySelector("code[data-path]")`, "the answer");
        await openFrom(ctx, answer(mark), name, `${tag}/deep/y/${name}`);
        await page.until(`document.getElementById("fv-body").textContent.includes("the only one")`, "its text");
        await closeViewer(ctx);
        expect(otherErrors(ctx, sid)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
] satisfies E2EStep[];
