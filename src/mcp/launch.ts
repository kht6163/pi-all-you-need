/**
 * Launch lines (Stage 3.7b, docs/mcp-design.md §2.8): the command a server's README gives, read into a LaunchSpec.
 * Resolution only: nothing here runs, installs or looks anything up on the network.
 *
 * splitLine splits on whitespace and reads quotes only ('...' literal, "..." with \" and \\, a backslash outside quotes
 * escapes the next character): no shell expansion. `$(`, a backtick, `|`, `;`, `&`, `<` and `>` outside quotes are
 * refused (mcp_shell_syntax); `$VAR`, `~` and `${PWD}` stay as they are and are reported as `shell_syntax` warnings
 * (piayn runs no shell; `${project}` is the one placeholder). Leading K=V words become env entries.
 *
 * parseLaunch knows four shapes:
 * - npm: `npx [-y|--yes|-q|--quiet] [-p X|--package X|--package=X] pkg[@ver] args...`, `bunx [--bun] [-p X] pkg[@ver] ...`,
 *   `pnpm dlx [--package=X] pkg[@ver] ...`. git, URL, file: and path specs are refused (mcp_unpinnable).
 * - pypi: `uvx|uv tool run [--from SPEC] [--with SPEC]... [--python V] cmd[@ver] args...`.
 * - docker: `docker run [flags] IMAGE[:tag][@digest] args...`, flags read with the table of flags that take a value; an
 *   unknown flag must be written `--flag=value`; `-t` is dropped from `-it`; `--name`, `-d`, `--detach` are refused;
 *   `-e K=V` becomes `-e K` plus env K. The flag tables are config.ts's (checkDockerFlags reads saved flags with them).
 * - command: an absolute path, a name on the PATH (made absolute when saved), `node|python3|bun /abs/script`.
 * (Stage 10.4c, D500) The version is kept as written: "" (none), exact (installed and pinned), or a tag / range (npm's
 * `latest`, `^1`; PyPI's `>=1,<2`, `==1.*`, `@latest` kept as `latest`) — `unpinned` then: no install, npx / uvx run the
 * spec at every start. A version that is no such word is refused (mcp_bad_command).
 */
import {
  NPM_EXACT, NPM_FILE_LIKE, NPM_NAME, npmVersionOk, PEP440_EXACT, PYPI_NAME, pypiVersionOk, PYPI_WITH, DOCKER_BOOL_FLAGS, DOCKER_DIGEST, DOCKER_IMAGE, DOCKER_TAG, DOCKER_VALUE_FLAGS, McpRefused,
} from "./config.ts";
import { refuse } from "../refusal.ts";
import { MCP_PROJECT_PLACEHOLDER, type LaunchSpec } from "./types.ts";

export type ParsedLaunch = {
  launch: LaunchSpec;
  /** K=V words before the command and docker `-e K=V` values (the caller decides plain or secret). */
  env: { name: string; value: string | null }[];
  /** (Stage 10.4c, D500) An npm / PyPI launch without an exact version: it runs as written at every start. */
  unpinned: boolean;
  /** Notes for the person: "shell_syntax" (a $VAR, ~ or ${PWD} piayn will not expand). */
  warnings: string[];
};

/** Splits one command line (quotes only, no expansion); refuses shell syntax outside quotes. */
export function splitLine(line: string): string[] {
  const s = line.trim();
  if (/[\r\n]/.test(s)) throw refuse(McpRefused, "mcp_shell_syntax", "one command on one line");
  const out: string[] = [];
  let cur = "", has = false, i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === "'") {
      const j = s.indexOf("'", i + 1);
      if (j < 0) throw refuse(McpRefused, "mcp_shell_syntax", "an unclosed quote");
      cur += s.slice(i + 1, j); has = true; i = j + 1; continue;
    }
    if (c === '"') {
      i++; has = true;
      for (;;) {
        if (i >= s.length) throw refuse(McpRefused, "mcp_shell_syntax", "an unclosed quote");
        const d = s[i]!;
        if (d === '"') { i++; break; }
        if (d === "\\" && (s[i + 1] === '"' || s[i + 1] === "\\")) { cur += s[i + 1]; i += 2; continue; }
        if (d === "`" || (d === "$" && s[i + 1] === "(")) throw refuse(McpRefused, "mcp_shell_syntax", "command substitution is not run (piayn runs no shell)");
        cur += d; i++;
      }
      continue;
    }
    if (c === "\\") { if (i + 1 < s.length) { cur += s[i + 1]; has = true; } i += 2; continue; }
    if (/\s/.test(c)) { if (has) { out.push(cur); cur = ""; has = false; } i++; continue; }
    if ("|;&<>`".includes(c) || (c === "$" && s[i + 1] === "(")) throw refuse(McpRefused, "mcp_shell_syntax", `${c === "$" ? "$(" : c} is shell syntax: piayn runs the command without a shell`);
    cur += c; has = true; i++;
  }
  if (has) out.push(cur);
  return out;
}

