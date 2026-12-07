// What a new worktree did not do as asked (Stage 10.3e; design .wt/notes/10.3/design/01-choice-ui.md §5; the server's
// 10.3a–10.3f answer and `event: worktree` end): one info line — new files too big to carry, a fetch that failed (made
// from the last fetched base), ignored files not copied, the branch's name not taken, a setup command that did not end
// well (its output is the log's command card). A lazy chunk: web/features/new-session madeNotes and the fork's answer.
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";

type Made = {
  branch?: unknown; base?: unknown; skipped?: unknown; branchKept?: unknown;
  fetched?: { failed?: unknown } | null; copied?: { count?: number; skipped?: number; more?: boolean; failed?: unknown } | null;
  setup?: { status?: string; code?: number | null } | null;
};

/** The line's parts in the page's language (none: all went as asked). */
export function madeLines(b: Made): string[] {
  const out: string[] = [];
  const big = Array.isArray(b.skipped) ? b.skipped.length : Number(b.skipped) || 0;
  if (big > 0) out.push(t("worktree.skipped", { count: big }));
  if (b.fetched && b.fetched.failed) out.push(t("worktree.made.fetchFailed", { base: String(b.base ?? "") }));
  const c = b.copied;
  if (c && c.failed) out.push(t("worktree.made.copyFailed"));
  else if (c && (Number(c.skipped) > 0 || c.more)) out.push(t("worktree.made.copySkipped", { count: Number(c.skipped) || 0 }));
  if (b.branchKept) out.push(t("worktree.made.branchKept", { branch: String(b.branch ?? "") }));
  const s = b.setup;
  if (s && !(s.status === "done" && s.code === 0)) {
    out.push(s.status === "done" ? t("worktree.made.setupFailed", { code: s.code ?? "?" })
      : t(s.status === "timeout" ? "worktree.made.setupTimeout" : s.status === "stopped" ? "worktree.made.setupStopped" : "worktree.made.setupNotRun"));
  }
  return out;
}

/** Says them on the notice line (made again in a language switch). */
export function madeNotes(b: Made): void {
  if (!madeLines(b).length) return;
  page.notice(() => madeLines(b).join(" · "), "info");
}
