// Stage 3.2h: the agent spawns a subagent (the stub calls the subagent tool): its card shows in the transcript with
// its status and Open, its report comes back folded; the header pill opens the list (Esc closes it, the focus back on
// the pill); a row opens the child's session (its header: its name), whose parent line has its session menu (⋯) and
// leads back; the card's ⋯ deletes the child (its card says so, the pill goes)
// Stage 3.3b: moved here from tests/e2e.test.ts as it was, but it starts in a fresh session (freshSession) instead of
// the previous step's, and two waits also wait for the overlay's history entry (layers), which a click raced under load.
// Stage 3.3e (second step): the menus of the card's, a list row's and the parent line's ⋯ have no sidebar row: the
// card's offers no Rename (a child is in no list), a list row's ⋯ closes the list and opens the menu at the pill (Esc:
// the focus back on the pill), the parent line's Rename edits the header's title.
// Stage 3.5w (D111, D112): a child spawned on another allowed model (stub-key/stub-key-model) with toolset read-only
// shows the model chip (.sa-model) and the read-only chip (.sa-ro) on its card and its list row, and .sa-ro on its own
// parent line; a child on the parent's model with no toolset shows neither. The step sets the owner's list
// (POST /api/settings/subagent-models) and empties it again at its end (the server's default, so the later modules see
// none), even when it failed.
// Stage 3.7n: the flaky "the other child's parent line" (and, under load, the child's title / its menus in the first two
// steps) was the app's: a list refresh landing while a child was open put its first message back in the header and
// closed a session menu opened from its card or parent line. The third step now refreshes the list itself.
// Stage 5.0x: the flaky "the card's menu closed" (3.3e) was the app's too: saSyncCard redrew the card's head with
// replaceChildren on every change of the child's state, and the ⋯ moved into the new head lost the focus (to the body).
// The step now waits for the child's run to end (its report) before it opens the menu, and redraws the card (and the
// parent line, saSyncParent) itself with the focus on its ⋯: the focus stays there.
// Stage 4.9f (D249): the parent line's link goes up: opened from the parent, it goes back to the parent's entry (the
// Navigation API's index back where it was, the child's entry ahead); reached another way, the parent replaces it.
// Stage 5.8s (D320): a card's Open previews the child over the page (tests/e2e.d/peek.ts): the steps that open the
// child's session press the preview's Go to session after it (goChild).
// Stage 5.8v (D321): the header pill and its list sheet became the area (a panel beside the chat on this wide page, no
// layer): its rows (the same chips, the ⋯ menu at the row, the counts), a working row's progress line (no more on the
// card), a row's link previews the child; the session menu's Subagents focuses the first row.
// Stage 10.0x: the flaky "the overview's Agents group, its row focused" (10.0b2's merge: the focus left on the
// overview's tab) was the app's: a first opening's commit drew #aside's panel and the group's row together, but the
// panel unhid #aside (and focused its tab) in a passive effect; a frame between ran focusDrawn on the row of a still
// hidden panel — its focus() did nothing and it stopped. The step forces that frame (forcedFrame); the panel now unhides
// in a layout effect, and focusDrawn tries again until the row has the focus.
import { expect } from "bun:test";
import type { Page } from "../helpers/browser.ts";
import { freshSession, layers, menuActs, postFromPage, type E2EStep } from "../helpers/e2e.ts";

// the fragment server's courier waits 50 ms, not its default, for more reports before it brings a child's answer to an
// idle parent (src/subagents.ts gatherMs). Stage 3.5w: the stub providers (src/stub-models.ts createStubProviders: stub-key,
// stub-oauth, ...; no network) and a made-up stub-key key (a fixed string, no file), so a second model can be allowed;
// the default model stays piayn-stub/stub. All modules share the fragment server: the model list has those rows too.
// Stage 5.2c: the linked sessions' progress is pushed every 300 ms here (src/features/subagents.ts PROGRESS_MS 3 s).
export const serverEnv = { PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: "stub-e2e-key-0000000000000000", PIAYN_SUBAGENT_PROGRESS_MS: "300" };
const OTHER = "stub-key/stub-key-model";
/** (Stage 10.0x) A frame right after the commit that draws the overview's first Agents row, before React's passive
 *  effects: the animation-frame callbacks waiting then (the app's focusDrawn among them) run in a MutationObserver's
 *  microtask after that commit. The order a busy page gives at times (10.0b2's merge, load 5.5), here every time.
 *  window.__saFrame: how many callbacks it ran, #aside's hidden then. */
