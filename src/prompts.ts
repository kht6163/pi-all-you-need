// Prompt templates and skills as slash commands (Stage 2.5e), the way Pi has them (pi-coding-agent prompt-templates.js,
// skills.js, agent-session.js _expandSkillCommand; adapted from pi-pocket (MIT) src/server/prompts.ts and skills.ts).
//
//   /<name> [args]        a prompt template: <folder>/.pi/prompts/<name>.md (or $PIAYN_HOME/prompts/<name>.md), its
//                         body with the arguments filled in ($1, $@, $ARGUMENTS, ${1:-default}, ${@:2}) is the message
//   /skill:<name> [text]  a skill: <folder>/.pi/skills/…/SKILL.md, <folder>/.agents/skills/…/SKILL.md (or
//                         $PIAYN_HOME/skills/…, the server account's ~/.agents/skills/… (Stage 11.1b, D558; not
//                         ~/.pi/agent/skills: not piayn's, Stage 11.1k), or a built-in one: Archify, src/archify.ts): its instructions in pi's
//                         <skill> block, then the text, is the message. (Stage 12.7b, D659) Anywhere in the text (at
//                         the start or after a space), several: one block per skill (expandCommand)
//
// <folder>: the session's folder and each folder above it up to the project root, nearest first; never above the root
// (as context-files.ts). A session in its git worktree: up to the worktree's top only (the root's checkout is another
// branch, and <root>/.piayn is piayn's), the root's folder of a kind (.pi/prompts, .pi/skills, .agents/skills) standing in
// when the worktree has none of that kind (an untracked one stays usable), as context-files.ts does for AGENTS.md. The first of a name wins: templates global first, then the
// project's (pi's order); skills the project's first, then the built-in ones, then the global ones ($PIAYN_HOME/skills),
// then the account's ~/.agents/skills (pi's order; Stage 11.1b, D558; ~/.pi/agent/skills is pi's folder, not read since
// Stage 11.1k, the user's decision "only our home's"). Files are read on the host:
// regular files (links followed only when their real path stays inside the project / the skills folder), each at most
// COMMAND_FILE_MAX bytes (bigger ones are left out), secrets masked (readCapped: maskAll). A parsed file is cached on its
// real path, mtime and size, so the skills section of the system prompt is the same text between turns. No trust gate:
// piayn is single-user and the project is the user's own.
import { readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { readCapped } from "./context-files.ts";
import { knownSecretCount } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";
import type { SkillOverrides } from "./skills/modes.ts";
import type { SkillMode, SkillModeFrom, SkillSource } from "./shared/skills.ts";

/** Bytes of one template or skill file; a bigger one is left out. */
export const COMMAND_FILE_MAX = 64 * 1024;
/** Templates / skills found per session at most (the first ones of the search order). */
export const COMMANDS_MAX = 200;
/** Folders below a skills folder searched for SKILL.md. */
const SKILL_DEPTH = 4;
/** Entries of one folder looked at. */
const DIR_ENTRIES_MAX = 1000;
/** A command name: no spaces or slashes (it is typed after "/"); ':' is the skill prefix's. */
const NAME_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;
/** pi's length for a template's description taken from its first line. */
const DESCRIPTION_LENGTH = 60;
/**
 * Characters of an expanded command at most: POST /messages takes 200 KB of typed text, and a template repeating "$@"
 * would multiply it (64 KB of placeholders x 190 KB of arguments: gigabytes). This bound also keeps the text far below
 * the secret scan's budget (agent.ts InputRejected). A skill adds at most its file to the typed text.
 */
export const EXPANDED_MAX = 200_000 + COMMAND_FILE_MAX;
/** An expansion over EXPANDED_MAX (the server answers 413 message_too_large, as for a typed text too long). */
export class ExpansionTooLarge extends Refusal {
  static override status = 413;
  static override mask = "none" as const;
}
/** (Stage 11.1b, D559) /skill:<name> of a skill whose mode is off: 409 skill_off {name}, nothing sent. */
export class SkillOff extends Refusal {
  static override status = 409;
  static override mask = "none" as const;
}

/**
 * builtin: a skill piayn ships (src/archify.ts), read from the host and named by its mount (the file tools' path);
 * global: $PIAYN_HOME/skills; agents: the server account's ~/.agents/skills;
 * remote-agents: an SSH host's ~/.agents/skills (src/shared/skills.ts SkillSource). Templates are project or global.
 */
export type Source = SkillSource;
/**
 * A built-in skill folder: `dir` on the host (holding SKILL.md), `mount` the name the file tools read it by (read-only:
 * src/confined-env.ts builtinPath; nothing is there on this computer since Stage 6.4e, D351). `bash` (Stage 6.5e, D353):
 * its commands are run with bash from `dir` (Archify's), so its /skill: message names that folder too (skillMessage).
 */
export type BuiltinSkill = { dir: string; mount: string; bash?: true };
export type PromptTemplate = { name: string; description: string; argumentHint?: string; content: string; path: string; source: Source };
/**
 * hidden: `disable-model-invocation: true` (a /skill: command only, not in the system prompt's list). hostDir: a built-in
 * skill whose commands bash runs (BuiltinSkill.bash): its folder on this computer.
 */
/**
 * mode / modeFrom (Stage 11.1b, D559): how it loads and why (src/shared/skills.ts; set by the finders, defaultMode when
 * absent). selfContained: its /skill: message names no folder (this server's skill in an SSH session: the host's tools
 * cannot read it).
 */
export type Skill = { name: string; description: string; path: string; baseDir: string; body: string; source: Source; hidden?: true; hostDir?: string; mode?: SkillMode; modeFrom?: SkillModeFrom; selfContained?: true };
export type CommandSet = { templates: PromptTemplate[]; skills: Skill[] };
/**
 * What a typed command became: the message text, and what to show and title the session by. kind "template": the text
 * started with a template (name); else "skill", name the first skill. skills (Stage 12.7b, D659): every skill whose
 * block the text got, in order (a template's text may hold some too).
 */
export type Expanded = { text: string; typed: string; kind: "template" | "skill"; name: string; skills: string[] };

const inside = (p: string, rootReal: string) => p === rootReal || p.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep);