/** Words piayn does not expand (it runs no shell): a warning, not a refusal. ${project} is piayn's own placeholder. */
export function shellSyntax(word: string): boolean {
  const w = word.split(MCP_PROJECT_PLACEHOLDER).join("");
  return /\$[A-Za-z_{]/.test(w) || /^~(\/|$)/.test(w) || /[=:]~\//.test(w);
}

const SPEC_UNPINNABLE = /^(git\+|git:|github:|gitlab:|bitbucket:|https?:|file:|link:|workspace:|npm:|\.{0,2}\/|~)/i;
const notVersion = () => refuse(McpRefused, "mcp_bad_command", "not a version, a tag or a range (one word)");
/** pkg[@ver] (npm): the name and the version as written ("" for none). */
function npmSpec(spec: string): { name: string; version: string; needed: boolean } {
  if (SPEC_UNPINNABLE.test(spec)) throw refuse(McpRefused, "mcp_unpinnable", "only registry packages can be pinned (no git, URL, file or path spec)");
  const at = spec.startsWith("@") ? spec.indexOf("@", 1) : spec.indexOf("@");
  const name = at > 0 ? spec.slice(0, at) : spec;
  const ver = at > 0 ? spec.slice(at + 1) : "";
  if (!NPM_NAME.test(name)) throw refuse(McpRefused, "mcp_unpinnable", "not an npm package name (a GitHub user/repo or a path cannot be pinned)");
  // (Stage 10.4u, SR4 F1) a version npm reads as a folder or a tarball (`pkg@..`, `pkg@x.tgz`) is a path spec
  if (ver && (SPEC_UNPINNABLE.test(ver) || NPM_FILE_LIKE.test(ver))) throw refuse(McpRefused, "mcp_unpinnable", "only registry packages can be pinned (no git, URL, file or path spec)");
  if (ver && !npmVersionOk(ver)) throw notVersion();
  return { name, version: ver, needed: !NPM_EXACT.test(ver) };
}
/** name[==ver] / name@ver / name<specifier> (pypi): exact as the version, `==x.*` and specifiers with their operator, `@tag` the tag. */
function pypiSpec(spec: string): { name: string; version: string; needed: boolean } {
  if (SPEC_UNPINNABLE.test(spec) || /\s@\s|:\/\//.test(spec)) throw refuse(McpRefused, "mcp_unpinnable", "only PyPI packages can be pinned (no git, URL or path spec)");
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[A-Za-z0-9._,-]+\])?(?:(==|@)(.+)|([<>=!~].*))?$/.exec(spec);
  if (!m || !PYPI_NAME.test(m[1]!)) throw refuse(McpRefused, "mcp_unpinnable", "not a PyPI package name");
  const ver = m[4] !== undefined ? (PEP440_EXACT.test(m[4]) || m[3] === "@" ? m[4] : `==${m[4]}`) : m[5] ?? "";
  if (ver && !pypiVersionOk(ver)) throw notVersion();
  return { name: m[1]!, version: ver, needed: !PEP440_EXACT.test(ver) };
}

