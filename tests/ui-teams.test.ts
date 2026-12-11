// related: whole-tree web/features/teams/ web/features/subagents/
// Agent Teams in the UI (Stage 3.3g, D97): lib.d/teams.js (the state's team read safely: a lead's members as linked
// sessions of kind "team", a member's line, the paused relay), the team.* / ext.teams.* texts in every language,
// web/features/teams (Stage 8.6j; was app.d/teams.js: the team message card, the paused bar with Continue, the row
// marks and a lead's delete lines — on the components: tests/web-teams.test.tsx; here their texts, CSS, numbers) and what
// app.d/subagents.js does for a team (the start card "team-member" through the same card, the pill and the list counting
// both kinds, a group per kind with the relay count and Continue, a member's line with its lead and the others), on a
// fake DOM and in the source; CSS and CSP. Stage 3.4w (D113): the users icon (in index.html's sprite once; the kind's icon
// everywhere), the sidebar's marks (hook sessionRow 12: a member's row by its link, a lead's by its listed members), a
// lead's delete confirmation lines (hook deleteConfirm 12: GET /team) and the open session's subagents' line (22).
// Stage 3.4t (D111): a member on another model than the lead's (state team.members[].model) through teamMembers, its
// card's chip (the subagents' saModelChip).
// Browser-less (tests/e2e.d/teams.ts runs it in Chrome).
// Run: bun test tests/ui-teams.test.ts
import { describe, expect, test } from "bun:test";
import { code, tsFiles } from "./helpers/code-ast.ts";
import { loadLib, missingKeys, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
/**
 * (Stage 11.7c, D585) What the team's own parts (web/features/teams, React since Stage 8.6j; tests/web-teams.test.tsx), the
 * linked sessions' (web/features/subagents, Stage 8.4c; tests/web-subagents.test.tsx) and web/lib/teams.ts name and call,
 * parsed (tests/helpers/code-ast.ts): comments do not count.
 */
const frag = code(tsFiles("web/features/teams")), sub = code(tsFiles("web/features/subagents")), libFrag = code(["web/lib/teams.ts"]);

const LEAD_STATE = { team: { role: "lead", members: [{ name: "rev", id: "5", status: "working", asked: "look" }, { name: "odd", id: "6", status: "weird" }, { name: "bad", id: "x" }, null], relay: { sent: 20, max: 20, paused: true } } };
const MEMBER_STATE = { team: { role: "member", name: "rev", lead: { id: "4", title: "Lead", gone: false }, members: [{ name: "b", id: "7", status: "idle" }, { name: "c", id: "8", status: "deleted" }], relay: { sent: 3, max: 20, paused: false } } };

describe("lib.d/teams.js", () => {
  test("teamOf: only a well-formed team, members checked, unknown statuses idle, the relay clamped", () => {
    expect(UI.teamOf(LEAD_STATE)).toEqual({ role: "lead", members: [{ name: "rev", id: "5", status: "working" }, { name: "odd", id: "6", status: "idle" }], relay: { sent: 20, max: 20, paused: true } });
    expect(UI.teamOf(MEMBER_STATE)).toMatchObject({ role: "member", name: "rev", lead: { id: "4", title: "Lead", gone: false } });
    expect(UI.teamOf({ team: { role: "lead", members: [], relay: { sent: 99, max: 20 } } }).relay).toEqual({ sent: 20, max: 20, paused: false });
    expect([UI.teamOf(null), UI.teamOf({}), UI.teamOf({ team: { role: "x" } }), UI.teamOf({ team: { role: "member", lead: { id: "../1" } } })]).toEqual([null, null, null, null]);
  });
  test("teamMembers (a lead's, kind team, with what each was asked), teamParent (a member's: its lead, the others not deleted), teamPaused, keys", () => {
    expect(UI.teamMembers(LEAD_STATE)).toEqual([{ kind: "team", name: "rev", id: "5", status: "working", asked: "look" }, { kind: "team", name: "odd", id: "6", status: "idle" }]);
    expect([UI.teamMembers(MEMBER_STATE), UI.teamMembers({}), UI.teamMembers(null)]).toEqual([[], [], []]);
    // a member on another model (Stage 3.4t): {provider, modelId} passed when both are non-empty strings, else dropped
    const withModels = (models: unknown[]) => UI.teamMembers({ team: { role: "lead", members: models.map((model, i) => ({ name: `m${i}`, id: String(i + 1), status: "idle", model })), relay: { sent: 0, max: 20 } } }).map((m: any) => m.model);
    expect(withModels([{ provider: "stub-key", modelId: "stub-key-model", extra: 1 }, { provider: "", modelId: "x" }, { provider: "p" }, "p/x", null])).toEqual([{ provider: "stub-key", modelId: "stub-key-model" }, undefined, undefined, undefined, undefined]);
    expect(UI.teamParent(MEMBER_STATE)).toEqual({ kind: "team", sessionId: "4", name: "rev", title: "Lead", gone: false, peers: [{ name: "b", id: "7", status: "idle" }] });
    expect(UI.teamParent({ team: { ...MEMBER_STATE.team, lead: { id: "4", gone: true } } })).toMatchObject({ gone: true, peers: [] });
    expect([UI.teamParent(LEAD_STATE), UI.teamParent(null)]).toEqual([null, null]);
    expect([UI.teamPaused(LEAD_STATE), UI.teamPaused(MEMBER_STATE), UI.teamPaused(null)]).toEqual([{ sent: 20, max: 20 }, null, null]);
    // a member whose lead is gone: the team is over, no Continue
    expect(UI.teamPaused({ team: { ...MEMBER_STATE.team, lead: { id: "4", gone: true }, relay: { sent: 20, max: 20, paused: true } } })).toBeNull();
    expect([UI.teamStatusKey("working"), UI.teamStatusKey("deleted"), UI.teamStatusKey("x")]).toEqual(["team.status.working", "team.status.deleted", "team.status.idle"]);
  });
});

describe("the page", () => {
  test("every language has the team texts, with the same placeholders as English; every key the fragments use exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("team.") || k.startsWith("ext.teams.") || k === "sa.group");
    expect(keys.length).toBeGreaterThanOrEqual(28);
    const used = [frag, sub].flatMap((c) => c.calls.filter((x) => x.name === "t" && /^(?:team|ext\.teams|sa)\./.test(x.args[0] ?? "")).map((x) => x.args[0]!));
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    for (const k of ["team.list", "team.listLinked"]) expect(k in dicts.en!).toBe(true); // (saTitleKey's)
    for (const s of ["working", "idle", "deleted"]) expect(`team.status.${s}` in dicts.en!).toBe(true);
    // the Remove-worktree refusal now names team members too (the same code, subagents' section)
    expect(dicts.en!["err.subagents_in_worktree"]).toContain("team member");
  });

  test("(Stage 5.3a) the switch's description says a member's answer comes back to the lead by itself (D266), in every language", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const said = { en: "comes back to the lead by itself", ko: "저절로 리더에게 돌아와요", ja: "自動でリーダーに戻ります", "zh-CN": "会自动返回给负责人" } as Record<string, string>;
    const gone = { en: "Nothing comes back by itself", ko: "아무것도 저절로 돌아오지 않고", ja: "自動では何も戻らず", "zh-CN": "不会自动返回任何内容" } as Record<string, string>;
    for (const l of Object.keys(said)) {
      const d = dicts[l]!["ext.teams.desc"]!;
      expect([l, d.includes(said[l]!), d.includes(gone[l]!), d.includes("20")]).toEqual([l, true, false, true]);
    }
  });

  test("item types: the start card is the subagents' card; the team message is the teams' own view", () => {
    // (Stage 11.7c) drawn: a team member's start card as the subagents' card, tests/web-subagents.test.tsx "a team member's
    // card (Stage 3.3g, 3.4w): …"; the team message, tests/web-teams.test.tsx "from (a link to the sender) -> to the lead …"
    expect([sub.calls.some((c) => c.name === "registerTranscriptView" && c.args[0] === "team-member"), frag.calls.some((c) => c.name === "registerTranscriptView" && c.args[0] === "team-message")]).toEqual([true, true]);
  });

  test("hooks: orders ending in 2 (track 3.3-teams); the subagents' list, pill and entries take the team (no new overlay)", () => {
    // (Stage 8.6j) the open session's members listed (state 192), the bar from the session store (sessionOpen 192,
    // sessionClose 162, relocalize 282: gone), the row marks (slot sessionRow 12), a lead's delete lines (12)
    // (Stage 11.7c) run at their numbers: tests/web-teams.test.tsx "state 192: …", "sessionRow 12: …", "deleteConfirm 12: …";
    // the subagents' deleteConfirm 22 and their list, entries and parent line taking the team: tests/web-subagents.test.tsx
    // (its registrations, "the entries (…) … deleteConfirm 22: its live subagents, not its team", the parent line's #i-users)
    // (nobody else's numbers: tests/web-registries.test.ts "no number is held twice", at runtime)
    expect(frag.calls.filter((c) => c.name === "overlay")).toEqual([]); // (AST)
  });

  test("CSS, and no inline style or app.js handler classes in the fragments", () => {
    for (const [name, c] of [["teams", frag], ["subagents", sub], ["lib", libFrag]] as const) { // (AST: names and strings)
      expect([name, ["style", "setProperty", "innerHTML"].filter((n) => c.names.has(n))]).toEqual([name, []]);
      expect([name, [...c.strings].filter((s) => /ans-copy|tool-full|msg-edit|q-withdraw/.test(s))]).toEqual([name, []]);
    }
    // (the rules: tests/web-ui-css.test.tsx "ui-teams")
  });
});

