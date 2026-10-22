/**
 * Import (Stage 3.7b, docs/mcp-design.md §2.8, U5): pasted text -> server candidates. The only input is the text the
 * person pasted: no path is taken and no file is read (a project's own MCP config files are never read by any code).
 *
 * Accepted: the `mcpServers` JSON of Claude Desktop, Cursor and Claude Code (type stdio | http | streamable-http |
 * sse), VS Code's `{servers, inputs}` (a `${input:x}` value needs a value), one server object, one command line.
 * Two steps (POST /api/mcp/import): apply:false answers the candidates without any secret value (names, whether each
 * env / header entry is secret and has a value, versionNeeded, issues, warnings); apply:true parses the same text again
 * and builds the picked ones (src/features/mcp.ts creates them disabled and unapproved).
 * Nothing here logs the text.
 */
import { dockerFixedEnv, envMustBePlain, envReserved, ENV_NAME, McpRefused, refuse } from "./config.ts";
import { parseLaunch, shellSyntax } from "./launch.ts";
import { MCP_LIMITS, MCP_NAME, MCP_NAME_MAX, type LaunchSpec, type McpErrorCode } from "./types.ts";
import { maskAll, maskSecrets } from "../mask.ts";

export type ImportIssue = { code: McpErrorCode | "secret_in_args"; params?: Record<string, unknown> };
/** One server found in the text. `env` / `headers` values stay server-side (never answered by apply:false). */
export type ImportCandidate = {
  name: string;
  transport: "stdio" | "http";
  launch?: LaunchSpec;
  env: { name: string; secret: boolean; value: string | null }[];
  url?: string;
  bearer?: string | null;
  headers: { name: string; value: string | null }[];
  versionNeeded: boolean;
  /** Blocking: the candidate is not created. */
  issues: ImportIssue[];
  warnings: string[];
};
/** What apply:false answers for a candidate: no value of any kind. */
export type ImportPreview = {
  name: string; transport: "stdio" | "http";
  launch?: { kind: LaunchSpec["kind"]; display: string; package: string | null; version: string | null; image: string | null };
  origin?: string;
  env: { name: string; secret: boolean; set: boolean }[];
  headers: { name: string; set: boolean }[];
  bearer?: { set: boolean };
  versionNeeded: boolean; issues: ImportIssue[]; warnings: string[];
};

/** A placeholder a README leaves for the person: <YOUR_TOKEN>, YOUR_API_KEY, ${input:x}, "...". */
const PLACEHOLDER = /^(<[^<>]{1,80}>|\$\{input:[^}]{1,80}\}|your[_-][a-z0-9_-]{1,60}|xxx+|\.\.\.|changeme)$/i;
/** Env names that hold credentials (made secret entries on import). */
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|AUTH|CREDENTIAL|PRIVATE|COOKIE|SESSION|DSN|_URI|_URL)$/i;

/** A config key -> a server name (lower case, "-" between words, at most 20 characters), or "" when none can be made. */
export function nameOf(key: string): string {
  let n = key.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-{2,}/g, "-");
  if (n && !/^[a-z]/.test(n)) n = `m-${n}`;
  n = n.slice(0, MCP_NAME_MAX).replace(/-+$/, "");
  return MCP_NAME.test(n) ? n : "";
}

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
const issueOf = (e: unknown): ImportIssue => e instanceof McpRefused ? { code: e.code, ...(e.params ? { params: e.params } : {}) } : { code: "bad_mcp", params: { field: "server" } };

