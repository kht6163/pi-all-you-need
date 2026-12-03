// Agent Teams in the UI (Stage 3.3g, D97): lib.d/teams.js (the state's team read safely: a lead's members as linked
// sessions of kind "team", a member's line, the paused relay), the team.* / ext.teams.* texts in every language,
// app.d/teams.js (the team message card, the paused bar with Continue: hooks with orders ending in 2) and what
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
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, itemTypeRegs, loadLib, menuEntry, missingKeys, overlayRegs, publicSource, withLocale } from "./helpers/source.ts";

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
    focus() {} // (Stage 5.8t: the Original toggle keeps the focus once redrawn)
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
  const texts: Record<string, string> = { "team.card": "Team member {name}", "sa.open": "Open", "team.openTitle": "Open it", "team.status.working": "Working", "team.status.idle": "Idle", "team.from": "From {name}", "team.fromLead": "From the lead", "team.to": "to {name}", "team.lead": "the lead", "team.cut": "start only", "team.resume": "Continue", "team.resumeTitle": "Again", "team.paused": "Paused after {max}", "team.parent": "Member {name} of {title}", "team.more": "+{count}", "team.peers": "Others", "team.note.failed": "Run failed", "team.noteTitle": "By itself" };
  const t = (k: string, p: any = {}) => (texts[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n]));
  const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);
  const filled: any[] = [];
  texts["sa.modelTitle"] = "Other model: {model}";
  const env = { el, icon, t, I18N: { locale: () => "en" }, timeNode: () => null, modelRefLabel: UI.modelRefLabel, modelRows: null, fillMarkdown: (n: any, text: string, sid: string) => { filled.push([text, sid]); n.textContent = text; }, current: "9", openMenu: () => {}, subagentStatusKey: UI.subagentStatusKey, teamStatusKey: UI.teamStatusKey, document: { activeElement: null }, window: { PiaynLib: UI } };
  const make = (names: string[], extra: string, children: any[] = []) => {
    const keys = Object.keys(env);
    return new Function(...keys, "children", `"use strict";\nlet saChildren = children;\nlet saProgress = {};\nconst teamResume = () => {};\n${names.map((f) => `${fnBody(app, f)}\n}\n`).join("")}${extra}`)(...keys.map((k) => (env as any)[k]), children);
  };

  test("the start card of a team member: the users icon (Stage 3.4w), its name, its live status, Open; no status when the state does not list it", () => {
    const f = make(["saTeam", "saIcon", "saBadge", "saMoreButton", "saLabelMore", "agCardLines", "saFocusIn", "saFocusBack", "saSyncCard", "fillSubagentCard"], "return { fillSubagentCard };", [{ kind: "team", name: "rev", id: "16", status: "working", asked: "review it" }, { name: "rev", id: "17", status: "idle" }]);
    const n = el("div");
    f.fillSubagentCard(n, { type: "team-member", name: "rev", sessionId: "16" });
    expect([n.className, n.dataset.kind, n.dataset.status]).toEqual(["sa-card", "team", "working"]);
    expect(ser(n)).toContain('<div class="sa-head"><svg class="i users"></svg><span class="sa-label">Team member rev</span><span class="badge sa-badge">Working</span><a class="sa-open">Open</a>');
    expect(ser(n)).not.toContain("sa-asked"); // (Stage 5.8v, D321: small; what it was asked is the area's row's)
    // a subagent of the same session with another id is not this card's (kinds do not mix)
    const m = el("div");
    f.fillSubagentCard(m, { type: "team-member", name: "rev", sessionId: "17" });
    expect(m.dataset.status).toBeUndefined();
  });

  test("a member on another model than the lead's (Stage 3.4t): the subagents' chip after its name, the key in its title", () => {
    const f = make(["saTeam", "saIcon", "saBadge", "saMoreButton", "saLabelMore", "saModelChip", "agCardLines", "saFocusIn", "saFocusBack", "saSyncCard", "fillSubagentCard"], "return { fillSubagentCard };", [{ kind: "team", name: "rev", id: "16", status: "idle", model: { provider: "stub-key", modelId: "stub-key-model" } }, { kind: "team", name: "same", id: "17", status: "idle" }]);
    const n = el("div");
    f.fillSubagentCard(n, { type: "team-member", name: "rev", sessionId: "16" });
    expect(ser(n)).toContain('<span class="sa-label">Team member rev</span><span class="chip sa-model">stub-key-model</span><span class="badge sa-badge">Idle</span>');
    expect((n.querySelector(".sa-model") as any).title).toBe("Other model: stub-key/stub-key-model");
    const m = el("div");
    f.fillSubagentCard(m, { type: "team-member", name: "same", sessionId: "17" });
    expect(ser(m)).not.toContain("sa-model");
  });

  test("a team message: from (a link to the sender) and to, the message as Markdown in this session, the cut note", () => {
    const f = make(["saRawToggle", "fillTeamMessage"], "return { fillTeamMessage };");
    const n = el("div");
    filled.length = 0;
    const item = { type: "team-message", from: "rev", fromId: "16", to: "lead", text: "**done**", lead: "Team member \"rev\" (session 16) finished its run.", clipped: true, at: 1 };
    f.fillTeamMessage(n, item);
    expect([n.className, n.dataset.from]).toEqual(["tm-msg", "team"]);
    // (Stage 5.8t, D319) its Original toggle, not pressed: the message as Markdown
    const toggle = '<button aria-pressed="false" class="chip-btn sa-raw">report.raw</button>';
    expect(ser(n)).toContain(`<div class="tm-head"><svg class="i message"></svg><a class="tm-from">From rev</a><span class="tm-to">to the lead</span>${toggle}</div><div class="md tm-body">**done**</div><p class="tm-cut">start only</p>`);
    expect((n.querySelector(".tm-from") as any).href).toBe("#16");
    expect(filled).toEqual([["**done**", "9"]]);
    // pressed: the whole text as the target's model got it (the lines around the fence too), no Markdown; again: back
    (n.querySelector(".sa-raw") as any).onclick({ preventDefault() {}, stopPropagation() {} });
    expect(ser(n)).toContain(`<button aria-pressed="true" class="chip-btn sa-raw">report.raw</button></div><pre class="term tm-raw-text">${UI.teamRawText(item).replace(/</g, "&lt;")}</pre>`);
    expect(UI.teamRawText(item)).toBe('Team member "rev" (session 16) finished its run.\n<team-message>\n**done**\n</team-message>');
    expect(filled).toEqual([["**done**", "9"]]);
    (n.querySelector(".sa-raw") as any).onclick({ preventDefault() {}, stopPropagation() {} });
    expect(ser(n)).toContain(`${toggle}</div><div class="md tm-body">**done**</div>`);
    const l = el("div");
    f.fillTeamMessage(l, { type: "team-message", from: "lead", fromId: "", to: "rev", text: "go" });
    expect(ser(l)).toContain('<span class="tm-from">From the lead</span><span class="tm-to">to rev</span>');
    // (Stage 5.0h, D266) the end of a member's run, told to its lead: a note badge; another note is none
    const a = el("div");
    f.fillTeamMessage(a, { type: "team-message", from: "rev", fromId: "16", to: "lead", note: "failed", text: "why" });
    expect(ser(a)).toContain('<span class="tm-to">to the lead</span><span class="tm-note">Run failed</span>');
    expect([(a.querySelector(".tm-note") as any).dataset.note, (a.querySelector(".tm-note") as any).title]).toEqual(["failed", "By itself"]);
    const x = el("div");
    f.fillTeamMessage(x, { type: "team-message", from: "rev", fromId: "16", to: "lead", note: "<b>", text: "y" });
    expect(ser(x)).not.toContain("tm-note");
  });

  test("Continue: a button that resumes; the paused bar's text", () => {
    const f = make(["teamResumeButton"], "return { teamResumeButton };");
    const b = f.teamResumeButton("tm-resume tm-resume-bar");
    expect(ser(b)).toBe('<button class="btn btn-outline btn-sm tm-resume tm-resume-bar">Continue</button>');
    expect([b.type, b.title, typeof b.onclick]).toEqual(["button", "Again", "function"]);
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
    expect(fnBody(app, "saIcon")).toContain('return team ? "users" : "sparkle";');
    expect(fnBody(app, "saSyncParent")).toContain('line.append(icon(team ? "users" : "corner-left-up"));');
    expect(fnBody(app, "tmBarNode")).toContain('b.append(icon("users"), el("span", "tm-bar-text")');
    expect(`${frag}\n${sub}`).not.toMatch(/icon\([^)]*"link"/);
  });

  test("hooks: sessionRow 12 (tmRowMark), deleteConfirm 12 (teams) and 22 (subagents), nobody else's numbers", () => {
    expect(hooks(frag, "sessionRow")).toEqual([{ fn: "tmRowMark", order: 12 }]);
    expect(hooks(frag, "deleteConfirm").map((h) => h.order)).toEqual([12]);
    expect(hooks(sub, "deleteConfirm").map((h) => h.order)).toEqual([22]);
    for (const [hook, order] of [["sessionRow", 12], ["deleteConfirm", 12], ["deleteConfirm", 22]] as const) expect([hook, order, hooks(app, hook).filter((x) => x.order === order).length]).toEqual([hook, order, 1]);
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

  // the row marks and the confirmation's lines on a fake DOM, with app.js's names as test doubles
  const el = (tag: string, cls?: string) => { const n = new FakeEl(tag.toUpperCase()); if (cls) n.className = cls; return n; };
  const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);
  const tt = (k: string, p: any = {}) => `${k}${JSON.stringify(p)}`;
  /** The fragment's functions over app.js's lists (L: their first values; `set` replaces one, as app.js does) and `env`. */
  const build = (L: { sessionList: any[]; archivedList: any[]; projLists: Record<string, any> }, env: Record<string, unknown>) => {
    const keys = Object.keys(env);
    const fns = ["tmIndex", "tmRowMark", "tmMaybeLead", "tmDeleteLines"].map((f) => `${fnBody(frag, f)}\n}\n`).join("");
    const lists = "let sessionList = L.sessionList, archivedList = L.archivedList, projLists = L.projLists, scans = 0;\nconst knownSessions = () => { scans++; return [...sessionList, ...archivedList, ...Object.values(projLists).flatMap((e) => e.rows || [])]; };\n";
    return new Function("L", ...keys, `"use strict";\n${lists}let tmLeadsKey = null, tmLeads = null;\n${fns}return { tmIndex, tmRowMark, tmMaybeLead, tmDeleteLines, reg: ${hooks(frag, "deleteConfirm")[0]!.fn}, scans: () => scans, index: () => tmLeads, setArchived: (v) => { archivedList = v; } };`)(L, ...keys.map((k) => env[k]));
  };
  const BASE = { t: tt, icon, sessionTitle: (x: string) => x, window: { PiaynLib: UI } };
  const LEAD = { id: "4", title: "Lead work" };
  const MEMBER = { id: "5", title: "rev", link: { kind: "team", sessionId: "4", name: "rev" } };
  const MEMBER2 = { id: "6", title: "fix", link: { kind: "team", sessionId: "4", name: "fix" } };
  const ORPHAN = { id: "7", title: "old", link: { kind: "team", sessionId: "99", name: "old" } };
  const PLAIN = { id: "8", title: "Plain" };
  /** A row as sessionRow builds it: the hook gets the line before it is in the link (and the link in the row). */
  const rowOf = () => { const row = el("div", "s-row"), a = el("a", "session"), line = el("span", "s-line"); a.title = "T"; return { row, a, line, done: () => { a.append(line); row.append(a); } }; };

  test("sessionRow: a member's row (its lead's title, or #id when unlisted), a lead's (its listed members, each once), none on another row", async () => {
    const f = build({ sessionList: [LEAD, MEMBER, ORPHAN, PLAIN], archivedList: [MEMBER2], projLists: { p: { rows: [MEMBER] } } }, { ...BASE, current: null, lastState: null, api: null });
    const mark = async (s: any) => { const r = rowOf(); f.tmRowMark(s, r.line, r.row); r.done(); await Promise.resolve(); return { line: ser(r.line), title: r.a.title }; };
    expect(await mark(MEMBER)).toEqual({ line: '<span class="s-line"><svg class="i users s-team"></svg></span>', title: `T · team.rowMember{"name":"rev","lead":"Lead work"}` });
    expect((await mark(ORPHAN)).title).toBe(`T · team.rowMember{"name":"old","lead":"#99"}`);
    expect(await mark(LEAD)).toEqual({ line: '<span class="s-line"><svg class="i users s-team lead"></svg></span>', title: `T · team.rowLead{"count":2}` });
    expect(await mark(PLAIN)).toEqual({ line: '<span class="s-line"></span>', title: "T" });
    // counted once for the same lists, again when a list is replaced
    const ix = f.index();
    expect(f.tmIndex()).toBe(ix);
    f.setArchived([]);
    expect((await mark(LEAD)).title).toBe(`T · team.rowLead{"count":1}`);
    expect(f.index()).not.toBe(ix);
  });

  test("sessionRow: a lead renamed in place (app.js renameSession: list[i] = row, same array) shows its new title on its members' rows", async () => {
    const L = { sessionList: [LEAD, MEMBER], archivedList: [], projLists: { p: { rows: [LEAD] } } };
    const f = build(L, { ...BASE, current: null, lastState: null, api: null });
    const mark = async (s: any) => { const r = rowOf(); f.tmRowMark(s, r.line, r.row); r.done(); await Promise.resolve(); return r.a.title; };
    expect(await mark(MEMBER)).toBe(`T · team.rowMember{"name":"rev","lead":"Lead work"}`);
    expect(await mark(LEAD)).toBe(`T · team.rowLead{"count":1}`);
    const ix = f.index();
    L.sessionList[0] = { ...LEAD, title: "Renamed lead" };
    L.projLists.p.rows[0] = L.sessionList[0];
    expect(await mark(MEMBER)).toBe(`T · team.rowMember{"name":"rev","lead":"Renamed lead"}`);
    expect(await mark(LEAD)).toBe(`T · team.rowLead{"count":1}`);
    expect(f.index()).toBe(ix); // the arrays are the same: the count is not rebuilt
  });

  test("deleteConfirm: a lead (by the open session's state, else by a listed member) fetches GET /team once: who goes, who stays; others fetch nothing", async () => {
    const calls: string[] = [];
    let answer: any = { role: "lead", members: [{ name: "a", id: "5", inWorktree: true }, { name: "b", id: "6", inWorktree: true }, { name: "c", id: "7", inWorktree: false }, { bad: 1 }] };
    const api = async (path: string) => { calls.push(path); if (answer instanceof Error) throw answer; return answer; };
    const f = build({ sessionList: [LEAD, MEMBER, PLAIN], archivedList: [], projLists: {} }, { ...BASE, current: null, lastState: null, api });
    const ask = async (s: any) => { const added: any[] = []; f.reg(s, (p: any) => added.push(p)); return Promise.all(added.map((p) => Promise.resolve(p).then((fn) => (typeof fn === "function" ? fn() : fn), () => "rejected"))); };
    expect(await ask(LEAD)).toEqual([["cf-warn", `team.deleteMembers{"count":2,"names":"a, b"}`], ["cf-note", `team.deleteOthers{"count":1,"names":"c"}`]]);
    expect(calls).toEqual(["/api/sessions/4/team"]);
    answer = { role: "lead", members: [{ name: "c", id: "7", inWorktree: false }] };
    expect(await ask(LEAD)).toEqual([null, ["cf-note", `team.deleteOthers{"count":1,"names":"c"}`]]);
    answer = { role: null };
    expect(await ask(LEAD)).toEqual([null, null]);
    answer = new Error("down");
    expect(await ask(LEAD)).toEqual(["rejected", "rejected"]); // (removeSession drops a rejected line)
    calls.length = 0;
    expect([await ask(PLAIN), await ask(MEMBER)]).toEqual([[], []]);
    expect(calls).toEqual([]);
  });

  test("deleteConfirm: the open session's state decides for it (a lead with live members, else nothing, whatever the list says)", () => {
    const maybe = (cur: string | null, st: any, s: any) => build({ sessionList: [LEAD, MEMBER], archivedList: [], projLists: {} }, { ...BASE, api: null, current: cur, lastState: st }).tmMaybeLead(s);
    const lead = (status: string) => ({ team: { role: "lead", members: [{ name: "a", id: "5", status }], relay: { sent: 0, max: 20 } } });
    expect(maybe("8", lead("idle"), PLAIN)).toBe(true);
    expect(maybe("4", lead("deleted"), LEAD)).toBe(false);
    expect(maybe("4", {}, LEAD)).toBe(false);
    expect(maybe("4", null, LEAD)).toBe(true); // (no state yet: the list)
    expect(maybe(null, null, LEAD)).toBe(true);
  });

  test("deleteConfirm (subagents, 22): the open session's live subagents, not its team members, not another row", () => {
    const reg = hooks(sub, "deleteConfirm")[0]!.fn;
    const run = (current: string, children: any[], s: any) => {
      const added: any[] = [];
      new Function("current", "saChildren", "subagentCounts", "saTeam", "t", `"use strict";\n(${reg})(arguments[5], (p) => arguments[6].push(p));`)(current, children, UI.subagentCounts, (x: any) => x?.kind === "team", tt, s, added);
      return added.map((p) => (typeof p === "function" ? p() : p));
    };
    const kids = [{ name: "x", id: "11", status: "idle" }, { name: "y", id: "12", status: "deleted" }, { name: "z", id: "13", status: "working" }, { kind: "team", name: "m", id: "14", status: "idle" }];
    expect(run("4", kids, LEAD)).toEqual([["cf-warn", `sa.deleteChildren{"count":2}`]]);
    expect(run("4", kids.slice(3), LEAD)).toEqual([]);
    expect(run("9", kids, LEAD)).toEqual([]);
  });
});
