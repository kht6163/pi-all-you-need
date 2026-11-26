// (Stage 5.3f) The startup check for the old default project's sessions (src/legacy.ts migrateLegacyDefault) records how
// far a scan found none (data/legacy-scan.json): the next start reads only the session metas of conversations made
// since, a mark that is not one counts as none, and a session of the old default project made later is still found
// and migrated. In process (a bare agent, a ProjectStore); the server's wiring is in server-projects-legacy.test.ts.
// Run: bun test tests/legacy-scan.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { context, createSession, openAgent, type Agent } from "../src/agent.ts";
import { LEGACY_SCAN_FILE, migrateLegacyDefault } from "../src/legacy.ts";
import { ProjectStore } from "../src/projects.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-legacy-scan-");
const project = { id: "psample0001", path: tmp };
let agent: Agent;
let reads = 0;
beforeAll(async () => {
  agent = await openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: tmp, shellPath: "/bin/sh", modelId: "x", log: () => {} });
  const h: any = agent.harness;
  const snapshot = h.snapshot.bind(h);
  h.snapshot = (...a: any[]) => { reads++; return snapshot(...a); };
});
afterAll(async () => {
  await agent?.harness.close(context).catch(() => {});
  await agent?.codemode.close().catch(() => {});
});

/** The documents one migrateLegacyDefault reads, and its result. */
async function migrate(projects: ProjectStore, mark?: string) {
  const before = reads;
  const r = await migrateLegacyDefault(agent, projects, { folder: tmp, mark });
  return { r, read: reads - before };
}

describe("the legacy scan's mark (Stage 5.3f)", () => {
  test("a scan that finds none is recorded; the next reads only what was made since; a later legacy session is still migrated", async () => {
    const projects = new ProjectStore({ file: join(tmp, "projects.json") });
    projects.load();
    const mark = join(tmp, LEGACY_SCAN_FILE);
    const ids: number[] = [];
    for (let i = 0; i < 30; i++) ids.push(Number((await createSession(agent, project)).id));
    const first = await migrate(projects, mark);
    expect([first.r.skipped, first.r.scanned, first.read]).toEqual(["none", 30, 30]);
    expect(JSON.parse(readFileSync(mark, "utf8"))).toEqual({ v: 1, noneThrough: Math.max(...ids) });
    // the next start: nothing made since, nothing read (before: all 30 again)
    const again = await migrate(projects, mark);
    expect([again.r.skipped, again.r.scanned, again.read]).toEqual(["none", 0, 0]);
    // without a mark (a caller that keeps none): every conversation, as before
    expect((await migrate(projects)).read).toBe(30);
    // a mark that is not one: a full scan, then recorded again
    writeFileSync(mark, "{ not json");
    expect((await migrate(projects, mark)).read).toBe(30);
    expect(JSON.parse(readFileSync(mark, "utf8")).noneThrough).toBe(Math.max(...ids));
    // two sessions made since, one of the old default project (no projectId, as an older binary made them): found and
    // migrated, reading only those two metas and the newest one's agent document (its folder)
    await createSession(agent, project);
    const old = Number((await createSession(agent, tmp)).id);
    const later = await migrate(projects, mark);
    expect([later.r.created, later.r.sessions, later.r.folder, later.read]).toEqual([true, { active: 1, archived: 0 }, tmp, 3]);
    expect(projects.legacyId).toBe(later.r.id);
    expect(old).toBeGreaterThan(Math.max(...ids));
    // migrated: no scan at all after that
    expect((await migrate(projects, mark)).r.skipped).toBe("done");
    expect(existsSync(mark)).toBe(true);
  }, 30_000);
});