function parseDocker(argv: string[], env: ParsedLaunch["env"]): LaunchSpec {
  const flags: string[] = [];
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("-") || a === "-") break;
    if (a === "--") { i++; break; }
    if (/^(--name(=|$)|--detach(=|$))/.test(a) || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(a) && !a.startsWith("--")) throw refuse(McpRefused, "mcp_bad_command", "docker run's --name and -d / --detach are piayn's (the server runs attached)");
    const eq = a.indexOf("=");
    const flag = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    let value: string | undefined = a.startsWith("--") && eq > 0 ? a.slice(eq + 1) : undefined;
    if (/^-[a-zA-Z]{2,}$/.test(a)) { // combined short booleans (-it, -ti, -iP): -t dropped
      const letters = [...a.slice(1)].filter((c) => c !== "t");
      for (const c of letters) if (!DOCKER_BOOL_FLAGS.has(`-${c}`)) throw refuse(McpRefused, "mcp_bad_command", `docker run flag -${c} is not known: write it as --flag=value`);
      if (letters.length) flags.push(`-${letters.join("")}`);
      continue;
    }
    if (DOCKER_BOOL_FLAGS.has(flag)) { if (flag !== "-t" && flag !== "--tty") flags.push(a); continue; }
    if (DOCKER_VALUE_FLAGS.has(flag)) {
      if (value === undefined) { value = argv[++i]; if (value === undefined) throw refuse(McpRefused, "mcp_bad_command", `docker run ${flag} needs a value`); }
      if (flag === "-e" || flag === "--env") {
        const k = value.indexOf("=");
        if (k > 0) { env.push({ name: value.slice(0, k), value: value.slice(k + 1) }); flags.push("-e", value.slice(0, k)); }
        else { env.push({ name: value, value: null }); flags.push("-e", value); }
        continue;
      }
      flags.push(flag, value);
      continue;
    }
    if (a.startsWith("--") && eq > 0) { flags.push(a); continue; } // an unknown --flag=value: its value is unambiguous
    throw refuse(McpRefused, "mcp_bad_command", `docker run flag ${a} is not known: write it as --flag=value`);
  }
  const ref = argv[i];
  if (!ref) throw refuse(McpRefused, "mcp_bad_command", "docker run needs an image");
  const args = argv.slice(i + 1);
  let rest = ref, digest: string | undefined;
  const atd = rest.indexOf("@");
  if (atd >= 0) { digest = rest.slice(atd + 1); rest = rest.slice(0, atd); if (!DOCKER_DIGEST.test(digest)) throw refuse(McpRefused, "mcp_unpinnable", "a digest is sha256:<64 hex>"); }
  const slash = rest.lastIndexOf("/"), colon = rest.lastIndexOf(":");
  const tag = colon > slash ? rest.slice(colon + 1) : "latest";
  const image = colon > slash ? rest.slice(0, colon) : rest;
  if (!DOCKER_IMAGE.test(image) || !DOCKER_TAG.test(tag)) throw refuse(McpRefused, "mcp_bad_command", "not a docker image reference");
  return { kind: "docker", image, tag, ...(digest ? { digest } : {}), flags, args };
}

/** The MCP clients whose own CLI adds servers to their config (claude mcp add, code --add-mcp, gemini mcp add, ...). */
export const MCP_CLIENTS = ["claude", "code", "code-insiders", "cursor", "gemini", "codex", "windsurf"];
/**
 * The `<client> mcp <verb>` verbs that change or read that client's own config (Stage 3.7r). Any other verb is the client
 * run as a program, e.g. Claude Code's own stdio server `claude mcp serve` (its documented config is
 * {"command": "claude", "args": ["mcp", "serve"]}) or older Codex's `codex mcp`: an ordinary command.
 */
export const MCP_CLIENT_VERBS: ReadonlySet<string> = new Set(["add", "add-json", "add-from-claude-desktop", "remove", "list", "get", "reset-project-choices", "login", "logout"]);
/**
 * (Stage 3.7r) Whether argv words are another MCP client's install command (`claude mcp add ...`, `code --add-mcp ...`):
 * the client's name (a bare name or a path to it) followed by `mcp` and one of MCP_CLIENT_VERBS, or an `--add-mcp` flag.
 * Such a line is not a server.
 */
