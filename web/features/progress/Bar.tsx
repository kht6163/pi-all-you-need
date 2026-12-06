// The progress part's one bar (Stage 9.8f, D463; its own file since Stage 9.9a): drawn by the work chip (./WorkChip.tsx)
// and the overview's progress row (web/features/overview/Body.tsx) — both lazy chunks, so its rules wait with
// progress's lazy stylesheet (withCss("progress"), web/core/css.ts).
import type { ReactNode } from "react";

/** The list's state for its bar and the chip: done (no step now), blocked (the step now is), open. */
export const progState = (p: { now: string; nowBlocked: boolean }): string => (!p.now ? "done" : p.nowBlocked ? "blocked" : "open");

/** n/m as a track and its fill, widths as SVG attributes (no style); its state (done, blocked) colours the fill. */
export function ProgBar({ done, total, state }: { done: number; total: number; state?: string }): ReactNode {
  const W = 24, fill = total > 0 ? Math.round((Math.min(done, total) / total) * W) : 0;
  return (
    <svg className="prog-bar" viewBox={`0 0 ${W} 4`} aria-hidden="true" data-state={state}>
      <rect className="prog-bar-track" width={W} height="4" rx="2" />
      <rect className="prog-bar-fill" width={fill} height="4" rx="2" />
    </svg>
  );
}
