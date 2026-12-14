// Stage 3.3g (D97, Agent Teams): the lead's agent starts a team member (the stub calls the team tool): its start card
// (the link icon, Open, its status), the pill and the list (the team's group); the member is listed in the sidebar like
// any session, its line under the header names the lead and leads back; a message the member sends to the lead is a
// card in the lead (from the member: a link to its session); 20 messages without a person pause the team: the bar above
// the composer and the list's team group offer Continue, which resumes it (both buttons clicked).
// Stage 3.4w (D113): the team's icon is users (the card, the pill); the sidebar marks the member's row and the lead's;
// the open lead's delete confirmation (its row's ⋯ -> Delete) adds who stays (its member) and what goes with it (its
// subagent); Esc cancels it, the lead stays. (Stage 11.2c, D567) The member outside its worktree is a choice, on by
// default (off: the line says it stays); Delete with it on takes the member along.
// Stage 3.6a (D125): the sidebar nests a lead's members right under its row (data-depth 1, aligned, indented); the
// lead's fold button folds them (a click, Enter, Space; the count badge; the focus stays on the button), the fold is kept
// across a reload (localStorage piayn.tree.collapsed, removed at the end) and opening a member unfolds its lead; a search
// shows a member whose lead does not match at top level and ignores the fold; the 390 px drawer. (Stage 11.3d, D570) Since
// then the list leaves the members out by default: the lead's state squares open its team's popover (1280) or bottom
// sheet (390), whose check "Show members in the list" (localStorage piayn.tree.members, removed at the end) brings the tree.
// Stage 3.5w (D111): a member started on another allowed model (stub-key/stub-key-model: the stub providers and key this
// module's serverEnv asks of the fragment server, the same values as tests/e2e.d/subagents.ts') shows the model chip
// (.sa-model) on its start card and its list row; a member on the lead's model shows none. The step sets the owner's
// list and empties it at its end.
// The module turns the "teams" switch on (POST /api/extensions) and leaves it on: the other modules use no team tool,
// and no step pins the offered tools (harmless, README rule 3).
import { expect } from "bun:test";
import { freshSession, laterSession, layers, leave, postFromPage, setValue, setValueAt, shown, viewport, type E2EStep } from "../helpers/e2e.ts";

/** The stub providers and key for the 3.5w step's second allowed model (rule 4; the same values as subagents.ts'). */
export const serverEnv = { PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: "stub-e2e-key-0000000000000000" };

const toolCall = (args: unknown) => `STUB_TOOL:team ${JSON.stringify(args)}`;
const post = (sid: string, text: string) => `fetch("/api/sessions/${sid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text }))} }).then((r) => r.status)`;
/** 21 sends to `to` in one answer: the 21st meets the paused team. */
const flood = (to: string) => `STUB_CALLS:${JSON.stringify(Array.from({ length: 21 }, (_, i) => ["team", { action: "send", to, message: `n${i}` }]))}`;

