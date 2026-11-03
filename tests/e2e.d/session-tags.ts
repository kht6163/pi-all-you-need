// Stage 3.8h (D151): session tags (public/app.d/session-tags.js) in Chrome on the fragment server. With the switch off
// nothing shows (no filter button, no Edit tags); turned on from the page (the event reaching it), the row's ⋯ menu has
// Edit tags: the shared #ctx-dialog takes "Bug, ui" and Save puts the chips "bug" and "ui" on the row; Remove + Save
// takes one off. A tap on a chip filters the list to the sessions with that tag (the strip shows it pressed, the
// button counts it), the search finds a session by its tag, New while the filter is on gives the new session the
// chosen tags (it stays listed), and the launcher finds a session by its tag and has "Edit this session's tags". At
// 390 px the filter button and the strip fit the drawer. The module clears its filter and turns the switch off again
// (its sessions stay, with their tags: harmless while the switch is off). Stage 4.8a (D237): a list answer older than the
// one drawn (asked before b was made) is left out - b's row and its open ⋯ menu stay; the search and launcher checks on
// b do not depend on the temp folder's random name (the project's path is searched too).
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, tr, type E2EStep } from "../helpers/e2e.ts";

const row = (id: string) => `document.querySelector('#sessions .s-row[data-id="${id}"]')`;
const chips = (id: string) => `[...(${row(id)}?.querySelectorAll(".s-tags .s-tag") || [])].map((n) => n.textContent).join(",")`;
const visible = (sel: string) => `(() => { const n = document.querySelector(${JSON.stringify(sel)}); return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
const listedIds = `[...document.querySelectorAll("#sessions .s-row")].map((n) => n.dataset.id)`;
/**
 * (Stage 4.8a) Holds the answer of the page's next GET /api/sessions until window.__e2eListRelease() (one request; the
 * page's fetch is itself again at once): a list asked before a change that lands after a newer list was taken.
 * window.__e2eListAnswered: the server has answered it (so a change made after that is not in it).
 */
const HOLD_LIST = `(() => { const f = window.fetch; let go; const gate = new Promise((ok) => { go = ok; }); window.__e2eListRelease = go;
  window.fetch = (url, init) => { const p = f(url, init); if (!/\\/api\\/sessions$/.test(String(url)) || (init && init.method && init.method !== "GET")) return p; window.fetch = f; return p.then((r) => { window.__e2eListAnswered = true; return gate.then(() => r); }); }; })()`;
/** Session `id`'s own words match `q` in the list's search (its title, project, path: e.g. a temp folder's random name), no tags. */
const ownMatch = (id: string, q: string) => `(() => { const s = knownSessions().find((x) => x.id === ${JSON.stringify(id)}); return !!s && !s.tags && PiaynLib.filterSessions([s], ${JSON.stringify(q)}, projectOfSession).length > 0; })()`;
let a = "", b = "";

/** Opens session `id`'s row menu and picks Edit tags; the dialog shows. */
async function openEditor(ctx: any, id: string) {
  const { page } = ctx;
  await page.eval(`refreshSessions()`); // (a list refresh landing later would close the row's menu: settled first)
  await page.until(`!!${row(id)}`, "the row");
  await page.eval(`${row(id)}.querySelector(".s-more").click()`);
  const entry = `document.querySelector('#session-menu [data-act="tags"]')`;
  // (Stage 4.7v: seen once under load, the entry not there in 8 s, then the module's next steps; on a timeout the menu's
  // state says why: open or not, for which row, its entries, the switch and the row as the fragment sees them. 4.8a
  // forced the one cause found: a list asked before the session was made, answered after the click, took the row and
  // closed the menu - refreshSessions now leaves such an answer out, pinned in step 2)
  const why = `JSON.stringify({ open: !document.getElementById("session-menu").hidden, for: (document.getElementById("session-menu").__s || {}).id, btnInList: !!(document.getElementById("session-menu").__btn && document.getElementById("sessions").contains(document.getElementById("session-menu").__btn)), acts: [...document.querySelectorAll("#session-menu [data-act]")].map((n) => n.dataset.act + (n.hidden ? ":hidden" : "")), tagsOn, known: !!tagRowOf(${JSON.stringify(id)}), row: !!${row(id)}, active: document.activeElement && (document.activeElement.id || document.activeElement.className) })`;
  try { await page.until(`!document.getElementById("session-menu").hidden && !!${entry} && !${entry}.hidden`, "Edit tags in the menu"); }
  catch (e) { throw new Error(`${(e as Error).message}\n  the menu: ${await page.eval<string>(why).catch((x) => String(x))}`); }
  await page.eval(`${entry}.click()`);
  await page.until(`!document.getElementById("ctx-dialog").hidden && document.activeElement === document.getElementById("cx-text")`, "the tag editor");
}
/** Types `v` into the editor's field and saves; the dialog closes. */
async function saveTags(page: any, v: string) {
  await page.eval(`(() => { const x = document.getElementById("cx-text"); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event("input")); document.getElementById("cx-form").requestSubmit(); })()`);
  await page.until(`document.getElementById("ctx-dialog").hidden`, "the editor closed after Save");
}

export default [
  {
    name: "session-tags (Stage 3.8h): off shows nothing; on: Edit tags in the row menu -> the editor -> chips on the row; Remove",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      a = await freshSession(ctx);
      await page.eval(`sessionStorage.removeItem("piayn.tagFilter")`);
      expect(await page.eval<boolean>(visible("#tag-filter-btn"))).toBe(false);
      await page.eval(`refreshSessions()`);
      await page.until(`!!${row(a)}`, "the row");
      await page.eval(`${row(a)}.querySelector(".s-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden`, "the menu");
      expect(await page.eval<boolean>(`document.querySelector('#session-menu [data-act="tags"]').hidden`)).toBe(true); // (switch off)
      await page.key("Escape", "Escape", 27);
      expect(await postFromPage(page, "/api/extensions", { id: "session-tags", on: true })).toBe(200);
      await page.until(visible("#tag-filter-btn"), "the filter button (switch on)");
      await openEditor(ctx, a);
      expect(await page.eval<string>(`document.getElementById("cx-title").textContent`)).toBe(await page.eval<string>(`PiaynI18n.t("tags.title", { title: sessionName(${JSON.stringify(a)}) })`));
      expect(await page.eval<string>(`document.getElementById("cx-ok").textContent`)).toBe(await tr(page, "tags.save"));
      // a bad tag is said in the dialog (the browser's rule), nothing sent
      await page.eval(`(() => { const x = document.getElementById("cx-text"); x.value = "-nope"; x.dispatchEvent(new Event("input")); document.getElementById("cx-form").requestSubmit(); })()`);
      await page.until(`document.getElementById("cx-msg").textContent.includes("-nope")`, "the bad tag said");
      await saveTags(page, "Bug, ui");
      await page.until(`${chips(a)} === "bug,ui"`, "the chips on the row");
      // Remove + Save takes one off
      await openEditor(ctx, a);
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#cx-list .tags-row .s-tag")].map((n) => n.textContent)`)).toEqual(["bug", "ui"]);
      await page.eval(`document.querySelectorAll("#cx-list .tags-remove")[1].click()`);
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#cx-list .tags-row .s-tag")].map((n) => n.textContent)`)).toEqual(["bug"]);
      expect(await page.eval<boolean>(`document.activeElement === document.getElementById("cx-text")`)).toBe(true);
      await saveTags(page, "");
      await page.until(`${chips(a)} === "bug"`, "one chip left");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "session-tags (Stage 3.8h): a chip filters the list; the search finds by tag; New while filtering keeps the tag; the launcher",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const base = ctx.fragSrv.base, H = { origin: base, "content-type": "application/json" };
      const pid = await page.eval<string>(`knownSessions().find((s) => s.id === ${JSON.stringify(a)}).projectId`);
      // (Stage 4.8a, D237) a list refresh asked before b exists answers only after a newer one drew b's row and b's ⋯ menu
      // opened: the older list is left out (before: it took b's row away and the menu closed with it - 4.7v's "Edit tags in
      // the menu" timeout under load, the menu opened right after a session was made)
      await page.eval(`(${HOLD_LIST}, window.__e2eOlder = refreshSessions().catch((e) => String(e)), 1)`);
      await page.until(`window.__e2eListAnswered === true`, "the older list answered");
      b = String(((await (await fetch(`${base}/api/sessions`, { method: "POST", headers: H, body: JSON.stringify({ projectId: pid }) })).json()) as any).id);
      await page.eval(`refreshSessions()`);
      await page.until(`${listedIds}.includes(${JSON.stringify(b)}) && ${listedIds}.includes(${JSON.stringify(a)})`, "both rows");
      await page.eval(`${row(b)}.querySelector(".s-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden && document.getElementById("session-menu").__s.id === ${JSON.stringify(b)}`, "b's menu");
      await page.eval(`(window.__e2eListRelease(), window.__e2eOlder)`);
      expect(await page.eval<unknown>(`[${listedIds}.includes(${JSON.stringify(b)}), !document.getElementById("session-menu").hidden && (document.getElementById("session-menu").__s || {}).id, knownSessions().some((s) => s.id === ${JSON.stringify(b)})]`)).toEqual([true, b, true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("session-menu").hidden`, "b's menu closed");
      // a tap on the chip: only the sessions tagged bug; the strip shows it pressed, the button counts it
      await page.eval(`${row(a)}.querySelector(".s-tags .s-tag").click()`);
      await page.until(`!${listedIds}.includes(${JSON.stringify(b)}) && ${listedIds}.includes(${JSON.stringify(a)})`, "filtered to bug");
      expect(await page.eval<boolean>(visible("#tag-filter"))).toBe(true);
      expect(await page.eval<string>(`document.querySelector('#tag-filter .tag-pick[aria-pressed="true"]').dataset.tag`)).toBe("bug");
      expect(await page.eval<string>(`document.getElementById("tag-filter-count").textContent`)).toBe("1");
      expect(await page.eval<string | null>(`sessionStorage.getItem("piayn.tagFilter")`)).toBe(`["bug"]`);
      // New while the filter is on: the new session gets the tag and stays listed
      await page.eval(`document.getElementById("new").click()`);
      const freshId = `(() => { const r = document.querySelector("#sessions .s-row.active"); if (!r || r.dataset.id === ${JSON.stringify(a)}) return ""; return [...r.querySelectorAll(".s-tags .s-tag")].map((n) => n.textContent).join(",") === "bug" ? r.dataset.id : ""; })()`;
      await page.until(freshId, "the new session listed with the tag");
      const fresh = await page.eval<string>(freshId);
      expect(fresh).not.toBe(a);
      // Clear: every session again
      await page.eval(`document.querySelector("#tag-filter .tag-clear").click()`);
      await page.until(`${listedIds}.includes(${JSON.stringify(b)})`, "the filter cleared");
      expect(await page.eval<string | null>(`sessionStorage.getItem("piayn.tagFilter")`)).toBe(null);
      // the search finds a session by its tag (its words have it); b has no tags: listed only when its own words match
      // (Stage 4.8a: the project's path is searched too, and a temp folder's random name can hold "bug")
      expect(await page.eval<string[]>(`PiaynLib.sessionWords(knownSessions().find((s) => s.id === ${JSON.stringify(a)})).split("\\n")`)).toContain("bug");
      const bOwn = await page.eval<boolean>(ownMatch(b, "bug"));
      await page.eval(`(() => { const x = document.getElementById("search"); x.value = "bug"; x.dispatchEvent(new Event("input")); })()`);
      await page.until(`${listedIds}.includes(${JSON.stringify(a)}) && ${listedIds}.includes(${JSON.stringify(b)}) === ${bOwn}`, "the search by tag");
      await page.eval(`(() => { const x = document.getElementById("search"); x.value = ""; x.dispatchEvent(new Event("input")); })()`);
      // the launcher: a session found by its tag, and the open session's editor
      await page.eval(`openSession(${JSON.stringify(a)}, "")`);
      await page.until(`(document.querySelector("#sessions .s-row.active") || { dataset: {} }).dataset.id === ${JSON.stringify(a)}`, "session a open");
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
      await page.eval(`(() => { const x = document.getElementById("ln-q"); x.value = "@bug"; x.dispatchEvent(new Event("input")); })()`);
      // (seen once under load, 4.7m, not again in the 4.7u stress runs: on a timeout the launcher's state says why — its
      // rows come from a snapshot of the lists taken when it opened, so session a's row then, with or without its tag)
      const why = `JSON.stringify({ ln: !!ln, q: document.getElementById("ln-q").value, a: ln && ln.items.filter((x) => x.kind === "session" && x.detail.endsWith("#${a}")).map((x) => x.keywords), rows: ln && ln.rows.map((r) => r.item.detail), aNow: knownSessions().filter((s) => s.id === ${JSON.stringify(a)}).map((s) => s.tags), layers: history.state && history.state.piaynLayers, current })`;
      try { await page.until(`ln && ln.rows.some((r) => r.item.kind === "session" && r.item.detail.endsWith("#${a}"))`, "session a found by its tag"); }
      catch (e) { throw new Error(`${(e as Error).message}\n  the launcher: ${await page.eval<string>(why).catch((x) => String(x))}`); }
      // (Stage 4.8a: 4.7m's failure here was b in the rows - not a timeout: the launcher matches a session's project path too,
      // and the temp folder's random name had a b, a u and a g in order. a's entry has its tag among its words, b's has
      // none; b shows only when its own words match, as the launcher ranks them)
      expect(await page.eval<boolean[]>(`["${a}", "${b}"].map((id) => ln.items.find((x) => x.kind === "session" && x.detail.endsWith("#" + id)).keywords.split("\\n").includes("bug"))`)).toEqual([true, false]);
      expect(await page.eval<boolean>(`ln.rows.some((r) => r.item.detail.endsWith("#${b}")) && !PiaynLib.rankLauncher(ln.items.filter((x) => x.kind === "session" && x.detail.endsWith("#${b}")), "@bug").length`)).toBe(false);
      const label = await tr(page, "tags.launcher");
      await page.eval(`(() => { const x = document.getElementById("ln-q"); x.value = ${JSON.stringify(`>${label}`)}; x.dispatchEvent(new Event("input")); })()`);
      await page.until(`ln && ln.rows.length > 0 && ln.rows[0].item.label === ${JSON.stringify(label)}`, "the launcher's Edit this session's tags");
      await page.key("Enter", "Enter", 13);
      await page.until(`document.getElementById("launcher").hidden && !document.getElementById("ctx-dialog").hidden`, "the editor from the launcher");
      expect(await page.eval<string[]>(`[...document.querySelectorAll("#cx-list .tags-row .s-tag")].map((n) => n.textContent)`)).toEqual(["bug"]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("ctx-dialog").hidden`, "the editor closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "session-tags (Stage 3.8h): 390 px — the filter button and the strip fit the drawer; the switch off hides it all",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
      try {
        // (the phone media query too: its change handler closes the drawer, and under load it can land after
        // innerWidth already reads 390 — so the wait opens the drawer again until it stays open)
        await page.until(`innerWidth === 390 && matchMedia("(max-width: 899px)").matches`, "390 px");
        await page.until(`(document.body.classList.contains("drawer-open") || (setDrawer(true), false))`, "the drawer");
        // (still open from the step before, where Clear left it open: the button closes it, then opens it again)
        expect(await page.eval<string | null>(`document.getElementById("tag-filter-btn").getAttribute("aria-expanded")`)).toBe("true");
        await page.eval(`document.getElementById("tag-filter-btn").click()`);
        await page.until(`document.getElementById("tag-filter").hidden`, "the strip closed by the button");
        await page.eval(`document.getElementById("tag-filter-btn").click()`);
        await page.until(visible("#tag-filter"), "the strip");
        const fit = await page.eval<boolean[]>(`(() => { const side = document.getElementById("sidebar"); const s = side.getBoundingClientRect(); return ["tag-filter-btn", "tag-filter", "launch-btn"].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.left >= s.left - 1 && r.right <= Math.min(s.right, innerWidth) + 1 && r.width > 0; }); })()`);
        expect(fit).toEqual([true, true, true]);
        await page.eval(`document.getElementById("tag-filter-btn").click()`);
        await page.until(`document.getElementById("tag-filter").hidden`, "the strip closed");
        await page.eval(`setDrawer(false)`);
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
      }
      expect(await postFromPage(page, "/api/extensions", { id: "session-tags", on: false })).toBe(200);
      await page.until(`!${visible("#tag-filter-btn")} && !document.querySelector("#sessions .s-tags")`, "nothing of it with the switch off");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
