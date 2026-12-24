// Stage 10.0b (D469): the home. With no session open the empty view (data-view "empty", the title "New session") draws
// the home: a session waiting on an Ask card is its question card in "Needs you", answered there (a pick, Send answer:
// the same POST /ask as the dock); its run then ends unseen and it moves to "Finished" with the unread dot; its title
// opens it. The screen's filled buttons: the card's Send answer at most (the composer's ↑ is quiet while empty). The
// step opens the asker again at the end (a session is open after it, as before it). Its second step: the composer row's
// project and environment (F25, Q10). (Stage 10.6ak, macOS run 48050032720) Both leave the session for the home only
// once no list refresh is on their way (listsLanded): one landing later opens the newest session again (the question's
// send started one; on the loaded runner the home never showed, 37.5 s). (Stage 10.6at) The app keeps the home from such a
// refresh since (web/core/page/sessions.ts leftFor): the third step pins it without listsLanded.
// (Stage 10.8i, D536, P-a) The fourth step: a held run's Running row says its newest ended step under its line (Ran
// …, 2 failed in red), from GET /api/running asked while the home shows a running row; the gate opens, it leaves Running.
import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gate } from "../helpers/gate.ts";
import { dropHomeWords, E2E_SLOW, freshSession, laterSession, leave, listRequests, listsLanded, newSession, postFromPage, serverSteps, setValue, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";
import { holdRequests, type Hold } from "../helpers/browser.ts";

const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: [{ header: "Scope", question: "Home: how far should it go?", options: [{ label: "Small" }, { label: "Big" }] }] })}`;
const FILLED = `(() => { const probe = document.createElement("i"); probe.style.background = "var(--primary)"; document.body.append(probe); const pc = getComputedStyle(probe).backgroundColor; probe.remove();
  return [...document.querySelectorAll("button:not([disabled])")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(b).backgroundColor === pc; }).map((b) => b.className); })()`;

export default [
  {
    name: "home (Stage 10.0b): with no session open, a question waits as its card and is answered there; then Finished with the dot; its title opens it",
    timeout: 45_000,
    async run(ctx) {
      const { page } = ctx;
      const asker = await freshSession(ctx);
      const net = await listRequests(page); // (the module's entry first, README rule 2: the sent question's refresh is the one)
      try {
        await submit(page, ASK);
        await page.until(`document.querySelector("#ask-dock .ask-card")`, "the card shows in the session", 15_000);
        await listsLanded(page, net);
      } finally { await net.stop(); }
      const CARD = `document.querySelector('#home .hm-ask[data-for="${asker}"] .ask-card')`;
      try {
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(`document.documentElement.dataset.view === "empty" && ${CARD}`, "the home with the question's card", 15_000);
        expect(await page.eval<unknown[]>(`[document.getElementById("title").textContent, document.querySelector("#new span").textContent, ${CARD}.querySelector(".ask-title").textContent,
          document.querySelector("#hm-needs .hm-h span").textContent, getComputedStyle(document.querySelector(".view-empty")).display !== "none"]`))
          .toEqual([await tr(page, "session.new"), await tr(page, "session.new"), await page.eval<string>(`document.querySelector('#sessions .s-row[data-id="${asker}"] .session').dataset.title`), await tr(page, "home.needs"), true]);
        // the filled one: Send answer (a pick first), the composer's ↑ quiet
        await page.eval(`${CARD}.querySelector('.ask-opt[data-label="Big"]').click()`);
        await page.until(`!${CARD}.querySelector(".ask-send").disabled`, "Send answer ready");
        expect(await page.eval<string[]>(FILLED)).toEqual([expect.stringContaining("ask-send")] as never);
        await page.eval(`${CARD}.querySelector(".ask-send").click()`);
        const DONE = `document.querySelector('#hm-finished .hm-row[data-id="${asker}"]')`;
        await page.until(`${DONE} && ${DONE}.querySelector(".unread") && !document.querySelector('#hm-needs [data-for="${asker}"], #hm-needs [data-id="${asker}"]')`, "answered: Finished, unread", 20_000);
        await page.eval(`${DONE}.querySelector(".hm-t").click()`);
        await page.until(`location.hash.slice(1) === ${JSON.stringify(asker)} && document.documentElement.dataset.view === "chat"`, "its title opens it");
      } finally {
        if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(asker)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(asker)})`);
      }
    },
  },
  {
    name: "home (Stage 10.0b, F25, Q10): the composer's row has the project and the environment before the model chip; each a menu above it, Esc gives the focus back; New worktree for this tab's next session there only (Stage 10.3d: no project-menu option)",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const net = await listRequests(page);
      let sid = "";
      try {
        sid = await laterSession(ctx);
        await listsLanded(page, net);
      } finally { await net.stop(); }
      try {
        expect(await page.eval<boolean>(`!document.getElementById("hm-proj") && !document.getElementById("hm-env")`)).toBe(true); // (a session open: none)
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(`document.documentElement.dataset.view === "empty" && document.getElementById("hm-env") && document.getElementById("hm-proj")`, "the row's two buttons", 15_000);
        // in the row: +, the project, the environment, the model chip, (Stage 13.0f, D668) the thinking chip (the stub's model given levels)
        const LEVELS = `(__piayn.modelRows = (window.__e2eRows ??= __piayn.modelRows || []).map((m) => ({ ...m, name: "Claude Opus 5.5", reasoning: true, thinkingLevels: ["off", "medium", "xhigh"] })), __piayn.modelsAt = Date.now(), __piayn.renderChip(), __piayn.modelsLoading === null && !!document.getElementById("think-chip"))`;
        await page.until(LEVELS, "the thinking chip at the home");
        const ROW_IDS = `[...document.querySelectorAll("#form .composer-row :is(#attach, #hm-proj, #hm-env, #model-chip, #think-chip)")]`;
        expect(await page.eval<string[]>(`${ROW_IDS}.map((n) => n.id)`)).toEqual(["attach", "hm-proj", "hm-env", "model-chip", "think-chip"]);
        // a phone: all of them inside the row, none over another, the level uncut
        try {
          await viewport(page, { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
          await page.until(LEVELS, "the thinking chip at 390 px");
          expect(await page.eval<any>(`(() => {
            const row = document.querySelector("#form .composer-row"), rb = row.getBoundingClientRect(), tc = document.getElementById("think-chip");
            const rs = [...${ROW_IDS}, document.getElementById("send")].map((n) => n.getBoundingClientRect());
            return [rs.every((r) => r.left >= rb.left - 0.5 && r.right <= rb.right + 0.5), rs.every((r, i) => !i || r.left >= rs[i - 1].right - 0.5), rs.every((r) => r.width >= 44), tc.scrollWidth <= tc.clientWidth, document.scrollingElement.scrollWidth - innerWidth];
          })()`)).toEqual([true, true, true, true, 0]);
        } finally { await viewport(page, null); }
        await page.eval(`document.getElementById("hm-env").click()`);
        await page.until(`!document.getElementById("hm-env-menu").hidden && document.activeElement && document.activeElement.closest("#hm-env-menu")`, "the environment's menu, focused");
        expect(await page.eval<boolean>(`document.getElementById("hm-env-menu").getBoundingClientRect().bottom <= document.getElementById("hm-env").getBoundingClientRect().top`)).toBe(true);
        await page.eval(`document.querySelector('#hm-env-menu [data-key="worktree"]').click()`);
        await page.until(`__piayn.homeEnv && __piayn.homeEnv.env === "worktree" && document.getElementById("hm-env").textContent === PiaynI18n.t("home.envWorktree") && document.activeElement === document.getElementById("hm-env")`, "New worktree, the focus back");
        expect(await page.eval<boolean>(`localStorage.getItem("piayn.ownWorktree") === null`)).toBe(true);
        // the sidebar's project menu has no worktree option any more (each project's setting); (Stage 10.3e) its
        // "New worktree session…" is an action that opens the sheet
        await page.eval(`document.getElementById("new-pick").click()`);
        await page.until(`!document.getElementById("project-menu").hidden && !document.querySelector('#project-menu [role="menuitemcheckbox"]') && !!document.querySelector('#project-menu [role="menuitem"][data-act="worktree-new"]')`, "the project menu, no option; New worktree session…");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("project-menu").hidden`, "the project menu closed");
        await page.eval(`document.getElementById("hm-proj").click()`);
        await page.until(`!document.getElementById("hm-proj-menu").hidden && document.querySelectorAll('#hm-proj-menu [aria-checked="true"]').length === 1`, "the projects, the target checked");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("hm-proj-menu").hidden && document.activeElement === document.getElementById("hm-proj")`, "Esc: closed, the focus back");
      } finally {
        await page.eval(`(__piayn.homeEnv = null, (() => { if (window.__e2eRows) __piayn.modelRows = window.__e2eRows; delete window.__e2eRows; __piayn.modelsAt = 0; __piayn.renderChip(); })(), true)`);
        if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(sid)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(sid)})`);
      }
    },
  },
  {
    // (Stage 10.6at) the app's side of 10.6ak: no listsLanded here. A refresh held on its way while the session is left for
    // the home, let go after: the home stays (before: the newest session opened again); one started at the home too.
    name: "home (Stage 10.6at): a list refresh landing after the session was left for the home, and one started there, keep the home",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      let hold: Hold | null = null;
      const home = `document.documentElement.dataset.view === "empty" && __piayn.current == null && !!document.getElementById("home")`;
      const landed = async () => {
        await page.until(`__piayn.listOrder.taken === __piayn.listOrder.asked`, "the list's newest answer taken");
        await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))`);
      };
      try {
        hold = await holdRequests(page, "*/api/sessions");
        await page.eval(`(__piayn.refreshSessions().catch(() => {}), true)`);
        await hold.paused(1, 15_000 * E2E_SLOW);
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(home, "the home", 15_000);
        await hold.release();
        hold = null;
        await landed();
        expect(await page.eval<unknown[]>(`[document.documentElement.dataset.view, __piayn.current, location.hash]`)).toEqual(["empty", null, ""]);
        await page.eval(`__piayn.refreshSessions().then(() => true)`);
        await landed();
        expect(await page.eval<boolean>(home)).toBe(true);
      } finally {
        if (hold) await hold.release().catch(() => {});
        if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(sid)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(sid)})`);
      }
    },
  },
  {
    name: "home (Stage 10.8i, D536, P-a): a running row's newest ended step under its line, a failure in red; off Running once it ends",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const tmp = mkdtempSync(join(tmpdir(), "piayn-e2e-hsteps-"));
      const g = gate(tmp, "home-steps");
      const sid = await laterSession(ctx);
      try {
        const calls = [["bash", { command: "printf ' 12 pass\\n 2 fail\\n'; exit 1" }], ["bash", { command: g.cmd }]];
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: `STUB_CALLS:${JSON.stringify(calls)}` })).toBe(202);
        // (Stage 11.5e) the server has the ended steps before the view shows: its first ask has them (serverSteps)
        await poll("the server's steps", () => serverSteps(page, sid), { ok: (v) => v === "fail,run", ms: 20_000 * E2E_SLOW, every: 50 });
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        const STEP = `document.querySelector('#hm-running .hm-row[data-id="${sid}"] .hm-step')`;
        await page.until(`document.documentElement.dataset.view === "empty" && ${STEP} && ${STEP}.dataset.s === "fail"`, "the running row's newest ended step", 20_000);
        const look = await page.eval<any>(`(() => {
          const s = ${STEP}, r = s.querySelector(".hm-sr"), row = s.closest(".hm-row").getBoundingClientRect(), b = s.getBoundingClientRect();
          const probe = document.createElement("i"); probe.style.color = "var(--danger)"; document.body.append(probe); const danger = getComputedStyle(probe).color; probe.remove();
          return { verb: s.querySelector(".hm-sv").textContent, target: s.querySelector(".hm-so").textContent, result: r.textContent, red: getComputedStyle(r).color === danger, inside: b.right <= row.right + 0.5 && b.top >= row.top };
        })()`);
        expect(look).toEqual({ verb: "bash", target: "printf ' 12 pass\\n 2 fail\\n'; exit 1", result: await tr(page, "board.r.fail", { count: 2 }), red: true, inside: true });
        g.open();
        await page.until(`!document.querySelector('#hm-running .hm-row[data-id="${sid}"]')`, "the run ended: off Running", 20_000);
      } finally {
        g.open();
        rmSync(tmp, { recursive: true, force: true });
        if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(sid)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(sid)})`);
      }
    },
  },
  {
    // (Stage 13.1q) the words' whole way in a real browser: a real paste event, a row's click, New session's click.
    name: "home (Stage 13.1q): words and a long paste written at the home wait when a session with its own draft is opened (a notice says so), and come into the next New session; the one after is empty",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const a = await laterSession(ctx), made: string[] = [];
      const BOX = `document.getElementById("text").value`, stored = (k: string) => `localStorage.getItem(${JSON.stringify(k)})`;
      try {
        await page.eval(setValue("#text", "A's own"));
        await page.until(`${stored(`piayn.draft.${a}`)} === "A's own"`, "A's draft stored");
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(`document.documentElement.dataset.view === "empty"`, "the home", 15_000);
        await page.eval(setValue("#text", "home words "));
        await page.eval(`(() => { const t = document.getElementById("text"), d = new DataTransfer(); t.focus(); t.setSelectionRange(t.value.length, t.value.length);
          d.setData("text/plain", Array.from({ length: 300 }, (_, i) => "line " + i).join("\\n")); t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
        const words = await page.eval<string>(BOX);
        expect(words).toMatch(/^home words \[Pasted #1: 300 /);
        await page.until(`${stored("piayn.draft.new")} === ${JSON.stringify(words)}`, "the home's words stored");
        await page.eval(`document.querySelector('#sessions .s-row[data-id="${a}"] .session').click()`);
        await page.until(`__piayn.current === ${JSON.stringify(a)} && ${BOX} === "A's own"`, "A with its own draft");
        const says = JSON.stringify(await tr(page, "composer.draftKept"));
        expect(await page.eval<boolean>(`document.getElementById("notice").textContent.includes(${says})`)).toBe(true);
        made.push(await newSession(ctx));
        expect(await page.eval<unknown[]>(`[${BOX}, JSON.parse(${stored(`piayn.pastes.${made[0]}`)})[1].split("\\n").length, ${stored("piayn.draft.new")}, ${stored(`piayn.draft.${a}`)}, document.getElementById("notice").textContent.includes(${says})]`))
          .toEqual([words, 300, null, "A's own", false]);
        made.push(await newSession(ctx));
        expect(await page.eval<string>(BOX)).toBe("");
      } finally {
        // (the drafts of the step's sessions go: the open one's box is empty)
        await dropHomeWords(ctx);
        await page.eval(`(() => { for (const id of ${JSON.stringify([a, ...made])}) for (const k of ["draft", "pastes"]) localStorage.removeItem("piayn." + k + "." + id); })()`);
        if (await page.eval<boolean>(`__piayn.current == null`)) await page.eval(`__piayn.openSession(${JSON.stringify(a)})`);
      }
    },
  },
  {
    // (Stage 13.2m, 13.3f) real tabs of the one browser: its own sessionStorage and "storage" events (a fake one: the
    // composer's tests). Each is a target of the page's DevTools connection; the page itself is the first tab.
    name: "home (Stage 13.3f): three tabs with their own words at the home have them again after a reload; words a tab's New session took leave the other tab that showed them (a notice says so), and the same words typed in a third stay",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      type Tab = { eval: (x: string) => Promise<any> };
      const a = await laterSession(ctx), made: string[] = [], opened: { targetId: string; tab?: Tab }[] = [];
      const BOX = `document.getElementById("text").value`, HOME = `document.documentElement.dataset.view === "empty"`;
      const until = (t: Tab, x: string, what: string) => poll(what, () => t.eval(`!!(${x})`).catch(() => false), { ok: (v) => v === true, ms: 15_000 * E2E_SLOW, every: 30 });
      const goHome = async (t: Tab) => {
        await until(t, `window.__piayn && __piayn.current`, "the tab's session open"); // (a load opens the newest one)
        await t.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await until(t, HOME, "the tab's home");
      };
      /** Another tab, at its home. */
      const newTab = async (): Promise<Tab> => {
        const { targetId } = await page.send("Target.createTarget", { url: ctx.fragSrv.base });
        const o: (typeof opened)[number] = { targetId };
        opened.push(o);
        const { sessionId } = await page.send("Target.attachToTarget", { targetId, flatten: true });
        const t = { eval: async (x: string) => (await page.send("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true }, sessionId)).result.value };
        o.tab = t;
        await goHome(t);
        return t;
      };
      const type = async (t: Tab, v: string) => { await t.eval(setValue("#text", v)); await until(t, `sessionStorage.getItem("piayn.draft.new") === ${JSON.stringify(v)}`, "the tab's words stored"); };
      const reload = async (t: Tab) => {
        await t.eval(`window.__old = true; setTimeout(() => location.reload()); 0`);
        await until(t, `!window.__old && window.__piayn`, "the tab loaded again");
        await goHome(t);
      };
      try {
        await goHome(page);
        const b = await newTab(), c = await newTab();
        const tabs: [Tab, string][] = [[page, "first tab"], [b, "second tab"], [c, "third tab"]];
        for (const [t, v] of tabs) await type(t, v);
        for (const [t] of tabs) { if (t === page) { await leave(page); await goHome(page); } else await reload(t); }
        expect(await Promise.all(tabs.map(([t]) => t.eval(BOX)))).toEqual(tabs.map(([, v]) => v));
        // the third types what the first has; a new tab shows the browser's (the first's, stored last) and takes them
        await type(c, "taken there");
        await type(page, "taken there");
        const d = await newTab();
        expect(await d.eval(BOX)).toBe("taken there");
        await d.eval(`document.getElementById("new").click()`);
        await until(d, `__piayn.current && ${BOX} === "taken there"`, "the words in the new tab's session");
        made.push(await d.eval(`__piayn.current`));
        await page.until(`${BOX} === "" && document.getElementById("notice").textContent.includes(${JSON.stringify(await tr(page, "composer.draftMoved"))})`, "the words gone from the first tab, the notice");
        expect(await Promise.all([b, c].map((t) => t.eval(BOX)))).toEqual(["second tab", "taken there"]);
      } finally {
        // (a tab stores what it holds as it closes: emptied first)
        for (const { targetId, tab } of opened) {
          if (tab) await tab.eval(setValue("#text", "")).then(() => until(tab, `!sessionStorage.getItem("piayn.draft.new")`, "the tab's words gone")).catch(() => {});
          await page.send("Target.closeTarget", { targetId }).catch(() => {});
        }
        await page.send("Page.bringToFront");
        await dropHomeWords(ctx);
        await page.eval(`(() => { for (const id of ${JSON.stringify([a, ...made])}) for (const k of ["draft", "pastes"]) localStorage.removeItem("piayn." + k + "." + id); })()`);
        if (await page.eval<boolean>(`__piayn.current == null`)) await page.eval(`__piayn.openSession(${JSON.stringify(a)})`);
      }
    },
  },
] satisfies E2EStep[];
