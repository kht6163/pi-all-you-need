// The tools' local env base (Stage 6.3p, D348: moved out of src/sandbox.ts as src/spill-env.ts; Stage 6.6p renamed
// it, SpillEnv and spillFailure, for what they do since the bash spill went in Stage 6.4s): HostExecEnv,
// pi-durable's NodeExecutionEnv whose temp files go to the server's spill folder (data/run/spill: code mode's temp
// folders), whose exec writes no spill (Stage 6.4s, D352) and whose own failures name none of the server's files (Stage
// 6.2z, D346), spillFolderFailure (src/ssh/env.ts too) and ownExecFailure. src/confined-env.ts createConfinedEnv builds
// on it.
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { err, ExecutionError, FileError, ok } from "@earendil-works/pi-durable/env";
import { ONE_LINE } from "./fence.ts";
import { maskClip } from "./mask.ts";

// (src/confined-env.ts's)
export { safeNamePart, HostExecEnv };

/** Temp-name parts may not contain path separators or "..": a prefix like "../" would escape the temp directory. */
const SAFE_NAME_PART = /^[A-Za-z0-9._-]{0,64}$/;
const safeNamePart = (v: unknown) => v === undefined || v === null || (typeof v === "string" && SAFE_NAME_PART.test(v) && !v.includes(".."));

/** The error code of a failed file or process call (ENOENT, EACCES, ENOSPC ...), from it or its causes. */
function errnoOf(e: unknown): string | undefined {
  for (let x: any = e, i = 0; x && typeof x === "object" && i < 5; x = x.cause, i++) if (typeof x.code === "string" && /^E[A-Z0-9]+$/.test(x.code)) return x.code;
  return undefined;
}
/**
 * (Stage 6.2z, D346) What a failure of the server's spill folder says ($PIAYN_HOME/data/run/spill: the tools' temp
 * folders, locally and for an SSH host; until Stage 6.4s also the bash tool's whole output past pi-durable's spill
 * thresholds): its error code only. Node's message names the folder or a file in it ("ENOTDIR: not a directory, mkdtemp
 * '<folder>/tmp-XXXXXX'"), a path of the server's, and it went to the model, the stored result and the card
 * (pi-durable's "Failed to preserve complete shell output: <message>"); the server's log keeps it.
 */
export function spillFolderFailure(e: unknown): string {
  const code = errnoOf(e);
  return `${SPILL_UNUSABLE}${code ? ` (${code})` : ""}`;
}
const SPILL_UNUSABLE = "the server's spill folder could not be used";
/** pi-durable's words before a spill's failure (env/node.js failSpill; src/ssh/env.ts's too). */
const PRESERVE_FAILED = "Failed to preserve complete shell output: ";
/** A failure's message for the server's log: masked, on one line. */
const logLine = (e: unknown) => maskClip(String((e as any)?.message ?? e), 400, ONE_LINE);

/**
 * NodeExecutionEnv whose temp files go to spillDir (700) instead of the host /tmp (without one: the host's, as
 * NodeExecutionEnv's), whose exec writes no spill (Stage 6.4s, D352: see exec), and whose own failures name none of
 * the server's files (Stage 6.2z, D346): the spill folder (spillFolderFailure) and the project's shell script
 * (data/run/sh/<id>: "Custom shell path not found: <path>", a spawn error "EACCES: permission denied, posix_spawn
 * '<path>'"); the whole message goes to `log`.
 */
