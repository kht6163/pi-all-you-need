/**
 * When a session's context is compacted (Stage 3.9x, D182; after pi-pocket 0.25.0 #174 and 0.26.0 "one bad compaction
 * setting no longer resets the others", its src/server/compaction.ts): the owner's file `$PIAYN_HOME/data/compaction.json`,
 * pi-durable's `settings.compaction` (CompactionSettings) in the shape of Pi's `compaction` settings:
 *
 *   { "reserveTokens": 16384, "keepRecentTokens": 20000, "backgroundTokens": 0, "enabled": true,
 *     "modelOverrides": { "openai-codex/gpt-6.1-sol": { "reserveTokens": 350000 } } }
 *
 * Every field is optional; one left out keeps pi-durable's default (DEFAULT_COMPACTION_POLICY), and a model of
 * `modelOverrides` (keyed by the exact "provider/modelId") takes the general value for each field it leaves out, so a
 * model with a large window can compact at its own point. piayn reads no Pi settings file (its data is its own).
 * (Stage 4.9b, D247) With no general reserveTokens, each model's own default is room for its summary (summaryReserve,
 * reservingReader), not pi-durable's 16384.
 *
 * Read afresh when the file changes (its mtime and size, checked at each use: pi-durable reads its settings at each
 * generation and compaction, agent.ts openAgent). A value that is not valid is left out on its own, with one log line
 * per distinct problem: the other fields, and the other models' entries, still count. A file that is not JSON, or not an
 * object, counts as none (also logged once). No route writes it; the owner edits it, and it applies to the next request.
 */
import { DEFAULT_COMPACTION_POLICY, type CompactionPolicy, type CompactionSettings } from "@earendil-works/pi-durable";
export type { CompactionSettings };
import { readFileSync, statSync } from "node:fs";
import { errLine } from "./mask.ts";

/** The file's name in the data folder. */
export const COMPACTION_FILE = "compaction.json";

const COUNTS = ["reserveTokens", "keepRecentTokens", "backgroundTokens"] as const;
/** At most this many models in modelOverrides (more are left out): a typo cannot make a huge object read at each use. */
const MAX_OVERRIDES = 200;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** A key or a value shown in a log line: JSON, cut short. */
const shown = (v: unknown) => { let s: string; try { s = JSON.stringify(v) ?? String(v); } catch { s = String(v); } return s.length > 80 ? `${s.slice(0, 80)}…` : s; };

/** The valid fields of one policy object (`where`: its name in the log lines), each checked on its own. */
function policyOf(raw: Record<string, unknown>, where: string, warn: (line: string) => void): Partial<CompactionPolicy> {
  const out: { -readonly [K in keyof CompactionPolicy]?: CompactionPolicy[K] } = {};
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === "boolean") out.enabled = raw.enabled;
    else warn(`${where}.enabled ${shown(raw.enabled)} is left out: not true or false`);
  }
  for (const f of COUNTS) {
    if (raw[f] === undefined) continue;
    if (whole(raw[f])) out[f] = raw[f];
    else warn(`${where}.${f} ${shown(raw[f])} is left out: not a whole number of tokens (0 or more)`);
  }
  return out;
}

/**
 * The settings in a parsed file: its valid general fields, and each valid modelOverrides entry with its valid fields
 * (an entry with none left is left out). Unknown fields are ignored. Pure; `warn` gets one line per problem.
 */
export function compactionSettings(raw: unknown, warn: (line: string) => void = () => {}): CompactionSettings {
  if (raw === undefined) return {};
  if (!isObject(raw)) { warn("compaction.json is left out: not a JSON object"); return {}; }
  const general = policyOf(raw, "compaction", warn);
  if (raw.modelOverrides === undefined) return general;
  if (!isObject(raw.modelOverrides)) { warn("compaction.modelOverrides is left out: not an object of \"provider/modelId\" keys"); return general; }
  const modelOverrides: Record<string, Partial<CompactionPolicy>> = {};
  let n = 0;
  for (const [key, entry] of Object.entries(raw.modelOverrides)) {
    const where = `compaction.modelOverrides[${shown(key)}]`;
    const slash = key.indexOf("/");
    if (slash <= 0 || slash === key.length - 1) { warn(`${where} is left out: the name must be provider/modelId`); continue; }
    if (!isObject(entry)) { warn(`${where} is left out: not an object`); continue; }
    if (++n > MAX_OVERRIDES) { warn(`compaction.modelOverrides: only the first ${MAX_OVERRIDES} models count`); break; }
    const own = policyOf(entry, where, warn);
    if (Object.keys(own).length) modelOverrides[key] = own;
  }
  return Object.keys(modelOverrides).length ? { ...general, modelOverrides } : general;
}

