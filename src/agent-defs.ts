/**
 * Agent definitions (Stage 3.9l, D174; the wiki's mockup "agent-defs"): subagents and team members the user defines
 * ahead, one Markdown file each, that a session's agent starts by name (`subagent spawn {agent}` / `team start {agent}`,
 * src/subagents.ts / src/teams.ts); a person's "@<name>" anywhere in a message asks the session's model to call it
 * (Stage 12.7a, D658: src/features/messages.ts agentAsk; 3.9l's "@<name> <work>" started by the server is gone).
 *
 * Where: the global ones in $PIAYN_HOME/agents/<name>.md (this machine, read and written with node:fs: piayn's own
 * folder, out of every sandbox's reach until Stage 6.4), a project's in <project root>/.piayn/agents/<name>.md (read
 * and written through the project's backend: the server's file helpers for a local project, on the host for an SSH remote
 * one; every path confined to the root by real path). A project's definition shadows the global one of the same name.
 * The first save in a project writes .piayn/agents/.gitignore holding "*" (the user's .gitignore stays untouched, git
 * status lists none of them; .piayn/ is piayn's data folder, left out of the @ file list and Changes already).
 *
 * The file: a front matter of `key: value` lines between "---" lines, then the instructions.
 *   name: reviewer                      (the file's name too; links.ts LINK_NAME)
 *   description: "one line"             (what the session's agent reads to choose; a JSON string or bare)
 *   model: provider/modelId             (absent: the caller's model; still one the owner allows, src/linked-models.ts)
 *   thinking: medium                    (absent: the caller's level; never above it)
 *   toolset: read-only                  (absent: all tools)
 *   use: [subagent, team]               (who may start it; absent: both)
 *   lock: [toolset]                     (what a call may not replace: model, thinking, toolset, instructions)
 * A call may replace model, thinking, toolset and the instructions (`instructions`) and add to them (`extraInstructions`,
 * never locked: it is like the brief). The caps stay whatever the definition says: the owner's allowed models, a thinking
 * level its model has (any level since Stage 3.9x, D182), read-only never lifted later (plan mode: every subagent spawn read-only) (src/linked-models.ts, src/subagents.ts). A project's files are
 * the agent's to edit too, so `lock` guards against mistakes, not against the agent: no definition grants anything.
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectBackend } from "./backend.ts";
import { LINK_NAME } from "./links.ts";
import { pathsOf } from "./path-flavor.ts";
import { Refusal, refuse } from "./refusal.ts";
import { errLine, maskClip } from "./mask.ts";
import { VERIFIER_DEF } from "./shared/verifier.ts";

export const DEF_USES = ["subagent", "team"] as const;
export type DefUse = (typeof DEF_USES)[number];
export const DEF_LOCKS = ["model", "thinking", "toolset", "instructions"] as const;
export type DefLock = (typeof DEF_LOCKS)[number];
export type DefScope = "global" | "project";

/** One definition as stored (the file's fields; absent model / thinking / toolset: the caller's). */
export type AgentDef = {
  name: string; description: string;
  model?: string; thinking?: string; toolset?: "read-only";
  use: DefUse[]; lock: DefLock[];
  instructions: string;
};
/** A definition with where it came from (a project's shadows the global one of its name). */
export type FoundDef = AgentDef & { scope: DefScope };

export const DEF_LIMITS = { description: 200, instructions: 32_000, files: 64, fileBytes: 128 * 1024, model: 330 } as const;
/** The folder of a project's definitions, relative to its root. */
export const PROJECT_DEFS = [".piayn", "agents"] as const;
/** The thinking levels a definition may name (agent.ts THINKING_LEVELS; "off" included). */
export const DEF_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** Why a definition is refused (the routes answer it as 400 bad_agent_def {field}). */
export class AgentDefError extends Refusal {
  static override status = 400;
  static override mask = "none" as const;
}

const oneLine = (s: string) => !/[\r\n\u2028\u2029]/.test(s);
const bad = (field: string, message: string) => refuse(AgentDefError, "bad_agent_def", message, { status: 400, params: { field } });

