// Commands people run themselves from the composer (Stage 3.1c), as in pi's terminal app and pi-pocket (adapted from
// pi-pocket (MIT) src/server/shell.ts and web/composer.js): "!cmd" runs in the session's folder and the agent sees the
// command and (the end of) its output from its next request on; "!!cmd" runs the same way but only the people here see
// it. The command runs on this computer (project-runner.ts run(), `bash -c`, the project's network as
// the agent's own bash has it, the session's worktree when it has one), one at a time per session, never while the
// agent works. Its outcome is a transcript entry (SHELL_ENTRY_KIND), so it survives a reload, the history, the export
// and a fork; with "!" the entry carries the model message (shellMessage) the next request sees.
// This file: the command check, the output's tail, the entry data and the model message (no I/O). The route, the
// running state and the run itself: src/features/shell.ts; the entry's view: src/agent.ts.
import { fence } from "./export.ts";
import { checkSecrets, clipMasked, knownEndAt, longestKnownSecret, maskExec, maskingOn, TOKEN_LENGTH } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";

/** The transcript entry kind of a command's outcome (a durable contract: never renamed). */
export const SHELL_ENTRY_KIND = "piayn.shell";
/** Longest command (characters, after trimming): pi-pocket's MAX_COMMAND. */
export const MAX_SHELL_COMMAND = 4000;
/** How long a command may run before its process group is killed (PIAYN_SHELL_TIMEOUT_MS overrides it, for tests). */
export const SHELL_TIMEOUT_MS = 10 * 60_000;
/** Bytes of output kept by run() (its end: results and errors are usually there; stderr goes into stdout). */
export const SHELL_MAX_BYTES = 64 * 1024;
/** Characters of the (masked) output the agent gets in its message (the end). */
export const SHELL_CONTEXT_CHARS = 16_000;

export type ShellStatus = "done" | "timeout" | "stopped" | "killed" | "failed";
export const SHELL_STATUSES: readonly ShellStatus[] = ["done", "timeout", "stopped", "killed", "failed"];

/** A refused command: status and code for the JSON answer. */
export class ShellRefused extends Refusal {
  static override mask = "none" as const;
}

/** What follows the "!" / "!!": trimmed; empty, too long, NUL, unscannable or holding a known secret is refused. */
export function shellCommand(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") throw refuse(ShellRefused, "bad_shell", "say which command to run, such as !git status", { status: 400 });
  const t = raw.trim();
  if (t.length > MAX_SHELL_COMMAND) throw refuse(ShellRefused, "text_too_long", `commands are limited to ${MAX_SHELL_COMMAND} characters`, { status: 413, params: { max: MAX_SHELL_COMMAND } });
  if (t.includes("\0")) throw refuse(ShellRefused, "bad_shell", "the command holds a NUL character", { status: 400 });
  // the command runs as typed but is stored and shown masked: a known secret in it would run one thing and record another
  const s = checkSecrets(t);
  if (s === "unscannable") throw refuse(ShellRefused, "input_unscannable", "the command cannot be scanned for secrets", { status: 400 });
  if (s === "secret") throw refuse(ShellRefused, "shell_secret", "the command holds a secret value", { status: 400 });
  return t;
}

/**
 * Terminal escape sequences (colors, cursor moves, titles: CSI, OSC and two-character ESC sequences), which a command
 * that forces color prints (`ls --color=always`, FORCE_COLOR). pi-pocket strips CSI the same way (src/server/shell.ts
 * ANSI); OSC and the short forms too here, so a sequence inside a secret cannot hide it from the exact match.
 */
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)?|\x1b[@-Z\\-_]/g;
export const stripAnsi = (text: string): string => text.replace(ANSI, "");

/**
 * The output as stored: without terminal escapes, exec-masked (known secret values), then, when run() kept only its end
 * (truncated), from the first whole line on: the cut may have split a secret, whose rest no exact match can recognize
 * any more; (Stage 5.9r, D327) the first whole line after a known secret's end the cut left, which may hold line breaks
 * (a PEM in a secret env value; mask.ts knownEndAt). A kept end with no line break at all (minified JSON, a progress bar
 * drawn with \r) loses only as many characters as the longest known secret has, or the base64url run it starts with up
 * to the 42 characters a login token's end may hold (no hash finds a token without its start), so a split one's rest is
 * gone and the rest of the output stays. (Stage 13.0g) Masking off: the kept end as it is.
 */
