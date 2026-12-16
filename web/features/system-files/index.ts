// SYSTEM.md / APPEND_SYSTEM.md in Settings (Stage 11.1l; the lines and editor are a lazy chunk, ./lazy.ts). In the
// first chunk: (Stage 12.5j) `event: system-files` (SSE 147, both streams: ./state.ts systemFilesEvent) — a save in
// another tab reaches the lines and an open editor here at once.
import { page } from "../../core/page-ref.ts";
import { sse } from "../../core/sse.ts";
import { systemFilesEvent } from "./state.ts";

if (page.has("on")) sse("system-files", systemFilesEvent, 147);
