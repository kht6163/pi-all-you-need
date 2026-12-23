// Line comments on the Changes view's diff, the server half (Stage 9.9g, D479-D480; src/change-comments.ts,
// src/features/change-comments.ts): the session document piayn.change-comments behind GET / POST / DELETE
// /api/sessions/<id>/comments[/<cid>] — add, edit, delete, mark sent (idempotent), clear; the checks (400 bad_comment,
// 409 comment_masked, comments_full, comment_sent, 404 comment_gone); the caps (100 unsent, 200 in all: the oldest sent
// go first); the session state carries the counts only; a fork starts empty; a deleted session's comments go with it;
// a restart keeps them. Sending is not the server's: the page sends one ordinary message (POST /messages) and then marks.
// STUB server (PIAYN_STUB=1) on 127.0.0.1, a temp PIAYN_HOME. Run: bun run t tests/change-comments.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { addComment, editComment } from "../src/change-comments.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, stateOf, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-change-comments-");
const home = join(tmp, "home");
// a GitHub token shape: the display mask changes it
const TOKEN = `ghp_${"A1b2C3d4E5f6".repeat(3)}`;
let s: Srv, c: Client;
beforeAll(async () => { s = await startServer({ home, seedProject: true }); c = client(s.base); }, 40_000);
afterAll(async () => { await s?.stop(); });

const at = (id: string, sub = "") => `/api/sessions/${id}/comments${sub ? `/${sub}` : ""}`;
const one = (o: Record<string, unknown> = {}) => ({ action: "add", path: "src/login.tsx", side: "new", line: 21, quote: "  resolver: zodResolver(loginSchema),", text: "check both fields with refine", ...o });
const add = (id: string, o: Record<string, unknown> = {}) => c.post(at(id), one(o));
const list = async (id: string) => (await c.get(at(id))).j;

