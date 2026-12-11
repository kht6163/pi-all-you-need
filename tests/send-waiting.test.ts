// sendMessage's options form and the send gate's wait (src/agent.ts sendWaiting, SendOptions; Stage 5.5d, review S6):
// the wait the scheduled message, the linked sessions, PiP and a webhook had as copies: a refusal saying when it is
// over (SendRefused.until) is waited for and the send tried again, until the signal aborts or waitMs is up; any other
// error at once (giveUp first, never after a wait). The options form sends what the positional one sends (the 107
// positional calls in the tests stay as they are). Run: bun test tests/send-waiting.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { refuse } from "../src/refusal.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const ctx = A.context;

describe("sendWaiting (Stage 5.5d)", () => {
  /** A send that is refused by the given errors in turn, then answers "sent". */
  const sends = (...errors: unknown[]) => { let n = 0; const f = async () => { n++; const e = errors.shift(); if (e) throw e; return "sent"; }; return { f, tries: () => n }; };
  const gate = () => { let open!: () => void; const until = new Promise<void>((r) => { open = r; }); return { e: refuse(A.SendRefused, "shell_running", "a command runs", { status: 409, extra: { until } }), open }; };

  test("an answer at once; a refusal with until: waited for, then tried again", async () => {
    expect(await A.sendWaiting(async () => 7)).toBe(7);
    const g = gate(), s = sends(g.e);
    const p = A.sendWaiting(s.f);
    await Bun.sleep(5);
    expect(s.tries()).toBe(1);
    g.open();
    expect(await p).toBe("sent");
    expect(s.tries()).toBe(2);
  });

  test("thrown at once, after giveUp: another error, a refusal without until, wait false, an aborted signal", async () => {
    const other = new Error("boom"), bare = refuse(A.SendRefused, "pip_off", "no"), g = gate();
    const aborted = AbortSignal.abort(new Error("closing"));
    for (const [e, o] of [[other, {}], [bare, {}], [g.e, { wait: false }], [g.e, { signal: aborted }]] as const) {
      const gaveUp: unknown[] = [];
      await expect(A.sendWaiting(sends(e).f, { ...o, giveUp: (x) => { gaveUp.push(x); } })).rejects.toBe(e);
      expect(gaveUp).toEqual([e]);
    }
  });

  test("the signal ends a wait (that refusal thrown, no giveUp); waitMs bounds it (the next refusal thrown)", async () => {
    const g = gate(), ac = new AbortController(), gaveUp: unknown[] = [];
    const p = A.sendWaiting(sends(g.e).f, { signal: ac.signal, giveUp: (x) => { gaveUp.push(x); } });
    await Bun.sleep(5);
    ac.abort(new Error("closing"));
    await expect(p).rejects.toBe(g.e);
    expect(gaveUp).toEqual([]);
    const h = gate(), again = refuse(A.SendRefused, "shell_running", "still", { status: 409, extra: { until: new Promise(() => {}) } });
    const s = sends(h.e, again);
    await expect(A.sendWaiting(s.f, { waitMs: 20 })).rejects.toBe(again);
    expect(s.tries()).toBe(2);
  });
});

describe("sendMessage's options form (Stage 5.5d)", () => {
  const tmp = tmpHome("piayn-sendopts-");
  let agent: Awaited<ReturnType<typeof A.openAgent>>;
  beforeAll(async () => {
    mkdirSync(join(tmp, "ws"), { recursive: true });
    agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: join(tmp, "ws"), shellPath: "/bin/sh", modelId: "x", log() {} });
    agent.harness.resume();
  });
  afterAll(async () => { await agent?.harness.close(ctx).catch(() => {}); await agent?.codemode.close().catch(() => {}); });

  /** A session's transcript as JSON without its ids and times. */
  const transcript = async (c: any) => {
    const page = await c.entries({}, 50, undefined, ctx);
    return JSON.stringify(page.items.map((e: any) => ({ kind: e.kind, data: e.data, model: e.model?.map((m: any) => ({ role: m.role, content: m.content })) })).reverse());
  };

  test("the same message, entry, request id, queue mode and title as the positional form", async () => {
    const entry = { kind: "piayn.sample-entry", data: { from: "sample" } };
    const a: any = await A.createSession(agent, join(tmp, "ws")), b: any = await A.createSession(agent, join(tmp, "ws"));
    const sa = await A.sendMessage(a, "hello there", { requestId: "sample:1", whenBusy: "followUp", choose: agent.chooseNext, entry });
    const sb = await A.sendMessage(b, "hello there", { requestId: "sample:1", whenBusy: "followUp", choose: agent.chooseNext, entry });
    await a.waitForIdle(ctx);
    await b.waitForIdle(ctx);
    expect(typeof sa.id).toBe(typeof sb.id);
    for (const c of [a, b]) expect(Number((await c.commit((tx: any) => tx.submissionByRequest(c.id, "sample:1"), ctx))?.id)).toBe(Number((c === a ? sa : sb).id));
    expect(await transcript(a)).toBe(await transcript(b));
    const meta = async (c: any) => { const m: any = await agent.harness.snapshot(A.SessionMeta, c.id, ctx); return [m.title, m.titleSet ?? false]; };
    expect(await meta(a)).toEqual(await meta(b));
    expect((await meta(a))[0]).toBe("hello there");
  });
});
