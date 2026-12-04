// A session row's right-click / long-press menu (Stage 4.1f, D194; app.d/session-ctx.js): the session menu at a point
// (app.js placeMenu / openMenu's `at`), Mark unread / read (lib.js readUnread / markUnread, rowStatus's `marked`),
// Copy link, Copy folder path (GET /api/sessions/<id>/folder). The gestures run in the browser: tests/e2e.d/session-ctx.ts.
// Run: bun test tests/session-ctx.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { appSource, cssSource, fnBody, loadLib } from "./helpers/source.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const L = loadLib();
/** A Storage stand-in (key / length / getItem / setItem / removeItem). */
function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, m };
}

describe("unread by hand (lib.js)", () => {
  test("readUnread / markUnread keep piayn.unread.<id>; rowStatus says unread for a marked row unless it works; the counts follow", () => {
    const st = mem({ "piayn.unread.7": "1", "piayn.seen.7": "50", "piayn.unread.": "1", other: "x" });
    const marked = L.readUnread(st);
    expect([...marked]).toEqual(["7"]);
    expect(L.markUnread(st, marked, "9", true)).toBe(true);
    expect(L.markUnread(st, marked, "9", true)).toBe(false);
    expect(st.getItem("piayn.unread.9")).toBe("1");
    const rows = [{ id: "7", endedAt: 40 }, { id: "9" }, { id: "8", busy: true }, { id: "6", endedAt: 40 }];
    const seen = L.readSeen(st);
    expect(rows.map((r) => L.rowStatus(r, seen, 10, marked))).toEqual(["unread", "unread", "busy", "unread"]);
    expect(rows.map((r) => L.rowStatus(r, seen, 10))).toEqual(["", "", "busy", "unread"]); // (no marks: as before)
    expect(L.activityCounts(rows, seen, 10, marked)).toEqual({ working: 1, unread: 3, asking: 0 }); // (asking: Stage 4.1d)
    expect(L.rowStatus({ id: "9", busy: true }, seen, 10, marked)).toBe("busy"); // working wins
    expect(L.markUnread(st, marked, "9", false)).toBe(true);
    expect(st.getItem("piayn.unread.9")).toBeNull();
    // pruneSeen drops a deleted session's hand mark too
    L.markUnread(st, marked, "3", true);
    expect(L.pruneSeen(st, ["7"])).toBe(2); // piayn.unread.3 and the empty-id key
    expect(st.getItem("piayn.unread.7")).toBe("1");
    expect(st.getItem("other")).toBe("x");
    // storage that refuses: the mark is kept in memory
    const bad = { get length() { throw new Error("no"); }, key() { throw new Error("no"); }, getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() { throw new Error("no"); } };
    const m2 = L.readUnread(bad);
    expect(L.markUnread(bad, m2, "1", true)).toBe(true);
    expect(m2.has("1")).toBe(true);
  });
});

describe("the menu at a point (app.js; the row's part: web/features/sidebar/ctx.ts)", () => {
  const app = appSource();
  test("placeMenu: a point is kept on screen by the unscaled size; openMenu(s, btn, at) never toggles; closeMenu forgets the point", () => {
    const body = fnBody(app, "placeMenu");
    expect(body).toContain("const at = m.__at, w = m.offsetWidth, h = m.offsetHeight;");
    expect(body).toContain("m.style.left = `${Math.max(8, Math.min(at.x + w + 8 > innerWidth ? at.x - w : at.x, innerWidth - w - 8))}px`;");
    expect(body).not.toContain("getBoundingClientRect().width");
    expect(fnBody(app, "openMenu")).toContain("if (!at && !m.hidden && m.__btn === btn && !m.__at) { closeMenu(true); return; }");
    expect(fnBody(app, "openMenu")).toContain("m.__at = at || null;");
    expect(fnBody(app, "closeMenu")).toContain("m.__btn = m.__s = m.__at = m.__atBtn = null;");
    // (Stage 7.1b, D378) placed again after a phone's keyboard moved the page: the point moves as its ⋯ did
    expect(body).toContain("m.__atBtn = { x: r.left, y: r.top };");
    expect(fnBody(app, "followMenus")).toContain("m.__at = { x: m.__at.x + r.left - m.__atBtn.x, y: m.__at.y + r.top - m.__atBtn.y };");
  });
  // (Stage 8.5d) the row's handlers (right-click, a long press, the context-menu key) and the menu's entries (Mark
  // unread / read, Copy link, Copy folder path; a session opened loses its mark): web/features/sidebar/ctx.ts, drawn and
  // run in tests/web-sidebar.test.tsx
  test("a row's link keeps the browser's own long-press callout off; the tab's counts pass the hand marks", () => {
    expect(cssSource()).toContain(".s-row a.session{ -webkit-touch-callout:none; -webkit-user-select:none; user-select:none; }");
    expect(app).toContain("activityCounts(knownSessions(), seen, since, marked)");
  });
});

describe("GET /api/sessions/<id>/folder", () => {
  const tmp = tmpHome("piayn-sctx-");
  let s: Srv, c: Client;
  beforeAll(async () => {
    s = await startServer({ home: join(tmp, "srv"), host: "127.0.0.1", seedProject: true });
    c = client(s.base);
  });
  afterAll(async () => { await s?.stop(); });
  test("a session in its project's root: that folder; an unknown session 404; another method is not served", async () => {
    const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const r = await c.get(`/api/sessions/${id}/folder`);
    expect(r.status).toBe(200);
    expect(r.j).toEqual({ path: realpathSync(join(tmp, "srv", "workspace")) });
    expect((await c.get("/api/sessions/99999/folder")).status).toBe(404);
    expect((await c.post(`/api/sessions/${id}/folder`, {})).status).toBe(405);
  });
});
