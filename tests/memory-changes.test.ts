// Memory, Stage 3.2f (src/memory.ts, src/features/memory.ts, src/agent.ts's tool card field): changes the agent proposes
// to notes in force (the remember tool's action "update" / "remove" with the note's id) wait on the note as its proposal
// (the note stays in force as it was) until the owner approves (applied: the new text, or the note goes) or discards
// them; on a note that still waits they change it at once (update) or withdraw it (remove). An approval or a discard
// may say what the owner saw (expect): something else waiting now is refused (409 memory_changed). The owner's edit of
// a proposal marks it `edited`. The file keeps proposals, the edited mark and its change count (rev) across a restart.
// Over HTTP with the stub model: the tool card's item names what the call proposed (memory {id, kind, text?}), the
// session state carries rev, plan mode still allows the tool, and the section shows only what is approved.
// Run: bun test tests/memory-changes.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockedInPlanMode } from "../src/plan.ts";
import { MAX_PENDING, MemoryRefused, memoryCall, memorySection, MemoryStore } from "../src/memory.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-memchg-");
const P1 = "pmemchg0001";
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof MemoryRefused ? `${e.status} ${e.code}` : String(e); } };

describe("the store: proposed changes", () => {
  test("update / remove on a note in force wait as its proposal; approve applies, discard keeps the note; expect guards", () => {
    let t = 100;
    const s = new MemoryStore({ dir: join(tmp, "s1"), now: () => ++t });
    const a = s.add(P1, "Run the tests with npm test.");
    s.add(P1, "Deploy with make ship.");
    const rev0 = s.rev(P1);
    // an update: a proposal on the note; the note in force (and the section) as it was; it counts as waiting
    let r = s.proposeChange(P1, a.id, { text: "Run the tests with bun test." }, { session: "5", key: "t1:c1" });
    expect(r.outcome).toBe("proposed");
    expect(r.note).toEqual({ ...a, proposal: { text: "Run the tests with bun test.", createdAt: expect.any(Number), session: "5" } }); // no key
    expect(s.counts(P1)).toEqual({ pending: 1, approved: 2 });
    expect(memorySection(s.approved(P1))).toContain("- [1] Run the tests with npm test.");
    expect(s.rev(P1)).toBe(rev0 + 1);
    // the same call again, the same change again: that proposal; the note's own text: nothing to propose
    expect(s.proposeChange(P1, a.id, { text: "something else" }, { key: "t1:c1" }).outcome).toBe("existing");
    expect(s.proposeChange(P1, a.id, { text: "Run the tests with bun  test." }).outcome).toBe("existing");
    expect(s.proposeChange(P1, a.id, { text: "Run the tests with npm test." }).outcome).toBe("same");
    // another note's text, or another note's waiting change: refused
    expect(code(() => s.proposeChange(P1, 2, { text: "Run the tests with npm test." }))).toBe("409 memory_exists");
    expect(code(() => s.proposeChange(P1, 2, { text: "Run the tests with bun test." }))).toBe("409 memory_exists");
    expect(code(() => s.proposeChange(P1, 99, "remove"))).toBe("404 no_such_memory");
    expect(s.rev(P1)).toBe(rev0 + 1); // none of these changed the file
    // an approval that saw something else (or the forgetting that does not wait) is refused; one with the owner's text too
    expect(code(() => s.approve(P1, a.id, undefined, { text: "Run the tests with npm test." }))).toBe("409 memory_changed");
    expect(code(() => s.approve(P1, a.id, undefined, { forget: true }))).toBe("409 memory_changed");
    expect(code(() => s.approve(P1, a.id, "my own text", { text: "Run the tests with bun test." }))).toBe("400 bad_memory");
    const ok = s.approve(P1, a.id, undefined, { text: "Run the tests with bun test." });
    expect(ok).toMatchObject({ id: a.id, status: "approved", text: "Run the tests with bun test.", updatedAt: expect.any(Number) });
    expect(ok.proposal).toBeUndefined();
    expect(s.counts(P1)).toEqual({ pending: 0, approved: 2 });
    // a removal: discarded (the note stays), proposed again and approved (the note goes)
    expect(s.proposeChange(P1, 2, "remove", { key: "t2:c1" }).outcome).toBe("proposed");
    expect(s.list(P1).find((n) => n.id === 2)!.proposal).toEqual({ forget: true, createdAt: expect.any(Number) });
    expect(code(() => s.discard(P1, 2, { text: "Deploy with make ship." }))).toBe("409 memory_changed");
    expect(s.discard(P1, 2, { forget: true })).toMatchObject({ id: 2, status: "approved", rejected: "change" });
    expect(s.list(P1).find((n) => n.id === 2)!.proposal).toBeUndefined();
    expect(code(() => s.discard(P1, 2))).toBe("409 memory_changed"); // nothing waits
    s.proposeChange(P1, 2, "remove");
    // a newer proposal replaces the one that waits (still one waiting)
    expect(s.proposeChange(P1, 2, { text: "Deploy with make release." }).outcome).toBe("proposed");
    expect(s.counts(P1)).toEqual({ pending: 1, approved: 2 });
    s.proposeChange(P1, 2, "remove");
    expect(s.approve(P1, 2, undefined, { forget: true })).toMatchObject({ id: 2, forgotten: true });
    expect(s.list(P1).map((n) => n.id)).toEqual([a.id]);
  });

  test("on a note that waits: update changes it, remove withdraws it; the owner's edit marks it edited, an edit in force drops the proposal", () => {
    const s = new MemoryStore({ dir: join(tmp, "s2") });
    const p = s.propose(P1, "Use pnpm.", { key: "k1" }).note;
    expect(s.proposeChange(P1, p.id, { text: "Use pnpm, not npm." })).toMatchObject({ outcome: "changed", note: { id: p.id, status: "pending", text: "Use pnpm, not npm." } });
    expect(s.list(P1)[0]!.edited).toBeUndefined(); // the agent's own change is no edit
    expect(s.proposeChange(P1, p.id, "remove")).toMatchObject({ outcome: "withdrawn" });
    expect(s.list(P1)).toEqual([]);
    // the owner's edit of a proposal, or an approval with their text: edited; their own note never
    const q = s.propose(P1, "Lint with eslint.").note;
    expect(s.edit(P1, q.id, "Lint with biome.")).toMatchObject({ status: "pending", edited: true });
    // the agent's new text for it after that: its text again (an approval as it stands is no approval "with your edits")
    expect(s.proposeChange(P1, q.id, { text: "Lint with oxlint." })).toMatchObject({ outcome: "changed", note: { text: "Lint with oxlint." } });
    expect(s.list(P1).find((n) => n.id === q.id)!.edited).toBeUndefined();
    expect(s.approve(P1, q.id).edited).toBeUndefined();
    const r = s.propose(P1, "Format with prettier.").note;
    expect(s.approve(P1, r.id, "Format with biome.")).toMatchObject({ status: "approved", edited: true });
    const u = s.propose(P1, "Commit often.").note;
    expect(s.approve(P1, u.id).edited).toBeUndefined();
    expect(s.approve(P1, s.add(P1, "Mine.").id, "Mine, edited.").edited).toBeUndefined();
    // the owner edits a note in force whose change waits: their text wins, the proposal goes
    s.proposeChange(P1, u.id, { text: "Commit small and often." });
    expect(s.edit(P1, u.id, "Commit when tests pass.")).toMatchObject({ text: "Commit when tests pass." });
    expect(s.list(P1).find((n) => n.id === u.id)!.proposal).toBeUndefined();
    // an approval of a waiting proposal checks what the owner saw too
    const w = s.propose(P1, "Wait note.").note;
    expect(code(() => s.approve(P1, w.id, undefined, { text: "Other." }))).toBe("409 memory_changed");
    expect(s.discard(P1, w.id, { text: "Wait note." })).toMatchObject({ id: w.id, rejected: "note" });
  });

  test("proposed changes take a proposal's room; the file keeps proposals, the edited mark and rev; a malformed proposal is dropped", () => {
    const dir = join(tmp, "s3");
    const s = new MemoryStore({ dir });
    const ids = Array.from({ length: MAX_PENDING }, (_, i) => s.add(P1, `note ${i}`).id);
    for (const id of ids.slice(0, MAX_PENDING - 1)) s.proposeChange(P1, id, "remove");
    expect(code(() => s.propose(P1, "one more proposal"))).toBe("ok"); // the 20th waiting
    expect(code(() => s.proposeChange(P1, ids.at(-1)!, "remove"))).toBe("409 too_many_proposals");
    expect(s.proposeChange(P1, ids[0]!, { text: "note 0, changed" }).outcome).toBe("proposed"); // replaces: no new room
    expect(code(() => s.propose(P1, "a new one"))).toBe("409 too_many_proposals");
    const file = join(dir, `${P1}.json`);
    const raw = JSON.parse(readFileSync(file, "utf8"));
    expect(raw.rev).toBe(s.rev(P1));
    expect(raw.notes[0].proposal).toMatchObject({ text: "note 0, changed" });
    const again = new MemoryStore({ dir });
    expect([again.rev(P1), again.counts(P1)]).toEqual([s.rev(P1), s.counts(P1)]);
    expect(again.list(P1)).toEqual(s.list(P1));
    // a stored proposal with both or neither of text / forget, or on a waiting note: dropped
    raw.notes[0].proposal = { text: "a", forget: true };
    raw.notes[1].proposal = {};
    raw.notes.push({ id: 900, text: "pending one", status: "pending", by: "agent", createdAt: 1, proposal: { forget: true }, edited: "yes" });
    writeFileSync(file, JSON.stringify(raw));
    const third = new MemoryStore({ dir });
    const l = third.list(P1);
    expect([l[0]!.proposal, l[1]!.proposal, l.find((n) => n.id === 900)!.proposal, l.find((n) => n.id === 900)!.edited]).toEqual([undefined, undefined, undefined, undefined]);
  });

  test("memoryCall: the card's field from a result's details (a pre-3.2f result: the id alone)", () => {
    expect(memoryCall({ memory: 3 })).toEqual({ id: 3, kind: "add" });
    expect(memoryCall({ memory: { id: 4, kind: "update", text: " new\ntext " } })).toEqual({ id: 4, kind: "update", text: "new text" });
    expect(memoryCall({ memory: { id: 5, kind: "remove", text: "ignored" } })).toEqual({ id: 5, kind: "remove" });
    expect(memoryCall({ memory: { id: 6, kind: "weird", text: "t" } })).toEqual({ id: 6, kind: "add", text: "t" });
    for (const d of [undefined, null, {}, { memory: 0 }, { memory: -1 }, { memory: "3" }, { memory: { id: "3" } }, { memory: { id: 1.5 } }]) expect(memoryCall(d)).toBeUndefined();
  });
});

