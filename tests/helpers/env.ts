// Shared test environment (Stage 3.0a): one environment cleanup, temp roots and a unique marker for every test file.
import { afterAll } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { argsOf } from "../../src/platform/proc.ts";

/** The repository root (tests/helpers/../..). */
export const ROOT = join(import.meta.dir, "..", "..");

/**
 * (Stage 11.8w, FX11) The time limit of a test that reads (and parses) a whole area of the checkout: bun's default 5 s
 * is a net for a test that hangs, and a lint's fixed work (0.5-2 s alone) reaches it when the run fills every core
 * (load 37-38 on 12: 6-7 s). Only for tests whose assertions do not depend on time; tests/lint-tests.test.ts asks it of
 * the tests that list a folder in a file with a `// related: whole-tree` mark of a top-level area.
 */
export const TREE_LINT_MS = 30_000;

// Provider credentials in the caller's environment (pi-ai's env-api-keys names, AWS/Google/Azure ambient auth) would mark
// built-in providers configured in every spawned server and CLI; CLIProxyAPI's own variables are managed by the tests.
export const AMBIENT_CREDENTIAL = /(_API_KEY|_TOKEN|_TOKEN_FILE|_SECRET|_SECRET_ACCESS_KEY|_KEY_ID)$|^(AWS|AZURE|GOOGLE|GCLOUD|CLOUDFLARE|OPENAI|ANTHROPIC|GEMINI|XAI|GROQ|MISTRAL|OPENROUTER|COPILOT|VERTEX|BEDROCK)_/;

/**
 * (Stage 6.3b, wave 6.3 T0) The variables of the developer's login session: the D-Bus session bus (gh's token in the
 * keyring behind it), XDG_RUNTIME_DIR (its sockets, systemctl --user), an ssh or gpg agent, a keyring, Kerberos
 * tickets, a display, the tmux server the shell runs in. A test reaches none of them: cleanEnv() drops them from the test
 * process (so in-process code — src/host-shell.ts hostToolEnv reads process.env — never passes them on) and every test
 * server's environment unsets them (tests/helpers/server.ts NO_SESSION).
 */
export const SESSION_VARS = [
  "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK", "SSH_AGENT_PID", "GPG_AGENT_INFO", "GNOME_KEYRING_CONTROL", "GNOME_KEYRING_PID",
  "KRB5CCNAME", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "TMUX", "TMUX_PANE",
  // (Stage 6.4o) what systemd gives a unit's processes: a test run from inside one never hands them on
  // (src/service-cgroup.ts serviceCgroup reads the first two)
  "INVOCATION_ID", "SYSTEMD_EXEC_PID", "JOURNAL_STREAM",
] as const;

/**
 * (Stage 10.6b) The account's XDG base folders. A test's server and CLI run get a HOME of their own (tests/helpers/server.ts
 * hostHomeEnv) and the test's own git one too (tests/helpers/git.ts), but an XDG_CONFIG_HOME the caller exports (GitHub's
 * runner sets /home/runner/.config) points git, gh, agy and Chrome back at the account's folders: the account's git
 * config in a test's git, an extra name in the environment agy gets (src/agy.ts passes the absolute ones on, the
 * product's choice for the owner's config). A test reaches none of them: cleanEnv() drops them from the test process and
 * every test server's environment and piaynCli's unset them (NO_ACCOUNT_DIRS); a test may give its own.
 */
export const ACCOUNT_DIR_VARS = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"] as const;

/**
 * Environment independence: piayn settings exported in the caller's shell (PIAYN_STUB=1, PIAYN_HOME, PIAYN_THINKING,
 * PIAYN_SANDBOX_NET, ...) and ambient provider credentials must not change what a test sees. Every test sets the
 * variables it depends on explicitly; only PIAYN_TEST_PORT (the unit-*.test.ts files' server port) is taken from the
 * caller (Stage 6.6t: PIAYN_TEST_NET, which selected the sandbox's network tests, and PIAYN_BWRAP, where bwrap lived, go
 * as the others do: no test reads them from the caller). Call it at the top of a test file, after the imports (as the
 * per-file loops it replaces ran). (Stage 6.3b) The login session's variables (SESSION_VARS) go too, (Stage 10.6b) and the
 * account's XDG base folders (ACCOUNT_DIR_VARS).
 */
