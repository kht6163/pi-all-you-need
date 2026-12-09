// The update's request error codes (Stage 10.9o, D548, D549; src/update.ts, src/update-apply.ts, src/features/update.ts)
// and their texts (update.err.*): only the about chunk imports this, so the first screen's dictionary part (which holds
// err.*) stays as it was. GitHub's answers that were not a list share one text, as do the two ways of not reaching it.
import { registerErrors } from "../../lib/core-errors.ts";

registerErrors({
  update_off: "update.err.off", update_busy: "update.err.busy", update_too_soon: "update.err.too_soon", update_rate_limited: "update.err.rate_limited",
  update_redirect: "update.err.answer", update_http: "update.err.answer", update_too_large: "update.err.answer", update_bad_answer: "update.err.answer",
  update_timeout: "update.err.unreachable", update_unreachable: "update.err.unreachable",
  // [Update] (D549): the checkout's checks, the fetch, the move, the start check
  update_none: "update.err.none", update_stale: "update.err.stale", update_no_git: "update.err.no_git", update_not_git: "update.err.not_git",
  update_busy_repo: "update.err.busy_repo", update_branch: "update.err.branch", update_detached: "update.err.detached", update_dirty: "update.err.dirty",
  update_not_ff: "update.err.not_ff", update_fetch: "update.err.fetch", update_tag_mismatch: "update.err.tag_mismatch", update_move: "update.err.move",
  update_check_failed: "update.err.check_failed", update_bad_body: "update.err.bad_body",
  // (D551) a bun global package's [Update]: its checks, npm's answer, bun's install
  update_unmanaged: "update.err.unmanaged", update_local_install: "update.err.local_install", update_fork_install: "update.err.fork_install",
  update_not_writable: "update.err.not_writable", update_not_published: "update.err.not_published", update_no_provenance: "update.err.no_provenance",
  update_registry: "update.err.registry", update_install: "update.err.install", update_install_version: "update.err.install_version",
  // (Stage 10.9zc, SR15) npm's version from another repository's CI; bytes other than npm's
  update_wrong_repository: "update.err.wrong_repository", update_install_integrity: "update.err.install_integrity",
  // (Stage 11.0a, D554) installed under the package's old name, piayn
  update_legacy_name: "update.err.legacy_name",
});
