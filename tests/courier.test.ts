// The courier (src/courier.ts, Stage 5.5a, review S1): one factory for the subagents' and PiP's report couriers, which
// were copies. The durable contract stays: each task's name, version, first checkpoint and phase names; and a batch's
// request id, what it sends (text, entry, options), the delivered hook's place (PiP's looks), the log lines. The phases
// run here on a fake runtime; their work end to end is tests/subagents.test.ts and tests/pip.test.ts.
// Run: bun test tests/courier.test.ts
import { describe, expect, test } from "bun:test";
import { InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { createPip, limitsOf, PipDoc, PIP_REPORT_KIND } from "../src/pip.ts";
import { createSubagents, REPORT_ENTRY_KIND, SubagentsDoc } from "../src/subagents.ts";

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"];
const META = { meta: "token" };

/** A fake task runtime of conversation 7: its docs, the record a batch's request finds, the commits' checkpoints. */
function rig(doc: any, state: any, record?: any) {
  const live = { run: {} }; // at work: gather does not pause
  const meta = { createdAt: 1 };
  const docs = new Map<any, any>([[doc, state], [META, meta], [LiveDoc, live], [InboxDoc, { items: [] }]]);
  const checkpoints: any[] = [], reads: string[] = [];
  const runtime = {
    conversationId: 7,
    snapshot: async (d: any) => docs.get(d),
    watchDoc: async () => undefined,
    commit: async (f: (tx: any) => unknown) => {
      const tx = {
        doc: async (d: any) => { reads.push("doc"); return docs.get(d); },
        submissionByRequest: async (_id: unknown, request: string) => { reads.push(`submission ${request}`); return record; },
      };
      const r = await f(tx);
      checkpoints.push(r);
      return r;
    },
  };
  return { runtime, checkpoints, reads, meta };
}

describe("the courier (Stage 5.5a)", () => {
  const logs: string[] = [];
  const sent: any[] = [];
  const subagents = createSubagents({
    meta: META, projectOf: () => "", log: (l: any) => logs.push(String(l)), levels: LEVELS, clampThinking: (_r: unknown, l: string) => l,
    send: async (...a: any[]) => { sent.push(["subagents", ...a]); return "11"; }, stop: async () => {}, harness: () => undefined, enabled: () => true, removeTools: () => [],
  } as any);
  const pip = createPip({
    meta: META, log: (l: any) => logs.push(String(l)), harness: () => undefined, enabled: () => true, now: () => 1_000_000,
    send: async (...a: any[]) => { sent.push(["pip", ...a]); return undefined; },
  } as any);

  test("each keeps its task's name, version, first checkpoint and phases", () => {
    for (const [c, name] of [[subagents.Courier, "piayn.subagent-courier"], [pip.Courier, "piayn.pip-courier"]] as const) {
      const d: any = (c as any).definition;
      expect(d.name).toBe(name);
      expect(d.version).toBe(1);
      expect(d.initial()).toEqual({ phase: "gather" });
      expect(Object.keys(d.phases)).toEqual(["gather", "next", "send"]);
      expect(typeof d.abort).toBe("function");
    }
  });

  test("subagents: the batch's request id, what is sent, the record read after", async () => {
    const d: any = (subagents.Courier as any).definition;
    const r1 = { name: "a", sessionId: "3", status: "answered", text: "one" }, r2 = { name: "b", sessionId: "4", status: "failed", text: "two" };
    const state: any = { agents: {}, outbox: [r1, r2], batches: 2 };
    const { runtime, checkpoints, reads } = rig(SubagentsDoc, state);
    await d.phases.gather({ id: 5 }, runtime, {});
    expect(checkpoints.pop()).toEqual({ status: "running", checkpoint: { phase: "next" } });
    await d.phases.next({ id: 5 }, runtime, {});
    expect(checkpoints.pop()).toEqual({ status: "running", checkpoint: { phase: "send" } });
    expect(state.sending).toEqual({ request: "subagent-reports:5:3", reports: [r1, r2] });
    expect([state.outbox, state.batches]).toEqual([[], 3]);
    reads.length = 0;
    await d.phases.send({ id: 5 }, runtime, {});
    expect(sent.pop()).toEqual(["subagents", "7", "one\n\ntwo", "subagent-reports:5:3", undefined, { kind: REPORT_ENTRY_KIND, data: { reports: [{ name: "a", sessionId: "3", status: "answered" }, { name: "b", sessionId: "4", status: "failed" }] } }]);
    expect(reads).toEqual(["doc", "submission subagent-reports:5:3"]);
    // (no record: the parent is gone, nothing was admitted) the batch is dropped
    expect(state.sending).toBeUndefined();
    expect(checkpoints.pop()).toEqual({ status: "running", checkpoint: { phase: "next" } });
  });

  test("PiP: follow-up with its entry and a wait; delivered looks, a dropped batch's line, a failed phase's line", async () => {
    const d: any = (pip.Courier as any).definition;
    const r = { sessionId: "9", title: "T", status: "answered", text: "one" };
    const state: any = { follows: {}, sending: { request: "pip-reports:6:1", reports: [r] } };
    const { runtime, checkpoints } = rig(PipDoc, state, { status: "done", entry: 3 });
    logs.length = 0;
    await d.phases.send({ id: 6 }, runtime, {});
    expect(sent.pop()).toEqual(["pip", "7", "one", "pip-reports:6:1", undefined, { whenBusy: "followUp", entry: { kind: PIP_REPORT_KIND, data: { reports: [{ sessionId: "9", title: "T", status: "answered" }] } }, wait: true }]);
    // the session was gone (send answered undefined): dropped, nothing looked at; the record settles the batch
    expect(logs).toEqual(["PiP session 7: reports dropped (the session is gone)"]);
    expect(limitsOf(state).looked).toEqual({});
    expect(state.sending).toBeUndefined();
    expect(checkpoints.pop()).toEqual({ status: "running", checkpoint: { phase: "next" } });

    // delivered: PiP looked at the reports' sessions, in the send's commit
    const pip2 = createPip({ meta: META, log: () => {}, harness: () => undefined, enabled: () => true, now: () => 1_000_000, send: async () => "12" } as any);
    const state2: any = { follows: {}, sending: { request: "pip-reports:6:2", reports: [r, { ...r, sessionId: "10" }] } };
    const two = rig(PipDoc, state2, { status: "done", entry: 3 });
    await (pip2.Courier as any).definition.phases.send({ id: 6 }, two.runtime, {});
    expect(Object.keys(limitsOf(state2).looked).sort()).toEqual(["10", "9"]);

    // a phase that fails says so once (masked, cut), then starts over from gather after RETRY_MS
    const failing = rig(PipDoc, { follows: {} });
    const why = `no ${"word ".repeat(80)}`;
    failing.runtime.commit = async () => { throw new Error(why); };
    const ac = new AbortController();
    const at = d.phases.next({ id: 8 }, { ...failing.runtime, signal: ac.signal }, {});
    await Bun.sleep(0);
    ac.abort(new Error("stop"));
    await expect(at).rejects.toThrow("stop");
    expect(logs.at(-1)).toBe(`PiP reports wait: ${why.slice(0, 200)}`);
  });
});