/** A definition from anything (a route's body, a parsed file): checked and normalized, or AgentDefError. */
export function checkDef(x: any): AgentDef {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw bad("name", "send a definition");
  const name = typeof x.name === "string" ? x.name.trim() : "";
  if (!LINK_NAME.test(name)) throw bad("name", "name: lower-case letters, digits and \"-\", up to 40 characters, starting with a letter or digit");
  const description = typeof x.description === "string" ? x.description.trim() : "";
  if (!description) throw bad("description", "description is required");
  if (description.length > DEF_LIMITS.description || !oneLine(description)) throw bad("description", `description: one line of at most ${DEF_LIMITS.description} characters`);
  const def: AgentDef = { name, description, use: [], lock: [], instructions: "" };
  const model = typeof x.model === "string" ? x.model.trim() : x.model ?? "";
  if (model !== "") {
    const i = typeof model === "string" ? model.indexOf("/") : -1;
    if (typeof model !== "string" || i <= 0 || i === model.length - 1 || model.length > DEF_LIMITS.model || /\s/.test(model)) throw bad("model", "model: provider/modelId, or empty for the caller's model");
    def.model = model;
  }
  const thinking = typeof x.thinking === "string" ? x.thinking.trim() : x.thinking ?? "";
  if (thinking !== "") {
    if (!(DEF_LEVELS as readonly string[]).includes(thinking)) throw bad("thinking", `thinking: one of ${DEF_LEVELS.join(", ")}, or empty for the caller's level`);
    def.thinking = thinking;
  }
  const toolset = x.toolset ?? "all";
  if (toolset !== "all" && toolset !== "read-only" && toolset !== "") throw bad("toolset", "toolset: all or read-only");
  if (toolset === "read-only") def.toolset = "read-only";
  const use = x.use === undefined ? [...DEF_USES] : x.use;
  if (!Array.isArray(use) || !use.every((u) => (DEF_USES as readonly unknown[]).includes(u))) throw bad("use", "use: subagent and / or team");
  def.use = DEF_USES.filter((u) => use.includes(u));
  if (!def.use.length) throw bad("use", "use: at least one of subagent and team");
  const lock = x.lock === undefined ? [] : x.lock;
  if (!Array.isArray(lock) || !lock.every((l) => (DEF_LOCKS as readonly unknown[]).includes(l))) throw bad("lock", `lock: some of ${DEF_LOCKS.join(", ")}`);
  def.lock = DEF_LOCKS.filter((l) => lock.includes(l));
  const instructions = typeof x.instructions === "string" ? x.instructions.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "") : "";
  if (x.instructions !== undefined && typeof x.instructions !== "string") throw bad("instructions", "instructions: text");
  if (instructions.length > DEF_LIMITS.instructions) throw bad("instructions", `instructions: at most ${DEF_LIMITS.instructions} characters`, );
  def.instructions = instructions;
  return def;
}

/** The value of a front matter line: a JSON string, a [list], or the bare text. */
function fmValue(raw: string): unknown {
  const v = raw.trim();
  if (v.startsWith("\"")) { try { return JSON.parse(v); } catch { return v; } }
  if (v.startsWith("[") && v.endsWith("]")) return v.slice(1, -1).split(",").map((s) => s.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  return v;
}
/** A definition file's text: the definition, or AgentDefError (`file`: its name without ".md", which must be its name). */
export function parseDef(text: string, file: string): AgentDef {
  const t = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(t);
  if (!m) throw bad("file", "no front matter (--- lines at the top)");
  const fields: Record<string, unknown> = {};
  for (const line of m[1]!.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const i = line.indexOf(":");
    if (i <= 0) throw bad("file", `front matter line without "key:": ${maskClip(line, 60)}`);
    const key = line.slice(0, i).trim();
    if (!["name", "description", "model", "thinking", "toolset", "use", "lock"].includes(key)) continue; // (unknown keys: left alone)
    fields[key] = fmValue(line.slice(i + 1));
  }
  const def = checkDef({ ...fields, instructions: m[2] });
  if (def.name !== file) throw bad("name", `name ${def.name} is not the file's name (${file}.md)`);
  return def;
}
/** The file's text of a definition (parseDef reads it back the same). */
export function formatDef(d: AgentDef): string {
  const lines = ["---", `name: ${d.name}`, `description: ${JSON.stringify(d.description)}`];
  if (d.model) lines.push(`model: ${d.model}`);
  if (d.thinking) lines.push(`thinking: ${d.thinking}`);
  if (d.toolset) lines.push(`toolset: ${d.toolset}`);
  lines.push(`use: [${d.use.join(", ")}]`);
  if (d.lock.length) lines.push(`lock: [${d.lock.join(", ")}]`);
  lines.push("---");
  return `${lines.join("\n")}\n${d.instructions ? `${d.instructions}\n` : ""}`;
}

/**
 * (Stage 12.6e, D654) The verifier template's file text (src/shared/verifier.ts VERIFIER_DEF: Settings > Agent
 * definitions' "Add the verifier template" opens the editor with it; saved, it is an ordinary definition).
 */
export const VERIFIER_TEMPLATE = formatDef(VERIFIER_DEF);

/** One folder's definitions and the files that could not be read as one (shown in Settings, never used). */
export type DefFolder = { defs: AgentDef[]; broken: { file: string; error: string }[]; truncated: boolean };

/** How the definitions of one place are read and written. */
export type DefPlace = {
  read(): Promise<DefFolder>;
  write(d: AgentDef): Promise<void>;
  remove(name: string): Promise<boolean>;
};

const fileName = (name: string) => `${name}.md`;
const FILE = /^([a-z0-9][a-z0-9-]{0,39})\.md$/;
const sorted = (f: DefFolder): DefFolder => ({ ...f, defs: f.defs.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) });

