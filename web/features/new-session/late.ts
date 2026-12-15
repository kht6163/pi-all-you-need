// The new-session feature's lazy part (Stage 12.4m, D638; fetched at the first idle after boot, ./model.ts late): the env
// menu — what a new session in a project that asks starts in: This folder / New worktree / Worktree settings… (the home
// chip's words, web/features/home/Tools.tsx) — and the old browser-wide option's drop (Stage 10.3d; at load until 12.4m).
import { open as openMenu } from "../../core/menus.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { openWorktreeSheet } from "../worktree-setup/store.ts";
import { stores } from "../../core/store.ts";
import { newSession } from "./model.ts";

const $ = (id: string) => document.getElementById(id);

/**
 * (Stage 10.3d, the owner's answer 4) The old browser-wide option is dropped, not carried over: its key goes; where it
 * was on, one info line once the projects are known says where the choice is now (each project's settings).
 */
export function dropOldOption(): void {
  let was: string | null = null;
  try { was = localStorage.getItem("piayn.ownWorktree"); localStorage.removeItem("piayn.ownWorktree"); } catch {}
  if (was !== "1") return;
  const say = () => page.notice(() => t("worktree.moved"), "info");
  if (stores().list.getState().projectsLoaded) { say(); return; }
  const off = stores().list.subscribe((s) => { if (s.projectsLoaded) { off(); say(); } });
}
dropOldOption();
/**
 * A new session in `pid` in `env`: this tab's next session there (ui.homeEnv, as the home chip's pick: envFor says it,
 * postSession uses it up), the pick gone again when it was not used (a failure: the next + asks again).
 */
async function start(pid: string, env: "here" | "worktree"): Promise<string | undefined> {
  const pick = { pid, env };
  stores().ui.setState({ homeEnv: pick } as never);
  try { return await newSession(pid); } finally { if (stores().ui.getState().homeEnv === pick) stores().ui.setState({ homeEnv: null } as never); }
}
/** Shown on the screen now (a button in the closed phone drawer or a hidden bar is not). */
const shows = (el: Element | null): el is HTMLElement => {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
};
/**
 * (Stage 12.4m, D638) The env menu of a project that asks (web/core/menus.ts kind "env", drawn as the other menus: ↑ ↓
 * Home End, Esc and Tab close it with the focus back, a pointer down outside closes it): This folder, New worktree (by
 * the project's worktree settings: base, copy, setup command, branch prefix; one that cannot be made: this folder, and
 * why), and after a line Worktree settings… (the "New worktree session" sheet). The home chip's words. Under `at` (the
 * + or New session that asked); none (Alt N, the launcher, the project chooser): under New session where it shows (the
 * sidebar's, else the top bar's), else near the top.
 */
export function openEnvMenu(pid: string, at?: Element | null): void {
  const button = at?.isConnected ? at : [$("new"), $("new-top")].find(shows) ?? null;
  const item = (act: string, icon: string, label: string, run: (p: string) => unknown) => ({ act, icon, label, hidden: false, refocus: false, run });
  openMenu("env", pid, button ? { button } : { at: { x: Math.max(8, Math.round(innerWidth / 2) - 100), y: 64 } }, [
    item("here", "folder", "home.envHere", (p) => start(p, "here")),
    item("worktree", "git-branch", "home.envWorktree", (p) => start(p, "worktree")),
    { sep: true },
    item("settings", "settings", "home.envSettings", (p) => { page.setDrawer(false); openWorktreeSheet(p); }),
  ]);
}