/** An env value from the text: a secret entry when its name or value looks like a credential, or it is a placeholder. */
function envEntry(name: string, raw: string | null, scope: "global" | "project", issues: ImportIssue[], warnings: Set<string>) {
  if (!ENV_NAME.test(name)) { issues.push({ code: "bad_mcp", params: { field: `env.${name.slice(0, 64)}` } }); return null; }
  if (envReserved(name)) { issues.push({ code: "mcp_env_reserved", params: { name } }); return null; }
  const value = raw === null || PLACEHOLDER.test(raw.trim()) || !raw.trim() ? null : raw;
  if (envMustBePlain(name)) {
    if (value === null) { issues.push({ code: "mcp_needs_value", params: { names: [name] } }); return null; }
    if (shellSyntax(value)) warnings.add("shell_syntax");
    if (scope === "global" && value.includes("${project}")) issues.push({ code: "mcp_project_only" });
    return { name, secret: false, value };
  }
  const secret = value === null || SECRET_NAME.test(name) || maskSecrets(value).text !== value;
  if (!secret) {
    if (shellSyntax(value!)) warnings.add("shell_syntax");
    if (scope === "global" && value!.includes("${project}")) issues.push({ code: "mcp_project_only" });
  }
  return secret ? { name, secret: true, value: value === null ? null : value.trim() } : { name, secret: false, value: value! };
}

/**
 * One env word of a command line as import classifies it (POST /api/mcp's stdio.line uses it too): a secret entry when
 * its name or value looks like a credential (value kept, server-side only), or with no value when it is a placeholder;
 * else a plain one. Throws the first issue as a refusal (a reserved name, a must-be-plain name without a value, ...).
 */
export function classifyEnv(name: string, raw: string | null, scope: "global" | "project"): { name: string; secret: boolean; value: string | null } {
  const issues: ImportIssue[] = [];
  const x = envEntry(name, raw, scope, issues, new Set());
  const first = issues[0];
  if (first) throw refuse(first.code as McpErrorCode, `env ${name.slice(0, 64)}: cannot be set this way`, first.params);
  return x!;
}

/** One server object ({command, args, env} or {type, url, headers}) -> a candidate. */
function fromObject(key: string, o: Record<string, any>, scope: "global" | "project"): ImportCandidate {
  const issues: ImportIssue[] = [], warnings = new Set<string>();
  const name = nameOf(key);
  if (!name) issues.push({ code: "mcp_bad_name", params: { max: MCP_NAME_MAX } });
  const type = typeof o.type === "string" ? o.type.toLowerCase() : undefined;
  const isHttp = typeof o.url === "string" || type === "http" || type === "streamable-http" || type === "sse";
  if (isHttp) {
    if (type === "sse") warnings.add("legacy_sse"); // tried as Streamable HTTP (legacy SSE is not in the first phase)
    const headers: ImportCandidate["headers"] = [];
    let bearer: string | null | undefined;
    if (isObj(o.headers)) {
      for (const [h, v] of Object.entries(o.headers)) {
        const val = typeof v === "string" && v.trim() && !PLACEHOLDER.test(v.trim()) ? v.trim() : null;
        if (/^authorization$/i.test(h)) {
          const m = val ? /^Bearer\s+(\S+)$/i.exec(val) : null;
          if (m && !PLACEHOLDER.test(m[1]!)) { bearer = m[1]!; continue; }
          if (!val || /^Bearer\s+/i.test(String(v))) { bearer = null; continue; }
        }
        headers.push({ name: h, value: val });
      }
    }
    if (typeof o.url !== "string" || !o.url) issues.push({ code: "mcp_bad_url" });
    return { name, transport: "http", env: [], url: typeof o.url === "string" ? o.url : undefined, ...(bearer !== undefined ? { bearer } : {}), headers, versionNeeded: false, issues, warnings: [...warnings] };
  }
  if (typeof o.command !== "string" || !o.command) {
    issues.push({ code: "mcp_bad_command" });
    return { name, transport: "stdio", env: [], headers: [], versionNeeded: false, issues, warnings: [...warnings] };
  }
  const args = Array.isArray(o.args) ? o.args.filter((a: unknown) => typeof a === "string") : [];
  if (Array.isArray(o.args) && args.length !== o.args.length) issues.push({ code: "mcp_bad_args", params: { max: MCP_LIMITS.args } });
  // a command with spaces and no args is a whole line (some READMEs put it there)
  const words = /\s/.test(o.command.trim()) && !args.length ? o.command : [o.command, ...args];
  return fromLaunch(name, words, isObj(o.env) ? o.env : {}, scope, issues, warnings);
}

