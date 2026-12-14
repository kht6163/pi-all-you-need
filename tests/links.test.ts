// Session links by kind (Stage 3.3f, src/links.ts): the helpers, and what a link of kind "team" changes against a
// subagent's in the 3.2h code that used to read every meta.parent as a subagent's — the session list (a team member is
// listed, a subagent and a link with no kind are not), the subagent tool's refusal (both refused, each in its own
// words), the state's subagentOf (a subagent's only), a branch (a subagent's drops its instructions, a team member's
// keeps instructions that are not its kind's; Stage 3.3g: src/teams.ts registers "team", withoutLinkInstructions keeps a
// lead's instructions after a member's own), and a shared worktree (a linked session in its parent's worktree reads it
// as shared, whatever the kind; worktreeSharers lists the parent's subagents there). In-process agent with the stub
// model; team links are written into SessionMeta directly (Agent Teams makes them in 3.3g). Run:
//   bun test tests/links.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { hiddenLink, LINK_NAME, linkInstructions, linkKind, registerLinkKind, withoutLinkInstructions } from "../src/links.ts";
import { childInstructions, SUBAGENT_NAME, SubagentsDoc } from "../src/subagents.ts";
import { memberInstructions } from "../src/teams.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { viewState } from "../src/durable-views.ts";

setDefaultTimeout(30_000); // (Stage 12.3x) twice its waits' longest cap (15 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-links-");

describe("the helpers", () => {
  test("kinds, hidden links, instructions per kind, one registration per kind, the name rule", () => {
    expect([linkKind({ kind: "team" }), linkKind({ kind: "subagent" }), linkKind({}), linkKind({ kind: "sample" }), linkKind(undefined)]).toEqual(["team", "subagent", "subagent", "subagent", "subagent"]);
    expect([hiddenLink({ sessionId: "1", kind: "subagent", name: "a" }), hiddenLink({ sessionId: "1", kind: "team", name: "a" }), hiddenLink({ sessionId: "1", name: "a" }), hiddenLink(undefined), hiddenLink(null)]).toEqual([true, false, true, false, false]);
    expect(linkInstructions({ sessionId: "1", kind: "subagent", name: "helper" })).toBe(childInstructions("helper"));
    expect(linkInstructions({ sessionId: "1", name: "helper" })).toBe(childInstructions("helper"));
    expect([linkInstructions({ sessionId: "1", kind: "team", name: "helper" }), linkInstructions(undefined)]).toEqual([memberInstructions("helper"), undefined]);
    // subagents.ts registered "subagent", teams.ts "team" (Stage 3.3g) when they loaded
    expect(() => registerLinkKind("subagent", { instructions: () => "" })).toThrow("registered twice");
    expect(() => registerLinkKind("team", { instructions: () => "" })).toThrow("registered twice");
    // a branch's instructions (Stage 3.3g): the kind's own text dropped, what follows it after a blank line kept
    const team = { sessionId: "1", kind: "team", name: "rev" };
    expect([
      withoutLinkInstructions(team, memberInstructions("rev")), withoutLinkInstructions(team, `${memberInstructions("rev")}\n\nLead rule.`),
      withoutLinkInstructions(team, "a person's own"), withoutLinkInstructions(team, `${memberInstructions("rev")}Lead rule.`),
      withoutLinkInstructions(undefined, "x"), withoutLinkInstructions(team, undefined), withoutLinkInstructions({ sessionId: "1", name: "s" }, childInstructions("s")),
    ]).toEqual([null, "Lead rule.", "a person's own", `${memberInstructions("rev")}Lead rule.`, "x", undefined, null]);
    expect(SUBAGENT_NAME).toBe(LINK_NAME);
  });
});

