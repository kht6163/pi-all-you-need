// SYSTEM.md and APPEND_SYSTEM.md (Stage 11.1k, D564; src/system-files.ts, src/agent.ts preamble / append_system):
// $PIAYN_HOME's and the project's <root>/.piayn/ ones (never ~/.pi), the project's winning per name (not merged),
// SYSTEM.md in place of the preamble only (every other section the same), APPEND_SYSTEM.md last of piayn's sections (after
// cwd, before the conversation's instructions), read as AGENTS.md is (cap with a note, links out refused, masked, the
// same bytes between turns and one patch when a file changes), the switch, no file = the same prompt as without the
// feature; an SSH remote project's own through the helper's existing calls (src/ssh/remote-fs.ts in-process); over HTTP a
// worktree session (its project root's .piayn/) and the server account's ~/.pi/agent/SYSTEM.md not read; (12.5h) a save from the
// web reaches the next turn; (12.5i, D647) the helper's systemFile: the web editor's read and checked save on the host
// (version, mode kept, a new one 644 with its .piayn folder, blank removes, links of the file and of .piayn refused and
// not followed, a name not one of the two refused). Run:
//   bun run t tests/system-files.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { extensionDefaults } from "../src/features/extensions.ts";
import { createRemoteFiles } from "../src/ssh/remote-files.ts";
import { createRemoteFs } from "../src/ssh/remote-fs.ts";
import { createSystemFiles, SYSTEM_FILE_MAX, SYSTEM_FILES_EXTENSION } from "../src/system-files.ts";
import { TODO_EXTENSION } from "../src/todo.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-sysf-");
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
/** A file written again with a later mtime (a rewrite in the same millisecond keeps its stat otherwise). */
let tick = 1_000_000;
const rewrite = (path: string, text: string) => { put(path, text); const t = new Date(++tick * 1000); utimesSync(path, t, t); };

const seen = new Map<string, any[][]>();
const capture = defineExtension({
  name: "prompt-capture",
  hooks: [hook(GenerationTask, {
    beforeRequest: (async (r: any, runtime: any) => {
      const id = String(runtime.conversationId);
      seen.set(id, [...(seen.get(id) ?? []), r.messages.filter((m: any) => m?.role === "system")]);
      return undefined;
    }) as any,
  })],
});
/** The system messages of a session's last request (the first one's sections, then each patch's): [content, [key, text][]] each. */
const lastSystem = (c: any) => (seen.get(String(c.id))?.at(-1) ?? []).map((m: any) => [m.content, Object.entries(m.sections ?? {})]);
/** The last patch of a session's last request: [key, text | null][]. */
const lastPatch = (c: any) => lastSystem(c).at(-1)?.[1];
type Opened = Awaited<ReturnType<typeof A.openAgent>>;
async function turn(agent: Opened, c: any, text = "hello") {
  await A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
  await c.waitForIdle(ctx);
}

