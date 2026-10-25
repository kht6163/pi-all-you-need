/**
 * SSH refusals (Stage 3.9c, D161; the wiki's SSH remote projects design §4.6): one error class for every SSH code of
 * src/ssh/types.ts SSH_ERRORS, with the code's HTTP status and its params. A route answers it as codedError's JSON
 * {error, code, params?}; the helper client (3.9d) and the remote backends (3.9e) read `code` (ssh_busy, ssh_<reason>).
 * The message is English for the log; the browser shows its own `err.<code>` text.
 */
import { SSH_ERRORS, type SshErrorBody, type SshErrorCode, type SshReason } from "./types.ts";

export class SshError extends Error {
  readonly status: number;
  constructor(readonly code: SshErrorCode, message: string, readonly params?: Record<string, unknown>) {
    super(message);
    this.status = SSH_ERRORS[code].status;
  }
  /** The JSON body of the refusal (params only when the code has them). */
  body(): SshErrorBody {
    return { error: this.message, code: this.code, ...(this.params && Object.keys(this.params).length ? { params: this.params } : {}) };
  }
}

/** The refusal of a host's reason (ssh_<reason>, 503): what a request on a failed or latched host gets. */
export function reasonError(reason: SshReason, params?: Record<string, unknown>): SshError {
  return new SshError(`ssh_${reason}` as SshErrorCode, `the SSH host cannot be used now (${reason})`, params);
}