/** $PIAYN_HOME/agents: the global definitions (700 folder, 600 files; links and other kinds of entries are skipped). */
export function globalPlace(dir: string): DefPlace {
  return {
    async read() {
      const out: DefFolder = { defs: [], broken: [], truncated: false };
      let names: string[];
      try { names = readdirSync(dir); } catch { return out; }
      for (const n of names.sort()) {
        const m = FILE.exec(n);
        if (!m) continue;
        if (out.defs.length + out.broken.length >= DEF_LIMITS.files) { out.truncated = true; break; }
        const p = join(dir, n);
        try {
          const st = lstatSync(p);
          if (!st.isFile()) { out.broken.push({ file: n, error: "not a plain file" }); continue; }
          if (st.size > DEF_LIMITS.fileBytes) { out.broken.push({ file: n, error: "file too large" }); continue; }
          out.defs.push(parseDef(readFileSync(p, "utf8"), m[1]!));
        } catch (e: any) { out.broken.push({ file: n, error: errLine(e, 200) }); }
      }
      return sorted(out);
    },
    async write(d) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      try { chmodSync(dir, 0o700); } catch {}
      const p = join(dir, fileName(d.name)), tmp = `${p}.${process.pid}.tmp`;
      writeFileSync(tmp, formatDef(d), { mode: 0o600 });
      renameSync(tmp, p);
    },
    async remove(name) {
      const p = join(dir, fileName(name));
      try { if (!lstatSync(p).isFile()) return false; } catch { return false; }
      rmSync(p, { force: true });
      return true;
    },
  };
}

const okValue = (r: any) => (r && r.ok ? r.value : undefined);
const fsErr = (r: any, what: string) => refuse(AgentDefError, "agent_def_io", `${what}: ${maskClip(String(r?.error?.message ?? r?.error?.code ?? "failed"), 200)}`, { status: 500 });

/**
 * <root>/.piayn/agents of a project, through its backend (the file helper: the server's for a local project, the host's
 * for a remote one). Every path is confined to the root by real path (locate().safe): a link planted there points
 * nowhere outside it.
 */
