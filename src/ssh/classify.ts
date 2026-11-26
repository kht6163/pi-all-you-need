/**
 * What ssh's own stderr says went wrong (Stage 3.9c, D161; the wiki's SSH remote projects design §5.5): the table of
 * patterns -> a host reason (tests/ssh-transport.test.ts drives it with the fake's messages and the private sshd's).
 * The first row that matches wins, so the more specific messages come first: a changed key's warning also says "Host
 * key verification failed", a refused login also says "Connection closed". Anything unknown is unreachable (failed:
 * retried with a backoff), and its first line, masked, goes to the log only (stderrLine).
 */
import { maskClip } from "../mask.ts";
import type { SshReason } from "./types.ts";

export const CLASSIFY: readonly (readonly [RegExp, SshReason])[] = [
  [/Bad configuration option|Bad owner or permissions|Can't open user config file|terminating, \d+ bad configuration options|Unsupported Match attribute|keyword \S+ extra arguments/i, "config_error"],
  [/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key for .* has changed/, "host_key_changed"],
  [/No \S+ host key is known for|Host key verification failed/, "host_key_unknown"],
  [/Permission denied \(|Too many authentication failures/, "auth_failed"],
  [/Could not resolve hostname|Name or service not known|nodename nor servname/i, "dns"],
  [/Connection timed out|Operation timed out|timed out during banner exchange/i, "timeout"],
  [/Connection refused|No route to host|Network is unreachable|Connection closed by|Connection reset by/i, "unreachable"],
];

/** The reason ssh's stderr gives (unreachable when nothing matches). */
export function classify(stderr: string): SshReason {
  for (const [re, reason] of CLASSIFY) if (re.test(stderr)) return reason;
  return "unreachable";
}

/** ssh's first non-empty line, masked, blanks folded, at most 200 characters: the only part of ssh's stderr logged (§5.10). */
export function stderrLine(stderr: string): string {
  const line = stderr.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
  return maskClip(line, 200, { tidy: (t) => t.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim() });
}

/** The mux client's words when the master refused a session (sshd's MaxSessions; spike 3). */
export const SESSION_REFUSED = /Session open refused by peer|open failed: administratively prohibited/;