describe("/api/sessions/<id>/comments", () => {
  test("add, list, edit, delete: the item's shape, rev counts every change, the session state has the counts only", async () => {
    const id = await newSession(c);
    expect((await c.get(at(id))).j).toEqual({ items: [], rev: 0 });
    expect((await stateOf(c, id)).changeComments).toBeUndefined();
    const a = await add(id, { text: "first\r\nsecond line" });
    expect(a.status).toBe(201);
    expect(a.j.rev).toBe(1);
    const item = a.j.item;
    expect(item).toEqual({ id: 1, path: "src/login.tsx", side: "new", line: 21, quote: "  resolver: zodResolver(loginSchema),", text: "first\nsecond line", createdAt: item.createdAt });
    expect(typeof item.createdAt).toBe("number");
    const b = await add(id, { path: "src/new.ts", from: "src/old.ts", side: "old", line: 3, quote: "" });
    expect([b.status, b.j.item.id, b.j.item.from, b.j.item.side, b.j.rev]).toEqual([201, 2, "src/old.ts", "old", 2]);
    expect((await list(id)).items.map((x: any) => x.id)).toEqual([1, 2]);
    // the state: counts and rev, never the text
    const st = await pollState(c, id, (x) => x.changeComments?.rev === 2 && x.changeComments);
    expect(st).toEqual({ unsent: 2, sent: 0, rev: 2 });
    // edit
    const e = await c.post(at(id, "1"), { text: "  changed  " });
    expect(e.status).toBe(200);
    expect(e.j.item).toMatchObject({ id: 1, text: "  changed  " });
    expect(typeof e.j.item.editedAt).toBe("number");
    expect(e.j.rev).toBe(3);
    expect((await c.post(at(id, "9"), { text: "x" })).j.code).toBe("comment_gone");
    // delete
    expect((await c.del(at(id, "2"))).j).toEqual({ ok: true, rev: 4 });
    const gone = await c.del(at(id, "2"));
    expect([gone.status, gone.j.code]).toEqual([404, "comment_gone"]);
    expect((await list(id)).items.map((x: any) => x.id)).toEqual([1]);
    // ids are never given again
    expect((await add(id)).j.item.id).toBe(3);
  }, 30_000);

  test("checks: 400 bad_comment for a bad path, side, line, quote or text; 409 comment_masked; the answers masked", async () => {
    await maskingOn(s);
    const id = await newSession(c);
    const bad = [
      { path: "" }, { path: "/etc/passwd" }, { path: "a/../b" }, { path: "../b" }, { path: "a/.." }, { path: ".piayn/x" }, { path: "a/.piayn/x" },
      { path: "a\u0000b" }, { path: "a\nb" }, { path: "x".repeat(4097) }, { path: 7 }, { from: "" }, { from: "../x" },
      { side: "both" }, { side: undefined }, { line: 0 }, { line: 1.5 }, { line: 10_000_001 }, { line: "3" },
      { quote: "q".repeat(1001) }, { quote: "a\nb" }, { quote: 3 },
      { text: "" }, { text: "   \n " }, { text: "a\u0000b" }, { text: "bell\u0007" }, { text: "😀".repeat(4001) }, { text: 5 },
    ];
    for (const o of bad) {
      const r = await add(id, o);
      expect([JSON.stringify(o).slice(0, 60), r.status, r.j.code]).toEqual([JSON.stringify(o).slice(0, 60), 400, "bad_comment"]);
    }
    for (const body of [{ action: "nope" }, [1], { action: "sent", ids: [], requestId: "r" }, { action: "sent", ids: [0], requestId: "r" }, { action: "sent", ids: [1] }, { action: "clear", which: "some" }]) {
      const r = await c.post(at(id), body);
      expect([r.status, r.j.code]).toEqual([400, "bad_comment"]);
    }
    expect((await c.post(at(id, "1"), { text: "" })).j.code).toBe("bad_comment");
    // the edges pass: 4096 characters of path, 1000 of quote, 4000 code points of text (tabs and new lines kept)
    expect((await add(id, { path: "p".repeat(4096), quote: "q".repeat(1000), text: `${"😀".repeat(3998)}\t\n` })).status).toBe(201);
    // a path, a from or a text the display mask changes: refused (nothing is kept); a quote is kept as it is shown
    for (const o of [{ path: `keys/${TOKEN}.txt` }, { from: `keys/${TOKEN}.txt` }, { text: `use ${TOKEN}` }]) {
      const r = await add(id, o);
      expect([r.status, r.j.code]).toEqual([409, "comment_masked"]);
      expect(JSON.stringify(r.j)).not.toContain(TOKEN);
    }
    const q = await add(id, { quote: `const t = "${TOKEN}";` });
    expect(q.status).toBe(201);
    expect(JSON.stringify(q.j)).not.toContain(TOKEN);
    expect(JSON.stringify(await list(id))).not.toContain(TOKEN);
    expect((await c.post(at(id, String(q.j.item.id)), { text: TOKEN })).j.code).toBe("comment_masked");
    // a body past the cap; a sub on a GET; an unknown session
    expect((await c.post(at(id), JSON.stringify({ ...one(), pad: "x".repeat(40 * 1024) }))).status).toBe(413);
    expect((await c.get(at(id, "x"))).status).toBe(404);
    expect((await c.get(at("99999"))).status).toBe(404);
    expect(s.log()).not.toContain(TOKEN);
  }, 30_000);

  test("sent: marks once (idempotent, its request id kept), a sent one cannot be edited, clear sent / all", async () => {
    const id = await newSession(c);
    for (let i = 0; i < 3; i++) await add(id, { line: i + 1 });
    const m = await c.post(at(id), { action: "sent", ids: [1, 2, 77], requestId: "cm-abc" });
    expect(m.status).toBe(200);
    expect(m.j).toEqual({ rev: 4, marked: 2 });
    const again = await c.post(at(id), { action: "sent", ids: [1, 2], requestId: "cm-other" });
    expect(again.j).toEqual({ rev: 4, marked: 0 });
    const items = (await list(id)).items;
    expect(items.map((x: any) => x.sent?.requestId ?? null)).toEqual(["cm-abc", "cm-abc", null]);
    expect(typeof items[0].sent.at).toBe("number");
    const st = await pollState(c, id, (x) => x.changeComments?.rev === 4 && x.changeComments);
    expect(st).toEqual({ unsent: 1, sent: 2, rev: 4 });
    const e = await c.post(at(id, "1"), { text: "late" });
    expect([e.status, e.j.code]).toEqual([409, "comment_sent"]);
    // a sent one may be deleted
    expect((await c.del(at(id, "1"))).j.ok).toBe(true);
    expect((await c.post(at(id), { action: "clear", which: "sent" })).j).toEqual({ rev: 6, removed: 1 });
    expect((await list(id)).items.map((x: any) => x.id)).toEqual([3]);
    expect((await c.post(at(id), { action: "clear", which: "all" })).j).toEqual({ rev: 7, removed: 1 });
    expect(await list(id)).toEqual({ items: [], rev: 7 });
    // none left: the state's key goes
    await pollState(c, id, (x) => x.changeComments === undefined || undefined);
  }, 30_000);

  test("caps: 100 unsent (409 comments_full {max}); 200 in all, the oldest sent dropped first", async () => {
    const id = await newSession(c);
    for (let i = 0; i < 100; i++) expect((await add(id, { line: i + 1 })).status).toBe(201);
    const full = await add(id);
    expect([full.status, full.j.code, full.j.params]).toEqual([409, "comments_full", { max: 100 }]);
    // send them all, then 100 more: 200 in all
    expect((await c.post(at(id), { action: "sent", ids: Array.from({ length: 100 }, (_, i) => i + 1), requestId: "r1" })).j.marked).toBe(100);
    for (let i = 0; i < 100; i++) expect((await add(id, { line: 1000 + i })).status).toBe(201);
    let items = (await list(id)).items;
    expect(items.length).toBe(200);
    // one more unsent is past the unsent cap; send one and add: the oldest sent (id 1) goes
    expect((await add(id)).j.code).toBe("comments_full");
    expect((await c.post(at(id), { action: "sent", ids: [150], requestId: "r2" })).j.marked).toBe(1);
    const n = await add(id, { line: 5 });
    expect([n.status, n.j.item.id]).toEqual([201, 201]);
    items = (await list(id)).items;
    expect(items.length).toBe(200);
    expect(items[0].id).toBe(2);
    expect(items.some((x: any) => x.id === 150)).toBe(true);
  }, 60_000);

  test("SR2 S4: a quote takes tabs and CR, no other control character (C0, DEL, C1), no bidi or zero-width character", async () => {
    const id = await newSession(c);
    for (const q of ["esc \u001b[31m", "del \u007f", "c1 \u0085", "bidi \u202e", "iso \u2066x\u2069", "lrm \u200e", "alm \u061c", "zw \u200b", "zwj \u200d", "wj \u2060", "bom \ufeff"]) {
      const r = await add(id, { quote: q });
      expect([JSON.stringify(q), r.status, r.j.code]).toEqual([JSON.stringify(q), 400, "bad_comment"]);
    }
    const ok = await add(id, { quote: "\tcrlf line\r" });
    expect([ok.status, ok.j.item?.quote]).toEqual([201, "\tcrlf line\r"]);
  }, 30_000);

  test("SR2 S3: the document is 1 MiB at most (413 comments_too_large {max}); an edit that would pass it too", async () => {
    const id = await newSession(c);
    // each about 28 KB as stored: two 4096-character paths, a 1000 code point quote and a 4000 code point text of 4-byte characters
    const big = { path: "p".repeat(4096), from: "f".repeat(4096), quote: "😀".repeat(1000), text: "😀".repeat(4000) };
    let made = 0, last: any;
    for (let i = 0; i < 60; i++) { last = await add(id, { ...big, line: i + 1 }); if (last.status !== 201) break; made++; }
    expect([last.status, last.j.code, last.j.params]).toEqual([413, "comments_too_large", { max: 1024 * 1024 }]);
    expect(made).toBeGreaterThan(30);
    expect(made).toBeLessThan(40);
    expect((await list(id)).items.length).toBe(made);
    // the pure edit: past the cap refused, nothing changed
    const doc: any = { items: [], next: 1, rev: 0 };
    addComment(doc, { path: "a", side: "new", line: 1, quote: "", text: "x" }, 1);
    addComment(doc, { path: "b", side: "new", line: 1, quote: "", text: "y".repeat(1024 * 1024 - 400) }, 1);
    expect(editComment(doc, 1, "z".repeat(500), 2)).toMatchObject({ status: 413, code: "comments_too_large" });
    expect([doc.items[0].text, doc.rev]).toEqual(["x", 2]);
    expect(editComment(doc, 1, "z", 2)).toMatchObject({ rev: 3 });
  }, 60_000);

  test("SR2 O6: edit and delete take the rev they saw (body rev, ?rev=): another one is 409 comment_stale {rev}; none: as before", async () => {
    const id = await newSession(c);
    await add(id);
    await add(id, { line: 2 });
    const stale = await c.post(at(id, "1"), { text: "mine", rev: 1 });
    expect([stale.status, stale.j.code, stale.j.params]).toEqual([409, "comment_stale", { rev: 2 }]);
    expect((await list(id)).items[0].text).toBe("check both fields with refine");
    const ok = await c.post(at(id, "1"), { text: "mine", rev: 2 });
    expect([ok.status, ok.j.rev]).toEqual([200, 3]);
    for (const rev of ["2", -1, 1.5]) expect((await c.post(at(id, "1"), { text: "x", rev })).j.code).toBe("bad_comment");
    const del = await c.del(`${at(id, "2")}?rev=2`);
    expect([del.status, del.j.code, del.j.params]).toEqual([409, "comment_stale", { rev: 3 }]);
    expect((await c.del(`${at(id, "2")}?rev=x`)).j.code).toBe("bad_comment");
    // the page's form: a JSON body {rev} (it wins over ?rev=)
    const delBody = (rev: unknown) => c.call(at(id, "2"), { method: "DELETE", headers: { origin: s.base, "content-type": "application/json" }, body: JSON.stringify({ rev }) });
    const bodyStale = await delBody(1);
    expect([bodyStale.status, bodyStale.j.code]).toEqual([409, "comment_stale"]);
    expect((await delBody("3")).j.code).toBe("bad_comment");
    expect((await delBody(3)).j).toEqual({ ok: true, rev: 4 });
    // ?rev= that matches: on to the delete (no such comment)
    expect((await c.del(`${at(id, "9")}?rev=4`)).j.code).toBe("comment_gone");
    // no rev: as before (the last one wins)
    expect((await c.post(at(id, "1"), { text: "again" })).status).toBe(200);
  }, 30_000);

  test("a working session takes comments too (no git, no session lock)", async () => {
    const id = await newSession(c);
    const g = gate(tmp, "busy");
    expect((await c.post(`/api/sessions/${id}/messages`, { text: g.hold })).status).toBe(202);
    await pollState(c, id, (x) => x.busy || undefined);
    expect((await add(id)).status).toBe(201);
    expect((await c.post(at(id), { action: "sent", ids: [1], requestId: "r" })).j.marked).toBe(1);
    expect((await stateOf(c, id)).busy).toBe(true);
    g.open();
    await pollState(c, id, (x) => !x.busy || undefined);
  }, 30_000);

  test("a fork starts empty; a deleted session's comments go; a restart keeps them", async () => {
    const id = await newSession(c);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "hello" })).status).toBe(202);
    const st = await pollState(c, id, (x) => !x.busy && x.items?.find((i: any) => i.type === "assistant" && i.forkable));
    await add(id);
    await add(id, { line: 22 });
    const f = await c.post(`/api/sessions/${id}/fork`, { entryId: st.entryId });
    expect(f.status).toBe(201);
    const fid = String(f.j.id);
    expect(await list(fid)).toEqual({ items: [], rev: 0 });
    expect((await stateOf(c, fid)).changeComments).toBeUndefined();
    // the source keeps its own
    expect((await list(id)).items.length).toBe(2);
    // a restart keeps them
    await s.stop();
    s = await startServer({ home, seedProject: true });
    c = client(s.base);
    const kept = await list(id);
    expect([kept.items.map((x: any) => x.line), kept.rev]).toEqual([[21, 22], 2]);
    expect((await stateOf(c, id)).changeComments).toEqual({ unsent: 2, sent: 0, rev: 2 });
    // deleted: the route is gone with the session (its rows go with the session's at the purge, src/purge.ts)
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.get(at(id))).status).toBe(404);
    expect((await add(id)).status).toBe(404);
  }, 60_000);
});
