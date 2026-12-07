// The worktree setup's lazy parts (Stage 10.3d, D484; design .wt/notes/10.3/design/01-choice-ui.md §4): Settings >
// Projects' Worktree group (./Panel.tsx, with its stylesheet ./worktree-setup.css). Stage 10.3e's "New worktree
// session" sheet reuses ./api.ts and the group's rows.
import { lazy } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

export const WorktreePanel = lazy(() => chunk(withCss("worktree-setup", import("./Panel.tsx"))));
