#!/usr/bin/env bun
// piayn: Pi All You Need CLI.
//   piayn init [--import-pi [--force]]  create $PIAYN_HOME (700); --import-pi copies Pi's models.json once (600),
//                                       keeping apiKey as a $ENV reference (a literal key is never copied)
//   piayn token                         create a new login token (printed once, stored hashed); logs out all sessions
//                                       (only needed for --auth token)
//   piayn serve [--host 127.0.0.1|100.101.102.103] [--port 8788] [--model ID] [--sandbox-net proxy|allowlist|off] [--thinking off|low|medium|high]
//               [--auth off|token] [--allowed-host NAME[:PORT][,…]] [--secure-cookie]
//     --auth off (default; env PIAYN_AUTH=off, alias "none"): no login screen, no token, no cookie. The bind address
//         must be loopback (127.0.0.0/8, ::1, localhost) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48), and every
//         request's peer address must be loopback/Tailscale too. Anyone on the tailnet (incl. shared-in users) and any
//         process on this box (with a loopback bind) can use it.
//     --auth token (env PIAYN_AUTH=token): login token required (run `piayn token` first), as in 1.7; bind rules as in
//         1.7 (127.0.0.1, ::1, localhost, 100.101.102.103, or PIAYN_ALLOW_HOST=<ip>; never a wildcard).
//     --allowed-host (env PIAYN_ALLOWED_HOSTS, comma-separated, both merged): extra Host header names to accept, e.g.
//         the MagicDNS name; a name without a port means the bound port. Foreign Host -> 421.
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

// Validate the command before anything touches the filesystem: a typo must not create a home directory.
if (!["init", "token", "serve"].includes(cmd)) fail(`unknown command "${cmd}" (use init, token or serve; see the header of bin/piayn.ts)`, 2);

// serve settings are validated here too, before initHome: an invalid value must not create a home directory.
let sandboxNet: "proxy" | "allowlist" | "off" | undefined; // undefined: DEFAULT_SANDBOX_NET in src/sandbox.ts
let thinking = "off";
let authMode: "off" | "token" = "off";
if (cmd === "serve") {
  const { parseAuthMode } = await import("../src/server.ts");
  try { authMode = parseAuthMode(flag("auth", process.env.PIAYN_AUTH || undefined)); } catch (e: any) { fail(e.message, 2); } // flag > env > "off"
  const net = flag("sandbox-net", process.env.PIAYN_SANDBOX_NET || undefined);
  if (net !== undefined && net !== "proxy" && net !== "allowlist" && net !== "off") fail(`--sandbox-net must be "proxy", "allowlist" or "off" (got ${net})`, 2);
  sandboxNet = net as typeof sandboxNet;
  const { THINKING_LEVELS } = await import("../src/agent.ts");
  thinking = flag("thinking", process.env.PIAYN_THINKING || undefined) ?? "off"; // flag > env > default "off"
  if (!(THINKING_LEVELS as readonly string[]).includes(thinking)) fail(`--thinking must be one of ${THINKING_LEVELS.join("|")} (got ${thinking})`, 2);
}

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
    // Headers: a literal value that looks secret is never written; it becomes a "$PIAYN_HDR_<NAME>" reference that the
    // user must export (only header names are printed). Non-secret literals (e.g. X-Title) are kept.
    const { headerLooksSecret } = await import("../src/models.ts");
    const hdrRefs: string[] = [];
    const fixHeaders = (o: any) => {
      if (!o?.headers || typeof o.headers !== "object") return;
      for (const [name, value] of Object.entries<any>(o.headers)) {
        if (typeof value === "string" && !isRef(value) && headerLooksSecret(name, value)) {
          const ref = `$PIAYN_HDR_${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
          o.headers[name] = ref;
          hdrRefs.push(`${name} -> ${ref}`);
        }
      }
    };
    for (const prov of Object.values<any>(cfg.providers ?? {})) { fix(prov); fixHeaders(prov); for (const m of prov?.models ?? []) { fix(m); fixHeaders(m); } }
    writeFileSync(target, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
    chmodSync(target, 0o600);
    if (replaced) console.log(`replaced ${replaced} literal apiKey value(s) with the $CLIPROXYAPI_API_KEY reference`);
    if (hdrRefs.length) console.log(`replaced secret-looking header literal(s) with env references (export them before serve): ${hdrRefs.join(", ")}`);
    console.log(`imported models.json -> ${target} (600, ${Object.keys(cfg.providers ?? {}).length} provider(s)); key not shown`);
  } else if (!existsSync(target)) {
    console.log(`next: create ${target} (Pi models.json schema, provider "cliproxyapi") or run: piayn init --import-pi`);
  }
} else if (cmd === "token") {
  const { createToken } = await import("../src/auth.ts");
  ensureDirs(paths);
  process.stdout.write(`${createToken(paths.data)}\n`);
} else if (cmd === "serve") {
  const { serve } = await import("../src/server.ts");
  const { LockHeld } = await import("../src/lock.ts");
  try {
    await serve({
      host: flag("host", process.env.PIAYN_HOST ?? "127.0.0.1")!,
      port: Number(flag("port", process.env.PIAYN_PORT ?? "8788")),
      home,
      modelId: flag("model", process.env.PIAYN_MODEL ?? "claude-haiku-4-5-20251001")!,
      allowedOrigins: (process.env.PIAYN_ALLOWED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
      allowedHosts: [flag("allowed-host") ?? "", process.env.PIAYN_ALLOWED_HOSTS ?? ""].join(",").split(",").map((x) => x.trim()).filter(Boolean),
      auth: authMode,
      sandboxNet,
      thinkingLevel: thinking as any,
      stub: process.env.PIAYN_STUB === "1", // tests only: deterministic local stub model, no model calls
      secureCookie: argv.includes("--secure-cookie") || process.env.PIAYN_SECURE_COOKIE === "1",
    });
  } catch (e: any) {
    fail(e?.message ?? String(e), e instanceof LockHeld ? 3 : 1);
  }
} else {
  fail("usage: piayn init [--import-pi [--force]] | piayn token | piayn serve [--host H] [--port P] [--model ID] [--sandbox-net proxy|allowlist|off] [--thinking off|low|medium|high] [--auth off|token] [--allowed-host NAME[:PORT][,…]] [--secure-cookie]   (global: --home DIR)", 2);
}
