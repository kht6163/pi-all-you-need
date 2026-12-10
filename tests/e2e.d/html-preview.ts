// Stage 3.8o: the file viewer previews an HTML file in a sandboxed frame of GET /html (an opaque origin, no network:
// view.ts HTML_PREVIEW_HEADERS), "Source" shows its text, and a real Archify diagram (made here by the vendored CLI's
// `deliver`, Stage 3.8n) draws under that CSP without a violation (opened as the page, where page.errors sees it). A probe
// page posts that its script runs while it cannot reach the app (fetch refused, no cookies, no parent DOM). Runs on the fragment server like files.ts; its folders, made in the new session's project, are removed at the end;
// the last step leaves the page on the diagram (the next module loads the app again).
import { expect } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, laterSession, layers, leave, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const ARCHIFY = join(import.meta.dir, "..", "..", "vendor", "archify");
async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`html-preview: no project folder for session ${sid}`);
  return proj.path;
}

const PROBE = `<!doctype html><title>probe</title><body><p id="out">static</p><script>
const out = document.getElementById("out");
out.textContent = "script ran";
let parentDom = "blocked"; try { parentDom = String(parent.document.title); } catch {}
let cookies = "none"; try { cookies = "read:" + document.cookie; } catch {}
fetch("/api/me").then(() => "fetched", () => "fetch refused").then((f) => { parent.postMessage({ probe: [f, cookies, parentDom, String(origin), out.textContent].join("|") }, "*"); });
</script></body>`;

export default [
  {
    name: "html-preview (Stage 3.8o): an HTML file opens as a sandboxed preview whose script runs but reaches nothing; Source shows the text",
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const dir = join(await projectOf(ctx, sid), "hp-probe");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "probe.html"), PROBE);
      try {
        // the frame cannot be read from here (an opaque origin, and Chrome runs it in its own process): it posts its findings
        await page.eval(`(() => { window.__hpProbe = null; window.addEventListener("message", (e) => { if (e.data && e.data.probe) window.__hpProbe = e.data.probe; }); })()`);
        await page.eval(`__piayn.openFileViewer(${JSON.stringify(join(dir, "probe.html"))})`);
        await page.until(`document.querySelector("#fv-body iframe.fv-frame") && !document.getElementById("fv-mode").hidden && ${layers(1)}`, "the preview frame");
        expect(await page.eval(`(() => { const f = document.querySelector("#fv-body iframe.fv-frame"); return [f.getAttribute("sandbox"), new URL(f.src).pathname.endsWith("/html"), document.getElementById("fv-mode").textContent]; })()`))
          .toEqual(["allow-scripts allow-downloads", true, await tr(page, "viewer.source")]);
        await page.until(`window.__hpProbe`, "the probe's message");
        expect(await page.eval(`window.__hpProbe`)).toBe("fetch refused|none|blocked|null|script ran");
        await page.eval(`document.getElementById("fv-mode").click()`);
        await page.until(`!document.querySelector("#fv-body iframe") && document.querySelector("#fv-body .fv-code") && document.getElementById("fv-body").textContent.includes("script ran")`, "the source");
        expect(await page.eval(`document.getElementById("fv-mode").textContent`)).toBe(await tr(page, "viewer.rendered"));
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("viewer").hidden && ${layers(0)}`, "the viewer closed");
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    // Stage 4.7w (D233): the image and a frame /view did not read (too large to show as text) are asked again; a file
    // the server may not read shows the error's text in place of the broken image and of the blank frame
    name: "html-preview (Stage 4.7w): an image and a large HTML file the server cannot read show file_no_access's text",
    async run(ctx) {
      if (process.getuid?.() === 0) return; // root reads anything
      const sid = await laterSession(ctx);
      const { page } = ctx;
      const dir = join(await projectOf(ctx, sid), "hp-locked");
      mkdirSync(dir, { recursive: true });
      const png = join(dir, "l.png"), big = join(dir, "big.html");
      writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
      writeFileSync(big, `<p>${"x".repeat(512 * 1024)}</p>`);
      chmodSync(png, 0o000);
      chmodSync(big, 0o000);
      const before = page.errors.length;
      try {
        const want = await page.eval<string>(`PiaynI18n.t("viewer.failed", { error: window.PiaynLib.requestErrorText("file_no_access") })`);
        expect(want).toContain(await tr(page, "err.file_no_access"));
        for (const p of [png, big]) {
          await page.eval(`__piayn.openFileViewer(${JSON.stringify(p)})`);
          await page.until(`(() => { const e = document.querySelector("#fv-body .fv-error"); return !!e && e.textContent === ${JSON.stringify(want)} && !document.querySelector("#fv-body img, #fv-body iframe"); })()`, `the error text for ${p}`);
        }
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("viewer").hidden && ${layers(0)}`, "the viewer closed");
        // the 403 answers this step asks for are the browser's network log entries, not the app's errors: only those are dropped
        const mine = page.errors.splice(before);
        expect(mine.filter((e) => !/^log \(network\): Failed to load resource: the server responded with a status of 403\b/.test(e))).toEqual([]);
        expect(page.errors).toEqual([]);
      } finally {
        chmodSync(png, 0o644);
        chmodSync(big, 0o644);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: "html-preview (Stage 3.8o): an Archify diagram (larger than the text view's cap) draws in the preview without a CSP error",
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx;
      const dir = join(await projectOf(ctx, sid), "hp-archify");
      mkdirSync(dir, { recursive: true });
      try {
        writeFileSync(join(dir, "c.json"), readFileSync(join(ARCHIFY, "examples", "agent-tool-call.workflow.json")));
        const r = Bun.spawnSync([process.execPath, join(ARCHIFY, "bin", "archify.mjs"), "deliver", "workflow", "c.json", "d.html", "--quality", "showcase", "--json"],
          { cwd: dir, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, ARCHIFY_UPDATE_CHECK_DISABLED: "1" } });
        expect(r.exitCode).toBe(0);
        await page.eval(`__piayn.openFileViewer(${JSON.stringify(join(dir, "d.html"))})`);
        // (Stage 4.7w) too large to show as text: the frame gets its src once the html route's check passed
        await page.until(`document.querySelector("#fv-body iframe.fv-frame")?.getAttribute("src") && ${layers(1)}`, "the preview frame");
        expect(page.errors).toEqual([]);
        // the frame runs in its own process, out of this page's reach (its console too): the same response, opened as
        // the page itself, is just as sandboxed (the CSP header) and shows its DOM and its CSP errors here
        const src = await page.eval<string>(`document.querySelector("#fv-body iframe.fv-frame").src`);
        await leave(page, src);
        await page.until(`location.pathname.endsWith("/html") && document.readyState === "complete" && document.querySelectorAll("svg").length > 0`, "the diagram drawn");
        expect(await page.eval(`[String(origin), (() => { try { localStorage.length; return "storage"; } catch { return "no storage"; } })()]`)).toEqual(["null", "no storage"]);
        await Bun.sleep(300); // the viewer's scripts settle (a late violation would show)
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
] satisfies E2EStep[];
