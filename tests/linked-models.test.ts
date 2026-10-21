// Stage 3.4r (D111): src/linked-models.ts, the pure selector of a linked session's model (subagent spawn, team start;
// wired in 3.4s / 3.4t) and the instructions' text naming the owner's list. Deps are fakes: the list, the registry,
// the pin, the clamp. Run: bun test tests/linked-models.test.ts
import { describe, expect, test } from "bun:test";
import { chooseLinkedModel, keyOf, linkedModelsSection, linkedThinking, NO_CHOICE, NOT_ALLOWED, NOT_NOW, PINNED, refOf, TOO_HIGH, type LinkedModelDeps } from "../src/linked-models.ts";

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"];
const PARENT = { provider: "piayn-stub", modelId: "stub" };
/** Fakes: `levels` per model key (the levels it supports; absent: all); problem per key. */
function deps(o: { allowed?: string[]; known?: string[]; problem?: Record<string, string>; pin?: string; levels?: Record<string, string[]> } = {}): LinkedModelDeps {
  return {
    allowed: () => o.allowed ?? [],
    problem: async (r) => o.problem?.[keyOf(r)],
    known: (r) => (o.known ?? o.allowed ?? []).includes(keyOf(r)),
    pinned: () => (o.pin ? refOf(o.pin) : undefined),
    // the model's supported level closest to the wanted one, upwards first (as pi-ai clamps: never below its lowest)
    clampThinking: (r, l) => {
      const have = o.levels?.[keyOf(r)] ?? LEVELS;
      if (have.includes(l)) return l;
      return have.find((x) => LEVELS.indexOf(x) > LEVELS.indexOf(l)) ?? have.at(-1)!;
    },
    levels: LEVELS,
  };
}
const pick = (d: LinkedModelDeps, asked: unknown, askedThinking?: unknown, most = "medium") => chooseLinkedModel(d, { asked, askedThinking, parent: PARENT, most, who: "subagent" });

describe("keyOf / refOf", () => {
  test("split at the first slash (model ids may hold more); empty parts and non-strings are none", () => {
    expect(refOf("cliproxyapi/vendor/model:1")).toEqual({ provider: "cliproxyapi", modelId: "vendor/model:1" });
    expect(keyOf(refOf("a/b/c")!)).toBe("a/b/c");
    for (const v of ["", "/x", "x/", "nos", 3, null, undefined]) expect(refOf(v)).toBeUndefined();
  });
});

describe("chooseLinkedModel", () => {
  test("no model (absent, empty, blank, the parent's own): the parent's model, its level clamped, never above the parent's", async () => {
    const d = deps();
    for (const asked of [undefined, null, "", "  ", "piayn-stub/stub"]) expect(await pick(d, asked)).toEqual({ model: PARENT, thinking: "medium", other: false, note: "" });
    expect(await pick(d, undefined, "low")).toEqual({ model: PARENT, thinking: "low", other: false, note: "" });
    expect(await pick(d, undefined, "high")).toEqual({ model: PARENT, thinking: "medium", other: false, note: ", thinking at medium: no higher than yours" });
    expect(await pick(d, undefined, "nonsense")).toMatchObject({ thinking: "medium", note: "" });
    // a parent model without the wanted level: clamped, and never above the parent's level
    const only = deps({ levels: { "piayn-stub/stub": ["off", "high"] } });
    expect(await pick(only, undefined, "low")).toMatchObject({ model: PARENT, thinking: "medium" });
  });

  test("refusals, in order: not a string, the pin, no list, not on the list, unknown or not usable now", async () => {
    const A = "stub-key/stub-key-model", B = "stub-oauth/stub-oauth-model";
    expect(await pick(deps({ allowed: [A] }), 42)).toEqual({ refuse: NO_CHOICE });
    expect(await pick(deps({ allowed: [A], pin: "stub-key/stub-key-model" }), A)).toEqual({ refuse: PINNED(A) });
    expect(await pick(deps(), A)).toEqual({ refuse: NO_CHOICE });
    expect(await pick(deps({ allowed: [A] }), B)).toEqual({ refuse: NOT_ALLOWED(B, [A]) });
    expect(await pick(deps({ allowed: [A] }), "no-slash")).toEqual({ refuse: NOT_ALLOWED("no-slash", [A]) });
    // a huge model argument comes back cut short, a key or not
    for (const big of [`a/${"x".repeat(5000)}`, "y".repeat(5000)]) expect(await pick(deps({ allowed: [A] }), big)).toEqual({ refuse: NOT_ALLOWED(big.slice(0, 330), [A]) });
    expect(await pick(deps({ allowed: [A, B], known: [A] }), B)).toEqual({ refuse: NOT_NOW(B, "it is not in the model list now") });
    expect(await pick(deps({ allowed: [A, B], problem: { [B]: "its provider is not set up" } }), B)).toEqual({ refuse: NOT_NOW(B, "its provider is not set up") });
    // every refusal leaves the choice to the user
    for (const s of [NO_CHOICE, PINNED(A), NOT_ALLOWED(B, [A]), NOT_NOW(B, "x"), TOO_HIGH(A, "off")]) expect(s).toMatch(/user|leave model out/);
  });

  test("an allowed model: other, its level clamped; above the parent's: refused; a lowered level says why", async () => {
    const A = "stub-key/stub-key-model", ref = refOf(A)!;
    expect(await pick(deps({ allowed: [A] }), ` ${A} `)).toEqual({ model: ref, thinking: "medium", other: true, note: "" });
    expect(await pick(deps({ allowed: [A] }), A, "xhigh")).toEqual({ model: ref, thinking: "medium", other: true, note: ", thinking at medium: no higher than yours" });
    // the model has no "low": clamped up to medium (still within the parent's) and the note says so
    expect(await pick(deps({ allowed: [A], levels: { [A]: ["off", "medium", "high"] } }), A, "low")).toEqual({ model: ref, thinking: "medium", other: true, note: ", thinking at medium: its model has no low" });
    // its lowest level is above the parent's: refused
    expect(await pick(deps({ allowed: [A], levels: { [A]: ["high"] } }), A, undefined, "low")).toEqual({ refuse: TOO_HIGH(A, "low") });
  });
});