describe("a team link in the 3.2h code (in-process agent)", () => {
  let A: typeof import("../src/agent.ts"), agent: any;
  const dir = join(tmp, "ws"), wt = join(tmp, "wt");
  const sessions: Record<string, any> = {};
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true }); mkdirSync(wt, { recursive: true });
    A = await import("../src/agent.ts");
    agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true });
    const lead: any = await A.createSession(agent, dir);
    sessions.lead = lead;
    // a team member, a subagent and a link written before kinds (none): each the lead's
    for (const [key, kind] of [["member", "team"], ["sub", "subagent"], ["old", undefined]] as const) {
      const c: any = await A.createSession(agent, dir);
      await c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, c.id)).parent = { sessionId: String(lead.id), ...(kind ? { kind } : {}), name: key }; }, A.context);
      sessions[key] = c;
    }
  });
  afterAll(async () => { await agent?.harness.close(A.context).catch(() => {}); });
  const id = (k: string) => String(sessions[k].id);

  test("the session list shows a team member and leaves a subagent and a kindless link out (?all lists them)", async () => {
    const listed = (await A.listSessions(agent)).map((s: any) => s.id);
    expect([id("lead"), id("member")].filter((x) => !listed.includes(x))).toEqual([]);
    expect([id("sub"), id("old")].filter((x) => listed.includes(x))).toEqual([]);
    const all = (await A.listSessions(agent, { all: true })).map((s: any) => s.id);
    expect(["lead", "member", "sub", "old"].map(id).filter((x) => !all.includes(x))).toEqual([]);
  });

  test("the subagent tool refuses every linked session, a team member in its own words", async () => {
    const refusal = async (k: string): Promise<string> => {
      const c = sessions[k];
      await A.sendMessage(c, `STUB_TOOL:subagent ${JSON.stringify({ action: "list" })}`);
      return poll(`a tool result in session ${k}`, async () => {
        const v = await viewState(c, A.context);
        const item = A.summarize(v.value).items.find((x: any) => x.type === "tool" && x.name === "subagent" && x.status !== "pending" && x.status !== "running");
        v.dispose?.();
        return item && String(item.output);
      }, { ms: 15_000 });
    };
    const [member, sub] = await Promise.all([refusal("member"), refusal("sub")]);
    expect(member).toContain("You are a member of an agent team: you cannot start or manage subagents.");
    expect(sub).toContain("You are a subagent: you cannot start or manage subagents of your own.");
  });

  test("the state's subagentOf is a subagent's only", async () => {
    const { registerSubagentRoutes } = await import("../src/features/subagents.ts");
    const loads: Record<string, any> = {};
    registerSubagentRoutes({ log() {}, agent, registerState: ((key: string, spec: any) => { loads[key] = spec.load; }) as any, refreshState: (async () => {}) as any, closeStreamsOf() {} });
    expect(await loads.subagents(sessions.sub)).toMatchObject({ subagentOf: { sessionId: id("lead"), name: "sub", gone: false } });
    expect(await loads.subagents(sessions.old)).toMatchObject({ subagentOf: { sessionId: id("lead"), name: "old" } });
    expect(await loads.subagents(sessions.member)).toEqual({});
  });

  test("a branch drops a subagent's instructions and keeps a team member's that are not its kind's", async () => {
    await sessions.sub.configure({ instructions: childInstructions("sub") }, A.context);
    await sessions.member.configure({ instructions: childInstructions("member") }, A.context);
    const root = { id: "", path: dir };
    const fromSub: any = await A.branchSession(agent, sessions.sub, undefined, root);
    const fromMember: any = await A.branchSession(agent, sessions.member, undefined, root);
    expect((await fromSub.agent(A.context))?.instructions ?? "").toBe("");
    expect((await fromMember.agent(A.context))?.instructions).toBe(childInstructions("member"));
  });

  test("a linked session in its parent's worktree shares it, whatever the kind; worktreeSharers lists the parent's subagents there", async () => {
    const lead = sessions.lead;
    await lead.commit(async (tx: any) => {
      (await tx.doc(A.SessionMeta, lead.id)).worktree = { path: wt, branch: "sample", source: "main" };
      (await tx.doc(SubagentsDoc, lead.id)).agents = { sub: { sessionId: id("sub"), reported: [], spawnedAt: 1 } };
    }, A.context);
    for (const k of ["member", "sub"]) await sessions[k].configure({ cwd: wt }, A.context);
    for (const k of ["member", "sub"]) expect(await A.sessionWorktree(agent, sessions[k])).toEqual({ path: wt, branch: "sample", source: "main", shared: true, owner: id("lead") });
    expect(await A.sessionWorktree(agent, lead)).toEqual({ path: wt, branch: "sample", source: "main" });
    expect((await A.worktreeSharers(agent, id("lead"), wt)).map((c: any) => String(c.id))).toContain(id("sub"));
    expect(await A.worktreeSharers(agent, id("lead"), dir)).toEqual([]);
  });
});
