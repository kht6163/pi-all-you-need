// (Stage 6.5l, D354; D350) What a running bash command's run becomes when the server stops, as the systemd unit's stop
// delivers it (src/service.ts unitText, src/supervise.ts): with KillMode=mixed the SIGTERM is the supervisor's, passed
// on to the server, whose own shutdown ends the command: after the next start the call is "interrupted" (the model is
// told it may have partly run). With KillMode=control-group (Stage 6.4n) systemd sent every process of the unit the
// SIGTERM at once, and a command that died before the server's shutdown began was recorded as its own result, exit 143
// (here: its process group SIGTERMed, the server SIGTERMed once the call's result is stored — Stage 10.6ai: a fixed 20 ms
// was shorter than the way from the command's exit to its stored result, 24-50 ms on an idle Linux; the shutdown that
// came first made it "interrupted", mac CI run 48011261145). No systemd: a test server and signals. Run:
//   bun test tests/service-stop.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, send } from "./helpers/http.ts";
import { startServer } from "./helpers/server.ts";
import { RESTART_NOTE } from "../src/restart-note.ts";

cleanEnv();
const tmp = tmpHome("piayn-service-stop-");

/**
 * The process groups of the projects' commands (data/run/pgids/host/<project>/<pid>: "pid"): none yet
 * while the folder or a file is not there or not whole (the shell writes it with printf; never a 0 or 1 to signal).
 */
function commandGroups(home: string): number[] {
  const base = join(home, "data", "run", "pgids", "host"), out: number[] = [];
  try {
    // (Stage 10.5b, D513: "<pid>", the shell leads its group — its PID is the group's id; <pid>.seen: the lifeline's)
    for (const p of readdirSync(base)) for (const f of readdirSync(join(base, p))) if (!f.endsWith(".seen")) out.push(Number(readFileSync(join(base, p, f), "utf8").trim().split(/\s+/)[0]));
  } catch { return []; }
  return out.every((g) => Number.isSafeInteger(g) && g > 1) ? out : [];
}

/** A command running in a session, the stop as `how` delivers it, a new start: the call's card after it. */
async function stopDuring(name: string, how: (server: number, groups: number[], stored: () => Promise<unknown>) => Promise<void>, after?: (c: ReturnType<typeof client>) => Promise<void>) {
  const home = join(tmp, name);
  let s = await startServer({ home, seedProject: true });
  try {
    const c = client(s.base);
    const id = await newSession(c);
    await send(c, id, "STUB_BASH:echo started; sleep 30; echo done");
    await pollState(c, id, (st) => (st.items ?? []).some((i: any) => i.type === "tool" && i.status === "running"), { what: "the command running" });
    // (Stage 13.0g) what it printed is in the call's stored progress: the stop then cannot come before it was read
    await pollState(c, id, (st) => (st.items ?? []).some((i: any) => i.type === "tool" && String(i.output ?? "").includes("started")), { ms: 20_000, what: "the command's first output" });
    const groups = await pollState(c, id, () => { const g = commandGroups(home); return g.length ? g : undefined; }, { what: "its process group" });
    // (the call's result entry is stored: the card has its resultEntryId, which only a stored pi.tool-result gives)
    const stored = () => pollState(c, id, (st) => (st.items ?? []).some((i: any) => i.type === "tool" && i.resultEntryId !== undefined), { ms: 20_000, what: "the call's result stored" });
    await how(s.pid, groups, stored);
    await s.stop();
    s = await startServer({ home });
    const st = await pollState(client(s.base), id, (x) => !x.busy && (x.items ?? []).find((i: any) => i.type === "tool" && i.status !== "running" && i.status !== "pending"), { ms: 20_000, what: "the call's end" });
    await after?.(client(s.base));
    return { status: st.status, output: String(st.output) };
  } finally { await s.stop(); }
}

describe("a running command when the server stops", () => {
  test("the server's own SIGTERM (KillMode=mixed: the supervisor passes it on): the call is interrupted; then a person's Stop of the same command is aborted, no restart note (Stage 11.2b, D566)", async () => {
    let person: unknown;
    const r = await stopDuring("mixed", async (server) => { process.kill(server, "SIGTERM"); }, async (c) => {
      // (Stage 11.2b, D566; Stage 11.7r: on the started-again server, not a server of its own) "never rerun unless asked" stands
      const id = await newSession(c);
      await send(c, id, "STUB_BASH:echo started; sleep 30; echo done");
      await pollState(c, id, (st) => (st.items ?? []).some((i: any) => i.type === "tool" && i.status === "running"), { what: "the command running" });
      expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
      const st = await pollState(c, id, (x) => !x.busy && (x.items ?? []).find((i: any) => i.type === "tool" && i.status !== "running" && i.status !== "pending"), { ms: 20_000, what: "the call's end" });
      person = [st.status, String(st.output).includes(RESTART_NOTE), String(st.output).includes("not stopped by a person")];
    });
    // (Stage 11.2b, D566) with the note for the agent: a restart, not a person, cut it off; check, then run it again if safe; (Stage 13.0g) what it had printed too: with masking off no output is held back
    expect(r).toEqual({ status: "interrupted", output: `started\n${RESTART_NOTE}\n<harness>\n[error] Tool bash was interrupted and may have partially run\n</harness>` });
    expect(person).toEqual(["aborted", false, false]);
  }, 90_000);

  test("the command SIGTERMed before the server (KillMode=control-group's stop could): its exit 143 is the call's result", async () => {
    const r = await stopDuring("control-group", async (server, groups, stored) => {
      for (const g of groups) process.kill(-g, "SIGTERM");
      await stored();
      process.kill(server, "SIGTERM");
    });
    expect([r.status, r.output.startsWith("started\n"), r.output.endsWith("<harness>\n[error] Command exited with code 143\n</harness>")]).toEqual(["error", true, true]);
  }, 60_000);
});
