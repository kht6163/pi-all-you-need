// The same-file note (Stage 10.9h, D544; after pi-pocket (MIT) 0.33 e7157c74 / 3157fa17 / 4342550b): two sessions of a
// team (members, the lead) change one file with edit or write within an hour; the later one's tool result gets one line
// naming the other, once for each file and pair. src/team-same-file.ts.
// - over HTTP with the stub model (one server, one project, the "teams" switch on): a member's write after another's
//   gets the line; another file, the same pair again, the writer's own file again: none; the other way round: once;
//   the lead too (without "tell your lead"); an edit; a subagent (outside any team): none; the teams switch off: none.
// - the tracker alone with its clock: an hour later none, a pair once, the caps (oldest dropped first).
// Run: bun run t tests/teams-same-file.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SAME_FILE_KEEP, SAME_FILE_MS, sameFileNote, sameFileTracker } from "../src/team-same-file.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, runTools, send, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-teams-same-file-");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: { PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_TEAM_GATE_MS: "1000" } });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
}, 40_000);
afterAll(async () => { await srv?.stop(); });

const sidOf = (t: any) => /\(session (\d+)/.exec(String(t.output))?.[1] ?? "";
/** The lead starts member `name` and waits until its first answer came back. */
async function startMember(lead: string, name: string): Promise<string> {
  const [t] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "start", name, message: "hello" })}`);
  expect([t.status, String(t.output)]).toEqual(["done", expect.stringContaining(`Started ${name} (session `)]);
  await pollState(c, lead, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "team-message" && x.from === name && x.note) && s, { ms: 15_000 });
  return sidOf(t);
}
/** Session `id` writes `path`; the tool's output. */
async function write(id: string, path: string, content = "x"): Promise<string> {
  const [t] = await runTools(c, id, `STUB_TOOL:write ${JSON.stringify({ path, content })}`);
  expect([t.name, t.status]).toEqual(["write", "done"]);
  return String(t.output);
}
const NOTE = /Note: .* also changed this file/;

describe("the same-file note over HTTP (Stage 10.9h, D544)", () => {
  test("members and the lead: the later writer hears once per file and pair; another file, its own file again: nothing", async () => {
    const lead = await newSession(c);
    const a = await startMember(lead, "sf-a"), b = await startMember(lead, "sf-b");
    expect(await write(a, "same.txt")).not.toMatch(NOTE);
    // b after a: the line, at the end of the result
    const second = await write(b, "same.txt");
    expect(second).toEndWith(`Note: team member "sf-a" (session ${a}) also changed this file 1 min ago. Agree with it (the team tool, send) before you change more, or tell your lead.`);
    expect(await write(b, "other.txt")).not.toMatch(NOTE); // (another file)
    expect(await write(b, "same.txt")).not.toMatch(NOTE); // (b was the last to change it)
    // a after b: a new pair, once; then b after a again: told already
    expect(await write(a, "same.txt")).toContain(`Note: team member "sf-b" (session ${b}) also changed this file`);
    expect(await write(b, "same.txt")).not.toMatch(NOTE);
    // the lead (in the team: its own id is the team's): no "tell your lead"; an edit counts as a write
    const [e] = await runTools(c, lead, `STUB_TOOL:edit ${JSON.stringify({ path: "same.txt", edits: [{ oldText: "x", newText: "y" }] })}`);
    expect([e.status, String(e.output)]).toEqual(["done", expect.stringMatching(new RegExp(`Note: team member "sf-b" \\(session ${b}\\) also changed this file 1 min ago\\. Agree with it \\(the team tool, send\\) before you change more\\.$`))]);
    // a member after its lead: "your lead"
    expect(await write(a, "same.txt")).toContain(`Note: your lead (session ${lead}) also changed this file 1 min ago. Agree with it (the team tool, send) before you change more.`);
    // another team's session (a lead of its own) changing the same file: not this team
    const other = await newSession(c);
    expect(await write(other, "same.txt")).not.toMatch(NOTE);
  }, 60_000);

  test("a subagent is in no team: nothing recorded, no line", async () => {
    const parent = await newSession(c);
    const [t] = await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "sf-sub", message: "hello" })}`);
    expect(t.status).toBe("done");
    const sub = sidOf(t);
    await pollState(c, sub, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "assistant") && s, { ms: 15_000 });
    expect(await write(parent, "sub.txt")).not.toMatch(NOTE);
    expect(await write(sub, "sub.txt")).not.toMatch(NOTE);
    expect(await write(parent, "sub.txt")).not.toMatch(NOTE);
  }, 60_000);

  test("the teams switch off: no line (the hook is the team tool's extension's)", async () => {
    const lead = await newSession(c);
    const a = await startMember(lead, "off-a"), b = await startMember(lead, "off-b");
    try {
      expect((await c.post("/api/extensions", { id: "teams", on: false })).status).toBe(200);
      expect(await write(a, "off.txt")).not.toMatch(NOTE);
      expect(await write(b, "off.txt")).not.toMatch(NOTE);
    } finally {
      expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
    }
    // on again: off.txt's changes were not recorded while off; a then b now: the line
    expect(await write(a, "off.txt")).not.toMatch(NOTE);
    expect(await write(b, "off.txt")).toContain(`Note: team member "off-a" (session ${a})`);
  }, 60_000);
});

