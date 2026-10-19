// Where transcript items come from (Stage 2.3c): summarize gives every item built from a pi-durable entry that entry's
// id (entryId) and its time (at, ms: the message timestamp, or a display-only entry's data.at), and leaves them out
// where unknown (the live answer has no entry yet, queued inputs none at all). The client's item keys do not use them,
// so a live answer that is stored keeps its node. The UI shows the time small under a message (PiaynLib.msgTime, with
// fullTime as the tooltip). Browser-less: summarize, lib.js / i18n under no DOM, source checks of app.js / app.css.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { summarize, WORKTREE_ENTRY_KIND } from "../src/agent.ts";
import { ATTACH_ENTRY_KIND } from "../src/upload.ts";
import { registerSecret } from "../src/mask.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };

const T0 = 1_760_000_000_000;
const pick = (s: any) => s.items.map((i: any) => [i.type, i.code ?? null, i.entryId ?? null, i.at ?? null]);

describe("summarize: entryId and at on items", () => {
  test("every entry-backed item carries its entry id and message time; tool results keep the call's", () => {
    const entries = [
      { id: 3, kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: T0 }] },
      { id: 4, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", timestamp: T0 + 1000, stopReason: "toolUse", content: [
        { type: "thinking", thinking: "hmm" }, { type: "text", text: "looking" }, { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
      ] }] },
      { id: 5, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "a.txt" }], isError: false, timestamp: T0 + 2000 }] },
      { id: 6, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", timestamp: T0 + 3000, stopReason: "error", errorMessage: "boom", content: [] }] },
      { id: 7, kind: ATTACH_ENTRY_KIND, data: { userText: 1, attachments: [{ name: "a.png", display: "a.png", size: 3, mime: "image/png", image: true }] }, model: [{ role: "user", content: [{ type: "text", text: "see" }], timestamp: T0 + 4000 }] },
      { id: 8, kind: "pi.compaction", head: 7, model: [{ role: "user", content: [{ type: "text", text: "sum" }], timestamp: T0 + 5000 }] },
      { id: 9, kind: "pi.reset", head: 9, model: [{ role: "user", content: "handoff", timestamp: T0 + 6000 }] },
      { id: 10, kind: "pi.reset", head: 10 }, // a plain reset: no message, so no time
      { id: 11, kind: WORKTREE_ENTRY_KIND, data: { event: "created", branch: "piayn/1", at: T0 + 7000 } },
      { id: 12, kind: WORKTREE_ENTRY_KIND, data: { event: "removed", branch: "piayn/1" } }, // written before Stage 2.3c
      { id: 13, kind: "pi.assistant", byTaskId: 2, model: [{ role: "assistant", timestamp: T0 + 8000, stopReason: "aborted", content: [{ type: "text", text: "par" }] }] },
    ];
    const s: any = summarize({ entries, docs: {} });
    expect(pick(s)).toEqual([
      ["user", null, 3, T0],
      ["thinking", null, 4, T0 + 1000], ["assistant", null, 4, T0 + 1000], ["tool", null, 4, T0 + 1000],
      ["note", "model_error", 6, T0 + 3000],
      ["user", null, 7, T0 + 4000],
      ["note", "compaction", 8, T0 + 5000],
      ["note", "reset", 9, T0 + 6000],
      ["note", "reset", 10, null],
      ["note", "worktree_created", 11, T0 + 7000],
      ["note", "worktree_removed", 12, null],
      ["assistant", null, 13, T0 + 8000], ["note", "cut_off", 13, T0 + 8000],
    ]);
    expect(s.items[3]).toMatchObject({ status: "done", output: "a.txt" }); // the result still lands on the call's item
    expect(s.items[5].attachments).toHaveLength(1);
    // the full export view carries them too
    expect(pick(summarize({ entries, docs: {} }, { full: true }))).toEqual(pick(s));
  });

  test("the live answer has a time but no entry; queued inputs have neither; odd values are left out", () => {
    const s: any = summarize({ entries: [
      { id: "x", kind: "pi.user", model: [{ role: "user", content: "a", timestamp: "soon" }] },
      { id: 2, kind: "pi.user", model: [{ role: "user", content: "b", timestamp: -5 }] },
      { id: 3, kind: "pi.user", model: [{ role: "user", content: "c", timestamp: 9e15 }] }, // past the Date range
    ], docs: {
      "pi.live": { run: { taskId: 1 }, generation: { message: { role: "assistant", timestamp: T0, content: [{ type: "text", text: "stream" }] } } },
      "pi.inbox": { items: [{ id: 4, mode: "followUp", content: "later" }] },
    } }, { now: () => T0 });
    expect(s.items.map((i: any) => [i.text, i.entryId ?? null, i.at ?? null])).toEqual([["a", null, null], ["b", 2, null], ["c", 3, null], ["stream", null, T0], ["later", null, null]]);
  });

  test("masking leaves the numbers alone; the texts are still masked", () => {
    const sec = "stamp-known-secret-55667788";
    registerSecret(sec);
    const s: any = summarize({ entries: [{ id: 1, kind: "pi.user", model: [{ role: "user", content: `k=${sec}`, timestamp: T0 }] }], docs: {} });
    expect([s.items[0].entryId, s.items[0].at, s.items[0].text.includes(sec)]).toEqual([1, T0, false]);
  });

  test("item keys ignore entryId / at: a live answer that is stored keeps its key, and so its node", () => {
    const live = [{ type: "user", text: "q", entryId: 1, at: T0 }, { type: "assistant", text: "a", live: true, at: T0 + 1 }];
    const stored = [{ type: "user", text: "q", entryId: 1, at: T0 }, { type: "assistant", text: "a", live: false, entryId: 2, at: T0 + 1 }];
    const bare = [{ type: "user", text: "q" }, { type: "assistant", text: "a" }];
    expect(UI.itemKeys(live)).toEqual(UI.itemKeys(stored));
    expect(UI.itemKeys(stored)).toEqual(UI.itemKeys(bare));
  });
});

