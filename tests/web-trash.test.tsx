// related: whole-tree web/features/trash/
// The trash (Stage 9.5g3, D449): web/features/trash in happy-dom with a fake api and a stand-in page — its ways in
// (Settings > Projects' card, the launcher), the sheet (groups, days left, Restore, Delete for good and Empty the trash
// asked in it, the trash's own error words), SSE `trash` reading it again, the card's database line. Server side:
// tests/trash.test.ts, tests/purge.test.ts; Chrome: tests/e2e.d/cleanup.ts.
// Run: bun run t tests/web-trash.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";
import { missingKeys, withLocale } from "./helpers/source.ts";
import { names, tsFiles } from "./helpers/ast-names.ts";
import { cssSelectors } from "./helpers/css-rules.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor, render } = W;
const g = globalThis as any;

const page = {
  hooks: [] as [string, number][],
  hookFns: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>][],
  layers: [] as [string, () => void][],
  sse: [] as [string, string, number][],
  sseFns: new Map<string, (ev: { data: unknown }) => unknown>(),
  log: [] as unknown[][],
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.hookFns.set(name, fn); },
  onSse: (event: string, fn: any, o: { stream: string; order: number }) => { page.sse.push([event, o.stream, o.order]); page.sseFns.set(event, fn); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  sheetOpener: () => null,
  focusBack: () => false,
  syncInert: () => {},
  refreshSessions: async () => { page.log.push(["refreshSessions"]); },
  projectById: (id: string) => (id === "p" ? { id: "p", path: "/x/proj", name: "proj" } : undefined),
  leaveSettings: () => page.log.push(["leaveSettings"]),
});
afterAll(() => { setPage(null); });

const slots = await import("../web/core/slots.ts");
const { createElement } = await import("react");
const items = await import("../web/features/trash/items.ts");
const store = await import("../web/features/trash/store.ts");
await act(async () => { await import("../web/features/trash/index.ts"); });
await W.partsKept("layers");
const { trash, openTrash, closeTrash } = store;

const DAY = 86_400_000;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const notes = () => [...document.querySelectorAll("#tr-body .tr-note")].map((p) => p.textContent);
const rows = () => [...document.querySelectorAll("#tr-body .tr-row")].map((r) => (r as HTMLElement).dataset.id);
const it = (id: string, more: Record<string, unknown> = {}) => {
  const at = Date.now() - DAY * 2 - 1000;
  return { id, title: `t${id}`, projectId: "p", at, expiresAt: at + 7 * DAY, state: "trash", restorable: true, ...more };
};
const LIST = { ok: true, days: 7, items: [it("9"), it("10", { by: "9" }), it("11", { by: "10" }), it("5", { archived: true }), it("4", { state: "purging", restorable: false, old: true })] };
const close = () => act(() => closeTrash(false));
const click = (sel: string) => act(async () => { (document.querySelector(sel) as HTMLElement).click(); });

describe("the list's pieces (items.ts)", () => {
  test("groups: a session and those deleted with it (all the way down) under it, in the answer's order; a loop leads its own", () => {
    const gs = items.trashGroups(items.trashItems(LIST));
    expect(gs.map((x) => [x.item.id, x.children.map((c) => c.id)])).toEqual([["9", ["10", "11"]], ["5", []], ["4", []]]);
    const loop = items.trashGroups([it("1", { by: "2" }), it("2", { by: "1" })] as any);
    expect(loop.map((x) => [x.item.id, x.children.map((c) => c.id)]).length).toBeGreaterThan(0);
    expect(loop.flatMap((x) => [x.item.id, ...x.children.map((c) => c.id)]).sort()).toEqual(["1", "2"]);
    expect(items.trashItems({ items: [{ id: 3 }, null, it("7")] }).map((x) => x.id)).toEqual(["7"]);
  });
  test("days left: whole days, 0 for less than one, null once it is not restorable; Empty the trash takes those in the trash", () => {
    const now = 1_000_000_000_000, x: any = { ...it("1"), at: now - DAY * 2.5, expiresAt: now + DAY * 4.5 };
    expect([items.daysLeft(x, now), items.daysLeft({ ...x, expiresAt: now + 3_600_000 }, now), items.daysLeft({ ...x, state: "purging" }, now)]).toEqual([4, 0, null]);
    expect(items.inTrash(items.trashItems(LIST))).toBe(4);
    // (Stage 13.2k) a branch without commits of its own goes too (D601): not "the branch stays"; uncommitted changes named
    withLocale("ko", () => {
      for (const k of ["trash.lead", "trash.askOne", "trash.askAll"]) expect([k, tt(k, { days: 7, count: 1, title: "x" })]).toEqual([k, expect.stringMatching(/커밋하지 않은 변경.*그 브랜치에만 있는 커밋이 있는 브랜치는 남고, 나머지 브랜치는 함께 지워요/)]);
    });
  });
});