describe("the tracker (its clock)", () => {
  test("within the hour once per pair; an hour later nothing; teams and files apart", () => {
    let t = 1_000_000;
    const tr = sameFileTracker({ now: () => t });
    const A = { id: "2", name: "a" }, B = { id: "3", name: "b" };
    expect(tr.changed("1", "/p/f", A)).toBeUndefined();
    t += 5 * 60_000;
    expect(tr.changed("1", "/p/f", B)).toEqual({ ...A, at: 1_000_000 });
    expect(sameFileNote({ ...A, at: 1_000_000 }, t, "lead", true)).toBe(`\nNote: team member "a" (session 2) also changed this file 5 min ago. Agree with it (the team tool, send) before you change more, or tell your lead.`);
    expect(tr.changed("1", "/p/f", B)).toBeUndefined(); // (its own change)
    expect(tr.changed("9", "/p/f", A)).toBeUndefined(); // (another team)
    expect(tr.changed("1", "/p/g", A)).toBeUndefined(); // (another file)
    // A after B within the hour: a new pair, once; B after A: told already
    t += 60_000;
    expect(tr.changed("1", "/p/f", A)).toEqual({ ...B, at: t - 60_000 });
    expect(tr.changed("1", "/p/f", B)).toEqual(undefined);
    expect(tr.changed("1", "/p/f", A)).toEqual(undefined);
    // an hour and a minute after A's change: too old
    t += SAME_FILE_MS + 60_000;
    expect(tr.changed("1", "/p/f", B)).toBeUndefined();
    // (what was told more than an hour ago is forgotten with it: B after A again, a minute later, is told)
    t += 60_000;
    expect(tr.changed("1", "/p/f", A)).toEqual({ ...B, at: t - 60_000 });
    expect(tr.size().noted).toBe(1);
  });

  test("at most SAME_FILE_KEEP changes kept, the oldest dropped first", () => {
    let t = 0;
    const tr = sameFileTracker({ now: () => t });
    for (let i = 0; i < SAME_FILE_KEEP + 10; i++) { t += 1; tr.changed("1", `/p/${i}`, { id: "2", name: "a" }); }
    expect(tr.size().changes).toBe(SAME_FILE_KEEP);
    // the first files are forgotten; the newest are not
    expect(tr.changed("1", "/p/0", { id: "3", name: "b" })).toBeUndefined();
    expect(tr.changed("1", `/p/${SAME_FILE_KEEP + 9}`, { id: "3", name: "b" })).toEqual({ id: "2", name: "a", at: SAME_FILE_KEEP + 10 });
    expect(tr.size().changes).toBe(SAME_FILE_KEEP);
  });
});
