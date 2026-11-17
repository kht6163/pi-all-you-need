// Stage 4.9d (D248): lib.d/send-id.js, one request id per message until what came of it is known (the browser steps:
// tests/e2e.d/composer-send.ts).
import { describe, expect, test } from "bun:test";
import { loadLib } from "./helpers/source.ts";

const UI = loadLib();
/** A Storage stand-in (getItem / setItem / removeItem); `broken` throws on every call. */
function mem(broken = false) {
  const m = new Map<string, string>();
  const no = () => { if (broken) throw new Error("denied"); };
  return { getItem: (k: string) => (no(), m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => (no(), void m.set(k, v)), removeItem: (k: string) => (no(), void m.delete(k)), m };
}

describe("send ids (Stage 4.9d)", () => {
  test("the same message of the same session keeps its id; another message, another session or a drop gets a new one", () => {
    const s = mem();
    let n = 0;
    const mint = () => `id${++n}`;
    const fp = UI.sendFingerprint(["messages", "hello", [], "steer"]);
    expect(UI.sendFingerprint(["messages", "hello", [], "steer"])).toBe(fp);
    expect(UI.sendFingerprint(["messages", "hello", [], "followUp"])).not.toBe(fp);
    expect(UI.sendFingerprint(["messages", "hello", [{ name: "a.png" }], "steer"])).not.toBe(fp);
    expect(UI.sendIdFor(s, "7", fp, mint)).toBe("id1");
    expect(UI.sendIdFor(s, "7", fp, mint)).toBe("id1"); // (a retry after a lost answer)
    expect(UI.sendIdFor(s, "8", fp, mint)).toBe("id2");
    UI.sendIdDrop(s, "7", "other"); // (only its own id)
    expect(UI.sendIdFor(s, "7", fp, mint)).toBe("id1");
    UI.sendIdDrop(s, "7", "id1");
    expect(UI.sendIdFor(s, "7", fp, mint)).toBe("id3");
    expect(UI.sendIdFor(s, "7", UI.sendFingerprint(["messages", "hello!", [], "steer"]), mint)).toBe("id4"); // replaced
    UI.sendIdDrop(s, "7");
    UI.sendIdDrop(s, "8");
    expect(s.m.has(UI.SEND_IDS_KEY)).toBe(false);
  });
  test("at most 20 sessions kept, the newest; without storage (or a refusing one) for the page's life", () => {
    const s = mem();
    for (let i = 0; i < 25; i++) UI.sendIdFor(s, `s${i}`, "f", () => `x${i}`);
    expect(JSON.parse(s.m.get(UI.SEND_IDS_KEY)!).map((e: any) => e.sid)).toEqual(Array.from({ length: 20 }, (_, i) => `s${24 - i}`));
    for (const st of [null, mem(true)]) {
      expect(UI.sendIdFor(st, "9", "f", () => "a")).toBe("a");
      expect(UI.sendIdFor(st, "9", "f", () => "b")).toBe("a");
      UI.sendIdDrop(st, "9", "a");
      expect(UI.sendIdFor(st, "9", "f", () => "c")).toBe("c");
      UI.sendIdDrop(st, "9");
    }
  });
});
