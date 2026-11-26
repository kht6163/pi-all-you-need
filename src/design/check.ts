// Design mode's self-check (Stage 4.0e, D189; spec §12): an HTML design's version rendered at phone and desktop sizes
// (tablet when asked) in a private headless Chrome that gets only the page.
//
//  - The sandbox: a ProjectSandboxes entry design-<session id> (as Archify's archify-<id>, src/features/archify.ts)
//    whose workspace, its only read-write folder, is the session's design work/ folder; no network (run()'s default:
//    --unshare-all, no proxy); its own scratch HOME (homes/design-<id>); 60 s, 1 MiB of output. It sees piayn's
//    read-only binds of every command sandbox (src/design/mounts.ts: the runner at /run/piayn/design, Chrome) and
//    nothing of the project, the app, its cookies or tokens: the page is copied in by the server.
//  - The page: the version's HTML with the canvas's CSP put first as a <meta> (CHECK_CSP: what a meta may carry of the
//    canvas's header, src/view.ts HTML_PREVIEW_HEADERS), so it renders under the same rules as in the canvas (inline
//    only, no outside address), written to work/run/page.html (src/design/store.ts startRun).
//  - The runner (src/design/runner/check-runner.mjs) prints one JSON result; its screenshots are read back from
//    work/run/out by the server (store.ts readInsideBytes: not a link, the opened file inside the session's folder — not
//    "inside out/", a folder the sandbox could have swapped for a link; a PNG by its signature, sniffImage)
//    and stored with the version (check/<id>/v<n>/ by store.saveCheck, which also sets the version's check {status, at}).
//    Every string of the result is cut and masked; the run folder's path is taken out of it.
//  - status: pass (no console error or uncaught exception, no blocked request, nothing wider than the viewport), fail,
//    or skipped (no Chrome on the host: PIAYN_ARCHIFY_CHROME, src/archify.ts chromeDir; the browser could not run; the
//    run timed out).
//  - One check at a time per session. A deleted session's sandbox is released and its scratch HOME removed (its folder
//    goes with the design store's own hook, src/features/design.ts).
import { rmSync } from "node:fs";
import { join } from "node:path";
import { onSessionDeleted } from "../agent.ts";
import { maskClip } from "../mask.ts";
import { run as sandboxRun, type ProjectSandboxes } from "../project-sandbox.ts";
import { sniffImage } from "../upload.ts";
import { DEFAULT_VIEWPORTS, isViewport, VIEWPORTS, type Viewport } from "./limits.ts";
import { DESIGN_RUNNER_MOUNT, designChromeEnv } from "./mounts.ts";
import { readInsideBytes, type DesignStore, type DesignVersion } from "./store.ts";

export const CHECK_TIMEOUT_MS = 60_000;
const OUTPUT_MAX = 1024 * 1024;
const SHOT_MAX = 16 * 1024 * 1024;
export const designSandboxId = (cid: string) => `design-${Number(cid)}`;

/** The canvas's CSP as a <meta> can carry it (no sandbox, frame-ancestors: header-only). */
export const CHECK_CSP = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const META = `<meta http-equiv="Content-Security-Policy" content="${CHECK_CSP}">`;

/** The page with CHECK_CSP's <meta> first (placed as src/design/inspector.ts withInspector places the inspector). */
export function withCheckCsp(html: string): string {
  let done = false;
  return new HTMLRewriter()
    .on("*", { element(e) { if (done) return; done = true; if (e.tagName === "html") e.prepend(META, { html: true }); else e.before(META, { html: true }); } })
    .onDocument({ end(d) { if (!done) d.append(META, { html: true }); } })
    .transform(html);
}

export type ViewportCheck = {
  size: string; shot?: string; errors: string[]; blocked: string[]; overflow: string[];
  pids: number; duplicatePids: string[]; lowContrast: number; height?: number;
  /** (Stage 4.2c, D202) a page carrying the project's design system: its colors, and the colors shown outside them. */
  system?: { colors: number; offColors: number; first: string[] };
};
export type CheckResult = { status: "pass" | "fail" | "skipped"; reason?: string; viewports: ViewportCheck[] };
export type CheckRun = { result: CheckResult; shots: { name: string; bytes: Uint8Array }[]; version?: DesignVersion };

const strList = (v: unknown, clean: (s: string) => string, max = 20): string[] => Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, max).map(clean) : [];
const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0;

