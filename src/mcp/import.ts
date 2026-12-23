/**
 * Import (Stage 3.7b, docs/mcp-design.md §2.8, U5): pasted text -> server candidates. The only input is the text the
 * person pasted: no path is taken and no file is read (a project's own MCP config files are never read by any code).
 *
 * Accepted: the `mcpServers` JSON of Claude Desktop, Cursor and Claude Code (type stdio | http | streamable-http |
 * sse), VS Code's `{servers, inputs}` (a `${input:x}` value needs a value), one server object, one command line.
 * Stage 3.7r: also a remote server's address alone (`https://host/mcp`: an HTTP candidate named from the host), a
 * README's `"name": {...}` fragment without its outer braces, Windsurf's `serverUrl` / Gemini's `httpUrl` for `url`,
 * and another client's install line (`claude mcp add [opts] <name> <url | command...>`, `claude mcp add-json <name>
 * '<json>'`, `code --add-mcp '<json>'`; any other such line is the blocking issue client_install_line, never a host
 * command).
 * Two steps (POST /api/mcp/import): apply:false answers the candidates without any secret value (names, whether each
 * env / header entry is secret and has a value, unpinned, issues, warnings); apply:true parses the same text again
 * and builds the picked ones (src/features/mcp.ts creates them disabled and unapproved).
 * Nothing here logs the text.
 */
import { dockerFixedEnv, envMustBePlain, envReserved, ENV_NAME, McpRefused, npmSpecOf, PEP440_EXACT, pypiSpecOf } from "./config.ts";
import { refuse } from "../refusal.ts";
import { clientInstallLine, parseLaunch, shellSyntax, splitLine } from "./launch.ts";
import { MCP_LIMITS, MCP_NAME, MCP_NAME_MAX, type LaunchSpec, type McpErrorCode } from "./types.ts";
import { maskAll, maskSecrets } from "../mask.ts";

/**
 * Import's own issue codes (secret_in_args; client_install_line, Stage 3.7r): no route answers them — a candidate's
 * issue, the page shows mcp_<code>'s text (web/lib/mcp-first.ts). A table so they are made one way (Stage 11.8j, D590).
 */
export const MCP_IMPORT_ERRORS = { secret_in_args: {}, client_install_line: {} } as const;
/** An issue: an MCP error code, or one of import's own. */
export type ImportIssue = { code: McpErrorCode | keyof typeof MCP_IMPORT_ERRORS; params?: Record<string, unknown> };
/** One server found in the text. `env` / `headers` values stay server-side (never answered by apply:false). */
export type ImportCandidate = {
  name: string;
  transport: "stdio" | "http";
  launch?: LaunchSpec;
  env: { name: string; secret: boolean; value: string | null }[];
  url?: string;
  bearer?: string | null;
  headers: { name: string; value: string | null }[];
  /** (Stage 10.4c, D500) An npm / PyPI launch without an exact version: it runs as written (no install). */
  unpinned: boolean;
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
  unpinned: boolean; issues: ImportIssue[]; warnings: string[];
};

/** A placeholder a README leaves for the person: <YOUR_TOKEN>, YOUR_API_KEY, ${input:x}, "...". */
const PLACEHOLDER = /^(<[^<>]{1,80}>|\$\{input:[^}]{1,80}\}|your[_-][a-z0-9_-]{1,60}|xxx+|\.\.\.|changeme)$/i;
/**
 * A value that looks like a key whatever its name (the browser's mcpPastedSecrets TOKEN_LIKE, public/lib.d/mcp.js; Stage
 * 3.7r: a value is classified the same whether the browser moved it out of the paste or not).
 */
const TOKEN_LIKE = /^(sk-|sk_|rk_|pk_live|ghp_|gho_|ghs_|ghu_|github_pat_|glpat-|xox[abpr]-|AKIA|AIza|ya29\.|eyJ)[A-Za-z0-9._-]{8,}/;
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
const issueOf = (e: unknown): ImportIssue => {
  if (!(e instanceof McpRefused)) return { code: "bad_mcp", params: { field: "server" } };
  // (Stage 3.7r) a launch that installs into another client (launch.ts installLineClient): import's own blocking issue
  if (e.params?.clientInstall === true) return { code: "client_install_line", params: { client: e.params.client } };
  return { code: e.code, ...(e.params ? { params: e.params } : {}) };
};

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
  const secret = value === null || SECRET_NAME.test(name) || TOKEN_LIKE.test(value.trim()) || maskSecrets(value).text !== value;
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
  if (first) throw refuse(McpRefused, first.code as McpErrorCode, `env ${name.slice(0, 64)}: cannot be set this way`, { params: first.params });
  return x!;
}

