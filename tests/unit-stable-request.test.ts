// (Stage 12.8a, D660) src/stable-request.ts: what a request sends after its redraw point (the head kept, rule sections as
// notes in place, a session without code mode's new tools), when a request counts as after the cache expired, the points.
// Run: bun run t tests/unit-stable-request.test.ts
import { expect, test } from "bun:test";
import { expiredPoint, redrawIndex, REDRAWS_KEPT, ruleNote, stableRequest, withRedraw } from "../src/stable-request.ts";

const tool = (name: string, description = `${name} tool`) => ({ name, description, parameters: { type: "object" } });
const sys = (timestamp: number, x: Record<string, unknown>) => ({ role: "system", content: "", ...x, timestamp });
const user = (text: string, timestamp: number) => ({ role: "user", content: text, timestamp });
const answer = (timestamp: number) => ({ role: "assistant", content: [{ type: "text", text: "ok" }], timestamp });
const base = sys(1, { sections: { cwd: "<cwd>\n/w\n</cwd>", team: "<team>\na\n</team>" }, toolsAdded: [tool("read"), tool("codemode")] });

test("after the redraw point: a section patch and tool changes are not sent, a rule section is a note in its place", () => {
  const msgs = [base, user("q", 2), answer(3), sys(4, { sections: { team: "<team>\na, b\n</team>", plan_mode: "<plan_mode>\nplan\n</plan_mode>" }, toolsRemoved: [{ name: "read" }], toolsAdded: [tool("todo")] }), user("q2", 5)];
  const out = stableRequest(msgs)!;
  expect(out).toEqual([base, user("q", 2), answer(3), { role: "user", content: [{ type: "text", text: ruleNote("plan_mode", "<plan_mode>\nplan\n</plan_mode>") }], timestamp: 4 }, user("q2", 5)]);
  expect(ruleNote("read_only", null)).toBe('[note] The system prompt\'s "read_only" part no longer applies.');
  expect(ruleNote("team_lead", "x")).toBe('[note] The system prompt\'s "team_lead" part is now:\nx');
  // (Stage 12.8b) the SSH host (its platform found later), the cwd and the goal are rules too; another section is not
  const later = [...msgs, answer(6), sys(7, { sections: { ssh_host: "<ssh_host>\nlinux\n</ssh_host>", cwd: "<cwd>\n/r\n</cwd>", memory: "m" } }), user("q3", 8)];
  expect(stableRequest(later)!.slice(5)).toEqual([answer(6), ...["cwd", "ssh_host"].map((k) => ({ role: "user", content: [{ type: "text", text: ruleNote(k, (later[6] as any).sections[k]) }], timestamp: 7 })), user("q3", 8)]);
  // the same entries, the same messages; the stored ones untouched
  expect(stableRequest(msgs)).toEqual(out);
  expect((msgs[3] as any).sections.team).toBe("<team>\na, b\n</team>");
  // nothing after the point: nothing to change
  expect(stableRequest([base, user("q", 2)])).toBeUndefined();
  expect(stableRequest([user("q", 2)])).toBeUndefined();
});

test("a session without code mode: a tool added under a new name is kept (tools only), a changed one is not", () => {
  const plain = sys(1, { sections: { cwd: "c" }, toolsAdded: [tool("read")] });
  const msgs = [plain, user("q", 2), answer(3), sys(4, { sections: { memory: "m" }, toolsRemoved: [{ name: "read" }], toolsAdded: [tool("read", "new words"), tool("mcp__a__x")] }), user("q2", 5), answer(6), sys(7, { toolsAdded: [tool("mcp__a__x", "again")] })];
  expect(stableRequest(msgs)).toEqual([plain, user("q", 2), answer(3), { role: "system", content: "", toolsAdded: [tool("mcp__a__x")], timestamp: 4 }, user("q2", 5), answer(6)]);
  // code mode turned on later: the additions after it go through code mode, so none is sent from then on
  const on = [...msgs.slice(0, 6), sys(7, { toolsAdded: [tool("codemode"), tool("mcp__a__y")] })];
  expect(stableRequest(on)!.filter((m: any) => m.role === "system")).toEqual([plain]);
});

test("the redraw point: a stored point found in the view wins over the first system message; one not found is skipped", () => {
  const msgs = [base, user("q", 2), answer(3), sys(4, { sections: { team: "t2" } }), user("q2", 5), answer(6), sys(7, { sections: { memory: "m" } }), user("q3", 8)];
  expect(redrawIndex(msgs)).toBe(0);
  expect(redrawIndex(msgs, [4])).toBe(3);
  expect(redrawIndex(msgs, [4, 99])).toBe(3);
  expect(redrawIndex(msgs, [99])).toBe(0);
  // at point 4: the patch at 4 is in the head, the one at 7 is not sent
  expect(stableRequest(msgs, [4])).toEqual([...msgs.slice(0, 6), user("q3", 8)]);
  expect(stableRequest(msgs, [7])).toBeUndefined();
  expect(withRedraw([1, 2], 2)).toEqual([1, 2]);
  expect(withRedraw(Array.from({ length: REDRAWS_KEPT }, (_, i) => i), 100)).toHaveLength(REDRAWS_KEPT);
});

test("expired: over the cache lifetime since the last answer (or the keeper's last refresh), with a system message after the point", () => {
  const msgs = [base, user("q", 2), answer(1000), sys(5000, { sections: { team: "t2" } }), user("q2", 5000)];
  expect(expiredPoint(msgs, [], 400_000, 300_000)).toBe(5000);
  expect(expiredPoint(msgs, [], 300_000, 300_000)).toBeUndefined(); // within the lifetime
  expect(expiredPoint(msgs, [], 400_000, undefined)).toBeUndefined(); // no known lifetime: never
  expect(expiredPoint(msgs, [], 400_000, 300_000, 200_000)).toBeUndefined(); // the keeper refreshed it
  expect(expiredPoint(msgs, [5000], 400_000, 300_000)).toBeUndefined(); // already the point: nothing after it
  expect(expiredPoint(msgs.slice(0, 3), [], 400_000, 300_000)).toBeUndefined(); // nothing changed
  expect(expiredPoint([base, user("q", 2), sys(3, { sections: { a: "b" } })], [], 400_000, 300_000)).toBeUndefined(); // no answer yet
});
