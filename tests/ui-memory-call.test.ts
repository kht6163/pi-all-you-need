// Memory in the UI, Stage 3.2f: lib.d/memory.js (a note's proposed change, memoryView's change entries, memoryExpect,
// memoryCallState: what a remember call's card shows for each kind of call and each state of its note, the
// memory_changed error text), app.js's "toolCard" hook (fillTool emits it last; the smallest seam for a tool's own card
// parts) and app.d/memory.js's part under the call (its registrations, its requests saying what the owner saw, Edit
// through the tab's editor, the cache fetched again on the state's memory signature) and css.d. Browser-less;
// tests/e2e.d/memory-call.ts approves and rejects under the call in a real page.
// Run: bun test tests/ui-memory-call.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, hooks, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();

const note = (o: Record<string, unknown>) => ({ by: "agent", createdAt: 1, ...o });

describe("lib.d/memory.js (Stage 3.2f)", () => {
  test("a note's proposed change is kept (well formed, on a note in force only); memoryView lists it with the proposals", () => {
    const v = UI.memoryView({ projectId: "pabc0000001", notes: [
      note({ id: 1, text: "a", status: "approved", proposal: { text: "a2", createdAt: 5, session: "3" } }),
      note({ id: 2, text: "b", status: "approved", proposal: { forget: true } }),
      note({ id: 3, text: "c", status: "approved", proposal: { text: "x", forget: true } }),
      note({ id: 4, text: "d", status: "pending", proposal: { forget: true }, edited: true }),
      note({ id: 5, text: "e", status: "approved", edited: "yes" }),
    ] });
    expect(v.approved.map((n: any) => [n.id, n.proposal ?? null, n.edited ?? null])).toEqual([[1, { text: "a2" }, null], [2, { forget: true }, null], [3, null, null], [5, null, null]]);
    expect(v.pending.map((n: any) => [n.id, n.change ?? null, n.edited ?? null])).toEqual([[1, { text: "a2" }, null], [2, { forget: true }, null], [4, null, true]]);
    expect(UI.memoryNotes({ notes: [note({ id: 1, text: "a", status: "approved" }), null] }).map((n: any) => n.id)).toEqual([1]);
    expect(UI.memoryNotes(null)).toEqual([]);
  });

  test("memoryExpect: what the owner sees waiting (a change's text, forgetting, or the proposed note's text)", () => {
    expect(UI.memoryExpect(note({ id: 1, text: "a", status: "approved", proposal: { text: "a2" } }))).toEqual({ text: "a2" });
    expect(UI.memoryExpect(note({ id: 1, text: "a", status: "approved", proposal: { forget: true } }))).toEqual({ forget: true });
    expect(UI.memoryExpect(note({ id: 1, text: "a", status: "pending" }))).toEqual({ text: "a" });
  });

  test("memoryCallState: each kind of call against its note now", () => {
    const S = (call: any, notes: any[] | null) => {
      const r = UI.memoryCallState(call, notes ? notes.map((n) => UI.memoryNotes({ notes: [n] })[0]) : null);
      return r && { ...r, note: r.note ? r.note.id : undefined };
    };
    const pending = note({ id: 1, text: "Use bun.", status: "pending" });
    const approved = note({ id: 1, text: "Use bun.", status: "approved" });
    const edited = note({ id: 1, text: "Use bun, not npm.", status: "approved", edited: true });
    const changing = note({ id: 1, text: "Use bun.", status: "approved", proposal: { text: "Use bun 1.4." } });
    const forgetting = note({ id: 1, text: "Use bun.", status: "approved", proposal: { forget: true } });
    const add = { id: 1, kind: "add", text: "Use bun." }, upd = { id: 1, kind: "update", text: "Use bun 1.4." }, rm = { id: 1, kind: "remove" };
    for (const bad of [null, {}, { id: 0 }, { id: "1" }]) expect(UI.memoryCallState(bad, [])).toBeNull();
    expect(S(add, null)).toEqual({ state: "loading", note: undefined });
    expect(S(add, [pending])).toEqual({ state: "waiting", what: "add", note: 1, text: "Use bun." });
    expect(S({ id: 1 }, [pending])).toMatchObject({ state: "waiting", what: "add" }); // (a pre-3.2f card: the id alone)
    expect(S(add, [approved])).toEqual({ state: "approved", note: 1, text: "Use bun." });
    expect(S(add, [edited])).toEqual({ state: "edited", note: 1, text: "Use bun, not npm." });
    expect(S(add, [changing])).toMatchObject({ state: "approved" }); // a later change waits on its own call
    expect(S(add, [])).toEqual({ state: "gone", note: undefined });
    expect(S(upd, [changing])).toEqual({ state: "waiting", what: "update", note: 1, text: "Use bun 1.4.", old: "Use bun." });
    expect(S(upd, [note({ id: 1, text: "Use bun 1.4.", status: "approved" })])).toEqual({ state: "applied", note: 1, text: "Use bun 1.4." });
    expect(S(upd, [approved])).toEqual({ state: "kept", note: 1, text: "Use bun." });
    // a newer proposal for the note took this one's place (one per note): replaced, not "kept"; applied stays applied
    expect(S(upd, [note({ id: 1, text: "Use bun.", status: "approved", proposal: { text: "Other." } })])).toEqual({ state: "replaced", note: 1, text: "Use bun." });
    expect(S(upd, [forgetting])).toMatchObject({ state: "replaced" });
    expect(S(upd, [note({ id: 1, text: "Use bun 1.4.", status: "approved", proposal: { forget: true } })])).toMatchObject({ state: "applied" });
    expect(S(upd, [])).toMatchObject({ state: "gone" });
    expect(S(rm, [forgetting])).toEqual({ state: "waiting", what: "remove", note: 1, text: "Use bun." });
    expect(S(rm, [approved])).toEqual({ state: "kept", note: 1, text: "Use bun." });
    expect(S(rm, [changing])).toEqual({ state: "replaced", note: 1, text: "Use bun." });
    expect(S(rm, [])).toEqual({ state: "removed", note: undefined });
  });

  test("texts: every state has its line and badge; memory_changed has its error text", () => {
    withLocale("en", () => {
      for (const s of ["approved", "edited", "applied", "removed", "kept", "replaced", "gone"]) expect([s, I18N.t(`mem.call.${s}`) !== `mem.call.${s}`]).toEqual([s, true]);
      for (const s of ["waiting", "approved", "edited", "applied", "removed", "kept", "replaced", "gone"]) expect([s, I18N.t(`mem.call.badge.${s}`) !== `mem.call.badge.${s}`]).toEqual([s, true]);
      expect(UI.requestErrorText("memory_changed", "server text")).toBe("This note changed since you looked. Check it again.");
      expect(I18N.t("mem.call.update", { id: 3 })).toContain("[3]");
      withLocale("ko", () => {
        expect(I18N.t("mem.call.badge.waiting")).toBe("대기 중");
        expect(I18N.t("mem.call.kept")).toMatch(/요\.$/); // (the -요 style)
        // "kept" claims no rejection: the owner may have edited the note, or a newer proposal came and went
        expect([I18N.t("mem.call.badge.kept"), I18N.t("mem.call.kept")]).toEqual(["반영 안 됨", "반영되지 않았어요. 메모는 그대로예요."]);
      });
      expect([I18N.t("mem.call.badge.kept"), I18N.t("mem.call.badge.replaced")]).toEqual(["Not applied", "Replaced"]);
    });
  });
});

