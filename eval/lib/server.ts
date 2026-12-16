// Stage 12.6a (D649): a trial's home and server. A real trial's server is `piayn serve` of the checkout under test with
// no PIAYN_STUB (the operator's model, the user's PATH) and every test pin still on (tests/helpers/server.ts serverEnv:
// no gh, ssh, push, MCP, web, update, cache keeper); a check's (eval check) is the stub server. The key: the home's
// data/provider-key is a symbolic link to the operator's (never read, copied or printed here; design §2.2, as BCT did).
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { freePort, reapAfterExit, serverEnv, serveArgs } from "../../tests/helpers/server.ts";

export const PROJECT_ID = "pappmain001";
/** The operator's piayn home (models, provider, prices, the key link). */
export const OPERATOR_HOME = join(homedir(), ".piayn");

export type HomeOptions = { real: boolean; source?: string; project: string; extensions?: Record<string, boolean> };

/**
 * Fills a trial home: data/projects.json (the one project), data/extensions.json (the task's choices); for a real
 * trial, copies of models.json, data/provider.json and data/prices.json (no key in them) and the key link.
 */
export function prepareHome(home: string, o: HomeOptions): void {
  const data = join(home, "data");
  mkdirSync(data, { recursive: true, mode: 0o700 });
  writeFileSync(join(data, "projects.json"), JSON.stringify({ v: 1, projects: [{ id: PROJECT_ID, path: realpathSync(o.project), name: "", color: null, createdAt: 1, lastUsed: 1 }] }), { mode: 0o600 });
  if (o.extensions && Object.keys(o.extensions).length) writeFileSync(join(data, "extensions.json"), JSON.stringify({ version: 1, on: o.extensions }), { mode: 0o600 });
  if (!o.real) return;
  const src = o.source ?? OPERATOR_HOME;
  for (const f of ["models.json", "data/provider.json", "data/prices.json"]) if (existsSync(join(src, f))) copyFileSync(join(src, f), join(home, f));
  if (existsSync(join(src, "data", "provider-key"))) symlinkSync(join(src, "data", "provider-key"), join(data, "provider-key"));
}

/** The operator's default model and thinking (data/provider.json defaultModel; no key in that file). */
export function operatorModel(source = OPERATOR_HOME): { model?: string; thinking?: string } {
  try {
    const d = (JSON.parse(readFileSync(join(source, "data", "provider.json"), "utf8")) as any).defaultModel;
    return d?.provider && d?.modelId ? { model: `${d.provider}/${d.modelId}`, thinking: d.thinkingLevel } : {};
  } catch { return {}; }
}

export type TrialServer = { base: string; pid: number; log: () => string; stop: () => Promise<void> };

const WITH_PDEATH: readonly string[] = existsSync("/usr/bin/setpriv") ? ["/usr/bin/setpriv", "--pdeathsig", "TERM", "--"] : [];

/**
 * Starts `bin/piayn.ts serve` of `checkout` on a free loopback port (tried again on exit 4) and waits for "piayn
 * listening". `real`: PIAYN_STUB and the stub's speed unset, PATH the caller's, language servers of the checkout.
 */
export async function startTrialServer(o: { home: string; checkout: string; real: boolean; args?: string[]; path?: string; lsp?: boolean; timeoutMs?: number }): Promise<TrialServer> {
  const env = serverEnv(o.home, o.real
    ? { PIAYN_STUB: undefined, PIAYN_STUB_TPS: undefined, PATH: o.path ?? process.env.PATH, PIAYN_LSP_DIR: o.lsp === false ? "off" : join(o.checkout, "node_modules") }
    : {});
  for (let attempt = 1; ; attempt++) {
    const port = freePort();
    const p = Bun.spawn([...WITH_PDEATH, process.execPath, join(o.checkout, "bin/piayn.ts"), "serve", "--home", o.home, "--host", "127.0.0.1", "--port", String(port), ...serveArgs({ args: o.args })],
      { env, cwd: o.checkout, stdout: "pipe", stderr: "pipe" });
    const reaped = reapAfterExit(p, o.home, { write: () => {} });
    let out = "";
    const dec = new TextDecoder();
    const pump = (s: ReadableStream<Uint8Array>) => (async () => { try { for await (const c of s) out += dec.decode(c); } catch {} })();
    const read = Promise.all([pump(p.stdout as any), pump(p.stderr as any)]);
    let code: number | null = null;
    void p.exited.then((c) => { code = c; });
    const until = Date.now() + (o.timeoutMs ?? 60_000);
    while (code === null && !out.includes("piayn listening") && Date.now() < until) await Bun.sleep(50);
    if (out.includes("piayn listening") && code === null) {
      return { base: `http://127.0.0.1:${port}`, pid: p.pid, log: () => out,
        stop: async () => { try { p.kill("SIGTERM"); } catch {} await Promise.race([p.exited, Bun.sleep(20_000).then(() => p.kill("SIGKILL"))]); await p.exited; await reaped; await Promise.race([read, Bun.sleep(3000)]); } };
    }
    if (code === null) { p.kill("SIGKILL"); await p.exited; }
    await reaped;
    if (code === 4 && attempt < 3) continue;
    throw new Error(`trial server did not start (exit ${code}): ${out.slice(-800)}`);
  }
}