describe("the trash (React)", () => {
  test("its ways in and its layer: launcher 96, Settings > Projects' part 36, SSE trash 116 and open 126; the overlay's occasions; the frame (a lazy chunk) hidden", async () => {
    await waitFor(() => expect(document.getElementById("tr-sheet")).not.toBeNull());
    expect(page.hooks.filter(([n]) => n === "launcher")).toEqual([["launcher", 96]]);
    expect(slots.list("settingsProjects").map((c) => c.order)).toEqual([36]);
    expect(page.sse).toEqual([["trash", "both", 116], ["open", "both", 126]]);
    expect(page.overlays).toEqual([["trash", { login: 96, hashchange: 56, "open:overlay": 56, "open:launcher": 66, "open:settings": 66, settings: 76 }]]);
    const box = $("tr-sheet");
    expect([box.className, box.hidden, box.querySelector(".cf-panel")!.getAttribute("aria-labelledby")]).toEqual(["confirm tr-board", true, "tr-title"]);
  });

  test("the launcher's item leaves settings and opens it; the sheet: groups, days left, archived, the old delete; what a restore does not bring back", async () => {
    W.fakeApi({ "/api/trash": LIST });
    let item: any;
    page.hookFns.get("launcher")!({ act: (label: string, icon: string, run: () => void) => { item = { label, icon, run }; } });
    expect([item.label, item.icon]).toEqual([tt("trash.title"), "trash"]);
    await act(async () => item.run());
    expect([trash.getState().open, page.log.some((l) => l[0] === "leaveSettings"), page.layers.map(([k]) => k), app.inert]).toEqual([true, true, ["trash"], true]);
    await waitFor(() => expect(rows()).toEqual(["9", "5", "4"]));
    expect([$("tr-title").textContent, $("tr-lead").textContent, document.querySelector("#tr-sheet .tr-lost")!.textContent]).toEqual([tt("trash.title"), tt("trash.lead", { days: 7 }), tt("trash.lost")]);
    const meta = (id: string) => document.querySelector(`#tr-body .tr-row[data-id="${id}"] .tr-meta`)!.textContent!;
    expect(meta("9").startsWith("proj · ")).toBe(true);
    expect(meta("9").includes(tt("trash.left", { count: 4 }))).toBe(true);
    expect(meta("5").endsWith(tt("trash.archived"))).toBe(true);
    expect(meta("4").includes(tt("trash.old"))).toBe(true);
    expect([...document.querySelectorAll('#tr-body .tr-row[data-id="9"] .tr-kid')].map((k) => k.textContent)).toEqual(["t10", "t11"]);
    expect(document.querySelector('#tr-body .tr-row[data-id="9"] .tr-kids-head')!.textContent).toBe(tt("trash.children", { count: 2 }));
    // the old one: neither Restore nor Delete for good
    expect(document.querySelectorAll('#tr-body .tr-row[data-id="4"] button').length).toBe(0);
    expect(document.querySelector('#tr-body [data-tr-ask="all"]')!.textContent).toBe(tt("trash.purgeAll", { count: 4 }));
    close();
  });

  test("Restore: those deleted with it come back too (said so), the lists refresh, the trash is read again; a refusal in the trash's words", async () => {
    let restored = false;
    W.fakeApi({
      "/api/trash": () => (restored ? { ok: true, days: 7, items: [it("5")] } : LIST),
      "/api/trash/9/restore": () => { restored = true; return { ok: true, restored: ["9", "10", "11"] }; },
      "/api/trash/5/restore": Object.assign(new Error("its project is no longer in the list"), { code: "restore_project_gone" }),
    });
    page.log.length = 0;
    await act(async () => openTrash());
    await waitFor(() => expect(rows()).toEqual(["9", "5", "4"]));
    await click('#tr-body .tr-row[data-id="9"] [data-tr="restore"]');
    await waitFor(() => expect(rows()).toEqual(["5"]));
    expect(notes()[0]).toBe(tt("trash.restoredMore", { title: "t9", count: 2 }));
    expect([page.log.some((l) => l[0] === "refreshSessions"), document.activeElement?.className]).toEqual([true, "tr-note tr-done"]);
    await click('#tr-body .tr-row[data-id="5"] [data-tr="restore"]');
    await waitFor(() => expect(notes()[0]).toBe(tt("trash.failed", { error: tt("trash.err.restore_project_gone") })));
    close();
  });

  test("Delete for good asks in the row (Cancel focused, the other ways wait); Esc goes back (its button focused); yes purges and reads the trash again", async () => {
    let gone = false;
    W.fakeApi({
      // (Stage 13.2k) worktrees that stayed: said in the result, the row and under it, a reason it does not know as failed
      "/api/trash": () => (gone ? { ok: true, days: 7, items: [it("5"), it("9", { state: "purging", restorable: false, worktree: { left: ["in_use"] } }), it("10", { by: "9", state: "purging", restorable: false, worktree: { left: ["nested", "new_one", "project"] } })] } : LIST),
      "/api/trash/9/purge": () => { gone = true; return { ok: true, purged: ["9", "10", "11"], left: ["in_use", "nested"] }; },
    });
    await act(async () => openTrash());
    await waitFor(() => expect(rows()).toEqual(["9", "5", "4"]));
    await click('#tr-body [data-tr-ask="9"]');
    const ask = document.querySelector('#tr-body .tr-row[data-id="9"] .tr-ask')!;
    expect([...ask.querySelectorAll(".tr-note")].map((n) => n.textContent)).toEqual([tt("trash.askOne", { title: "t9" }), tt("trash.askChildren", { count: 2 })]);
    expect([document.activeElement?.id, (document.querySelector('#tr-body [data-tr-ask="all"]') as HTMLButtonElement).disabled]).toEqual(["tr-no", true]);
    await act(async () => { $("tr-sheet").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([document.querySelector("#tr-body .tr-ask"), $("tr-sheet").hidden, (document.activeElement as HTMLElement)?.dataset.trAsk]).toEqual([null, false, "9"]);
    await click('#tr-body [data-tr-ask="9"]');
    await click('#tr-body [data-tr="yes"]');
    await waitFor(() => expect(rows()).toEqual(["5", "9"]));
    const said = (...why: string[]) => tt("trash.wtLeft", { why: why.map((w) => tt(`trash.why.${w}`)).join(", ") });
    expect(notes()[0]).toBe(`${tt("trash.purged", { count: 3 })} ${said("in_use", "nested")}`);
    expect(document.querySelector('#tr-body .tr-row[data-id="9"] .tr-meta')!.textContent!.endsWith(` · ${tt("trash.purging")} · ${said("in_use")}`)).toBe(true);
    expect(document.querySelector('#tr-body .tr-kid[data-id="10"]')!.textContent).toBe(`t10 · ${said("nested", "failed", "project")}`);
    expect(document.querySelector('#tr-body .tr-row[data-id="5"]')!.textContent).not.toContain(tt("trash.why.failed"));
    expect(W.calls.filter((p) => p === "/api/trash/9/purge").length).toBe(1);
    close();
  });

  test("Empty the trash asks at the foot; yes empties it; an empty trash says so", async () => {
    let gone = false;
    W.fakeApi({ "/api/trash": () => (gone ? { ok: true, days: 7, items: [] } : LIST), "/api/trash/purge": () => { gone = true; return { ok: true, purged: ["9", "10", "11", "5"] }; } });
    await act(async () => openTrash());
    await waitFor(() => expect(rows().length).toBe(3));
    await click('#tr-body [data-tr-ask="all"]');
    expect(document.querySelector("#tr-body .tr-foot .tr-ask .tr-note")!.textContent).toBe(tt("trash.askAll", { count: 4 }));
    await click('#tr-body [data-tr="yes"]');
    await waitFor(() => expect(notes()).toEqual([tt("trash.purged", { count: 4 }), tt("trash.none")]));
    close();
  });

  test("SSE trash and a stream's open read it again while it shows (not while closed); a failed list says so", async () => {
    let n = 0;
    W.fakeApi({ "/api/trash": () => { n++; return n === 1 ? LIST : { ok: true, days: 7, items: [it("5")] }; } });
    await act(async () => openTrash());
    await waitFor(() => expect(rows()).toEqual(["9", "5", "4"]));
    await act(async () => { page.sseFns.get("trash")!({ data: JSON.stringify({ id: "9", purging: true }) }); });
    await waitFor(() => expect(rows()).toEqual(["5"]));
    close();
    const before = n;
    await act(async () => { page.sseFns.get("open")!({ data: "" }); });
    expect(n).toBe(before);
    W.fakeApi({ "/api/trash": Object.assign(new Error("boom"), { code: "project_unavailable" }) });
    await act(async () => openTrash());
    await waitFor(() => expect(document.querySelector("#tr-body .tr-error")).not.toBeNull());
    expect(document.querySelector("#tr-body .tr-error")!.textContent).toBe(tt("trash.loadFailed", { error: W.lib.requestErrorText("project_unavailable", "boom") }));
    close();
  });
});

describe("Settings > Projects' card: the trash and the database line", () => {
  const DB = { ok: true, db: { fileBytes: 50 * 1048576, freeBytes: 20 * 1048576, needBytes: 1, large: false }, waiting: 2, failed: false, compactAsked: false, last: { at: Date.now() - 3_600_000, purged: ["1", "2", "3"], kept: ["4"], before: 80 * 1048576, after: 50 * 1048576, compacted: true, synced: true }, backup: { at: Date.now(), kept: true }, autoMax: 1024 ** 3, backupDays: 7 };
  const dbLines = () => [...document.querySelectorAll("#tr-db .tr-db-line")].map((p) => p.textContent);
  async function card() {
    const part = slots.list<{ args: unknown[] }>("settingsProjects")[0]!;
    const view = render(createElement(part.Component, { args: [] }));
    await waitFor(() => expect(document.querySelector("#tr-db .tr-db-line")).not.toBeNull());
    return view;
  }

  test("the count and the button that opens the trash; the size, what waits, the last clean-up, what it kept, the backup; Compact asks for the next start", async () => {
    let asked = false;
    W.fakeApi({ "/api/trash": LIST, "/api/trash/database": () => ({ ...DB, compactAsked: asked }), "/api/trash/database/compact": () => { asked = true; return { ok: true }; } });
    const view = await card();
    try {
      expect([$("tr-card").className, $("tr-card-title").textContent, document.querySelector("#tr-card .tr-count")!.textContent]).toEqual(["card st-card tr-card", tt("trash.cardTitle"), tt("trash.count", { count: 5 })]);
      const L = dbLines();
      expect(L[0]).toBe(tt("trash.dbSize", { size: "50.0 MB", free: "20.0 MB" }));
      expect(L[1]).toBe(tt("trash.dbWaiting", { count: 2 }));
      expect(L[2]!.startsWith(tt("trash.dbLast", { when: W.lib.relTime(DB.last.at), count: 3, before: "80.0 MB", after: "50.0 MB" }))).toBe(true);
      expect(L[2]!.endsWith(tt("trash.dbCompacted"))).toBe(true);
      expect(L[3]).toBe(tt("trash.dbKept", { count: 1 }));
      expect(L.at(-1)).toBe(tt("trash.dbCompactHint"));
      expect([$("tr-retry"), ($("tr-compact") as HTMLButtonElement).disabled]).toEqual([null, false]);
      await act(async () => { $("tr-compact").click(); });
      await waitFor(() => expect(dbLines().at(-1)).toBe(tt("trash.dbCompactAsked")));
      expect(($("tr-compact") as HTMLButtonElement).disabled).toBe(true);
      await act(async () => { $("tr-open").click(); });
      expect(trash.getState().open).toBe(true);
      close();
    } finally { view.unmount(); }
  });

  test("a clean-up that took the server down: Try again (the next start); a skipped one and a large database say why; the trash's change reads it again", async () => {
    let failed = true, n = 0;
    W.fakeApi({
      "/api/trash": () => { n++; return { ok: true, days: 7, items: [] }; },
      "/api/trash/database": () => ({ ...DB, db: { ...DB.db, large: true }, waiting: 0, failed, last: { at: 1, purged: [], kept: [], before: 1, after: 1, skipped: "version", synced: true }, backup: undefined }),
      "/api/trash/database/retry": () => { failed = false; return { ok: true, retried: true }; },
    });
    const view = await card();
    try {
      expect(document.querySelector("#tr-card .tr-count")!.textContent).toBe(tt("trash.none"));
      expect(dbLines()).toEqual([tt("trash.dbSize", { size: "50.0 MB", free: "20.0 MB" }), tt("trash.dbSkipVersion"), tt("trash.dbFailed"), tt("trash.dbLarge", { size: "1.0 GB" })]);
      await act(async () => { $("tr-retry").click(); });
      await waitFor(() => expect($("tr-retry")).toBeNull());
      expect(dbLines()).toContain(tt("trash.dbRetried"));
      const before = n;
      await act(async () => { page.sseFns.get("trash")!({ data: "{}" }); });
      await waitFor(() => expect(n).toBe(before + 1));
    } finally { view.unmount(); }
  });

  test("(Stage 11.6c, RV2 #10) a read the trash's change started, landing after Compact's own read: the newer state stays", async () => {
    const h = { asked: false, hold: false, late: null as null | (() => void) };
    W.fakeApi({
      "/api/trash": LIST,
      "/api/trash/database": () => {
        const at = { ...DB, compactAsked: h.asked };
        if (!h.hold) return at;
        h.hold = false;
        return new Promise((r) => { h.late = () => r(at); });
      },
      "/api/trash/database/compact": () => { h.asked = true; return { ok: true }; },
    });
    const view = await card();
    try {
      h.hold = true;
      await act(async () => { page.sseFns.get("trash")!({ data: "{}" }); });
      await act(async () => { $("tr-compact").click(); });
      await waitFor(() => expect(dbLines().at(-1)).toBe(tt("trash.dbCompactAsked")));
      await act(async () => { h.late!(); });
      expect(dbLines().at(-1)).toBe(tt("trash.dbCompactAsked"));
    } finally { view.unmount(); }
  });
});

describe("its texts", () => {
  // (Stage 11.7d, D585) the feature's code parsed: its string literals and calls (comments never count); its css as the browser reads it
  const n = names(tsFiles("web/features/trash"));
  test("every key in the dictionary of each language; the trash's own error words; no confirmDanger (it would close the sheet); its css", () => {
    const keys = [...n.strings].filter((k) => /^trash\.[\w.]+$/.test(k) && !k.endsWith("."));
    for (const c of ["not_in_trash", "restore_too_late", "restore_parent_deleted", "restore_project_gone"]) keys.push(`trash.err.${c}`);
    expect(keys.length).toBeGreaterThan(30);
    expect(missingKeys(keys)).toEqual([]);
    for (const l of ["ko", "ja", "zh-CN"]) for (const k of keys) expect([l, k, withLocale(l, () => tt(k)) !== withLocale("en", () => tt(k))]).toEqual([l, k, true]);
    expect(n.calls.filter((c) => /(^|\.)confirmDanger$/.test(c))).toEqual([]);
    expect(cssSelectors()).toContain(".tr-pnl");
    withLocale("ko", () => expect(tt("delete.confirm", { title: "x" })).toBe("\"x\" 세션을 삭제할까요? 휴지통으로 가서 7일 동안 복원할 수 있고(설정 > 프로젝트 > 휴지통), 그 뒤 영구 삭제돼요."));
    withLocale("en", () => expect(tt("trash.left", { count: 1 })).toBe("1 day left"));
  });
});