// ---- front matter: the YAML subset templates and skills use (pi parses it with `yaml`): "key: value" lines, quoted
// strings, true / false, block scalars (| and >), plain values continued on indented lines. Nested lists / maps are
// skipped. Text without a closing "---" line has no front matter (pi's extractFrontmatter).
const unquote = (v: string): string => {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
};
export function parseFrontmatter(content: string): { frontmatter: Record<string, unknown>; body: string } {
  const text = content.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!text.startsWith("---")) return { frontmatter: {}, body: text };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { frontmatter: {}, body: text };
  const lines = text.slice(4, end).split("\n");
  const fm: Record<string, unknown> = {};
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z0-9_][\w.-]*)\s*:(?:\s+(.*)|\s*)$/.exec(lines[i]!);
    if (!m) continue; // a comment, a blank or an indented line of something skipped
    const val = (m[2] ?? "").trim();
    const key = m[1]!, raw = /^["']/.test(val) ? val : val.replace(/\s+#.*$/, "").trim(); // (a comment after a plain value)
    const more: string[] = [];
    while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]!) || lines[i + 1] === "")) more.push(lines[++i]!);
    while (more.length && !more[more.length - 1]!.trim()) more.pop();
    const block = /^([|>])[+-]?$/.exec(raw);
    if (block) {
      const indent = Math.min(...more.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
      const body = more.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
      fm[key] = block[1] === "|" ? body.join("\n") : body.join("\n").replace(/([^\n])\n(?=[^\n])/g, "$1 ");
      continue;
    }
    if (raw === "" && more.some((l) => /^\s*-\s/.test(l) || /^\s*[\w.-]+\s*:/.test(l))) continue; // a list or map
    const value = [raw, ...more.map((l) => l.trim())].filter(Boolean).join(" ");
    fm[key] = value === "true" ? true : value === "false" ? false : unquote(value);
  }
  return { frontmatter: fm, body: text.slice(end + 4).trim() };
}