/** A server object's address: `url`, Windsurf's `serverUrl` or Gemini CLI's `httpUrl` (Stage 3.7r). */
const urlOf = (o: Record<string, any>): string | undefined =>
  typeof o.url === "string" ? o.url : typeof o.serverUrl === "string" ? o.serverUrl : typeof o.httpUrl === "string" ? o.httpUrl : undefined;

/** One server object ({command, args, env} or {type, url, headers}) -> a candidate. */
function fromObject(key: string, o: Record<string, any>, scope: "global" | "project"): ImportCandidate {
  const issues: ImportIssue[] = [], warnings = new Set<string>();
  const name = nameOf(key);
  if (!name) issues.push({ code: "mcp_bad_name", params: { max: MCP_NAME_MAX } });
  const type = typeof o.type === "string" ? o.type.toLowerCase() : undefined;
  const url = urlOf(o);
  const isHttp = url !== undefined || type === "http" || type === "streamable-http" || type === "sse";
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
          if (!val || /^Bearer(\s|$)/i.test(String(v).trim())) { bearer = null; continue; }
        }
        headers.push({ name: h, value: val });
      }
    }
    if (!url) issues.push({ code: "mcp_bad_url" });
    return { name, transport: "http", env: [], url: url || undefined, ...(bearer !== undefined ? { bearer } : {}), headers, unpinned: false, issues, warnings: [...warnings] };
  }
  if (typeof o.command !== "string" || !o.command) {
    issues.push({ code: "mcp_bad_command" });
    return { name, transport: "stdio", env: [], headers: [], unpinned: false, issues, warnings: [...warnings] };
  }
  const args = Array.isArray(o.args) ? o.args.filter((a: unknown) => typeof a === "string") : [];
  if (Array.isArray(o.args) && args.length !== o.args.length) issues.push({ code: "mcp_bad_args", params: { max: MCP_LIMITS.args } });
  // a command with spaces and no args is a whole line (some READMEs put it there)
  const words = /\s/.test(o.command.trim()) && !args.length ? o.command : [o.command, ...args];
  return fromLaunch(name, words, isObj(o.env) ? o.env : {}, scope, issues, warnings);
}

