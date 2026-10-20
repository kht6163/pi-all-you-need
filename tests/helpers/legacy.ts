// What earlier releases left behind, for the legacy.ts migration tests (Stage 3.0q: moved out of
// server-projects.test.ts, shared by the files it was split into).
import { expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Sessions of the old default project, created in data/piayn.sqlite with the conversation cwd = `folder` and a meta
 * without projectId (and one storing "default"), one archived, one deleted. `only: "deleted"` stops after the deleted one.
 */
export async function seedLegacy(home: string, folder: string, opts: { only?: "deleted" } = {}) {
  mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
  const { openAgent, createSession, archiveSession, deleteSession, SessionMeta, context } = await import("../../src/agent.ts");
  const agent = await openAgent({ stub: true, dbPath: join(home, "data", "piayn.sqlite"), workspace: folder, modelId: "x", log() {} });
  try {
    const mk = async () => { const conv: any = await createSession(agent, folder); return conv; };
    const deleted = await mk();
    await deleteSession(deleted);
    if (opts.only === "deleted") return { deleted: String(deleted.id) } as Record<string, string>;
    const plain = await mk();
    expect((await agent.harness.snapshot(SessionMeta, plain.id, context) as any).projectId).toBeUndefined();
    expect((await plain.agent(context)).cwd).toBe(folder);
    const dflt = await mk();
    await dflt.commit(async (tx: any) => { Object.assign(await tx.doc(SessionMeta, dflt.id), { projectId: "default" }); }, context);
    const archived = await mk();
    await archiveSession(archived, true);
    return { plain: String(plain.id), dflt: String(dflt.id), archived: String(archived.id), deleted: String(deleted.id) };
  } finally { await agent.harness.close(context); }
}

/** <home>/data/projects.json */
export const projectsFile = (home: string) => join(home, "data", "projects.json");