describe("the toolCard hook and the part under the call", () => {
  const app = appSource();
  test("app.js: toolCard is declared and fillTool emits it last (after the output and the full-output button)", () => {
    const names = JSON.parse(/const App = window\.PiaynLib\.hookRegistry\((\[[^\]]*\])\);/.exec(app)![1]!);
    expect(names).toContain("toolCard");
    const fill = fnBody(app, "fillTool");
    expect(fill.trimEnd().split("\n").slice(-2).map((l) => l.trim())).toEqual(["syncFullButton(body, item);", 'App.emit("toolCard", n, item, body);']); // (fnBody ends before the closing brace)
    expect(fill.indexOf('if (item.name === "codemode") { fillScript(body, item); return; }')).toBeGreaterThan(0); // (a script card has none)
  });

  test("app.d/memory.js: its registrations (orders ending in 3), requests with what the owner saw, Edit through the tab", () => {
    expect(hooks(app, "toolCard").filter((h) => h.fn === "memCallCard").map((h) => h.order)).toEqual([53]);
    expect(hooks(app, "sessionOpen").filter((h) => h.fn.includes("memCalls")).map((h) => h.order)).toEqual([193]);
    expect(hookFns(app, "toolCard")).toContain("memCallCard");
    for (const h of ["toolCard", "sessionOpen"]) { const o = hooks(app, h).map((x) => x.order); expect([h, o.length]).toEqual([h, new Set(o).size]); }
    const cardFn = fnBody(app, "memCallCard");
    expect(cardFn).toContain('if (item.name !== "remember" || !item.memory || !current) return;');
    expect(cardFn).toContain("if (!n.dataset.user) n.open = true;"); // a waiting decision opens the card (not one folded by hand)
    expect(cardFn).toContain("openMemory(pid, item.memory.id)");
    expect(cardFn).toContain("box.__sig === sig"); // an unchanged part is not rebuilt (focus, selection)
    // a failed load is not started again by the render it ends with (no request loop: offline, a restart, 401, 404);
    // the next change starts it (an explicit memCallsLoad clears the mark)
    expect(fnBody(app, "memCallNotes")).toContain("if (!memCalls.notes && !memCalls.loading && !memCalls.failed) void memCallsLoad(pid);");
    const load = fnBody(app, "memCallsLoad");
    expect(load.indexOf("memCalls.failed = false;")).toBeGreaterThan(-1);
    expect(load.indexOf("memCalls.failed = true;")).toBeGreaterThan(load.indexOf("catch (err)"));
    expect(fnBody(app, "memCallsTake")).toContain("memCalls.failed = false;");
    expect(hooks(app, "sessionOpen").find((h) => h.order === 193)).toBeTruthy();
    expect(app).toMatch(/App\.on\("sessionOpen", \(\) => \{[^\n]*memCalls\.failed = false;[^\n]*\}, 193\);/);
    const act = fnBody(app, "memCallAct");
    expect(act).toContain('{ action: act === "reject" ? "discard" : "approve", expect: memoryExpect(note) }');
    expect(act).toContain('if (err.code === "memory_changed" || err.code === "no_such_memory") void memCallsLoad(pid);');
    // the state's memory signature (with rev) fetches the cards' notes again; a change's answer updates them at once
    const sync = fnBody(app, "syncMemChip");
    expect(sync).toContain("`${m.projectId}:${m.pending}:${m.approved}:${m.rev}`");
    expect(sync).toContain("if (changed && memCalls.pid && (m ? m.projectId : prevPid) === memCalls.pid) void memCallsLoad(memCalls.pid);");
    expect(fnBody(app, "memChange")).toContain("memCallsTake(pid, r);");
    expect(fnBody(app, "loadMemory")).toContain("if (n) memStartEdit(n);");
    expect(fnBody(app, "memCard")).toContain("if (n.change) return memChangeCard(card, n);");
    expect(fnBody(app, "memChangeCard")).toContain('["reject", "mem.reject", "btn-outline", () => memAct(n, "discard")]');
    // the "memory" switch changed anywhere (event: extensions, 3.2e): the tab's banner follows without a request
    expect(app).toContain('App.onSse("extensions", onMemSwitch, { stream: "both", order: 83 });');
    const sw = fnBody(app, "onMemSwitch");
    expect(sw).toContain("memData.enabled = x.on;");
    expect(sw).not.toContain("api(");
    // CSP: no inline style in the fragment
    expect(publicSource("app.d/memory.js")).not.toMatch(/\.style\.|setAttribute\("style"/);
    const css = cssSource();
    for (const s of [".mem-call{ display:flex;", ".mem-call-badge[data-state=\"waiting\"]", ".sme-old, .mem-call-old{"]) expect([s, css.includes(s)]).toEqual([s, true]);
  });
});