export function cleanEnv() {
  for (const k of SESSION_VARS) delete process.env[k];
  for (const k of ACCOUNT_DIR_VARS) delete process.env[k];
  for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_TEST_PORT") delete process.env[k];
  for (const k of Object.keys(process.env)) if (AMBIENT_CREDENTIAL.test(k) && !/^(PIAYN|CLIPROXYAPI)_/.test(k)) delete process.env[k];
  // the host's gh settings (Stage 3.3j, PR watch): a test's server never sees the caller's GitHub host, repository or token
  for (const k of Object.keys(process.env)) if (/^GH_|^GITHUB_TOKEN$/.test(k)) delete process.env[k];
  // (Stage 6.4t, D352) Pi's folder as the caller's shell names it: a server reads its files for the masking
  delete process.env.PI_CODING_AGENT_DIR;
  // (Stage 7.8a, D408) the stub model answers at once (STUB_FAST): an in-process agent's too
  Object.assign(process.env, STUB_FAST);
}

/**
 * (Stage 7.8a, D408) The stub model's speed in every test unless the test gives its own: 0 tokens a second, every chunk
 * on its own microtask (the faux provider's unpaced stream; src/stub-models.ts createStubModels, whose own default is 400 for
 * a PIAYN_STUB=1 run by hand). A test that watches an answer stream names a speed (PIAYN_STUB_TPS) or holds the answer
 * open with a gate (tests/helpers/gate.ts g.hold). cleanEnv sets it in the test process; serverEnv gives it to every
 * test server.
 */
export const STUB_FAST = { PIAYN_STUB_TPS: "0" } as const;

/**
 * Unique fractional suffix for marker sleeps ("sleep 71.<TAG>") so concurrent test runs never count each other's: this
 * process's pid (unique among live processes) then six random digits, digits only. The fixed width keeps it unique
 * across pids of different lengths (12 + "345678" vs 123 + "45678x"); four random digits alone met 1 in 9000 per pair.
 */
export const TAG = `${process.pid}${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;

/**
 * (Stage 5.8f) The folders made at load that are still there: tmpHome's (until its afterAll) and removedAtEnd's.
 * tests/helpers/preload.ts removes what is left once the test file's own hooks are done.
 */
const left = new Set<string>();
/** (Stage 7.8g) Every folder tmpHome made in this process: tests/helpers/preload.ts checks none is there again at the end. */
const made: string[] = [];

/**
 * A fresh temp directory under the OS temp dir ($TMPDIR), realpath-normalized, removed after the tests of the scope it
 * is called in: the root for a test file's PIAYN_HOMEs, fake HOME and projects. Call it at module scope or in a
 * describe(), not in a hook (it registers an afterAll; registered in a hook, that runs as soon as the hook ends).
 * (Stage 5.8f) bun runs a file's or a describe's hooks only when a test of it runs, and a test process runs no "exit"
 * handler: the folder of a scope a -t filter left out stayed (`bun test tests/e2e -t '<module>:'` left an empty one in
 * each e2e file without that module). Such a folder is removed at the end of the file's run (removeLeftFolders).
 */
export function tmpHome(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  left.add(dir);
  made.push(dir);
  afterAll(() => {
    // (Stage 11.9g) a test server whose home is in here: one whose stop() was called and has not finished (not awaited)
    // is stopping now, writing its home, and fails the file; one still serving (serversIn) and not stopped yet is
    // stopped by a later afterAll of this scope (bun runs a scope's afterAll hooks in the order they were registered,
    // this one first when tmpHome is called first), so the folder is left to removeLeftFolders, after the file's hooks.
    // (Stage 12.3j) stopping is the stop() call's own state, not ps': a server that had exited by the time ps looked
    // (under load ps took longer than a stop) was passed while its stop() still reaped what it left and read its output
    const stopping = [...stopsPending].filter((s) => inside(s, dir));
    if (stopping.length) throw new Error(stopping.map((s) => `${s.file}: a test server (home ${s.home}, pid ${s.pid}) was stopping when tmpHome came to remove its folder: its stop() was not awaited — return or await it in the afterAll (\`afterAll(() => s?.stop())\`, \`afterAll(async () => { await Promise.all([a?.stop(), b?.stop()]); })\`)`).join("\n"));
    if (serversIn(dir).length) return;
    rmSync(dir, { recursive: true, force: true });
    // (Stage 10.3y) bun's rmSync({recursive, force}) returns without an error but leaves the rest of the tree when an
    // entry goes under it (another process removed it): say so here, not later as "written again" by the preload
    if (existsSync(dir)) throw new Error(`${dir} is still there after its removal: an entry of it changed during the removal (a process of this file still running at its teardown?)`);
    left.delete(dir);
  });
  return dir;
}

