// Stage 3.3g (D97, Agent Teams): the lead's agent starts a team member (the stub calls the team tool): its start card
// (the link icon, Open, its status), the pill and the list (the team's group); the member is listed in the sidebar like
// any session, its line under the header names the lead and leads back; a message the member sends to the lead is a
// card in the lead (from the member: a link to its session); 20 messages without a person pause the team: the bar above
// the composer and the list's team group offer Continue, which resumes it (both buttons clicked).
// Stage 3.4w (D113): the team's icon is users (the card, the pill); the sidebar marks the member's row and the lead's;
// the open lead's delete confirmation (its row's ⋯ -> Delete) adds who stays (its member) and what goes with it (its
// subagent); Esc cancels it, the lead stays.
// The module turns the "teams" switch on (POST /api/extensions) and leaves it on: the other modules use no team tool,
// and no step pins the offered tools (harmless, README rule 3).
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, type E2EStep } from "../helpers/e2e.ts";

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
      await page.until(`document.querySelector('#col .sa-card[data-kind="team"][data-status="idle"] .sa-open') && !document.getElementById("sa-chip").hidden`, "the start card and the pill");
      const member = await page.eval(`document.querySelector('#col .sa-card[data-kind="team"]').dataset.sid`) as string;
      expect(await page.eval(`[document.querySelector('#col .sa-card[data-kind="team"] .sa-label').textContent, document.querySelector('#col .sa-card[data-kind="team"] .sa-head > svg use').getAttribute("href"), document.querySelector("#sa-chip svg use").getAttribute("href")]`)).toEqual([await page.eval(`PiaynI18n.t("team.card", { name: "e2e-mate" })`), "#i-users", "#i-users"]);
      // the list: the team's group head with its relay count, the member's row
      await page.eval(`document.getElementById("sa-chip").click()`);
      await page.until(`!document.getElementById("sa-list").hidden && ${layers(1)} && document.querySelector("#sa-rows .tm-group .tm-relay-count") && document.querySelector('#sa-rows .sa-row[data-kind="team"] .sa-row-link')`, "the list with the team's group");
      expect(await page.eval(`document.querySelector("#sa-title .sa-title-text").textContent`)).toBe(await page.eval(`PiaynI18n.t("team.list")`));
      await page.eval(`document.querySelector('#sa-rows .sa-row[data-kind="team"] .sa-row-link').click()`);
      // the member's session: in the sidebar like any session, its line names the lead
      await page.until(`location.hash === "#${member}" && document.getElementById("sa-list").hidden && !document.getElementById("sa-parent").hidden && document.querySelector('#sa-parent .sa-parent-line[data-kind="team"] .sa-parent-link') && document.querySelector('#sessions .s-row[data-id="${member}"]') && document.querySelector("#col .tm-msg")`, "the member's session, listed, its line and its first message");
      expect(await page.eval(`document.querySelector("#sa-parent .sa-parent-link").getAttribute("href")`)).toBe(`#${lead}`);
      // the sidebar's marks (Stage 3.4w): the member's row and the lead's
      await page.until(`document.querySelector('#sessions .s-row[data-id="${member}"] svg.s-team:not(.lead)') && document.querySelector('#sessions .s-row[data-id="${lead}"] svg.s-team.lead')`, "the member's and the lead's marks");
      expect(await page.eval(`document.querySelector("#col .tm-msg .tm-from").getAttribute("href")`)).toBe(`#${lead}`);
      expect(await page.eval(`document.querySelector("#col .tm-msg .tm-body").textContent`)).toContain("hello mate");
      // the member sends to the lead; the line's link back to the lead shows the member's message as a card
      expect(await page.eval(post(member, toolCall({ action: "send", to: "lead", message: "done, **see** a.txt" })))).toBe(202);
      await page.eval(`document.querySelector("#sa-parent .sa-parent-link").click()`);
      await page.until(`location.hash === "#${lead}" && document.getElementById("sa-parent").hidden && document.querySelector('#col .tm-msg .tm-from[href="#${member}"]')`, "the member's message in the lead");
      expect(await page.eval(`document.querySelector('#col .tm-msg .tm-body strong') && document.querySelector('#col .tm-msg .tm-body strong').textContent`)).toBe("see");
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
      await page.until(`document.querySelector('#col .sa-card[data-kind="team"][data-status]') && !document.getElementById("sa-chip").hidden`, "the member started, the pill");
      // the bar
      expect(await page.eval(post(lead, flood("e2e-pause")))).toBe(202);
      await page.until(`document.getElementById("tm-bar") && !document.getElementById("tm-bar").hidden`, "the paused bar", 40_000);
      expect(await page.eval(`document.querySelector("#tm-bar .tm-bar-text").textContent`)).toBe(await page.eval(`PiaynI18n.t("team.paused", { max: 20 })`));
      await page.eval(`document.querySelector("#tm-bar .tm-resume-bar").click()`);
      await page.until(`document.getElementById("tm-bar").hidden && !document.getElementById("notice").hidden && document.getElementById("notice").textContent === PiaynI18n.t("team.resumed")`, "resumed from the bar");
      // the list's Continue
      expect(await page.eval(post(lead, flood("e2e-pause")))).toBe(202);
      await page.until(`!document.getElementById("tm-bar").hidden`, "paused again", 40_000);
      await page.eval(`document.getElementById("sa-chip").click()`);
      await page.until(`!document.getElementById("sa-list").hidden && ${layers(1)} && document.querySelector("#sa-rows .tm-resume-list") && document.querySelector('#sa-rows .tm-relay-count[data-paused="true"]')`, "the list's Continue");
      await page.eval(`document.querySelector("#sa-rows .tm-resume-list").click()`);
      await page.until(`!document.querySelector("#sa-rows .tm-resume-list") && !document.querySelector('#sa-rows .tm-relay-count[data-paused="true"]') && document.getElementById("tm-bar").hidden`, "resumed from the list");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("sa-list").hidden && ${layers(0)}`, "the list closed");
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
      await page.until(`!document.getElementById("confirm").hidden && document.querySelectorAll("#cf-body p").length === 3`, "the confirmation with its added lines");
      expect(await page.eval(`[...document.querySelectorAll("#cf-body p")].slice(1).map((p) => [p.className, p.textContent])`)).toEqual([
        ["cf-note", await page.eval(`PiaynI18n.t("team.deleteOthers", { count: 1, names: "e2e-stay" })`)],
        ["cf-warn", await page.eval(`PiaynI18n.t("sa.deleteChildren", { count: 1 })`)],
      ]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("confirm").hidden && ${layers(0)} && document.activeElement === ${row(lead)}.querySelector(".s-more")`, "cancelled, the focus back on the row's ⋯");
      expect(await page.eval(`fetch("/api/sessions/${lead}/state").then((r) => r.status)`)).toBe(200);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
