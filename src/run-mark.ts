// (Stage 12.1k, D616) The server's run marker: PIAYN_RUN=<nonce> (src/platform/proc.ts RUN_MARK) in the environment of
// every process it starts on this computer that its stop, its lifeline and its next start sweep — the projects'
// commands and file helpers (src/project-runner.ts), the update's git and bun install (src/update-apply.ts,
// src/update-package.ts), the skills' git and npx CLI (src/skills/git.ts, src/skills/npx.ts).
// The value is reachable through give() only (a private field): whatever starts a process with it called give() first,
// so `given` cannot miss one. ProjectRunners.stop() skips its reap — a worker and a ps of every process' environment —
// when the mark was never given and no command's pidfile is there (nothing of this run can carry the marker or lead a
// group). The lifeline and the next start get the value once, when the mark is made (`record`): they sweep it
// whatever was given (a server that died cannot tell them).
import { newNonce } from "./mcp/procs.ts";

export class RunMark {
  readonly #nonce: string;
  #given = false;
  /** `record`: called once with the value (the lifeline's nonces file); `nonce`: tests (default a new one). */
  constructor(record?: (nonce: string) => void, nonce: string = newNonce()) {
    this.#nonce = nonce;
    record?.(nonce);
  }
  /** The value for a process about to start with it: from now on the stop sweeps it. */
  give(): string {
    this.#given = true;
    return this.#nonce;
  }
  /** Whether give() was ever called. */
  get given(): boolean { return this.#given; }
  /** The nonces the stop's reap sweeps: none while the mark was never given. */
  sweeps(): string[] { return this.#given ? [this.#nonce] : []; }
}
