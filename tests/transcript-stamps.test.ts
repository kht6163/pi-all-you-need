// Where transcript items come from (Stage 2.3c): summarize gives every item built from a pi-durable entry that entry's
// id (entryId) and its time (at, ms: the message timestamp, or a display-only entry's data.at), and leaves them out
// where unknown (the live answer has no entry yet, queued inputs none at all). The client's item keys do not use them,
// so a live answer that is stored keeps its node. The UI shows the time small under a message (web/lib msgTime, with
// fullTime as the tooltip). Browser-less: summarize, lib.js / i18n under no DOM, source checks of app.js / app.css.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { summarize } from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { maskingOn } from "./helpers/masking.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

const T0 = 1_760_000_000_000;

describe("summarize: entryId and at on items", () => {
  // (every entry-backed item's entryId and at, tool items the call's, a display entry without data.at none: the whole
  // items of every kind in tests/fixtures/view-items.json, tests/entry-views.test.ts "every kind and branch converts ...")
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
    maskingOn();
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
    // (Stage 10.6g) the date and its time are joined by ICU's words: ", " in Linux's bun, " at " in macOS's
    const en = withLocale("en", sample);
    expect([en[0], en[1], en[4], en[5]]).toEqual(["8:05 AM", "Yesterday 11:20 PM", "", ""]);
    expect(en[2]).toMatch(/^Oct 3(,| at) 2:00 PM$/);
    expect(en[3]).toMatch(/^Dec 31, 2025(,| at) 8:00 AM$/);
    const ko = withLocale("ko", sample);
    expect(ko[0]).toBe("오전 8:05");
    expect(ko[1]).toBe("어제 오후 11:20");
    for (const l of I18N_LOCALES) for (const s of withLocale(l, sample).slice(0, 4)) expect(s.length).toBeGreaterThan(0);
    expect(typeof UI.fullTime(at(2026, 9, 3, 14, 0))).toBe("string");
  });

  // (Stage 11.7g, D585) the page's side runs instead of being read as source text: user bubbles and finished answers show a
  // <time> (its ISO date, the full time as its tooltip), a queued input none, a note's full time as its title:
  // tests/web-items.test.tsx "a message's time: …"; a new day and a language switch relabel through the rows' signatures:
  // tests/web-transcript.test.tsx "a message's time is drawn again after midnight (the same state) and on a language
  // switch" (the timer just after midnight: "(Stage 8.6k, was app.js syncDayTimer) …"); keyed by place, not entry id:
  // tests/web-transcript.test.tsx "live rows: …", "(Stage 9.9q) a queued item is not drawn in the log …"; the CSS
  // (.msg-time, shown on hover): tests/web-items.test.tsx "the CSS the items use: …"
});