describe("Stage 3.4w: the users icon, the sidebar's marks, a lead's delete confirmation", () => {
  const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
  const T = (k: string, p: any = {}) => (globalThis as any).PiaynI18n.t(k, p);

  test("the users symbol is in the sprite (web/icons.svg) once (Lucide's users), the fragment adds none (Stage 5.3a); every team icon is users", () => {
    // (Stage 11.7c) the symbol once, every name used one: tests/icons.test.ts; the fragment draws no svg of its own (AST)
    expect([frag.names.has("createElementNS"), [...frag.strings].some((s) => s.includes("svg.sprite"))]).toEqual([false, false]);
    // the kind's icon (the list's entries: tests/web-subagents.test.tsx, "users"), a member's line under the header (its
    // #i-users: web-subagents "… parent line") and the paused team's bar (#i-users: tests/web-teams.test.tsx "#tm-bar …")
    expect([sub.calls.find((c) => c.name === "saIcon") !== undefined || sub.names.has("saIcon"), frag.strings.has("users"), sub.strings.has("users")]).toEqual([true, true, true]);
    for (const c of [frag, sub]) expect([c.calls.filter((x) => /^(?:icon|iconHref)$/.test(x.name) && x.args.includes("link")), c.strings.has("#i-link")]).toEqual([[], false]);
  });

  test("texts: there (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m); ko in the -요 style", () => {
    expect(missingKeys(["team.rowMember", "team.rowLead", "team.deleteMembers", "team.deleteOthers", "sa.deleteChildren"])).toEqual([]);
    for (const k of ["team.deleteMembers", "team.deleteOthers", "sa.deleteChildren"]) expect(dicts.ko![k]).toEndWith("요.");
    withLocale("en", () => {
      expect(T("team.deleteMembers", { count: 2, names: "a, b" })).toBe("2 team members working in its worktree (a, b) will be deleted too.");
      expect(T("sa.deleteChildren", { count: 1 })).toBe("1 subagent of this session will be deleted too.");
    });
  });

  // (CSS: the marks' looks — .s-team, .s-team.lead: tests/web-ui-css.test.tsx "ui-teams")

});
