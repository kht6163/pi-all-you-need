// The commit's state and requests (Stage 9.9e, D474-D476; the lazy chunk with ./parts.tsx): which rows the owner
// unchecked (per session, while they are listed), the folder's commit facts (GET /api/sessions/<id>/commit: branch,
// base, identity, hooks, unavailable), the sheet (open, its preview, the message, the author, the acknowledged
// warnings, its error) and the band's line after a commit or an undo. The requests: POST {action: "preview", paths},
// {action: "commit", paths, message, head, tree, acks, author?} — exactly the previewed head and tree; commit_changed
// (the files or HEAD moved since) previews again — and {action: "undo", sha}. After a commit or an undo the Changes list
// is read again (web/features/changes/store.ts loadChanges).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { unsaved } from "../../core/chunk.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { pageTopbarOf } from "../../core/topbar.ts";
import { commitErrorText, commitKey, commitKeptUnpicked, type CommitRow } from "../../lib/commit.ts";
import { changes, loadChanges } from "../changes/store.ts";
import { wantSheet } from "./first.ts";

export type Identity = { name: string; email: string; from?: string | null };
export type Info = { git?: boolean; branch?: string; base?: string; head?: string; identity?: Identity; hooks?: string[]; signing?: boolean; unavailable?: string };
export type Preview = {
  head: string; branch: string; tree: string; files: { path: string; from?: string; status: string }[];
  stats: { files: number; added: number; removed: number }; warnings: { kind: string; path: string }[]; identity?: Identity; hooks: string[];
};
type Paths = { path: string; from?: string }[];
export type Line = { sid: string; text: () => string; ok: boolean };

export type CommitState = SheetState & {
  /** Per session: the keys of the rows the owner unchecked (lib commitKey). */
  unpicked: Record<string, Set<string>>;
  info: Record<string, Info>;
  /** The band's line after a commit / an undo (or its failure); last: the commit an undo may take back. */
  line: Line | null;
  last: { sid: string; sha: string; short: string } | null;
  undoing: boolean;
  // the sheet
  sid: string; paths: Paths; phase: "" | "loading" | "ready" | "committing" | "error";
  preview: Preview | null; message: string; author: { name: string; email: string }; acks: Set<string>;
  err: (() => string) | null; again: boolean; seq: number;
};

export const AUTHOR_KEY = "piayn.commitAuthor";
const storedAuthor = (): { name: string; email: string } => {
  try { const a = JSON.parse(localStorage.getItem(AUTHOR_KEY) || "null"); if (a && typeof a.name === "string" && typeof a.email === "string") return { name: a.name.slice(0, 200), email: a.email.slice(0, 254) }; } catch {}
  return { name: "", email: "" };
};

