#!/usr/bin/env bun
// piayn: Pi All You Need CLI.
//   piayn init [--import-pi [--force]]  create $PIAYN_HOME (700); --import-pi copies Pi's models.json once (600),
//                                       keeping apiKey as a $ENV reference (a literal key is never copied)
//   piayn token                         create a new login token (printed once, stored hashed); logs out all sessions
//   piayn serve [--host 127.0.0.1|100.101.102.103] [--port 8788] [--model ID] [--sandbox-net proxy|off]
// Global: --home DIR  (precedence: --home > $PIAYN_HOME > ~/.piayn)
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ensureDirs, initHome, modelsJsonPath, resolvePaths } from "../src/home.ts";

const argv = process.argv.slice(2);
const cmd = argv[0] && !argv[0].startsWith("--") ? argv[0] : "serve";
const flag = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) { console.error(`piayn: --${name} needs a value`); process.exit(2); }
  return v;
};
const fail = (msg: string, code = 1): never => { console.error(`piayn: ${msg}`); process.exit(code); };

let home = "";
try { home = initHome(flag("home")); } catch (e: any) { fail(`PIAYN_HOME: ${e?.message ?? e}`); }
const paths = resolvePaths(home);

if (cmd === "init") {
  ensureDirs(paths);
  const target = modelsJsonPath();
  console.log(`PIAYN_HOME: ${home}`);
  if (argv.includes("--import-pi")) {
    const src = join(homedir(), ".pi", "agent", "models.json"); // read only here, by explicit request
    if (existsSync(target) && !argv.includes("--force")) fail(`${target} already exists; refusing to overwrite (use --force)`);
    if (!existsSync(src)) fail(`--import-pi: ${src} not found`);
    let cfg: any;
    try { cfg = JSON.parse(readFileSync(src, "utf8")); } catch { fail(`--import-pi: ${src} is not valid JSON`); }
    // Never copy a plaintext key: every apiKey must be a "$VAR" reference; literals become $CLIPROXYAPI_API_KEY.
    let replaced = 0;
    const isRef = (v: unknown) => typeof v === "string" && /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v);
    const fix = (o: any) => { if (o && typeof o === "object" && "apiKey" in o && !isRef(o.apiKey)) { o.apiKey = "$CLIPROXYAPI_API_KEY"; replaced++; } };
    for (const prov of Object.values<any>(cfg.providers ?? {})) { fix(prov); for (const m of prov?.models ?? []) fix(m); }
    writeFileSync(target, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
    chmodSync(target, 0o600);
    if (replaced) console.log(`replaced ${replaced} literal apiKey value(s) with the $CLIPROXYAPI_API_KEY reference`);
    console.log(`imported models.json -> ${target} (600, ${Object.keys(cfg.providers ?? {}).length} provider(s)); key not shown`);
  } else if (!existsSync(target)) {
    console.log(`next: create ${target} (Pi models.json schema, provider "cliproxyapi") or run: piayn init --import-pi`);
  }
} else if (cmd === "token") {
  const { createToken } = await import("../src/auth.ts");
  ensureDirs(paths);
  process.stdout.write(`${createToken(paths.data)}\n`);
} else if (cmd === "serve") {
  const sandboxNet = () => {
    const v = flag("sandbox-net", process.env.PIAYN_SANDBOX_NET ?? "proxy");
    if (v !== "proxy" && v !== "off") fail(`--sandbox-net must be "proxy" or "off" (got ${v})`, 2);
    return v as "proxy" | "off";
  };
  const { serve } = await import("../src/server.ts");
  const { LockHeld } = await import("../src/lock.ts");
  try {
    await serve({
      host: flag("host", process.env.PIAYN_HOST ?? "127.0.0.1")!,
      port: Number(flag("port", process.env.PIAYN_PORT ?? "8788")),
      home,
      modelId: flag("model", process.env.PIAYN_MODEL ?? "claude-haiku-4-5-20251001")!,
      allowedOrigins: (process.env.PIAYN_ALLOWED_ORIGINS ?? "").split(",").filter(Boolean),
      sandboxNet: sandboxNet(),
      stub: process.env.PIAYN_STUB === "1", // tests only: deterministic local stub model, no model calls
    });
  } catch (e: any) {
    fail(e?.message ?? String(e), e instanceof LockHeld ? 3 : 1);
  }
} else {
  fail("usage: piayn init [--import-pi [--force]] | piayn token | piayn serve [--host H] [--port P] [--model ID] [--sandbox-net proxy|off]   (global: --home DIR)", 2);
}
