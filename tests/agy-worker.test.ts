// piayn's steer worker for Antigravity (Stage 9.5k, D451; src/agy-worker.ts, src/agy-worker/*; design
// .wt/notes/9.5/design-agy.md §4): what an install writes (hooks.json with absolute paths, the hash), the state of the
// folder (none, installed, changed, outdated, foreign), install / repair / remove under a test HOME, and the hooks run by
// the real bun on a test inbox (a message delivered once, broken or big or linked files skipped, no env: nothing, Stop's
// continue once, the detached-daemon guard).
// Run: bun run t tests/agy-worker.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGY_WORKER_SOURCE, agyInboxDir, agyQueueSteer, agySteers, agySteerTag, agyWorkerContent, agyWorkerInstall, agyWorkerRemove, agyWorkerState, AgyWorkerError } from "../src/agy-worker.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-agyw-");
const CONV = "0f1e2d3c-4b5a-4968-8776-655443322110";

/** Runs one hook with the real bun: its stdout as JSON ("" -> null). */
function hook(file: string, input: unknown, env: Record<string, string> = {}): any {
  const r = Bun.spawnSync([process.execPath, "--no-env-file", join(AGY_WORKER_SOURCE, file)], { stdin: Buffer.from(JSON.stringify(input)), env: { PATH: "/usr/bin:/bin", ...env }, cwd: tmp });
  const out = r.stdout.toString().trim();
  return out ? JSON.parse(out) : null;
}

describe("the worker's content and its folder", () => {
  const home = join(tmp, "h1");
  mkdirSync(home);
  test("hooks.json runs the real bun with --no-env-file on the folder's absolute files; the hash covers every file", () => {
    const c = agyWorkerContent(home);
    expect(c.dir).toBe(join(home, ".gemini", "config", "agents", "piayn-worker"));
    expect(c.files.map((f) => f.path).sort()).toEqual(["agent.md", "hooks.json", "lib/inbox.mjs", "pre-invocation.mjs", "pre-tool-use.mjs", "stop.mjs"]);
    expect(c.hooks[0]).toBe(`${c.bun} --no-env-file ${c.dir}/pre-invocation.mjs`);
    const hooks = JSON.parse(c.files.find((f) => f.path === "hooks.json")!.text);
    expect(hooks["piayn-worker-steering"].Stop[0].command).toBe(c.hooks[1]);
    expect(hooks["piayn-worker-guards"].PreToolUse[0]).toMatchObject({ matcher: "run_command", hooks: [{ command: c.hooks[2] }] });
    expect(c.files.find((f) => f.path === "agent.md")!.text).toContain("name: piayn-worker");
    expect(agyWorkerContent(home).hash).toBe(c.hash);
    expect(agyWorkerContent(home, "/usr/bin/true").hash).not.toBe(c.hash);
    expect(() => agyWorkerContent(join(tmp, "a home with a space"))).toThrow(AgyWorkerError);
  });

  test("none -> installed (600 files, the mark) -> changed when a file changes -> repaired; outdated; removed", () => {
    const c = agyWorkerContent(home);
    expect(agyWorkerState(c, undefined)).toBe("none");
    agyWorkerInstall(c);
    expect(agyWorkerState(c, c.hash)).toBe("installed");
    expect(agyWorkerState(c, "0".repeat(64))).toBe("outdated");
    expect(statSync(join(c.dir, "pre-invocation.mjs")).mode & 0o777).toBe(0o600);
    expect(statSync(c.dir).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(join(c.dir, ".piayn"), "utf8"))).toMatchObject({ app: "piayn", hash: c.hash });
    // (no staging folder is left beside agents/)
    expect(readdirSync(join(home, ".gemini", "config")).sort()).toEqual(["agents"]);
    writeFileSync(join(c.dir, "pre-invocation.mjs"), "process.stdout.write('{}');\n");
    expect(agyWorkerState(c, c.hash)).toBe("changed");
    writeFileSync(join(c.dir, "extra.mjs"), "1");
    agyWorkerInstall(c);
    expect(agyWorkerState(c, c.hash)).toBe("installed");
    expect(existsSync(join(c.dir, "extra.mjs"))).toBe(false);
    expect(agyWorkerRemove(c.dir)).toBe(true);
    expect(existsSync(c.dir)).toBe(false);
    expect(agyWorkerRemove(c.dir)).toBe(false);
  });

  test("a piayn-worker folder without the mark is the owner's own: foreign, never written or removed", () => {
    const c = agyWorkerContent(home);
    mkdirSync(c.dir, { recursive: true });
    writeFileSync(join(c.dir, "agent.md"), "mine");
    expect(agyWorkerState(c, c.hash)).toBe("foreign");
    expect(() => agyWorkerInstall(c)).toThrow("did not install");
    expect(() => agyWorkerRemove(c.dir)).toThrow("did not install");
    expect(readFileSync(join(c.dir, "agent.md"), "utf8")).toBe("mine");
  });
});

