// The SYSTEM.md / APPEND_SYSTEM.md lines outside their lazy chunk (Stage 12.5j): the `event: system-files` count the
// shown lines (./Lines.tsx) and an open editor (./Editor.tsx) follow. In the first chunk (the SSE handler is
// registered before the lines' chunk comes).
import { createStore } from "zustand/vanilla";

export type SystemFilesEvents = {
  /** `event: system-files` seen so far, and the last one's project ("" : $PIAYN_HOME's) and kind ("system" | "append"). */
  n: number;
  project: string;
  kind: string;
};
export const systemFilesEvents = createStore<SystemFilesEvents>(() => ({ n: 0, project: "", kind: "" }));

/**
 * `event: system-files` {project?, kind} (src/features/system-files.ts, order 147 on both streams): a file was saved or
 * removed from the web (in any tab). The lines of that project — every one for a global file, which a project's row
 * may use — ask again; an editor of that file keeps a text being edited and says the file changed.
 */
export function systemFilesEvent(ev: { data: unknown }): void {
  let project = "", kind = "";
  try {
    const d = JSON.parse(String(ev.data));
    if (d && typeof d === "object") {
      if (typeof d.project === "string") project = d.project;
      if (typeof d.kind === "string") kind = d.kind;
    }
  } catch { /* not JSON: as a change of anything */ }
  systemFilesEvents.setState((s) => ({ n: s.n + 1, project, kind }));
}