export function projectPlace(b: ProjectBackend): DefPlace {
  const P = b.path ?? pathsOf("posix");
  const where = async (create: boolean): Promise<{ dir?: string; safe: (p: string) => Promise<string> }> => {
    const loc = await b.locate();
    const want = P.join(loc.rootReal, ...PROJECT_DEFS);
    if (create) {
      const r: any = await b.fs.call("createDir", [want, { recursive: true }]);
      if (!r?.ok) throw fsErr(r, "cannot make .piayn/agents");
    }
    try { return { dir: await loc.safe(want), safe: loc.safe }; } catch { return { safe: loc.safe }; }
  };
  return {
    async read() {
      const out: DefFolder = { defs: [], broken: [], truncated: false };
      const { dir, safe } = await where(false);
      if (!dir) return out;
      const list: any[] = okValue(await b.fs.call("listDir", [dir])) ?? [];
      const names = list.map((e) => ({ name: String(e?.name ?? ""), kind: String(e?.kind ?? ""), size: Number(e?.size ?? 0) })).filter((e) => FILE.test(e.name)).sort((a, c) => (a.name < c.name ? -1 : 1));
      for (const e of names) {
        if (out.defs.length + out.broken.length >= DEF_LIMITS.files) { out.truncated = true; break; }
        if (e.kind !== "file") { out.broken.push({ file: e.name, error: "not a plain file" }); continue; }
        if (e.size > DEF_LIMITS.fileBytes) { out.broken.push({ file: e.name, error: "file too large" }); continue; }
        try {
          const p = await safe(P.join(dir, e.name));
          const r: any = await b.fs.call("readTextFile", [p]);
          if (!r?.ok || typeof r.value !== "string") throw fsErr(r, "cannot read it");
          out.defs.push(parseDef(r.value, FILE.exec(e.name)![1]!));
        } catch (err: any) { out.broken.push({ file: e.name, error: errLine(err, 200) }); }
      }
      return sorted(out);
    },
    async write(d) {
      const { dir } = await where(true);
      if (!dir) throw refuse(AgentDefError, "agent_def_io", ".piayn/agents is not inside the project", { status: 409 });
      const ignore = P.join(dir, ".gitignore");
      if (okValue(await b.fs.call("exists", [ignore])) !== true) {
        const r: any = await b.fs.call("writeFile", [ignore, "*\n"]);
        if (!r?.ok) throw fsErr(r, "cannot write .piayn/agents/.gitignore");
      }
      const target = P.join(dir, fileName(d.name));
      // (a link planted at the file's name is refused, not followed: safe() of an existing path is its real path)
      if (okValue(await b.fs.call("exists", [target])) === true) {
        const real = await (async () => { try { return await (await b.locate()).safe(target); } catch { return undefined; } })();
        if (real !== target) throw refuse(AgentDefError, "agent_def_io", `${fileName(d.name)} is not a plain file in .piayn/agents`, { status: 409 });
      }
      const r: any = await b.fs.call("writeFile", [target, formatDef(d)]);
      if (!r?.ok) throw fsErr(r, `cannot write ${fileName(d.name)}`);
    },
    async remove(name) {
      const { dir, safe } = await where(false);
      if (!dir) return false;
      const target = P.join(dir, fileName(name));
      if (okValue(await b.fs.call("exists", [target])) !== true) return false;
      let real: string | undefined;
      try { real = await safe(target); } catch { real = undefined; }
      // a link: removed itself (never what it points to); the helper's remove does not follow links
      const r: any = await b.fs.call("remove", [real === target ? real : target, {}]);
      if (!r?.ok) throw fsErr(r, `cannot remove ${fileName(name)}`);
      return true;
    },
  };
}

/** The global folder and a project's place (undefined: no such project, or its folder cannot be used now). */
export type AgentDefsDeps = {
  globalDir: string;
  project: (projectId: string) => DefPlace | undefined;
  /** Milliseconds a project's read is reused (the prompt section reads at every request; tests: 0). */
  cacheMs?: number;
  now?: () => number;
};

/**
 * The definitions: each place's, and a project's effective ones (its own, then the global ones it does not shadow).
 * A project's read is cached briefly (the prompt section and the @ list read often); a write through here forgets it.
 */