function fromLaunch(name: string, words: string | string[], envObj: Record<string, unknown>, scope: "global" | "project", issues: ImportIssue[], warnings: Set<string>): ImportCandidate {
  const env: ImportCandidate["env"] = [];
  let launch: LaunchSpec | undefined, versionNeeded = false;
  try {
    const p = parseLaunch(words);
    launch = p.launch;
    versionNeeded = p.versionNeeded;
    for (const w of p.warnings) warnings.add(w);
    for (const e of p.env) { const x = envEntry(e.name, e.value, scope, issues, warnings); if (x && !env.some((y) => y.name === x.name)) env.push(x); }
  } catch (e) { issues.push(issueOf(e)); }
  for (const [k, v] of Object.entries(envObj)) {
    if (env.some((y) => y.name === k)) continue;
    const x = envEntry(k, typeof v === "string" ? v : v == null ? null : String(v), scope, issues, warnings);
    if (x) env.push(x);
  }
  if (env.length > MCP_LIMITS.env) issues.push({ code: "mcp_bad_env", params: { max: MCP_LIMITS.env } });
  // (Stage 3.7j) docker's own variables are piayn's (config.ts dockerFixedEnv: the save refuses them too)
  if (launch?.kind === "docker") for (const e of env) if (dockerFixedEnv(e.name)) issues.push({ code: "bad_mcp", params: { field: `env.${e.name}` } });
  if (launch) {
    const tokens = launch.kind === "docker" ? [...launch.flags, ...launch.args] : launch.kind === "pypi" ? [...launch.args, ...launch.with] : launch.args;
    const values = env.filter((e) => e.secret && e.value && e.value.length >= 4).map((e) => e.value!);
    const i = tokens.findIndex((t) => maskSecrets(t).text !== t || values.some((v) => t.includes(v)));
    if (i >= 0) issues.push({ code: "secret_in_args", params: { index: i } });
    if (scope === "global" && tokens.some((t) => t.includes("${project}"))) issues.push({ code: "mcp_project_only" });
    if (tokens.length > MCP_LIMITS.args || tokens.some((t) => t.length > MCP_LIMITS.argChars)) issues.push({ code: "mcp_bad_args", params: { max: MCP_LIMITS.args } });
  }
  return { name, transport: "stdio", ...(launch ? { launch } : {}), env, headers: [], versionNeeded, issues, warnings: [...warnings] };
}

/**
 * The servers in `text` (at most MCP_LIMITS.importServers; the text at most MCP_LIMITS.importTextBytes, 413 too_large
 * past it). 400 mcp_import_empty when nothing is found; a JSON text that is not one of the shapes, likewise.
 */
export function parseImport(text: unknown, scope: "global" | "project"): ImportCandidate[] {
  if (typeof text !== "string" || !text.trim()) throw refuse("mcp_import_empty", "paste a server's config or command line");
  if (Buffer.byteLength(text) > MCP_LIMITS.importTextBytes) throw refuse("too_large", `at most ${MCP_LIMITS.importTextBytes} bytes`);
  const t = text.trim();
  let out: ImportCandidate[] = [];
  if (t.startsWith("{")) {
    let j: any;
    try { j = JSON.parse(t); } catch { throw refuse("mcp_import_empty", "the text is not JSON (paste the whole config) nor a command line"); }
    if (!isObj(j)) throw refuse("mcp_import_empty", "no server in the text");
    const map = isObj(j.mcpServers) ? j.mcpServers : isObj(j.servers) ? j.servers : null;
    if (map) {
      out = Object.entries(map).map(([k, v]) => (isObj(v) ? fromObject(k, v, scope) : { name: nameOf(k), transport: "stdio" as const, env: [], headers: [], versionNeeded: false, issues: [{ code: "bad_mcp" as const, params: { field: "server" } }], warnings: [] }));
    } else if (typeof j.command === "string" || typeof j.url === "string") {
      const key = typeof j.name === "string" ? j.name : defaultName(j);
      out = [fromObject(key, j, scope)];
    } else throw refuse("mcp_import_empty", "no server in the text (mcpServers, servers, or one server object)");
  } else {
    out = [fromLaunch(nameOf(defaultName({ line: t })) || "server", t, {}, scope, [], new Set<string>())];
  }
  if (!out.length) throw refuse("mcp_import_empty", "no server in the text");
  if (out.length > MCP_LIMITS.importServers) throw refuse("mcp_too_many", `at most ${MCP_LIMITS.importServers} servers at a time`, { max: MCP_LIMITS.importServers });
  return out;
}

