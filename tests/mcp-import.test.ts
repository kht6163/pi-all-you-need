// MCP import (Stage 3.7b, D134; docs/mcp-design.md §2.8, §7.3): src/mcp/launch.ts (README lines -> LaunchSpec, quotes
// only, no shell) and src/mcp/import.ts (pasted text -> candidates): the mcpServers JSON (stdio, http, sse), VS Code's
// servers + inputs, one server object, one line — npx (-y, -p), bunx, uvx (--from, @ver), docker run (-e K=V -> -e K +
// a secret env, -it -> -i, --name refused, unknown flags refused), K=V prefixes, absolute paths and PATH names; refused
// shell syntax, git / URL / path specs; placeholders and $VAR / ~ / ${PWD} warnings; the size and count caps; and the
// preview (apply:false) never carrying a value. No server, no network. Run:
//   bun test tests/mcp-import.test.ts
import { describe, expect, test } from "bun:test";
import { McpRefused } from "../src/mcp/config.ts";
import { launchDisplay, nameOf, parseImport, previewOf } from "../src/mcp/import.ts";
import { parseLaunch, splitLine } from "../src/mcp/launch.ts";
import { cleanEnv, TAG } from "./helpers/env.ts";

cleanEnv();
const code = (f: () => unknown): string => {
  try { f(); return "ok"; } catch (e) { if (e instanceof McpRefused) return `${e.status} ${e.code}`; throw e; }
};
const SECRET = `imp-${TAG}-value-abcdef`;