export function createAgentDefs(d: AgentDefsDeps) {
  const g = globalPlace(d.globalDir);
  const cacheMs = d.cacheMs ?? 3000, now = d.now ?? Date.now;
  const cache = new Map<string, { at: number; v: Promise<DefFolder> }>();
  const listeners = new Set<(scope: string) => void>();
  const placeOf = (scope: string): DefPlace | undefined => (scope === "global" ? g : d.project(scope));
  const read = (scope: string): Promise<DefFolder> => {
    const hit = cache.get(scope);
    if (hit && now() - hit.at < cacheMs) return hit.v;
    const place = placeOf(scope);
    const v = place ? place.read().catch(() => ({ defs: [], broken: [], truncated: false })) : Promise.resolve({ defs: [], broken: [], truncated: false });
    cache.set(scope, { at: now(), v });
    return v;
  };
  const changed = (scope: string) => { cache.delete(scope); for (const f of listeners) { try { f(scope); } catch {} } };
  return {
    /** One place's definitions ("global" or a project id). */
    read: (scope: string, fresh = false): Promise<DefFolder> => { if (fresh) cache.delete(scope); return read(scope); },
    /** A project's effective definitions: its own, then the global ones it does not shadow (no project: the global ones). */
    async effective(projectId: string | undefined): Promise<FoundDef[]> {
      const glob = (await read("global")).defs;
      const own = projectId ? (await read(projectId)).defs : [];
      const names = new Set(own.map((x) => x.name));
      return [...own.map((x) => ({ ...x, scope: "project" as const })), ...glob.filter((x) => !names.has(x.name)).map((x) => ({ ...x, scope: "global" as const }))];
    },
    async save(scope: string, def: unknown, was?: string): Promise<AgentDef> {
      const place = placeOf(scope);
      if (!place) throw refuse(AgentDefError, "no_such_project", "no such project", { status: 404 });
      const x = checkDef(def);
      const have = (await place.read()).defs;
      if (x.name !== was && have.some((h) => h.name === x.name)) throw refuse(AgentDefError, "agent_def_exists", `an agent named ${x.name} exists already`, { status: 409, params: { name: x.name } });
      await place.write(x);
      if (was && was !== x.name && LINK_NAME.test(was)) await place.remove(was);
      changed(scope);
      return x;
    },
    async remove(scope: string, name: string): Promise<boolean> {
      const place = placeOf(scope);
      if (!place) throw refuse(AgentDefError, "no_such_project", "no such project", { status: 404 });
      if (!LINK_NAME.test(name)) throw bad("name", "no such agent");
      const gone = await place.remove(name);
      changed(scope);
      return gone;
    },
    /** A place changed (saved or removed here): `fn(scope)`. */
    onChange(fn: (scope: string) => void): () => void { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
export type AgentDefs = ReturnType<typeof createAgentDefs>;

// ---- a call's use of a definition (subagent spawn / team start) ----

/** What a call may give besides the definition's name (the tools' arguments). */
export type DefOverrides = { model?: unknown; thinking?: unknown; toolset?: unknown; instructions?: unknown; extraInstructions?: unknown };
/** What a definition makes of a call: the model / thinking / toolset to ask for, the instructions, what was replaced. */
export type DefApplied = { model?: string; thinking?: string; toolset?: "all" | "read-only"; instructions: string; over: string[] } | { refuse: string };

/**
 * The call's values over the definition's (a locked field the call tries to change: refused, saying which). `use`: who
 * starts it. extraInstructions is added after the instructions, whatever is locked.
 */
export function applyDef(def: FoundDef, use: DefUse, o: DefOverrides): DefApplied {
  if (!def.use.includes(use)) return { refuse: `The agent definition ${def.name} is not for ${use === "subagent" ? "subagents" : "team members"}: it says use ${def.use.join(", ")}.` };
  const over: string[] = [];
  const locked = (k: DefLock) => def.lock.includes(k);
  const pick = (k: "model" | "thinking", given: unknown): string | undefined | { refuse: string } => {
    const g = typeof given === "string" ? given.trim() : undefined;
    if (g === undefined || g === "") return def[k];
    if (g === (def[k] ?? "")) return g;
    if (locked(k)) return { refuse: `The agent definition ${def.name} locks ${k}${def[k] ? ` (${def[k]})` : " (the caller's)"}: leave ${k} out.` };
    over.push(k);
    return g;
  };
  const model = pick("model", o.model);
  if (typeof model === "object") return model;
  const thinking = pick("thinking", o.thinking);
  if (typeof thinking === "object") return thinking;
  const has = def.toolset === "read-only" ? "read-only" : "all";
  let toolset: "all" | "read-only" = has;
  if (o.toolset !== undefined) {
    if (o.toolset !== "all" && o.toolset !== "read-only") return { refuse: "toolset is all or read-only." };
    if (o.toolset !== has) {
      if (locked("toolset")) return { refuse: `The agent definition ${def.name} locks toolset (${has}): leave toolset out.` };
      toolset = o.toolset;
      over.push("toolset");
    }
  }
  let instructions = def.instructions;
  if (o.instructions !== undefined) {
    if (typeof o.instructions !== "string") return { refuse: "instructions is text." };
    if (o.instructions.trim() !== def.instructions.trim()) {
      if (locked("instructions")) return { refuse: `The agent definition ${def.name} locks its instructions: leave instructions out (extraInstructions adds to them).` };
      instructions = o.instructions.trim();
      over.push("instructions");
    }
  }
  if (o.extraInstructions !== undefined) {
    if (typeof o.extraInstructions !== "string") return { refuse: "extraInstructions is text." };
    if (o.extraInstructions.trim()) { instructions = instructions ? `${instructions}\n\n${o.extraInstructions.trim()}` : o.extraInstructions.trim(); over.push("extraInstructions"); }
  }
  if (instructions.length > DEF_LIMITS.instructions * 2) return { refuse: `The instructions are longer than ${DEF_LIMITS.instructions * 2} characters; send less.` };
  return { ...(model ? { model } : {}), ...(thinking ? { thinking } : {}), toolset, instructions, over };
}

/**
 * The definition a call names (Stage 5.5b, review S7: the subagent tool's spawn and the team tool's start had copies):
 * `args.agent` among project `pid`'s definitions, the call's values over its (applyDef). undefined: the call names none
 * (no `agent`). A refusal when there is no such definition names the user's ones for `use`.
 */
export async function resolveDef(defs: ((projectId: string) => Promise<FoundDef[]>) | undefined, pid: string, args: any, use: DefUse): Promise<{ def: FoundDef; applied: Exclude<DefApplied, { refuse: string }> } | { refuse: string } | undefined> {
  if (args?.agent === undefined) return undefined;
  const want = typeof args.agent === "string" ? args.agent.trim() : "";
  const found = defs ? await defs(pid).catch(() => [] as FoundDef[]) : [];
  const def = found.find((d) => d.name === want);
  if (!def) {
    const who = use === "subagent" ? "subagents" : "team members";
    const names = found.filter((d) => d.use.includes(use)).map((d) => d.name);
    return { refuse: `No agent definition named ${want.slice(0, 60) || "(none)"}${names.length ? `: the user's for ${who} are ${names.join(", ")}` : `: the user has none for ${who}`}.` };
  }
  const applied = applyDef(def, use, { model: args.model, thinking: args.thinking, toolset: args.toolset, instructions: args.instructions, extraInstructions: args.extraInstructions });
  return "refuse" in applied ? applied : { def, applied };
}

/** A started child's instructions: piayn's own line about who it is, then the definition's (or the call's). */
export const withDefInstructions = (base: string, def: string) => (def.trim() ? `${base}\n\n${def.trim()}` : base);

/**
 * The prompt section naming the definitions a session may start (none: no section, the prompt bytes stay). Since Stage
 * 5.3i (D281) it is also where the tools' agent, instructions and extraInstructions parameters are explained (their
 * descriptions only say which action takes them): only a session with definitions needs it.
 */
export function defsSection(defs: readonly FoundDef[], o: { subagents: boolean; teams: boolean }): string | undefined {
  const usable = defs.filter((x) => (o.subagents && x.use.includes("subagent")) || (o.teams && x.use.includes("team")));
  if (!usable.length) return undefined;
  const how = [o.subagents ? "subagent spawn" : "", o.teams ? "team start" : ""].filter(Boolean).join(" or ");
  const lines = usable.map((x) => {
    const notes = [
      o.subagents && o.teams ? (x.use.length === 2 ? "" : x.use[0] === "subagent" ? "subagent only" : "team member only") : "",
      x.toolset === "read-only" ? "read-only" : "",
      x.lock.length ? `locks ${x.lock.join(", ")}` : "",
    ].filter(Boolean);
    return `- ${x.name}${notes.length ? ` (${notes.join("; ")})` : ""}: ${x.description}`;
  });
  return `Agent definitions the user made (start one with ${how} and agent: its name, which also names the new one unless you pass name; it gets the definition's instructions, model, thinking and toolset, and your message as its brief, which it still needs in full). In the call, model, thinking, toolset and instructions replace the definition's and extraInstructions adds to its instructions, except what it locks. Prefer a definition that fits the work over a bare start:\n${lines.join("\n")}`;
}