describe("message times in the UI", () => {
  test("msgTime: today the clock, yesterday 'yesterday at', then the date with the time (the year only when not this year)", () => {
    const now = new Date(2026, 9, 18, 9, 30).getTime(); // local time, so the test holds in any TZ
    const at = (...a: number[]) => new Date(...(a as [number, number, number, number, number])).getTime();
    const sample = () => [UI.msgTime(at(2026, 9, 18, 8, 5), now), UI.msgTime(at(2026, 9, 17, 23, 20), now), UI.msgTime(at(2026, 9, 3, 14, 0), now), UI.msgTime(at(2025, 11, 31, 8, 0), now), UI.msgTime(0, now), UI.msgTime(undefined, now)];
    expect(withLocale("en", sample)).toEqual(["8:05 AM", "Yesterday 11:20 PM", "Oct 3, 2:00 PM", "Dec 31, 2025, 8:00 AM", "", ""]);
    const ko = withLocale("ko", sample);
    expect(ko[0]).toBe("오전 8:05");
    expect(ko[1]).toBe("어제 오후 11:20");
    for (const l of I18N_LOCALES) for (const s of withLocale(l, sample).slice(0, 4)) expect(s.length).toBeGreaterThan(0);
    expect(typeof UI.fullTime(at(2026, 9, 3, 14, 0))).toBe("string");
  });

  test("app.js: user bubbles and finished answers show a <time> (full time as tooltip); notes get it as their title", () => {
    const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
    const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
    const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };
    const tn = fn("timeNode");
    for (const s of ['el("time", "msg-time", msgTime(at))', "n.dateTime = d.toISOString()", "n.title = fullTime(at)", "if (!Number.isFinite(d.getTime())) return null;"]) expect(tn).toContain(s);
    const fill = fn("fillItem");
    expect(fill).toContain("const when = item.queued ? null : timeNode(item.at);"); // a queued input has no time yet
    expect(fill).toContain('if (item.at) n.title = fullTime(item.at); else n.removeAttribute("title");');
    const ans = fn("fillAnswer");
    expect(ans.indexOf("if (item.live) { if (bar) bar.remove(); return; }")).toBeLessThan(ans.indexOf("timeNode(at)")); // only once finished
    expect(ans).toContain("if (bar && (bar.__at !== at || bar.__fork !== forkable || bar.__speed !== speedSig)) { bar.remove(); bar = null; }");
    // a new day relabels: the answer's time when its text changes, every item through the day in its signature and a
    // re-render just after local midnight
    expect(ans).toContain("if (old && (relabel || old.textContent !== msgTime(at))) {");
    expect(app).toContain("const loc = I18N.locale() + new Date().toDateString();");
    const day = fn("syncDayTimer");
    for (const s of ["clearTimeout(dayTimer);", "next.setHours(24, 0, 1, 0);", "if (current && lastState) render(lastState);"]) expect(day).toContain(s);
    expect(fn("render")).toContain("syncDayTimer();");
    // keys stay as they were: itemKeys is not given entry ids
    expect(app).toContain("keys = itemKeys(state.items)");
    for (const s of [".msg-time{", ".msg-user > .msg-time{", ".msg-user:hover > .msg-time{ opacity:1; }"]) expect(css).toContain(s);
  });
});