function fromLaunch(name: string, words: string | string[], envObj: Record<string, unknown>, scope: "global" | "project", issues: ImportIssue[], warnings: Set<string>): ImportCandidate {
  const env: ImportCandidate["env"] = [];
  let launch: LaunchSpec | undefined, unpinned = false;
  try {
    const p = parseLaunch(words);
    launch = p.launch;
    unpinned = p.unpinned;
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
  return { name, transport: "stdio", ...(launch ? { launch } : {}), env, headers: [], unpinned, issues, warnings: [...warnings] };
}

/**
 * The servers in `text` (at most MCP_LIMITS.importServers; the text at most MCP_LIMITS.importTextBytes, 413 too_large
 * past it). 400 mcp_import_empty when nothing is found; a JSON text that is not one of the shapes, likewise.
 */
export function parseImport(text: unknown, scope: "global" | "project"): ImportCandidate[] {
  if (typeof text !== "string" || !text.trim()) throw refuse(McpRefused, "mcp_import_empty", "paste a server's config or command line");
  if (Buffer.byteLength(text) > MCP_LIMITS.importTextBytes) throw refuse(McpRefused, "too_large", `at most ${MCP_LIMITS.importTextBytes} bytes`);
  const t = text.trim();
  let out: ImportCandidate[] = [];
  if (t.startsWith("{")) {
    let j: any;
    try { j = JSON.parse(t); } catch { throw refuse(McpRefused, "mcp_import_empty", "the text is not JSON (paste the whole config) nor a command line"); }
    out = fromJson(j, scope);
  } else {
    // (Stage 3.7r) a README's `"name": {...}` (or `"mcpServers": {...}`) without the outer braces: read as the object
    // it is part of; not that, a command line as before
    const frag = t.startsWith('"') ? fragment(t) : undefined;
    out = frag ? fromJson(frag, scope) : HTTP_LINE.test(t) && urlOk(t) ? [fromObject(defaultName({ url: t }), { url: t }, scope)] : fromLine(t, scope);
  }
  if (!out.length) throw refuse(McpRefused, "mcp_import_empty", "no server in the text");
  if (out.length > MCP_LIMITS.importServers) throw refuse(McpRefused, "mcp_too_many", `at most ${MCP_LIMITS.importServers} servers at a time`, { params: { max: MCP_LIMITS.importServers } });
  return out;
}

/** Parsed JSON -> candidates: the mcpServers / servers map, or one server object (a command, or an address). */
function fromJson(j: unknown, scope: "global" | "project"): ImportCandidate[] {
  if (!isObj(j)) throw refuse(McpRefused, "mcp_import_empty", "no server in the text");
  const map = isObj(j.mcpServers) ? j.mcpServers : isObj(j.servers) ? j.servers : null;
  if (map) {
    return Object.entries(map).map(([k, v]) => (isObj(v) ? fromObject(k, v, scope) : { name: nameOf(k), transport: "stdio" as const, env: [], headers: [], unpinned: false, issues: [{ code: "bad_mcp" as const, params: { field: "server" } }], warnings: [] }));
  }
  if (typeof j.command === "string" || urlOf(j) !== undefined) {
    const key = typeof j.name === "string" ? j.name : defaultName({ ...j, url: urlOf(j) });
    return [fromObject(key, j, scope)];
  }
  // (Stage 3.7r) a fragment's servers (`"a": {...}, "b": {...}` read as one object): each value a server object
  const servers = Object.entries(j).filter(([, v]) => isObj(v) && (typeof v.command === "string" || urlOf(v) !== undefined));
  if (servers.length && servers.length === Object.keys(j).length) return servers.map(([k, v]) => fromObject(k, v as Record<string, any>, scope));
  throw refuse(McpRefused, "mcp_import_empty", "no server in the text (mcpServers, servers, or one server object)");
}
/** `"name": {...}` (a trailing comma allowed) as the object `{"name": {...}}`; undefined when it is not JSON that way. */
function fragment(t: string): Record<string, any> | undefined {
  try {
    const j = JSON.parse(`{${t.replace(/,\s*$/, "")}}`);
    return isObj(j) ? j : undefined;
  } catch { return undefined; }
}
/** A remote server's address alone on the line (Stage 3.7r). */
const HTTP_LINE = /^https?:\/\/\S+$/i;
const urlOk = (t: string) => { try { new URL(t); return true; } catch { return false; } };

/**
 * One command line -> one candidate (Stage 3.7r: another MCP client's install line is read for the server it adds:
 * `claude|gemini|codex mcp add [opts] <name> <url | command...>`, `claude mcp add-json <name> '<json>'`, `code
 * --add-mcp '<json>'`; any other line of those clients is the blocking issue client_install_line).
 */
function fromLine(t: string, scope: "global" | "project"): ImportCandidate[] {
  let words: string[] | undefined;
  try { words = splitLine(t); } catch {}
  if (words && clientInstallLine(words)) return [fromClientLine(words, scope)];
  return [fromLaunch(nameOf(defaultName({ line: t })) || "server", t, {}, scope, [], new Set<string>())];
}
/** Another client's install line (clientInstallLine) -> the server it adds, or a candidate with client_install_line. */
function fromClientLine(words: string[], scope: "global" | "project"): ImportCandidate {
  const base = words[0]!.split("/").pop()!;
  const blocked = (): ImportCandidate => ({ name: nameOf(base) || "server", transport: "stdio", env: [], headers: [], unpinned: false, issues: [{ code: "client_install_line", params: { client: base } }], warnings: [] });
  const json = (raw: string | undefined): Record<string, any> | undefined => {
    try { const j = JSON.parse(raw ?? ""); return isObj(j) ? j : undefined; } catch { return undefined; }
  };
  // code --add-mcp '{"name": ..., "command" | "url": ...}'
  if (base === "code" || base === "code-insiders" || base === "cursor") {
    const i = words.findIndex((w) => w === "--add-mcp" || w.startsWith("--add-mcp="));
    const j = i < 0 ? undefined : json(words[i]!.startsWith("--add-mcp=") ? words[i]!.slice(10) : words[i + 1]);
    if (!j || (typeof j.command !== "string" && urlOf(j) === undefined)) return blocked();
    return fromObject(typeof j.name === "string" ? j.name : defaultName({ ...j, url: urlOf(j) }), j, scope);
  }
  if (words[1] !== "mcp") return blocked();
  // claude mcp add-json <name> '<json>'
  if (words[2] === "add-json") {
    const rest = words.slice(3).filter((w) => !w.startsWith("-"));
    const j = json(rest[1]);
    if (!rest[0] || !j || (typeof j.command !== "string" && urlOf(j) === undefined)) return blocked();
    return fromObject(rest[0], j, scope);
  }
  if (words[2] !== "add") return blocked();
  // claude|gemini|codex mcp add [-s scope] [-t transport] [-e K=V]... [-H 'K: V']... <name> [--] <url | command...>
  const env: Record<string, string> = {}, headers: Record<string, string> = {};
  // (options may follow the address too: `... <name> <url> --header 'K: V'`; a command's words are its own)
  let name: string | undefined, transport: string | undefined, url: string | undefined, i = 3, sawDashes = false;
  for (; i < words.length; i++) {
    const w = words[i]!;
    if (w === "--") { if (url !== undefined) return blocked(); sawDashes = true; i++; break; }
    if (!w.startsWith("-")) {
      if (name === undefined) { name = w; continue; }
      if (url === undefined && HTTP_LINE.test(w) && urlOk(w)) { url = w; continue; }
      if (url !== undefined) return blocked();
      break;
    }
    const eq = w.indexOf("=");
    const flag = w.startsWith("--") && eq > 0 ? w.slice(0, eq) : w;
    const value = () => (w.startsWith("--") && eq > 0 ? w.slice(eq + 1) : words[++i]);
    if (flag === "-s" || flag === "--scope") { value(); continue; }
    if (flag === "-t" || flag === "--transport") { transport = value()?.toLowerCase(); continue; }
    if (flag === "-e" || flag === "--env") {
      const kv = value() ?? "", k = kv.indexOf("=");
      if (k <= 0) return blocked();
      env[kv.slice(0, k)] = kv.slice(k + 1);
      continue;
    }
    if (flag === "-H" || flag === "--header") {
      const hv = value() ?? "", k = hv.indexOf(":");
      if (k <= 0) return blocked();
      headers[hv.slice(0, k).trim()] = hv.slice(k + 1).trim();
      continue;
    }
    return blocked(); // an option this reader does not know: not guessed
  }
  let rest = words.slice(i);
  if (!name) return blocked();
  // (Stage 3.7r) with no `--`, the client's own options may follow the command (commander reads them anywhere): read
  // -e / -H / -s / -t there as the client's, never as the server's arguments (a key would land in a host argv)
  if (!sawDashes && url === undefined) {
    const kept: string[] = [];
    for (let k = 0; k < rest.length; k++) {
      const w = rest[k]!, eq = w.indexOf("=");
      const flag = w.startsWith("--") && eq > 0 ? w.slice(0, eq) : w;
      if (!CLIENT_OPTS.has(flag)) { kept.push(w); continue; }
      const v = w.startsWith("--") && eq > 0 ? w.slice(eq + 1) : rest[++k];
      if (v === undefined) return blocked();
      if (flag === "-e" || flag === "--env") { const e = v.indexOf("="); if (e <= 0) return blocked(); env[v.slice(0, e)] = v.slice(e + 1); }
      else if (flag === "-H" || flag === "--header") { const h = v.indexOf(":"); if (h <= 0) return blocked(); headers[v.slice(0, h).trim()] = v.slice(h + 1).trim(); }
      else if (flag === "-t" || flag === "--transport") transport = v.toLowerCase();
    }
    rest = kept;
  }
  if (url !== undefined) {
    if (rest.length || transport === "stdio") return blocked();
    return fromObject(name, { url, ...(transport === "sse" ? { type: "sse" } : {}), ...(Object.keys(headers).length ? { headers } : {}) }, scope);
  }
  if (!rest.length || transport === "http" || transport === "sse" || Object.keys(headers).length) return blocked();
  const issues: ImportIssue[] = [];
  const c = fromLaunch(nameOf(name), rest, env, scope, issues, new Set<string>());
  if (!nameOf(name)) c.issues.unshift({ code: "mcp_bad_name", params: { max: MCP_NAME_MAX } });
  return c;
}

/** `claude|gemini|codex mcp add` options that take a value (read after the command words too when no `--` came). */
const CLIENT_OPTS = new Set(["-e", "--env", "-H", "--header", "-s", "--scope", "-t", "--transport"]);

/** Leading host labels that name no service (mcp.example.com, api.example.com: the next label names it). */
const GENERIC_LABEL = new Set(["mcp", "api", "www", "server", "app"]);
/** A package or image part that names no service (`@playwright/mcp`, `acme/server`: the scope or owner names it). */
const GENERIC_PART = new Set(["", "mcp", "server", "mcp-server", "server-mcp"]);
/** A package's or image's name: its last part stripped of mcp words, or its scope / owner when that part is generic. */
function partName(full: string): string {
  const parts = full.split("/");
  const strip = (x: string) => x.replace(/^@/, "").replace(/^(mcp-server-|server-)/, "").replace(/(-mcp-server|-mcp)$/, "");
  const last = strip(parts.at(-1) ?? "");
  if (!GENERIC_PART.has(last)) return last;
  const owner = parts.length > 1 ? strip(parts.at(-2)!) : "";
  return owner && !GENERIC_PART.has(owner) ? owner : "server";
}
/** A name for a server the text does not name: the package or image's last part (or scope), the command's file name, the host. */
function defaultName(o: { line?: string; command?: string; args?: unknown; url?: string }): string {
  try {
    if (o.url) {
      // (Stage 3.7r) mcp.deepwiki.com -> deepwiki: generic leading labels go while more than two remain
      const labels = new URL(o.url).hostname.split(".").filter(Boolean);
      while (labels.length > 2 && GENERIC_LABEL.has(labels[0]!)) labels.shift();
      return labels[0] ?? "server";
    }
    const p = parseLaunch(o.line ?? [o.command!, ...(Array.isArray(o.args) ? o.args.filter((a) => typeof a === "string") : [])]).launch;
    const last = (s: string) => s.split("/").pop() ?? s;
    if (p.kind === "npm") return partName(p.package);
    if (p.kind === "pypi") return p.package.replace(/^(mcp-server-)/, "").replace(/(-mcp-server|-mcp)$/, "") || "server";
    if (p.kind === "docker") return partName(p.image);
    return last(p.args.find((a) => a.startsWith("/")) ?? p.command).replace(/\.[a-z]+$/, "") || "server";
  } catch { return "server"; }
}

/** The display of a launch (no secret: args are checked before a save, env values never shown). */
export function launchDisplay(l: LaunchSpec): string {
  const q = (s: string) => (/^[A-Za-z0-9_@%+=:,./${}-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
  // (Stage 10.4c, D500) the version as written: none shows the bare package (npx / uvx run the newest at every start)
  const words = l.kind === "npm" ? ["npx", ...(l.bin ? ["-p", npmSpecOf(l), l.bin] : [npmSpecOf(l)]), ...l.args]
    : l.kind === "pypi" ? ["uvx", ...(l.python ? ["--python", l.python] : []), ...l.with.flatMap((w) => ["--with", w]), ...(l.bin || (l.version && !PEP440_EXACT.test(l.version)) ? ["--from", pypiSpecOf(l), l.bin ?? l.package] : [l.version ? `${l.package}@${l.version}` : l.package]), ...l.args]
    : l.kind === "docker" ? ["docker", "run", ...l.flags, `${l.image}:${l.tag}${l.digest ? `@${l.digest}` : ""}`, ...l.args]
    : [l.command, ...l.args];
  return words.map(q).join(" ");
}

/** A candidate as apply:false answers it: names and flags, never a value. */
export function previewOf(c: ImportCandidate): ImportPreview {
  // an argument that holds a secret (a blocking issue) is not shown either: the values of the text's secret entries and
  // anything that looks like a key are cut out of the display
  const values = [...c.env.filter((e) => e.secret && e.value).map((e) => e.value!), ...c.headers.map((h) => h.value ?? ""), c.bearer ?? ""].filter((v) => v.length >= 4);
  const display = (l: LaunchSpec) => maskSecrets(maskAll(values.reduce((d, v) => d.split(v).join("[REDACTED]"), launchDisplay(l)))).text; // (whatever the masking switch says)
  return {
    name: c.name, transport: c.transport,
    ...(c.launch ? { launch: { kind: c.launch.kind, display: display(c.launch), package: c.launch.kind === "npm" || c.launch.kind === "pypi" ? c.launch.package : null, version: c.launch.kind === "npm" || c.launch.kind === "pypi" ? c.launch.version || null : null, image: c.launch.kind === "docker" ? c.launch.image : null } } : {}),
    ...(c.url ? { origin: (() => { try { return new URL(c.url!).origin; } catch { return undefined; } })() } : {}),
    env: c.env.map((e) => ({ name: e.name, secret: e.secret, set: e.value !== null })),
    headers: c.headers.map((h) => ({ name: h.name, set: h.value !== null })),
    ...(c.bearer !== undefined ? { bearer: { set: c.bearer !== null } } : {}),
    unpinned: c.unpinned, issues: c.issues, warnings: c.warnings,
  };
}