// ---- arguments (adapted from pi-pocket (MIT) prompts.ts parseArguments / fillTemplate; pi's parseCommandArgs /
// substituteArgs). A template without placeholders gets none of the arguments (as pi).
/** Arguments as a shell would split them: at spaces, except inside single or double quotes. */
export function parseArguments(text: string): string[] {
  const args: string[] = [];
  let cur = "", quote: string | undefined;
  for (const ch of text) {
    if (quote !== undefined) { if (ch === quote) quote = undefined; else cur += ch; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) { if (cur !== "") args.push(cur); cur = ""; }
    else cur += ch;
  }
  if (cur !== "") args.push(cur);
  return args;
}
const PLACEHOLDER = /\$\{(\d+|ARGUMENTS|@):-([^}]*)\}|\$\{@:(\d+)(?::(\d+))?\}|\$(ARGUMENTS|@|\d+)/g;
/**
 * A template's placeholders filled: $1, $2… one argument, $@ and $ARGUMENTS all, ${N:-default} / ${@:-default} with a
 * default for a missing one, ${@:N} / ${@:N:L} the arguments from the Nth (L of them). Values are not filled again.
 * Built part by part: past `max` characters it stops (ExpansionTooLarge) before the text exists.
 */
export function fillTemplate(content: string, args: readonly string[], max = EXPANDED_MAX): string {
  const all = args.join(" ");
  const value = (withDefault?: string, fallback?: string, from?: string, count?: string, plain?: string): string => {
    if (withDefault !== undefined) {
      const v = withDefault === "@" || withDefault === "ARGUMENTS" ? all : args[Number(withDefault) - 1];
      return v ? v : (fallback ?? "");
    }
    if (from !== undefined) {
      const start = Math.max(0, Number(from) - 1);
      return (count === undefined ? args.slice(start) : args.slice(start, start + Number(count))).join(" ");
    }
    if (plain === "@" || plain === "ARGUMENTS") return all;
    return args[Number(plain) - 1] ?? "";
  };
  const parts: string[] = [];
  let len = 0, at = 0;
  const add = (s: string) => {
    len += s.length;
    if (len > max) throw refuse(ExpansionTooLarge, "message_too_large", `the expanded template is over ${max} characters`);
    parts.push(s);
  };
  for (const m of content.matchAll(PLACEHOLDER)) {
    add(content.slice(at, m.index));
    add(value(m[1], m[2], m[3], m[4], m[5]));
    at = m.index + m[0].length;
  }
  add(content.slice(at));
  return parts.join("");
}
/**
 * pi's message for /skill:name (agent-session.js _expandSkillCommand): the instructions in a <skill> block, then the
 * text. A global skill ($PIAYN_HOME/skills) has no "References are relative to" line: its folder was outside what the
 * sandboxed tools could read (until Stage 6.4e), so it is written to be self-contained. A built-in skill whose commands bash runs (hostDir, Stage
 * 6.5e) names that folder there too: the file tools read it at its mount, where nothing is for bash.
 */
