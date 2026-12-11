/**
 * The auth relay (Stage 3.9c2, D169; the wiki's SSH remote projects design §5.8, Q12, T16): a password, a
 * keyboard-interactive code or a key's passphrase ssh asks while a master logs in is shown to the people in the UI,
 * and the first answer goes back to ssh — never stored, never logged, never sent back over SSE.
 *
 * - The askpass program: data/run/ssh/askpass (700), `#!/bin/sh` + `exec {the server's bun} --no-env-file
 *   data/run/ssh/askpass.js "$@"` (no python, no socat; Stage 7.4g, D386: ssh runs it in data/run/ssh, and a .env
 *   there would fill what ssh's env lacks, its token too). ssh gives it the question as argv[1]; it sends {token, prompt} to the unix socket
 *   data/run/ssh/askpass.sock (the run folder is 700) and prints the answer, or exits 1 (cancelled, refused).
 * - A master attempt gets a one-use token in its env (PIAYN_SSH_ASKPASS_TOKEN) with SSH_ASKPASS and
 *   SSH_ASKPASS_REQUIRE=force; a question carrying another token is refused at once.
 * - A question: `event: ssh-auth` {id, hostId, prompt (masked, control characters out, 200 characters), echo, expires};
 *   the answer (POST /api/ssh/auth/<id>, one use, answerBytes at most) is registered as a known secret when it is
 *   long enough for that (mask.ts MIN_SECRET_LENGTH: a 6-digit code is not, masking it would wreck output), written to
 *   the askpass and forgotten; then {id, done: true}. Cancel: the askpass exits 1 and the attempt ends auth_needed.
 * - At most SSH_LIMITS.authPrompts questions per attempt; the attempt's questions have SSH_LIMITS.authMs in all.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_ENV_FILE } from "../bun-env.ts";
import { maskClip, MIN_SECRET_LENGTH, registerSecret } from "../mask.ts";
import type { Os } from "../platform/index.ts";
import { pathFits, unixSocketMax } from "../platform/sun-path.ts";
import { SshError } from "./errors.ts";
import { refuse } from "../refusal.ts";
import { SSH_LIMITS, type SshAuthEvent } from "./types.ts";

/** The env variable the askpass reads its attempt's token from (the master's env only). */
export const ASKPASS_TOKEN = "PIAYN_SSH_ASKPASS_TOKEN";

/** The askpass's own code: argv[1] to the socket with the token, the answer to stdout. */
const ASKPASS_JS = (sock: string) => `// piayn's ssh askpass (src/ssh/askpass.ts): asks the server over its socket; prints the answer or exits 1
const net = require("node:net");
const token = process.env.${ASKPASS_TOKEN} || "";
const prompt = String(process.argv[2] || "").slice(0, 4096);
const s = net.connect(${JSON.stringify(sock)});
let buf = "";
const fail = () => process.exit(1);
s.on("error", fail);
s.on("connect", () => s.write(JSON.stringify({ t: token, p: prompt }) + "\\n"));
s.on("data", (d) => {
  buf += d;
  const nl = buf.indexOf("\\n");
  if (nl < 0) { if (buf.length > 8192) fail(); return; }
  let m;
  try { m = JSON.parse(buf.slice(0, nl)); } catch { fail(); }
  if (typeof m?.a !== "string") fail();
  process.stdout.write(m.a + "\\n", () => process.exit(0));
});
s.on("end", fail);
`;

/** A question shown in the UI as text (the remote's words are data): masked, no control or format characters, 200 characters. */
export const promptText = (p: string): string => maskClip(p, SSH_LIMITS.promptChars, { tidy: (t) => t.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim() });

/** (Stage 6.9f) ssh's question for a key of this machine (a passphrase, a security key's PIN): declining it sends the host nothing. */
export const KEY_QUESTION = /^Enter (?:passphrase for key |passphrase for |PIN for )/;

