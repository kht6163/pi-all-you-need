// Stage 6.4t (D352, D348): the owner's keys outside $PIAYN_HOME are masked. With the sandbox gone an agent runs as the
// owner and can read Pi's own files (~/.pi/agent: auth.json's provider keys and OAuth tokens, models.json, mcp.json,
// mcp-auth.json, an extension's file such as cliproxyapi.json); exec masking hides only values the server knows, so a
// `cat ~/.pi/agent/auth.json` reached the model, the stored transcript and the screen as it was. Now the server reads
// those files when it starts and whenever one changes (src/host-keys.ts) and registers their secret values: here a
// host-mode project's agent (its HOME the test home's, as every project's will be) cats them and gets [REDACTED] in its
// tool result, the stored entry, the stub model's answer (what it was given) and the database's bytes; the server's
// log names the file, never a value. Which values (piAgentSecrets) and when (createHostKeys) in process.
// Every value here is made up (at most 42 characters: code rules §1); no real ~/.pi/agent is read: the server's HOME is
// the test home's (tests/helpers/server.ts hostHomeEnv) and NO_PI_DIR drops a PI_CODING_AGENT_DIR of the caller's.
// Run:
//   bun test tests/host-keys.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHostKeys, piAgentDir, piAgentLabel, piAgentSecrets } from "../src/host-keys.ts";
import { containsKnownSecret, maskExec } from "../src/mask.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, sh, waitReply, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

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
    const dir = join(tmp, "watched", "agent");
    mkdirSync(dir, { recursive: true });
    const keys = createHostKeys({ piDir: dir, log: () => {}, checkMs: 0 });
    try {
      writeFileSync(join(dir, "auth.json"), JSON.stringify({ p: { type: "api_key", key: fake("w1") } }));
      await poll("the new file registered", () => containsKnownSecret(fake("w1")), { ms: 5_000 });
    } finally { keys.close(); }
  });
});

describe("over HTTP: a host-mode project's agent cats Pi's files", () => {
  const home = join(tmp, "home");
  const piDir = join(hostHomeOf(home), ".pi", "agent");
  const auth = { anthropic: { type: "oauth", access: fake("H1"), refresh: fake("H2"), expires: 1 }, openai: { type: "api_key", key: fake("H3") } };
  const VALUES = [fake("H1"), fake("H2"), fake("H3"), fake("H4")];
  let s: Srv, c: Client, sid = "";
  beforeAll(async () => {
    mkdirSync(piDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(piDir, "auth.json"), JSON.stringify(auth, null, 2), { mode: 0o600 });
    writeFileSync(join(piDir, "cliproxyapi.json"), JSON.stringify({ baseUrl: "http://127.0.0.1:9", apiKey: fake("H4") }), { mode: 0o600 });
    s = await startServer({ home, seedProject: true, env: { PIAYN_STUB_TPS: "4000" } });
    c = client(s.base);
    expect((await c.post("/api/extensions", { id: "host-projects", on: true })).status).toBe(200);
    const off = await c.post(`/api/projects/${TEST_PROJECT}/sandbox`, { sandbox: false, path: realpathSync(join(home, "workspace")) });
    expect([off.status, off.j.sandbox]).toEqual([200, { set: true, active: true }]);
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
});