export function skillMessage(skill: Pick<Skill, "name" | "path" | "baseDir" | "body" | "hostDir" | "selfContained"> & { source?: Source }, request: string): string {
  const forBash = skill.hostDir ? ` (for bash in a local project: ${skill.hostDir})` : "";
  const refs = skill.source === "global" || skill.selfContained ? "" : `References are relative to ${skill.baseDir}${forBash}.\n\n`;
  const block = `<skill name="${skill.name}" location="${skill.path}">\n${refs}${skill.body.trim()}\n</skill>`;
  return request.trim() ? `${block}\n\n${request.trim()}` : block;
}
/** A "/skill:name" token: at the start of the text or after white space, up to the next white space. */
const SKILL_TOKEN = /(?<=^|\s)\/skill:(\S+)/g;
/**
 * The message a typed text becomes, or undefined (sent as typed). (Stage 12.7b, D659) Every "/skill:name" token naming a
 * skill here, at the start or after white space, anywhere in the text: its <skill> block, one per skill in the order
 * they first come, then the request — the text without the skill tokens it starts with (one in the middle stays as
 * written); a name no skill has stays text. A text starting with "/name args" naming a template: that filled as before,
 * after the blocks of the skills its text names (the tokens stay in its arguments). A token naming a skill that is off
 * anywhere: SkillOff (409 skill_off, that name); ExpansionTooLarge past EXPANDED_MAX characters in all.
 */
export function expandCommand(text: string, set: CommandSet): Expanded | undefined {
  const typed = text.trim();
  const skills: Skill[] = [];
  let lead = 0; // where the request starts: after the skill tokens the text starts with
  for (const m of typed.matchAll(SKILL_TOKEN)) {
    const skill = set.skills.find((s) => s.name === m[1]);
    if (!skill) continue;
    if (modeOf(skill) === "off") throw refuse(SkillOff, "skill_off", `the skill ${skill.name} is turned off`, { params: { name: skill.name } });
    if (!typed.slice(lead, m.index).trim()) lead = m.index + m[0].length;
    if (!skills.includes(skill)) skills.push(skill);
  }
  const tm = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(typed);
  const tpl = tm && !tm[1].startsWith("skill:") ? set.templates.find((x) => x.name === tm[1]) : undefined;
  if (!tpl && !skills.length) return undefined;
  const blocks = skills.map((s) => skillMessage(s, ""));
  const used = blocks.reduce((n, b) => n + b.length + 2, 0);
  const tooLarge = () => refuse(ExpansionTooLarge, "message_too_large", `the expanded ${tpl ? "template" : "skill"} is over ${EXPANDED_MAX} characters`);
  if (used > EXPANDED_MAX) throw tooLarge();
  const request = tpl ? fillTemplate(tpl.content, parseArguments(tm![2] ?? ""), EXPANDED_MAX - used) : typed.slice(lead).trim();
  const msg = !blocks.length ? request : request.trim() ? `${blocks.join("\n\n")}\n\n${tpl ? request : request.trim()}` : blocks.join("\n\n");
  if (msg.length > EXPANDED_MAX) throw tooLarge();
  const names = skills.map((s) => s.name);
  return tpl ? { text: msg, typed, kind: "template", name: tpl.name, skills: names } : { text: msg, typed, kind: "skill", name: names[0]!, skills: names };
}

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
/** This server account's skill folders (not a project's, not built in): an SSH session's tools cannot read them. */
const ACCOUNT_SOURCES: ReadonlySet<Source> = new Set(["global", "agents"]);
/**
 * A skill's mode without overrides (Stage 11.1b, D559): its front matter (`disable-model-invocation: true`: manual,
 * else auto), then its source — in an SSH session (`remote`) this server's account folders ($PIAYN_HOME/skills,
 * ~/.agents/skills) are manual at most (the host's tools cannot read them).
 */
export function defaultMode(s: Pick<Skill, "hidden" | "source">, remote = false): { mode: SkillMode; modeFrom: SkillModeFrom } {
  if (s.hidden) return { mode: "manual", modeFrom: "frontmatter" };
  if (remote && ACCOUNT_SOURCES.has(s.source)) return { mode: "manual", modeFrom: "source" };
  return { mode: "auto", modeFrom: "frontmatter" };
}
/**
 * A skill's mode (Stage 11.1b, D559), first that applies: the project's override, the global one (skills/modes.ts), its
 * front matter; then its source limits it (an SSH session: this server's account skills auto -> manual; off stays off).
 */
