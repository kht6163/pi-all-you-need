// An SSH remote project's prompt files (Stage 3.9e2, D165; the wiki's SSH remote projects design §7.5, §7.6): its
// AGENTS.md / CLAUDE.md files (the project_context section), its skills and prompt templates (the skills section, the
// slash commands) read on its HOST through the helper — never this machine's folder of the same path (review I1) —
// with the local rules: one round trip finds the candidates (scanContext / scanCommands: the same walks as
// context-files.ts and prompts.ts), only a file whose (real path, size, mtime) changed is read again (readCapped), the
// same caps (64 KiB a file, 256 KiB together; 64 KiB a command file), the same masking (context-files.ts cappedText)
// and the same parsing (prompts.ts templateOf / skillFrom). When the host cannot be read the LAST answers that were read are
// given again (one log line per failing streak): a section that went and came back would be a prompt patch and cut
// the provider's prompt cache (D158). Never read since the server started: no section.
// The ssh_host section's text (§7.6) is here too: the host's name (masked) and its stored platform only, so every
// session of a project gets the same bytes.
import { posix, win32 } from "node:path";
import { CONTEXT_FILE_MAX, CONTEXT_FILE_NAMES, CONTEXT_TOTAL_MAX, cappedText, formatContextFiles, readBytesFor, type ContextFile } from "../context-files.ts";
import { errLine, maskAll, maskClip } from "../mask.ts";
import { COMMAND_FILE_MAX, firstOfName, formatSkills, parseFrontmatter, skillFrom, templateName, templateOf, withModes, type CommandSet, type Parsed, type PromptTemplate, type Skill } from "../prompts.ts";
import type { FsCalls } from "../backend.ts";
import type { SkillOverrides } from "../skills/modes.ts";
import type { SshPlatform } from "./types.ts";
import { PROJECT_SYSTEM_DIR, SYSTEM_FILE_MAX, SYSTEM_FILE_NAMES, SYSTEM_KINDS, systemText, type SystemFiles } from "../system-files.ts";

type Found = { path: string; real: string; size: number; mtimeMs: number };
export type RemoteFiles = {
  /** The project_context section's text for a session in `cwd` (top: its worktree's folder), or undefined. */
  context(cwd: string, root: string, top?: string): Promise<string | undefined>;
  /**
   * The templates and skills: the project's from the host, this server's (built-in, $PIAYN_HOME's, the account's: manual
   * only, Stage 11.1b), then the host account's ~/.agents/skills (Stage 11.1b, D558: read by its helper).
   */
  commands(cwd: string, root: string, top?: string, project?: string): Promise<CommandSet>;
  /** The skills section's text (prompts.ts formatSkills of commands(); `project`: whose mode overrides, Stage 11.1b). */
  skillsSection(cwd: string, root: string, top?: string, project?: string): Promise<string | undefined>;
  /**
   * (Stage 11.1k, D564) The project's <root>/.piayn/SYSTEM.md and APPEND_SYSTEM.md on the host (src/system-files.ts;
   * the global ones are this server's): the helper's scanContext of that folder (one name each: links out of the root
   * left out) and readCapped, the local cap and masking. No helper change.
   */
  system(root: string): Promise<SystemFiles>;
};

/** The ssh_host section (§7.6): what runs where for a remote project (one text for every session of the project). */
export function sshHostSection(name: string, platform: SshPlatform | undefined): string {
  const os = platform ? ({ linux: "Linux", darwin: "macOS", windows: "Windows" } as const)[platform.os] ?? platform.os : undefined;
  const what = os ? ` (${os}${platform!.arch ? ` ${maskAll(platform!.arch)}` : ""})` : "";
  const lines = [
    `Remote project: this session's tools run on the SSH host "${maskAll(name)}"${what} as its user account. Paths, programs and the network are that host's; nothing on the piayn server is reachable. The account's files outside the project folder are reachable from bash: work inside the project folder unless the user asks otherwise.`,
  ];
  if (platform?.os === "windows") lines.push(`On this host the bash tool and ! commands run in ${maskAll(platform.shell)} (bash or PowerShell); paths are Windows paths.`);
  // (Stage 10.6r, D527; the user's request) fixed words: the keychain's state changes and is never in the prompt (D158)
  if (platform?.os === "darwin") lines.push("On this macOS host the login keychain may be locked for this SSH connection: then gh, git credential helpers and other commands that use the keychain fail (exit 36, \"no oauth token\" or \"User interaction is not allowed\"). Ask the user to unlock it with [Unlock keychain] in Settings > SSH; never ask for the password in the chat and never run `security unlock-keychain` yourself.");
  return lines.join(" ");
}