class HostExecEnv extends NodeExecutionEnv {
  readonly #shell: string;
  readonly #spillDir: string | undefined;
  constructor(opts: ConstructorParameters<typeof NodeExecutionEnv>[0], spillDir: string | undefined, private log?: (line: string) => void) {
    super(opts);
    this.#shell = String(opts?.shellPath ?? "");
    // (as the paths in Node's messages are: joined, so normalized)
    this.#spillDir = spillDir ? resolve(spillDir) : undefined;
  }
  #folderFailed(e: unknown) {
    this.log?.(`spill folder: ${logLine(e)}`);
    return err(new FileError("unknown", spillFolderFailure(e)));
  }
  override async createTempDir(prefix: string | undefined, context: any): Promise<any> {
    if (!safeNamePart(prefix)) return err(new FileError("permission_denied", "invalid temp prefix"));
    if (this.#spillDir === undefined) return super.createTempDir(prefix, context);
    try { return ok(await mkdtemp(join(this.#spillDir, prefix ?? "tmp-"))); } catch (e) { return this.#folderFailed(e); }
  }
  /** pi-durable's (a new folder, an empty file in it), its failure as createTempDir's. */
  override async createTempFile(o: { prefix?: string; suffix?: string } | undefined, context: any): Promise<any> {
    if (this.#spillDir === undefined) return super.createTempFile(o, context);
    const dir = await this.createTempDir("tmp-", context);
    if (!dir.ok) return dir;
    const file = join(dir.value, `${o?.prefix ?? ""}${randomUUID()}${o?.suffix ?? ""}`);
    // (D571) 600 by its mode, not by a umask (ssh/env.ts the same)
    try { await writeFile(file, "", { mode: 0o600 }); return ok(file); } catch (e) { return this.#folderFailed(e); }
  }
  /**
   * pi-durable's exec without its spill, its own failures as ownExecFailure says them. (Stage 6.4s, D352) pi-durable's
   * bash asks for the whole output in a temp file once it passes 2000 lines or 50 KiB (`spill`): the raw output, before
   * any masking, in the spill folder until the call ended, and the model never read it (Stage 6.2x). Without the
   * option NodeExecutionEnv writes nothing; the output still streams to onOutput, the window and its notice as before.
   */
  override async exec(command: string | readonly string[], options: any, context: any): Promise<any> {
    const r: any = await super.exec(command, options?.spill === undefined ? options : { ...options, spill: undefined }, context);
    if (r?.ok !== false) return r;
    const own = ownExecFailure(r.error, { spillDir: this.#spillDir, shell: this.#shell });
    if (!own) return r;
    this.log?.(`${own.what}: ${logLine(r.error)}`);
    return err(own.error);
  }
}

/**
 * (Stage 6.2z, D346) An exec failure of the server's own files, as the tool gets it: the spill (pi-durable's "Failed to
 * preserve complete shell output: <Node's message>", e.g. the spill file's stream "EACCES: permission denied, open
 * '<file>'"; or any message naming the folder) or the shell script ("Custom shell path not found: <path>", a spawn error
 * of that path): the same code and spill path, the error code only. Undefined for any other failure, which stays as it is
 * ("Working directory does not exist: <the project's folder>", exit codes, timeouts; review).
 */
export function ownExecFailure(e: any, o: { spillDir?: string; shell?: string }): { what: "spill folder" | "shell"; error: ExecutionError } | undefined {
  const msg = String(e?.message ?? "");
  const spill = !msg.startsWith(PRESERVE_FAILED + SPILL_UNUSABLE)
    && (msg.startsWith(PRESERVE_FAILED) || (!!o.spillDir && msg.includes(o.spillDir)));
  const shell = !spill && !!o.shell
    && ((e?.code === "shell_unavailable" && msg === `Custom shell path not found: ${o.shell}`) || (e?.code === "spawn_error" && e?.cause?.path === o.shell));
  if (!spill && !shell) return undefined;
  const code = errnoOf(e);
  const x = new ExecutionError(e?.code ?? "unknown", spill ? `${PRESERVE_FAILED}${spillFolderFailure(e)}` : `The project's shell could not be started (${code ?? e?.code ?? "error"})`);
  if (typeof e?.spillPath === "string") x.spillPath = e.spillPath;
  return { what: spill ? "spill folder" : "shell", error: x };
}