export function modeFor(s: Pick<Skill, "name" | "hidden" | "source">, remote = false, ov?: SkillOverrides): { mode: SkillMode; modeFrom: SkillModeFrom } {
  const own = ov?.project?.[s.name], all = ov?.global?.[s.name];
  if (own === undefined && all === undefined) return defaultMode(s, remote);
  const mode = (own ?? all)!;
  if (mode === "auto" && remote && ACCOUNT_SOURCES.has(s.source)) return { mode: "manual", modeFrom: "source" };
  return { mode, modeFrom: own !== undefined ? "project" : "global" };
}
/** Each skill with its mode (modeFor); this server's account skills in an SSH session also self-contained. */
export const withModes = (skills: readonly Skill[], remote: boolean, ov?: SkillOverrides): Skill[] =>
  skills.map((s) => ({ ...s, ...modeFor(s, remote, ov), ...(remote && ACCOUNT_SOURCES.has(s.source) ? { selfContained: true as const } : {}) }));
const modeOf = (s: Skill): SkillMode => s.mode ?? defaultMode(s).mode;
/**
 * The system prompt's skills section (pi's formatSkillsForPrompt): the skills the model may load itself (mode auto),
 * by name, description and path — the project's, the built-in ones (read-only at their mount, which the file tools
 * read: confined-env.ts builtinRead) and the account's (Stage 11.1b; an SSH session's: its host's). The others run as
 * /skill:name, which sends their text. undefined when there are none.
 */
export function formatSkills(skills: readonly Skill[]): string | undefined {
  const shown = skills.filter((s) => modeOf(s) === "auto");
  if (!shown.length) return undefined;
  return [
    "The following skills provide specialized instructions for specific tasks.",
    "Read a skill's file (the read tool) when the task matches its description.",
    "When a skill file references a relative path, resolve it against the skill directory (parent of SKILL.md / dirname of the path) and use that absolute path in tool commands.",
    "",
    "<available_skills>",
    ...shown.flatMap((s) => ["  <skill>", `    <name>${escapeXml(s.name)}</name>`, `    <description>${escapeXml(s.description)}</description>`, `    <location>${escapeXml(s.path)}</location>`, "  </skill>"]),
    "</available_skills>",
  ].join("\n");
}

// ---- discovery
/** A file read and parsed (parseFrontmatter), or undefined when it is not one piayn reads. */
export type Parsed = { frontmatter: Record<string, unknown>; body: string } | undefined;
/** A template named `name` from its parsed file (undefined: no body); also an SSH host's files (Stage 3.9e2). */
export function templateOf(name: string, path: string, p: Parsed, source: Source): PromptTemplate | undefined {
  if (!p || !p.body.trim()) return undefined;
  let description = typeof p.frontmatter.description === "string" ? p.frontmatter.description.trim() : "";
  if (!description) {
    const first = Array.from(p.body.split("\n").find((l) => l.trim()) ?? ""); // (characters: an emoji is not cut in two)
    description = first.length > DESCRIPTION_LENGTH ? `${first.slice(0, DESCRIPTION_LENGTH).join("")}...` : first.join("");
  }
  const hint = p.frontmatter["argument-hint"];
  return { name, description, ...(typeof hint === "string" && hint.trim() ? { argumentHint: hint.trim() } : {}), content: p.body, path, source };
}
/**
 * A skill from its parsed file: the front matter's name or its folder's, its description (none: not loaded, as pi);
 * `P`: the path flavor of where it lives (an SSH host's may be Windows', Stage 3.9e2).
 */