export function shellOutput(raw: string, truncated: boolean): string {
  let t = maskExec(stripAnsi(raw));
  if (truncated && maskingOn()) {
    const k = knownEndAt(t), nl = t.indexOf("\n", Math.max(0, k - 1));
    const run = new RegExp(`^[A-Za-z0-9_-]{0,${TOKEN_LENGTH - 1}}`).exec(t)![0].length;
    t = nl >= 0 ? t.slice(nl + 1) : t.slice(Math.min(t.length, Math.max(longestKnownSecret(), k, run)));
  }
  return t;
}

/**
 * (Stage 6.2j, D345) run()'s two streams as the stored output: stdout, then stderr. Each keeps its own end (keepTail, at
 * most `maxBytes` bytes each): bash puts stderr into stdout (`exec 2>&1`), but PowerShell on an SSH host keeps them
 * apart, and a cut stderr's start, in the middle of the text, was not judged (shellOutput saw the joined text's start
 * only). A stream is cut when run() truncated and it holds the cap (a cut character decoded as U+FFFD: 3 bytes less).
 */
export function runOutput(r: { stdout: string; stderr: string; truncated: boolean }, maxBytes = SHELL_MAX_BYTES): string {
  if (!r.stderr) return shellOutput(r.stdout, r.truncated);
  const cut = (s: string) => r.truncated && Buffer.byteLength(s, "utf8") >= maxBytes - 3;
  // (masked again joined: a known value across the junction, stdout's end and stderr's start, as the joined call masked it)
  return maskExec(shellOutput(r.stdout, cut(r.stdout)) + shellOutput(r.stderr, cut(r.stderr)));
}

/** A command's outcome as stored in its entry (`command` and `output` exec-masked). */
export type ShellData = {
  command: string; context: boolean; status: ShellStatus; code: number | null; ms: number; output: string;
  /** Only the end of what it printed is kept. */
  truncated?: boolean;
  /** Why it could not run (status "failed"), exec-masked; (Stage 10.3f) why it was killed (status "killed": a setup command a server's stop cut short). */
  error?: string;
  at: number;
  /** (Stage 10.3b, D487) "setup": the project's worktree setup command, run when the session's worktree was made. */
  origin?: "setup";
};

/**
 * The end of `text` within `max` characters, from a line start (whole lines read better than a cut one). (Stage 6.2n,
 * D345) `text` is masked: the cut leaves a marker or a surrogate pair out whole (clipMasked).
 */
export function tailLines(text: string, max: number): { text: string; clipped: boolean } {
  if (text.length <= max) return { text, clipped: false };
  const t = clipMasked(text, max, { end: true }), nl = t.indexOf("\n");
  return { text: nl >= 0 && nl < t.length - 1 ? t.slice(nl + 1) : t, clipped: true };
}

const seconds = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`;

/**
 * The agent's message for a "!" command (a user message of its own, placed where the command ran): a "[note] " line
 * like the server's other notes (agent.ts noteRevert), the command and its output each in a fence no backtick run in
 * them can close (export.ts fence), and how it ended. The output's end, at most SHELL_CONTEXT_CHARS.
 */
export function shellMessage(d: ShellData, timeoutMs = SHELL_TIMEOUT_MS): string {
  const { text: out, clipped } = tailLines(d.output.replace(/\s+$/, ""), SHELL_CONTEXT_CHARS);
  const how = d.status === "timeout" ? `It did not finish within ${Math.round(timeoutMs / 1000)} s and was stopped.`
    : d.status === "stopped" ? "The user stopped it before it finished."
    : d.status === "killed" ? (d.error ? `It was killed before it finished: ${d.error}.` : "It was killed before it finished (its project was removed or moved).")
    : d.status === "failed" ? `It could not run: ${d.error ?? "unknown error"}`
    : `Exit code ${d.code ?? "?"}.`;
  const parts = [
    d.origin === "setup"
      ? `[note] The project's worktree setup command ran in this session's new worktree before your first message (set in piayn's project settings; it took ${seconds(d.ms)}):`
      : `[note] The user ran a shell command in the session's folder (typed as "!" in the composer; it took ${seconds(d.ms)}):`,
    fence(d.command, "sh"),
    how,
  ];
  if (d.status !== "failed") {
    parts.push(out.trim() !== "" ? `${clipped || d.truncated ? "The end of its output" : "Its output"} (stdout and stderr):\n\n${fence(out)}`
      : d.truncated ? "Its output was too long to keep, and none of its end could be kept." : "It printed nothing.");
  }
  return parts.join("\n\n");
}