type Pending = { id: string; ev: Extract<SshAuthEvent, { echo: boolean }>; reply: (answer: string | null) => void };
export type AuthAttempt = {
  hostId: string;
  /**
   * (Stage 6.8l, D366) a warm-up's: a question is shown to nobody and ends the attempt auth_needed; (Stage 6.9f, D370)
   * its master is stopped first (onGiveUp, as a cancelled question's), so ssh sends the host nothing for it (told no, it
   * sent an empty password: a failed login on the host); a key's passphrase or PIN (KEY_QUESTION) is only told no.
   * Read when a question comes: (Stage 6.9g) a request that takes the warm-up over clears it on the attempt attempt()
   * returned (the one the relay holds) while the attempt is open
   */
  quiet?: boolean;
  /** the master's extra env (SSH_ASKPASS, SSH_ASKPASS_REQUIRE, the token) */
  env: Record<string, string>;
  /** set by a cancel, the time running out or too many questions: the attempt's end is auth_needed */
  needed: boolean;
  /** when the attempt's questions must be answered by (0: no question yet) */
  deadline: number;
  /** ends the attempt: its open questions are cancelled (done events) */
  end: () => void;
};

export type AskpassOptions = {
  /** data/run/ssh */
  run: string;
  /** the bun the askpass runs with (the server's) */
  bun?: string;
  log: (line: string) => void;
  /** `event: ssh-auth` */
  notify: (ev: SshAuthEvent) => void;
  /** a question came for a host (its state: auth) / the last one was answered (connecting) */
  onAsk: (hostId: string) => void;
  onAnswered: (hostId: string) => void;
  /** the attempt's time ran out or it was cancelled (the master is stopped) */
  onGiveUp: (hostId: string) => void;
  now?: () => number;
  authMs?: number;
  /** tests: the OS whose sun_path bounds the socket's path (src/platform/sun-path.ts) */
  os?: Os;
};

export class AskpassRelay {
  readonly program: string;
  readonly socket: string;
  private server?: ReturnType<typeof Bun.listen>;
  private attempts = new Map<string, AuthAttempt & { prompts: number; timer?: ReturnType<typeof setTimeout> }>();
  private pending = new Map<string, Pending & { token: string }>();
  constructor(private o: AskpassOptions) {
    this.program = join(o.run, "askpass");
    this.socket = join(o.run, "askpass.sock");
  }
  private now = () => (this.o.now ?? Date.now)();
  /** Whether the socket's path fits sun_path (src/platform/sun-path.ts). */
  fits(): boolean { return pathFits(this.socket, unixSocketMax(this.o.os)); }