describe("the inbox and the hooks (the real bun)", () => {
  const root = join(tmp, "inbox");
  const dir = agyInboxDir(root, CONV)!;
  const env = { PIAYN_AGY_INBOX: root };

  test("queued once per tag (600); the PreInvocation hook delivers it once; the steers list both", () => {
    expect(agyInboxDir(root, "not-a-uuid")).toBeUndefined();
    const name = agyQueueSteer(dir, agySteerTag("1:call"), "agent", "Also count the lines.", 1000);
    expect(name).toBe(`1000-${agySteerTag("1:call")}.json`);
    expect(agyQueueSteer(dir, agySteerTag("1:call"), "agent", "Also count the lines.", 2000)).toBe(false);
    expect(statSync(join(dir, name as string)).mode & 0o777).toBe(0o600);
    expect(agyQueueSteer(dir, agySteerTag("owner:1"), "owner", "Stop at the first error.", 1001)).toBeTruthy();
    const got = hook("pre-invocation.mjs", { conversationId: CONV }, env);
    expect(got.injectSteps[0].userMessage).toContain("[Mid-run update from piayn's agent]:\nAlso count the lines.");
    expect(got.injectSteps[0].userMessage).toContain("[Mid-run update from the owner]:\nStop at the first error.");
    expect(hook("pre-invocation.mjs", { conversationId: CONV }, env)).toEqual({});
    expect(agyQueueSteer(dir, agySteerTag("1:call"), "agent", "Also count the lines.", 3000)).toBe(false);
    expect(agySteers(dir, 0).map((s) => [s.from, s.message, s.delivered])).toEqual([["agent", "Also count the lines.", true], ["owner", "Stop at the first error.", true]]);
    expect(agySteers(dir, 1001).length).toBe(1);
  });

  test("skipped: broken JSON, a file over 16 KiB, a link; no env, another conversation, not a UUID: {}", () => {
    writeFileSync(join(dir, `2000-${"a".repeat(12)}.json`), "{broken");
    writeFileSync(join(dir, `2001-${"b".repeat(12)}.json`), JSON.stringify({ ts: 2001, from: "agent", message: "x".repeat(17 * 1024) }));
    writeFileSync(join(tmp, "elsewhere.json"), JSON.stringify({ ts: 2002, from: "agent", message: "from a link" }));
    symlinkSync(join(tmp, "elsewhere.json"), join(dir, `2002-${"c".repeat(12)}.json`));
    expect(hook("pre-invocation.mjs", { conversationId: CONV }, env)).toEqual({});
    agyQueueSteer(dir, agySteerTag("2:call"), "agent", "Use tabs.", 3000);
    expect(hook("pre-invocation.mjs", { conversationId: CONV }, {})).toEqual({});
    expect(hook("pre-invocation.mjs", { conversationId: "0f1e2d3c-4b5a-4968-8776-000000000000" }, env)).toEqual({});
    expect(hook("pre-invocation.mjs", { conversationId: "../x" }, env)).toEqual({});
    expect(hook("pre-invocation.mjs", { conversationId: CONV }, { PIAYN_AGY_INBOX: "relative/inbox" })).toEqual({});
    // (Stop: continue once, not while a continuation is on)
    expect(hook("stop.mjs", { conversationId: CONV, continuationActive: true }, env)).toEqual({});
    const stop = hook("stop.mjs", { conversationId: CONV }, env);
    expect(stop.decision).toBe("continue");
    expect(stop.reason).toContain("arrived before you finished]:\nUse tabs.");
    expect(hook("stop.mjs", { conversationId: CONV }, env)).toEqual({});
    expect(readFileSync(join(tmp, "elsewhere.json"), "utf8")).toContain("from a link");
  });

  test("the guard: a detached daemon is denied, a plain command or a quoted mention goes through", () => {
    const run = (cmd: string) => hook("pre-tool-use.mjs", { toolCall: { name: "run_command", args: { CommandLine: cmd } } });
    expect(run("setsid ./server").decision).toBe("deny");
    expect(run("nohup npm start &").decision).toBe("deny");
    expect(run("env FOO=1 sudo -u me daemonize x").decision).toBe("deny");
    expect(run("npm test && ls")).toBeNull();
    expect(run("echo 'setsid is a program'")).toBeNull();
    expect(hook("pre-tool-use.mjs", { toolCall: { name: "read_file", args: {} } })).toBeNull();
  });
});