describe("the prompt (openAgent)", () => {
  const home = join(tmp, "home"), ws = join(tmp, "ws"), outside = join(tmp, "outside");
  let bare: Opened, sf: Opened;
  let on = true;
  // (Stage 11.9r) the todo switch off (on by default since D598): the sections below as before it
  const open = (name: string, o: Partial<Parameters<typeof A.openAgent>[0]> = {}) => A.openAgent({ stub: true, dbPath: join(tmp, `${name}.sqlite`), workspace: ws, shellPath: "/bin/sh", modelId: "x", log: () => {}, codeMode: "off", extraExtensions: [capture as any], extensions: { isEnabled: (id, sid) => id !== TODO_EXTENSION && extensionDefaults.isEnabled(id, sid) }, ...o });
  beforeAll(async () => {
    for (const d of [home, ws, outside]) mkdirSync(d, { recursive: true });
    bare = await open("bare");
    sf = await open("sf", { systemFiles: createSystemFiles(home), extensions: { isEnabled: (id, sid) => id === SYSTEM_FILES_EXTENSION ? on : id !== TODO_EXTENSION && extensionDefaults.isEnabled(id, sid) } });
    for (const a of [bare, sf]) a.harness.resume();
  });
  afterAll(async () => { for (const a of [bare, sf]) { await a?.harness.close(ctx).catch(() => {}); await a?.codemode.close().catch(() => {}); } });
  const files = [join(home, "SYSTEM.md"), join(home, "APPEND_SYSTEM.md"), join(ws, ".piayn", "SYSTEM.md"), join(ws, ".piayn", "APPEND_SYSTEM.md")];
  const clear = () => { for (const f of files) rmSync(f, { force: true }); };

  test("no file: the very same sections as without the feature (no model byte changes)", async () => {
    clear();
    const a: any = await A.createSession(bare, ws), b: any = await A.createSession(sf, ws);
    await Promise.all([turn(bare, a), turn(sf, b)]);
    expect(lastSystem(b)).toEqual(lastSystem(a));
    expect(lastSystem(b)[0][1].map(([k]: any) => k)).toEqual(["preamble", "cwd"]);
    // an empty file (or only spaces) counts as absent
    put(files[0]!, "  \n\n");
    const c: any = await A.createSession(sf, ws);
    await turn(sf, c);
    expect(lastSystem(c)).toEqual(lastSystem(a));
  });

  test("$PIAYN_HOME's SYSTEM.md replaces the preamble only; APPEND_SYSTEM.md is last of piayn's, before the session's instructions", async () => {
    clear();
    const a: any = await A.createSession(bare, ws);
    await A.setSessionInstructions(a, "Answer in one line.");
    await turn(bare, a);
    put(files[0]!, "\nYou are a careful pirate.\n");
    put(files[1]!, "Always end with arr.\n");
    const b: any = await A.createSession(sf, ws);
    await A.setSessionInstructions(b, "Answer in one line.");
    await turn(sf, b);
    const plain = Object.fromEntries(lastSystem(a)[0][1]);
    expect(lastSystem(b)).toEqual([["", [["preamble", "You are a careful pirate."], ["cwd", plain.cwd], ["append_system", "Always end with arr."], ["instructions", plain.instructions]]]]);
  });

  test("the project's .piayn/ file wins over the global one of its name (not merged), each name apart; a change: one patch at the next turn", async () => {
    clear();
    put(files[0]!, "global system");
    put(files[1]!, "global append");
    put(files[2]!, "project system");
    const c: any = await A.createSession(sf, ws);
    await turn(sf, c);
    expect(lastSystem(c)[0][1].filter(([k]: any) => k !== "cwd")).toEqual([["preamble", "project system"], ["append_system", "global append"]]);
    rewrite(files[3]!, "project append");
    await turn(sf, c, "two");
    await turn(sf, c, "three"); // nothing changed: no patch
    rewrite(files[2]!, "project system, edited");
    await turn(sf, c, "four");
    // the first request's sections, then one patch per change (none for "three")
    expect(lastSystem(c).slice(1).map(([, s]: any) => s)).toEqual([[["append_system", "project append"]], [["preamble", "project system, edited"]]]);
    // the project's file goes: the global one again
    rmSync(files[2]!);
    await turn(sf, c, "five");
    expect(lastPatch(c)).toEqual([["preamble", "global system"]]);
  });

  test("read as AGENTS.md: cut at 64 KB with a note, a link out of its root not followed, secrets masked; the switch off: piayn's words", async () => {
    maskingOn();
    clear();
    const key = "AKIAQWERTYUIOPASDFGH";
    put(files[0]!, `Keep ${key} secret.\n${"x".repeat(SYSTEM_FILE_MAX + 100)}`);
    put(join(outside, "APPEND_SYSTEM.md"), "from outside the home");
    symlinkSync(join(outside, "APPEND_SYSTEM.md"), files[1]!);
    mkdirSync(join(ws, ".piayn"), { recursive: true });
    symlinkSync(join(outside, "APPEND_SYSTEM.md"), files[3]!);
    const c: any = await A.createSession(sf, ws);
    await turn(sf, c);
    const s = Object.fromEntries(lastSystem(c)[0][1]);
    expect(Object.keys(s)).toEqual(["preamble", "cwd"]); // both links: not read
    expect([s.preamble.includes(key), s.preamble.startsWith("Keep "), s.preamble.endsWith("\n[... SYSTEM.md cut at 64 KB: the rest of the file is not in this prompt]")]).toEqual([false, true, true]);
    expect(s.preamble.length).toBeLessThan(SYSTEM_FILE_MAX + 200);
    // the switch off: piayn's own preamble at the next turn (one patch), no append section
    clear();
    put(files[0]!, "a system");
    put(files[1]!, "an append");
    await turn(sf, c, "two");
    expect(lastPatch(c)).toEqual([["preamble", "a system"], ["append_system", "an append"]]);
    on = false;
    try {
      await turn(sf, c, "three");
      const b: any = await A.createSession(bare, ws);
      await turn(bare, b);
      const plain = Object.fromEntries(lastSystem(b)[0][1]);
      expect(lastPatch(c)).toEqual([["preamble", plain.preamble], ["append_system", null]]);
    } finally { on = true; }
  });
});