export function clientInstallLine(words: readonly string[]): boolean {
  const base = (words[0] ?? "").split("/").pop()!;
  if (!MCP_CLIENTS.includes(base)) return false;
  return (words[1] === "mcp" && MCP_CLIENT_VERBS.has(words[2] ?? "")) || words.slice(1).some((w) => w === "--add-mcp" || w.startsWith("--add-mcp="));
}
/** npm packages that write an MCP client's config instead of serving MCP (Stage 3.7r): the package, and its installing first word when it has others. */
const INSTALLER_PACKAGES: ReadonlyMap<string, ReadonlySet<string> | null> = new Map([
  ["@smithery/cli", new Set(["install", "uninstall"])], ["install-mcp", null], ["add-mcp", null],
]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
/**
 * (Stage 3.7r) The MCP client a launch would reconfigure when run, or undefined: another client's install line
 * (clientInstallLine) also behind `env [-i] [K=V]...`, `nohup`, `exec`, `timeout [opts] N` or `sh|bash -c '<line>'`, or a
 * package runner's installer package (`npx @smithery/cli install ... --client claude`, `npx install-mcp ...`). A
 * confusion guard (the approval still shows every argument), not a boundary.
 */
export function installLineClient(launch: { kind: string; command?: string; args?: readonly string[]; package?: string }): string | undefined {
  const args = launch.args ?? [];
  if (launch.kind === "npm" && typeof launch.package === "string" && INSTALLER_PACKAGES.has(launch.package)) {
    const verbs = INSTALLER_PACKAGES.get(launch.package);
    if (!verbs || verbs.has(args[0] ?? "")) {
      const i = args.findIndex((a) => a === "--client" || a.startsWith("--client="));
      const c = i < 0 ? "" : args[i]!.startsWith("--client=") ? args[i]!.slice(9) : args[i + 1] ?? "";
      return c || launch.package;
    }
    return undefined;
  }
  if (launch.kind !== "command" || typeof launch.command !== "string") return undefined;
  let w: string[] = [launch.command, ...args];
  for (let depth = 0; depth < 6 && w.length; depth++) {
    if (clientInstallLine(w)) return w[0]!.split("/").pop()!;
    const base = w[0]!.split("/").pop()!;
    let i = 1;
    if (base === "env") {
      for (; i < w.length; i++) {
        const a = w[i]!;
        if (a === "-u" || a === "--unset" || a === "-C" || a === "--chdir") { i++; continue; }
        if (a === "-S" || a === "--split-string") { try { w = [...splitLine(w[i + 1] ?? ""), ...w.slice(i + 2)]; } catch { return undefined; } i = -1; break; }
        if (a.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) continue;
        break;
      }
      if (i >= 0) w = w.slice(i);
      continue;
    }
    if (base === "nohup" || base === "exec" || base === "command" || base === "nice" || base === "stdbuf") {
      for (; i < w.length && w[i]!.startsWith("-"); i++) if (base === "nice" && (w[i] === "-n" || w[i] === "--adjustment")) i++;
      w = w.slice(i);
      continue;
    }
    if (base === "timeout") {
      for (; i < w.length && w[i]!.startsWith("-"); i++) if (["-s", "--signal", "-k", "--kill-after"].includes(w[i]!)) i++;
      w = w.slice(i + 1); // the duration
      continue;
    }
    if (SHELLS.has(base)) {
      const c = w.findIndex((x, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(x));
      if (c < 0 || w[c + 1] === undefined) return undefined;
      try { w = splitLine(w[c + 1]!); } catch { return undefined; }
      continue;
    }
    return undefined;
  }
  return undefined;
}
/** A refusal for a launch that installs into another client (installLineClient); params.client names it. */
export function refuseInstallLine(client: string) {
  return refuse(McpRefused, "mcp_bad_command", "another MCP client's install command (claude mcp add, code --add-mcp, an installer package): paste it into the paste box, or give the server's own command", { params: { client, clientInstall: true } });
}

/**
 * One launch: a whole command line (`line`, split here) or argv words (from a JSON config's command + args, not split
 * again). Throws an McpRefused (mcp_shell_syntax, mcp_unpinnable, mcp_bad_command) for what cannot be launched.
 */
export function parseLaunch(input: string | string[]): ParsedLaunch {
  const words = typeof input === "string" ? splitLine(input) : [...input];
  const env: ParsedLaunch["env"] = [];
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) {
    const w = words.shift()!;
    const k = w.indexOf("=");
    env.push({ name: w.slice(0, k), value: w.slice(k + 1) });
  }
  if (!words.length) throw refuse(McpRefused, "mcp_bad_command", "no command");
  const cmd = words[0]!, base = cmd.split("/").pop()!;
  const warnings = new Set<string>();
  const finish = (launch: LaunchSpec, unpinned: boolean): ParsedLaunch => {
    const tokens = launch.kind === "docker" ? [...launch.flags, ...launch.args] : launch.kind === "pypi" ? [...launch.args, ...launch.with] : launch.args;
    if ([...tokens, ...env.map((e) => e.value ?? "")].some(shellSyntax)) warnings.add("shell_syntax");
    return { launch, env, unpinned, warnings: [...warnings] };
  };

  // npm: npx / bunx / pnpm dlx
  if (base === "npx" || base === "bunx" || (base === "pnpm" && words[1] === "dlx")) {
    let i = base === "pnpm" ? 2 : 1, pkg: string | undefined;
    for (; i < words.length; i++) {
      const a = words[i]!;
      if (["-y", "--yes", "-q", "--quiet", "--bun", "--silent"].includes(a)) continue;
      if (a === "-p" || a === "--package") { pkg = words[++i]; if (!pkg) throw refuse(McpRefused, "mcp_bad_command", `${a} needs a package`); continue; }
      if (a.startsWith("--package=")) { pkg = a.slice(10); continue; }
      if (a === "--") { i++; break; }
      if (a.startsWith("-")) throw refuse(McpRefused, "mcp_bad_command", `${base} option ${a} is not known`);
      break;
    }
    const first = words[i];
    if (!first) throw refuse(McpRefused, "mcp_bad_command", "no package");
    const spec = npmSpec(pkg ?? first);
    const bin = pkg ? first : undefined;
    if (bin !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(bin)) throw refuse(McpRefused, "mcp_bad_command", "not a command name");
    const npm: LaunchSpec = { kind: "npm", package: spec.name, version: spec.version, ...(bin ? { bin } : {}), args: words.slice(i + 1) };
    const installer = installLineClient(npm);
    if (installer) throw refuseInstallLine(installer);
    return finish(npm, spec.needed);
  }
  // pypi: uvx / uv tool run
  if (base === "uvx" || (base === "uv" && words[1] === "tool" && words[2] === "run")) {
    let i = base === "uv" ? 3 : 1, from: string | undefined, python: string | undefined;
    const withs: string[] = [];
    for (; i < words.length; i++) {
      const a = words[i]!;
      const val = (flag: string) => { const v = a.includes("=") ? a.slice(a.indexOf("=") + 1) : words[++i]; if (!v) throw refuse(McpRefused, "mcp_bad_command", `${flag} needs a value`); return v; };
      if (a === "--from" || a.startsWith("--from=")) { from = val("--from"); continue; }
      if (a === "--with" || a.startsWith("--with=")) { withs.push(val("--with")); continue; }
      if (a === "--python" || a === "-p" || a.startsWith("--python=")) { python = val("--python"); continue; }
      if (a === "-q" || a === "--quiet" || a === "--no-progress") continue;
      if (a === "--") { i++; break; }
      if (a.startsWith("-")) throw refuse(McpRefused, "mcp_bad_command", `uvx option ${a} is not known`);
      break;
    }
    const first = words[i];
    if (!first) throw refuse(McpRefused, "mcp_bad_command", "no package");
    for (const w of withs) {
      if (SPEC_UNPINNABLE.test(w) || /:\/\//.test(w)) throw refuse(McpRefused, "mcp_unpinnable", "only PyPI packages can be pinned (no git, URL or path spec)");
      if (!PYPI_WITH.test(w)) throw refuse(McpRefused, "mcp_unpinnable", "--with takes package names, optionally ==version");
    }
    let spec: { name: string; version: string; needed: boolean }, bin: string | undefined;
    if (from) {
      spec = pypiSpec(from);
      const c = first.split("@")[0]!;
      bin = c !== spec.name ? c : undefined;
    } else spec = pypiSpec(first);
    return finish({ kind: "pypi", package: spec.name, version: spec.version, ...(bin ? { bin } : {}), with: withs, ...(python ? { python } : {}), args: words.slice(i + 1) }, spec.needed);
  }
  // docker run
  if (base === "docker") {
    if (words[1] !== "run") throw refuse(McpRefused, "mcp_bad_command", "only docker run starts a server");
    return finish(parseDocker(words.slice(2), env), false);
  }
  // (Stage 3.7r) another MCP client's own install command is no server: run, it would change that client's config
  const client = installLineClient({ kind: "command", command: cmd, args: words.slice(1) });
  if (client) throw refuseInstallLine(client);
  // a command: an absolute path, a name on the PATH, or an interpreter with an absolute script
  if (cmd.startsWith("/") || /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(cmd)) {
    if (["node", "python3", "python", "bun", "deno"].includes(base) && words[1] !== undefined && !words[1].startsWith("/") && !words[1].startsWith("-")) {
      warnings.add("relative_script"); // the script is read from the server's neutral working folder: give its absolute path
    }
    return finish({ kind: "command", command: cmd, args: words.slice(1) }, false);
  }
  throw refuse(McpRefused, "mcp_bad_command", "an absolute command path, a name on the PATH, npx, uvx or docker run");
}
