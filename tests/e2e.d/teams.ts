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
// shows a member whose lead does not match at top level and ignores the fold; the 390 px drawer.
// Stage 3.5w (D111): a member started on another allowed model (stub-key/stub-key-model: the stub providers and key this
// module's serverEnv asks of the fragment server, the same values as tests/e2e.d/subagents.ts') shows the model chip
// (.sa-model) on its start card and its list row; a member on the lead's model shows none. The step sets the owner's
// list and empties it at its end.
// The module turns the "teams" switch on (POST /api/extensions) and leaves it on: the other modules use no team tool,
// and no step pins the offered tools (harmless, README rule 3).
import { expect } from "bun:test";
import { freshSession, layers, leave, postFromPage, setValue, setValueAt, shown, viewport, type E2EStep } from "../helpers/e2e.ts";

/** The stub providers and key for the 3.5w step's second allowed model (rule 4; the same values as subagents.ts'). */
export const serverEnv = { PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: "stub-e2e-key-0000000000000000" };

const toolCall = (args: unknown) => `STUB_TOOL:team ${JSON.stringify(args)}`;
const post = (sid: string, text: string) => `fetch("/api/sessions/${sid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text }))} }).then((r) => r.status)`;
/** 21 sends to `to` in one answer: the 21st meets the paused team. */
const flood = (to: string) => `STUB_CALLS:${JSON.stringify(Array.from({ length: 21 }, (_, i) => ["team", { action: "send", to, message: `n${i}` }]))}`;

export default [
  {
    name: "teams (Stage 3.3g): the start card, the pill and the list's team group; the member is listed and its line leads to the lead; its message is a card in the lead",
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
      expect(await page.eval(`document.querySelector("#ov-h-agents").firstChild.textContent`)).toBe(await page.eval(`PiaynI18n.t("sa.ovGroup")`));
      await page.eval(`document.querySelector('#sa-rows .sa-row[data-kind="team"] .sa-row-link').click()`);
      await page.until(`!document.getElementById("peek").hidden && ${layers(1)}`, "the member's preview");
      await page.eval(`document.getElementById("peek-go").click()`);
      // the member's session: in the sidebar like any session, its line names the lead
      await page.until(`location.hash === "#${member}" && document.getElementById("peek").hidden && !document.getElementById("sa-parent").hidden && document.querySelector('#sa-parent .sa-parent-line[data-kind="team"] .sa-parent-link') && document.querySelector('#sessions .s-row[data-id="${member}"]') && document.querySelector("#col .tm-msg")`, "the member's session, listed, its line and its first message");
      expect(await page.eval(`document.querySelector("#sa-parent .sa-parent-link").getAttribute("href")`)).toBe(`#${lead}`);
      // the sidebar's marks (Stage 3.4w): the member's row and the lead's
      await page.until(`document.querySelector('#sessions .s-row[data-id="${member}"] svg.s-team:not(.lead)') && document.querySelector('#sessions .s-row[data-id="${lead}"] svg.s-team.lead')`, "the member's and the lead's marks");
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
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "teams (Stage 3.3g): a paused team (20 messages without a person): the bar's Continue and the list's Continue resume it",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const lead = await freshSession(ctx);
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
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "teams (Stage 3.4w): the sidebar's marks name the team; a lead's delete confirmation says its member stays and its subagent goes; Esc keeps the lead",
    async run(ctx) {
      const { page } = ctx;
      const lead = await freshSession(ctx);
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
    },
  },
  {
    name: "teams (Stage 3.6a): the sidebar nests a lead's members; fold by click and keys, kept across a reload, unfolded by opening a member; search; the 390px drawer",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const lead = await freshSession(ctx);
      const KEY = "piayn.tree.collapsed";
      const row = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
      const toggle = `(${row(lead)} && ${row(lead)}.querySelector(".st-toggle"))`; // (null while the lead's row is not drawn)
      const stored = `JSON.parse(localStorage.getItem("${KEY}") || "[]")`;
      const search = (q: string) => page.eval(setValue("#search", q));
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
        const start = (name: string) => ["team", { action: "start", name, message: "hi" }];
        expect(await page.eval(post(lead, `STUB_CALLS:${JSON.stringify([start("e2e-tree-a"), start("e2e-tree-b")])}`))).toBe(202);
        await page.until(`document.querySelectorAll('#col .sa-card[data-kind="team"][data-status]').length === 2`, "two members started");
        const [a, b] = await page.eval<string[]>(`[...document.querySelectorAll('#col .sa-card[data-kind="team"]')].map((n) => n.dataset.sid)`);
        const pair = JSON.stringify([a, b].sort());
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
        // a reload keeps the fold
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
        // 390 px: the drawer; the toggle works with the drawer open; nothing scrolls sideways; Esc closes the drawer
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
          const fits = `(() => { const r = [${toggle}, ...[${row(a)}, ${row(b)}].filter(Boolean)].map((n) => n.getBoundingClientRect()); const s = document.getElementById("sessions"); return r.every((x) => x.right <= 390 && x.left >= 0) && document.documentElement.scrollWidth <= 390 && s.scrollWidth <= s.clientWidth; })()`;
          expect(await page.eval(fits)).toBe(true);
          await page.eval(`${toggle}.click()`);
          await page.until(`${toggle}.getAttribute("aria-expanded") === "true" && ${nested} && document.body.classList.contains("drawer-open") && ${layers(1)}`, "390 px: unfolded, the drawer still open");
          expect(await page.eval(fits)).toBe(true);
          expect(await page.eval<boolean>(`${row(a)}.querySelector("a.session").getBoundingClientRect().left - ${row(a)}.getBoundingClientRect().left >= 20`)).toBe(true);
          await page.eval(`${toggle}.click()`);
          await page.until(`${toggle}.getAttribute("aria-expanded") === "false" && !${row(a)} && document.body.classList.contains("drawer-open") && ${layers(1)}`, "390 px: folded, the drawer still open");
          await page.key("Escape", "Escape", 27);
          await page.until(`!document.body.classList.contains("drawer-open") && ${layers(0)}`, "Esc: the drawer closed");
        } finally { await viewport(page, null); }
        expect(page.errors).toEqual([]);
      } finally {
        await page.eval(`(() => { try { localStorage.removeItem("${KEY}"); } catch {} const s = document.getElementById("search"); if (s && s.value) ${setValueAt("s", "")}; })()`);
      }
    },
  },
  {
    name: "teams (Stage 3.5w): a member on another allowed model shows the model chip on its start card and its list row; a member on the lead's model shows none",
    async run(ctx) {
      const { page } = ctx;
      const lead = await freshSession(ctx);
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