export function skillFrom(path: string, p: Parsed, source: Source, P: { dirname(p: string): string; basename(p: string): string } = { dirname, basename }): Skill | undefined {
  const description = typeof p?.frontmatter.description === "string" ? p.frontmatter.description.trim() : "";
  if (!p || !description) return undefined; // pi: a skill without a description is not loaded
  const dir = P.dirname(path);
  const fmName = typeof p.frontmatter.name === "string" ? p.frontmatter.name.trim() : "";
  const name = fmName || P.basename(dir);
  if (!NAME_RE.test(name)) return undefined;
  return { name, description, path, baseDir: dir, body: p.body, source, ...(p.frontmatter["disable-model-invocation"] === true ? { hidden: true as const } : {}) };
}
/** The first of each name, at most COMMANDS_MAX (the search order decides which wins). */
export const firstOfName = <T extends { name: string }>(list: T[]): T[] => {
  const seen = new Set<string>();
  return list.filter((x) => !seen.has(x.name) && !!seen.add(x.name)).slice(0, COMMANDS_MAX);
};
/** A template's name from its file name (NAME_RE), or undefined. */
export const templateName = (file: string): string | undefined => { const n = file.endsWith(".md") ? file.slice(0, -3) : ""; return NAME_RE.test(n) ? n : undefined; };
/** A folder's entries (links resolved to file / folder), sorted; [] for a missing or unreadable one. */
function entries(dir: string): { name: string; path: string; file: boolean; dir: boolean }[] {
  let names: string[];
  try { names = readdirSync(dir).sort().slice(0, DIR_ENTRIES_MAX); } catch { return []; }
  return names.flatMap((name) => {
    const path = join(dir, name);
    try { const st = statSync(path); return [{ name, path, file: st.isFile(), dir: st.isDirectory() }]; } catch { return []; }
  });
}
/**
 * The folders from `cwd` up to `root`, nearest first; the root alone for a cwd outside it. With `top` (a worktree's
 * folder inside the root, holding the cwd) up to `top` instead.
 */
function folders(cwd: string, root: string, top?: string): string[] {
  let r = resolve(root);
  let d = resolve(cwd);
  if (!inside(d, r)) return [r];
  if (top !== undefined && inside(resolve(top), r) && inside(d, resolve(top))) r = resolve(top);
  const out: string[] = [];
  for (;;) {
    out.push(d);
    if (d === r) return out;
    const up = dirname(d);
    if (up === d) return out;
    d = up;
  }
}

/**
 * The template and skill finder of one server: `home` is PIAYN_HOME (its prompts/ and skills/ folders). Parsed files
 * are cached (a bounded map) on real path, mtime, size and the known-secret count (a newly known secret masks the
 * same file differently). `builtins`: the built-in skill folders offered now (asked on every find: a switch can
 * turn one off), after the project's skills and before the global ones. `account` (Stage 11.1b, D558): the server
 * account's skill folder read after the global one — ~/.agents/skills (the server passes it; absent: none, so a unit
 * test never opens the real one). Not ~/.pi/agent/skills (Stage 11.1k, D558 revised: pi's folder, not piayn's).
 */