describe("launch lines (src/mcp/launch.ts)", () => {
  test("splitting: quotes only, no expansion; shell syntax outside quotes refused", () => {
    expect(splitLine(`npx -y '@a/b@1.0.0' "--name=x y" a\\ b`)).toEqual(["npx", "-y", "@a/b@1.0.0", "--name=x y", "a b"]);
    expect(splitLine(`cmd "a|b;c" 'x&y'`)).toEqual(["cmd", "a|b;c", "x&y"]);
    for (const l of ["a | b", "a; b", "a && b", "a > f", "a < f", "echo $(id)", "echo `id`", `a "$(id)"`, "a\nb", "a 'open"]) expect([l, code(() => splitLine(l))]).toEqual([l, "400 mcp_shell_syntax"]);
  });

  test("npm: npx -y @scope/pkg@1.2.3 --flag, npx -y -p pkg cmd, bunx, pnpm dlx, a tag or no version: unpinned, kept as written (Stage 10.4c, D500); unpinnable specs refused", () => {
    expect(parseLaunch("npx -y @scope/pkg@1.2.3 --flag")).toEqual({ launch: { kind: "npm", package: "@scope/pkg", version: "1.2.3", args: ["--flag"] }, env: [], unpinned: false, warnings: [] });
    expect(parseLaunch("npx -y -p pkg@2.0.0 cmd --x").launch).toEqual({ kind: "npm", package: "pkg", version: "2.0.0", bin: "cmd", args: ["--x"] });
    expect(parseLaunch("npx --yes --package=pkg cmd")).toMatchObject({ launch: { package: "pkg", version: "", bin: "cmd" }, unpinned: true });
    expect(parseLaunch("bunx pkg@0.1.0").launch).toEqual({ kind: "npm", package: "pkg", version: "0.1.0", args: [] });
    expect(parseLaunch("pnpm dlx pkg@1.0.0 a").launch).toEqual({ kind: "npm", package: "pkg", version: "1.0.0", args: ["a"] });
    for (const [l, v] of [["npx -y pkg", ""], ["npx pkg@latest", "latest"], ["npx pkg@^1.2.0", "^1.2.0"]]) expect([l, parseLaunch(l!).unpinned, parseLaunch(l!).launch]).toEqual([l, true, { kind: "npm", package: "pkg", version: v, args: [] }]);
    for (const l of ["npx -y git+https://github.com/a/b.git", "npx github:a/b", "npx a/b", "npx ./local", "npx /abs/pkg", "npx file:../x", "npx https://x.example/p.tgz", "npx pkg@git+ssh://x"]) {
      expect([l, code(() => parseLaunch(l))]).toEqual([l, "400 mcp_unpinnable"]);
    }
    expect(code(() => parseLaunch("npx --registry=x pkg"))).toBe("400 mcp_bad_command");
  });

  test("pypi: uvx --from pkg==1.0 cmd, uvx pkg@1.0, --with, --python; no version or a range: unpinned (Stage 10.4c); git and URL refused", () => {
    expect(parseLaunch("uvx --from pkg==1.0 cmd --a").launch).toEqual({ kind: "pypi", package: "pkg", version: "1.0", bin: "cmd", with: [], args: ["--a"] });
    expect(parseLaunch("uvx pkg@1.0").launch).toEqual({ kind: "pypi", package: "pkg", version: "1.0", with: [], args: [] });
    expect(parseLaunch("uv tool run --with extra==2.0 --python 3.12 mcp-server-x@0.3.1 x").launch).toEqual({ kind: "pypi", package: "mcp-server-x", version: "0.3.1", with: ["extra==2.0"], python: "3.12", args: ["x"] });
    expect(parseLaunch("uvx mcp-server-fetch")).toMatchObject({ launch: { package: "mcp-server-fetch", version: "" }, unpinned: true });
    expect(parseLaunch("uvx --from 'pkg>=1' cmd")).toMatchObject({ launch: { version: ">=1" }, unpinned: true });
    for (const l of ["uvx --from git+https://github.com/a/b cmd", "uvx --from ./local cmd", "uvx --with https://x.example/w.whl pkg@1.0"]) expect([l, code(() => parseLaunch(l))]).toEqual([l, "400 mcp_unpinnable"]);
  });

  test("docker run: flags read by the table, -e K=V -> -e K + env, -it -> -i, --name / -d / unknown flags refused, image:tag@digest", () => {
    const p = parseLaunch(`docker run -i --rm -e API_KEY=${SECRET} -v a:b img:tag x`);
    expect(p.launch).toEqual({ kind: "docker", image: "img", tag: "tag", flags: ["-i", "--rm", "-e", "API_KEY", "-v", "a:b"], args: ["x"] });
    expect(p.env).toEqual([{ name: "API_KEY", value: SECRET }]);
    expect(parseLaunch("docker run -it img").launch).toEqual({ kind: "docker", image: "img", tag: "latest", flags: ["-i"], args: [] });
    expect(parseLaunch("docker run -i -e TOKEN --network=host ghcr.io/o/i:1.2@sha256:" + "a".repeat(64)).launch)
      .toEqual({ kind: "docker", image: "ghcr.io/o/i", tag: "1.2", digest: `sha256:${"a".repeat(64)}`, flags: ["-i", "-e", "TOKEN", "--network", "host"], args: [] });
    expect(parseLaunch("docker run --some-new-flag=1 img").launch).toMatchObject({ flags: ["--some-new-flag=1"] });
    for (const l of ["docker run --name x img", "docker run -d img", "docker run --detach img", "docker run -di img", "docker run --some-new-flag img", "docker run", "docker build ."]) {
      expect([l, code(() => parseLaunch(l))]).toEqual([l, "400 mcp_bad_command"]);
    }
  });

  test("commands, env prefixes, warnings: an absolute path, a PATH name, an interpreter; K=V words; $VAR, ~ and ${PWD} warned, ${project} not", () => {
    expect(parseLaunch("/opt/srv/bin/server --port 1").launch).toEqual({ kind: "command", command: "/opt/srv/bin/server", args: ["--port", "1"] });
    expect(parseLaunch("my-server").launch).toEqual({ kind: "command", command: "my-server", args: [] });
    expect(parseLaunch("node /abs/script.js").launch).toEqual({ kind: "command", command: "node", args: ["/abs/script.js"] });
    const e = parseLaunch("FOO=1 BAR=two npx pkg@1.0.0");
    expect([e.env, e.launch]).toEqual([[{ name: "FOO", value: "1" }, { name: "BAR", value: "two" }], { kind: "npm", package: "pkg", version: "1.0.0", args: [] }]);
    for (const l of ["srv $HOME/x", "srv ~/x", "srv ${PWD}", "srv --dir=~/x", "X=$VAR srv"]) expect([l, parseLaunch(l).warnings]).toEqual([l, ["shell_syntax"]]);
    expect(parseLaunch("srv ${project}/x").warnings).toEqual([]);
    expect(parseLaunch("python3 script.py").warnings).toEqual(["relative_script"]);
  });
});

