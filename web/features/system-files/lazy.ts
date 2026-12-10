// The SYSTEM.md / APPEND_SYSTEM.md lines' lazy part (Stage 11.1l; D564): Settings > General's card and each row of
// Settings > Projects (./Lines.tsx, with its stylesheet ./system-files.css) — not with the first screen.
import { lazy } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

export const SystemFilesLines = lazy(() => chunk(withCss("system-files", import("./Lines.tsx"))));