describe("an SSH remote project's files (the helper's existing scanContext and readCapped)", () => {
  test("<root>/.piayn/ only (not <root>/SYSTEM.md), capped and masked; a link out of the root left out", async () => {
    const root = join(tmp, "remote-root"), outside = join(tmp, "remote-out");
    put(join(root, "SYSTEM.md"), "the root's, not piayn's folder");
    put(join(root, ".piayn", "SYSTEM.md"), `host system\n${"y".repeat(SYSTEM_FILE_MAX)}`);
    put(join(outside, "APPEND_SYSTEM.md"), "outside");
    symlinkSync(join(outside, "APPEND_SYSTEM.md"), join(root, ".piayn", "APPEND_SYSTEM.md"));
    const rfs = createRemoteFs(root);
    const rf = createRemoteFiles({ fs: () => ({ call: (m: string, a: any[], c: any) => rfs.call(m, a, c) }) as any, flavor: () => "posix", global: () => ({ templates: [], skills: [] }), log: () => {}, hostName: () => "devbox" });
    const got = await rf.system(root);
    expect(Object.keys(got)).toEqual(["system"]);
    expect([got.system!.scope, got.system!.path, got.system!.truncated, got.system!.text.startsWith("host system\ny"), got.system!.text.endsWith("cut at 64 KB: the rest of the file is not in this prompt]")]).toEqual(["project", join(root, ".piayn", "SYSTEM.md"), true, true, true]);
    rmSync(join(root, ".piayn", "APPEND_SYSTEM.md"));
    put(join(root, ".piayn", "APPEND_SYSTEM.md"), "host append");
    expect((await rf.system(root)).append).toEqual({ scope: "project", path: join(root, ".piayn", "APPEND_SYSTEM.md"), text: "host append", truncated: false });
    rmSync(join(root, ".piayn"), { recursive: true });
    expect(await rf.system(root)).toEqual({});
  });
  test("(12.5i) systemFile: read, the checked save on the host (version, mode, 644 new, blank removes), links refused, names", async () => {
    const root = join(tmp, "remote-edit"), outside = join(tmp, "remote-edit-out");
    mkdirSync(root, { recursive: true }); mkdirSync(outside, { recursive: true });
    const rfs = createRemoteFs(root);
    const sf = async (a: object): Promise<any> => rfs.call("systemFile", [a], undefined);
    const pf = join(root, ".piayn", "SYSTEM.md");
    expect(await sf({ op: "read", name: "SYSTEM.md" })).toEqual({ ok: true, value: { state: "none" } });
    const s1 = (await sf({ op: "save", name: "SYSTEM.md", text: "Host words.", version: "" })).value;
    expect([s1.state, Buffer.from(s1.bytes.__b64, "base64").toString(), s1.version]).toEqual(["file", "Host words.", expect.stringMatching(/^[0-9a-f]{16}$/)]);
    expect([readFileSync(pf, "utf8"), statSync(pf).mode & 0o777 & ~0o022, lstatSync(join(root, ".piayn")).isDirectory()]).toEqual(["Host words.", 0o644, true]);
    chmodSync(pf, 0o640);
    const s2 = (await sf({ op: "save", name: "SYSTEM.md", text: "Again.", version: s1.version })).value;
    expect([readFileSync(pf, "utf8"), statSync(pf).mode & 0o777]).toEqual(["Again.", 0o640]);
    expect((await sf({ op: "save", name: "SYSTEM.md", text: "stale", version: s1.version })).value).toEqual({ refused: "changed" });
    expect(readFileSync(pf, "utf8")).toBe("Again.");
    expect((await sf({ op: "read", name: "SYSTEM.md" })).value.version).toBe(s2.version);
    expect([(await sf({ op: "save", name: "SYSTEM.md", text: " \n", version: s2.version })).value, existsSync(pf)]).toEqual([{ state: "none" }, false]);
    // a link at the file's name (to a file outside): not read, not written through
    put(join(outside, "A.md"), "outside");
    symlinkSync(join(outside, "A.md"), join(root, ".piayn", "APPEND_SYSTEM.md"));
    expect((await sf({ op: "read", name: "APPEND_SYSTEM.md" })).value).toEqual({ state: "not_regular" });
    expect((await sf({ op: "save", name: "APPEND_SYSTEM.md", text: "over", version: "" })).value).toEqual({ refused: "not_regular" });
    expect(readFileSync(join(outside, "A.md"), "utf8")).toBe("outside");
    // .piayn a link to a folder outside: nothing written there
    const root2 = join(tmp, "remote-edit2");
    mkdirSync(root2, { recursive: true });
    symlinkSync(outside, join(root2, ".piayn"));
    const rfs2 = createRemoteFs(root2);
    expect((await rfs2.call("systemFile", [{ op: "save", name: "SYSTEM.md", text: "via the link", version: "" }], undefined) as any).value).toEqual({ refused: "not_regular" });
    expect(existsSync(join(outside, "SYSTEM.md"))).toBe(false);
    // only the two names; a text over the cap; an unknown op
    for (const a of [{ op: "read", name: "../x" }, { op: "save", name: "AGENTS.md", text: "x", version: "" }, { op: "save", name: "SYSTEM.md", text: "y".repeat(SYSTEM_FILE_MAX + 1), version: "" }, { op: "other", name: "SYSTEM.md" }]) {
      expect((await sf(a)).error?.code).toBe("invalid");
    }
    expect(existsSync(join(root, ".piayn", "AGENTS.md"))).toBe(false);
  });
});

