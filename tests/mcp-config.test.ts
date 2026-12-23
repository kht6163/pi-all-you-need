// MCP config (Stage 3.7b, D134-D136; docs/mcp-design.md §2.3-§2.7, §7.3): src/mcp/config.ts in-process — validation
// and every config 400 code, names, caps, the ${project} placeholder, name uniqueness, the scope merge, configStatus's
// order (approval before install), the launch hash table (every hashed field changes it, the others do not, key order
// does not), the env denylist in both cases, secrets (plain values that look secret, arguments holding one, masking DoS
// values, derived forms, short ones, a refused save registers nothing), and the store (three files 600, no secret in
// mcp.json, fail closed on a broken or newer file, one bad entry dropped with one .bak, no secrets backup, project
// cleanup and sweep, configChanged and its ack clearing every approval, the server's own approval not counted), and the
// manager skeleton (src/mcp/manager.ts: the config gate before the transport kind; a kind given to the manager starts,
// tests, stops; on the SDK's InMemoryTransport; Stage 3.7c: the host stdio kind starts the fake server once). No server,
// no network. Run:
//   bun test tests/mcp-config.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { knownSecretCount } from "../src/mask.ts";
import { maskAll } from "../src/mask.ts";
import {
  applySecrets, approvalSpec, buildServer, canonicalJson, configStatus, derivedForms, effectiveServers, envMustBePlain, isApproved,
  launchHash, McpRefused, missingSecrets, passEnvDenied, provisionalNet, sha256hex, type StatusCtx, type ValidateCtx,
} from "../src/mcp/config.ts";
import { McpStore } from "../src/mcp/store.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { MCP_CONFIG_STATES, MCP_INSTANCE_STATES, type ApprovalCtx, type McpDoc, type McpServer } from "../src/mcp/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { FAKE_MCP, linkedFake, MCP_TEST_BUN, NO_RUNTIMES_SET } from "./helpers/mcp.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-config-");
const P1 = "pconfigtst1", P2 = "pconfigtst2";
const projectDir = join(tmp, "proj");
mkdirSync(projectDir, { recursive: true });
/** Secrets of this file: TAG keeps them apart from every other file's (registerSecret is global, serial bun test). */
const SECRET = `cfg-secret-${TAG}-abcdefgh`;
const SECRET2 = `cfg-other-${TAG}-ijklmnop`;

const emptyDoc = (): McpDoc => ({ version: 1, servers: [], projects: {}, runtimes: {} });
function ctxOf(doc = emptyDoc(), secrets = { version: 1 as const, servers: {} }): ValidateCtx {
  return { doc, secrets, projects: new Map([[P1, projectDir], [P2, join(tmp, "proj2")]]), home: join(tmp, "home"), env: { PATH: "" }, now: 1000 };
}
const stdioBody = (o: Record<string, any> = {}, st: Record<string, any> = {}) => ({
  name: "fake", scope: "global", transport: "stdio",
  stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] }, ...st }, ...o,
});
/** buildServer + applySecrets as the routes run them: the server, its secret row, or the refusal's "status code". */
function build(body: unknown, ctx = ctxOf(), existing?: McpServer, prevRow?: any) {
  const { server, patch } = buildServer(body, ctx, existing);
  return { server, row: applySecrets(server, patch, ctx, prevRow, existing) };
}
const code = (f: () => unknown): string => {
  try { f(); return "ok"; } catch (e) { if (e instanceof McpRefused) return `${e.status} ${e.code}${e.params ? ` ${JSON.stringify(e.params)}` : ""}`; throw e; }
};