const forcedFrame = `() => {
  const raf = window.requestAnimationFrame, queued = [], aside = document.getElementById("aside");
  window.__saFrame = { forced: -1, hidden: null };
  window.requestAnimationFrame = (f) => { queued.push(f); return raf.call(window, (t) => { const i = queued.indexOf(f); if (i >= 0) { queued.splice(i, 1); f(t); } }); };
  const mo = new MutationObserver(() => {
    if (!document.querySelector("#ov-agents #sa-rows a[href]")) return;
    mo.disconnect();
    window.requestAnimationFrame = raf;
    window.__saFrame = { forced: queued.length, hidden: aside.hidden };
    for (const f of queued.splice(0)) f(performance.now());
  });
  mo.observe(aside, { childList: true, subtree: true });
}`;
/** (Stage 5.8s) A card's Open (`open`: its expression), then the preview's Go to session: the child's session opens. */
async function goChild(page: Page, open: string) {
  await page.eval(`${open}.click()`);
  await page.until(`!document.getElementById("peek").hidden && ${layers(1)}`, "the child's preview");
  await page.eval(`document.getElementById("peek-go").click()`);
}

export default [
  {
    name: "subagents (Stage 3.2h): the spawn card and the report; the pill opens the list, Esc closes it; a row and the parent line move between the sessions; the card's menu deletes the child",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-helper", message: "hello sub" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"]') && document.querySelector("#col details.sa-report")`, "the spawn card and the report");
      const child = await page.eval(`document.querySelector("#col .sa-card").dataset.sid`) as string;
      expect(await page.eval(`[document.querySelector("#col .sa-card .sa-label").textContent, document.querySelector("#col .sa-card .sa-open").getAttribute("href")]`)).toEqual(["e2e-helper", `#${child}`]); // (Stage 10.0d: a Trace row — the verb, the name its preview)
      await page.eval(`document.querySelector("#col details.sa-report summary").click()`);
      // (Stage 5.8t, D319: its answer as Markdown under its head)
      await page.until(`document.querySelector("#col details.sa-report").open && document.querySelector("#col details.sa-report .sa-part-md").textContent.includes("stub reply: hello sub")`, "the report unfolded");
      // (Stage 10.0d, F26) no third column: the menu's Subagents opens the overview (no layer) on its Agents group, the
      // child's row focused
      // (Stage 10.4m, D502) and again the third column with the child's row (a wide screen: no phone line)
      await page.until(`!document.getElementById("lp").hidden && document.querySelector('#lp #sa-rows .sa-row-link[data-peek="' + ${JSON.stringify(child)} + '"]')`, "the third column's row");
      expect(await page.eval(`[getComputedStyle(document.getElementById("lp")).display, getComputedStyle(document.getElementById("lp-line")).display]`)).toEqual(["flex", "none"]);
      // (Stage 10.0x) with a frame forced between the commit that draws the row and React's passive effects (forcedFrame)
      await page.eval(`(${forcedFrame})(); __piayn.openSubagents()`);
      await page.until(`document.querySelector("#ov-agents #sa-rows .sa-row-link") && document.activeElement && document.activeElement.classList.contains("sa-row-link") && ${layers(0)}`, "the overview's Agents group, its row focused").catch(async (e) => { throw new Error(`${e.message}\nDBG ${await page.eval(`JSON.stringify([!!document.querySelector("#ov-agents"), !!document.querySelector("#ov"), document.getElementById("aside") && document.getElementById("aside").hidden, document.activeElement && document.activeElement.outerHTML.slice(0, 100), document.querySelector("#aside .ph-tab[aria-selected=true]") && document.querySelector("#aside .ph-tab[aria-selected=true]").id, __piayn.saChildren.length, window.__saFrame])`)}`); });
      expect(await page.eval(`window.__saFrame.forced > 0`)).toBe(true); // the frame came while focusDrawn waited
      expect(await page.eval(`[document.querySelectorAll("#sa-rows .sa-row").length, document.querySelector("#sa-rows .sa-row-link").dataset.peek]`)).toEqual([1, child]);
      await goChild(page, `document.querySelector("#sa-rows .sa-row-link")`);
      await page.until(`location.hash === "#${child}" && !document.getElementById("sa-parent").hidden && !document.getElementById("ov-agents") && document.getElementById("col").textContent.includes("stub reply: hello sub")`, "the child's session, its parent line");
      expect(await page.eval(`document.querySelector("#sa-parent .sa-parent-link").getAttribute("href")`)).toBe(`#${psid}`);
      await page.until(`document.getElementById("title").textContent === "e2e-helper"`, "the child's name in the header (not its first message)");
      // the parent line's ⋯: the open child's session menu (Esc closes it, the focus back on the ⋯)
      await page.eval(`document.querySelector("#sa-parent .sa-parent-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && document.querySelector('#session-menu [data-act="delete"]') && document.querySelector("#sa-parent .sa-parent-more").getAttribute("aria-expanded") === "true"`, "the child's session menu");
      await page.key("Escape", "Escape", 27);
      // (Stage 3.3b: and its history entry gone — a link clicked before the menu's Back has landed is undone by it)
      await page.until(`document.getElementById("session-menu").hidden && document.activeElement === document.querySelector("#sa-parent .sa-parent-more") && ${layers(0)}`, "the menu closed");
      await page.eval(`document.querySelector("#sa-parent .sa-parent-link").click()`);
      // (Stage 4.3d: the card shows from the tab's session cache at once; its ⋯ comes with the server's state)
      await page.until(`location.hash === "#${psid}" && document.getElementById("sa-parent").hidden && document.querySelector("#col .sa-card .sa-more")`, "back in the parent");
      // the card's ⋯ → Delete → confirm: the child goes, its card says deleted (no Open, no ⋯), the pill goes
      await page.eval(`document.querySelector("#col .sa-card .sa-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden`, "the card's session menu");
      await page.eval(`document.querySelector('#session-menu [data-act="delete"]').click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the delete confirmation");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`document.querySelector('#col .sa-card[data-status="deleted"]') && !document.querySelector("#col .sa-card .sa-open") && !document.querySelector("#col .sa-card .sa-more") && !document.getElementById("ov-agents") && location.hash === "#${psid}"`, "the child deleted");
      await page.eval(`document.querySelector("#aside .ph-close") && document.querySelector("#aside .ph-close").click()`);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "subagents (Stage 3.3e): the card's menu has no Rename; a list row's ⋯ opens the child's menu at the pill; the parent line's Rename edits the header's title",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-rowmenu", message: "hi" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      // (Stage 5.0x: idle comes before the child's run too; its report says the run ended, so no redraw races the menu)
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"] .sa-more') && document.querySelector("#col details.sa-report")`, "the spawn card and the report");
      const child = await page.eval(`document.querySelector("#col .sa-card").dataset.sid`) as string;
      // the card's ⋯: the child's menu, Rename hidden (it is in no list; its name is the tool's address)
      await page.eval(`document.querySelector("#col .sa-card .sa-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the card's menu");
      const acts = await page.eval(menuActs("session-menu")) as string[];
      expect([acts.includes("rename:hidden"), acts.includes("delete")]).toEqual([true, true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("session-menu").hidden && ${layers(0)} && document.activeElement === document.querySelector("#col .sa-card .sa-more")`, "the card's menu closed");
      // (Stage 5.0x) the child's state changes (working, then idle again) and the card is redrawn: the focus stays on its ⋯
      expect(await page.eval(`(() => { const n = document.querySelector("#col .sa-card"), s = __piayn.saChildren.find((x) => x.id === n.dataset.sid), was = s.status; s.status = "working"; __piayn.saSyncCards(); const mid = n.dataset.status === "working" && document.activeElement === n.querySelector(".sa-more"); s.status = was; __piayn.saSyncCards(); return [mid, n.dataset.status === was, document.activeElement === n.querySelector(".sa-more")]; })()`)).toEqual([true, true, true]);
      // (Stage 5.8v) the area's row ⋯ (Stage 10.0d: the overview's Agents group): the menu opens at it; Esc puts the focus back on it
      await page.eval(`__piayn.openSubagents()`);
      const rowMore = `document.querySelector("#sa-rows .sa-row .sa-row-more")`;
      await page.until(`${rowMore} && document.activeElement && document.activeElement.classList.contains("sa-row-link")`, "the overview's row, focused");
      expect(await page.eval(`${rowMore}.dataset.sid`)).toBe(child);
      await page.eval(`${rowMore}.click()`);
      await page.until(`!document.getElementById("session-menu").hidden && !document.getElementById("app").inert && ${rowMore}.getAttribute("aria-expanded") === "true" && ${layers(1)}`, "the child's menu at the row");
      expect((await page.eval(menuActs("session-menu")) as string[]).includes("rename:hidden")).toBe(true);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("session-menu").hidden && ${layers(0)} && document.activeElement === ${rowMore}`, "the menu closed, the focus on the row's ⋯").catch(async (e) => { throw new Error(`${e.message}\nDBG ${await page.eval(`JSON.stringify([document.getElementById("session-menu").hidden, (history.state && history.state.piaynLayers) || 0, document.activeElement && document.activeElement.outerHTML.slice(0, 120), !!document.querySelector("#sa-rows .sa-row .sa-row-more"), document.getElementById("aside") && document.getElementById("aside").hidden])`)}`); });
      // the child's parent line: its ⋯'s Rename edits the header's title (Esc keeps it)
      await goChild(page, `document.querySelector("#col .sa-card .sa-open")`);
      await page.until(`location.hash === "#${child}" && !document.getElementById("sa-parent").hidden && document.getElementById("title").textContent === "e2e-rowmenu" && ${layers(0)}`, "the child's session");
      // (Stage 5.0x) the parent line redrawn with the focus on its ⋯ (another parent title, then back): the focus stays there
      expect(await page.eval(`(() => { const box = document.getElementById("sa-parent"), b = box.querySelector(".sa-parent-more"); b.focus(); __piayn.saSyncParent({ ...__piayn.lastState, subagentOf: { ...__piayn.lastState.subagentOf, title: "e2e other title" } }); const mid = box.textContent.includes("e2e other title") && document.activeElement === b; __piayn.saSyncParent(__piayn.lastState); return [mid, !box.textContent.includes("e2e other title"), document.activeElement === b]; })()`)).toEqual([true, true, true]);
      await page.eval(`document.querySelector("#sa-parent .sa-parent-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)} && !document.querySelector('#session-menu [data-act="rename"]').hidden`, "the parent line's menu, Rename shown");
      await page.eval(`document.querySelector('#session-menu [data-act="rename"]').click()`);
      await page.until(`document.getElementById("session-menu").hidden && ${layers(0)} && !document.getElementById("title-input").hidden && document.activeElement === document.getElementById("title-input") && document.getElementById("title-input").value === "e2e-rowmenu"`, "the header's title being edited");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("title-input").hidden && !document.getElementById("title-btn").hidden && document.getElementById("title").textContent === "e2e-rowmenu"`, "the edit cancelled");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "subagents (Stage 3.5w): a child on another allowed model, read-only: the model and read-only chips on its list row and its parent line (not the chat's row, 10.0d); a child on the parent's model: neither",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const spawn = (args: Record<string, string>) => page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", message: "hi", ...args })}` }))} }).then((r) => r.status)`);
      const card = (name: string) => `document.querySelector('#col .sa-card[data-name="${name}"]')`;
      const chips = (node: string) => `(() => { const n = ${node}; return n ? [!!n.querySelector(".sa-model"), !!n.querySelector(".sa-ro")] : null; })()`;
      try {
        expect(await postFromPage(page, "/api/settings/subagent-models", { subagentModels: [OTHER] })).toBe(200);
        // the other model, read-only: (Stage 10.0d) no chip on the chat's row — the area's row and the preview's head have them
        expect(await spawn({ name: "e2e-other", model: OTHER, toolset: "read-only" })).toBe(202);
        await page.until(`${card("e2e-other")} && ${card("e2e-other")}.dataset.status === "idle"`, "the other model's read-only row");
        const other = await page.eval(`${card("e2e-other")}.dataset.sid`) as string;
        // the parent's own model (named) and no toolset
        expect(await spawn({ name: "e2e-same", model: "piayn-stub/stub" })).toBe(202);
        await page.until(`${card("e2e-same")} && ${card("e2e-same")}.dataset.status === "idle"`, "the parent's model's row");
        expect([await page.eval(chips(card("e2e-same"))), await page.eval(chips(card("e2e-other")))]).toEqual([[false, false], [false, false]]);
        // the list: the same chips on the rows
        const row = (id: string) => `(document.querySelector('#sa-rows a.sa-row-link[href="#${id}"]') || null)`;
        const same = await page.eval(`${card("e2e-same")}.dataset.sid`) as string;
        await page.eval(`__piayn.openSubagents()`); // (Stage 10.0d: the overview's Agents group)
        await page.until(`${row(other)} && ${row(same)}`, "the overview's group with both rows");
        expect([await page.eval(chips(row(other))), await page.eval(chips(row(same)))]).toEqual([[true, true], [false, false]]);
        expect(await page.eval(`${row(other)}.querySelector(".sa-model").title`)).toBe(await page.eval(`PiaynI18n.t("sa.modelTitle", { model: ${JSON.stringify(OTHER)} })`));
        // the read-only child's own session: its parent line has the read-only chip
        await goChild(page, `${card("e2e-other")}.querySelector(".sa-open")`);
        await page.until(`location.hash === "#${other}" && !document.getElementById("sa-parent").hidden && document.querySelector("#sa-parent .sa-parent-line .sa-ro")`, "the read-only child's parent line with its chip");
        expect(await page.eval(`document.querySelector("#sa-parent .sa-ro").title`)).toBe(await page.eval(`PiaynI18n.t("sa.readOnlyTitle")`));
        // the other child's parent line: no chip
        await page.eval(`location.hash = "#${same}"`);
        await page.until(`location.hash === "#${same}" && !document.getElementById("sa-parent").hidden && document.querySelector('#sa-parent .sa-parent-link[href="#${psid}"]') && document.getElementById("title").textContent === "e2e-same"`, "the other child's parent line");
        expect(await page.eval(`!!document.querySelector("#sa-parent .sa-ro")`)).toBe(false);
        // Stage 3.7n: a list refresh (here the app's own; in use: a `sessions` event about a working child no list holds,
        // a send, a delete) keeps the child's own name in the header (not its first message "hi") and leaves the parent
        // line's open menu open (it is no sidebar row's)
        await page.eval(`document.querySelector("#sa-parent .sa-parent-more").click()`);
        await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the parent line's menu");
        await page.eval(`__piayn.refreshSessions()`);
        expect(await page.eval(`[document.getElementById("session-menu").hidden, document.getElementById("title").textContent, document.querySelector("#sa-parent .sa-parent-more").getAttribute("aria-expanded")]`)).toEqual([false, "e2e-same", "true"]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("session-menu").hidden && ${layers(0)} && document.activeElement === document.querySelector("#sa-parent .sa-parent-more") && document.getElementById("title").textContent === "e2e-same"`, "the menu closed, the name kept");
        // ...but not once its ⋯ is gone: the child deleted elsewhere with that menu open, the refresh that follows closes
        // it (sessionClose emptied the parent line; the deleted child's entries must not stay over the parent)
        await page.eval(`document.querySelector("#sa-parent .sa-parent-more").click()`);
        await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the parent line's menu again");
        expect(await postFromPage(page, `/api/sessions/${same}/delete`, {})).toBe(200);
        await page.until(`location.hash !== "#${same}" && document.getElementById("sa-parent").hidden && document.getElementById("session-menu").hidden && !__piayn.menu && ${layers(0)}`, "the deleted child's menu closed");
        expect(page.errors).toEqual([]);
      } finally {
        // the owner's list empty again (the server's default): the later modules' spawns may pick no other model
        await postFromPage(page, "/api/settings/subagent-models", { subagentModels: [] });
      }
    },
  },
  {
    name: "subagents (Stage 4.9f): the parent line goes up: Back to the parent's entry when the child was opened from it, else the parent in the child's place",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const body = JSON.stringify({ text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "e2e-up", message: "hi" })}` });
      expect(await page.eval(`fetch("/api/sessions/${psid}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-status="idle"] .sa-open')`, "the spawn card");
      const child = await page.eval<string>(`document.querySelector("#col .sa-card").dataset.sid`);
      const at = `navigation.currentEntry.index`;
      const start = await page.eval<number>(at);
      const inChild = `location.hash === "#${child}" && !document.getElementById("sa-parent").hidden && document.querySelector('#sa-parent .sa-parent-link[href="#${psid}"]') && ${layers(0)}`;
      const inParent = `location.hash === "#${psid}" && __piayn.current === "${psid}" && document.getElementById("sa-parent").hidden`;
      // opened from the parent (its card's Open: an entry over the parent's), then up: back to the parent's entry, so
      // Back from the parent no longer opens the child again (before: main -> child -> main)
      await goChild(page, `document.querySelector("#col .sa-card .sa-open")`);
      await page.until(inChild, "the child, its parent line");
      expect(await page.eval<number>(at)).toBe(start + 1);
      await page.eval(`document.querySelector("#sa-parent .sa-parent-link").click()`);
      await page.until(inParent, "back in the parent");
      expect(await page.eval<[number, boolean]>(`[${at}, navigation.canGoForward]`)).toEqual([start, true]);
      // reached another way (the address replaced: no parent's entry under it): the parent takes the child's entry
      await page.eval(`location.replace("#${child}")`);
      await page.until(inChild, "the child again, in the parent's entry");
      await page.eval(`document.querySelector("#sa-parent .sa-parent-link").click()`);
      await page.until(inParent, "the parent in the child's place");
      expect(await page.eval<number>(at)).toBe(start);
      expect(page.errors).toEqual([]);
    },
  },
  {
    // (Stage 5.2c, D273) state.linkedProgress drawn: a working one's line (turn and tools, what it does, its ticking
    // time; Stage 5.8v: in the area's row, no more on the card), a turn's spawns as one group with its counts in its first
    // card, which follow the children; the area's counts; a long group's fold (the grouping over made-up cards in the page)
    name: "subagents (Stage 5.2c): a working one's progress line and ticking time in the area's row; a group's counts in its first card follow the children; the fold",
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      const tag = `${process.pid}${Date.now()}`;
      const calls = [["subagent", { action: "spawn", name: "e2e-busy", message: `STUB_BASH:sleep 30.${tag.slice(-6)}` }], ["subagent", { action: "spawn", name: "e2e-quick", message: "hi" }]];
      expect(await postFromPage(page, `/api/sessions/${psid}/messages`, { text: `STUB_CALLS:${JSON.stringify(calls)}` })).toBe(202);
      const busy = `document.querySelector('#col .sa-card[data-name="e2e-busy"]')`;
      const counts = (list: [string, number][]) => `PiaynLib.subagentGroupText(${JSON.stringify(list.map(([status, count]) => ({ status, count })))})`;
      await page.until(`${busy} && ${busy}.dataset.status === "working"`, "the working card");
      const kid = await page.eval<string>(`${busy}.dataset.sid`);
      const row = `(document.querySelector('#sa-rows a.sa-row-link[href="#${kid}"]') || null)`;
      await page.eval(`__piayn.openSubagents()`); // (Stage 10.0d: the overview's Agents group)
      await page.until(`(() => { const r = ${row}, h = ${busy}.querySelector(".sa-run-head .sa-run-counts"); return r && r.querySelector(".sa-progress .sa-progress-turn") && r.querySelector(".sa-progress-now") && r.querySelector(".sa-progress-elapsed") && h && h.textContent === ${counts([["working", 1], ["done", 1]])}; })()`, "the working row's line, the group's counts in its first card").catch(async (e) => { throw new Error(`${e.message}\nDBG ${await page.eval(`JSON.stringify([[...document.querySelectorAll("#col .sa-card")].map((c) => [c.dataset.name, c.dataset.status, c.textContent, c.previousElementSibling && c.previousElementSibling.className]), document.getElementById("sa-rows").textContent, __piayn.lastState && __piayn.lastState.linkedProgress, __piayn.lastState && __piayn.lastState.subagents])`)}`); });
      expect(await page.eval(`[${row}.querySelector(".sa-progress-turn").textContent, ${row}.querySelector(".sa-progress-now").textContent, document.querySelectorAll("#col .sa-run-head").length, !!document.querySelector("#col .sa-card .sa-progress"), !!document.querySelector('#sa-rows .sa-row:not([data-status="working"]) .sa-progress')]`))
        .toEqual([await page.eval(`PiaynI18n.t("sa.progress.turn", { turns: "1" }) + " (" + PiaynI18n.t("sa.progress.tools", { count: 1 }) + ")"`), `bash sleep 30.${tag.slice(-6)}`, 1, false, false]);
      // the time ticks by itself (text only: the line is the same node)
      const line = await page.eval<string>(`(window.__e2eSaLine = ${row}.querySelector(".sa-progress"), ${row}.querySelector(".sa-progress-elapsed").textContent)`);
      await page.until(`${row}.querySelector(".sa-progress-elapsed").textContent !== ${JSON.stringify(line)} && ${row}.querySelector(".sa-progress") === window.__e2eSaLine`, "the time ticked");
      // the group says the counts, its head how many rows (Stage 10.1c: was how many work)
      const both = await page.eval(counts([["working", 1], ["done", 1]]));
      expect(await page.eval(`[document.getElementById("sa-counts").textContent, document.querySelector("#ov-h-agents .cnt").textContent]`)).toEqual([both, "2"]);
      // stopped: no line, the counts follow
      expect(await postFromPage(page, `/api/sessions/${kid}/abort`, {})).toBe(200);
      await page.until(`${busy}.dataset.status === "stopped" && !${row}.querySelector(".sa-progress") && ${busy}.querySelector(".sa-run-counts").textContent === ${counts([["done", 1], ["stopped", 1]])}`, "stopped: the counts follow");
      // a group of 7: its finished cards past the first fold (at work, waiting, failed never), "+K done" opens it
      expect(await page.eval(`(() => {
        const sts = ["idle", "working", "idle", "queued", "failed", "stopped", "idle"], box = document.createElement("div"), keep = __piayn.saChildren;
        sts.forEach((_, i) => { const d = document.createElement("div"); d.className = "sa-card"; d.dataset.sid = String(900001 + i); d.dataset.kind = "subagent"; box.append(d); });
        try {
          __piayn.saChildren = sts.map((status, i) => ({ name: "n" + i, id: String(900001 + i), status }));
          __piayn.saGroupCards([...box.children]);
          const shut = [...box.children].map((n) => n.dataset.fold || "").join(","), head = box.firstChild.__saRun;
          __piayn.saUnfolded.add("900001"); __piayn.saGroupCards([...box.children]);
          const open = [...box.children].map((n) => n.dataset.fold || "").join(",");
          return [shut, head.fold, head.open, open, box.children[1].__saRun];
        } finally { __piayn.saChildren = keep; __piayn.saUnfolded.delete("900001"); }
      })()`)).toEqual([",,1,,,1,1", 3, false, ",,,,,,", null]);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
