#!/usr/bin/env bun
// piayn: Pi All You Need CLI.
//   piayn init [--import-pi [--force]]  create $PIAYN_HOME (700); --import-pi copies Pi's models.json once (600),
//                                       keeping apiKey as a $ENV reference (a literal key is never copied)
//   piayn token                         create a new login token (printed once, stored hashed); logs out all sessions
//                                       (only needed for --auth token)
//   piayn import-pi-auth [--providers id,...] [--include-oauth] [--force]
//                                       copy Pi's ~/.pi/agent/auth.json entries of built-in providers into
//                                       data/credentials.json (600; values never printed; the server must be stopped).
//                                       OAuth entries only with --include-oauth: the refresh token is then SHARED with
//                                       Pi, and whichever side refreshes first makes the other sign in again.
//   piayn serve [--host 127.0.0.1|<Tailscale IP>] [--port 8788] [--model PROVIDER/ID or a CLIProxyAPI ID (pins the model for every session; default: the saved default)] [--thinking off|minimal|low|medium|high|xhigh|max]
//               [--code-mode off|on|only|auto] [--auth off|token] [--allowed-host NAME[:PORT][,…]] [--secure-cookie] [--no-supervise]
//     (Stage 10.9l, D547) Supervised by default; --no-supervise: the server is this process (--supervise, which the
//         service units give, is the default said again; both: exit 2). The supervised child (PIAYN_SUPERVISED=1 with
//         the supervisor's IPC channel) is never a supervisor itself; the variable alone is not a child.
//     supervised: run the server as a child of this process (src/supervise.ts) and start it again when it asks to
//         (exit 75: POST /api/restart, Settings > General > Restart server, or SIGUSR2) or after a crash (backoff 1 s,
//         2 s, 4 s ... 30 s). Ctrl+C / SIGTERM stop both. PIAYN_SUPERVISE_BACKOFF_MS changes the first backoff (tests).
//         A child that said it is stopping and has not exited 30 s later is killed (Stage 6.0c; PIAYN_SUPERVISE_STOP_MS, tests).
//         As the main process of a piayn systemd service (piayn service install), what a server leaves in the service's
//         cgroup is stopped before it starts again (Stage 6.4o, src/service-cgroup.ts); never outside one. There a
//         restart asked for is the whole unit's, by systemd (Stage 6.7e, D363; else the server only, as outside).
//         (Stage 10.5i, D516) macOS: as a piayn launchd agent's main process, what a server leaves (its recorded
//         groups) is reaped the same way, a restart is `launchctl kickstart -k` and service.log is cut at 10 MiB.
//         (Stage 9.7a, D454) The web UI's restart first checks that the new process could come up (src/deps.ts
//         prepareRestart: bun install when the dependencies differ, the code on disk loads); else the server goes on.
//     Every serve (the supervised child too) first compares node_modules with bun.lock and runs bun install
//         --frozen-lockfile in this checkout when they differ (src/deps.ts ensureDeps; PIAYN_DEPS_INSTALL=off: never).
//         (Stage 10.9s, D550) A bun global package (npm, GitHub) or an unpacked archive (src/install-kind.ts): its
//         direct dependencies are looked for by node's lookup, never installed (src/deps.ts checkPackageDeps).
//     --auth off (default; env PIAYN_AUTH=off, alias "none"): no login screen, no token, no cookie. The bind address
//         must be loopback (127.0.0.0/8, ::1, localhost) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48), and every
//         request's peer address must be loopback/Tailscale too. Anyone on the tailnet (incl. shared-in users) and any
//         process on this box (with a loopback bind) can use it.
//     --auth token (env PIAYN_AUTH=token): login token required (run `piayn token` first), as in 1.7; bind rules as in
//         loopback or any Tailscale address (100.64.0.0/10, fd7a:115c:a1e0::/48), or PIAYN_ALLOW_HOST=<ip>; never a wildcard.
//     --allowed-host (env PIAYN_ALLOWED_HOSTS, comma-separated, both merged): extra Host header names to accept, e.g.
//         the MagicDNS name; a name without a port means the bound port. Foreign Host -> 421.
//     --model: "anthropic/claude-sonnet-4-5" splits at the first "/" when that part is a provider id; anything else
//         (e.g. "gpt-5" or "openai/gpt-5" served by CLIProxyAPI) is a CLIProxyAPI model id.
//     --thinking: the default level; each request uses the nearest level its model supports (clampThinkingLevel).
//     --code-mode (env PIAYN_CODE_MODE): overrides the saved code mode (Settings > Models) for this process: off, on
//         (scripts alongside the tools), only (scripts only), auto (per model, from CLIProxyAPI's tool_mode).
//   piayn service install|uninstall|print [--force] [serve options] | start|stop|restart|status | logs [-f] [-n N]
//                                       the systemd user unit that runs `serve --supervise` (src/service.ts, Stage
//                                       6.4n, D350): install writes it, reloads systemd, enables and starts it and
//                                       waits for the address, uninstall undoes that (Stage 6.7b–6.7c, D362:
//                                       systemctl through src/service-ctl.ts); start ... logs (Stage 6.7d) act on the
//                                       service; print shows the unit; no home is made. (Stage 10.5i, D516) On
//                                       macOS a launchd LaunchAgent instead (src/service-launchd.ts).
//   piayn version | --version | -V      print the version (package.json + git commit + bun; src/version.ts)
//   piayn help [command] | --help | -h  every command and option (src/cli-help.ts; kept in step with this file by
//                                       tests/cli.test.ts). Both run before anything touches the filesystem.
//   Exit codes: 0, 1 error, 2 bad option (Stage 10.6ad: a refused bind address too), 3 PIAYN_HOME lock held, 4 the
//   port is in use (serve; PortInUse).
// Global: --home DIR  (precedence: --home > $PIAYN_HOME > ~/.piayn)
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { bindRefusal, hostRules, normHostPort, originFor } from "../src/bind.ts"; // (Stage 10.6ad: the address rules, before the server's modules)
import { earlyRequest, helpText } from "../src/cli-help.ts";
import { ensureDirs, initHome, modelsJsonPath, resolvePaths } from "../src/home.ts";
import { CODE_MODES, parseAuthMode, THINKING_LEVELS } from "../src/serve-settings.ts"; // (Stage 5.9h: not the server's modules)