/**
 * What pi-durable compacts by, read afresh when `file` changes: compactionSettings of its JSON ({} with no file). Each
 * distinct problem goes to `log` once per server run.
 */
export function compactionReader(file: string, log: (line: string) => void): () => CompactionSettings {
  const warned = new Set<string>();
  const warn = (line: string) => { if (warned.size < 500 && !warned.has(line)) { warned.add(line); log(`${line} (${file})`); } };
  let seen = "", value: CompactionSettings = {};
  return () => {
    let stamp: string;
    try { const s = statSync(file); stamp = `${s.mtimeMs}:${s.size}`; } catch { stamp = "none"; }
    if (stamp === seen) return value;
    seen = stamp;
    if (stamp === "none") return (value = {});
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) { warn(`compaction.json is left out: ${errLine(e, 120)}`); return (value = {}); }
    return (value = compactionSettings(raw, warn));
  };
}

/**
 * The policy for `ref` in a conversation, field by field as pi-durable's compactionPolicy (harness/compaction.js; not
 * exported) picks it: the conversation's modelOverrides entry, the settings' entry, the conversation's own fields
 * (`conversation`: its pi.agent compaction), the settings' general fields, pi-durable's defaults. The conversation's own
 * `enabled: false` beats the settings' model entry (its own model entry still beats it). (Stage 10.4e, D493: before,
 * the conversation's layer was left out; piayn writes only a brief keepRecentTokens there, D335, which no threshold reads.)
 */
export function compactionPolicyFor(settings: CompactionSettings | undefined, ref: { provider: string; modelId: string } | undefined, conversation?: CompactionSettings): CompactionPolicy {
  const { modelOverrides, ...general } = settings ?? {};
  const key = ref ? `${ref.provider}/${ref.modelId}` : undefined;
  const conversationModel = key === undefined ? undefined : conversation?.modelOverrides?.[key];
  const layers: (Partial<CompactionPolicy> | undefined)[] = [conversationModel, key === undefined ? undefined : modelOverrides?.[key], conversation];
  const field = <K extends keyof CompactionPolicy>(k: K): CompactionPolicy[K] =>
    (layers.find((l) => l?.[k] !== undefined)?.[k] ?? (general as Partial<CompactionPolicy>)[k] ?? DEFAULT_COMPACTION_POLICY[k]) as CompactionPolicy[K];
  return {
    enabled: conversationModel?.enabled ?? (conversation?.enabled === false ? false : field("enabled")),
    reserveTokens: field("reserveTokens"),
    keepRecentTokens: field("keepRecentTokens"),
    backgroundTokens: field("backgroundTokens"),
  };
}

/** What summaryReserve reads of a model (pi-ai's Model). */
export type ReserveModel = { readonly provider: string; readonly id: string; readonly contextWindow?: number; readonly maxTokens?: number };

/**
 * (Stage 4.9b, D247) The most free context kept by default: pi-durable's summary budget is then 26214 tokens, room for a
 * long session's summary without compacting much earlier than before (after pi-pocket (MIT) 0.28.1 #307 a58fde47).
 */
export const RESERVE_LIMIT = 32_768;

/**
 * The free context kept for a model when compaction.json gives no general reserveTokens (Stage 4.9b, D247; after
 * pi-pocket (MIT) 0.28.1 a58fde47). pi-durable writes a summary in at most 0.8 x reserveTokens, thinking included; its
 * default 16384 gives 13107, and a long session's summary grows past that (each folds in the one before): it stops at
 * "length", the compaction fails, and every run after fails too. This keeps room for all the output the model can
 * write, up to RESERVE_LIMIT and a quarter of its context window, and never less than pi-durable's default — but for a
 * window under SMALL_WINDOW a quarter of it wins (Stage 5.0e).
 */