/**
 * (Stage 11.9g) The test servers of this process not seen to exit (tests/helpers/server.ts startServer, spawnServe add and
 * drop them): tmpHome's afterAll fails its file when one whose home is in its folder is stopping (leaves the folder to
 * the preload when one is still serving, which fails the file if it serves after the file's hooks). Such a server writes
 * its home as it stops (its log, the database, data/lock) while rmSync runs; macOS' rmSync then left the folder (Stage
 * 11.9f: an afterAll that did not await stop()), Linux' did not, so the race showed on macOS CI only.
 */
export type LiveServer = { home: string; arg: string; pid: number; file: string };
const liveServers = new Set<LiveServer>();
/** (Stage 12.3j) The servers whose stop() (trackStop) has begun and not finished, whether or not the process is gone. */
const stopsPending = new Set<LiveServer>();
const inside = (s: LiveServer, dir: string) => s.home === dir || s.home.startsWith(dir + sep);
/**
 * Records a test server until it exits: `home` as given to --home, `file` the test file that started it. Its stop()
 * runs in trackStop (startServer's; a spawnServe process' signals are the test's own).
 */
export function trackServer(home: string, p: { pid: number; exited: Promise<unknown> }): LiveServer {
  const s: LiveServer = { home: resolve(home), arg: home, pid: p.pid, file: new Error().stack?.match(/tests\/(?!helpers\/)[\w./-]+\.tsx?/)?.[0] ?? "a test file" };
  try { s.home = realpathSync(home); } catch {}
  liveServers.add(s);
  void p.exited.then(() => liveServers.delete(s), () => liveServers.delete(s));
  return s;
}
/**
 * (Stage 12.3j) Runs a tracked server's stop: from its call until it settles the server is stopping (tmpHome's afterAll
 * fails its file then — the stop was not awaited), however soon the process itself is gone.
 */
export async function trackStop(s: LiveServer, stop: () => Promise<void>): Promise<void> {
  stopsPending.add(s);
  try { await stop(); } finally { stopsPending.delete(s); }
}
/**
 * The recorded servers whose home is in `dir` that still serve: the pid's command line (ps) has `serve --home <home> `.
 * Gone, a zombie, another program in the pid or no ps to ask: not (a check that cannot tell fails nothing).
 */
function serversIn(dir: string): LiveServer[] {
  return [...liveServers].filter((s) => inside(s, dir) && !!argsOf(s.pid)?.includes(` serve --home ${s.arg} `));
}
/**
 * (Stage 11.9g) The test servers still serving in a folder removeLeftFolders is about to remove: never stopped, or
 * stopped without awaiting by the file's last hooks. tests/helpers/preload.ts fails the file with them.
 */
export function serversLeft(): string[] {
  return [...left].flatMap(serversIn).map((s) => `${s.file}: a test server (home ${s.home}, pid ${s.pid}) still running after the file's hooks — stop() it in an afterAll and await it`);
}

/**
 * (Stage 5.8f) `dir`, removed at the end of the test file's run if it is still there: a folder a module makes at load
 * without a scope of its own (tests/e2e.d/*.ts). Returns `dir`.
 */
export function removedAtEnd(dir: string): string {
  left.add(dir);
  return dir;
}

/**
 * (Stage 5.8f) Removes the folders tmpHome and removedAtEnd made in this process that are still there (none of another
 * run's: no name pattern is looked for). tests/helpers/preload.ts's afterAll, after the file's own hooks: after each file
 * of a --parallel run, after the last of a serial one, and also when a -t filter left out every test of the file.
 */
export function removeLeftFolders(): void {
  for (const d of left) rmSync(d, { recursive: true, force: true });
  left.clear();
}

/**
 * (Stage 7.8g, D410) The folders tmpHome made in this process that are there again after removeLeftFolders: something
 * of the file (a server's teardown, a child it left) wrote into one after its afterAll had removed it (Stage 6.5n: the
 * fake ssh run by a server's teardown made bun's transpiler cache recreate <tmp>/piayn-ssh-remote-*). They are removed
 * here; tests/helpers/preload.ts fails the file with their names (tests/ssh-remote-leak.test.ts did it for one file).
 */
export function recreatedFolders(): string[] {
  const back = made.filter((d) => existsSync(d));
  for (const d of back) rmSync(d, { recursive: true, force: true });
  return back;
}

/**
 * (Stage 13.2r) The JSON lines of a log another process appends to (a fake program's calls); none yet: []. A last line
 * without its newline is still being written: read half way it was a "JSON Parse error" in a test that waited for the
 * call (tests/ssh-fixtures.test.ts). It is there whole at the next look.
 */
export const jsonLines = (file: string): any[] =>
  existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : [];