/** A name for a server the text does not name: the package or image's last part, the command's file name, the host. */
function defaultName(o: { line?: string; command?: string; args?: unknown; url?: string }): string {
  try {
    if (o.url) return new URL(o.url).hostname.split(".")[0] ?? "server";
    const p = parseLaunch(o.line ?? [o.command!, ...(Array.isArray(o.args) ? o.args.filter((a) => typeof a === "string") : [])]).launch;
    const last = (s: string) => s.split("/").pop() ?? s;
    if (p.kind === "npm") return last(p.package).replace(/^(mcp-server-|server-)/, "").replace(/(-mcp-server|-mcp)$/, "") || "server";
    if (p.kind === "pypi") return p.package.replace(/^(mcp-server-)/, "").replace(/(-mcp-server|-mcp)$/, "") || "server";
    if (p.kind === "docker") return last(p.image).replace(/(-mcp-server|-mcp)$/, "") || "server";
    return last(p.args.find((a) => a.startsWith("/")) ?? p.command).replace(/\.[a-z]+$/, "") || "server";
  } catch { return "server"; }
}

/** The display of a launch (no secret: args are checked before a save, env values never shown). */
export function launchDisplay(l: LaunchSpec): string {
  const q = (s: string) => (/^[A-Za-z0-9_@%+=:,./${}-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
  const words = l.kind === "npm" ? ["npx", ...(l.bin ? ["-p", `${l.package}@${l.version || "?"}`, l.bin] : [`${l.package}@${l.version || "?"}`]), ...l.args]
    : l.kind === "pypi" ? ["uvx", ...(l.python ? ["--python", l.python] : []), ...l.with.flatMap((w) => ["--with", w]), ...(l.bin ? ["--from", `${l.package}==${l.version || "?"}`, l.bin] : [`${l.package}@${l.version || "?"}`]), ...l.args]
    : l.kind === "docker" ? ["docker", "run", ...l.flags, `${l.image}:${l.tag}${l.digest ? `@${l.digest}` : ""}`, ...l.args]
    : [l.command, ...l.args];
  return words.map(q).join(" ");
}

/** A candidate as apply:false answers it: names and flags, never a value. */
export function previewOf(c: ImportCandidate): ImportPreview {
  // an argument that holds a secret (a blocking issue) is not shown either: the values of the text's secret entries and
  // anything that looks like a key are cut out of the display
  const values = [...c.env.filter((e) => e.secret && e.value).map((e) => e.value!), ...c.headers.map((h) => h.value ?? ""), c.bearer ?? ""].filter((v) => v.length >= 4);
  const display = (l: LaunchSpec) => maskAll(values.reduce((d, v) => d.split(v).join("[REDACTED]"), launchDisplay(l)));
  return {
    name: c.name, transport: c.transport,
    ...(c.launch ? { launch: { kind: c.launch.kind, display: display(c.launch), package: c.launch.kind === "npm" || c.launch.kind === "pypi" ? c.launch.package : null, version: c.launch.kind === "npm" || c.launch.kind === "pypi" ? c.launch.version || null : null, image: c.launch.kind === "docker" ? c.launch.image : null } } : {}),
    ...(c.url ? { origin: (() => { try { return new URL(c.url!).origin; } catch { return undefined; } })() } : {}),
    env: c.env.map((e) => ({ name: e.name, secret: e.secret, set: e.value !== null })),
    headers: c.headers.map((h) => ({ name: h.name, set: h.value !== null })),
    ...(c.bearer !== undefined ? { bearer: { set: c.bearer !== null } } : {}),
    versionNeeded: c.versionNeeded, issues: c.issues, warnings: c.warnings,
  };
}