export function summaryReserve(model: ReserveModel): number {
  const fallback = DEFAULT_COMPACTION_POLICY.reserveTokens;
  const max = Number(model.maxTokens), win = Number(model.contextWindow);
  const output = max > 0 ? Math.ceil(max / 0.8) : RESERVE_LIMIT;
  const quarter = win > 0 ? Math.floor(win / 4) : fallback;
  // (Stage 5.0e, D264; D247 supplement) a small window (an endpoint's 8192, a vLLM max_model_len): a quarter of it, even
  // under pi-durable's default — 16384 kept free of 8192 leaves less than nothing, so every turn tried to compact
  if (win > 0 && win < SMALL_WINDOW) return Math.min(output, quarter);
  return Math.max(fallback, Math.min(output, RESERVE_LIMIT, quarter));
}
/** (Stage 5.0e) Below this context window a model's reserve is a quarter of it, not pi-durable's 16384 at least. */
export const SMALL_WINDOW = 65_536;

/**
 * `read` (compactionReader) with each of `models` given its summaryReserve in modelOverrides, unless the owner set a
 * general reserveTokens (then as it is) or one for that model (it keeps it). pi-durable resolves a model's policy from
 * its modelOverrides entry and does not say which model it asks for, so every known model gets one (about 1600:
 * about 0.45 ms to make). The reader's value is not changed.
 *
 * (Stage 4.9r) The value made is kept and given again while the reader's value (the same object, or one of the same
 * JSON) and the models (each one's provider, id, maxTokens and contextWindow, in order) are as before: pi-durable reads
 * the settings several times as a run starts, and making about 1600 entries each time held the event loop for tens of
 * milliseconds there. The value given is shared: it is not to be changed.
 *
 * (Stage 5.3e) `generation`, the registry's change count (registry.ts modelsGeneration): while it is the number it was
 * when the value was made, the models are not listed again (listing them, about 1600 copied from every provider, and
 * comparing them was most of the cost of a read). Without it (undefined), the list is compared at each read as above.
 */
export function reservingReader(read: () => CompactionSettings, models: () => Iterable<ReserveModel>, generation?: () => number | undefined): () => CompactionSettings {
  let seenRaw: CompactionSettings | undefined, seenJson = "", seenModels: unknown[] = [], made: CompactionSettings | undefined, seenGen: number | undefined;
  return () => {
    const raw = read();
    if (raw.reserveTokens !== undefined) return raw;
    const gen = generation?.();
    if (made !== undefined && gen !== undefined && gen === seenGen) {
      if (raw === seenRaw) return made;
      const json = JSON.stringify(raw);
      if (json === seenJson) { seenRaw = raw; return made; }
    }
    seenGen = gen;
    let list: ReserveModel[];
    try { list = [...models()]; } catch { list = []; }
    const keys: unknown[] = new Array(list.length * 4);
    let same = made !== undefined && seenModels.length === keys.length;
    for (let i = 0; i < list.length; i++) {
      const m = list[i], k = i * 4;
      keys[k] = m?.provider; keys[k + 1] = m?.id; keys[k + 2] = m?.maxTokens; keys[k + 3] = m?.contextWindow;
      if (same && (keys[k] !== seenModels[k] || keys[k + 1] !== seenModels[k + 1] || keys[k + 2] !== seenModels[k + 2] || keys[k + 3] !== seenModels[k + 3])) same = false;
    }
    if (same && raw !== seenRaw) {
      const json = JSON.stringify(raw);
      if (json === seenJson) seenRaw = raw; else same = false;
    }
    if (same) return made!;
    seenRaw = raw; seenJson = JSON.stringify(raw); seenModels = keys;
    return (made = withReserves(raw, list));
  };
}

/** raw with each of list given its summaryReserve in modelOverrides, the owner's own values kept (reservingReader). */
function withReserves(raw: CompactionSettings, list: ReserveModel[]): CompactionSettings {
  const modelOverrides: Record<string, Partial<CompactionPolicy>> = { ...raw.modelOverrides };
  for (const m of list) {
    if (typeof m?.provider !== "string" || typeof m.id !== "string") continue;
    const key = `${m.provider}/${m.id}`;
    const own = modelOverrides[key];
    if (own?.reserveTokens === undefined) modelOverrides[key] = { ...own, reserveTokens: summaryReserve(m) };
  }
  return Object.keys(modelOverrides).length ? { ...raw, modelOverrides } : raw;
}
