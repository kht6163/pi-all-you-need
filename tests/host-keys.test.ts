// Stage 6.4t (D352, D348): the owner's keys outside $PIAYN_HOME are masked. With the sandbox gone an agent runs as the
// owner and can read Pi's own files (~/.pi/agent: auth.json's provider keys and OAuth tokens, models.json, mcp.json,
// mcp-auth.json, an extension's file such as cliproxyapi.json); exec masking hides only values the server knows, so a
// `cat ~/.pi/agent/auth.json` reached the model, the stored transcript and the screen as it was. Now the server reads
// those files when it starts and whenever one changes (src/host-keys.ts) and registers their secret values: here a
// project's agent (its HOME the test home's, as every project's commands get) cats them and gets [REDACTED] in its
// tool result, the stored entry, the stub model's answer (what it was given) and the database's bytes; the server's
// log names the file, never a value. Which values (piAgentSecrets) and when (createHostKeys) in process.
// Stage 6.4u (D352): and gh's tokens: one gh stored in plain text in its hosts.yml (insecure storage), and the one it
// keeps in the keyring (its default), which the server asks gh for (src/github.ts createGhTokenReader: `gh auth token
// --hostname H [--user U] --no-refresh`, its own argv that neither gh allowlist takes, through the gh runners' checks,
// without GH_TOKEN). Here the fake gh (tests/fixtures/fake-gh) answers from files of the test's gh config folder; the
// agent cats them and gets [REDACTED].
// Every value here is made up (at most 42 characters: code rules §1); no real ~/.pi/agent, gh config or keyring is
// read: the server's HOME is the test home's (tests/helpers/server.ts hostHomeEnv), NO_PI_DIR drops a
// PI_CODING_AGENT_DIR of the caller's, the gh is the fake and its config folder the test's.
// Run:
//   bun test tests/host-keys.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowedGhArgs, allowedGhTokenArgs, createGhChecks, createGhTokenReader, ghEnv, ghTokenArgs, type GhTokenReader } from "../src/github.ts";
import { allowedGhWriteArgs } from "../src/github-write.ts";
import { createHostKeys, ghHostsOf, piAgentDir, piAgentLabel, piAgentSecrets } from "../src/host-keys.ts";
import { containsKnownSecret, maskExec } from "../src/mask.ts";
import ts from "typescript";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { fileNode } from "./helpers/fn-ast.ts";
import { callSites, lit, nodesIn } from "./helpers/ts-calls.ts";
import { client, sh, waitReply, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-host-keys-");
/** A made-up key: key material (a run of 20+ letters and digits), at most 42 characters. */
const fake = (n: string) => `hk${n}x${TAG}Zq9xW7k`;
const valuesOf = (name: string, doc: unknown) => piAgentSecrets(name, JSON.stringify(doc, null, 2)).values.map((x) => x.value);
const sorted = (a: string[]) => [...a].sort();

describe("piAgentSecrets: which values of Pi's files are secrets", () => {
  test("auth.json (Pi's: api_key and oauth entries): the key, the env's secret values, access and refresh; never type, expires, an account id, a config env", () => {
    expect(fake("abc").length).toBeLessThanOrEqual(42);
    const doc = {
      anthropic: { type: "oauth", access: fake("a1"), refresh: fake("r1"), expires: 1, accountId: fake("id1") },
      openai: { type: "api_key", key: fake("k1") },
      bedrock: { type: "api_key", env: { AWS_SECRET_ACCESS_KEY: fake("e1"), AWS_ACCESS_KEY_ID: fake("e2"), AWS_REGION: "eu-central-1-region", AWS_WEB_IDENTITY_TOKEN_FILE: "/var/run/token-file-x" } },
      // (cliproxyapi's own sign-in: its refresh is the address it was given, encoded: masked as Pi's refresh all the same)
      cliproxyapi: { type: "oauth", access: fake("a2"), refresh: "cliproxyapi:aHR0cDovLzEyNy4wLjAuMTo4MzE3", expires: 2 },
    };
    expect(sorted(valuesOf("auth.json", doc))).toEqual(sorted([fake("a1"), fake("a2"), fake("e1"), fake("k1"), fake("r1"), "cliproxyapi:aHR0cDovLzEyNy4wLjAuMTo4MzE3"]));
    // the label is the file's name only (never a JSON path: an mcp-auth.json key holds a URL)
    expect(new Set(piAgentSecrets("auth.json", JSON.stringify(doc)).values.map((x) => x.label))).toEqual(new Set(["auth.json"]));
  });

  test("models.json, cliproxyapi.json: an apiKey, a credential header and its bare token; never a reference Pi resolves, an env variable's name; the literal around a reference, Pi's $$ and $! as written and as read", () => {
    const models = { providers: {
      lit: { baseUrl: "http://127.0.0.1:8317/v1", apiKey: fake("m1"), headers: { Authorization: `Bearer ${fake("h1")}`, "X-Title": "a long harmless title" } },
      env: { apiKey: "$OPENAI_API_KEY_SOMEWHERE", headers: { "x-api-key": "${HEADER_KEY_SOMEWHERE}" } },
      cmd: { apiKey: "!op read op://vault/item/credential" },
      name: { apiKey: "ANTHROPIC_API_KEY" },
      mixed: { apiKey: `${fake("m2")}\${KEY_SUFFIX}` },
      escaped: { apiKey: `Xk9$$${fake("m3")}` },
    } };
    expect(sorted(valuesOf("models.json", models))).toEqual(sorted([fake("h1"), `Bearer ${fake("h1")}`, fake("m1"), fake("m2"), `Xk9$$${fake("m3")}`, `Xk9$${fake("m3")}`]));
    expect(valuesOf("cliproxyapi.json", { baseUrl: "http://127.0.0.1:8317", apiKey: fake("c1"), fast: false, pause: false })).toEqual([fake("c1")]);
  });

  test("mcp.json, mcp-auth.json: an env's secret, a flag's value in args, an address's password and secret query value, OAuth tokens (id_token too) and a client's secret, numbered keys, a list under a secret's name", () => {
    const mcp = { mcpServers: {
      tools: { command: "uvx", args: ["tools-mcp", "--port", "8123456789012345", "--api-key", fake("f1"), `--token=${fake("f2")}`, "--verbose"], env: { TOOLS_API_KEY: fake("t1"), TOOLS_HOME_DIR: "/home/someone/tools", DB_PASS: fake("t2"), KEYBOARD_LAYOUT: "us-international-qwerty" } },
      db: { command: "pg-mcp", args: [`postgresql://app:${fake("u1")}@db.local:5432/app`], env: { DATABASE_URL: `postgres://u:${fake("u2")}@h/db` } },
      docs: { url: `https://example.com/mcp?api_key=${fake("q1")}&x=1`, headers: { Authorization: "Bearer ${DOCS_TOKEN}" } },
      reg: { url: "https://mcp.example.com/mcp", oauth: { clientId: "my-client-identifier", clientSecret: fake("s1"), callbackPort: 8765 } },
    } };
    expect(sorted(valuesOf("mcp.json", mcp))).toEqual(sorted([fake("f1"), fake("f2"), fake("q1"), fake("s1"), fake("t1"), fake("t2"), fake("u1"), fake("u2")]));
    const mcpAuth = { "sentry|https://mcp.sentry.dev/mcp": { tokens: { access_token: fake("o1"), refresh_token: fake("o2"), id_token: fake("o4"), token_type: "Bearer-type-name-x", expires_in: 3600 }, client: { client_id: fake("cid"), client_secret: fake("o3") } } };
    expect(sorted(valuesOf("mcp-auth.json", mcpAuth))).toEqual(sorted([fake("o1"), fake("o2"), fake("o3"), fake("o4")]));
    expect(sorted(valuesOf("x.json", { apiKeys: [fake("l1"), "not a key at all, words"], key1: fake("n1"), apiKey2: fake("n2"), keyId: fake("kid"), tokenUrl: "https://auth.example.com/token", maxTokens: 64000 }))).toEqual(sorted([fake("l1"), fake("n1"), fake("n2")]));
    // a JSON object inside a string (a service account's credentials): its secrets too (never its key id), the whole
    // string as a credential's, and as the file writes it
    const blob = JSON.stringify({ type: "service_account", private_key_id: fake("g0"), client_email: "a@b.iam.gserviceaccount.com", private_key: fake("g1") });
    expect(sorted(valuesOf("x.json", { GOOGLE_CREDENTIALS_JSON: blob }))).toEqual(sorted([blob, JSON.stringify(blob).slice(1, -1), fake("g1")]));
  });

  test("settings and the like: nothing (a key binding, a model, paths, a config name beside a secret word, a key word with a value that is no key, a public key, a short value)", () => {
    expect(valuesOf("settings.json", { defaultModel: "claude-sonnet-4-5-20250929", shellPath: "/usr/bin/bash-long-path", packages: ["npm:@router-for-me/pi-cliproxyapi-provider"], lastChangelogVersion: "0.70.1-something" })).toEqual([]);
    expect(valuesOf("keybindings.json", { "app.interrupt": "ctrl+shift+alt+escape", key: "ctrl+shift+alt+delete", keys: ["ctrl+shift+alt+insert"] })).toEqual([]);
    expect(valuesOf("trust.json", { "/home/someone/project-with-a-long-name": "trusted-forever-x" })).toEqual([]);
    expect(valuesOf("ext.json", { secretsManager: "aws-secretsmanager", tokenLocation: "authorization_header", cookieDomain: "service.example.com", tokenIssuer: "https://issuer.example.com", passwordManager: "1password-desktop-app", key: "gpt-5.1-codex-max-2025", auth: "oauth2-client-credentials", publicKey: fake("pk"), sshKey: "/home/someone/.ssh/id_ed25519" })).toEqual([]);
    expect(piAgentSecrets("cliproxyapi.json", JSON.stringify({ apiKey: "12345" }))).toEqual({ values: [], short: 1 });
    expect(piAgentSecrets("broken.json", `{"apiKey": "${fake("b1")}"`)).toEqual({ values: [], short: 0 });
  });

  test("a value the file escapes: also as the file writes it (JSON.stringify's \\n, another writer's \\/ and \\u), a PEM's body lines on their own", () => {
    const pem = `-----BEGIN KEY-----\n${fake("p1")}\n${fake("p2")}\n-----END KEY-----`;
    const text = JSON.stringify({ privateKey: pem });
    expect(sorted(piAgentSecrets("x.json", text).values.map((x) => x.value))).toEqual(sorted([pem, JSON.stringify(pem).slice(1, -1), fake("p1"), fake("p2")]));
    // (a header line is no key material: never registered alone)
    const slashed = `{"apiKey": "ab\\/${fake("p3")}", "token": "\\u0041${fake("p4")}"}`;
    expect(sorted(piAgentSecrets("x.json", slashed).values.map((x) => x.value))).toEqual(sorted([`ab/${fake("p3")}`, `ab\\/${fake("p3")}`, `A${fake("p4")}`, `\\u0041${fake("p4")}`]));
  });

  test("piAgentDir: PI_CODING_AGENT_DIR (absolute), else $HOME/.pi/agent; the log's name for it", () => {
    expect([piAgentDir({ HOME: "/h" }), piAgentDir({ HOME: "/h", PI_CODING_AGENT_DIR: "/p" }), piAgentDir({ PI_CODING_AGENT_DIR: "rel" }), piAgentDir({})]).toEqual(["/h/.pi/agent", "/p", undefined, undefined]);
    expect([piAgentLabel({ HOME: "/h" }), piAgentLabel({ PI_CODING_AGENT_DIR: "/p" })]).toEqual(["~/.pi/agent", "$PI_CODING_AGENT_DIR"]);
  });
});

describe("createHostKeys: at once, and as the files change", () => {
  test("registers at once; a changed file is read again; one that will not do is logged by name only; a folder made later is found; nothing throws", () => {
    maskingOn();
    const dir = join(tmp, "unit", "agent");
    const logs: string[] = [];
    // no folder yet: nothing, no error
    const keys = createHostKeys({ piDir: dir, log: (l) => logs.push(l), checkMs: 0, watch: false });
    expect([keys.registered, logs]).toEqual([0, []]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "api_key", key: fake("u1") } }));
    writeFileSync(join(dir, "broken.json"), `{"apiKey": "${fake("u2")}"`);
    writeFileSync(join(dir, "notes.txt"), `apiKey=${fake("u3")}`);
    keys.check();
    expect([containsKnownSecret(fake("u1")), containsKnownSecret(fake("u2")), containsKnownSecret(fake("u3"))]).toEqual([true, false, false]);
    expect(maskExec(`x ${fake("u1")} y`)).toBe("x [REDACTED] y");
    expect(logs).toEqual(["masking: ~/.pi/agent/auth.json read: 1 value(s) masked", "masking: ~/.pi/agent/broken.json not read (not JSON)"]);
    // the same versions again: nothing read, nothing logged
    keys.check();
    expect(logs).toHaveLength(2);
    // a rotation (as Pi writes it: a new file renamed over the old one)
    writeFileSync(join(dir, "auth.json.tmp"), JSON.stringify({ p: { type: "oauth", access: fake("u4"), refresh: fake("u5"), expires: 9 } }));
    renameSync(join(dir, "auth.json.tmp"), join(dir, "auth.json"));
    writeFileSync(join(dir, "broken.json"), `{"apiKey": "${fake("u2")}"}`);
    keys.check();
    expect([fake("u2"), fake("u4"), fake("u5")].map(containsKnownSecret)).toEqual([true, true, true]);
    expect(containsKnownSecret(fake("u1"))).toBe(true); // (never dropped)
    // a link to a file of another folder (a dotfile manager's): followed; a big file, a FIFO, a folder named *.json, one
    // that cannot be read: not read, said once each, the server runs on (the FIFO never blocks)
    writeFileSync(join(tmp, "unit", "elsewhere.json"), JSON.stringify({ apiKey: fake("u6") }));
    symlinkSync(join(tmp, "unit", "elsewhere.json"), join(dir, "linked.json"));
    writeFileSync(join(dir, "big.json"), `{"apiKey": "${fake("u7")}", "pad": "${"x".repeat(1024 * 1024)}"}`);
    expect(Bun.spawnSync(["mkfifo", join(dir, "fifo.json")]).exitCode).toBe(0);
    mkdirSync(join(dir, "folder.json"));
    writeFileSync(join(dir, "locked.json"), JSON.stringify({ apiKey: fake("u8") }), { mode: 0o000 });
    keys.check();
    keys.check();
    expect([fake("u6"), fake("u7"), fake("u8")].map(containsKnownSecret)).toEqual([true, false, process.getuid?.() === 0]);
    const unread = (f: string) => `masking: ~/.pi/agent/${f} not read (not a regular file of at most 1048576 bytes, or unreadable)`;
    expect(logs.slice(2)).toEqual(["masking: ~/.pi/agent/auth.json read: 2 value(s) masked", "masking: ~/.pi/agent/broken.json read: 1 value(s) masked",
      unread("big.json"), unread("fifo.json"), unread("folder.json"), "masking: ~/.pi/agent/linked.json read: 1 value(s) masked", unread("locked.json")]);
    expect(logs.join("\n")).not.toContain(TAG); // (no value, and no file's text)
    keys.close();
    // the folder gone: nothing, no error
    rmSync(dir, { recursive: true, force: true });
    keys.check();
  });

  test("at most maxValues values in all, each counted once (a file read again gives the same ones); the cap said once", () => {
    maskingOn();
    const dir = join(tmp, "capped", "agent");
    mkdirSync(dir, { recursive: true });
    const logs: string[] = [];
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "oauth", access: fake("c1"), refresh: fake("c2"), expires: 1 } }));
    const keys = createHostKeys({ piDir: dir, log: (l) => logs.push(l), checkMs: 0, watch: false, maxValues: 3 });
    // read again (a new version, the same values): none counted twice
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "oauth", access: fake("c1"), refresh: fake("c2"), expires: 22 } }));
    keys.check();
    expect(keys.registered).toBe(2);
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "oauth", access: fake("c3"), refresh: fake("c4"), expires: 333 } }));
    keys.check();
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "oauth", access: fake("c5"), refresh: fake("c6"), expires: 4444 } }));
    keys.check();
    expect([keys.registered, [fake("c3"), fake("c4"), fake("c5")].map(containsKnownSecret)]).toEqual([3, [true, false, false]]);
    expect(logs.filter((l) => l.includes("no more are taken"))).toEqual(["masking: 3 values of the owner's key files are masked; no more are taken until the server restarts"]);
    keys.close();
  });

  test("the folder's watch: a new file is read without a call to check()", async () => {
    maskingOn();
    const dir = join(tmp, "watched", "agent");
    mkdirSync(dir, { recursive: true });
    const keys = createHostKeys({ piDir: dir, log: () => {}, checkMs: 0 });
    try {
      // (Stage 10.6q) first the watch is up: on macOS bun's fs.watch is an FSEvents stream that its own thread starts
      // ("since now") after watch() returned (bun 1.4.3 src/runtime/node/fs_events.rs), so a write right after
      // createHostKeys was never seen there (checkMs 0 turns off the CHECK_MS look that reads it in the server); a
      // file of ours written until the watch has read it (Linux: the first write)
      await poll("the watch up", () => {
        writeFileSync(join(dir, "probe.json"), JSON.stringify({ p: { type: "api_key", key: fake("w0") } }));
        return containsKnownSecret(fake("w0"));
      }, { ms: 5_000, every: 100 });
      writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "api_key", key: fake("w1") } }));
      await poll("the new file registered", () => containsKnownSecret(fake("w1")), { ms: 5_000 });
    } finally { keys.close(); }
  });
});

