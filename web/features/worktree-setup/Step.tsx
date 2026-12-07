// (Stage 10.3e; design .wt/notes/10.3/design/01-choice-ui.md §5) The header's pill while a worktree is made: its step's
// words ("Fetching", "Copying files", "Running the setup command"; the make itself keeps "Preparing its folder"). A lazy
// chunk (web/features/topbar Pills): until it is here, the pill's own words. The setup command stops from the running
// command's bar (web/features/shell ShellBar, POST /shell/stop): it is the session's running command.
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";

export function StepText({ step }: { step: string; text: string }): ReactNode {
  const t = useT();
  return <>{t(`worktree.step.${step}`)}</>;
}
