// Agent Teams in the UI (Stage 3.3g, D97): lib.d/teams.js (the state's team read safely: a lead's members as linked
// sessions of kind "team", a member's line, the paused relay), the team.* / ext.teams.* texts in every language,
// app.d/teams.js (the team message card, the paused bar with Continue: hooks with orders ending in 2) and what
// app.d/subagents.js does for a team (the start card "team-member" through the same card, the pill and the list counting
// both kinds, a group per kind with the relay count and Continue, a member's line with its lead and the others), on a
// fake DOM and in the source; CSS and CSP. Browser-less (tests/e2e.d/teams.ts runs it in Chrome).
// Run: bun test tests/ui-teams.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, itemTypeRegs, loadLib, menuEntry, overlayRegs, publicSource } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/teams.js");
const sub = publicSource("app.d/subagents.js");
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
    expect(UI.teamParent(MEMBER_STATE)).toEqual({ kind: "team", sessionId: "4", name: "rev", title: "Lead", gone: false, peers: [{ name: "b", id: "7", status: "idle" }] });
    expect(UI.teamParent({ team: { ...MEMBER_STATE.team, lead: { id: "4", gone: true } } })).toMatchObject({ gone: true, peers: [] });
    expect([UI.teamParent(LEAD_STATE), UI.teamParent(null)]).toEqual([null, null]);
    expect([UI.teamPaused(LEAD_STATE), UI.teamPaused(MEMBER_STATE), UI.teamPaused(null)]).toEqual([{ sent: 20, max: 20 }, null, null]);
    // a member whose lead is gone: the team is over, no Continue
    expect(UI.teamPaused({ team: { ...MEMBER_STATE.team, lead: { id: "4", gone: true }, relay: { sent: 20, max: 20, paused: true } } })).toBeNull();
    expect([UI.teamStatusKey("working"), UI.teamStatusKey("deleted"), UI.teamStatusKey("x")]).toEqual(["team.status.working", "team.status.deleted", "team.status.idle"]);
    // an IIFE in strict mode, exports through Object.assign (lib.d rules)
    expect(libFrag).toContain('"use strict";');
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
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const l of Object.keys(dicts)) for (const k of keys) {
      expect([l, k, typeof dicts[l]![k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l]![k]!)]).toEqual([l, k, holes(dicts.en![k]!)]);
    }
    // the Remove-worktree refusal now names team members too (the same code, subagents' section)
    expect(dicts.en!["err.subagents_in_worktree"]).toContain("team member");
  });

  test("item types: the start card is the subagents' card; the team message has its own fill, right after it", () => {
    const regs = itemTypeRegs(app);
    expect(regs.find((r) => r.type === "team-member")).toMatchObject({ fill: "fillSubagentCard" });
    const msg = regs.find((r) => r.type === "team-message")!;
    expect(msg).toMatchObject({ fill: "fillTeamMessage" });
    expect(msg.make).toBeFalsy();
    expect(app).toContain(`${fnBody(app, "fillTeamMessage")}\n}\n${msg.line}\n`);
    expect(fnBody(app, "fillSubagentCard")).toContain('n.dataset.kind = item.type === "team-member" ? "team" : "subagent";');
  });

  test("hooks: orders ending in 2 (track 3.3-teams); the subagents' list, pill and entries take the team (no new overlay)", () => {
    for (const [hook, order] of [["state", 192], ["sessionOpen", 192], ["sessionClose", 162], ["relocalize", 282]] as const) {
      const h = hooks(frag, hook);
      expect([hook, h.map((x) => x.order)]).toEqual([hook, [order]]);
      expect(hooks(app, hook).filter((x) => x.order === order).length).toBe(1); // (nobody else's)
    }
    expect(hooks(frag, "state")[0]!.fn).toBe("syncTeam");
    expect(overlayRegs(frag)).toEqual([]);
    expect(fnBody(app, "syncSubagents")).toContain("saChildren = current ? [...subagentList(state), ...teamMembers(state)] : [];");
    expect(fnBody(app, "saSyncParent")).toContain("const p = current ? subagentParent(state) || teamParent(state) : null");
    expect(menuEntry(app, "sessionMenu", "subagents")).toContain("text: saMenuText()");
    expect(menuEntry(app, "headMenu", "subagents")).toContain("text: saMenuText()");
    // the list's team group: the relay count, and Continue while paused
    const render = fnBody(app, "renderSubagents");
    expect(render).toContain('if (relay.paused) head.append(teamResumeButton("tm-resume tm-resume-list"));');
    expect(render).toContain('if (subs.length && team.length) rows.push(el("li", "sa-group", t("sa.group")));');
    // Continue posts the resume action for the open session; the bar sits above the notice (the shell bar's place)
    expect(fnBody(app, "teamResume")).toContain('await api(`/api/sessions/${sid}/team`, { method: "POST", body: JSON.stringify({ action: "resume" }) });');
    expect(fnBody(app, "tmBarNode")).toContain('$("notice").before(b);');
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

describe("on a fake DOM", () => {
  class El extends FakeEl {
    href = "";
    title = "";
    type = "";
    disabled = false;
    onclick: any = null;
    querySelector(sel: string): El | null {
      for (const c of this.children as El[]) {
        if (sel.startsWith(".") ? (c.className || "").split(" ").includes(sel.slice(1)) : c.nodeName === sel.toUpperCase()) return c;
        const d = c.querySelector?.(sel);
        if (d) return d;
      }
      return null;
    }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const texts: Record<string, string> = { "team.card": "Team member {name}", "sa.open": "Open", "team.openTitle": "Open it", "team.status.working": "Working", "team.status.idle": "Idle", "team.from": "From {name}", "team.fromLead": "From the lead", "team.to": "to {name}", "team.lead": "the lead", "team.cut": "start only", "team.resume": "Continue", "team.resumeTitle": "Again", "team.paused": "Paused after {max}", "team.parent": "Member {name} of {title}", "team.more": "+{count}", "team.peers": "Others" };
  const t = (k: string, p: any = {}) => (texts[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n]));
  const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);
  const filled: any[] = [];
  const env = { el, icon, t, I18N: { locale: () => "en" }, timeNode: () => null, fillMarkdown: (n: any, text: string, sid: string) => { filled.push([text, sid]); n.textContent = text; }, current: "9", openMenu: () => {}, subagentStatusKey: UI.subagentStatusKey, teamStatusKey: UI.teamStatusKey };
  const make = (names: string[], extra: string, children: any[] = []) => {
    const keys = Object.keys(env);
    return new Function(...keys, "children", `"use strict";\nlet saChildren = children;\nconst teamResume = () => {};\n${names.map((f) => `${fnBody(app, f)}\n}\n`).join("")}${extra}`)(...keys.map((k) => (env as any)[k]), children);
  };

  test("the start card of a team member: the link icon, its name, its live status, Open; no status when the state does not list it", () => {
    const f = make(["saTeam", "saIcon", "saBadge", "saMoreButton", "saLabelMore", "saSyncCard", "fillSubagentCard"], "return { fillSubagentCard };", [{ kind: "team", name: "rev", id: "16", status: "working", asked: "review it" }, { name: "rev", id: "17", status: "idle" }]);
    const n = el("div");
    f.fillSubagentCard(n, { type: "team-member", name: "rev", sessionId: "16" });
    expect([n.className, n.dataset.kind, n.dataset.status]).toEqual(["sa-card", "team", "working"]);
    expect(ser(n)).toContain('<div class="sa-head"><svg class="i link"></svg><span class="sa-label">Team member rev</span><span class="badge sa-badge">Working</span><a class="sa-open">Open</a>');
    expect(ser(n)).toContain('<p class="sa-asked">sa.asked</p>');
    // a subagent of the same session with another id is not this card's (kinds do not mix)
    const m = el("div");
    f.fillSubagentCard(m, { type: "team-member", name: "rev", sessionId: "17" });
    expect(m.dataset.status).toBeUndefined();
  });

  test("a team message: from (a link to the sender) and to, the message as Markdown in this session, the cut note", () => {
    const f = make(["fillTeamMessage"], "return { fillTeamMessage };");
    const n = el("div");
    filled.length = 0;
    f.fillTeamMessage(n, { type: "team-message", from: "rev", fromId: "16", to: "lead", text: "**done**", clipped: true, at: 1 });
    expect([n.className, n.dataset.from]).toEqual(["tm-msg", "team"]);
    expect(ser(n)).toContain('<div class="tm-head"><svg class="i message"></svg><a class="tm-from">From rev</a><span class="tm-to">to the lead</span></div><div class="md tm-body">**done**</div><p class="tm-cut">start only</p>');
    expect((n.querySelector(".tm-from") as any).href).toBe("#16");
    expect(filled).toEqual([["**done**", "9"]]);
    const l = el("div");
    f.fillTeamMessage(l, { type: "team-message", from: "lead", fromId: "", to: "rev", text: "go" });
    expect(ser(l)).toContain('<span class="tm-from">From the lead</span><span class="tm-to">to rev</span>');
  });

  test("Continue: a button that resumes; the paused bar's text", () => {
    const f = make(["teamResumeButton"], "return { teamResumeButton };");
    const b = f.teamResumeButton("tm-resume tm-resume-bar");
    expect(ser(b)).toBe('<button class="btn btn-outline btn-sm tm-resume tm-resume-bar">Continue</button>');
    expect([b.type, b.title, typeof b.onclick]).toEqual(["button", "Again", "function"]);
  });
});