describe("pasted text (src/mcp/import.ts)", () => {
  test("mcpServers: stdio (env secret by name or look), http (Authorization: Bearer -> bearer), sse (warned), names normalized", () => {
    const text = JSON.stringify({ mcpServers: {
      GitHub_Server: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github@2025.4.8"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: "<YOUR_TOKEN>", LOG_LEVEL: "info" } },
      remote: { type: "http", url: "https://mcp.example.com/mcp?key=abc", headers: { Authorization: `Bearer ${SECRET}`, "X-Org": "org1" } },
      legacy: { type: "sse", url: "https://sse.example.com/sse" },
    } });
    const c = parseImport(text, "global");
    expect(c.map((x) => [x.name, x.transport, x.issues, x.warnings])).toEqual([
      ["github-server", "stdio", [], []], ["remote", "http", [], []], ["legacy", "http", [], ["legacy_sse"]],
    ]);
    expect(c[0]!.launch).toEqual({ kind: "npm", package: "@modelcontextprotocol/server-github", version: "2025.4.8", args: [] });
    expect(c[0]!.env).toEqual([{ name: "GITHUB_PERSONAL_ACCESS_TOKEN", secret: true, value: null }, { name: "LOG_LEVEL", secret: false, value: "info" }]);
    expect([c[1]!.url, c[1]!.bearer, c[1]!.headers]).toEqual(["https://mcp.example.com/mcp?key=abc", SECRET, [{ name: "X-Org", value: "org1" }]]);
    // the preview: names and flags, no value (not the bearer, not the URL's path or query)
    const prev = JSON.stringify(c.map(previewOf));
    for (const v of [SECRET, "key=abc", "example.com/mcp", "org1", "info"]) expect([v, prev.includes(v)]).toEqual([v, false]);
    expect(previewOf(c[1]!)).toMatchObject({ origin: "https://mcp.example.com", bearer: { set: true }, headers: [{ name: "X-Org", set: true }] });
    expect(previewOf(c[0]!)).toMatchObject({ env: [{ name: "GITHUB_PERSONAL_ACCESS_TOKEN", secret: true, set: false }, { name: "LOG_LEVEL", secret: false, set: true }], unpinned: false });
  });

  test("VS Code servers + inputs (${input:x} needs a value), one server object, one line; unpinned; docker -e becomes a secret entry", () => {
    const vs = parseImport(JSON.stringify({ inputs: [{ id: "tok", type: "promptString", password: true }], servers: { fs: { type: "stdio", command: "npx", args: ["-y", "pkg"], env: { API_TOKEN: "${input:tok}" } } } }), "global");
    expect(vs.map((x) => [x.name, x.unpinned, x.env])).toEqual([["fs", true, [{ name: "API_TOKEN", secret: true, value: null }]]]);
    const one = parseImport(JSON.stringify({ command: "uvx", args: ["mcp-server-fetch@1.0.0"] }), "global");
    expect(one.map((x) => [x.name, x.launch])).toEqual([["fetch", { kind: "pypi", package: "mcp-server-fetch", version: "1.0.0", with: [], args: [] }]]);
    const line = parseImport(`docker run -i --rm -e API_KEY=${SECRET} -e MODE=fast mcp/thing:1`, "global");
    expect(line.map((x) => [x.name, x.env])).toEqual([["thing", [{ name: "API_KEY", secret: true, value: SECRET }, { name: "MODE", secret: false, value: "fast" }]]]);
    expect(JSON.stringify(previewOf(line[0]!))).not.toContain(SECRET);
  });

  test("issues and warnings: secret in args, unpinnable, shell syntax, ${project} on a global, placeholders; a whole-line command in a JSON config", () => {
    const issues = (t: string, scope: "global" | "project" = "global") => parseImport(t, scope).map((x) => x.issues.map((i) => i.code));
    expect(issues(`npx pkg@1.0.0 --token=ghp_${"a1B2c3D4e5".repeat(4)}`)).toEqual([["secret_in_args"]]);
    // (3.7j) docker's own variables of a docker server are piayn's: an issue (the save refuses them too); another kind's are fine
    expect(parseImport(JSON.stringify({ mcpServers: { d: { command: "docker", args: ["run", "-i", "img:1"], env: { docker_host: "unix:///x.sock", MODE: "a" } } } }), "global")[0]!.issues)
      .toEqual([{ code: "bad_mcp", params: { field: "env.docker_host" } }]);
    expect(issues("docker run -i -e DOCKER_CONTEXT=remote img:1")).toEqual([["bad_mcp"]]);
    expect(issues(JSON.stringify({ mcpServers: { a: { command: "npx", args: ["pkg@1.0.0"], env: { DOCKER_HOST: "unix:///x.sock" } } } }))).toEqual([[]]);
    expect(issues(JSON.stringify({ mcpServers: { a: { command: "npx", args: ["github:a/b"] } } }))).toEqual([["mcp_unpinnable"]]);
    expect(issues("npx pkg@1.0.0 ${project}/x")).toEqual([["mcp_project_only"]]);
    expect(issues("npx pkg@1.0.0 ${project}/x", "project")).toEqual([[]]);
    expect(issues(JSON.stringify({ mcpServers: { a: { command: "npx -y pkg@1.0.0 --x" } } }))).toEqual([[]]); // a whole line in "command"
    expect(code(() => parseImport("npx a | sh", "global"))).toBe("ok"); // the line's refusal is the candidate's issue
    expect(issues("npx a | sh")).toEqual([["mcp_shell_syntax"]]);
    expect(parseImport("srv $HOME/data", "global")[0]!.warnings).toEqual(["shell_syntax"]);
    expect(parseImport(JSON.stringify({ mcpServers: { a: { command: "srv", env: { DATA_DIR: "~/data" } } } }), "global")[0]!.warnings).toEqual(["shell_syntax"]);
    // a secret value repeated in an argument is an issue, and the preview's display hides it
    const c = parseImport(JSON.stringify({ mcpServers: { a: { command: "srv", args: [`--k=${SECRET}`], env: { API_KEY: SECRET } } } }), "global")[0]!;
    expect(c.issues.map((i) => i.code)).toEqual(["secret_in_args"]);
    expect(JSON.stringify(previewOf(c))).not.toContain(SECRET);
  });

  test("Stage 3.7r: an address alone, serverUrl / httpUrl, a `\"name\": {...}` fragment, other clients' install lines; default names from a host or a scope", () => {
    const one = (t: string) => { const c = parseImport(t, "global"); expect(c.length).toBe(1); return c[0]!; };
    const brief = (c: ReturnType<typeof one>) => [c.name, c.transport, c.issues.map((i) => i.code), c.url ?? null];
    // a remote server's address alone: an HTTP candidate named from the host (generic leading labels skipped)
    expect(brief(one("https://mcp.example.com/mcp"))).toEqual(["example", "http", [], "https://mcp.example.com/mcp"]);
    expect(previewOf(one("  https://mcp.example.com/mcp?key=abc  "))).toMatchObject({ name: "example", transport: "http", origin: "https://mcp.example.com", issues: [] });
    expect(JSON.stringify(previewOf(one("https://mcp.example.com/mcp?key=abc")))).not.toContain("key=abc");
    expect(brief(one("http://127.0.0.1:8931/mcp"))).toEqual(["m-127", "http", [], "http://127.0.0.1:8931/mcp"]);
    expect([one("https://api.example.com/v1/mcp").name, one("https://www.mcp.example.org/").name, one("https://mcp.io/x").name, one("https://tools.example.com/").name]).toEqual(["example", "example", "mcp", "tools"]);
    expect(brief(one(JSON.stringify({ url: "https://mcp.example.com/mcp" })))).toEqual(["example", "http", [], "https://mcp.example.com/mcp"]);
    // Windsurf's serverUrl, Gemini CLI's httpUrl: the address (no "bad command")
    expect(brief(one(JSON.stringify({ mcpServers: { wiki: { serverUrl: "https://mcp.example.com/sse" } } })))).toEqual(["wiki", "http", [], "https://mcp.example.com/sse"]);
    expect(brief(one(JSON.stringify({ httpUrl: "https://mcp.example.com/mcp", headers: { "X-Org": "o" } })))).toEqual(["example", "http", [], "https://mcp.example.com/mcp"]);
    // a README fragment without the outer braces (a trailing comma too), and "mcpServers": {...} alone
    expect(brief(one('"wiki": {"url": "https://mcp.example.com/mcp"},'))).toEqual(["wiki", "http", [], "https://mcp.example.com/mcp"]);
    expect(parseImport('"a": {"command": "npx", "args": ["pkg@1.0.0"]}, "b": {"url": "https://b.example.com/mcp"}', "global").map((c) => [c.name, c.transport])).toEqual([["a", "stdio"], ["b", "http"]]);
    expect(brief(one('"mcpServers": {"wiki": {"url": "https://mcp.example.com/mcp"}}'))).toEqual(["wiki", "http", [], "https://mcp.example.com/mcp"]);
    // not a fragment (a quoted command, a string): a command line as before
    expect(one('"/opt/my server" --x').launch).toEqual({ kind: "command", command: "/opt/my server", args: ["--x"] });
    // a scoped package whose own name is generic: the scope names it (no mcp__mcp__ tools)
    expect([one("npx @playwright/mcp@0.0.83 --headless").name, one("npx -y @foo/server@1.0.0").name, one("npx -y @upstash/context7-mcp@1.0.0").name, one("npx -y @modelcontextprotocol/server-filesystem@1.0.0").name, one("npx -y mcp@1.0.0").name, one("docker run -i acme/mcp:1").name])
      .toEqual(["playwright", "foo", "context7", "filesystem", "server", "acme"]);
    // another client's install line: the server it adds, never `claude` run as a host command
    const dw = one("claude mcp add -s user -t http wiki https://mcp.example.com/mcp");
    expect(brief(dw)).toEqual(["wiki", "http", [], "https://mcp.example.com/mcp"]);
    const hd = one(`claude mcp add --transport http corp https://mcp.example.com/mcp -H "Authorization: Bearer ${SECRET}" -H "X-Org: o1"`);
    expect([hd.bearer, hd.headers]).toEqual([SECRET, [{ name: "X-Org", value: "o1" }]]);
    expect(JSON.stringify(previewOf(hd))).not.toContain(SECRET);
    expect(one("claude mcp add --transport sse old https://mcp.example.com/sse").warnings).toEqual(["legacy_sse"]);
    const pw = one(`claude mcp add pw -e API_KEY=${SECRET} -- npx @playwright/mcp@0.0.83 --headless`);
    expect([pw.name, pw.launch, pw.env, pw.issues]).toEqual(["pw", { kind: "npm", package: "@playwright/mcp", version: "0.0.83", args: ["--headless"] }, [{ name: "API_KEY", secret: true, value: SECRET }], []]);
    expect([one("gemini mcp add fs npx -y pkg@1.0.0").launch, one("codex mcp add fs npx pkg@latest").unpinned]).toEqual([{ kind: "npm", package: "pkg", version: "1.0.0", args: [] }, true]);
    expect(brief(one(`claude mcp add-json wiki '{"type":"http","url":"https://mcp.example.com/mcp"}' -s user`))).toEqual(["wiki", "http", [], "https://mcp.example.com/mcp"]);
    expect(brief(one(`code --add-mcp '{"name":"wiki","url":"https://mcp.example.com/mcp"}'`))).toEqual(["wiki", "http", [], "https://mcp.example.com/mcp"]);
    expect(one(`code-insiders --add-mcp '{"name":"fs","command":"npx","args":["pkg@1.0.0"]}'`).launch).toEqual({ kind: "npm", package: "pkg", version: "1.0.0", args: [] });
    // what this reader cannot read is blocked (never a host command named claude / code)
    for (const l of ["claude mcp list", "claude mcp add", "claude mcp add --weird x https://a.example.com/", "claude mcp add -t http x npx pkg@1.0.0", "code --add-mcp '{not json}'", "/usr/local/bin/claude mcp remove x", "cursor --add-mcp '{\"name\":\"x\"}'"]) {
      const c = one(l);
      expect([l, c.transport, c.launch ?? null, c.issues]).toEqual([l, "stdio", null, [{ code: "client_install_line", params: { client: l.split(" ")[0]!.split("/").pop() } }]]);
    }
    // the direct entry's line (parseLaunch) refuses one too; `claude` alone, or code with a file, is still a command
    expect(code(() => parseLaunch("claude mcp add x https://a.example.com/"))).toBe("400 mcp_bad_command");
    expect([parseLaunch("claude --version").launch.kind, parseLaunch("code ./x").launch.kind]).toEqual(["command", "command"]);
    // (Stage 3.7r) only the config verbs are install lines: Claude Code's own server `claude mcp serve` (and old `codex mcp`)
    // is an ordinary command, as a line, its documented JSON and the direct entry
    for (const l of ["claude mcp serve", "codex mcp"]) expect([l, one(l).launch, one(l).issues]).toEqual([l, { kind: "command", command: l.split(" ")[0], args: l.split(" ").slice(1) }, []]);
    expect([one('{"command":"claude","args":["mcp","serve"]}').launch, one('{"command":"claude","args":["mcp","serve"]}').issues]).toEqual([{ kind: "command", command: "claude", args: ["mcp", "serve"] }, []]);
    expect(parseLaunch("claude mcp serve").launch).toEqual({ kind: "command", command: "claude", args: ["mcp", "serve"] });
    // a wrapped install line, or an installer package run by npx, is blocked too (the client named)
    for (const [l, client] of [
      ["/usr/bin/env claude mcp add x -- npx -y foo@1.0.0", "claude"], ["env -i FOO=1 gemini mcp add x npx pkg@1.0.0", "gemini"],
      ["sh -c 'claude mcp add x https://a.example.com/'", "claude"], ["nohup timeout -s KILL 30 code --add-mcp '{}'", "code"],
      ["npx -y @smithery/cli@1.0.0 install @upstash/context7-mcp --client claude", "claude"], ["npx -y install-mcp@1.0.0 https://a.example.com/mcp", "install-mcp"],
    ] as const) {
      const c = one(l);
      expect([l, c.issues]).toEqual([l, [{ code: "client_install_line", params: { client } }]]);
      expect([l, code(() => parseLaunch(l))]).toEqual([l, "400 mcp_bad_command"]);
    }
    expect(one("npx -y @smithery/cli@1.0.0 run @upstash/context7-mcp").issues).toEqual([]);
    // without `--`, the client's own -e / -H after the command are its options: never server arguments
    const late = one(`claude mcp add x npx -y foo@1.0.0 -e API_KEY=${SECRET} --env LEVEL=2`);
    expect([late.launch, late.env, late.issues]).toEqual([{ kind: "npm", package: "foo", version: "1.0.0", args: [] }, [{ name: "API_KEY", secret: true, value: SECRET }, { name: "LEVEL", secret: false, value: "2" }], []]);
    // an emptied `Authorization: Bearer ` (the browser moved its token) asks for the bearer; never a header named Authorization
    const eb = one("claude mcp add -t http corp https://mcp.example.com/mcp -H 'Authorization: Bearer '");
    expect([eb.bearer, eb.headers]).toEqual([null, []]);
    // a value shaped like a key is a secret entry whatever the paste's shape (the browser's TOKEN_LIKE)
    const rk = `rk_live_${"c".repeat(24)}`;
    expect(one(`"s": {"command": "npx", "args": ["pkg@1.0.0"], "env": {"FOO_CONFIG": "${rk}"}}`).env).toEqual([{ name: "FOO_CONFIG", secret: true, value: rk }]);
  });

  test("caps and empties: 64 KiB of text (413), 20 servers (409), nothing found (400); names", () => {
    expect(code(() => parseImport("x".repeat(64 * 1024 + 1), "global"))).toBe("413 too_large");
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`s${i}`, { command: "/bin/true" }]));
    expect(code(() => parseImport(JSON.stringify({ mcpServers: many }), "global"))).toBe("409 mcp_too_many");
    for (const t of ["", "   ", "{not json", JSON.stringify({ nothing: 1 }), 5]) expect([t, code(() => parseImport(t, "global"))]).toEqual([t, "400 mcp_import_empty"]);
    expect([nameOf("GitHub_Server"), nameOf("a--b"), nameOf("123"), nameOf("x".repeat(30)), nameOf("___")]).toEqual(["github-server", "a-b", "m-123", "x".repeat(20), ""]);
    expect(launchDisplay({ kind: "npm", package: "@s/p", version: "1.0.0", args: ["a b"] })).toBe("npx @s/p@1.0.0 'a b'");
  });
});