/**
 * The prompt files of the projects of one host. `fs(root)`: the remote file calls of the project at `root` (the
 * backend's, without waiting for a login answer); `global`: this server's own templates and skills.
 */
export function createRemoteFiles(o: { fs: (root: string) => FsCalls; flavor: () => "posix" | "win32"; global: () => CommandSet; log: (l: string) => void; hostName: () => string; modes?: (project?: string) => SkillOverrides }) {
  /** the bytes read of a file, by (real path, size, mtime, how much): read again only when one of them changed */
  const reads = new Map<string, { bytes: Uint8Array; size: number }>();
  /**
   * The host's answers (what a scan found, a file's bytes) of the last time each value was made. (Stage 13.0k) Not
   * the value: that one is masked as the "secret-masking" switch was then; made again from these it is masked as it is now.
   */
  const last = new Map<string, Map<string, unknown>>();
  let failing = false;
  const value = async (fs: FsCalls, m: string, arg: unknown, c?: readonly string[]): Promise<any> => {
    const r = await fs.call(m, [arg], c as any);
    if (r?.ok) return r.value;
    throw new Error(`${r?.error?.code ?? "unknown"}: ${maskClip(String(r?.error?.message ?? "remote file helper error"), 200, { exec: true })}`);
  };
  const read = async (fs: FsCalls, f: Found & { home?: true }, want: number): Promise<{ bytes: Uint8Array; size: number }> => {
    const key = `${f.home ? "home\0" : ""}${f.real}\0${f.size}\0${f.mtimeMs}\0${want}`;
    const hit = reads.get(key);
    if (hit) return hit;
    // (Stage 11.1b) a home skill's file: the helper confines it to the account's ~/.agents/skills, not the root
    const v = await value(fs, "readCapped", { path: f.real, max: want, ...(f.home ? { home: true } : {}) });
    // (the pool hands the helper's answer as it came, {__b64}: the shape check let bytes only there)
    const got = { bytes: new Uint8Array(Buffer.from(String(v?.bytes?.__b64 ?? ""), "base64")), size: Number(v.size) };
    if (reads.size >= 2000) reads.delete(reads.keys().next().value!);
    reads.set(key, got);
    return got;
  };
  /** What a value is made of: the host's scans and the first bytes of its files (enough for a cut at `max`). */
  type Host = {
    scan(m: string, arg: unknown, c: readonly string[]): Promise<any>;
    read(f: Found & { home?: true }, max: number): Promise<{ bytes: Uint8Array; size: number }>;
  };
  // (`max`, not the bytes read for it: their margin follows the longest known secret, so the switch too)
  const hostOf = (get: (k: string, ask: (fs: FsCalls) => Promise<unknown>) => Promise<any>): Host => ({
    scan: (m, arg, c) => get(JSON.stringify([m, arg]), (fs) => value(fs, m, arg, c)),
    read: (f, max) => get(JSON.stringify([f.home === true, f.real, f.size, f.mtimeMs, max]), (fs) => read(fs, f, readBytesFor(max))),
  });
  /** The value of `make`, or made again of the last answers for `key` when the host cannot be read now (logged once a streak). */
  const lastGood = async <T>(key: string, root: string, make: (h: Host) => Promise<T>, empty: T): Promise<T> => {
    try {
      const fs = o.fs(root), got = new Map<string, unknown>();
      const v = await make(hostOf(async (k, ask) => { const a = await ask(fs); got.set(k, a); return a; }));
      last.set(key, got);
      if (last.size > 400) last.delete(last.keys().next().value!);
      failing = false;
      return v;
    } catch (e: any) {
      if (!failing) o.log(`[ssh ${o.hostName()}] the project's prompt files could not be read (${errLine(e)}): the last text read is kept`);
      failing = true;
      const got = last.get(key);
      return got ? make(hostOf(async (k) => { if (!got.has(k)) throw new Error("not read then"); return got.get(k); })) : empty;
    }
  };
  const parsedOf = async (h: Host, f: Found & { home?: true }): Promise<Parsed> => {
    if (f.size > COMMAND_FILE_MAX) return undefined;
    const r = await h.read(f, COMMAND_FILE_MAX);
    const t = cappedText(r.bytes, r.size, COMMAND_FILE_MAX);
    return t.truncated ? undefined : parseFrontmatter(t.text);
  };

  const files: RemoteFiles = {
    context: (cwd, root, top) => lastGood(`ctx\0${root}\0${cwd}\0${top ?? ""}`, root, async (h) => {
      const found: Found[] = await h.scan("scanContext", { cwd, root, ...(top !== undefined ? { top } : {}), names: [...CONTEXT_FILE_NAMES] }, [cwd, root]);
      const out: { files: ContextFile[]; omitted: string[] } = { files: [], omitted: [] };
      let total = 0;
      for (const f of found) {
        const left = CONTEXT_TOTAL_MAX - total;
        if (left <= 0) { out.omitted.push(f.path); continue; }
        const max = Math.min(CONTEXT_FILE_MAX, left);
        let r;
        try { r = await h.read(f, max); } catch (e: any) {
          if (/^ssh_|^unknown: file helper|timeout/.test(String(e?.message))) throw e; // the host, not this file
          continue; // vanished or unreadable since the scan, as locally
        }
        const t = cappedText(r.bytes, r.size, max);
        total += t.used;
        out.files.push(t.truncated ? { path: f.path, text: t.text, truncated: true, cutAt: max, byTotal: max < CONTEXT_FILE_MAX } : { path: f.path, text: t.text, truncated: false });
      }
      return formatContextFiles(out);
    }, undefined),
    commands: (cwd, root, top, project) => lastGood(`cmd\0${root}\0${cwd}\0${top ?? ""}`, root, async (h) => {
      const P = o.flavor() === "win32" ? win32 : posix;
      const v: { prompts: Found[]; skills: (Found & { top?: boolean })[]; home?: Found[] } = await h.scan("scanCommands", { cwd, root, ...(top !== undefined ? { top } : {}), home: true }, [cwd, root]);
      const templates: PromptTemplate[] = [];
      for (const f of v.prompts) {
        const name = templateName(P.basename(f.path));
        const t = name ? templateOf(name, f.path, await parsedOf(h, f).catch(() => undefined), "project") : undefined;
        if (t) templates.push(t);
      }
      const skills: Skill[] = [];
      for (const f of v.skills) {
        const s = skillFrom(f.path, await parsedOf(h, f).catch(() => undefined), "project", P);
        if (s) skills.push(s);
      }
      const home: Skill[] = [];
      for (const f of v.home ?? []) {
        const s = skillFrom(f.path, await parsedOf(h, { ...f, home: true }).catch(() => undefined), "remote-agents", P);
        if (s) home.push(s);
      }
      return { templates, skills, home };
    }, { templates: [], skills: [], home: [] } as CommandSet & { home: Skill[] }).then((own) => {
      // the global ones are this server's: always read here (the order: templates global first, skills the project's
      // first, the host account's ~/.agents/skills last — after this server's, as ~/.agents/skills is locally)
      const g = o.global();
      return { templates: firstOfName([...g.templates, ...own.templates]), skills: withModes(firstOfName([...own.skills, ...g.skills, ...own.home]), true, o.modes?.(project)) };
    }),
    skillsSection: async (cwd, root, top, project) => formatSkills((await files.commands(cwd, root, top, project)).skills),
    system: (root) => lastGood(`sys\0${root}`, root, async (h) => {
      const P = o.flavor() === "win32" ? win32 : posix;
      const dir = P.join(root, PROJECT_SYSTEM_DIR);
      const out: SystemFiles = {};
      for (const k of SYSTEM_KINDS) {
        const name = SYSTEM_FILE_NAMES[k], want = P.join(dir, name);
        // the walk from <root>/.piayn up to the root: only that folder's file is the project's (not <root>/SYSTEM.md)
        const found: Found[] = await h.scan("scanContext", { cwd: dir, root, names: [name] }, [dir, root]);
        const f = found.find((x) => x.path === want);
        if (!f) continue;
        let r;
        try { r = await h.read(f, SYSTEM_FILE_MAX); } catch (e: any) {
          if (/^ssh_|^unknown: file helper|timeout/.test(String(e?.message))) throw e; // the host, not this file
          continue; // vanished or unreadable since the scan, as locally
        }
        const t = cappedText(r.bytes, r.size, SYSTEM_FILE_MAX);
        const text = systemText(name, t.text, t.truncated);
        if (text !== undefined) out[k] = { scope: "project", path: f.path, text, truncated: t.truncated };
      }
      return out;
    }, {} as SystemFiles),
  };
  return files;
}