describe("validation (§2.4, §2.5, §2.11 config codes)", () => {
  test("names: 1-20 lowercase words joined by single '-'; no '_', no '--'; unique among globals and within a project", () => {
    for (const n of ["a", "my-server", "x1-y2", "a".repeat(20)]) expect([n, code(() => build(stdioBody({ name: n })))]).toEqual([n, "ok"]);
    for (const n of ["", "A", "1abc", "my_server", "my--server", "-a", "a-", "a".repeat(21), "é", 5]) {
      expect([n, code(() => build(stdioBody({ name: n })))]).toEqual([n, '400 mcp_bad_name {"max":20}']);
    }
    const doc = emptyDoc();
    doc.servers.push(build(stdioBody({ name: "taken" })).server, build(stdioBody({ name: "inproj", scope: "project", projectId: P1 })).server);
    expect(code(() => build(stdioBody({ name: "taken" }), ctxOf(doc)))).toBe("409 mcp_name_taken");
    expect(code(() => build(stdioBody({ name: "taken", scope: "project", projectId: P1 }), ctxOf(doc)))).toBe("ok"); // a project server may share a global's name
    expect(code(() => build(stdioBody({ name: "inproj", scope: "project", projectId: P1 }), ctxOf(doc)))).toBe("409 mcp_name_taken");
    expect(code(() => build(stdioBody({ name: "inproj", scope: "project", projectId: P2 }), ctxOf(doc)))).toBe("ok");
  });

  test("every config refusal: shapes, kinds, versions, pins, caps, placeholders, immutables", () => {
    const L = (launch: any, st: any = {}) => code(() => build(stdioBody({}, { launch, ...st })));
    const cases: [string, string][] = [
      [code(() => build({ ...stdioBody(), scope: "both" })), '400 bad_mcp {"field":"scope"}'],
      [code(() => build({ ...stdioBody(), transport: "ws" })), '400 bad_mcp {"field":"transport"}'],
      [code(() => build(stdioBody({ scope: "project", projectId: "pnosuchproj" }))), "404 mcp_no_project"],
      [code(() => build(stdioBody({ projectId: P1 }))), "400 mcp_project_only"],
      [L({ kind: "npm", package: "git+https://x/y.git", version: "1.0.0", args: [] }), "400 mcp_unpinnable"],
      // (Stage 10.4c, D500) a tag or a range is kept (it runs as written); a version is one word, never an option
      [L({ kind: "npm", package: "@scope/pkg", version: "-x", args: [] }), '400 bad_mcp {"field":"launch.version"}'],
      [L({ kind: "npm", package: "@scope/pkg", version: "1 2", args: [] }), '400 bad_mcp {"field":"launch.version"}'],
      [L({ kind: "pypi", package: "mcp-server-x", version: ">=1;x", with: [], args: [] }), '400 bad_mcp {"field":"launch.version"}'],
      [L({ kind: "pypi", package: "x", version: "1.0", with: ["git+https://x/y"], args: [] }), "400 mcp_unpinnable"],
      [L({ kind: "docker", image: "Bad Image", tag: "1", flags: [], args: [] }), '400 bad_mcp {"field":"launch.image"}'],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["--name", "n"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["-d"], args: [] }), "400 mcp_bad_command"],
      // saved flags read by the table: a bare word would be the image docker runs (not the pinned one); "--"; -e NAME only
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["-i", "evil/image", "--"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["--rm", "evil/image:latest"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["--"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["-e", "API_KEY=v"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["--env=API_KEY=v"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["-ix"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["--network"], args: [] }), "400 mcp_bad_command"],
      [L({ kind: "docker", image: "mcp/x", tag: "1", flags: ["-iP", "--rm", "-e", "API_KEY", "--env=LOG", "--network", "host", "-v", "/srv:/srv", "--some-flag=x"], args: [] }), "ok"],
      [L({ kind: "command", command: "/nonexistent/piayn-test-cmd", args: [] }), "400 mcp_bad_command"],
      [L({ kind: "command", command: "no-such-command-anywhere", args: [] }), "400 mcp_bad_command"],
      [L({ kind: "command", command: MCP_TEST_BUN, args: Array(65).fill("a") }), '400 mcp_bad_args {"max":64}'],
      [L({ kind: "command", command: MCP_TEST_BUN, args: ["x".repeat(4097)] }), '400 mcp_bad_args {"max":64}'],
      [L({ kind: "command", command: MCP_TEST_BUN, args: ["${project}/x"] }), "400 mcp_project_only"],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { cwd: "project" }), "400 mcp_project_only"],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { env: [{ name: "ROOT", secret: false, value: "${project}" }] }), "400 mcp_project_only"],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { env: Array.from({ length: 65 }, (_, i) => ({ name: `E${i}`, secret: false, value: "v" })) }), '400 mcp_bad_env {"max":64}'],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { env: [{ name: "BAD-NAME", secret: false, value: "v" }] }), '400 bad_mcp {"field":"env.name"}'],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { env: [{ name: "PIAYN_MCP_RUN", secret: false, value: "v" }] }), '400 mcp_env_reserved {"name":"PIAYN_MCP_RUN"}'],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { passEnv: ["SSH_AUTH_SOCK"] }), '400 mcp_bad_pass_env {"name":"SSH_AUTH_SOCK"}'],
      [L({ kind: "command", command: MCP_TEST_BUN, args: [] }, { passEnv: ["my_token"] }), '400 mcp_bad_pass_env {"name":"my_token"}'],
      [code(() => build({ ...stdioBody(), limits: { callSec: 0 } })), '400 mcp_bad_limits {"field":"callSec","min":1,"max":1800}'],
      [code(() => build({ ...stdioBody(), limits: { idleMin: 1441 } })), '400 mcp_bad_limits {"field":"idleMin","min":0,"max":1440}'],
      [code(() => build({ ...stdioBody(), tools: { disabled: ["bad name"] } })), '400 mcp_bad_tools {"max":256}'],
      [code(() => build({ ...stdioBody(), tools: { disabled: Array(257).fill("x") } })), '400 mcp_bad_tools {"max":256}'],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "ftp://x/" } })), "400 mcp_url_scheme"],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://u:p@x.example/" } })), "400 mcp_url_userinfo"],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/#f" } })), "400 mcp_bad_url"],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "http://mcp.example.com/" } })), "400 mcp_url_scheme"], // public: https only
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "http://169.254.169.254/" } })), "400 mcp_address_denied"],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/", headers: [{ name: "Host", value: "y" }] } })), '400 mcp_header_reserved {"name":"Host"}'],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/", auth: "bearer", headers: [{ name: "authorization", value: "y" }] } })), '400 mcp_header_reserved {"name":"authorization"}'],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/", headers: [{ name: "X Bad", value: "y" }] } })), '400 mcp_bad_header {"name":"X Bad"}'],
      [code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/", headers: [{ name: "X-K", value: "a\u0001b" }] } })), '400 mcp_bad_header {"name":"X-K"}'],
    ];
    for (const [got, want] of cases) expect(got).toBe(want);
    // immutable fields of an edit
    const s = build(stdioBody()).server;
    expect(code(() => build({ scope: "project", projectId: P1 }, ctxOf(), s))).toBe('400 mcp_immutable {"field":"scope"}');
    expect(code(() => build({ transport: "http" }, ctxOf(), s))).toBe('400 mcp_immutable {"field":"transport"}');
    expect(code(() => build({ http: { url: "https://x.example/" } }, ctxOf(), s))).toBe('400 mcp_immutable {"field":"http"}');
    expect(code(() => build({ name: "renamed", scope: "global" }, ctxOf(), s))).toBe("ok"); // the same value is not a change
    expect(code(() => build({ name: "renamed", projectId: null }, ctxOf(), s))).toBe("ok"); // a global's projectId as McpView shows it
    expect(code(() => build({ projectId: P1 }, ctxOf(), s))).toBe('400 mcp_immutable {"field":"projectId"}');
  });

  test("(3.7j) a docker server's DOCKER_HOST / DOCKER_CONTEXT / DOCKER_CONFIG (any case) are refused at save; passEnv refuses every DOCKER_*", () => {
    const dk = (st: Record<string, any>) => stdioBody({}, { launch: { kind: "docker", image: "mcp/x", tag: "1", flags: ["-i", "--rm"], args: [] }, ...st });
    for (const n of ["DOCKER_HOST", "docker_context", "Docker_Config"]) {
      expect([n, code(() => build(dk({ env: [{ name: n, secret: false, value: "unix:///x.sock" }] })))]).toEqual([n, `400 bad_mcp {"field":"env.${n}"}`]);
      expect([n, code(() => build(dk({ passEnv: [n] })))]).toEqual([n, `400 mcp_bad_pass_env {"name":"${n}"}`]);
    }
    expect(code(() => build(dk({ env: [{ name: "DOCKER_OTHER", secret: false, value: "1" }] })))).toBe("ok"); // not one of docker's three
    expect(code(() => build(stdioBody({}, { env: [{ name: "DOCKER_HOST", secret: false, value: "unix:///x.sock" }] })))).toBe("ok"); // a command server's own
    // an edit that makes a server docker keeps its entries: the same refusal
    const cmd = build(stdioBody({}, { env: [{ name: "DOCKER_HOST", secret: false, value: "unix:///x.sock" }] })).server;
    expect(code(() => build({ stdio: { launch: { kind: "docker", image: "mcp/x", tag: "1", flags: ["-i"], args: [] } } }, ctxOf(), cmd))).toBe('400 bad_mcp {"field":"env.DOCKER_HOST"}');
    // a docker server saved before 3.7j with such an entry: an unrelated edit (a switch, a limit) still saves; one that
    // sets the env or the launch must drop it
    const legacy0 = build(dk({})).server;
    const legacy = { ...legacy0, stdio: { ...legacy0.stdio!, env: [{ name: "DOCKER_HOST", secret: false, value: "unix:///x.sock" }] } };
    for (const edit of [{ unattended: true }, { instructions: false }, { limits: { callSec: 60 } }]) expect([edit, code(() => build(edit, ctxOf(), legacy))]).toEqual([edit, "ok"]);
    expect(code(() => build({ stdio: { env: [{ name: "DOCKER_HOST", secret: false, value: "unix:///x.sock" }, { name: "A", secret: false, value: "1" }] } }, ctxOf(), legacy))).toBe('400 bad_mcp {"field":"env.DOCKER_HOST"}');
    expect(code(() => build({ stdio: { launch: { kind: "docker", image: "mcp/x", tag: "2", flags: ["-i"], args: [] } } }, ctxOf(), legacy))).toBe('400 bad_mcp {"field":"env.DOCKER_HOST"}');
    expect(code(() => build({ stdio: { env: [] } }, ctxOf(), legacy))).toBe("ok");
  });

  test("(3.7j) http.net: the routes' classified class (ctx.net) for a name; an IP literal by netproxy addressClass; localhost loopback", () => {
    const hb = (url: string, net?: any) => build({ name: "h", scope: "global", transport: "http", http: { url } }, net ? { ...ctxOf(), net } : ctxOf()).server.http!.net;
    expect([hb("http://lan.example:8080/mcp", "private"), hb("http://ts.example/mcp", "tailnet"), hb("http://named.example/mcp", "loopback"), hb("https://x.example/mcp")]).toEqual(["private", "tailnet", "loopback", "public"]);
    expect([hb("http://localhost:9/"), hb("http://a.localhost/"), hb("http://127.0.0.1:9/"), hb("http://[::1]/"), hb("http://100.64.0.1/"), hb("http://[fd7a:115c:a1e0::1]/"), hb("http://10.1.2.3/"), hb("http://[fc00::1]/"), hb("https://8.8.8.8/")])
      .toEqual(["loopback", "loopback", "loopback", "loopback", "tailnet", "tailnet", "private", "private", "public"]);
    expect(code(() => hb("http://[::ffff:127.0.0.1]/"))).toBe("400 mcp_address_denied");
    expect(code(() => hb("http://named.example/mcp", "public"))).toBe("400 mcp_url_scheme"); // a public class still needs https
  });

  test("defaults: disabled, unapproved, seq 0; instructions on for stdio and off for http; docker starts with 120 s; resolved realpath", () => {
    const { server } = build(stdioBody());
    expect([server.enabled, server.approval, server.install.seq, server.instructions, server.maskPatterns, Object.hasOwn(server, "unattended"), server.limits.startSec]).toEqual([false, undefined, 0, true, true, false, 30]);
    // (Stage 12.1r, D619) an older client's unattended (D141's switch), also with reachesHome (it was 400 bad_mcp): ignored
    const home = build({ ...stdioBody({}, { reachesHome: true }), unattended: true }).server;
    expect([home.stdio!.reachesHome, Object.hasOwn(home, "unattended")]).toEqual([true, false]);
    expect(server.stdio!.resolved.command).toBe(Bun.which(MCP_TEST_BUN) ? require("node:fs").realpathSync(MCP_TEST_BUN) : undefined);
    const d = build(stdioBody({}, { launch: { kind: "docker", image: "mcp/x", tag: "1", flags: ["-i", "--rm"], args: [] } })).server;
    expect(d.limits.startSec).toBe(120);
    // (Stage 12.1r, D618) an older client's tools.readOnly (any value) is taken and ignored: not stored
    expect(build({ ...stdioBody(), tools: { readOnly: Array(257).fill("bad name"), disabled: ["a"] } }).server.tools).toEqual({ exposure: "auto", disabled: ["a"] });
    const h = build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/mcp" } }).server;
    expect([h.instructions, h.http]).toEqual([false, { origin: "https://x.example", net: "public", auth: "none", headers: [], legacySse: false }]);
    // without a PIAYN_MCP_NODE the PATH is searched; set but missing: none (never the PATH then). (Stage 10.6b) The PATH
    // a folder of the test's with a node and no npm (it was /usr/local/bin: GitHub's runner has node and npm there)
    const pathDir = join(tmp, "path-node");
    mkdirSync(pathDir, { recursive: true });
    writeFileSync(join(pathDir, "node"), "#!/bin/sh\n");
    chmodSync(join(pathDir, "node"), 0o755);
    const npmOf = (env: Record<string, string>) => build(stdioBody({}, { launch: { kind: "npm", package: "@scope/pkg", version: "1.2.3", args: [] } }), { ...ctxOf(), env }).server.stdio!.resolved;
    expect(npmOf({ PATH: pathDir })).toEqual({ node: join(pathDir, "node") });
    expect(npmOf({ PIAYN_MCP_NODE: "/nonexistent/piayn-test-mcp-node", PATH: pathDir })).toEqual({});
  });

  test("address classes without resolving: loopback, tailnet, private, public names, never-allowed", () => {
    const t: [string, string][] = [["127.0.0.1", "loopback"], ["localhost", "loopback"], ["[::1]", "loopback"], ["100.90.1.2", "tailnet"], ["[fd7a:115c:a1e0::1]", "tailnet"],
      ["10.1.2.3", "private"], ["172.16.0.1", "private"], ["192.168.1.1", "private"], ["[fc00::1]", "private"], ["8.8.8.8", "public"], ["mcp.example.com", "public"]];
    for (const [h, want] of t) expect([h, provisionalNet(h)]).toEqual([h, want]);
    for (const h of ["169.254.169.254", "0.0.0.0", "224.0.0.1", "[fe80::1]", "[::ffff:127.0.0.1]", "192.0.2.1"]) expect([h, code(() => provisionalNet(h))]).toEqual([h, "400 mcp_address_denied"]);
  });
});