/** The runner's output as a CheckResult: only known fields, every string cut and masked, only the sizes asked for. */
export function readRunnerOutput(stdout: string, sizes: readonly string[], runDir: string): CheckResult | undefined {
  const at = stdout.indexOf("{");
  let j: any;
  try { j = at >= 0 ? JSON.parse(stdout.slice(at)) : undefined; } catch { return undefined; }
  if (!j || typeof j !== "object") return undefined;
  const clean = (s: string) => maskClip(s.split(`file://${runDir}/`).join("").split(`${runDir}/`).join(""), 300);
  const viewports: ViewportCheck[] = [];
  for (const size of sizes) {
    const v = Array.isArray(j.viewports) ? j.viewports.find((x: any) => x?.size === size) : undefined;
    if (!v) continue;
    viewports.push({
      size, ...(v.shot === `${size}.png` ? { shot: v.shot } : {}),
      errors: strList(v.errors, clean), blocked: strList(v.blocked, clean), overflow: strList(v.overflow, clean, 5),
      pids: count(v.pids), duplicatePids: strList(v.duplicatePids, clean), lowContrast: count(v.lowContrast),
      ...(count(v.height) ? { height: count(v.height) } : {}),
      ...(v.system && typeof v.system === "object" ? { system: { colors: count(v.system.colors), offColors: count(v.system.offColors), first: strList(v.system.first, clean, 5) } } : {}),
    });
  }
  if (j.status === "skipped") return { status: "skipped", reason: typeof j.reason === "string" ? clean(j.reason) : "skipped", viewports };
  if (j.status !== "pass" && j.status !== "fail") return undefined;
  // (the server's own verdict over what it kept, not the runner's word)
  const bad = viewports.length < sizes.length || viewports.some((v) => v.errors.length || v.blocked.length || v.overflow.length);
  return { status: bad ? "fail" : "pass", viewports };
}

export type DesignCheckerDeps = { store: DesignStore; sandboxes: ProjectSandboxes; homesDir: string; log: (...a: unknown[]) => void };

export function designChecker(deps: DesignCheckerDeps) {
  const chains = new Map<string, Promise<unknown>>();
  const locked = <T>(cid: string, f: () => Promise<T>): Promise<T> => {
    const prev = chains.get(cid) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(f);
    const tail = next.catch(() => {});
    chains.set(cid, tail);
    void tail.then(() => { if (chains.get(cid) === tail) chains.delete(cid); });
    return next;
  };

  onSessionDeleted(async (cid) => {
    const id = designSandboxId(cid);
    deps.sandboxes.release(id);
    try { rmSync(join(deps.homesDir, id), { recursive: true, force: true }); } catch {}
  });

  /** Renders the page (an HTML design's version `n`) in the sandbox; no store write. */
  const render = async (cid: string, html: string, sizes: readonly string[], signal?: AbortSignal): Promise<{ result: CheckResult; shots: { name: string; bytes: Uint8Array }[] }> => {
    const env = designChromeEnv();
    if (!env) return { result: { status: "skipped", reason: "no browser", viewports: [] }, shots: [] };
    const run = deps.store.startRun(cid, withCheckCsp(html));
    try {
      const sb = deps.sandboxes.get({ id: designSandboxId(cid), path: run.work });
      const argv = ["bun", `${DESIGN_RUNNER_MOUNT}/check-runner.mjs`, "--page", "run/page.html", "--out", "run/out", "--viewports", sizes.join(",")];
      const r = await sandboxRun(sb, argv, { timeoutMs: CHECK_TIMEOUT_MS, maxBytes: OUTPUT_MAX, env, ...(signal ? { signal } : {}) });
      if (r.timedOut) return { result: { status: "skipped", reason: `the check did not finish in ${CHECK_TIMEOUT_MS / 1000} s`, viewports: [] }, shots: [] };
      if (r.code === null) return { result: { status: "skipped", reason: "stopped", viewports: [] }, shots: [] };
      const result = readRunnerOutput(r.stdout, sizes, run.dir);
      if (!result) {
        deps.log(`design check of session ${cid}: no result (exit ${r.code}): ${maskClip(r.stderr, 300, { end: true, ...(r.truncated ? { cut: "end" as const } : {}) })}`);
        return { result: { status: "skipped", reason: "the check gave no result", viewports: [] }, shots: [] };
      }
      const shots: { name: string; bytes: Uint8Array }[] = [];
      for (const v of result.viewports) {
        if (!v.shot) continue;
        // (base: the session's folder, which the sandbox never sees — not run/ or out/, which it could have made links)
        const b = readInsideBytes(deps.store.folderOf(cid), join(run.dir, "out", v.shot), SHOT_MAX);
        if (b && sniffImage(b) === "image/png") shots.push({ name: v.shot, bytes: b }); else delete v.shot;
      }
      return { result, shots };
    } finally { deps.store.endRun(cid); }
  };

  return {
    /**
     * Checks version `n` of the HTML design `id` and stores the result with it. undefined: no such version (or not an
     * HTML design).
     */
    check(cid: string, id: string, n: number, viewports: readonly Viewport[] = DEFAULT_VIEWPORTS, signal?: AbortSignal): Promise<CheckRun | undefined> {
      return locked(String(Number(cid)), async () => {
        const v = await deps.store.readVersion(cid, id, n);
        if (!v || v.design.source !== "html") return undefined;
        const sizes = [...new Set(viewports.filter(isViewport))].map((k) => VIEWPORTS[k]);
        const { result, shots } = await render(cid, v.html, sizes.length ? sizes : DEFAULT_VIEWPORTS.map((k) => VIEWPORTS[k]), signal);
        const version = await deps.store.saveCheck(cid, id, n, result, shots);
        return { result, shots, ...(version ? { version } : {}) };
      });
    },
  };
}
export type DesignChecker = ReturnType<typeof designChecker>;
