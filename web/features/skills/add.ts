// Settings > Skills' add sheet, its state and requests (Stage 11.1h, D563; design 11.1 §7; the pane's and the sheet's
// lazy chunk). A public https git repository (its URL, a ref and a folder in it: optional) previewed (POST
// /api/skills/preview: the server fetches that one commit — each skill's files, size, executables, links and SKILL.md
// come back), the skills ticked, installed (POST /api/skills/install {previewId, pick}). A folder of that name there
// already (409 skill_exists {name, by}): the sheet asks in its own line; Replace posts again with replace (the old
// folder kept as a backup by the server). Done: the sheet closes, the list says what came.
// (Stage 11.1h c2) Its second tab, "npx skills" (src/features/skills-npx.ts, Stage 11.1g, D562): one source line
// (owner/repo, owner/repo@skill, a github.com / gitlab.com https URL) previewed by the CLI (POST /api/skills/npx/preview:
// names and descriptions only; `raw` when the CLI's list could not be read — then the names are typed), installed (POST
// /api/skills/npx/install {previewId, pick, replace?}); the same 409 skill_exists question. The CLI's state (GET
// /api/skills `cli`) says when it cannot run.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { skillsUi } from "./state.ts";
import { installed, skillErrorText } from "./store.ts";

/** One skill of a preview (src/skills/install.ts PreviewSkill). */
export type PreviewSkill = { path: string; name: string; description: string; files: number; bytes: number; executables: string[]; links: string[]; submodules: string[]; body: string; refused?: string };
export type Preview = { previewId: string; url: string; ref?: string; commit: string; skills: PreviewSkill[] };
/** An npx preview (src/skills/npx.ts): the CLI's names (refused "folder": the CLI would store it under another folder name, Stage 11.1j); `raw`: its output when the list could not be read. */
export type NpxPreview = { previewId: string; source: string; skills: { name: string; description: string; refused?: string }[]; raw?: string };
export type AddTab = "git" | "npx";
export type AddState = SheetState & {
  /** (c2) the tab shown, the npx source line, its preview, the names typed under a raw one */
  tab: AddTab;
  npx: string;
  npxPreview: NpxPreview | null;
  typed: string;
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
const fresh = () => ({ tab: "git" as AddTab, npx: "", npxPreview: null, typed: "", url: "", ref: "", path: "", preview: null, pick: [], busy: "" as const, err: "", exists: null });
export const addSheet = createStore<AddState>(() => ({ ...sheetClosed(), ...fresh(), run: 0 }));
const get = () => addSheet.getState();
const set = (p: Partial<AddState>) => addSheet.setState(p);

/** [Add skill]: the sheet, empty (its chunk drawn by the layers place from now on: ./index.ts). */
export function openAdd(): void {
  if (openSheet(addSheet, { ...fresh(), run: get().run + 1 })) skillsUi.setState({ sheet: true });
}
export const closeAdd = (refocus = true) => closeSheet(addSheet, refocus);

/** A field typed in: the preview it had is gone (what the server previewed is no longer what it says). */
export function setField(k: "url" | "ref" | "path" | "npx", v: string): void {
  const p = k === "npx" ? (get().npxPreview ? { npxPreview: null, pick: [], typed: "" } : {}) : (get().preview ? { preview: null, pick: [] } : {});
  set({ [k]: v, ...p, err: "", exists: null } as Partial<AddState>);
}
/** (c2) The other tab: what was ticked, said or asked goes (each tab keeps its fields and preview). */
export function setTab(tab: AddTab): void {
  const s = get();
  if (s.busy || s.tab === tab) return;
  const pick = (tab === "git" ? s.preview?.skills : s.npxPreview?.skills)?.filter((x) => !x.refused && x.name).map((x) => x.name) ?? [];
  set({ tab, err: "", exists: null, pick });
}
export const setTyped = (v: string) => set({ typed: v, exists: null, err: "" });
/** Whether the npx preview could not list the skills (its output shown, the names typed). */
export const rawNpx = (s: AddState = get()): boolean => s.tab === "npx" && !!s.npxPreview && s.npxPreview.raw !== undefined && !s.npxPreview.skills.length;
/** The names an install posts: the ticked ones, or (a raw npx preview) the typed ones. */
export const picked = (s: AddState = get()): string[] => (rawNpx(s) ? [...new Set(s.typed.split(/[\s,]+/).filter(Boolean))].slice(0, 50) : s.pick);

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

/** (c2) [Preview] of the npx tab: the CLI's `add <source> -l` (`owner/repo@skill`: that one ticked, else all). */
async function previewNpx(): Promise<void> {
  const s = get();
  if (s.busy || !s.npx.trim()) return;
  set({ busy: "preview", err: "", exists: null, npxPreview: null, pick: [], typed: "" });
  try {
    const r: any = await api("/api/skills/npx/preview", { method: "POST", body: JSON.stringify({ source: s.npx.trim() }) });
    if (!get().open) return;
    if (!r || typeof r.previewId !== "string") { set({ err: skillErrorText(undefined, "skills.add.failed") }); return; }
    type One = NpxPreview["skills"][number];
    const skills: One[] = (Array.isArray(r.skills) ? r.skills : []).filter((x: any) => x && typeof x.name === "string" && x.name).map((x: any) => ({ name: str(x.name, 200), description: str(x.description), ...(typeof x.refused === "string" ? { refused: str(x.refused, 40) } : {}) }));
    const want = typeof r.skill === "string" && skills.some((x) => x.name === r.skill && !x.refused) ? r.skill : "";
    set({
      npxPreview: { previewId: r.previewId, source: str(r.source, 2000), skills, ...(typeof r.raw === "string" ? { raw: str(r.raw, 16 * 1024) } : {}) },
      pick: skills.filter((x) => !x.refused && (!want || x.name === want)).map((x) => x.name),
      typed: typeof r.skill === "string" ? str(r.skill, 200) : "",
    });
  } catch (err) {
    if (!loggedOut(err)) set({ err: skillErrorText(err as ApiError, "skills.add.failed") });
  } finally {
    set({ busy: "" });
  }
}

/** [Preview]: the repository's skills at its ref (the ones that can be installed ticked); the npx tab's: the CLI's. */
export async function previewNow(): Promise<void> {
  if (get().tab === "npx") return previewNpx();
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
  const npx = s.tab === "npx";
  const p = npx ? s.npxPreview : s.preview;
  const pick = picked(s);
  if (s.busy || !p || !pick.length) return;
  set({ busy: "install", err: "", exists: null });
  try {
    const r: any = await api(npx ? "/api/skills/npx/install" : "/api/skills/install", { method: "POST", body: JSON.stringify({ previewId: p.previewId, pick, ...(replace ? { replace: true } : {}) }) });
    const names: string[] = Array.isArray(r?.installed) ? r.installed.map((x: any) => str(x?.name, 200)).filter(Boolean) : pick;
    const failed: string[] = Array.isArray(r?.failed) ? r.failed.map((x: any) => str(x, 200)).filter(Boolean) : [];
    set({ busy: "" });
    if (!names.length && failed.length) { set({ err: t("skills.add.noneInstalled", { names: failed.join(", ") }) }); return; }
    closeAdd(true);
    installed(names, failed);
  } catch (err) {
    const e = err as ApiError;
    if (loggedOut(err)) return;
    if (e.code === "skill_exists" && !replace) set({ exists: { name: str(e.params?.name, 200), by: str(e.params?.by, 20) } });
    else set({ err: skillErrorText(e, "skills.add.failed"), ...(e.code === "skill_preview_gone" ? (npx ? { npxPreview: null, pick: [] } : { preview: null, pick: [] }) : {}) });
  } finally {
    if (get().busy) set({ busy: "" });
  }
}
/** The sheet's question about a folder there already answered no. */
export const keepExisting = () => set({ exists: null });