describe("(Stage 6.4u) gh's token: the argv, hosts.yml, the reader, the rounds", () => {
  const FAKE_GH = join(ROOT, "tests/fixtures/fake-gh");
  /** A gh config folder for the fake gh: hosts.yml's text, stored tokens per "host" or "host-user". */
  const ghFolder = (name: string, hosts: string, tokens: Record<string, string>) => {
    const dir = join(tmp, name);
    mkdirSync(join(dir, "fake"), { recursive: true });
    writeFileSync(join(dir, "hosts.yml"), hosts);
    for (const [k, v] of Object.entries(tokens)) writeFileSync(join(dir, "fake", `auth-token-${k}`), `${v}\n`);
    return dir;
  };
  /** The server's checks and the reader over the fake gh with config `dir` (GH_TOKEN set: never passed on). */
  const readerFor = (dir: string, o: { perHour?: number; path?: string } = {}) => {
    const env = ghEnv({ PATH: process.env.PATH, HOME: join(tmp, "gh-home"), GH_CONFIG_DIR: dir, GH_TOKEN: `ghp_${fake("env")}` });
    const checks = createGhChecks({ path: o.path ?? FAKE_GH, cwd: join(dir, "run"), env, log: () => {} });
    return createGhTokenReader({ checks, env, ...(o.perHour ? { perHour: o.perHour } : {}) });
  };
  const records = (dir: string) => { try { return readFileSync(join(dir, "gh.log"), "latin1").split("\x1f").filter(Boolean).map((r) => { const [a, b] = r.split("\x1e"); return { args: a!.split("\0").slice(5, -1), tokens: b!.split("\0").slice(0, 3) }; }); } catch { return []; } };

  test("the argv: `auth token --hostname H [--user U] --no-refresh` only; neither gh allowlist takes it, it takes none of theirs", () => {
    expect(ghTokenArgs("github.com")).toEqual(["auth", "token", "--hostname", "github.com", "--no-refresh"]);
    expect(ghTokenArgs("ghe.example.com", "some-one")).toEqual(["auth", "token", "--hostname", "ghe.example.com", "--user", "some-one", "--no-refresh"]);
    for (const bad of [["github.com", "a b"], ["Example.COM"], ["127.0.0.1"], ["github.com", "--hostname"], ["x.github.com"]] as [string, string?][]) expect(() => ghTokenArgs(...bad)).toThrow();
    for (const a of [ghTokenArgs("github.com"), ghTokenArgs("ghe.example.com", "u1")]) expect([allowedGhTokenArgs(a), allowedGhArgs(a), allowedGhWriteArgs(a)]).toEqual([true, false, false]);
    // (a gh before 2.103, which does not know the flag, predates refreshable tokens: the same argv without it)
    expect(ghTokenArgs("github.com", "u1", false)).toEqual(["auth", "token", "--hostname", "github.com", "--user", "u1"]);
    for (const a of [ghTokenArgs("github.com", undefined, false), ghTokenArgs("github.com", "u1", false)]) expect([allowedGhTokenArgs(a), allowedGhArgs(a), allowedGhWriteArgs(a)]).toEqual([true, false, false]);
    for (const a of [["auth", "token"], ["auth", "token", "--hostname"], ["auth", "token", "--hostname", "github.com", "--no-refresh", "-u", "x"], ["auth", "token", "--hostname", "github.com", "--user", "--no-refresh"], ["auth", "token", "--user", "u1", "--hostname", "github.com"], ["auth", "status"], ["api", "user", "--jq", ".login"], ["api", "--method", "POST", "repos/o/n/issues/1/comments", "--input", "-"]]) expect(allowedGhTokenArgs(a)).toBe(false);
  });

  test("hosts.yml: the accounts to ask for (keyring), the tokens stored in plain text, a host gh cannot be asked about, not YAML", () => {
    expect(ghHostsOf("github.com:\n    users:\n        alice:\n        bob-2:\n    git_protocol: https\n    user: alice\nghe.example.com:\n    users:\n        carol:\n            oauth_token: gho_plain1xyz0123456789\n    oauth_token: gho_plain1xyz0123456789\n    user: carol\n")).toEqual([
      { host: "github.com", tokens: [], ask: ["alice", "bob-2"] },
      { host: "ghe.example.com", tokens: ["gho_plain1xyz0123456789", "gho_plain1xyz0123456789"], ask: [] },
    ]);
    // gh before accounts (one per host): the host's token, or none (the active account is asked for)
    expect(ghHostsOf("github.com:\n    oauth_token: 'gho_old0123456789abcdef'\n    user: x\nghe.corp.example:\n    user: y\n")).toEqual([{ host: "github.com", tokens: ["gho_old0123456789abcdef"], ask: [] }, { host: "ghe.corp.example", tokens: [], ask: [undefined] }]);
    expect(ghHostsOf("not_a_host:\n    users:\n        a:\nGitHub.com:\n    user: z\ngithub.com:\n    users:\n        \"bad name\":\n        ok:\n")).toEqual([{ host: "not_a_host", tokens: [], ask: [] }, { host: "GitHub.com", tokens: [], ask: [] }, { host: "github.com", tokens: [], ask: ["ok"] }]);
    // only GitHub-shaped tokens (an agent can write hosts.yml: a common string would be masked, and refuse tool calls,
    // in every session), under any key ending in "token" (a refresh token beside it); an account whose value is no
    // token is asked for
    expect(ghHostsOf("github.com:\n    users:\n        alice:\n            oauth_token: \"a line of ordinary code here();\"\n        bob:\n            oauth_token: gho_bob0123456789abcdefgh\n            oauth_refresh_token: ghr_bob0123456789abcdefgh\n")).toEqual([{ host: "github.com", tokens: ["gho_bob0123456789abcdefgh", "ghr_bob0123456789abcdefgh"], ask: ["alice"] }]);
    let bomb = "a0: &a0 [x, x, x, x, x, x, x, x, x, x]\n";
    for (let i = 1; i < 12; i++) bomb += `a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(", ")}]\n`;
    expect([ghHostsOf("{ not: [yaml"), ghHostsOf(bomb), ghHostsOf("- a\n- b\n"), ghHostsOf("")]).toEqual([[], [], [], []]);
  });

  test("the reader: the stored token per host and account, without GH_TOKEN and never a refresh; nothing for none stored, a token that is no token, no gh, gh's config with an http_unix_socket (the server's checks), the budget", async () => {
    const dir = ghFolder("gh-reader", "github.com:\n    users:\n        alice:\n", { "github.com": `gho_${fake("r1")}`, "github.com-alice": `gho_${fake("r2")}`, "ghe.example.com": "two words\nand lines that are no token" });
    const read = readerFor(dir);
    expect(await read("github.com")).toBe(`gho_${fake("r1")}`);
    expect(await read("github.com", "alice")).toBe(`gho_${fake("r2")}`);
    expect([await read("github.com", "bob"), await read("ghe.example.com"), await read("ghe.other.example"), await read("not a host"), await read("github.com", "a b")]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    const r = records(dir);
    expect(r.map((x) => x.args)).toEqual([["auth", "token", "--hostname", "github.com", "--no-refresh"], ["auth", "token", "--hostname", "github.com", "--user", "alice", "--no-refresh"], ["auth", "token", "--hostname", "github.com", "--user", "bob", "--no-refresh"], ["auth", "token", "--hostname", "ghe.example.com", "--no-refresh"], ["auth", "token", "--hostname", "ghe.other.example", "--no-refresh"]]);
    expect(r.every((x) => x.tokens.join("") === "")).toBe(true); // (GH_TOKEN, GITHUB_TOKEN, GH_ENTERPRISE_TOKEN: none)
    // no gh; gh's config sending its requests to a socket (the server's checks; Stage 6.5j, D354: no project guard); the budget
    expect(await readerFor(dir, { path: join(tmp, "no-gh") })("github.com")).toBeUndefined();
    writeFileSync(join(dir, "config.yml"), "http_unix_socket: /nowhere/s.sock\n");
    try { expect(await readerFor(dir)("github.com")).toBeUndefined(); } finally { rmSync(join(dir, "config.yml")); }
    const once = readerFor(dir, { perHour: 1 });
    expect([await once("github.com"), await once("github.com")]).toEqual([`gho_${fake("r1")}`, undefined]);
  });

  test("the reader: a gh before 2.103 (\"unknown flag: --no-refresh\") is asked once more without the flag; a signal kills the gh it waits for", async () => {
    const dir = ghFolder("gh-old", "github.com:\n    user: x\n", { "github.com": `gho_${fake("o1")}` });
    writeFileSync(join(dir, "fake", "old-gh"), "");
    const read = readerFor(dir);
    expect(await read("github.com")).toBe(`gho_${fake("o1")}`);
    expect(records(dir).map((x) => x.args)).toEqual([["auth", "token", "--hostname", "github.com", "--no-refresh"], ["auth", "token", "--hostname", "github.com"]]);
    // (a gh that knows the flag and fails otherwise: not asked again)
    rmSync(join(dir, "fake", "old-gh"));
    expect(await read("github.com", "nobody")).toBeUndefined();
    expect(records(dir)).toHaveLength(3);
    // the caller's signal (the server stopping): the gh is killed, the answer undefined at once
    writeFileSync(join(dir, "fake", "auth-sleep"), "8");
    const ac = new AbortController();
    const t0 = Date.now();
    const asked = read("github.com", undefined, ac.signal);
    await poll("the gh asked", () => records(dir).length === 4);
    ac.abort();
    expect(await asked).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(10_000);
    rmSync(join(dir, "fake", "auth-sleep"));
  });

  test("createHostKeys: hosts.yml's plain-text token at once, the keyring's asked for (ready settles after), again when hosts.yml changes and after ghAskMs; the log says counts and hosts only", async () => {
    maskingOn();
    const dir = ghFolder("gh-rounds", "github.com:\n    users:\n        alice:\nghe.example.com:\n    oauth_token: gho_" + fake("p1") + "\n", { "github.com-alice": `gho_${fake("k1")}` });
    const logs: string[] = [];
    const read = readerFor(dir);
    let asks = 0;
    const counting: GhTokenReader = (h, u) => { asks++; return read(h, u); };
    const keys = createHostKeys({ piDir: undefined, log: (l) => logs.push(l), checkMs: 0, watch: false, ghConfigDir: dir, ghToken: counting, ghAskMs: 60_000 });
    expect(containsKnownSecret(`gho_${fake("p1")}`)).toBe(true); // (at once: no gh asked)
    await keys.ready;
    expect([asks, containsKnownSecret(`gho_${fake("k1")}`)]).toEqual([1, true]);
    expect(logs).toEqual(["masking: gh's hosts.yml read: 1 token(s) masked", "masking: gh's stored token(s) masked: 1 (github.com)"]);
    // the same hosts.yml, within ghAskMs: not asked again
    keys.check();
    await keys.ready;
    expect(asks).toBe(1);
    // another account signed in (gh writes hosts.yml): asked for both; only the new token is said
    writeFileSync(join(dir, "fake", "auth-token-github.com-bob"), `gho_${fake("k2")}\n`);
    writeFileSync(join(dir, "hosts.yml"), "github.com:\n    users:\n        alice:\n        bob:\n");
    keys.check();
    await poll("bob's token asked for", () => containsKnownSecret(`gho_${fake("k2")}`));
    await poll("the round over", () => logs.length === 3 && asks === 3);
    expect(logs[2]).toBe("masking: gh's stored token(s) masked: 1 (github.com)");
    keys.close();
    // after ghAskMs (a token gh refreshed in its keyring alone): asked again with no change to hosts.yml
    const k2 = createHostKeys({ piDir: undefined, log: () => {}, checkMs: 0, watch: false, ghConfigDir: dir, ghToken: counting, ghAskMs: 1 });
    await k2.ready;
    const before = asks;
    writeFileSync(join(dir, "fake", "auth-token-github.com-alice"), `gho_${fake("k3")}\n`);
    await Bun.sleep(5);
    k2.check();
    await poll("asked again", () => asks >= before + 2 && containsKnownSecret(`gho_${fake("k3")}`));
    k2.close();
    expect(logs.join("\n")).not.toContain(TAG);
  });

  test("createHostKeys: a round that got no token (signed out, a locked keyring's time limit) is said once and not repeated until hosts.yml changes; the server's Enterprise tokens; close() ends the ask in flight", async () => {
    maskingOn();
    const dir = ghFolder("gh-none", "github.com:\n    users:\n        nobody:\n", {});
    const logs: string[] = [];
    let asks = 0, last: Promise<string | undefined> = Promise.resolve(undefined);
    const read = readerFor(dir);
    const counting: GhTokenReader = (h, u, sig) => { asks++; return (last = read(h, u, sig)); };
    const keys = createHostKeys({ piDir: undefined, log: (l) => logs.push(l), checkMs: 0, watch: false, ghConfigDir: dir, ghToken: counting, ghAskMs: 1, env: { GH_ENTERPRISE_TOKEN: fake("ent1"), GITHUB_ENTERPRISE_TOKEN: fake("ent2") } });
    expect([containsKnownSecret(fake("ent1")), containsKnownSecret(fake("ent2"))]).toEqual([true, true]);
    await keys.ready;
    await Bun.sleep(5);
    keys.check();
    keys.check();
    await keys.ready;
    expect([asks, logs]).toEqual([1, ["masking: gh gave no token for 1 of 1 account(s) in hosts.yml (signed out, no gh, refused or no answer); not asked again until hosts.yml changes"]]);
    // hosts.yml changes (a sign-in): asked again; a gh that hangs is killed by close()
    writeFileSync(join(dir, "fake", "auth-sleep"), "8");
    writeFileSync(join(dir, "hosts.yml"), "github.com:\n    users:\n        nobody:\n        somebody:\n");
    keys.check();
    await poll("the gh asked", () => records(dir).length === 2);
    const t0 = Date.now();
    keys.close();
    // (the gh sleeping 8 s is killed: its ask ends at once, no token)
    expect(await last).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(5_000);
    rmSync(join(dir, "fake", "auth-sleep"));
  });

  test("src/: only the server makes the token reader (src/server.ts), nothing else calls gh's `auth token`", () => {
    const { readdirSync: ls } = require("node:fs");
    const files: string[] = (ls(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
    // (Stage 11.7b, D585: the calls and argument lists as the parser reads them) a call of createGhTokenReader; "auth"
    // then "token" side by side in an array or a call's arguments
    const parsed = new Map(files.map((f) => [f, fileNode(`src/${f}`)] as const)); // (each file parsed once)
    const makers = files.filter((f) => callSites(parsed.get(f)!).some((c) => c.callee === "createGhTokenReader"));
    expect(makers.sort()).toEqual(["server.ts"]); // (github.ts defines it)
    const lists = (f: string) => [...nodesIn(parsed.get(f)!, ts.isArrayLiteralExpression).map((a) => a.elements), ...callSites(parsed.get(f)!).map((c) => c.args)];
    const authToken = files.filter((f) => lists(f).some((l) => l.some((e, i) => lit(e) === "auth" && lit(l[i + 1]) === "token")));
    expect(authToken).toEqual(["github.ts"]);
  }, 30_000); // (every src/ file parsed: about 1 s alone)
});

describe("over HTTP: a project's agent cats Pi's files", () => {
  const home = join(tmp, "home");
  const piDir = join(hostHomeOf(home), ".pi", "agent");
  const auth = { anthropic: { type: "oauth", access: fake("H1"), refresh: fake("H2"), expires: 1 }, openai: { type: "api_key", key: fake("H3") } };
  const VALUES = [fake("H1"), fake("H2"), fake("H3"), fake("H4")];
  // (Stage 6.4u) gh: signed in to github.com as two accounts, both tokens in the keyring (the fake's files)
  const ghConfig = join(tmp, "gh-config");
  const GH_TOKENS = [`gho_${fake("G1")}`, `gho_${fake("G2")}`];
  let s: Srv, c: Client, sid = "";
  beforeAll(async () => {
    mkdirSync(join(ghConfig, "fake"), { recursive: true, mode: 0o700 });
    writeFileSync(join(ghConfig, "hosts.yml"), "github.com:\n    users:\n        piayn-owner:\n        piayn-other:\n    git_protocol: https\n    user: piayn-owner\n");
    writeFileSync(join(ghConfig, "fake", "auth-token-github.com-piayn-owner"), `${GH_TOKENS[0]}\n`);
    writeFileSync(join(ghConfig, "fake", "auth-token-github.com-piayn-other"), `${GH_TOKENS[1]}\n`);
    mkdirSync(piDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(piDir, "auth.json"), JSON.stringify(auth, null, 2), { mode: 0o600 });
    writeFileSync(join(piDir, "cliproxyapi.json"), JSON.stringify({ baseUrl: "http://127.0.0.1:9", apiKey: fake("H4") }), { mode: 0o600 });
    s = await startServer({ home: maskingOn(home), seedProject: true, env: { PIAYN_GH: join(ROOT, "tests/fixtures/fake-gh"), GH_CONFIG_DIR: ghConfig } });
    c = client(s.base);
    sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  /** Everything the database holds now (the file and its write-ahead log). */
  const dbBytes = () => Buffer.concat(["piayn.sqlite", "piayn.sqlite-wal"].map((f) => { try { return readFileSync(join(home, "data", f)); } catch { return Buffer.alloc(0); } }));

  test("the tool result, the stored entry, what the model was given and the database: [REDACTED] (before: every value as it was); the log names the files only", async () => {
    const t = await sh(c, sid, "cat ~/.pi/agent/auth.json ~/.pi/agent/cliproxyapi.json");
    const stored = (await c.get(`/api/sessions/${sid}/entry/${t.resultEntryId}`)).j.text as string;
    // (the stub model answers "tool finished: <the result as it was given>")
    const { text: answer } = await waitReply(c, sid, "tool finished:");
    for (const shown of [String(t.output), stored, answer]) {
      expect(shown).toContain('"access": "[REDACTED]"');
      expect(shown).toContain('"apiKey":"[REDACTED]"');
      for (const v of VALUES) expect(shown).not.toContain(v);
    }
    const db = dbBytes();
    expect(db.length).toBeGreaterThan(0);
    expect(db.includes(Buffer.from('"access\\": \\"[REDACTED]\\"')) || db.includes(Buffer.from('"access": "[REDACTED]"'))).toBe(true);
    for (const v of VALUES) expect(db.includes(Buffer.from(v))).toBe(false);
    await waitLog(s, "masking: ~/.pi/agent/auth.json read: 3 value(s) masked");
    await waitLog(s, "masking: ~/.pi/agent/cliproxyapi.json read: 1 value(s) masked");
    for (const v of VALUES) expect(s.log()).not.toContain(v);
  }, 40_000);

  test("a token Pi rotates while the server runs: masked from then on", async () => {
    const rotated = fake("H5");
    const next = { ...auth, anthropic: { ...auth.anthropic, access: rotated, expires: 2 } };
    writeFileSync(join(piDir, "auth.json.tmp"), JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(join(piDir, "auth.json.tmp"), join(piDir, "auth.json"));
    await waitLog(s, /masking: ~\/\.pi\/agent\/auth\.json read: 3 value\(s\) masked[\s\S]*masking: ~\/\.pi\/agent\/auth\.json read: 3 value\(s\) masked/);
    const t = await sh(c, sid, "cat ~/.pi/agent/auth.json");
    expect(String(t.output)).toContain('"access": "[REDACTED]"');
    expect(String(t.output)).not.toContain(rotated);
    expect(dbBytes().includes(Buffer.from(rotated))).toBe(false);
  }, 40_000);

  test("(Stage 6.4u) gh's tokens in its keyring: asked for when the server started, before any run; the agent that reads them gets [REDACTED] (before: as they were)", async () => {
    // (the start waited for gh's first answers, at most 3 s: under load, the log says when they are in)
    await waitLog(s, "masking: gh's stored token(s) masked: 2 (github.com)");
    const t = await sh(c, sid, `cat '${join(ghConfig, "fake", "auth-token-github.com-piayn-owner")}' '${join(ghConfig, "fake", "auth-token-github.com-piayn-other")}'`);
    // (the card's text hid a gho_ token before too, by the display's pattern; what the model got is stored)
    expect(String(t.output)).toBe("[REDACTED]\n[REDACTED]\n");
    for (const v of GH_TOKENS) expect(dbBytes().includes(Buffer.from(v))).toBe(false);
    for (const v of GH_TOKENS) expect(s.log()).not.toContain(v);
    // what the server's gh was asked: `auth token` per account, never a refresh, never with GH_TOKEN
    const calls = readFileSync(join(ghConfig, "gh.log"), "latin1").split("\x1f").filter(Boolean).map((r) => r.split("\x1e")[0]!.split("\0").slice(5, -1));
    expect(calls).toEqual([["auth", "token", "--hostname", "github.com", "--user", "piayn-owner", "--no-refresh"], ["auth", "token", "--hostname", "github.com", "--user", "piayn-other", "--no-refresh"]]);
  }, 40_000);
});
