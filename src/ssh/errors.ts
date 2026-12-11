/**
 * SSH refusals (Stage 3.9c, D161; the wiki's SSH remote projects design §4.6): one error class for every SSH code of
 * src/ssh/types.ts SSH_ERRORS, with the code's HTTP status and its params. A route answers it as codedError's JSON
 * {error, code, params?}; the helper client (3.9d) and the remote backends (3.9e) read `code` (ssh_busy, ssh_<reason>).
 * The message is English for the log; the browser shows its own `err.<code>` text.
 * (Stage 11.8k, D590) A marker: made with refuse(SshError, code, message, {params}) — its status the code's in SSH_ERRORS;
 * a route answers json(...refusalReply(e)) ("all": the message and params masked, as maskDeep(e.body()) did). Params are
 * given only when there are some (the body has none then).
 */
import { Refusal, refuse } from "../refusal.ts";
import { SSH_ERRORS, type SshErrorBody, type SshErrorCode, type SshReason } from "./types.ts";

export class SshError extends Refusal {
  static override statuses = SSH_ERRORS;
  declare readonly code: SshErrorCode;
  /** The JSON body of the refusal, unmasked (a route of another area answers maskDeep(e.body()); refusalReply is the same). */
  body(): SshErrorBody {
    return { error: this.message, code: this.code, ...(this.params ? { params: this.params } : {}) };
  }
}

/** The refusal of a host's reason (ssh_<reason>, 503): what a request on a failed or latched host gets. */
export function reasonError(reason: SshReason, params?: Record<string, unknown>): SshError {
  return refuse(SshError, `ssh_${reason}`, `the SSH host cannot be used now (${reason})`, params && Object.keys(params).length ? { params } : {});
}