describe("over HTTP (stub server)", () => {
  let srv: Srv, c: Client, sid = "";
  beforeAll(async () => {
    srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: { HOME: join(tmp, "fake-home") } });
    c = client(srv.base);
    sid = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
  });
  afterAll(() => srv?.stop());
  const remember = async (args: Record<string, unknown>) => (await runTools(c, sid, `STUB_TOOL:remember ${JSON.stringify(args)}`))[0];
  const notes = async () => (await c.get(`/api/memory/${TEST_PROJECT}`)).j.notes as any[];
  const section = async () => {
    await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_SECTION:memory" });
    return (await waitReply(c, sid, "memory=")).text;
  };
  const state = async () => (await c.get(`/api/sessions/${sid}/state`)).j.memory;

  test("the tool card names what the call proposed; an update waits on the note, approved with what the owner saw", async () => {
    const add = await remember({ text: "Run the tests with npm test." });
    expect([add.status, add.memory]).toEqual(["done", { id: 1, kind: "add", text: "Run the tests with npm test." }]);
    expect(JSON.stringify(add.output)).toContain("under this call, or in Settings > Memory");
    const s0 = await state();
    expect(s0).toEqual({ projectId: TEST_PROJECT, pending: 1, approved: 0, rev: expect.any(Number) });
    let r = await c.post(`/api/memory/${TEST_PROJECT}/1`, { action: "approve", expect: { text: "Run the tests with npm test." } });
    expect([r.status, r.j.note.status]).toEqual([200, "approved"]);
    const s1 = await state();
    expect(s1.rev).toBeGreaterThan(s0.rev);
    // an update: the card names the change; the note in force (and the section) as it was until approved
    const upd = await remember({ action: "update", id: 1, text: "Run the tests with bun test." });
    expect([upd.status, upd.memory]).toEqual(["done", { id: 1, kind: "update", text: "Run the tests with bun test." }]);
    expect(upd.output).toContain("Proposed new text for [1]");
    // the note's own text: nothing proposed, so no decision under the call (no memory on the card)
    const same = await remember({ action: "update", id: 1, text: "Run the tests with npm test." });
    expect([same.status, same.output, same.memory]).toEqual(["done", "Note [1] says that already.", undefined]);
    expect((await notes())[0]).toMatchObject({ id: 1, status: "approved", text: "Run the tests with npm test.", proposal: { text: "Run the tests with bun test.", session: String(sid) } });
    expect((await notes())[0].proposal.key).toBeUndefined();
    expect(await state()).toMatchObject({ pending: 1, approved: 1 });
    expect(await section()).toContain("- [1] Run the tests with npm test.");
    r = await c.post(`/api/memory/${TEST_PROJECT}/1`, { action: "approve", expect: { text: "Run the tests with npm test." } });
    expect([r.status, r.j.code]).toEqual([409, "memory_changed"]);
    r = await c.post(`/api/memory/${TEST_PROJECT}/1`, { action: "approve", expect: { text: "Run the tests with bun test." } });
    expect([r.status, r.j.note.text, r.j.note.proposal]).toEqual([200, "Run the tests with bun test.", undefined]);
    expect(await section()).toContain("- [1] Run the tests with bun test.");
    expect(srv.log()).toContain(`memory note 1 of project ${TEST_PROJECT}: update proposed`);
    expect(srv.log()).not.toContain("bun test."); // texts are never logged
  }, 60000);

  test("remove: discarded (the note stays), then approved (the note goes); the id as text; errors as tool results", async () => {
    const rm = await remember({ action: "remove", id: "1" });
    expect([rm.status, rm.memory]).toEqual(["done", { id: 1, kind: "remove" }]);
    expect((await notes())[0].proposal).toEqual({ forget: true, createdAt: expect.any(Number), session: String(sid) });
    let r = await c.post(`/api/memory/${TEST_PROJECT}/1`, { action: "discard", expect: { forget: true } });
    expect([r.status, r.j.note.id, r.j.notes.length, r.j.notes[0].proposal]).toEqual([200, 1, 1, undefined]);
    r = await c.post(`/api/memory/${TEST_PROJECT}/1`, { action: "discard" });
    expect([r.status, r.j.code]).toEqual([409, "memory_changed"]);
    await remember({ action: "remove", id: 1 });
    r = await c.post(`/api/memory/${TEST_PROJECT}/1`, { action: "approve", expect: { forget: true } });
    expect([r.status, r.j.note.forgotten, r.j.notes]).toEqual([200, true, []]);
    expect(await state()).toBeUndefined(); // no notes: no key
    expect(srv.log()).toContain("memory note 1 removed (its proposed removal approved)");
    // the tool's own errors: no id, no such note, no text, a bad action (remove of a gone note is no error)
    for (const [args, want] of [
      [{ action: "update", text: "x" }, "update needs the note's id"],
      [{ action: "update", id: 7, text: "x" }, "there is no such note"],
      [{ action: "update", id: 7 }, "update needs the note's new text"],
    ] as const) {
      const t = await remember(args);
      expect([t.status, t.output.includes(want), t.memory]).toEqual(["error", true, undefined]);
    }
    const gone = await remember({ action: "remove", id: 7 });
    expect([gone.status, gone.output]).toEqual(["done", "There is no note [7] (anymore)."]);
    // a malformed expect
    await remember({ text: "Another note." });
    const id = (await notes())[0].id;
    for (const expectBody of [[], "x", { text: 5 }, { forget: "yes" }, { text: "a", forget: true }]) {
      r = await c.post(`/api/memory/${TEST_PROJECT}/${id}`, { action: "approve", expect: expectBody });
      expect([JSON.stringify(expectBody), r.status, r.j.code]).toEqual([JSON.stringify(expectBody), 400, "bad_memory"]);
    }
    r = await c.post(`/api/memory/${TEST_PROJECT}/${id}`, { action: "discard", expect: { text: "Another note." } });
    expect([r.status, r.j.notes]).toEqual([200, []]);
  }, 60000);

  test("plan mode: changes can be proposed too (they change nothing in the project)", async () => {
    expect(blockedInPlanMode("remember", { action: "update", id: 1, text: "x" })).toBeUndefined();
    expect(blockedInPlanMode("remember", { action: "remove", id: 1 })).toBeUndefined();
    const n = (await c.post(`/api/memory/${TEST_PROJECT}`, { text: "Plan note." })).j.note;
    expect((await c.post(`/api/sessions/${sid}/plan`, { on: true })).status).toBe(200);
    try {
      const t = await remember({ action: "update", id: n.id, text: "Plan note, changed." });
      expect([t.status, t.memory]).toEqual(["done", { id: n.id, kind: "update", text: "Plan note, changed." }]);
      expect((await notes()).find((x) => x.id === n.id).proposal.text).toBe("Plan note, changed.");
    } finally {
      expect((await c.post(`/api/sessions/${sid}/plan`, { on: false })).status).toBe(200);
    }
  }, 60000);
});