export function createCommandSources(home?: string, builtins: () => readonly BuiltinSkill[] = () => [], o: { account?: { agents?: string }; modes?: (project?: string) => SkillOverrides } = {}) {
  const overrides = (project?: string) => o.modes?.(project);
  const account: [string, Source][] = o.account?.agents ? [[o.account.agents, "agents"]] : [];
  const cache = new Map<string, { sig: string; parsed: Parsed }>();
  /** The file at `path`, parsed, when it is a regular file inside `rootReal` of at most COMMAND_FILE_MAX bytes. */
  const read = (path: string, rootReal: string): Parsed => {
    let real: string, st: ReturnType<typeof statSync>;
    try { real = realpathSync(path); st = statSync(real); } catch { return undefined; }
    if (!st.isFile() || st.size > COMMAND_FILE_MAX || !inside(real, rootReal)) return undefined;
    const sig = `${st.mtimeMs}:${st.size}:${knownSecretCount()}`;
    const hit = cache.get(real);
    if (hit && hit.sig === sig) return hit.parsed;
    let parsed: Parsed;
    try {
      const r = readCapped(real, rootReal, COMMAND_FILE_MAX);
      parsed = r && !r.truncated ? parseFrontmatter(r.text) : undefined;
    } catch { parsed = undefined; }
    if (cache.size >= 2000) cache.delete(cache.keys().next().value!);
    cache.set(real, { sig, parsed });
    return parsed;
  };
  const realOf = (p: string) => { try { return realpathSync(p); } catch { return undefined; } };

  /** The .md files of a prompts folder (not its subfolders), as templates. */
  const templatesIn = (dir: string, rootReal: string, source: Source): PromptTemplate[] => entries(dir).flatMap((e) => {
    if (!e.file || !e.name.endsWith(".md")) return [];
    const name = e.name.slice(0, -3);
    const t = templateOf(name, e.path, NAME_RE.test(name) ? read(e.path, rootReal) : undefined, source);
    return t ? [t] : [];
  });

  /** A skill file: SKILL.md (or, at a skills folder's top, any .md with a description); its name from the front matter or its folder. */
  const skillOf = (path: string, rootReal: string, source: Source): Skill | undefined => skillFrom(path, read(path, rootReal), source);
  /**
   * The skills of a skills folder, pi's rules (skills.js loadSkillsFromDir): a folder with SKILL.md is a skill (nothing
   * below it is searched); otherwise its subfolders are (not dot folders or node_modules), and at the top also its .md
   * files that have a description. At most SKILL_DEPTH folders deep; folders whose real path leaves `rootReal` are skipped.
   */
  const skillsIn = (dir: string, rootReal: string, source: Source, out: Skill[], depth = 0): void => {
    if (depth > SKILL_DEPTH || out.length >= COMMANDS_MAX) return;
    const real = realOf(dir);
    if (!real || !inside(real, rootReal)) return;
    const list = entries(dir);
    const own = list.find((e) => e.name === "SKILL.md" && e.file);
    if (own) { const s = skillOf(own.path, rootReal, source); if (s) out.push(s); return; }
    for (const e of list) {
      if (out.length >= COMMANDS_MAX) return;
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      if (e.dir) skillsIn(e.path, rootReal, source, out, depth + 1);
      else if (e.file && depth === 0 && e.name.endsWith(".md")) { const s = skillOf(e.path, rootReal, source); if (s) out.push(s); }
    }
  };

  const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
  /** The global skills folder, then the account's (each confined to its own real path, as the global one). */
  const accountSkills = (skills: Skill[]) => {
    const gs = home ? join(home, "skills") : undefined;
    for (const [dir, source] of [...(gs ? [[gs, "global"] as [string, Source]] : []), ...account]) {
      const real = realOf(dir);
      if (real) skillsIn(dir, real, source, skills);
    }
  };
  /** The built-in skills (this server's read-only packages), named at their mount (where the file tools read them). */
  const builtinSkills = (skills: Skill[]) => {
    for (const b of builtins()) {
      const real = realOf(b.dir), from = skills.length;
      if (!real) continue;
      skillsIn(b.dir, real, "builtin", skills);
      // named at the mount (the file tools read them there; References are relative to the mount), and for bash at the
      // host folder when its commands run with bash (Stage 6.5e)
      const named = (p: string) => join(b.mount, relative(resolve(b.dir), p));
      for (let i = from; i < skills.length; i++) skills[i] = { ...skills[i], path: named(skills[i].path), baseDir: named(skills[i].baseDir), ...(b.bash ? { hostDir: real } : {}) };
    }
  };

  /**
   * The templates and skills of a session working in `cwd` of the project at `root` (search order: file header);
   * `top`: the session's worktree folder (the walk stops there; the root's folder of a kind fills in for a missing one);
   * `project`: its id (its mode overrides, Stage 11.1b).
   */
  const find = (cwd: string, root: string, top?: string, project?: string): CommandSet => {
    const rootReal = realOf(root);
    const dirs = rootReal ? folders(cwd, root, top) : [];
    const walkedRoot = dirs.length > 0 && dirs[dirs.length - 1] === resolve(root);
    /** The `sub` folders of the walk; the root's when the walk stopped at a worktree with none of them. */
    const kind = (...sub: string[]) => {
      const list = dirs.map((d) => join(d, ...sub));
      if (dirs.length && !walkedRoot && !list.some(isDir)) list.push(join(resolve(root), ...sub));
      return list;
    };
    const globalPrompts = home ? join(home, "prompts") : undefined;
    const gpReal = globalPrompts && realOf(globalPrompts);
    const templates = [
      ...(gpReal ? templatesIn(globalPrompts!, gpReal, "global") : []),
      ...kind(".pi", "prompts").flatMap((d) => templatesIn(d, rootReal!, "project")),
    ];
    const skills: Skill[] = [];
    for (const d of kind(".pi", "skills")) skillsIn(d, rootReal!, "project", skills);
    for (const d of kind(".agents", "skills")) skillsIn(d, rootReal!, "project", skills);
    builtinSkills(skills);
    accountSkills(skills);
    return { templates: firstOfName(templates), skills: withModes(firstOfName(skills), false, overrides(project)) };
  };
  /**
   * This server's templates and skills only (the built-in ones, then $PIAYN_HOME's): an SSH remote project's own come
   * from its host (Stage 3.9e, src/ssh/remote-files.ts, before these), never from this machine's folder of the same
   * path. The built-in Archify is there too (Stage 3.9m, D175: it runs on this server, src/archify-tool.ts; the remote
   * env reads its package from here, src/ssh/env.ts). The account's folders follow (Stage 11.1b): manual in an SSH
   * session (withModes remote: the host's tools cannot read them).
   */
  const findGlobal = (project?: string, remote = true): CommandSet => {
    const globalPrompts = home ? join(home, "prompts") : undefined;
    const gpReal = globalPrompts && realOf(globalPrompts);
    const skills: Skill[] = [];
    builtinSkills(skills);
    accountSkills(skills);
    return { templates: firstOfName(gpReal ? templatesIn(globalPrompts!, gpReal, "global") : []), skills: withModes(firstOfName(skills), remote, overrides(project)) };
  };
  return {
    find,
    /** `remote` false: this server's own as a local session would see them (GET /api/skills without a project). */
    findGlobal,
    /** The system prompt's skills section for a session in `cwd` of the project at `root` (formatSkills; `top`, `project`: find's). */
    skillsSection: (cwd: string, root: string, top?: string, project?: string): string | undefined => formatSkills(find(cwd, root, top, project).skills),
  };
}
export type CommandSources = ReturnType<typeof createCommandSources>;

/**
 * The GET /api/sessions/:id/commands rows: templates by name, skills as "skill:<name>" with their mode (not their text);
 * a skill that is off is not offered (Stage 11.1b, D559).
 */
export function commandRows(set: CommandSet) {
  return [
    ...set.templates.map((x) => ({ name: x.name, kind: "template" as const, description: x.description, ...(x.argumentHint ? { argumentHint: x.argumentHint } : {}), source: x.source })),
    ...set.skills.filter((s) => modeOf(s) !== "off").map((s) => ({ name: `skill:${s.name}`, kind: "skill" as const, description: s.description, source: s.source, mode: modeOf(s) })),
  ];
}
/** (Stage 11.1b, D559) GET /api/skills' rows: every skill found, off ones too, with its mode and what decided it. */
export function skillRows(set: CommandSet): { name: string; description: string; source: Source; path: string; mode: SkillMode; modeFrom: SkillModeFrom }[] {
  return set.skills.map((s) => ({ name: s.name, description: s.description, source: s.source, path: s.path, ...(s.mode ? { mode: s.mode, modeFrom: s.modeFrom ?? "frontmatter" } : defaultMode(s)) }));
}