describe("linkedThinking (message to a child that exists)", () => {
  const A = "stub-key/stub-key-model", own = (level: string, key = A) => ({ ...refOf(key)!, thinkingLevel: level });
  test("at or below the parent's level: no change, no words", () => {
    for (const l of ["off", "low", "medium"]) expect(linkedThinking(deps(), { own: own(l), parent: PARENT, most: "medium" })).toEqual({ note: "" });
  });
  test("the parent's model: lowered to the parent's level (the 3.2h words)", () => {
    // even when that model's clamp would go up: the parent runs its own level on it
    const d = deps({ levels: { "piayn-stub/stub": ["low", "high"] } });
    expect(linkedThinking(d, { own: own("high", "piayn-stub/stub"), parent: PARENT, most: "off" })).toEqual({ level: "off", note: ", thinking at off now: no higher than yours" });
  });
  test("another model: the level it runs the parent's at; above it when it cannot go as low, and the words say so", () => {
    expect(linkedThinking(deps(), { own: own("high"), parent: PARENT, most: "low" })).toEqual({ level: "low", note: ", thinking at low now: no higher than yours" });
    // the parent lowered to off since the spawn; the other model's lowest is low: lowered to low, never claimed as off
    const d = deps({ levels: { [A]: ["low", "medium", "high"] } });
    expect(linkedThinking(d, { own: own("high"), parent: PARENT, most: "off" })).toEqual({ level: "low", note: ", thinking at low now: its model has no off" });
    // already at its lowest: no change, the words still say where it thinks
    expect(linkedThinking(d, { own: own("low"), parent: PARENT, most: "off" })).toEqual({ note: ", thinking at low now: its model has no off" });
    // never raised; no parent model (none yet): the clamp
    expect(linkedThinking(deps({ levels: { [A]: ["xhigh"] } }), { own: own("high"), most: "off" })).toEqual({ note: ", thinking at high now: its model has no off" });
    expect(linkedThinking(deps(), { own: own("high"), most: "minimal" })).toEqual({ level: "minimal", note: ", thinking at minimal now: no higher than yours" });
  });
});

describe("linkedModelsSection", () => {
  test("no list, a pin, or neither tool: none (today's instructions); else the list, named for the tools that are on", () => {
    const list = ["stub-key/stub-key-model", "stub-key/stub-key-text"];
    const both = { subagents: true, teams: true };
    expect(linkedModelsSection(deps(), both)).toBeUndefined();
    expect(linkedModelsSection(deps({ allowed: list, pin: "piayn-stub/stub" }), both)).toBeUndefined();
    expect(linkedModelsSection(deps({ allowed: list }), { subagents: false, teams: false })).toBeUndefined();
    expect(linkedModelsSection(deps({ allowed: list }), both)).toBe("The user also allows these models for subagents and team members, passed as model (provider/modelId): stub-key/stub-key-model, stub-key/stub-key-text. Leave model out unless the work needs one of them; never any other.");
    expect(linkedModelsSection(deps({ allowed: list }), { subagents: true, teams: false })).toContain("for subagents, passed");
    expect(linkedModelsSection(deps({ allowed: list }), { subagents: false, teams: true })).toContain("for team members, passed");
  });
});