export default [
  {
    name: "teams (Stage 3.3g): the start card, the pill and the list's team group; the member (not listed since Stage 11.3d: its lead's row marks it) and its line leads to the lead; its message is a card in the lead",
    async run(ctx) {
      const { page } = ctx;
      const lead = await freshSession(ctx);
      expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
      expect(await page.eval(post(lead, toolCall({ action: "start", name: "e2e-mate", message: "hello mate" })))).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-kind="team"][data-status="idle"] .sa-open') `, "the start card");
      const member = await page.eval(`document.querySelector('#col .sa-card[data-kind="team"]').dataset.sid`) as string;
      expect(await page.eval(`[document.querySelector('#col .sa-card[data-kind="team"] .sa-label').textContent, document.querySelector('#col .sa-card[data-kind="team"] .sa-head > .verb').textContent]`)).toEqual(["e2e-mate", await page.eval(`PiaynI18n.t("team.verb")`)]);
      // the area (Stage 5.8v; the list before; Stage 10.0d: the overview's Agents group): the team's group head with its
      // relay count, the member's row; its link previews the member, Go to session opens it
      await page.eval(`__piayn.openSubagents()`);
      await page.until(`document.querySelector("#sa-rows .tm-group .tm-relay-count") && document.querySelector('#sa-rows .sa-row[data-kind="team"] .sa-row-link')`, "the area with the team's group");
      expect(await page.eval(`document.getElementById("aside-tab-agents").getAttribute("aria-selected") === "true" && document.getElementById("aside-tab-agents").textContent`)).toBe(await page.eval(`PiaynI18n.t("sa.ovGroup")`)); // (Stage 12.3d: the Agents tab)
      await page.eval(`document.querySelector('#sa-rows .sa-row[data-kind="team"] .sa-row-link').click()`);
      await page.until(`!document.getElementById("peek").hidden && ${layers(1)}`, "the member's preview");
      await page.eval(`document.getElementById("peek-go").click()`);
      // the member's session: its line names the lead; (Stage 11.3d, D570) not a row of the list — its lead's row says it
      // holds the open member
      await page.until(`location.hash === "#${member}" && document.getElementById("peek").hidden && !document.getElementById("sa-parent").hidden && document.querySelector('#sa-parent .sa-parent-line[data-kind="team"] .sa-parent-link') && !document.querySelector('#sessions .s-row[data-id="${member}"]') && document.querySelector('#sessions .s-row[data-id="${lead}"][data-child-open="e2e-mate"]') && document.querySelector("#col .tm-msg")`, "the member's session, its lead's row marking it, its line and its first message");
      expect(await page.eval(`document.querySelector("#sa-parent .sa-parent-link").getAttribute("href")`)).toBe(`#${lead}`);
      // the sidebar's marks (Stage 3.4w; Stage 11.3d: the lead's only, its member not listed)
      await page.until(`document.querySelector('#sessions .s-row[data-id="${lead}"] svg.s-team.lead')`, "the lead's mark");
      expect(await page.eval(`document.querySelector("#col .tm-msg .tm-from").getAttribute("href")`)).toBe(`#${lead}`);
      expect(await page.eval(`document.querySelector("#col .tm-msg .tm-body").textContent`)).toContain("hello mate");
      // (Stage 5.3a) the card's head is one row: icon, from, to, time (the thinking menu's head of the same class name stacked it)
      expect(await page.eval(`(() => { const s = getComputedStyle(document.querySelector("#col .tm-msg .tm-head")); return [s.flexDirection, s.alignItems]; })()`)).toEqual(["row", "baseline"]); // (Stage 10.0d: a Trace row's summary)
      // the member sends to the lead; the line's link back to the lead shows the member's message as a card
      expect(await page.eval(post(member, toolCall({ action: "send", to: "lead", message: "done, **see** a.txt" })))).toBe(202);
      await page.eval(`document.querySelector("#sa-parent .sa-parent-link").click()`);
      await page.until(`location.hash === "#${lead}" && document.getElementById("sa-parent").hidden && document.querySelector('#col .tm-msg:not(:has(.tm-note)) .tm-from[href="#${member}"]')`, "the member's message in the lead");
      expect(await page.eval(`document.querySelector('#col .tm-msg:not(:has(.tm-note)) .tm-body strong') && document.querySelector('#col .tm-msg:not(:has(.tm-note)) .tm-body strong').textContent`)).toBe("see");
      // (Stage 5.0h, D266) its first run's final answer came back by itself: a card with the note
      await page.until(`document.querySelector('#col .tm-msg .tm-note[data-note="answer"]')`, "the member's answer in the lead");
      expect(await page.eval(`[document.querySelector('#col .tm-msg:has(.tm-note) .tm-from').getAttribute("href"), document.querySelector('#col .tm-msg .tm-note').textContent]`)).toEqual([`#${member}`, await page.eval(`PiaynI18n.t("team.note.answer")`)]);
    },
  },
  {
    name: "teams (Stage 3.3g): a paused team (20 messages without a person): the bar's Continue and the list's Continue resume it",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const lead = await laterSession(ctx);
      expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
      expect(await page.eval(post(lead, toolCall({ action: "start", name: "e2e-pause", message: "hi" })))).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-kind="team"][data-status]') `, "the member started");
      // the bar
      expect(await page.eval(post(lead, flood("e2e-pause")))).toBe(202);
      await page.until(`document.getElementById("tm-bar") && !document.getElementById("tm-bar").hidden`, "the paused bar", 40_000);
      expect(await page.eval(`document.querySelector("#tm-bar .tm-bar-text").textContent`)).toBe(await page.eval(`PiaynI18n.t("team.paused", { max: 20 })`));
      await page.eval(`document.querySelector("#tm-bar .tm-resume-bar").click()`);
      await page.until(`document.getElementById("tm-bar").hidden && !document.getElementById("notice").hidden && document.getElementById("notice").textContent === PiaynI18n.t("team.resumed")`, "resumed from the bar");
      // the area's Continue (Stage 5.8v; the list before)
      expect(await page.eval(post(lead, flood("e2e-pause")))).toBe(202);
      await page.until(`!document.getElementById("tm-bar").hidden`, "paused again", 40_000);
      await page.eval(`__piayn.openSubagents()`); // (Stage 10.0d: the overview's team row)
      await page.until(`document.querySelector("#sa-rows .tm-resume-list") && document.querySelector('#sa-rows .tm-relay-count[data-paused="true"]')`, "the area's Continue");
      await page.eval(`document.querySelector("#sa-rows .tm-resume-list").click()`);
      await page.until(`!document.querySelector("#sa-rows .tm-resume-list") && !document.querySelector('#sa-rows .tm-relay-count[data-paused="true"]') && document.getElementById("tm-bar").hidden`, "resumed from the area");
      await page.eval(`document.querySelector("#aside .ph-close") && document.querySelector("#aside .ph-close").click()`);
    },
  },
  {
    name: "teams (Stage 3.4w): the sidebar's marks name the team; a lead's delete confirmation says its member stays and its subagent goes; Esc keeps the lead",
    async run(ctx) {
      const { page } = ctx;
      const lead = await laterSession(ctx);
      // (Stage 11.3d, D570) the member's row and mark: with "Show members in the list" on (off again at the end)
      await page.eval(`PiaynBridge.provided.sidebar.setMembersShown(true)`);
      try {
      expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
      expect(await page.eval(post(lead, toolCall({ action: "start", name: "e2e-stay", message: "hi" })))).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-kind="team"][data-status="idle"]')`, "the member started");
      const member = await page.eval(`document.querySelector('#col .sa-card[data-kind="team"]').dataset.sid`) as string;
      expect(await page.eval(post(lead, `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-goes", message: "hi" })}`))).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-kind="subagent"][data-status]')`, "the subagent started");
      const row = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
      await page.until(`${row(member)} && ${row(member)}.querySelector("svg.s-team:not(.lead)") && ${row(lead)} && ${row(lead)}.querySelector("svg.s-team.lead")`, "the marks");
      // what the marks mean is in the row links' tooltips
      expect(await page.eval(`${row(lead)}.querySelector("a.session").title.endsWith(" · " + PiaynI18n.t("team.rowLead", { count: 1 }))`)).toBe(true);
      expect(await page.eval(`${row(member)}.querySelector("a.session").title.endsWith(" · " + PiaynI18n.t("team.rowMember", { name: "e2e-stay", lead: ${row(lead)}.querySelector("a.session").dataset.title }))`)).toBe(true);
      // the lead's row ⋯ -> Delete: the confirmation's own line, then the team's (the member stays), then the subagent's
      await page.eval(`${row(lead)}.querySelector(".s-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && document.querySelector('#session-menu [data-act="delete"]')`, "the lead's session menu");
      await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
      await page.until(`!document.getElementById("confirm").hidden && document.querySelectorAll("#cf-body p").length === 2 && document.getElementById("cf-check")`, "the confirmation with its added line and choice");
      expect(await page.eval(`[...document.querySelectorAll("#cf-body p")].slice(1).map((p) => [p.className, p.textContent])`)).toEqual([
        ["cf-warn", await page.eval(`PiaynI18n.t("sa.deleteChildren", { count: 1 })`)],
      ]);
      // (Stage 11.2c, D567) the member outside its worktree: a choice, on by default (nobody at work: no line); off, the
      // line says it stays
      expect(await page.eval(`[document.getElementById("cf-check").checked, document.querySelector(".cf-check-row").textContent, !!document.getElementById("cf-check-note")]`))
        .toEqual([true, await page.eval(`PiaynI18n.t("team.deleteAlso", { count: 1, names: "e2e-stay" })`), false]);
      await page.eval(`document.getElementById("cf-check").click()`);
      await page.until(`document.getElementById("cf-check-note")`, "the line under the choice");
      expect(await page.eval(`[document.getElementById("cf-check").checked, document.getElementById("cf-check-note").className, document.getElementById("cf-check-note").textContent]`))
        .toEqual([false, "cf-note", await page.eval(`PiaynI18n.t("team.deleteOthers", { count: 1, names: "e2e-stay" })`)]);
      await page.eval(`document.getElementById("cf-cancel").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("confirm").hidden && ${layers(0)} && document.activeElement === ${row(lead)}.querySelector(".s-more")`, "cancelled, the focus back on the row's ⋯");
      // (Stage 4.7v, D235) the list drawn again (the member's and the subagent's answers and titles do it; under load they
      // landed after the focus came back and left it on <body>): the row's ⋯ keeps it (its node kept since Stage 8.5d)
      const kept = await page.eval<boolean>(`(() => { __piayn.renderSessions(); return document.activeElement === ${row(lead)}.querySelector(".s-more"); })()`);
      expect(kept).toBe(true);
      expect(await page.eval(`fetch("/api/sessions/${lead}/state").then((r) => r.status)`)).toBe(200);
      // (Stage 11.2c) Delete with the choice on (as it opens): the member goes with the lead
      await page.eval(`${row(lead)}.querySelector(".s-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && document.querySelector('#session-menu [data-act="delete"]')`, "the lead's session menu again");
      await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
      await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-check") && document.getElementById("cf-check").checked`, "the confirmation, the choice on");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`!${row(lead)} && !${row(member)}`, "the lead and its member gone from the list");
      expect(await page.eval(`fetch("/api/trash").then((r) => r.json()).then((j) => j.items.filter((x) => x.id === "${member}").map((x) => x.by))`)).toEqual([lead]);
      expect(page.errors).toEqual([]);
      } finally { await page.eval(`PiaynBridge.provided.sidebar.setMembersShown(false)`); }
    },
  },
  {
    name: "teams (Stage 11.3d, D570; 3.6a): the list leaves a lead's members out — its squares open the team's popover (1280: by state, ↓, Esc, a row opens the member and the lead's row marks it); Show members in the list brings the tree (fold by click and keys, kept across a reload, unfolded by opening a member; search); 390 px: the squares open the bottom sheet",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const lead = await freshSession(ctx); // (a load: in the same document the squares lay off their pad once, merge line 11.4k1)
      const KEY = "piayn.tree.collapsed", MEMBERS = "piayn.tree.members";
      const row = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
      const toggle = `(${row(lead)} && ${row(lead)}.querySelector(".st-toggle"))`; // (null while the lead's row is not drawn)
      const squares = `(${row(lead)} && ${row(lead)}.querySelector(":scope > .st-team"))`;
      const pop = `document.getElementById("team-pop")`, sheet = `document.getElementById("team-sheet")`;
      const stored = `JSON.parse(localStorage.getItem("${KEY}") || "[]")`;
      const search = (q: string) => page.eval(setValue("#search", q));
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
        const start = (name: string) => ["team", { action: "start", name, message: "hi" }];
        expect(await page.eval(post(lead, `STUB_CALLS:${JSON.stringify([start("e2e-tree-a"), start("e2e-tree-b")])}`))).toBe(202);
        await page.until(`document.querySelectorAll('#col .sa-card[data-kind="team"][data-status="idle"]').length === 2`, "two members started and done");
        const [a, b] = await page.eval<string[]>(`[...document.querySelectorAll('#col .sa-card[data-kind="team"]')].map((n) => n.dataset.sid)`);
        const pair = JSON.stringify([a, b].sort());
        // (D570) the members are not rows of the list; the lead's row has no fold, its second line the team's squares (2 done)
        await page.until(`${squares} && !${row(a)} && !${row(b)} && !${toggle} && [...${squares}.querySelectorAll(".st-g")].map((g) => g.querySelector(".st-sq").dataset.state + g.textContent).join() === "done2"`, "the lead's squares, its members left out");
        // the button lies over its place in the line (the hidden pad), inside the row — (Stage 11.4x) measured after the
        // next rendering update: before it the row (content-visibility:auto, sidebar.css) can still have its remembered
        // one-line size while its link is two lines (the row 30 px high over a 51 px link, the pad below it: 20 of 108 runs
        // with six teams modules at once under load; right after two frames, as a person sees it, always in place)
        await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
        expect(await page.eval<boolean>(`(() => { const r = ${squares}.getBoundingClientRect(), p = ${row(lead)}.querySelector(".st-team-pad").getBoundingClientRect(), w = ${row(lead)}.getBoundingClientRect(); return Math.abs(r.left - p.left) <= 1 && Math.abs(r.bottom - p.bottom) <= 1.5 && r.bottom <= w.bottom && r.right <= w.right; })()`)).toBe(true);
        // 1280: the popover beside the list, its rows (by state), the focus on the first; ↓; Esc back on the squares
        await page.eval(`${squares}.click()`);
        await page.until(`!${pop}.hidden && ${pop}.querySelectorAll(".tp-row").length === 2 && document.activeElement === ${pop}.querySelector(".tp-row") && ${layers(1)}`, "the team's popover");
        expect(await page.eval(`[${pop}.getBoundingClientRect().left >= document.getElementById("sidebar").getBoundingClientRect().right, JSON.stringify([...${pop}.querySelectorAll(".tp-row")].map((r) => r.dataset.id).sort()), ${squares}.getAttribute("aria-expanded"), document.getElementById("team-title").textContent === ${row(lead)}.querySelector("a.session").dataset.title]`)).toEqual([true, pair, "true", true]);
        await page.key("ArrowDown", "ArrowDown", 40);
        await page.until(`document.activeElement === ${pop}.querySelectorAll(".tp-row")[1]`, "↓: the next row");
        await page.key("Escape", "Escape", 27);
        await page.until(`${pop}.hidden && document.activeElement === ${squares} && ${layers(0)}`, "Esc: closed, the focus on the squares");
        // a row opens its member: the lead's row marks the open member it holds
        await page.eval(`${squares}.click()`);
        await page.until(`!${pop}.hidden && ${pop}.querySelector('.tp-row[data-id="${a}"]')`, "the popover again");
        await page.eval(`${pop}.querySelector('.tp-row[data-id="${a}"]').click()`);
        await page.until(`location.hash === "#${a}" && ${pop}.hidden && ${row(lead)}.dataset.childOpen === "e2e-tree-a" && !document.querySelector("#sessions .s-row.active")`, "the member open, its lead's row marking it");
        // Show members in the list (the popover's check, stored in this browser): the tree as before
        await page.eval(`${squares}.click()`);
        await page.until(`!${pop}.hidden && ${pop}.querySelector(".tp-foot input")`, "the popover's check");
        await page.eval(`${pop}.querySelector(".tp-foot input").click()`);
        await page.until(`localStorage.getItem("${MEMBERS}") === "1" && ${row(a)} && ${row(b)} && ${toggle}`, "the members listed again");
        await page.key("Escape", "Escape", 27);
        // (Stage 11.4x) and its history entry gone (the back stack's go(-1), a task after the close): an address set while
        // that go was on its way was undone by its landing (the page back at #<a>, the lead's resolution "stale": "the
        // lead open again" twice under load; forced with a slow history.go)
        await page.until(`${pop}.hidden && ${layers(0)}`, "the popover closed, its history entry gone");
        await page.eval(`location.hash = "#${lead}"`);
        await page.until(`${shown} === "${lead}"`, "the lead open again");
        // the members are the lead row's next two siblings, nested (data-depth 1), aligned under the lead's link, indented
        const nested = `(() => { const l = ${row(lead)}; const n1 = l && l.nextElementSibling, n2 = n1 && n1.nextElementSibling; return !!(n1 && n2) && JSON.stringify([n1.dataset.id, n2.dataset.id].sort()) === ${JSON.stringify(pair)} && n1.dataset.depth === "1" && n2.dataset.depth === "1" && !l.dataset.depth; })()`;
        await page.until(`${toggle} && ${toggle}.getAttribute("aria-expanded") === "true" && ${nested}`, "the members nested under the lead, its toggle expanded");
        const geo = await page.eval<number[]>(`[${row(lead)}.getBoundingClientRect().left, ${row(lead)}.querySelector("a.session").getBoundingClientRect().left, ${row(a)}.querySelector("a.session").getBoundingClientRect().left, ${row(b)}.querySelector("a.session").getBoundingClientRect().left, ${row(lead)}.firstElementChild === ${toggle} ? 1 : 0]`);
        expect(Math.abs(geo[2]! - geo[1]!)).toBeLessThanOrEqual(1);
        expect(Math.abs(geo[3]! - geo[1]!)).toBeLessThanOrEqual(1);
        expect(geo[2]! - geo[0]!).toBeGreaterThanOrEqual(20);
        expect(geo[4]).toBe(1); // (the button first in the row, before the link)
        // (Stage 10.6l) a member's row under its lead: its title whole (the team icon is the tree's, not drawn; a line too
        // narrow drops its time)
        expect(await page.eval(`[${row(a)}, ${row(b)}].map((r) => { const t = r.querySelector(".s-title"); return [t.scrollWidth <= t.clientWidth, getComputedStyle(r.querySelector("svg.s-team")).display]; })`)).toEqual([[true, "none"], [true, "none"]]);
        // a click folds: the members are not drawn, the badge counts them, the focus on the new button, stored
        await page.eval(`${toggle}.click()`);
        await page.until(`${toggle} && ${toggle}.getAttribute("aria-expanded") === "false" && !${row(a)} && !${row(b)} && ${row(lead)}.querySelector(".st-count") && ${row(lead)}.querySelector(".st-count").textContent === "2" && document.activeElement === ${toggle} && ${stored}.includes("${lead}")`, "folded by a click");
        expect(await page.eval(`${toggle}.getAttribute("aria-label")`)).toBe(await page.eval(`PiaynI18n.t("tree.expand", { title: ${row(lead)}.querySelector("a.session").dataset.title, count: 2 })`));
        // Enter unfolds, Space folds again (the native button: a real key press with its text, Stage 3.5x page.key), the
        // focus stays on it
        await page.key("Enter", "Enter", 13, "\r");
        await page.until(`${toggle}.getAttribute("aria-expanded") === "true" && ${nested} && !${row(lead)}.querySelector(".st-count") && document.activeElement === ${toggle} && !${stored}.includes("${lead}")`, "unfolded by Enter");
        await page.key(" ", "Space", 32, " ");
        await page.until(`${toggle}.getAttribute("aria-expanded") === "false" && !${row(a)} && document.activeElement === ${toggle} && ${stored}.includes("${lead}")`, "folded by Space");
        // a reload keeps the fold (and Show members in the list)
        await page.eval(`window.__e2eTreeStale = true`);
        await leave(page);
        // (Stage 9.1c) and the boot's open of the lead done (its stream's first state; the rows are drawn before it: the
        // boot waits for GET /api/projects between them): a hash changed before that open was written back to #<lead> by
        // it ("the open member's lead unfolded" twice under load, the page at #<lead>; forced with a slow /api/projects)
        await page.until(`!window.__e2eTreeStale && document.readyState === "complete" && !document.getElementById("app").hidden && ${toggle} && ${toggle}.getAttribute("aria-expanded") === "false" && !${row(a)} && !${row(b)} && __piayn.lastState !== null && location.hash === "#${lead}"`, "still folded after the reload, the lead open again");
        // opening a member unfolds its lead (and stores that)
        await page.eval(`location.hash = "#${a}"`);
        await page.until(`${shown} === "${a}" && ${nested} && ${toggle}.getAttribute("aria-expanded") === "true" && !${stored}.includes("${lead}")`, "the open member's lead unfolded");
        // search: a member whose lead does not match is top level (with its mark), no toggle; a matching lead nests them
        // and the fold is ignored while searching
        expect(await postFromPage(page, `/api/sessions/${lead}/rename`, { title: "e2e-tree-lead" })).toBe(200);
        await page.eval(`__piayn.refreshSessions()`);
        await page.until(`${row(lead)} && ${row(lead)}.querySelector("a.session").dataset.title === "e2e-tree-lead"`, "the lead renamed");
        await search("e2e-tree-a");
        await page.until(`${row(a)} && !${row(a)}.dataset.depth && ${row(a)}.querySelector("svg.s-team:not(.lead)") && !${row(lead)} && !document.querySelector("#sessions .st-toggle")`, "the member alone at top level");
        await search("");
        await page.until(`${toggle} && ${nested}`, "the search cleared");
        await page.eval(`${toggle}.click()`);
        await page.until(`${toggle}.getAttribute("aria-expanded") === "false" && !${row(a)} && ${stored}.includes("${lead}")`, "folded again");
        await search("e2e-tree");
        await page.until(`${toggle} && ${toggle}.getAttribute("aria-expanded") === "true" && ${toggle}.disabled && ${nested}`, "the fold ignored while searching (the toggle disabled)");
        await search("");
        await page.until(`${toggle} && ${toggle}.getAttribute("aria-expanded") === "false" && !${toggle}.disabled && !${row(a)} && !${row(b)}`, "folded again without the search");
        // 390 px: the drawer; the toggle works with the drawer open; nothing scrolls sideways; then the squares open the
        // team's bottom sheet (the drawer closes, one layer), its check turns the members off, a row opens its member.
        // (Stage 3.6c) innerWidth reads 390 as soon as the override is set, but the app's media query listener (app.js
        // mobile "change" -> setDrawer(false)) runs at the next rendering update: a menu click before it opened the
        // drawer, which the listener then closed. So the step waits for the listener's sign instead: the sidebar inert
        // (the closed drawer; at 1280 px it is not). The drawer slides in (a 160 ms transform transition): the sizes are
        // measured once it has stopped (no running animation on the sidebar), not halfway (its left edge still < 0)
        expect(await page.eval(`document.getElementById("sidebar").inert`)).toBe(false);
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px, the app's phone layout (the drawer closed)");
          await page.eval(`document.getElementById("menu").click()`);
          await page.until(`document.body.classList.contains("drawer-open") && ${layers(1)} && !document.getElementById("sidebar").inert && !document.getElementById("sidebar").getAnimations().length`, "the drawer open (slid in)");
          const fits = `(() => { const r = [${toggle}, ${squares}, ...[${row(a)}, ${row(b)}].filter(Boolean)].map((n) => n.getBoundingClientRect()); const s = document.getElementById("sessions"); return r.every((x) => x.right <= 390 && x.left >= 0) && document.documentElement.scrollWidth <= 390 && s.scrollWidth <= s.clientWidth; })()`;
          expect(await page.eval(fits)).toBe(true);
          await page.eval(`${toggle}.click()`);
          await page.until(`${toggle}.getAttribute("aria-expanded") === "true" && ${nested} && document.body.classList.contains("drawer-open") && ${layers(1)}`, "390 px: unfolded, the drawer still open");
          expect(await page.eval(fits)).toBe(true);
          expect(await page.eval<boolean>(`${row(a)}.querySelector("a.session").getBoundingClientRect().left - ${row(a)}.getBoundingClientRect().left >= 20`)).toBe(true);
          await page.eval(`${squares}.click()`);
          await page.until(`!${sheet}.hidden && ${sheet}.querySelectorAll(".tp-row").length === 2 && !document.body.classList.contains("drawer-open") && ${layers(1)} && ${pop}.hidden`, "390 px: the team's sheet (the drawer closed)");
          expect(await page.eval<boolean>(`(() => { const p = ${sheet}.querySelector(".cf-panel").getBoundingClientRect(); return Math.abs(p.bottom - innerHeight) <= 1 && p.left <= 1 && [...${sheet}.querySelectorAll(".tp-row")].every((r) => r.getBoundingClientRect().height >= 44); })()`)).toBe(true);
          await page.eval(`${sheet}.querySelector(".tp-foot input").click()`);
          await page.until(`localStorage.getItem("${MEMBERS}") === null`, "390 px: the members left out again (the sheet's check)");
          await page.eval(`${sheet}.querySelector('.tp-row[data-id="${b}"]').click()`);
          await page.until(`location.hash === "#${b}" && ${sheet}.hidden && ${layers(0)}`, "390 px: a row of the sheet opened its member");
        } finally { await viewport(page, null); }
        expect(page.errors).toEqual([]);
      } finally {
        await page.eval(`(() => { try { localStorage.removeItem("${KEY}"); localStorage.removeItem("${MEMBERS}"); } catch {} const s = document.getElementById("search"); if (s && s.value) ${setValueAt("s", "")}; })()`);
      }
    },
  },
  {
    name: "teams (Stage 3.5w): a member on another allowed model shows the model chip on its start card and its list row; a member on the lead's model shows none",
    async run(ctx) {
      const { page } = ctx;
      const lead = await laterSession(ctx);
      const OTHER = "stub-key/stub-key-model";
      const card = (name: string) => `document.querySelector('#col .sa-card[data-kind="team"][data-name="${name}"]')`;
      const title = () => page.eval(`PiaynI18n.t("sa.modelTitle", { model: ${JSON.stringify(OTHER)} })`);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
        expect(await postFromPage(page, "/api/settings/subagent-models", { subagentModels: [OTHER] })).toBe(200);
        const start = (name: string, model?: string) => ["team", { action: "start", name, message: "hi", ...(model ? { model } : {}) }];
        expect(await page.eval(post(lead, `STUB_CALLS:${JSON.stringify([start("e2e-model", OTHER), start("e2e-lead-model")])}`))).toBe(202);
        await page.until(`${card("e2e-model")} && ${card("e2e-model")}.dataset.status && ${card("e2e-lead-model")} && ${card("e2e-lead-model")}.dataset.status `, "the two start rows");
        await page.eval(`__piayn.openSubagents()`); // (Stage 10.0d: the overview's Agents group)
        // (Stage 10.0d) the chat's rows carry no chip: the area's rows (and the preview's head) do
        expect(await page.eval(`[!!${card("e2e-model")}.querySelector(".sa-model"), !!${card("e2e-lead-model")}.querySelector(".sa-model")]`)).toEqual([false, false]);
        const [onOther, onLead] = await page.eval<string[]>(`[${card("e2e-model")}.dataset.sid, ${card("e2e-lead-model")}.dataset.sid]`);
        // the area's team rows (Stage 5.8v; the list before): the same chip on the other model's member only
        const row = (id: string) => `document.querySelector('#sa-rows .sa-row[data-kind="team"] a.sa-row-link[href="#${id}"]')`;
        await page.until(`${row(onOther)} && ${row(onLead)}`, "the area with both members");
        expect(await page.eval(`[${row(onOther)}.querySelector(".sa-model") && ${row(onOther)}.querySelector(".sa-model").title, !!${row(onLead)}.querySelector(".sa-model")]`)).toEqual([await title(), false]);
        expect(page.errors).toEqual([]);
      } finally {
        // the owner's list empty again (the server's default)
        await postFromPage(page, "/api/settings/subagent-models", { subagentModels: [] });
      }
    },
  },
] satisfies E2EStep[];