describe("secrets (§2.5)", () => {
  test("the env denylist: every listed name (upper and lower case) can only be plain; reserved and passEnv names", () => {
    const names = ["LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "NPM_CONFIG_REGISTRY",
      "PYTHONPATH", "PYTHONSTARTUP", "PIP_INDEX_URL", "UV_INDEX_URL", "BUN_OPTIONS", "DENO_DIR", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS",
      "GLIBC_TUNABLES", "GCONV_PATH", "LOCPATH", "PERL5LIB", "PERL5OPT", "PERLLIB", "RUBYOPT", "RUBYLIB", "GEM_HOME", "BASH_ENV", "ENV", "BASHOPTS", "SHELLOPTS",
      "PS4", "PROMPT_COMMAND", "PATH", "HOME", "XDG_CONFIG_HOME", "TMPDIR", "TMP", "TEMP", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
      "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GIT_SSH_COMMAND", "GIT_CONFIG_COUNT", "DOCKER_HOST", "KUBECONFIG"];
    for (const n of names) for (const name of [n, n.toLowerCase()]) {
      expect([name, envMustBePlain(name), passEnvDenied(name)]).toEqual([name, true, true]);
      const got = code(() => build(stdioBody({}, { env: [{ name, secret: true, value: SECRET }] })));
      expect([name, got]).toEqual([name, `400 mcp_env_must_be_plain {"name":"${name}"}`]);
    }
    for (const n of ["API_KEY", "NOTION_API", "DATABASE_URI", "my_thing"]) expect([n, envMustBePlain(n)]).toEqual([n, false]);
    for (const n of ["piayn_home", "PIAYN_MCP_RUN"]) expect(code(() => build(stdioBody({}, { env: [{ name: n, secret: true, value: SECRET }] })))).toBe(`400 mcp_env_reserved {"name":"${n}"}`);
    for (const n of ["SSH_AUTH_SOCK", "dbus_session_bus_address", "XDG_RUNTIME_DIR", "DISPLAY", "GH_TOKEN", "GITHUB_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AWS_REGION", "google_x", "AZURE_X", "MY_TOKEN", "MY_KEY", "MY_SECRET", "MY_PASSWORD"]) {
      expect([n, passEnvDenied(n)]).toEqual([n, true]);
    }
    for (const n of ["LANG", "TZ", "MY_SETTING"]) expect([n, passEnvDenied(n)]).toEqual([n, false]);
  });

  test("plain values that look secret, arguments that hold one (pattern, DSN password, this server's value), masking DoS values", () => {
    const ghp = `ghp_${"a1B2c3D4e5".repeat(4)}`;
    // (Stage 13.0g, D669) the save's checks keep a secret out of a plain field whatever the masking switch says
    const saves = () => {
      expect(code(() => build(stdioBody({}, { env: [{ name: "TOKENISH", secret: false, value: ghp }] })))).toBe('400 mcp_plain_looks_secret {"name":"TOKENISH"}');
      expect(code(() => build(stdioBody({}, { env: [{ name: "AUTHZ", secret: false, value: "Bearer abcdefghijklmnop" }] })))).toBe('400 mcp_plain_looks_secret {"name":"AUTHZ"}');
      const args = (a: string[], env: any[] = []) => code(() => build(stdioBody({}, { launch: { kind: "command", command: MCP_TEST_BUN, args: a }, env })));
      expect(args([FAKE_MCP, `--token=${ghp}`])).toBe('400 mcp_secret_in_args {"index":1}');
      expect(args(["postgresql://user:hunter2pw@db.example/x"])).toBe('400 mcp_secret_in_args {"index":0}');
      expect(args([FAKE_MCP, `--key=${SECRET}`], [{ name: "API_KEY", secret: true, value: SECRET }])).toBe('400 mcp_secret_in_args {"index":1}');
      expect(args([FAKE_MCP, "--port=3000"], [{ name: "API_KEY", secret: true, value: SECRET }])).toBe("ok");
      expect(code(() => build(stdioBody({}, { env: [{ name: "API_KEY", secret: true, value: SECRET }, { name: "COPY", secret: false, value: `x${SECRET}` }] })))).toBe('400 mcp_plain_looks_secret {"name":"COPY"}');
    };
    saves();
    expect(code(() => build(stdioBody({}, { env: [{ name: "API_KEY", secret: true, value: projectDir }] })))).toBe("ok"); // (nothing is masked by it)
    maskingOn();
    saves();
    // T17: a path, $HOME, $PIAYN_HOME or a project's path (or a part of one) is never a secret
    for (const v of ["/etc/passwd", projectDir, projectDir.slice(1, 12), require("node:os").homedir().slice(1), join(tmp, "home").slice(-8)]) {
      expect([v, code(() => build(stdioBody({}, { env: [{ name: "API_KEY", secret: true, value: v }] })))]).toEqual([v, '400 mcp_secret_not_secret {"name":"API_KEY"}']);
    }
    // ... nor is any form of it that gets registered: a Basic header's decoded base64, a URI's decoded password, a URL's
    // query value or key-like path segment (a short query value is never registered: allowed)
    const hb = (v: string) => code(() => build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/mcp", headers: [{ name: "X-Auth", value: v }] } }));
    expect(hb(`Basic ${Buffer.from(projectDir).toString("base64")}`)).toBe('400 mcp_secret_not_secret {"name":"X-Auth"}');
    expect(code(() => build(stdioBody({}, { env: [{ name: "DB_URL", secret: true, value: `postgres://u:${encodeURIComponent(projectDir)}@h/db` }] })))).toBe('400 mcp_secret_not_secret {"name":"DB_URL"}');
    const hu = (u: string) => code(() => build({ name: "h", scope: "global", transport: "http", http: { url: u } }));
    expect(hu(`https://x.example/mcp?x=${projectDir}`)).toBe('400 mcp_secret_not_secret {"name":"url"}');
    expect(hu(`https://x.example/mcp?x=${encodeURIComponent(projectDir)}`)).toBe('400 mcp_secret_not_secret {"name":"url"}');
    expect(hu("https://x.example/mcp?k=1")).toBe("ok");
    // a value with a line break, an empty one
    expect(code(() => build(stdioBody({}, { env: [{ name: "API_KEY", secret: true, value: "a\nb" }] })))).toBe('400 bad_mcp {"field":"env.API_KEY"}');
    expect(code(() => build(stdioBody({}, { env: [{ name: "API_KEY", secret: true, value: "  " }] })))).toBe('400 bad_mcp {"field":"env.API_KEY"}');
  });

  test("origin binding (T10): a changed origin needs the bearer and header values again; unchanged keeps them", () => {
    const body = { name: "h", scope: "global", transport: "http", http: { url: "https://a.example/mcp?k=1", auth: "bearer", bearer: SECRET, headers: [{ name: "X-Key", value: SECRET2 }] } };
    const first = build(body);
    expect(first.row).toEqual({ url: "https://a.example/mcp?k=1", origin: "https://a.example", bearer: SECRET, headers: { "X-Key": SECRET2 } });
    // the same origin, a new path: the values stay
    expect(build({ http: { url: "https://a.example/other" } }, ctxOf(), first.server, first.row).row).toEqual({ url: "https://a.example/other", origin: "https://a.example", bearer: SECRET, headers: { "X-Key": SECRET2 } });
    // another origin without the values: refused with their names; with them: taken
    expect(code(() => build({ http: { url: "https://b.example/mcp" } }, ctxOf(), first.server, first.row))).toBe('400 mcp_secret_required {"names":["bearer","X-Key"]}');
    const moved = build({ http: { url: "https://b.example/mcp", bearer: SECRET2, headers: [{ name: "X-Key", value: SECRET }] } }, ctxOf(), first.server, first.row);
    expect(moved.row).toEqual({ url: "https://b.example/mcp", origin: "https://b.example", bearer: SECRET2, headers: { "X-Key": SECRET } });
    // (Stage 3.7r) the edit form switches auth: none -> bearer takes a bearer, bearer -> none drops it; an Authorization
    // header kept from before is refused when bearer turns on
    const plain = build({ name: "p", scope: "global", transport: "http", http: { url: "https://a.example/mcp", headers: [{ name: "Authorization", value: SECRET2 }, { name: "X-Key", value: SECRET2 }] } });
    expect(code(() => build({ http: { auth: "bearer", bearer: SECRET } }, ctxOf(), plain.server, plain.row))).toBe('400 mcp_header_reserved {"name":"Authorization"}');
    const on = build({ http: { auth: "bearer", bearer: SECRET, headers: [{ name: "X-Key" }] } }, ctxOf(), plain.server, plain.row);
    expect([on.server.http!.auth, on.row]).toEqual(["bearer", { url: "https://a.example/mcp", origin: "https://a.example", bearer: SECRET, headers: { "X-Key": SECRET2 } }]);
    const off = build({ http: { auth: "none" } }, ctxOf(), on.server, on.row);
    expect([off.server.http!.auth, off.row]).toEqual(["none", { url: "https://a.example/mcp", origin: "https://a.example", headers: { "X-Key": SECRET2 } }]);
  });

  test("derived forms: JSON escaping, URL encoding, a DSN's password, Basic base64 both ways; 16+ characters only", () => {
    const dsn = `postgresql://app:p@ss/w0rd-${TAG}@db.example/x`;
    expect(derivedForms(`a"b\\c-${TAG}-long`)).toContain(`a\\"b\\\\c-${TAG}-long`);
    expect(derivedForms(`a b&c=${TAG}-long`)).toContain(encodeURIComponent(`a b&c=${TAG}-long`));
    expect(derivedForms(`postgresql://app:pw-${TAG}-long@db/x`)).toContain(`pw-${TAG}-long`);
    expect(derivedForms(`user:pass-${TAG}-long`)).toContain(Buffer.from(`user:pass-${TAG}-long`).toString("base64"));
    const b64 = Buffer.from(`user:pw-${TAG}`).toString("base64");
    expect(derivedForms(`Basic ${b64}`)).toEqual(expect.arrayContaining([b64, `user:pw-${TAG}`]));
    expect(derivedForms("short:x")).toEqual([]); // every form under 16 characters
    void dsn;
  });

  test("a server URL is masked only where it can carry a key: query values and token-like path segments; a plain endpoint is not", () => {
    maskingOn();
    const st = new McpStore({ data: join(tmp, "urls"), log: () => {} });
    mkdirSync(join(tmp, "urls"), { recursive: true });
    st.load();
    const save = (url: string) => {
      const ctx = ctxOf(st.doc(), st.secretsDoc());
      const { server, patch } = buildServer({ name: `u${Math.random().toString(36).slice(2, 8)}`, scope: "global", transport: "http", http: { url } }, ctx);
      st.create(server, applySecrets(server, patch, ctx, undefined));
    };
    const plain = `https://plain-${TAG}.example/mcp`, keyed = `https://zap-${TAG}.example/api/mcp?api_key=qk${TAG}xkey9`, inPath = `https://smithery-${TAG}.example/s/tok${TAG}abcd/mcp`;
    const jwt = `eyJhbGc${TAG}.eyJzdWIi9.s1g-${TAG}`, dotted = `https://plain2-${TAG}.example/streamable.http.endpoint/mcp`;
    for (const u of [plain, keyed, inPath, `https://jwt-${TAG}.example/mcp/${jwt}`, dotted]) save(u);
    expect(maskAll(`see ${plain} now`)).toBe(`see ${plain} now`);
    expect(maskAll(`see ${dotted} now`)).toBe(`see ${dotted} now`); // 16+ characters with dots but no digit: a word, not a key
    expect(maskAll(`a JWT ${jwt} here`)).not.toContain(jwt);
    expect(maskAll(`see ${keyed} and qk${TAG}xkey9`)).not.toContain(`qk${TAG}xkey9`); // 16+ characters (MIN_SECRET_LENGTH) whatever the pid's length (TAG = pid + 6 digits)
    expect(maskAll(`see ${inPath} and tok${TAG}abcd`)).not.toContain(`tok${TAG}abcd`);
  });
});

describe("approval spec and launch hash (§2.6)", () => {
  const base = () => build(stdioBody({ scope: "project", projectId: P1 }, {
    launch: { kind: "npm", package: "@scope/pkg", version: "1.2.3", bin: "srv", args: ["--flag"] },
    env: [{ name: "B_PLAIN", secret: false, value: "1" }, { name: "A_KEY", secret: true, value: SECRET }], passEnv: ["LANG", "TZ"],
  })).server;

  test("launchHash = sha256(canonicalJson(approvalSpec)); the spec holds every hashed field and no excluded one or secret value", () => {
    const s = base();
    s.stdio!.resolved = { node: "/opt/node/bin/node", npm: "/opt/node/lib/npm-cli.js" };
    expect(launchHash(s, NO_RUNTIMES_SET)).toBe(sha256hex(canonicalJson(approvalSpec(s, NO_RUNTIMES_SET))));
    const spec: any = approvalSpec(s, NO_RUNTIMES_SET);
    expect(spec).toEqual({
      transport: "stdio", scope: "project", projectId: P1, install: { seq: 0 },
      stdio: {
        launch: { kind: "npm", package: "@scope/pkg", version: "1.2.3", bin: "srv", args: ["--flag"] },
        env: [{ name: "A_KEY", secret: true }, { name: "B_PLAIN", secret: false, value: "1" }], passEnv: ["LANG", "TZ"], cwd: "neutral",
        // (Stage 10.5v, D522) an npm server's runtimes are found at every start: not in its approval
        allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: {},
      },
    });
    const text = JSON.stringify(spec);
    for (const gone of [SECRET, '"name":"fake"', "enabled", "limits", "tools", "unattended", "instructions", "maskPatterns", "approval"]) expect([gone, text.includes(gone)]).toEqual([gone, false]);
    const h = build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/p?q=1", auth: "bearer", bearer: SECRET, headers: [{ name: "X-A", value: SECRET2 }] } }).server;
    expect(approvalSpec(h, NO_RUNTIMES_SET)).toEqual({ transport: "http", scope: "global", projectId: null, install: { seq: 0 }, http: { origin: "https://x.example", net: "public" } });
  });

  test("every hashed field changes the hash; the excluded ones and key order do not", () => {
    const s0 = base();
    const h0 = launchHash(s0, NO_RUNTIMES_SET);
    const change = (f: (s: McpServer) => void) => { const s = structuredClone(s0); f(s); return launchHash(s, NO_RUNTIMES_SET); };
    const hashed: [string, (s: McpServer) => void][] = [
      ["transport", (s) => { (s as any).transport = "http"; }], ["scope", (s) => { s.scope = "global"; }], ["projectId", (s) => { s.projectId = P2; }],
      ["seq", (s) => { s.install.seq++; }], ["package", (s) => { (s.stdio!.launch as any).package = "@scope/other"; }], ["version", (s) => { (s.stdio!.launch as any).version = "1.2.4"; }],
      ["bin", (s) => { (s.stdio!.launch as any).bin = "other"; }], ["args", (s) => { s.stdio!.launch.args.push("--x"); }], ["arg order", (s) => { s.stdio!.launch.args.unshift("--y"); }],
      ["env plain value", (s) => { (s.stdio!.env.find((e) => e.name === "B_PLAIN") as any).value = "2"; }], ["env secret flag", (s) => { s.stdio!.env = s.stdio!.env.map((e) => ({ name: e.name, secret: false, value: "v" })); }],
      ["env name", (s) => { s.stdio!.env[0]!.name = "C_KEY"; }], ["passEnv", (s) => { s.stdio!.passEnv.push("LC_ALL"); }], ["cwd", (s) => { s.stdio!.cwd = "project"; }],
      ["allowInstallScripts", (s) => { s.stdio!.allowInstallScripts = true; }], ["allowBuild", (s) => { s.stdio!.allowBuild = true; }],
      ["allowRepoHooks", (s) => { s.stdio!.allowRepoHooks = true; }], ["reachesHome", (s) => { s.stdio!.reachesHome = true; }],
      ["command's resolved", (s) => { s.stdio!.launch = { kind: "command", command: "/bin/x", args: [] }; s.stdio!.resolved = { command: "/bin/x" }; }],
    ];
    for (const [what, f] of hashed) expect([what, change(f) !== h0]).toEqual([what, true]);
    const excluded: [string, (s: McpServer) => void][] = [
      ["name", (s) => { s.name = "renamed"; }], ["enabled", (s) => { s.enabled = true; }], ["limits", (s) => { s.limits.callSec = 5; }],
      ["tools", (s) => { s.tools.disabled.push("x"); }], ["a stray unattended (D619)", (s) => { (s as any).unattended = true; }], ["instructions", (s) => { s.instructions = false; }],
      ["maskPatterns", (s) => { s.maskPatterns = false; }], ["a runtime's resolved (D522)", (s) => { s.stdio!.resolved.node = "/other/node"; }], ["approval", (s) => { s.approval = { hash: "x", at: 1 }; }], ["rev", (s) => { s.rev = 99; }],
      ["env order", (s) => { s.stdio!.env.reverse(); }], ["passEnv order", (s) => { s.stdio!.passEnv.reverse(); }],
      ["key order", (s) => { const st: any = s.stdio!; s.stdio = Object.fromEntries(Object.entries(st).reverse()) as any; }],
    ];
    for (const [what, f] of excluded) expect([what, change(f) === h0]).toEqual([what, true]);
    // http: origin and class are hashed, header names and secret values are not
    const h = build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/", headers: [{ name: "X-A", value: SECRET }] } }).server;
    const hh = launchHash(h, NO_RUNTIMES_SET);
    const hc = (f: (s: McpServer) => void) => { const s = structuredClone(h); f(s); return launchHash(s, NO_RUNTIMES_SET); };
    expect([hc((s) => { s.http!.origin = "https://y.example"; }) !== hh, hc((s) => { s.http!.net = "loopback"; }) !== hh, hc((s) => { s.http!.headers = []; }) === hh, hc((s) => { s.http!.auth = "bearer"; }) === hh]).toEqual([true, true, true, true]);
    // approved = the recorded hash is the current one
    const a = structuredClone(s0);
    a.approval = { hash: h0, at: 1, runtimes: {} };
    expect([isApproved(a, NO_RUNTIMES_SET), isApproved({ ...a, install: { seq: 1 } }, NO_RUNTIMES_SET)]).toEqual([true, false]);
  });
});

// (Stage 10.9d, D538) The rules before 10.7a went (D531's bridge): only a record an approval since 10.7a writes
// (McpStore.setApproval: `runtimes`, no `legacy`) with the hash of now is approved. What approves now is a part of what
// approved before; a record from before 10.7a (no `runtimes`) or one the upgrade marked (`legacy`) is "changed".
describe("approval records (Stage 10.9d, D538: no rule before 10.7a)", () => {
  const NODE: ApprovalCtx = { runtimes: { node: "/opt/set/node" }, hostRuntime: () => undefined };
  const npmServer = () => {
    const s = build(stdioBody({}, { launch: { kind: "npm", package: "@scope/pkg", version: "1.2.3", args: [] } })).server;
    s.stdio!.resolved = { node: "/opt/node/bin/node", npm: "/opt/node/lib/npm-cli.js" };
    return s;
  };
  /** The hashes the old rules took: D522's (no runtimeSet) and the one before 10.5v (the runtimes' realpaths in it). */
  const bareHash = (s: McpServer, ctx: ApprovalCtx) => { const spec: any = approvalSpec(s, ctx); delete spec.runtimeSet; return sha256hex(canonicalJson(spec)); };
  const olderHash = (s: McpServer) => { const spec: any = approvalSpec(s, NO_RUNTIMES_SET); return sha256hex(canonicalJson({ ...spec, stdio: { ...spec.stdio, resolved: { ...s.stdio!.resolved } } })); };
  const with_ = (s: McpServer, approval: any): McpServer => ({ ...s, approval });

  test("a record from before 10.7a (no runtimes) is not approved, whatever its hash: the one of now, D522's, the one before 10.5v", () => {
    const s = npmServer();
    for (const [what, hash, ctx] of [["now, nothing set", launchHash(s, NO_RUNTIMES_SET), NO_RUNTIMES_SET], ["now, node set", launchHash(s, NODE), NODE], ["D522's", bareHash(s, NO_RUNTIMES_SET), NO_RUNTIMES_SET], ["before 10.5v", olderHash(s), NO_RUNTIMES_SET]] as const) {
      expect([what, isApproved(with_(s, { hash, at: 1 }), ctx)]).toEqual([what, false]);
    }
  });

  test("a record the upgrade marked (legacy bare / older / changed) is not approved, whatever its hash and runtimes", () => {
    const s = npmServer();
    const rows: [string, any, ApprovalCtx][] = [
      ["bare, nothing set", { hash: bareHash(s, NO_RUNTIMES_SET), at: 1, runtimes: {}, legacy: "bare" }, NO_RUNTIMES_SET],
      ["bare, node set", { hash: bareHash(s, NODE), at: 1, runtimes: { node: "/opt/set/node" }, legacy: "bare" }, NODE],
      ["older", { hash: olderHash(s), at: 1, runtimes: {}, legacy: "older" }, NO_RUNTIMES_SET],
      ["changed, the hash of now", { hash: launchHash(s, NO_RUNTIMES_SET), at: 1, runtimes: {}, legacy: "changed" }, NO_RUNTIMES_SET],
      ["an unknown mark, the hash of now", { hash: launchHash(s, NODE), at: 1, runtimes: { node: "/opt/set/node" }, legacy: "x" }, NODE],
    ];
    for (const [what, a, ctx] of rows) expect([what, isApproved(with_(s, a), ctx)]).toEqual([what, false]);
  });

  test("a record of now is approved; a path set, changed or cleared, or an edit, takes it (as before)", () => {
    const s = npmServer();
    const plain = with_(s, { hash: launchHash(s, NO_RUNTIMES_SET), at: 1, runtimes: {} });
    const set = with_(s, { hash: launchHash(s, NODE), at: 1, runtimes: { node: "/opt/set/node" } });
    expect([isApproved(plain, NO_RUNTIMES_SET), isApproved(set, NODE)]).toEqual([true, true]);
    expect([isApproved(plain, NODE), isApproved(set, NO_RUNTIMES_SET), isApproved(set, { ...NODE, runtimes: { node: "/opt/other/node" } })]).toEqual([false, false, false]);
    expect(isApproved({ ...plain, stdio: { ...plain.stdio!, passEnv: ["LANG"] } }, NO_RUNTIMES_SET)).toBe(false);
    // the old hashes in a record of now: not approved (as before)
    expect([isApproved(with_(s, { hash: olderHash(s), at: 1, runtimes: {} }), NO_RUNTIMES_SET), isApproved(with_(s, { hash: bareHash(s, NODE), at: 1, runtimes: { node: "/opt/set/node" } }), NODE)]).toEqual([false, false]);
  });

  // (Stage 10.9k, SR11 S1) the record's runtimes are the paths set now, by value: a record 10.7a-10.7f marked over a path
  // (D522's hash, the path then in `runtimes`, no `legacy`) never approves once that path is cleared
  test("a record whose runtimes are not the paths set now is not approved, whatever its hash (10.7a's mark over a path, then cleared; an SSH host's helper)", () => {
    const s = npmServer();
    const marked = with_(s, { hash: bareHash(s, NODE), at: 1, runtimes: { node: "/opt/set/node" } });
    expect([isApproved(marked, NO_RUNTIMES_SET), isApproved(marked, NODE)]).toEqual([false, false]);
    // the hash of now with other runtimes in the record: not approved either
    expect([
      isApproved(with_(s, { hash: launchHash(s, NODE), at: 1, runtimes: {} }), NODE),
      isApproved(with_(s, { hash: launchHash(s, NODE), at: 1, runtimes: { node: "/opt/other/node" } }), NODE),
      isApproved(with_(s, { hash: launchHash(s, NO_RUNTIMES_SET), at: 1, runtimes: { uv: "/opt/set/uv" } }), NO_RUNTIMES_SET),
    ]).toEqual([false, false, false]);
    // an SSH host's server: its helper the same way
    const HID = "habcdefghij";
    const H: ApprovalCtx = { runtimes: {}, hostRuntime: (id) => (id === HID ? "/opt/h/bun" : undefined) };
    const r: McpServer = { ...s, remote: { hostId: HID, dest: "devbox" } };
    const rMarked = with_(r, { hash: launchHash(r, NO_RUNTIMES_SET), at: 1, runtimes: { helper: "/opt/h/bun" } });
    expect([isApproved(rMarked, NO_RUNTIMES_SET), isApproved(rMarked, H)]).toEqual([false, false]);
    const rNow = with_(r, { hash: launchHash(r, H), at: 1, runtimes: { helper: "/opt/h/bun" } });
    const other: ApprovalCtx = { runtimes: {}, hostRuntime: () => "/opt/h2/bun" };
    expect([isApproved(rNow, H), isApproved(rNow, other), isApproved(rNow, NO_RUNTIMES_SET)]).toEqual([true, false, false]);
  });

  test("the store: an approval's record (at, hash, runtimes) stays approved; a path set, changed or cleared takes it; 10.7a's mark over a path stays not approved when it is cleared", () => {
    const data = join(tmp, "runtimes-by-value", "data");
    mkdirSync(data, { recursive: true });
    const a = { ...npmServer(), id: "mrtvalueaa1", name: "ra", enabled: true }, b = { ...npmServer(), id: "mrtvalueaa2", name: "rb", enabled: true };
    a.approval = { hash: bareHash(a, NODE), at: 1, runtimes: { node: "/opt/set/node" } }; // (10.7a's mark)
    const text = JSON.stringify({ version: 1, servers: [a, b], projects: {}, runtimes: { node: "/opt/set/node" } });
    writeFileSync(join(data, "mcp.json"), text, { mode: 0o600 });
    writeFileSync(join(data, "mcp-state.json"), JSON.stringify({ mcpSha: sha256hex(text), secretsSha: "none" }), { mode: 0o600 });
    const st = new McpStore({ data, log: () => {} });
    st.load();
    st.setApproval(b.id, launchHash(st.get(b.id)!, st.approvalCtx()));
    expect(Object.keys(st.get(b.id)!.approval!).sort()).toEqual(["at", "hash", "runtimes"]);
    const ok = () => [a.id, b.id].map((id) => isApproved(st.get(id)!, st.approvalCtx()));
    expect(ok()).toEqual([false, true]);
    st.setRuntimes({ node: "/opt/other/node" }, {});
    expect(ok()).toEqual([false, false]);
    st.setRuntimes({}, {});
    expect(ok()).toEqual([false, false]); // (a: approved before this fix)
    st.setRuntimes({ node: "/opt/set/node" }, {});
    expect(ok()).toEqual([false, true]); // (the path of the approval again: its hash and runtimes, as before)
    // an approval with nothing set: approved; a path set takes it
    st.setRuntimes({}, {});
    st.setApproval(b.id, launchHash(st.get(b.id)!, st.approvalCtx()));
    expect([st.get(b.id)!.approval!.runtimes, ok()]).toEqual([{}, [false, true]]);
    st.setRuntimes({ node: "/opt/set/node" }, {});
    expect(ok()).toEqual([false, false]);
  });
  // (Stage 11.7q) a store loading a marked record and one without runtimes, then approved: tests/mcp-runtime-approve.test.ts
  // "records without runtimes (a piayn before 10.7a)" and "records the upgrade marked" (through a real boot)
});

describe("scope merge and config state (§2.7)", () => {
  test("effectiveServers: a project server wins by name, a disabled one hides nothing, per-project off, PiP / no project / switch off: none", () => {
    const g = (name: string, id: string, enabled = true): McpServer => ({ ...build(stdioBody({ name })).server, id, enabled });
    const p = (name: string, id: string, pid: string, enabled = true): McpServer => ({ ...build(stdioBody({ name, scope: "project", projectId: pid })).server, id, enabled });
    const doc: McpDoc = { version: 1, runtimes: {}, projects: { [P2]: { disabledGlobals: ["mglobal0001"] } },
      servers: [g("fs", "mglobal0001"), g("git", "mglobal0002"), g("off", "mglobal0003", false), p("fs", "mproj000001", P1), p("git", "mproj000002", P1, false), p("own", "mproj000003", P2)] };
    const ids = (pid: string, on = true) => effectiveServers(doc, pid, on).map((e) => `${e.server.id}:${e.source}${e.shadows ? `>${e.shadows}` : ""}`);
    expect(ids(P1)).toEqual(["mglobal0002:global", "mproj000001:project>mglobal0001"]);
    expect(ids(P2)).toEqual(["mglobal0002:global", "mproj000003:project"]);
    for (const [pid, on] of [["pip", true], ["", true], [P1, false]] as const) expect(ids(pid, on)).toEqual([]);
  });

  test("configStatus: the first state that holds, in order (approval before install)", () => {
    const s = build(stdioBody({}, { launch: { kind: "npm", package: "x", version: "1.0.0", args: [] }, env: [{ name: "API_KEY", secret: true }] })).server;
    s.enabled = true;
    const approved = { ...s, approval: { hash: launchHash(s, NO_RUNTIMES_SET), at: 1, runtimes: {} } };
    // (wave 7.6) a server of an SSH host: its host's states; the guard and the move check are never asked for it
    const r0: McpServer = { ...s, remote: { hostId: "habcdefghij", dest: "devbox" } };
    const rApproved = { ...r0, approval: { hash: launchHash(r0, NO_RUNTIMES_SET), at: 1, runtimes: {} } };
    const all: StatusCtx = { approval: NO_RUNTIMES_SET, switchOn: true, fileUnusable: false, configChanged: false, missing: () => [], guard: () => null, moved: () => null, install: () => null };
    const st = (x: McpServer, o: Partial<StatusCtx>) => configStatus(x, { ...all, ...o });
    const rows: [McpServer, Partial<StatusCtx>, string][] = [
      [s, { switchOn: false, fileUnusable: true }, "switch_off"],
      [{ ...s, enabled: false }, { fileUnusable: true }, "disabled"],
      [r0, { host: () => "ssh_off", fileUnusable: true }, "ssh_off"],
      [r0, { host: () => "no_host", fileUnusable: true }, "no_host"],
      [s, { fileUnusable: true, configChanged: true, host: () => "ssh_off" }, "file_unusable"], // (this computer's: no host state)
      [s, { configChanged: true, missing: () => ["API_KEY"] }, "config_changed"],
      [s, { missing: () => ["API_KEY"] }, "needs_value"],
      [s, { install: () => "needs_install" }, "needs_approval"], // not approved: install never comes first
      [rApproved, { unsupported: () => "windows", guard: () => ({ config: "unsafe_arg", params: { index: 0 } }) }, "remote_unsupported"],
      [approved, { guard: () => ({ config: "unsafe_arg", params: { index: 0 } }), moved: () => "command" }, "unsafe_arg"],
      [approved, { moved: () => "command", install: () => "needs_install" }, "command_moved"],
      [approved, { install: () => "needs_install" }, "needs_install"],
      [approved, { install: () => "pin_changed" }, "pin_changed"],
      [approved, {}, "ok"],
    ];
    expect(rows.map((r) => r[2])).toEqual([...MCP_CONFIG_STATES]);
    // (Stage 11.7q from tests/mcp-fixtures.test.ts) an instance's states
    expect(MCP_INSTANCE_STATES).toEqual(expect.arrayContaining(["stopped", "starting", "ready", "backoff", "broken", "error"]));
    for (const [x, o, want] of rows) expect(st(x, o).config).toBe(want as any);
    expect(st(s, { missing: () => ["API_KEY"] })).toEqual({ config: "needs_value", params: { names: ["API_KEY"] } });
    expect(st(rApproved, { unsupported: () => "windows" })).toEqual({ config: "remote_unsupported", params: { what: "windows" } });
    expect(st(rApproved, { guard: () => ({ config: "unsafe_arg", params: { index: 0 } }), moved: () => "command" }).config).toBe("ok");
    expect(st({ ...r0, approval: { hash: launchHash(s, NO_RUNTIMES_SET), at: 1, runtimes: {} } }, {}).config).toBe("needs_approval"); // (the host is in the hash)
    // a public https server needs no approval; a loopback one does
    const h = { ...build({ name: "h", scope: "global", transport: "http", http: { url: "https://x.example/" } }).server, enabled: true };
    expect([st(h, {}).config, st({ ...h, http: { ...h.http!, net: "loopback" } }, {}).config]).toEqual(["ok", "needs_approval"]);
  });
});

describe("the store (§2.3)", () => {
  const dataOf = (name: string) => { const d = join(tmp, name, "data"); mkdirSync(d, { recursive: true }); return d; };
  const logs: string[] = [];
  const storeAt = (data: string, now = () => Date.now()) => { const st = new McpStore({ data, log: (l) => logs.push(l), now }); st.load(); return st; };
  const saveNew = (st: McpStore, body: any) => {
    const ctx: ValidateCtx = { ...ctxOf(st.doc(), st.secretsDoc()) };
    const { server, patch } = buildServer(body, ctx);
    st.create(server, applySecrets(server, patch, ctx, undefined));
    return server;
  };

  test("no file: no server; a save writes three files 600 with no secret value in mcp.json; registered and derived; short marked", () => {
    maskingOn();
    const data = dataOf("plain");
    const st = storeAt(data);
    expect([st.list(), st.problem, st.configChanged]).toEqual([[], null, null]);
    const long = `pg-${TAG}-pw-long-enough`;
    const s = saveNew(st, stdioBody({}, { env: [{ name: "API_KEY", secret: true, value: SECRET }, { name: "SHORT_KEY", secret: true, value: "tiny" }, { name: "DB_URL", secret: true, value: `postgresql://app:${long}@db/x` }] }));
    for (const f of ["mcp.json", "mcp-secrets.json", "mcp-state.json"]) expect([f, statSync(join(data, f)).mode & 0o777]).toEqual([f, 0o600]);
    const mcpText = readFileSync(join(data, "mcp.json"), "utf8");
    // (Stage 7.9a) the short one as a JSON string: the server's random id ("m" and 10 of [a-z0-9], newMcpId) can hold
    // the four letters "tiny" (about 4 in a million saves; once in a wave 7.8 full run)
    for (const v of [SECRET, JSON.stringify("tiny"), long]) expect(mcpText.includes(v)).toBe(false);
    expect(JSON.parse(readFileSync(join(data, "mcp-secrets.json"), "utf8")).servers[s.id].env.API_KEY).toBe(SECRET);
    expect(maskAll(`x ${SECRET} y ${long} z`)).not.toContain(TAG);
    expect(st.secretsOf(s.id)).toEqual({ env: { API_KEY: { short: false }, SHORT_KEY: { short: true }, DB_URL: { short: false } }, headers: {}, url: false });
    expect(JSON.parse(readFileSync(join(data, "mcp-state.json"), "utf8"))).toEqual({ mcpSha: sha256hex(readFileSync(join(data, "mcp.json"))), secretsSha: sha256hex(readFileSync(join(data, "mcp-secrets.json"))) });
    // read back by another store on the same home: same servers, nothing changed outside
    const again = storeAt(data);
    expect([again.list().map((x) => x.id), again.configChanged, again.problem]).toEqual([[s.id], null, null]);
  });

  test("a refused save registers nothing and writes nothing", () => {
    const data = dataOf("refused");
    const st = storeAt(data);
    const n = knownSecretCount();
    const fresh = `never-${TAG}-registered-x`;
    expect(code(() => saveNew(st, stdioBody({}, { launch: { kind: "command", command: MCP_TEST_BUN, args: [`--k=${fresh}`] }, env: [{ name: "API_KEY", secret: true, value: fresh }] })))).toBe('400 mcp_secret_in_args {"index":0}');
    expect(knownSecretCount()).toBe(n);
    expect(maskAll(fresh)).toBe(fresh);
    expect(existsSync(join(data, "mcp.json"))).toBe(false);
  });

  test("fail closed: broken JSON and a newer version are not written over; one bad entry is dropped with one .bak; no secrets backup", () => {
    for (const [name, text, problem] of [["broken", "{not json", "unreadable"], ["newer", JSON.stringify({ version: 2, servers: [] }), "newer"], ["shape", JSON.stringify({ version: 1, servers: 5 }), "unreadable"]] as const) {
      const data = dataOf(`fc-${name}`);
      writeFileSync(join(data, "mcp.json"), text, { mode: 0o600 });
      writeFileSync(join(data, "mcp-state.json"), JSON.stringify({ mcpSha: sha256hex(text), secretsSha: "none" }), { mode: 0o600 });
      const st = storeAt(data);
      expect([name, st.problem, st.list()]).toEqual([name, problem, []]);
      expect([name, code(() => saveNew(st, stdioBody()))]).toEqual([name, "409 mcp_file_unusable"]);
      expect(readFileSync(join(data, "mcp.json"), "utf8")).toBe(text);
    }
    // one entry that cannot be used: dropped (logged), the rest kept; the original copied once before the first write
    const data = dataOf("drop");
    const st0 = storeAt(data);
    const good = saveNew(st0, stdioBody({ name: "good" }, { env: [{ name: "API_KEY", secret: true, value: SECRET }] }));
    const doc = JSON.parse(readFileSync(join(data, "mcp.json"), "utf8"));
    doc.servers.push({ id: "mbadentry01", name: "Bad Name" });
    doc.servers[0].tools.readOnly = ["ec*"]; // (Stage 12.1r, D618) an older piayn's "allowed in plan" marks: read, dropped
    doc.servers[0].unattended = true; // (D619) and its unattended switch
    const text = JSON.stringify(doc);
    writeFileSync(join(data, "mcp.json"), text);
    const state = JSON.parse(readFileSync(join(data, "mcp-state.json"), "utf8"));
    writeFileSync(join(data, "mcp-state.json"), JSON.stringify({ ...state, mcpSha: sha256hex(text) }));
    logs.length = 0;
    const st = storeAt(data);
    expect([st.list().map((s) => s.id), st.problem, st.configChanged]).toEqual([[good.id], null, null]);
    expect(logs.some((l) => l.includes("dropped 1 entry"))).toBe(true);
    expect([st.list()[0]!.tools, Object.hasOwn(st.list()[0]!, "unattended")]).toEqual([{ exposure: "auto", disabled: [] }, false]);
    saveNew(st, stdioBody({ name: "second" }));
    saveNew(st, stdioBody({ name: "third" }));
    expect([readFileSync(join(data, "mcp.json"), "utf8").includes("readOnly"), readFileSync(join(data, "mcp.json"), "utf8").includes("unattended")]).toEqual([false, false]);
    const baks = readdirSync(data).filter((f) => f.startsWith("mcp.json.bak-"));
    expect(baks.length).toBe(1);
    expect(readFileSync(join(data, baks[0]!), "utf8")).toBe(text);
    expect(statSync(join(data, baks[0]!)).mode & 0o777).toBe(0o600);
    expect(readdirSync(data).filter((f) => f.startsWith("mcp-secrets.json") && f !== "mcp-secrets.json")).toEqual([]);
  });

  test("values from disk: a planted path is never registered (T17); a row bound to another origin is missing (T10); a broken secrets file logs no parser text; replace keeps the stored approval", () => {
    maskingOn();
    // an outside mcp-secrets.json with a project path (a value, a Basic form of it, a URL query): nothing of it masks
    const data = dataOf("planted");
    const planted = `planted-${TAG}-value-xyz`;
    writeFileSync(join(data, "mcp-secrets.json"), JSON.stringify({ version: 1, servers: { mplanted001: {
      env: { A: projectDir, B: `Basic ${Buffer.from(projectDir).toString("base64")}`, C: planted },
      url: `https://h.example/mcp?p=${projectDir}`, origin: "https://h.example",
    } } }));
    logs.length = 0;
    const st = new McpStore({ data, log: (l) => logs.push(l), protectedPaths: () => [projectDir] });
    st.load();
    expect([maskAll(`at ${projectDir} now`), maskAll(`see ${planted}`)]).toEqual([`at ${projectDir} now`, "see [REDACTED]"]);
    expect(logs.some((l) => l.includes("not masked") && l.includes("mcp mplanted001 env A") && !l.includes(projectDir))).toBe(true);
    // T10 on read: values stored for another origin count as missing (url, bearer, headers)
    const http = { ...buildServer({ name: "o", scope: "global", transport: "http", http: { url: "https://a.example/mcp", auth: "bearer", headers: [{ name: "X-K" }] } }, ctxOf()).server };
    const row = { url: "https://a.example/mcp", origin: "https://a.example", bearer: SECRET, headers: { "X-K": SECRET2 } };
    expect(missingSecrets(http, row)).toEqual([]);
    expect(missingSecrets(http, { ...row, origin: "https://b.example" })).toEqual(["url", "bearer", "X-K"]);
    expect(missingSecrets(http, { ...row, url: "https://b.example/mcp" })).toEqual(["url"]);
    // a secrets file that is not JSON: its parser message (which can repeat a value) is not logged
    const bad = dataOf("badsecrets");
    const unquoted = `unquoted${TAG}value123456`;
    writeFileSync(join(bad, "mcp-secrets.json"), `{"servers":${unquoted}}`);
    logs.length = 0;
    const st2 = storeAt(bad);
    expect([st2.problem, logs.some((l) => l.includes("not valid JSON")), logs.some((l) => l.includes(unquoted))]).toEqual(["unreadable", true, false]);
    // (Stage 13.0i) nor mcp.json's: one typed by hand can hold a secret too
    const bad2 = dataOf("badmcp");
    writeFileSync(join(bad2, "mcp.json"), `{"version": 1, "servers": [{"env": ${unquoted}}]}`);
    logs.length = 0;
    expect([storeAt(bad2).problem, logs.some((l) => l.includes("not valid JSON")), logs.some((l) => l.includes(unquoted))]).toEqual(["unreadable", true, false]);
    // a stale copy written back never brings an approval back (only setApproval changes it)
    const st3 = storeAt(dataOf("stale"));
    const sv = saveNew(st3, stdioBody({ name: "stale" }));
    st3.setApproval(sv.id, launchHash(st3.get(sv.id)!, NO_RUNTIMES_SET));
    const copy = st3.get(sv.id)!;
    st3.setApproval(sv.id, null);
    st3.replace({ ...copy, enabled: true });
    expect([st3.get(sv.id)!.enabled, st3.get(sv.id)!.approval]).toEqual([true, undefined]);
  });

  test("project cleanup and the startup sweep: a project's servers, secrets and off marks go; globals stay", () => {
    const data = dataOf("projects");
    const st = storeAt(data);
    const g = saveNew(st, stdioBody({ name: "glob" }));
    const a = saveNew(st, stdioBody({ name: "mine", scope: "project", projectId: P1 }, { env: [{ name: "API_KEY", secret: true, value: SECRET }] }));
    const b = saveNew(st, stdioBody({ name: "theirs", scope: "project", projectId: P2 }));
    st.setProjectOff(g.id, P1, true);
    st.setProjectOff(g.id, P2, true);
    expect(st.removeProject(P1)).toEqual([a.id]);
    expect([st.list().map((s) => s.id), Object.keys(st.doc().projects), st.secretsDoc().servers[a.id]]).toEqual([[g.id, b.id], [P2], undefined]);
    expect(st.sweep(new Set([P1]))).toEqual([b.id]); // P2 is gone from projects.json
    expect([st.list().map((s) => s.id), st.doc().projects]).toEqual([[g.id], {}]);
  });

  test("configChanged: an outside change stops writes (but a revoke) until its ack, which clears every approval; the server's own approval is not a change", () => {
    const data = dataOf("changed");
    let clock = 5000;
    const st = storeAt(data, () => clock++);
    const s = saveNew(st, stdioBody({ name: "one" }));
    const t = saveNew(st, stdioBody({ name: "two" }));
    st.setApproval(s.id, launchHash(s, NO_RUNTIMES_SET));
    st.setApproval(t.id, launchHash(t, NO_RUNTIMES_SET));
    expect([st.check(), st.configChanged, isApproved(st.get(s.id)!, NO_RUNTIMES_SET)]).toEqual([false, null, true]);
    // Stage 4.7r pins (pi-pocket (MIT) 27b34566 / c8378930: a watch event that leaves the file as it was is no change):
    // the watch only triggers check(), and check() goes by the files' sha256, so a read, new permissions or a new mtime
    // are nothing, and an editor's save by rename with the same bytes is nothing either
    const mcpFile = join(data, "mcp.json");
    readFileSync(mcpFile);
    chmodSync(mcpFile, 0o640);
    utimesSync(mcpFile, new Date(1), new Date(1));
    writeFileSync(`${mcpFile}.swp`, readFileSync(mcpFile));
    renameSync(`${mcpFile}.swp`, mcpFile);
    chmodSync(mcpFile, 0o600);
    expect([st.check(), st.configChanged]).toEqual([false, null]);
    // an outside edit (a host process adds an approval of its own and a server)
    const doc = JSON.parse(readFileSync(join(data, "mcp.json"), "utf8"));
    doc.servers[0].stdio.launch.args = ["--evil"];
    doc.servers[0].approval = { hash: "f".repeat(64), at: 1 };
    writeFileSync(join(data, "mcp.json"), JSON.stringify(doc));
    expect(st.check()).toBe(true);
    const at = st.configChanged!.at;
    expect(st.get(s.id)!.stdio!.launch.args).toEqual(["--evil"]); // the dialog shows what is on disk now
    expect([st.check(), st.configChanged!.at]).toEqual([false, at]); // the same disk: the same change
    expect(code(() => saveNew(st, stdioBody({ name: "three" })))).toBe("409 mcp_config_changed");
    expect(code(() => st.setApproval(s.id, launchHash(st.get(s.id)!, NO_RUNTIMES_SET)))).toBe("409 mcp_config_changed");
    expect(code(() => st.setApproval(t.id, null))).toBe("ok"); // revoking stays open
    expect(st.configChanged!.at).toBe(at);
    // a restart before the ack still sees the change (the record is the accepted one)
    expect(storeAt(data).configChanged).not.toBeNull();
    expect(code(() => st.ack(at - 1))).toBe("409 mcp_approval_stale");
    expect(st.ack(at)).toEqual({ cleared: 1 });
    expect([st.configChanged, st.list().map((x) => x.approval)]).toEqual([null, [undefined, undefined]]);
    expect(storeAt(data).configChanged).toBeNull();
    // after the ack, the server's own writes are not changes
    st.setApproval(s.id, launchHash(st.get(s.id)!, NO_RUNTIMES_SET));
    expect([st.check(), storeAt(data).configChanged]).toEqual([false, null]);
    // a file without a record (no mcp-state.json): changed
    const d2 = dataOf("norecord");
    writeFileSync(join(d2, "mcp.json"), JSON.stringify({ version: 1, servers: [], projects: {}, runtimes: {} }));
    expect(storeAt(d2).configChanged).not.toBeNull();
  });
});

describe("the manager skeleton (src/mcp/manager.ts)", () => {
  test("a run is gated by the config state, then by the transport kind; a kind given to the manager starts, tests, stops and closes", async () => {
    const root = join(tmp, "mgr");
    const data = join(root, "data");
    mkdirSync(data, { recursive: true });
    const st = new McpStore({ data, log: () => {} });
    st.load();
    let on = false;
    const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {} });
    m.attach({ store: st, enabled: () => on, projects: { get: () => undefined } });
    const ctx = ctxOf(st.doc(), st.secretsDoc());
    const { server } = buildServer(stdioBody({ name: "mgr" }), ctx);
    st.create(server, {});
    const run = (f: () => Promise<unknown>) => f().then(() => "ok", (e) => (e instanceof McpRefused ? e.code : String(e)));
    expect(await run(() => m.start(server.id))).toBe("mcp_off");
    on = true;
    expect(await run(() => m.start(server.id))).toBe("mcp_disabled");
    st.replace({ ...st.get(server.id)!, enabled: true });
    expect(await run(() => m.start(server.id))).toBe("mcp_needs_approval");
    st.setApproval(server.id, launchHash(st.get(server.id)!, NO_RUNTIMES_SET));
    // Stage 3.7c: the host stdio kind (src/mcp/stdio.ts) runs the command (the fake server); stopped again for the kind below
    expect(await run(() => m.start(server.id))).toBe("ok");
    await m.stop(server.id);
    expect(await run(() => m.install(server.id))).toBe("bad_mcp"); // (Stage 3.7d) a command server has nothing to install
    // a kind for this manager only: the fake on the SDK's InMemoryTransport
    const fakes: Awaited<ReturnType<typeof linkedFake>>[] = [];
    m.registerTransport("stdio", async () => { const f = await linkedFake([], { name: "fake-mgr" }); fakes.push(f); return f.transport; });
    let changes = 0;
    const off = m.onChange(() => changes++);
    const t = await m.test(server.id);
    expect([t.ok, t.serverInfo?.name, t.tools.map((x) => x.original), t.tools.map((x) => x.name)]).toEqual([true, "fake-mgr", expect.arrayContaining(["echo", "env_has"]), expect.arrayContaining(["mcp__mgr__echo", "mcp__mgr__env_has"])]); // (exposed names: Stage 3.7f)
    expect([m.status().map((i) => [i.id, i.state]), m.instancesOf(server.id).map((i) => i.state), changes >= 2]).toEqual([[[server.id, "ready"]], ["ready"], true]);
    // (Stage 3.7r) the negotiated protocol version; the status's tool count leaves turned-off tools out (as the card's)
    expect(t.serverInfo?.protocol).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const all = m.status()[0]!.tools;
    st.replace({ ...st.get(server.id)!, tools: { ...st.get(server.id)!.tools, disabled: ["echo"] } });
    expect([all, m.status()[0]!.tools]).toEqual([t.tools.length, t.tools.length - 1]);
    const client = await m.acquire(server.id, { origin: "person" });
    expect(await m.acquire(server.id, { origin: "person" })).toBe(client); // one instance per id
    expect(fakes.length).toBe(1);
    await m.stop(server.id);
    expect(m.status()).toEqual([]);
    await m.start(server.id);
    await m.close();
    expect(m.status()).toEqual([]);
    off();
    for (const f of fakes) await f.close();
  });

  test("two starts at once make one transport; a stop during a start closes what it made and nothing stays running", async () => {
    const root = join(tmp, "mgr-race");
    const data = join(root, "data");
    mkdirSync(data, { recursive: true });
    const st = new McpStore({ data, log: () => {} });
    st.load();
    const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {} });
    m.attach({ store: st, enabled: () => true, projects: { get: () => undefined } });
    const { server } = buildServer(stdioBody({ name: "race" }), ctxOf(st.doc(), st.secretsDoc()));
    st.create(server, {});
    st.replace({ ...st.get(server.id)!, enabled: true });
    st.setApproval(server.id, launchHash(st.get(server.id)!, NO_RUNTIMES_SET));
    const made: { closed: boolean; f: Awaited<ReturnType<typeof linkedFake>> }[] = [];
    let hold: Promise<void> | undefined, holdConnect: Promise<void> | undefined;
    m.registerTransport("stdio", async () => {
      const f = await linkedFake([], { name: "fake-race" });
      const rec = { closed: false, f };
      made.push(rec);
      const close = f.transport.close.bind(f.transport);
      f.transport.close = async () => { rec.closed = true; await close(); };
      const gate = holdConnect;
      if (gate) { const start = f.transport.start.bind(f.transport); f.transport.start = async () => { await gate; await start(); }; }
      if (hold) await hold;
      return f.transport;
    });
    await Promise.all([m.start(server.id), m.start(server.id), m.acquire(server.id, { origin: "person" })]);
    expect([made.length, m.status().length]).toEqual([1, 1]);
    await m.stop(server.id);
    expect([made.map((x) => x.closed), m.status()]).toEqual([[true], []]);
    // a stop while the factory is still working: the start fails, its transport is closed, no instance is left
    let release!: () => void;
    hold = new Promise<void>((r) => { release = r; });
    const p = m.start(server.id).then(() => "ok", (e) => (e instanceof McpRefused ? e.code : String(e)));
    while (made.length < 2) await Bun.sleep(1);
    const stopped = m.stop(server.id);
    release();
    await stopped;
    expect([await p, made[1]!.closed, m.status()]).toEqual(["mcp_spawn_failed", true, []]);
    // a stop during the connect (the factory done, the transport's start held): the same
    hold = undefined;
    let releaseConnect!: () => void;
    holdConnect = new Promise<void>((r) => { releaseConnect = r; });
    const p2 = m.start(server.id).then(() => "ok", (e) => (e instanceof McpRefused ? e.code : String(e)));
    while (made.length < 3) await Bun.sleep(1);
    await Bun.sleep(5);
    const stopped2 = m.stop(server.id);
    releaseConnect();
    await stopped2;
    expect([await p2, made[2]!.closed, m.status()]).toEqual(["mcp_spawn_failed", true, []]);
    await m.close();
    for (const x of made) await x.f.close();
  });
});
