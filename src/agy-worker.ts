/**
 * piayn's steer worker for Antigravity (Stage 9.5k, D451's third part; design .wt/notes/9.5/design-agy.md §4; after
 * pi-pocket (MIT) PR #453 and #461, antigravity/pi-worker and installWorker): a custom agent `piayn-worker` in the
 * owner's agy agents folder (<HOME>/.gemini/config/agents/piayn-worker, HOME the projects' commands' (given, never looked
 * up here); tests: the test's test-host-home) whose hooks give a run its steering messages (src/agy-worker/:
 * agent.md, pre-invocation.mjs, stop.mjs, pre-tool-use.mjs, lib/inbox.mjs; hooks.json made here with the absolute paths
 * of the server's bun and of the folder — no PATH lookup, `--no-env-file`, refused when a path holds anything but
 * [A-Za-z0-9/._-], so no shell ever reads a quote in them).
 *
 * Only the owner's click writes the owner's HOME (src/features/antigravity.ts: POST /api/antigravity/worker with the hash
 * of what the confirm window showed): install and update write a staging folder beside agents/ (700, files 600) with
 * the mark `.piayn` and rename it in; remove deletes the folder only while it carries the mark; a folder of that name
 * without the mark is the owner's own (foreign): never touched. Before a run that uses the worker, a folder whose files
 * no longer hash to the approved content is written again (repair) — only while the approved hash is the one this piayn
 * would write.
 *
 * The inbox (design §4.3): data/antigravity/inbox/<conversation>/<ms>-<12 hex>.json (700 / 600, a temporary file
 * renamed in), {ts, from: "agent" | "owner", message}; a hook moves what it delivers to delivered/.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { AGY_CONVERSATION, AGY_WORKER } from "./agy.ts";
import { noEnvFileArgs } from "./bun-env.ts";
import { Refusal, refuse } from "./refusal.ts";

/** The worker's files in piayn (hooks.json is made at install). */
export const AGY_WORKER_SOURCE = join(import.meta.dir, "agy-worker");
export const AGY_WORKER_FILES = ["agent.md", "lib/inbox.mjs", "pre-invocation.mjs", "pre-tool-use.mjs", "stop.mjs"] as const;
/** The mark of a folder piayn installed (its content: {app, hash, bun, at}). */
export const AGY_WORKER_MARK = ".piayn";
/** What a path written into hooks.json may hold. */
const SAFE_PATH = /^\/[A-Za-z0-9/._-]+$/;
export type AgyWorkerState = "none" | "installed" | "outdated" | "foreign" | "changed";
export type AgyWorkerContent = { dir: string; bun: string; files: { path: string; text: string }[]; hooks: string[]; hash: string };
/** Why the worker cannot be installed (English; a route's 409, unmasked). */
export class AgyWorkerError extends Refusal {
  static override status = 409;
  static override mask = "none" as const;
}

/** agy's custom agents folder under `home`. */
export const agyAgentsDir = (home: string) => join(home, ".gemini", "config", "agents");
/** `p` with its longest existing start made real (the rest as it is). */
function realish(p: string): string {
  const rest: string[] = [];
  let at = p;
  for (let i = 0; i < 64 && !existsSync(at); i++) { rest.unshift(basename(at)); at = dirname(at); }
  try { return join(realpathSync(at), ...rest); } catch { return p; }
}
/** A tree's hash: each file's path and content in path order. */
export function agyTreeHash(files: { path: string; text: string | Buffer }[]): string {
  const h = createHash("sha256");
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) h.update(f.path).update("\0").update(f.text).update("\0");
  return h.digest("hex");
}
/**
 * What an install writes under `home` (the files, hooks.json with the bun and folder given — real paths) and its hash.
 * Throws AgyWorkerError agy_worker_unsafe when either path holds anything but [A-Za-z0-9/._-].
 */
