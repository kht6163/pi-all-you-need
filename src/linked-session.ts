/**
 * Making a linked session (Stage 5.5b, review S7): the subagent tool's spawn (src/subagents.ts), a team's start
 * (src/teams.ts) and a workflow's admit (src/workflows.ts) each had a copy of the new conversation, its settings and its
 * meta's fields (a field added to one, such as 5.2g's `workflow`, had to be added to each), and the first two of the
 * free name a definition's child gets. A leaf: pi-durable's configure, masking and the link type only.
 */
import { configure } from "@earendil-works/pi-durable";
import type { SessionLink } from "./links.ts";
import { maskAll } from "./mask.ts";

/** The first free name for a child of definition `base` ("reviewer", "reviewer-2", ...), or undefined. */
export function freeName(base: string, taken: (name: string) => boolean): string | undefined {
  if (!taken(base)) return base;
  for (let i = 2; i < 100; i++) { const n = `${base.slice(0, 40 - String(i).length - 1)}-${i}`; if (!taken(n)) return n; }
  return undefined;
}

/**
 * The name a definition's child gets when the call gives none: the first free one from `base` among the names of the
 * live records (`isLive`) and `reserved` (a team's lead), or "" when there is none (the caller's name check refuses it).
 */
export async function freeLinkedName<R>(base: string, records: Record<string, R>, isLive: (r: R) => Promise<boolean>, reserved?: string): Promise<string> {
  const live = new Set<string>();
  for (const [n, r] of Object.entries(records)) if (await isLive(r)) live.add(n);
  return freeName(base, (n) => live.has(n) || n === reserved) ?? "";
}

export type LinkedSessionSpec = {
  /** agent.ts SessionMeta (the doc token). */
  meta: any;
  /** Its link: the session it works for, the kind, its name (also its title, display-masked). */
  parent: SessionLink;
  projectId: string;
  /** Its createdAt and updatedAt. */
  now: number;
  /** Its model and thinking level (also its meta's ownModel, modelSet); absent: the harness's default, no ownModel. */
  model?: { provider: string; modelId: string; thinking: string };
  /** Its folder; absent: the harness's default. */
  cwd?: string;
  instructions: string;
  /** Tools it never gets (a tool filter); none or empty: no filter. */
  removeTools?: readonly any[];
  /** Its meta's toolset ("read-only": the read_only guard's and section's). */
  toolset?: "read-only";
  /** More meta fields, after the others (a workflow node's `workflow`). */
  extraMeta?: Record<string, unknown>;
};

/**
 * Makes the linked session inside commit `tx`: the conversation, its settings, its meta. Writes only (the caller does
 * its table reads before: a commit reads the tables only before it writes one). Its id, as a string.
 */
export async function createLinkedSession(tx: any, o: LinkedSessionSpec): Promise<string> {
  const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
  await configure(tx, created.id, {
    ...(o.model ? { model: { provider: o.model.provider, modelId: o.model.modelId }, thinkingLevel: o.model.thinking as any } : {}),
    ...(o.cwd !== undefined ? { cwd: o.cwd } : {}),
    instructions: o.instructions,
    ...(o.removeTools?.length ? { tools: { remove: [...o.removeTools] } } : {}),
  });
  Object.assign(await tx.doc(o.meta, created.id), {
    // its name is its title (set: no first-message or model-written title replaces it; a rename still may)
    title: maskAll(o.parent.name), titleSet: true, createdAt: o.now, updatedAt: o.now, projectId: o.projectId,
    parent: o.parent,
    ...(o.model ? { modelSet: true, ownModel: { provider: o.model.provider, modelId: o.model.modelId, thinkingLevel: o.model.thinking } } : {}),
    ...(o.toolset ? { toolset: o.toolset } : {}),
    ...o.extraMeta,
  });
  return String(created.id);
}
