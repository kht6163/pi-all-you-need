/**
 * Session links (Stage 3.3f): a session that another session started and works for keeps `meta.parent` = SessionLink.
 * Two kinds: "subagent" (Stage 3.2h, src/subagents.ts: hidden from the session list, reports back by itself) and
 * "team" (Agent Teams, a member of a lead's team: listed like any session). The kinds share the shape, the name rule
 * and these helpers; what a kind's session was created with (its instructions) the kind registers here, so this file
 * imports nothing of piayn's (src/agent.ts and the kinds' files import it; it never imports them).
 *
 * A link whose kind is missing or not known reads as a subagent's (the 3.2h behaviour: every link was one).
 */

export type LinkKind = "subagent" | "team";
/** How a session links to the one it works for. */
export type SessionLink = { sessionId: string; kind: LinkKind; name: string };

/** A linked session's name (its address in its kind's tool): kebab-case, at most 40 characters. */
export const LINK_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The link's kind: "team" only when it says so; anything else (missing, unknown) is a subagent's. */
export const linkKind = (link: unknown): LinkKind => ((link as any)?.kind === "team" ? "team" : "subagent");

/** Left out of GET /api/sessions unless `?all=1` (agent.ts listSessions): every link but a team member's. */
export const hiddenLink = (link: unknown): boolean => !!link && linkKind(link) !== "team";

/** Per kind: the agent instructions a session of that kind was created with, by its name. */
const instructionsOf = new Map<LinkKind, (name: string) => string>();

/** A kind's file registers its instructions (at module load: subagents.ts childInstructions). Once per kind. */
export function registerLinkKind(kind: LinkKind, spec: { instructions: (name: string) => string }): void {
  if (instructionsOf.has(kind)) throw new Error(`link kind ${kind} registered twice`);
  instructionsOf.set(kind, spec.instructions);
}

/**
 * The instructions the linked session was created with (agent.ts branchSession: its branch, a top-level session,
 * drops them while they are still these, and the tool filter with them). Undefined for no link or a kind that did not
 * register (Stage 3.3f: "team" until Agent Teams).
 */
export function linkInstructions(link: unknown): string | undefined {
  if (!link) return undefined;
  return instructionsOf.get(linkKind(link))?.(String((link as any).name ?? ""));
}