const argv = process.argv.slice(2);
// --help / --version first: no home directory, no settings checks, no server module.
const early = earlyRequest(argv);
if (early) {
  if ("version" in early) { const { versionLine } = await import("../src/version.ts"); process.stdout.write(`${versionLine()}\n`); }
  else process.stdout.write(helpText(early.help));
  process.exit(0);
}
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
if (!["init", "token", "serve", "import-pi-auth", "service"].includes(cmd)) fail(`unknown command "${cmd}" (use serve, init, token, import-pi-auth, service, version or help; see piayn --help)`, 2);
// Removed in Stage 2.1i with the default project (PIAYN_WORKSPACE is simply ignored): projects are added in the web UI.
if (argv.includes("--workspace")) fail("--workspace was removed: there is no default project any more; add project folders in the web UI", 2);

// (Stage 6.4n) service: its --home is the service's serve option, so before initHome (no home is made)
if (cmd === "service") {
  const { serviceCommand } = await import("../src/service.ts");
  process.exit(await serviceCommand(argv.slice(1), { exec: process.execPath, repo: join(import.meta.dir, ".."), env: process.env, cwd: process.cwd(), out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) }));
}

// (Stage 10.9s, D550) Bun against package.json's engines.bun, which bun does not hold an install to (`bun install -g
// piayn` on any bun): below 1.4 serve stops here with a sentence (the server's modules would fail on node:sqlite and the
// like), below engines a warning line.
if (cmd === "serve") {
  const { bunVersionProblem } = await import("../src/install-kind.ts");
  let engines: string | undefined;
  try { engines = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8"))?.engines?.bun; } catch {}
  const bun = bunVersionProblem(Bun.version, typeof engines === "string" ? engines : undefined);
  if (bun.stop) fail(bun.stop);
  if (bun.warn) console.error(`piayn: warning: ${bun.warn}`);
}

// serve settings are validated here too, before initHome: an invalid value must not create a home directory.
let thinking = "off";
let codeMode: string | undefined;
let authMode: "off" | "token" = "off";
let port = 8788;
let host = "127.0.0.1";
let allowedHosts: string[] = [];
let allowedOrigins: string[] = [];
let supervising = false;
if (cmd === "serve") {
  // (Stage 10.9l, D547) supervised unless --no-supervise, or this is the supervised child (the variable and the IPC
  // channel: src/server.ts counts the same two)
  if (argv.includes("--supervise") && argv.includes("--no-supervise")) fail("--supervise and --no-supervise: give one (supervised is the default)", 2);
  supervising = !argv.includes("--no-supervise") && !(process.env.PIAYN_SUPERVISED === "1" && typeof process.send === "function");
  const p = flag("port", process.env.PIAYN_PORT || undefined) ?? "8788";
  if (!/^\d{1,5}$/.test(p) || Number(p) > 65535) fail(`--port must be a number from 0 to 65535 (got ${p})`, 2);
  port = Number(p);
  try { authMode = parseAuthMode(flag("auth", process.env.PIAYN_AUTH || undefined)); } catch (e: any) { fail(e.message, 2); } // flag > env > "off"
  thinking = flag("thinking", process.env.PIAYN_THINKING || undefined) ?? "off"; // flag > env > default "off"
  if (!(THINKING_LEVELS as readonly string[]).includes(thinking)) fail(`--thinking must be one of ${THINKING_LEVELS.join("|")} (got ${thinking})`, 2);
  codeMode = flag("code-mode", process.env.PIAYN_CODE_MODE || undefined); // flag > env > the saved setting
  if (codeMode !== undefined && !(CODE_MODES as readonly string[]).includes(codeMode)) fail(`--code-mode must be one of ${CODE_MODES.join("|")} (got ${codeMode})`, 2);
  // (Stage 10.6ad) the address and the allowed hosts as well (serve() checks them again): a refused address exits 2
  // without a home and before the dependency check and the server's modules (657 of them, 285 of src/, came first:
  // 0.25 s a run, 0.6-0.8 s on one busy core), and a --supervise start starts no child that would only be refused
  host = flag("host", process.env.PIAYN_HOST ?? "127.0.0.1")!;
  const refusal = bindRefusal(host, authMode);
  if (refusal) fail(refusal, 2);
  allowedHosts = [flag("allowed-host") ?? "", process.env.PIAYN_ALLOWED_HOSTS ?? ""].join(",").split(",").map((x) => x.trim()).filter(Boolean);
  for (const e of allowedHosts) if (!normHostPort(e, port)) fail(`allowed host "${e}" is not a host name or host:port`, 2);
  // (Stage 11.9l) and PIAYN_ALLOWED_ORIGINS (hostRules throws for an entry that is not an origin; serve() asked it after
  // the whole setup, exit 1)
  allowedOrigins = (process.env.PIAYN_ALLOWED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  try { hostRules({ host, port, extraHosts: [], allowedOrigins }); } catch (e: any) { fail(e.message, 2); }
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
    const { headerLooksSecret } = await import("../src/models-config.ts");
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
    console.log(`next: run \`piayn serve\` and open the web UI's settings > providers (CLIProxyAPI address and key), or run: piayn init --import-pi`);
  }
} else if (cmd === "token") {
  const { createToken } = await import("../src/auth.ts");
  ensureDirs(paths);
  process.stdout.write(`${createToken(paths.data)}\n`);
} else if (cmd === "import-pi-auth") {
  await importPiAuth();
} else if (cmd === "serve") {
  // (Stage 10.6as) what stops a start in this home's files, before the dependency check and the server's modules (serve()
  // asks again, with the same words): a broken models.json (not with PIAYN_STUB=1, as serve()) and, with --auth token, no
  // usable login token. They came after src/server.ts's 657 modules (285 of src/): 0.2 s a run here, and the three runs
  // of unit-home's "broken models.json" went over 5 s on the macOS CI runner. The lock (exit 3) and the port (exit 4)
  // come after (serveHere, Stage 11.9l): a port looked at before the lock would answer 4 for a home in use.
  // (Stage 10.9l) In the supervisor too, before any child (as the settings above): a start that would only be refused
  // starts no server; the child asks again (each start: models.json may have changed since).
  {
    const { modelsStartProblem } = await import("../src/models-config.ts");
    const bad = process.env.PIAYN_STUB === "1" ? undefined : modelsStartProblem(modelsJsonPath(), join(paths.data, "provider-key"));
    if (bad) fail(`model config: ${bad}`);
    if (authMode === "token") {
      const { Auth, tokenModeRefusal } = await import("../src/auth.ts");
      const why = tokenModeRefusal(new Auth(paths.data), paths.data);
      if (why) fail(why);
    }
  }
  if (supervising) await superviseServe();
  else await serveHere();
} else {
  process.stderr.write(helpText());
  process.exit(2);
}

/**
 * serve, supervised (the default; Stage 10.9l, D547): the server runs as this process's child (src/supervise.ts) and
 * this process exits with what supervision ends with. The settings were checked already: a typo exits 2 before any
 * child runs.
 */
async function superviseServe(): Promise<never> {
  const { supervise, childArgs, serverChildEnv, startupNames } = await import("../src/supervise.ts");
  // (Stage 6.4o, D350) the main process of a piayn systemd service only: what a server leaves in its cgroup is stopped
  const { reapCgroup, serviceCgroup } = await import("../src/service-cgroup.ts");
  const service = serviceCgroup();
  // (Stage 6.7e, D363) there a restart is the whole unit's: systemctl --user --no-block restart <its unit>, the one
  // systemctl the server's side ever runs (src/service-ctl.ts: fixed argv, the unit of its own cgroup, and (Stage 6.9k,
  // D371) /usr/bin's or /bin's systemctl, whatever PIAYN_SYSTEMCTL the unit's environment has)
  const restartUnit = async (unit: string) => (await import("../src/service-ctl.ts")).restartOwnUnit(unit, { env: process.env });
  // (Stage 10.5i, D516) macOS: the main process of a piayn launchd agent (src/service-launchd.ts launchdSupervision:
  // launchd's child, XPC_SERVICE_NAME, launchctl print's pid) reaps the recorded groups instead, restarts by kickstart -k
  // and cuts service.log
  const launched = !service && process.platform === "darwin" ? await (await import("../src/service-launchd.ts")).launchdSupervision({ run: paths.run, log: join(home, "logs", "service.log") }) : undefined;
  const cgroup = service ? { unit: service.unit, reap: () => reapCgroup(service), restart: () => restartUnit(service.unit) } : launched;
  // (Stage 7.4f, D386) the server reads no .env itself (bun 1.4: --no-env-file): it gets this process's environment, the
  // .env files of this folder read once, here, as a plain `serve` reads them; read again by the child, they filled what
  // this process had not (.env.<NODE_ENV> for a NODE_ENV .env set, PIAYN_SUPERVISED_UNIT taken out, a variable added
  // to .env since) — another set than the first start's, and one more after each restart; a BUN_OPTIONS only .env gave
  // stays out (serverChildEnv: bun reads it before .env, so this process never had those options)
  const { NO_ENV_FILE } = await import("../src/bun-env.ts");
  // (Stage 10.9u) so a restart made here says when a .env changed since (its keys only; src/env-files.ts)
  const envNote = await envFilesWatch();
  process.exit(await supervise({ onRestart: envNote, cmd: [process.execPath, NO_ENV_FILE, import.meta.path, ...childArgs(argv)], env: serverChildEnv(process.env, startupNames()), base: Number(process.env.PIAYN_STUB === "1" && process.env.PIAYN_SUPERVISE_BACKOFF_MS) || undefined, stopMs: Number(process.env.PIAYN_STUB === "1" && process.env.PIAYN_SUPERVISE_STOP_MS) || undefined, cgroup, ...(launched ? { rotate: launched.rotate } : {}) }));
}

/** (Stage 10.9u) The .env files of this folder as bun read them at this start; at a restart, the line naming what changed. */
async function envFilesWatch(): Promise<() => string | undefined> {
  const { envChangeNote, readEnvFiles } = await import("../src/env-files.ts");
  const dir = process.cwd(), nodeEnv = process.env.NODE_ENV;
  const first = readEnvFiles(dir, nodeEnv);
  return () => envChangeNote(first, readEnvFiles(dir, nodeEnv));
}

/** serve in this process: --no-supervise, or the supervised child. */
async function serveHere() {
  const repo = join(import.meta.dir, "..");
  const log = (l: string) => console.log(`[${new Date().toISOString()}] [pid ${process.pid}] ${l}`);
  // (Stage 11.9l, D595) the home's lock, then the port, before the dependency check and the server's modules: until the
  // server is ready the port answers "piayn is starting" (src/early-listen.ts), not a refused connection. A second serve
  // of this home never opens the port (exit 3); a port another program holds lets go of the lock (exit 4). Neither
  // module imports a package. Each ends with the process: a start that fails exits as before and the port closes.
  const { acquireLock, LockHeld } = await import("../src/lock.ts");
  const { openEarly } = await import("../src/early-listen.ts");
  const { PortInUse } = await import("../src/bind.ts");
  ensureDirs(paths);
  let lock: ReturnType<typeof acquireLock>;
  try { lock = acquireLock(join(paths.data, "piayn.lock")); } catch (e: any) { return fail(e?.message ?? String(e), e instanceof LockHeld ? 3 : 1); }
  const extraHosts = allowedHosts.map((e) => normHostPort(e, port)!);
  let early: ReturnType<typeof openEarly>;
  try { early = openEarly({ host, port, hosts: hostRules({ host, port, extraHosts, allowedOrigins }).hosts, authMode, root: repo }); } catch (e: any) {
    lock.release();
    return fail(e?.message ?? String(e), e instanceof PortInUse ? 4 : 1);
  }
  log(`piayn port open on ${originFor("http", host, port)} (starting)`); // (never the word the ready line has: tests wait for that one)
  // (Stage 9.7a, D454) node_modules against bun.lock before the server's modules (which fail first with the wrong
  // packages): bun install when they differ (src/deps.ts; a start after a failed install of the same lock waits
  // DEPS_RETRY_MS), and a reason that says so when that does not fix them. The supervised child too: every start.
  {
    early.phase("deps");
    { const { savedMasking, setMasking } = await import("../src/mask.ts"); setMasking(savedMasking(paths.data)); } // (Stage 13.0g: the install's output)
    const { ensureDeps } = await import("../src/deps.ts");
    const deps = await ensureDeps(repo, { dataDir: paths.data, env: process.env, execPath: process.execPath, log });
    if (!deps.ok) fail(`${deps.error}${deps.detail ? `\n${deps.detail}` : ""}`);
    early.phase("start");
  }
  const importAt = performance.now(); // (Stage 7.9g) the server's modules: the first step of its `startup:` log line
  const { serve } = await import("../src/server.ts");
  const importMs = performance.now() - importAt;
  try {
    await serve({
      host,
      port,
      home,
      // --model / PIAYN_MODEL pin the model; without them the provider page's choice (or its default) applies
      modelId: flag("model") ?? (process.env.PIAYN_MODEL || undefined),
      modelSource: flag("model") !== undefined ? "flag" : process.env.PIAYN_MODEL ? "env" : undefined,
      allowedOrigins,
      allowedHosts,
      auth: authMode,
      thinkingLevel: thinking as any,
      codeMode: codeMode as any,
      stub: process.env.PIAYN_STUB === "1", // tests only: deterministic local stub model, no model calls
      stubProviders: process.env.PIAYN_STUB === "1" && process.env.PIAYN_STUB_PROVIDERS === "1", // tests / smoke checks (a test server's only): stub-key, stub-oauth, ... (no network)
      secureCookie: argv.includes("--secure-cookie") || process.env.PIAYN_SECURE_COOKIE === "1",
      supervised: process.env.PIAYN_SUPERVISED === "1", // set by the supervisor for its child (POST /api/restart)
      service: !!process.env.PIAYN_SUPERVISED_UNIT, // (Stage 6.7e) and as a systemd service's: a restart is the whole unit's
      repo, // (Stage 9.7a) the checkout a restart checks and installs in
      importMs,
      started: { lock, early },
    });
  } catch (e: any) {
    fail(e?.message ?? String(e));
  }
}

/**
 * piayn import-pi-auth: Pi's auth.json (read only, by explicit request) -> data/credentials.json through
 * FileCredentialStore.modify. Only entries of built-in providers (not cliproxyapi, not unknown ids), shape-checked and
 * validated like a sign-in; existing entries are kept unless --force. Prints provider ids and types, never a value.
 * Takes the PIAYN_HOME lock first: exit 3 while the server runs (it is the only writer of credentials.json).
 */
async function importPiAuth() {
  const { acquireLock, LockHeld } = await import("../src/lock.ts");
  const { FileCredentialStore, checkCredentialShape, LoginError } = await import("../src/credentials.ts");
  const { buildRegistry, HIDDEN_PROVIDERS, validateCredential } = await import("../src/registry.ts");
  const { InMemoryCredentialStore } = await import("@earendil-works/pi-ai");
  ensureDirs(paths);
  let lock: { release: () => void } | undefined;
  try { lock = acquireLock(join(paths.data, "piayn.lock")); } catch (e: any) {
    if (e instanceof LockHeld) fail(`${e.message} (stop the server first)`, 3);
    throw e;
  }
  try {
    const src = join(homedir(), ".pi", "agent", "auth.json");
    if (!existsSync(src)) fail(`import-pi-auth: ${src} not found`);
    let cfg: any;
    try { cfg = JSON.parse(readFileSync(src, "utf8")); } catch { fail(`import-pi-auth: ${src} is not valid JSON`); }
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) fail(`import-pi-auth: ${src} is not an object of provider entries`);
    const only = flag("providers")?.split(",").map((x) => x.trim()).filter(Boolean);
    const includeOauth = argv.includes("--include-oauth"), force = argv.includes("--force");
    // provider ids only (no env, no files): an empty auth context
    const ids = new Set(buildRegistry({ store: new InMemoryCredentialStore(), authContext: { env: async () => undefined, fileExists: async () => false } }).getProviders().map((p) => p.id).filter((id) => !HIDDEN_PROVIDERS.includes(id)));
    const store = new FileCredentialStore(join(paths.data, "credentials.json"), { log: (m: unknown) => console.error(`piayn: ${String(m)}`) });
    if (!store.load()) fail(`import-pi-auth: ${store.path} cannot be used; fix or remove it first`);
    const imported: string[] = [], skipped: string[] = [];
    let oauth = 0, refs = 0;
    for (const [id, entry] of Object.entries<any>(cfg)) {
      const name = id.slice(0, 64);
      if (only && !only.includes(id)) continue;
      if (id === "cliproxyapi" || !ids.has(id)) { skipped.push(`${name} (not a built-in provider)`); continue; }
      const r = checkCredentialShape(entry);
      if (!("ok" in r)) { skipped.push(`${name} (${r.reason})`); continue; }
      if (r.ok.type === "oauth" && !includeOauth) { skipped.push(`${name} (oauth: needs --include-oauth)`); continue; }
      // Pi resolves an api_key value that starts with "!" by running it as a command, and expands "$NAME" / "${NAME}"
      // (and the "$$" / "$!" escapes) from its environment. pi-ai never does either, so such a value copied as is would
      // be sent as the literal text (and shadow a real environment key). Never run or expand here: skip with the reason.
      if (r.ok.type === "api_key" && typeof (r.ok as any).key === "string") {
        const key: string = (r.ok as any).key;
        if (key.trimStart().startsWith("!")) { skipped.push(`${name} (command_reference)`); refs++; continue; }
        if (key.includes("$")) { skipped.push(`${name} (env_reference)`); refs++; continue; }
      }
      try { validateCredential(id, r.ok); } catch (e: any) {
        skipped.push(`${name} (${e instanceof LoginError ? e.code : "invalid"})`);
        continue;
      }
      if ((await store.read(id)) && !force) { skipped.push(`${name} (already stored; --force replaces it)`); continue; }
      await store.modify(id, async () => r.ok);
      imported.push(`${name} (${r.ok.type})`);
      if (r.ok.type === "oauth") oauth++;
    }
    console.log(`imported: ${imported.join(", ") || "(none)"}`);
    if (skipped.length) console.log(`skipped: ${skipped.join(", ")}`);
    if (refs) console.log("note: Pi resolves those keys from a command or an environment variable; sign in from the Providers page, or export the variable for the piayn server");
    if (oauth) console.log("warning: imported OAuth sign-ins share their refresh token with Pi; whichever side refreshes first rotates it and the other then needs to sign in again");
    console.log(`credentials: ${store.path} (600); values not shown`);
  } finally { lock?.release(); }
}
