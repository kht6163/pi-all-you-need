// Settings > Skills' add sheet, its state and requests (Stage 11.1h, D563; design 11.1 §7; the pane's and the sheet's
// lazy chunk). A public https git repository (its URL, a ref and a folder in it: optional) previewed (POST
// /api/skills/preview: the server fetches that one commit — each skill's files, size, executables, links and SKILL.md
// come back), the skills ticked, installed (POST /api/skills/install {previewId, pick}). A folder of that name there
// already (409 skill_exists {name, by}): the sheet asks in its own line; Replace posts again with replace (the old
// folder kept as a backup by the server). Done: the sheet closes, the list says what came.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { skillsUi } from "./state.ts";
import { installed, skillErrorText } from "./store.ts";

/** One skill of a preview (src/skills/install.ts PreviewSkill). */
export type PreviewSkill = { path: string; name: string; description: string; files: number; bytes: number; executables: string[]; links: string[]; submodules: string[]; body: string; refused?: string };
export type Preview = { previewId: string; url: string; ref?: string; commit: string; skills: PreviewSkill[] };
export type AddState = SheetState & {
  /** what the fields say */
  url: string;
  ref: string;
  path: string;
  /** the last preview of these fields (null: none yet, or a field changed since) */
  preview: Preview | null;
  /** the ticked skills' names */
  pick: string[];
  /** a request on its way */
  busy: "" | "preview" | "install";
  /** the last refusal's words ("" none) */
  err: string;
  /** 409 skill_exists: the folder that is there already, asked about in the sheet */
  exists: { name: string; by: string } | null;
  /** one more per opening (the body starts afresh) */
  run: number;
};
const fresh = () => ({ url: "", ref: "", path: "", preview: null, pick: [], busy: "" as const, err: "", exists: null });
export const addSheet = createStore<AddState>(() => ({ ...sheetClosed(), ...fresh(), run: 0 }));
const get = () => addSheet.getState();
const set = (p: Partial<AddState>) => addSheet.setState(p);

/** [Add skill]: the sheet, empty (its chunk drawn by the layers place from now on: ./index.ts). */
export function openAdd(): void {
  if (openSheet(addSheet, { ...fresh(), run: get().run + 1 })) skillsUi.setState({ sheet: true });
}
export const closeAdd = (refocus = true) => closeSheet(addSheet, refocus);

/** A field typed in: the preview it had is gone (what the server previewed is no longer what it says). */
export function setField(k: "url" | "ref" | "path", v: string): void {
  set({ [k]: v, ...(get().preview ? { preview: null, pick: [] } : {}), err: "", exists: null } as Partial<AddState>);
}

const str = (v: unknown, n = 4096) => (typeof v === "string" ? v.slice(0, n) : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50).map((x) => x.slice(0, 300)) : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
function previewOf(r: any): Preview | null {
  if (!r || typeof r.previewId !== "string" || !Array.isArray(r.skills)) return null;
  const skills = r.skills.filter((s: any) => s && typeof s.name === "string").map((s: any): PreviewSkill => ({
    path: str(s.path, 500), name: str(s.name, 200), description: str(s.description), files: num(s.files), bytes: num(s.bytes),
    executables: strs(s.executables), links: strs(s.links), submodules: strs(s.submodules), body: str(s.body, 16 * 1024), ...(typeof s.refused === "string" ? { refused: str(s.refused, 40) } : {}),
  }));
  return { previewId: r.previewId, url: str(r.url, 2000), ...(typeof r.ref === "string" ? { ref: str(r.ref, 200) } : {}), commit: str(r.commit, 64), skills };
}

/** [Preview]: the repository's skills at its ref (the ones that can be installed ticked). */
export async function previewNow(): Promise<void> {
  const s = get();
  if (s.busy || !s.url.trim()) return;
  set({ busy: "preview", err: "", exists: null, preview: null, pick: [] });
  try {
    const r = await api("/api/skills/preview", { method: "POST", body: JSON.stringify({ source: s.url.trim(), ...(s.ref.trim() ? { ref: s.ref.trim() } : {}), ...(s.path.trim() ? { path: s.path.trim() } : {}) }) });
    const p = previewOf(r);
    if (!get().open) return;
    set({ preview: p, pick: p ? p.skills.filter((x) => !x.refused && x.name).map((x) => x.name) : [], ...(p ? {} : { err: skillErrorText(undefined, "skills.add.failed") }) });
  } catch (err) {
    if (!loggedOut(err)) set({ err: skillErrorText(err as ApiError, "skills.add.failed") });
  } finally {
    set({ busy: "" });
  }
}

export function togglePick(name: string): void {
  const pick = get().pick;
  set({ pick: pick.includes(name) ? pick.filter((n) => n !== name) : [...pick, name], exists: null });
}

/** [Install] (`replace`: the sheet's Replace after a 409 skill_exists). */
export async function installNow(replace = false): Promise<void> {
  const s = get();
  if (s.busy || !s.preview || !s.pick.length) return;
  set({ busy: "install", err: "", exists: null });
  try {
    const r: any = await api("/api/skills/install", { method: "POST", body: JSON.stringify({ previewId: s.preview.previewId, pick: s.pick, ...(replace ? { replace: true } : {}) }) });
    const names = Array.isArray(r?.installed) ? r.installed.map((x: any) => str(x?.name, 200)).filter(Boolean) : s.pick;
    set({ busy: "" });
    closeAdd(true);
    installed(names);
  } catch (err) {
    const e = err as ApiError;
    if (loggedOut(err)) return;
    if (e.code === "skill_exists" && !replace) set({ exists: { name: str(e.params?.name, 200), by: str(e.params?.by, 20) } });
    else set({ err: skillErrorText(e, "skills.add.failed"), ...(e.code === "skill_preview_gone" ? { preview: null, pick: [] } : {}) });
  } finally {
    if (get().busy) set({ busy: "" });
  }
}
/** The sheet's question about a folder there already answered no. */
export const keepExisting = () => set({ exists: null });