export function agyWorkerContent(home: string, bun = process.execPath, source = AGY_WORKER_SOURCE): AgyWorkerContent {
  const dir = join(realish(agyAgentsDir(home)), AGY_WORKER);
  let realBun = bun;
  try { realBun = realpathSync(bun); } catch {}
  if (!SAFE_PATH.test(dir) || !SAFE_PATH.test(realBun)) throw refuse(AgyWorkerError, "agy_worker_unsafe", `The worker's folder (${dir}) and bun (${realBun}) may hold only letters, digits and / . _ - in their paths.`);
  const run = (file: string) => [realBun, ...noEnvFileArgs("bun", Bun.version, "posix"), join(dir, file)].join(" ");
  const hooks = [run("pre-invocation.mjs"), run("stop.mjs"), run("pre-tool-use.mjs")];
  const hooksJson = {
    "piayn-worker-steering": {
      PreInvocation: [{ type: "command", command: hooks[0], timeout: 10 }],
      Stop: [{ type: "command", command: hooks[1], timeout: 10 }],
    },
    "piayn-worker-guards": {
      PreToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: hooks[2], timeout: 10 }] }],
    },
  };
  const files = [...AGY_WORKER_FILES.map((path) => ({ path, text: readFileSync(join(source, path), "utf8") })), { path: "hooks.json", text: `${JSON.stringify(hooksJson, null, 2)}\n` }];
  return { dir, bun: realBun, files, hooks, hash: agyTreeHash(files) };
}
/** The files under `dir` as they are (links read as their target's name; the mark left out), or undefined. */
function readTree(dir: string): { path: string; text: string | Buffer }[] | undefined {
  const out: { path: string; text: string | Buffer }[] = [];
  const walk = (at: string, rel: string, depth: number): boolean => {
    if (depth > 8 || out.length > 200) return false;
    for (const name of readdirSync(at)) {
      if (!rel && name === AGY_WORKER_MARK) continue;
      const full = join(at, name), r = rel ? `${rel}/${name}` : name, st = lstatSync(full);
      if (st.isDirectory()) { if (!walk(full, r, depth + 1)) return false; }
      else if (st.isFile()) out.push({ path: r, text: readFileSync(full) });
      else out.push({ path: r, text: `\0not a file` });
    }
    return true;
  };
  try { return walk(dir, "", 0) ? out : undefined; } catch { return undefined; }
}
/** Whether `dir` carries piayn's mark. */
function marked(dir: string): boolean {
  try {
    const st = lstatSync(join(dir, AGY_WORKER_MARK));
    return st.isFile() && JSON.parse(readFileSync(join(dir, AGY_WORKER_MARK), "utf8"))?.app === "piayn";
  } catch { return false; }
}
/** The folder's state against what this piayn writes (`content`) and what the owner approved (`approved`). */
export function agyWorkerState(content: AgyWorkerContent, approved: string | undefined): AgyWorkerState {
  let st;
  try { st = lstatSync(content.dir); } catch { return "none"; }
  if (!st.isDirectory() || !marked(content.dir)) return "foreign";
  if (approved !== content.hash) return "outdated";
  const tree = readTree(content.dir);
  return tree && agyTreeHash(tree) === content.hash ? "installed" : "changed";
}
/** Writes `content` in (a staging folder beside agents/, marked, renamed over a folder of ours). Throws AgyWorkerError agy_worker_foreign. */
export function agyWorkerInstall(content: AgyWorkerContent): void {
  let st;
  try { st = lstatSync(content.dir); } catch {}
  if (st && (!st.isDirectory() || !marked(content.dir))) throw refuse(AgyWorkerError, "agy_worker_foreign", "A piayn-worker agent piayn did not install is there: it is left alone.");
  const agents = dirname(content.dir);
  mkdirSync(agents, { recursive: true, mode: 0o700 });
  const staging = join(dirname(agents), `.${AGY_WORKER}-${randomUUID()}.tmp`);
  try {
    mkdirSync(staging, { mode: 0o700 });
    for (const f of content.files) {
      const p = join(staging, f.path);
      mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
      writeFileSync(p, f.text, { mode: 0o600 });
    }
    writeFileSync(join(staging, AGY_WORKER_MARK), `${JSON.stringify({ app: "piayn", hash: content.hash, bun: content.bun, at: Date.now() })}\n`, { mode: 0o600 });
    rmSync(content.dir, { recursive: true, force: true });
    renameSync(staging, content.dir);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
/** Removes the folder while it carries piayn's mark (false: none there; throws AgyWorkerError agy_worker_foreign: not ours). */
export function agyWorkerRemove(dir: string): boolean {
  let st;
  try { st = lstatSync(dir); } catch { return false; }
  if (!st.isDirectory() || !marked(dir)) throw refuse(AgyWorkerError, "agy_worker_foreign", "A piayn-worker agent piayn did not install is there: it is left alone.");
  rmSync(dir, { recursive: true, force: true });
  return true;
}

// ---- the inbox ------------------------------------------------------------------------------------------------------
export type AgySteer = { name: string; ts: number; from: "agent" | "owner"; message: string; delivered: boolean };
const STEER_NAME = /^([0-9]{1,16})-([0-9a-f]{12})\.json$/;
/** A steer's file name: its time and the hash of the call (or request) that sent it (the same call: the same tag). */
export const agySteerTag = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);
/** A conversation's inbox folder (undefined: not a conversation id). */
export function agyInboxDir(root: string, conversation: string): string | undefined {
  return AGY_CONVERSATION.test(conversation) ? join(root, conversation.toLowerCase()) : undefined;
}
/**
 * Queues `message` for a conversation (a temporary file renamed in, 600). false: a message with this tag is queued or
 * delivered already (a call run again).
 */
export function agyQueueSteer(dir: string, tag: string, from: "agent" | "owner", message: string, now = Date.now()): string | false {
  mkdirSync(join(dir, "delivered"), { recursive: true, mode: 0o700 });
  const has = (d: string) => { try { return readdirSync(d).some((n) => STEER_NAME.exec(n)?.[2] === tag); } catch { return false; } };
  if (has(dir) || has(join(dir, "delivered"))) return false;
  const name = `${now}-${tag}.json`, tmp = join(dir, `.${name}.${randomUUID()}.tmp`);
  writeFileSync(tmp, JSON.stringify({ ts: now, from, message }), { mode: 0o600 });
  renameSync(tmp, join(dir, name));
  return name;
}
/** The steers of a conversation sent between `from` and `to` (oldest first, the last 20). */
export function agySteers(dir: string, from: number, to = Infinity): AgySteer[] {
  const out: AgySteer[] = [];
  for (const delivered of [false, true]) {
    const d = delivered ? join(dir, "delivered") : dir;
    let names: string[] = [];
    try { names = readdirSync(d).filter((n) => STEER_NAME.test(n)); } catch { continue; }
    for (const name of names) {
      try {
        const e = JSON.parse(readFileSync(join(d, name), "utf8"));
        const ts = Number(e?.ts);
        if (typeof e?.message !== "string" || !(ts >= from && ts <= to)) continue;
        out.push({ name, ts, from: e.from === "owner" ? "owner" : "agent", message: e.message, delivered });
      } catch {}
    }
  }
  return out.sort((a, b) => a.ts - b.ts || (a.name < b.name ? -1 : 1)).slice(-20);
}