describe("over HTTP", () => {
  const home = join(tmp, "home-http"), root = join(tmp, "proj");
  let s: Srv, c: Client, pid = "";
  const git = (cwd: string, ...a: string[]) => hostGitFor(tmp)(cwd, a);
  const idle = (id: string): Promise<any> => pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 15_000, every: 50, what: "the session settled" });
  const sizes = async (id: string) => {
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_PROMPT_SIZES" })).status).toBe(202);
    const text = [...(await idle(id)).items].reverse().find((i: any) => i.type === "assistant")?.text ?? "";
    return JSON.parse(String(text).replace(/^sizes=/, "")).sections as Record<string, number>;
  };
  beforeAll(async () => {
    put(join(root, "a.txt"), "a\n");
    git(root, "init", "-q"); git(root, "add", "-A"); git(root, "commit", "-q", "-m", "first");
    s = await startServer({ home });
    c = client(s.base);
    const r = await c.post("/api/projects", { path: root });
    expect(r.status).toBe(201);
    pid = String(r.j.project?.id ?? r.j.id);
  }, 40000);
  afterAll(async () => { await s?.stop(); }, 20000);

  test("the server account's ~/.pi/agent/SYSTEM.md is not read, $PIAYN_HOME's is; a worktree session uses its project root's .piayn/", async () => {
    const hostHome = join(home, "test-host-home");
    put(join(hostHome, ".pi", "agent", "SYSTEM.md"), "pi's own system prompt");
    put(join(hostHome, ".pi", "agent", "APPEND_SYSTEM.md"), "pi's own append");
    const main = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const plain = await sizes(main);
    expect([plain.preamble! > 100, "append_system" in plain]).toEqual([true, false]);
    put(join(home, "SYSTEM.md"), "Home system.");
    expect((await sizes(main)).preamble).toBe("Home system.".length);
    // a worktree session: its folder is <root>/.piayn/worktrees/<id>; the project's file is the root's .piayn/
    put(join(root, ".piayn", "SYSTEM.md"), "Project system!");
    put(join(root, ".piayn", "APPEND_SYSTEM.md"), "Project append");
    const w = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(w.status).toBe(201);
    const wid = String(w.j.id);
    await pollState(c, wid, (st) => !st.worktreePending && st.worktree, { ms: 15_000, what: "the worktree" });
    const ws = await sizes(wid);
    expect([ws.preamble, ws.append_system]).toEqual(["Project system!".length, "Project append".length]);
    expect((await sizes(main)).preamble).toBe("Project system!".length);
    // (Stage 12.5h, D646) saved from the web (PUT /api/system-files/file): the next turn uses it; removed: the global one
    const F = `/api/system-files/file?kind=system&project=${pid}`;
    const putF = (body: unknown) => c.call(F, { method: "PUT", headers: { origin: s.base, "content-type": "application/json" }, body: JSON.stringify(body) });
    const saved = await putF({ text: "Saved from the web.", version: (await c.get(F)).j.version });
    expect(saved.status).toBe(200);
    expect((await sizes(main)).preamble).toBe("Saved from the web.".length);
    expect((await putF({ text: "", version: saved.j.version })).j.exists).toBe(false);
    expect((await sizes(main)).preamble).toBe("Home system.".length);
  }, 60000);
});
