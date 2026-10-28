/**
 * The model of a linked session (Stage 3.4r, D111): which model a subagent (`subagent spawn`) or a team member
 * (`team start`) runs on, and the instructions' text naming the models the owner allows. Pure: the deps come from
 * openAgent (AgentOptions.linkedModels: the owner's list, data/provider.json subagentModels, and why a model cannot be
 * used now; the registry, the --model pin, the thinking clamp), so subagents.ts and teams.ts can share it without
 * importing agent.ts (as links.ts). Every refusal tells the agent to leave the choice to the user: models are the
 * user's (the reporter's MODEL_FAILED rule). Adapted in meaning from pi-pocket (MIT) src/server/extensions/subagents.ts
 * and src/server/app.ts allowSubagentModel (same list name and key shape, same limit, piayn's own words and checks).
 */
import type { ModelRef } from "./provider.ts";

export type LinkedModelDeps = {
  /** The owner's list, "provider/modelId" keys, read on every call (empty: linked sessions run on their session's model). */
  allowed: () => readonly string[];
  /** Why a model cannot be used now (not in the registry, provider not set up, sign-in expired), or undefined. */
  problem: (ref: ModelRef) => Promise<string | undefined>;
  /** The live registry knows the model. */
  known: (ref: ModelRef) => boolean;
  /** --model / PIAYN_MODEL: every session runs on it, so a model choice means nothing. */
  pinned: () => ModelRef | undefined;
  /** The level a model runs a wanted level at (agent.ts clampThinking). */
  clampThinking: (ref: ModelRef, level: string) => string;
  /** Thinking levels, lowest first (agent.ts THINKING_LEVELS). */
  levels: readonly string[];
};

/** "provider/modelId" (the favorites' and the allowlist's key). */
export const keyOf = (r: ModelRef): string => `${r.provider}/${r.modelId}`;
/** A key split at its first "/" (provider ids never hold one, model ids may); undefined when either part is empty. */
export function refOf(key: unknown): ModelRef | undefined {
  if (typeof key !== "string") return undefined;
  const i = key.indexOf("/");
  if (i <= 0 || i === key.length - 1) return undefined;
  return { provider: key.slice(0, i), modelId: key.slice(i + 1) };
}

/** No list (or a model asked for in a wrong shape): the session's own model only. */
export const NO_CHOICE = "Subagents and team members run on this session's model: you cannot choose another. Leave model out. If the work needs a different model, stop and ask the user: only they choose models.";
/** A model the owner's list does not hold. */
export const NOT_ALLOWED = (key: string, list: readonly string[]) => `${key} is not one of the models the user allows (${list.join(", ")}). Do not pick another model on your own: leave model out, or stop and ask the user.`;
/** A model of the list that cannot run now. */
export const NOT_NOW = (key: string, why: string) => `${key} cannot be used now: ${why}. Stop and tell the user; do not use another model instead.`;
/** The server pins every session's model. */
export const PINNED = (pin: string) => `The server pins every session to ${pin} (--model): leave model out.`;

export type LinkedChoice = { model: ModelRef; thinking: string; other: boolean; note: string } | { refuse: string };

/**
 * The level `ref` thinks at when `level` is wanted (Stage 3.9x, D182, pi-pocket's levelFor): `level` itself, else the
 * nearest lower level the model has, else its lowest. A level the model has is one clampThinking leaves as it is; a model
 * the registry does not know keeps `level`.
 */
export function levelFor(d: Pick<LinkedModelDeps, "clampThinking" | "levels">, ref: ModelRef, level: string): string {
  const at = d.levels.indexOf(level);
  if (at < 0) return d.clampThinking(ref, level);
  const has = (l: string) => d.clampThinking(ref, l) === l;
  for (let i = at; i >= 0; i--) if (has(d.levels[i]!)) return d.levels[i]!;
  return d.levels.find(has) ?? d.clampThinking(ref, level);
}

/**
 * The model and thinking level a spawn / start uses, or the sentence the tool answers instead (nothing made). `asked`:
 * the tool's model argument ("provider/modelId"; absent, empty or the parent's own: the parent's model); `askedThinking`:
 * its thinking argument, any level (Stage 3.9x, D182: a child may think harder than its parent; thinking levels do not
 * compare across models, and the owner's list already limits cost); absent, the parent's level (`parentThinking`). The
 * model runs it at levelFor. `note`: why the level is not the one wanted (its model has no such level).
 */
export async function chooseLinkedModel(d: LinkedModelDeps, o: { asked: unknown; askedThinking: unknown; parent: ModelRef; parentThinking: string; who: "subagent" | "member" }): Promise<LinkedChoice> {
  const askedLevel = typeof o.askedThinking === "string" && d.levels.includes(o.askedThinking) ? o.askedThinking : undefined;
  const wanted = askedLevel ?? o.parentThinking;
  const noteOf = (thinking: string) => thinking !== wanted ? `, thinking at ${thinking}: its model has no ${wanted}` : "";
  const asked = typeof o.asked === "string" ? o.asked.trim() : o.asked;
  if (asked === undefined || asked === null || asked === "" || asked === keyOf(o.parent)) {
    const thinking = levelFor(d, o.parent, wanted);
    return { model: o.parent, thinking, other: false, note: noteOf(thinking) };
  }
  if (typeof asked !== "string") return { refuse: NO_CHOICE };
  const pin = d.pinned();
  if (pin) return { refuse: PINNED(keyOf(pin)) };
  const list = d.allowed();
  if (!list.length) return { refuse: NO_CHOICE };
  const ref = refOf(asked);
  // the agent's text, shown back cut short either way (a listed key is at most 64 + 1 + 256 characters)
  if (!ref || !list.includes(keyOf(ref))) return { refuse: NOT_ALLOWED((ref ? keyOf(ref) : asked).slice(0, 330), list) };
  const key = keyOf(ref);
  const why = !d.known(ref) ? "it is not in the model list now" : await d.problem(ref);
  if (why) return { refuse: NOT_NOW(key, why) };
  const thinking = levelFor(d, ref, wanted);
  return { model: ref, thinking, other: true, note: noteOf(thinking) };
}

/**
 * The instructions' text naming the owner's list for a session that can spawn / start (`subagents` / `teams`: that
 * tool is on for it), or undefined (no list, a pin, or neither tool: no section, today's bytes).
 */
export function linkedModelsSection(d: Pick<LinkedModelDeps, "allowed" | "pinned">, o: { subagents: boolean; teams: boolean }): string | undefined {
  if (!o.subagents && !o.teams) return undefined;
  if (d.pinned()) return undefined;
  const list = d.allowed();
  if (!list.length) return undefined;
  const who = o.subagents && o.teams ? "subagents and team members" : o.subagents ? "subagents" : "team members";
  return `The user also allows these models for ${who}, passed as model (provider/modelId): ${list.join(", ")}. Leave model out unless the work needs one of them; never any other.`;
}
