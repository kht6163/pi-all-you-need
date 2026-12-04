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
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, hooks, itemTypeRegs, loadLib, missingKeys, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
/** (Stage 8.6j) the team's own parts: web/features/teams (React; tests/web-teams.test.tsx). */
const frag = readdirSync(join(ROOT, "web/features/teams")).map((f) => readFileSync(join(ROOT, "web/features/teams", f), "utf8")).join("\n");
/** (Stage 8.4c) the linked sessions' parts: web/features/subagents (React; tests/web-subagents.test.tsx). */
const sub = readdirSync(join(ROOT, "web/features/subagents")).map((f) => readFileSync(join(ROOT, "web/features/subagents", f), "utf8")).join("\n");
const libFrag = publicSource("lib.d/teams.js");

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
    // one install(root), exports through Object.assign (web/lib's rules, Stage 8.1g; an IIFE in strict mode before)
    expect(libFrag).toContain("export function install(root: any): void {");
    expect(libFrag).toContain("Object.assign(api, { teamOf, teamMembers, teamParent, teamPaused, teamStatusKey });");
  });
});

describe("the page", () => {
  test("every language has the team texts, with the same placeholders as English; every key the fragments use exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("team.") || k.startsWith("ext.teams.") || k === "sa.group");
    expect(keys.length).toBeGreaterThanOrEqual(28);
    const used = [...`${frag}\n${sub}`.matchAll(/t\("((?:team|ext\.teams|sa)\.[\w.]+)"/g)].map((m) => m[1]!);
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
    expect(sub).toContain('registerTranscriptView("team-member", SaCardRow);'); // (a log row view since Stage 8.6l)
    expect(frag).toContain('registerItemView("team-message", TeamMessage, { row: (n) => { n.className = "tm-msg"; n.dataset.from = "team"; } });');
    expect(itemTypeRegs(app).find((r) => r.type === "team-message")).toBeUndefined();
    expect(readFileSync(join(ROOT, "web/features/subagents/Cards.tsx"), "utf8")).toContain('const team = item.type === "team-member";');
  });

  test("hooks: orders ending in 2 (track 3.3-teams); the subagents' list, pill and entries take the team (no new overlay)", () => {
    // (Stage 8.6j) the open session's members listed (state 192), the bar from the session store (sessionOpen 192,
    // sessionClose 162, relocalize 282: gone), the row marks (slot sessionRow 12), a lead's delete lines (12)
    expect(frag).toContain("onState(192, listMembers);");
    expect(frag).toContain('contribute("sessionRow", { order: 12, Component: TeamMark, id: "team" });');
    expect(frag).toContain('hook("deleteConfirm", 12, deleteConfirm);');
    for (const [hook, order] of [["state", 192], ["sessionRow", 12], ["deleteConfirm", 12]] as const) expect([hook, order, hooks(app, hook).filter((x) => x.order === order).length]).toEqual([hook, order, 0]); // (nobody else's)
    expect(frag).not.toMatch(/overlay\(/);
    // (the linked sessions' list, entries and parent line take the team: web/features/subagents, tests/web-subagents.test.tsx)
    expect(sub).toContain("[...L().subagentList(state), ...L().teamMembers(state)]");
    expect(sub).toContain("L().subagentParent(state) || L().teamParent(state)");
    expect(sub).toContain('hook("deleteConfirm", 22, '); // (web/features/subagents: its run, tests/web-subagents.test.tsx)
  });

  test("CSS, and no inline style or app.js handler classes in the fragments", () => {
    for (const src of [frag, sub, libFrag]) {
      expect(src).not.toMatch(/\.style\b|style=|setProperty|innerHTML/);
      expect(src).not.toMatch(/ans-copy|tool-full|msg-edit|q-withdraw/);
    }
    const css = cssSource();
    for (const sel of [".tm-msg{", ".tm-head{", ".tm-bar{", ".tm-bar[hidden]{", ".sa-rows .sa-group{", ".sa-rows .tm-group .tm-relay-count[data-paused=true]{", ".tm-peer[data-status=working]{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });
});

describe("Stage 3.4w: the users icon, the sidebar's marks, a lead's delete confirmation", () => {
  const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
  const T = (k: string, p: any = {}) => (globalThis as any).PiaynI18n.t(k, p);

  test("the users symbol is in index.html's sprite once (Lucide's users), the fragment adds none (Stage 5.3a); every team icon is users", () => {
    const html = publicSource("index.html");
    expect(html.match(/<symbol id="i-users" /g)?.length).toBe(1);
    expect(html).toContain('<symbol id="i-users" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></symbol>');
    expect(frag).not.toMatch(/createElementNS|svg\.sprite/);
    // the kind's icon (cards, pill, list, menus), a member's line under the header and the paused bar
    expect(sub).toContain('export const saIcon = (team: boolean): string => (team ? "users" : "sparkle");');
    expect(sub).toContain('<Icon name={team ? "users" : "corner-left-up"} />');
    expect(frag).toContain('<svg className="i" aria-hidden="true"><use href="#i-users" /></svg>\n      <span className="tm-bar-text">');
    expect(`${frag}\n${sub}`).not.toMatch(/icon\([^)]*"link"|#i-link"/);
  });

  test("texts: there (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m); ko in the -요 style", () => {
    expect(missingKeys(["team.rowMember", "team.rowLead", "team.deleteMembers", "team.deleteOthers", "sa.deleteChildren"])).toEqual([]);
    for (const k of ["team.deleteMembers", "team.deleteOthers", "sa.deleteChildren"]) expect(dicts.ko![k]).toEndWith("요.");
    withLocale("en", () => {
      expect(T("team.deleteMembers", { count: 2, names: "a, b" })).toBe("2 team members working in its worktree (a, b) will be deleted too.");
      expect(T("sa.deleteChildren", { count: 1 })).toBe("1 subagent of this session will be deleted too.");
    });
  });

  test("CSS: the marks' looks", () => {
    const css = cssSource();
    for (const sel of [".s-team{", ".s-team.lead{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });

});