export const commit = createStore<CommitState>(() => ({
  ...sheetClosed(), unpicked: {}, info: {}, line: null, last: null, undoing: false,
  sid: "", paths: [], phase: "", preview: null, message: "", author: { name: "", email: "" }, acks: new Set(), err: null, again: false, seq: 0,
}));
const url = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/commit`;
const post = (sid: string, body: object) => api(url(sid), { method: "POST", body: JSON.stringify(body) });
const errOf = (key: string, err: unknown) => { const e = err as ApiError; const x = commitErrorText(e.code, e.message, e.params); return () => t(key, { error: x }); };

// ---- the picks
const EMPTY: ReadonlySet<string> = new Set();
export const unpickedOf = (s: CommitState, sid: string): ReadonlySet<string> => s.unpicked[sid] ?? EMPTY;
/** A row checked or unchecked (the band's line after a commit goes: the picks are new). */
export function setPicked(sid: string, row: CommitRow, on: boolean): void {
  const s = commit.getState(), next = new Set(unpickedOf(s, sid)), k = commitKey(row);
  if (on) next.delete(k); else next.add(k);
  commit.setState({ unpicked: { ...s.unpicked, [sid]: next }, line: null });
}
/** The list read again: an unchecked row that left it forgets its uncheck. */
export function keepUnpicked(sid: string, files: CommitRow[] | null | undefined): void {
  const s = commit.getState(), had = s.unpicked[sid];
  if (!had || !files) return;
  const kept = commitKeptUnpicked(files, had);
  if (kept.size !== had.size) commit.setState({ unpicked: { ...s.unpicked, [sid]: kept } });
}

// ---- the folder's facts
const infoSeq: Record<string, number> = {};
/** GET …/commit: the band's branch and base, the sheet's identity and hooks (a failure: none known). */
export async function loadCommitInfo(sid: string): Promise<void> {
  if (!sid) return;
  const n = (infoSeq[sid] = (infoSeq[sid] ?? 0) + 1);
  let info: Info = {};
  try { info = ((await api(url(sid))) as Info) ?? {}; } catch {}
  if (infoSeq[sid] !== n) return;
  commit.setState((s) => ({ info: { ...s.info, [sid]: info } }));
}

// ---- the sheet
/** Opens the sheet on the picked `paths` of session `sid` and previews them. */
export function openCommitSheet(sid: string, paths: Paths): void {
  if (!sid || !paths.length) return;
  const title = (pageTopbarOf()?.title() ?? "").trim().slice(0, 200);
  const was = commit.getState();
  if (!openSheet(commit, {
    sid, paths, phase: "loading", preview: null, message: was.sid === sid && was.message ? was.message : title, author: storedAuthor(),
    acks: new Set<string>(), err: null, again: false, seq: was.seq + 1, line: null,
  })) return;
  wantSheet();
  void previewCommit();
}
export function closeCommitSheet(refocus = false): void { closeSheet(commit, refocus, { phase: "" }); }

const live = (seq: number) => { const s = commit.getState(); return s.open && s.seq === seq; };

/** POST preview of the sheet's paths (again: after commit_changed, its note shows). */
export async function previewCommit(again = false): Promise<void> {
  const s0 = commit.getState();
  if (!s0.open) return;
  const seq = s0.seq;
  commit.setState({ phase: "loading", err: null, again });
  try {
    const r = (await post(s0.sid, { action: "preview", paths: s0.paths })) as { preview: Preview };
    if (!live(seq)) return;
    const kinds = new Set(r.preview.warnings.map((w) => w.kind));
    commit.setState((s) => ({ phase: "ready", preview: r.preview, acks: new Set([...s.acks].filter((k) => kinds.has(k))) }));
  } catch (err) {
    if (!live(seq) || loggedOut(err)) return;
    commit.setState({ phase: "error", preview: null, err: errOf("commit.previewFailed", err) });
  }
}

/** (Stage 13.1i) The message as the person last typed it: kept after the sheet closed, so a reload would lose it. */
let typed = "";
unsaved.add(() => !!typed.trim() && commit.getState().message === typed);
export const setMessage = (message: string): void => { typed = message; commit.setState({ message }); };
export const setAuthor = (k: "name" | "email", v: string): void => commit.setState((s) => ({ author: { ...s.author, [k]: v } }));
export function setAck(kind: string, on: boolean): void {
  const acks = new Set(commit.getState().acks);
  if (on) acks.add(kind); else acks.delete(kind);
  commit.setState({ acks });
}
/** Whether the previewed commit can be made now: a message, every warning kind acknowledged, an author when the folder has none. */
export function commitReady(s: CommitState): boolean {
  const p = s.preview;
  if (s.phase !== "ready" || !p || !s.message.trim()) return false;
  if (!p.warnings.every((w) => s.acks.has(w.kind))) return false;
  return !!p.identity || (!!s.author.name.trim() && !!s.author.email.trim());
}

/** POST commit of what was previewed; commit_changed: preview again; done: the sheet closes, the band says so, the list again. */
export async function makeCommit(): Promise<void> {
  const s = commit.getState(), p = s.preview;
  if (!commitReady(s) || !p) return;
  const seq = s.seq, sid = s.sid;
  const author = p.identity ? undefined : { name: s.author.name.trim(), email: s.author.email.trim() };
  commit.setState({ phase: "committing", err: null });
  try {
    const r = (await post(sid, { action: "commit", paths: s.paths, message: s.message, head: p.head, tree: p.tree, acks: [...s.acks], ...(author ? { author } : {}) })) as {
      commit: { sha: string; short: string; branch: string; files: number }; indexStale?: boolean;
    };
    if (author) { try { localStorage.setItem(AUTHOR_KEY, JSON.stringify(author)); } catch {} }
    const c = r.commit;
    commit.setState((x) => ({
      message: "", last: { sid, sha: c.sha, short: c.short }, unpicked: { ...x.unpicked, [sid]: new Set() },
      line: { sid, ok: true, text: () => [t("commit.done", { short: c.short, branch: c.branch }), r.indexStale ? t("commit.indexStale") : ""].filter(Boolean).join(" ") },
    }));
    if (live(seq)) closeCommitSheet(true);
    void loadCommitInfo(sid);
    if (changes.getState().open && changes.getState().sid === sid) void loadChanges();
  } catch (err) {
    if (!live(seq) || loggedOut(err)) return;
    if ((err as ApiError).code === "commit_changed") { void previewCommit(true); return; }
    commit.setState({ phase: "ready", err: errOf("commit.failed", err) });
  }
}

/** POST undo of the session's last commit (soft: its changes come back to the list). */
export async function undoLastCommit(sid: string): Promise<void> {
  const s = commit.getState(), last = s.last;
  if (!last || last.sid !== sid || s.undoing) return;
  commit.setState({ undoing: true });
  try {
    await post(sid, { action: "undo", sha: last.sha });
    commit.setState({ undoing: false, last: null, line: { sid, ok: true, text: () => t("commit.undone", { short: last.short }) } });
    void loadCommitInfo(sid);
    if (changes.getState().open && changes.getState().sid === sid) void loadChanges();
  } catch (err) {
    commit.setState({ undoing: false });
    if (loggedOut(err)) return;
    commit.setState({ line: { sid, ok: false, text: errOf("commit.undoFailed", err) } });
  }
}
