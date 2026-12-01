// Host-mode projects (Stage 4.7c, D220; a user-approved exception to "the tools run in the project's sandbox", like
// D133's MCP servers and D159's SSH hosts): the owner turns the sandbox off for one local project, and that project's
// tools (bash, the file tools, background tasks, "!cmd", goal checks, language servers, the server's own git calls in
// its folder) run on this computer as the server's user, with the user's real HOME, the host's network and every path
// the user can reach. Why: a project whose own tools need what a sandbox cannot give — e.g. tests that start bwrap
// sandboxes themselves (Ubuntu's AppArmor bwrap-userns-restrict profile keeps a bwrap from starting inside a bwrap),
// services on the host's loopback, the user's sign-ins.
//
// Two gates, both needed (the effective mode is decided again for every sandbox the server hands out:
// src/project-sandbox.ts ProjectSandboxes.get):
//   1. the switch "host-projects" (Settings > Extensions, default off): off, every project runs sandboxed whatever it is
//      set to (the setting stays: it applies again once the switch is on);
//   2. the project's own setting (projects.json sandboxOff, the time it was set), changed through
//      POST /api/projects/:id/sandbox after the owner confirms the project's folder in a dialog (src/features/projects.ts);
//      and (Stage 4.7d, D221: the owner's decision) a local project ADDED while the switch is on starts with it set: the
//      switch means "the projects I add run on this computer" (its description says so; the owner turns one back on
//      in Settings > Projects). The projects there before keep their own setting.
// And guards, so a SANDBOXED agent can never reach what a host-mode command runs or reads (it would leave its sandbox
// through it: a .git/config filter the server's git status runs, a test file the host agent runs, ~/.gitconfig):
//   - unsafe_project (every project): a local project holds piayn's data folder ($PIAYN_HOME/data: projects.json,
//     extensions.json, the shell scripts in data/run/sh) or lies inside it; or a sandboxed project holds the HOME
//     host-mode commands get (its dotfiles: git, npm, ssh config);
//   - overlap (that project): a sandboxed project holds the host-mode project's folder or lies inside it.
// Paths as written and as real paths, either side. "Sandboxed" is decided to a fixed point: a project set off that a
// guard keeps sandboxed counts as sandboxed for the others. SSH remote projects never take part (no sandbox here).
// Both auth modes may use it (the owner's decision, 2026-11-02): with auth off whoever reaches the server can run
// commands on this computer through such a project — the switch's description and the dialog say so, and every change
// is logged with the peer's address.
import { realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { registerExtension } from "./features/extensions.ts";
import { projectInside, unsafeProjects, type UnsafeProject } from "./github.ts";

export const HOST_PROJECTS_EXTENSION = "host-projects";
registerExtension(HOST_PROJECTS_EXTENSION, { order: 39, default: false });

/** Why a project runs sandboxed although set off (or why it may not be set off now). */
export type HostModeReason = "switch_off" | "unsafe_project" | "overlap";
/**
 * A project's sandbox as rows show it: `set` the owner turned it off, `active` it runs on the host now; `reason` why it
 * is sandboxed although set off, or why it may not be set off now (`project`: the project in the way, by name).
 */
export type HostModeState = { set: boolean; active: boolean; reason?: HostModeReason; project?: string };
/** What the decision reads of a project. */
export type HostModeProject = { id: string; path: string; name: string; host?: string; sandboxOff?: number };

/** The PATH of a host-mode command: the sandbox's (src/host-shell.ts toolEnv), so the same programs answer. */
export const HOST_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/**
 * The server's variables a host-mode command gets as they are, when set (the user's session: gh's keyring over D-Bus,
 * an ssh agent): nothing else of the server's environment (provider keys, PIAYN_*) ever reaches the tools.
 */
export const HOST_ENV_PASS = ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK"] as const;
const SAFE_VALUE = /^[^\0\n]{1,4096}$/;

/** The environment of a host-mode command: PATH, the user's HOME, LANG, TERM, TZ, USER / LOGNAME, HOST_ENV_PASS. */
export function hostToolEnv(home: string, from: Record<string, string | undefined> = process.env): Record<string, string> {
  let user = "";
  try { user = userInfo().username; } catch {}
  const env: Record<string, string> = { PATH: HOST_PATH, HOME: home, LANG: "C.UTF-8", TERM: "dumb", TZ: from.TZ ?? "Asia/Seoul" };
  if (user && SAFE_VALUE.test(user)) { env.USER = user; env.LOGNAME = user; }
  for (const k of HOST_ENV_PASS) { const v = from[k]; if (typeof v === "string" && SAFE_VALUE.test(v)) env[k] = v; }
  return env;
}

export type HostModes = {
  /** The switch now (on: a local project added now starts set off, Stage 4.7d). */
  enabled(): boolean;
  /** The project's setting and whether it runs on the host now (and, not set, whether it may be set off now). */
  state(p: HostModeProject): HostModeState;
  /** Whether the project's tools run on the host now. */
  active(p: HostModeProject): boolean;
  /** Why the project could not run on the host if it were set off now (the switch, a guard), undefined when it could. */
  blockedFor(p: HostModeProject): { reason: HostModeReason; project?: string } | undefined;
};

/**
 * The decision. `isEnabled`: the switch now; `projects`: the local projects now (ProjectStore.list()); `data`: piayn's
 * data folder ($PIAYN_HOME/data: home.ts paths.data); `home`: the HOME host-mode commands get.
 */
export function createHostModes(o: { isEnabled: () => boolean; projects: () => readonly HostModeProject[]; data: string; home: string }): HostModes {
  const forms = (path: string, what: string) => [...new Set([path, (() => { try { return realpathSync(path); } catch { return path; } })()])].map((p) => ({ path: p, what }));
  const dataForms = forms(o.data, "piayn's data folder ($PIAYN_HOME/data)");
  const homeForms = forms(o.home, "the HOME of commands without a sandbox");
  /**
   * Every local project's effective state, with `extra` counted as set off (the route's question before it sets it).
   * The candidates (set off) lose, one round at a time, those a sandboxed project overlaps, until none does.
   */
  const decide = (extra?: string): { all: Map<string, HostModeState>; local: HostModeProject[] } => {
    const local = o.projects().filter((p) => !p.host);
    const isSet = (p: HostModeProject) => typeof p.sandboxOff === "number" || p.id === extra;
    const all = new Map<string, HostModeState>();
    const global = (reason: HostModeReason, project?: string) => { for (const p of local) all.set(p.id, { set: typeof p.sandboxOff === "number", active: false, reason, ...(project ? { project } : {}) }); };
    if (!o.isEnabled()) { global("switch_off"); return { all, local }; }
    const data = unsafeProjects(local, dataForms)[0] ?? projectInside(local, dataForms);
    if (data) { global("unsafe_project", data.project); return { all, local }; }
    const cand = new Set(local.filter(isSet).map((p) => p.id));
    for (;;) {
      const sandboxed = local.filter((p) => !cand.has(p.id));
      const home = unsafeProjects(sandboxed, homeForms)[0];
      if (home) { global("unsafe_project", home.project); return { all, local }; }
      let dropped = false;
      for (const id of [...cand]) {
        const b = local.find((p) => p.id === id)!;
        const own = forms(b.path, "a project without a sandbox");
        const others = sandboxed.filter((p) => p.id !== id);
        const hit = unsafeProjects(others, own)[0] ?? projectInside(others, own);
        if (hit) { cand.delete(id); all.set(id, { set: typeof b.sandboxOff === "number", active: false, reason: "overlap", project: hit.project }); dropped = true; }
      }
      if (!dropped) break;
    }
    for (const p of local) {
      if (all.has(p.id)) continue;
      all.set(p.id, cand.has(p.id) && typeof p.sandboxOff === "number" ? { set: true, active: true } : { set: false, active: false });
    }
    return { all, local };
  };
  const state = (p: HostModeProject): HostModeState => {
    if (p.host) return { set: false, active: false };
    const s = decide().all.get(p.id);
    if (!s) return { set: false, active: false };
    // a project not set off shows only why it may not be set off now (the switch, a guard)
    if (!s.set && s.reason === undefined) {
      const would = decide(p.id).all.get(p.id);
      return would?.reason ? { set: false, active: false, reason: would.reason, ...(would.project ? { project: would.project } : {}) } : s;
    }
    return s;
  };
  const blockedFor = (p: HostModeProject) => {
    if (p.host) return { reason: "overlap" as const };
    const s = decide(p.id).all.get(p.id);
    return s?.reason ? { reason: s.reason, ...(s.project ? { project: s.project } : {}) } : undefined;
  };
  // (active: asked on every sandbox the server hands out, so a project not set off answers at once)
  return { enabled: () => o.isEnabled(), state, active: (p) => typeof p.sandboxOff === "number" && !p.host && decide().all.get(p.id)?.active === true, blockedFor };
}

/** The UnsafeProject shape (re-exported for the route's error params). */
export type { UnsafeProject };