  /**
   * Writes the program and listens (the run folder exists, 700). (Stage 10.5g, D519) A socket path longer than sun_path
   * takes (107 bytes on Linux, 103 on macOS) throws socket_path_long before anything is written (Bun.listen's own error
   * did not say why); the transport then refuses every host's start with that reason.
   */
  start(): void {
    if (!this.fits()) throw refuse(SshError, "ssh_socket_path_long", `the login relay's socket path is ${Buffer.byteLength(this.socket)} bytes, more than ${unixSocketMax(this.o.os)} (a unix socket's sun_path): use a shorter PIAYN_HOME`);
    const js = join(this.o.run, "askpass.js");
    writeFileSync(js, ASKPASS_JS(this.socket), { mode: 0o600 });
    chmodSync(js, 0o600);
    const bun = this.o.bun ?? process.execPath;
    writeFileSync(this.program, `#!/bin/sh\nexec '${bun.replace(/'/g, `'\\''`)}' ${NO_ENV_FILE} '${js.replace(/'/g, `'\\''`)}' "$@"\n`, { mode: 0o700 });
    chmodSync(this.program, 0o700);
    rmSync(this.socket, { force: true });
    const self = this;
    this.server = Bun.listen<{ buf: string; asked?: boolean }>({
      unix: this.socket,
      socket: {
        open(s) { s.data = { buf: "" }; },
        data(s, d) {
          if (s.data.asked) return;
          s.data.buf += new TextDecoder().decode(d);
          if (s.data.buf.length > 16_384) { s.end(); return; }
          const nl = s.data.buf.indexOf("\n");
          if (nl < 0) return;
          s.data.asked = true;
          let m: any;
          try { m = JSON.parse(s.data.buf.slice(0, nl)); } catch { s.end(); return; }
          self.ask(String(m?.t ?? ""), String(m?.p ?? ""), (answer) => {
            try { if (answer === null) s.end(); else s.end(`${JSON.stringify({ a: answer })}\n`); } catch {}
          });
        },
        close() {},
        error() {},
      },
    });
    chmodSync(this.socket, 0o600);
  }

  /** A new master attempt: its token and env. `quiet` (Stage 6.8l): a warm-up's, which asks nobody. */
  attempt(hostId: string, o: { quiet?: boolean } = {}): AuthAttempt {
    const token = randomBytes(24).toString("hex");
    const a = {
      hostId, prompts: 0, needed: false, deadline: 0, ...(o.quiet ? { quiet: true } : {}),
      env: { SSH_ASKPASS: this.program, SSH_ASKPASS_REQUIRE: "force", [ASKPASS_TOKEN]: token },
      end: () => this.endAttempt(token),
    } as AuthAttempt & { prompts: number; timer?: ReturnType<typeof setTimeout> };
    this.attempts.set(token, a);
    return a;
  }
  private endAttempt(token: string): void {
    const a = this.attempts.get(token);
    if (!a) return;
    this.attempts.delete(token);
    if (a.timer) clearTimeout(a.timer);
    for (const [id, p] of this.pending) if (p.token === token) this.drop(id, null);
  }
  private drop(id: string, answer: string | null): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    p.reply(answer);
    this.o.notify({ id, done: true });
  }

  private ask(token: string, prompt: string, reply: (answer: string | null) => void): void {
    const a = this.attempts.get(token);
    if (!a || a.needed) { reply(null); return; }
    // (Stage 6.8l, D366) a warm-up's login: no question goes to the UI, the start ends auth_needed; (Stage 6.9f) its
    // master stopped before the askpass answers (killed with its group while ssh waits for it: nothing goes to the host).
    // A key's passphrase or PIN (ssh's own words, this machine's): only told no, as before — ssh tries its other keys
    // and sends the host nothing for it
    if (a.quiet) {
      if (KEY_QUESTION.test(prompt)) { reply(null); return; }
      a.needed = true;
      this.o.onGiveUp(a.hostId);
      reply(null);
      return;
    }
    if (++a.prompts > SSH_LIMITS.authPrompts) {
      a.needed = true;
      this.o.log(`[ssh ${a.hostId}] login: more than ${SSH_LIMITS.authPrompts} questions, given up`);
      reply(null);
      this.o.onGiveUp(a.hostId);
      return;
    }
    if (!a.deadline) {
      const ms = this.o.authMs ?? SSH_LIMITS.authMs;
      a.deadline = this.now() + ms;
      a.timer = setTimeout(() => {
        a.needed = true;
        this.endAttempt(token);
        this.o.onGiveUp(a.hostId);
      }, ms);
    }
    const id = randomBytes(12).toString("hex");
    const ev = { id, hostId: a.hostId, prompt: promptText(prompt), echo: false, expires: a.deadline };
    this.pending.set(id, { id, ev, reply, token });
    this.o.onAsk(a.hostId);
    this.o.notify(ev);
  }

  /** The open questions (GET /api/ssh: a tab opened after the event). */
  questions(): Extract<SshAuthEvent, { echo: boolean }>[] { return [...this.pending.values()].map((p) => p.ev); }
  /** A host's attempt has an open question. */
  asking(hostId: string): boolean { return [...this.pending.values()].some((p) => p.ev.hostId === hostId); }

  /** The answer to a question (one use): false when it is not open (answered, cancelled, expired). */
  answer(id: string, answer: string): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    // from now on the answer is a secret of this server: masked in every output, a tool call holding it refused
    if (answer.length >= MIN_SECRET_LENGTH) registerSecret(answer, "an SSH login answer");
    const hostId = p.ev.hostId;
    this.drop(id, answer);
    if (!this.asking(hostId)) this.o.onAnswered(hostId);
    return true;
  }
  /** Cancels a question: its attempt ends auth_needed. */
  cancel(id: string): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    const a = this.attempts.get(p.token);
    if (a) a.needed = true;
    this.drop(id, null);
    if (a) this.o.onGiveUp(a.hostId);
    return true;
  }

  close(): void {
    for (const t of [...this.attempts.keys()]) this.endAttempt(t);
    try { this.server?.stop(true); } catch {}
    rmSync(this.socket, { force: true });
  }
}
