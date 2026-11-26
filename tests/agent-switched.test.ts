// The tools that follow their switch (src/agent.ts openAgent switched(), Stage 5.5c, review S5): installed while the
// switch is on, uninstalled at once when it goes off, again when it comes back; the tools a request offers stay in the
// defaultExtensions order whatever order the switches went (pi-durable's settings.extensions, not the install order).
// An in-process agent (stub model, STUB_TOOLS lists the tools offered) with a switch settings stand-in. It passes on the
// code before 5.5c too. Run: bun test tests/agent-switched.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { viewState } from "../src/durable-views.ts";
import { PROGRESS_EXTENSION } from "../src/progress.ts";
import { SUBAGENTS_EXTENSION } from "../src/subagents.ts";
import { TEAMS_EXTENSION } from "../src/teams.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-switched-");

const on = new Set<string>([SUBAGENTS_EXTENSION, TEAMS_EXTENSION]);
const listeners: ((v: any) => void)[] = [];
const ext = { isEnabled: (id: string) => on.has(id), onChange: (fn: (v: any) => void) => { listeners.push(fn); } };
const flip = (id: string, value: boolean) => { if (value) on.add(id); else on.delete(id); for (const fn of listeners) fn({ id, on: value }); };

let agent: Awaited<ReturnType<typeof A.openAgent>>;
let c: any;
beforeAll(async () => {
  const dir = join(tmp, "ws");
  mkdirSync(dir, { recursive: true });
  agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true, teams: true, extensions: ext });
  agent.harness.resume();
  c = await A.createSession(agent, dir);
});
afterAll(async () => { await agent?.harness.close(ctx).catch(() => {}); await agent?.codemode.close().catch(() => {}); });

/** The tools the next request offers (the stub's STUB_TOOLS answer). */
async function tools(): Promise<string> {
  await A.sendMessage(c, "STUB_TOOLS", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
  await c.waitForIdle(ctx);
  const v = await viewState(c, ctx);
  const s = A.summarize(v.value);
  v.dispose?.();
  return /^tools=(\S*)/.exec([...s.items].reverse().find((i: any) => i.type === "assistant")?.text ?? "")?.[1] ?? "";
}

describe("switched tools (Stage 5.5c)", () => {
  test("on, off and on again: at once, in defaultExtensions' order", async () => {
    expect(await tools()).toBe("read,write,edit,bash,subagent,team");
    flip(SUBAGENTS_EXTENSION, false);
    expect(await tools()).toBe("read,write,edit,bash,team");
    // back on: installed again (last in the registry now), offered in its place
    flip(SUBAGENTS_EXTENSION, true);
    flip(PROGRESS_EXTENSION, true);
    expect(await tools()).toBe("read,write,edit,bash,subagent,team,progress");
    flip(TEAMS_EXTENSION, false);
    flip(PROGRESS_EXTENSION, false);
    expect(await tools()).toBe("read,write,edit,bash,subagent");
    // another switch's change touches none of them
    flip("sample", true);
    expect(await tools()).toBe("read,write,edit,bash,subagent");
  });

  test("each switched tool goes through switched(): no other install-follows-switch block in agent.ts", () => {
    const src = readFileSync(join(ROOT, "src/agent.ts"), "utf8");
    expect(src.split("registry.uninstall(").length - 1).toBe(1);
    for (const id of ["MEMORY_EXTENSION", "SUBAGENTS_EXTENSION", "PR_WATCH_EXTENSION", "PR_COMMENT_EXTENSION", "ARCHIFY_ID", "DESIGN_EXTENSION", "ASK_EXTENSION", "LSP_EXTENSION", "BACKGROUND_EXTENSION", "PROGRESS_EXTENSION", "TEAMS_EXTENSION"]) expect([id, src.includes(`switched(${id}, `)]).toEqual([id, true]);
  });
});
