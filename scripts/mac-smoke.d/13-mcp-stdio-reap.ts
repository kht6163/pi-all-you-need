// 13 (stage-2-3.md §7, D518): an approved stdio MCP server (tests/fixtures/fake-mcp.ts with a setsid'd grandchild) is
// turned on, lists its tools and answers a call; the server SIGKILLed — within 2 s neither the fake nor its grandchild
// is left (pidfile + lifeline, no setpriv); the next start's log has its "startup: reaped" line.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUN, FIX, TAG, W, get, goneWithin, must, newSession, post, project, serve, stop, switchOn, toolOut, tools, until, type Step } from "./_lib.ts";

export default {
  n: 13, name: "mcp-stdio-reap", limitMs: 120_000,
  async run() {
    const s = await serve();
    await switchOn("mcp");
    const marker = join(W, `mcp-marker-${TAG}.json`), gcFile = join(W, `mcp-grandchild-${TAG}.pid`);
    const line = `${BUN} ${join(FIX, "fake-mcp.ts")} --name smk --marker ${marker} --grandchild ${gcFile}`;
    const c = await post("/api/mcp", { name: "smk", scope: "global", transport: "stdio", stdio: { line } });
    must(c.status === 201 && c.j?.server?.id, `POST /api/mcp: ${c.status} ${c.t.slice(0, 300)}`);
    const id = String(c.j.server.id);
    const g = await get(`/api/mcp/${id}/approve`);
    must(g.status === 200 && typeof g.j.hash === "string", `GET approve: ${g.status} ${g.t.slice(0, 200)}`);
    must((await post(`/api/mcp/${id}/approve`, { hash: g.j.hash })).status === 200, "POST approve");
    must((await post(`/api/mcp/${id}/enable`, { on: true })).status === 200, "enable");
    const st = await post(`/api/mcp/${id}/start`, {});
    must(st.status === 200, `start: ${st.status} ${st.t.slice(0, 200)}`);
    const ready = await until("the server ready with its tools", async () => {
      const v = (await get("/api/mcp")).j.servers?.find((x: any) => x.id === id);
      return v?.instances?.some((i: any) => i.state === "ready") ? v : undefined;
    }, 30_000);
    const sid = (await newSession(await project())).id;
    const [t] = await tools(sid, `STUB_TOOL:mcp__smk__echo {"text":"smoke-${TAG}"}`);
    must(t.status !== "error" && toolOut(t).includes(`smoke-${TAG}`), `the tool call: ${toolOut(t).slice(0, 200)}`);
    const leader = Number(JSON.parse(readFileSync(marker, "utf8")).pid);
    const gc = Number(await until("the grandchild's pid", () => (existsSync(gcFile) ? readFileSync(gcFile, "utf8").trim() : ""), 10_000));
    must(leader > 1 && gc > 1, `pids: fake ${leader}, grandchild ${gc}`);
    const t0 = Date.now();
    await stop(s, "SIGKILL");
    const left = await goneWithin([leader, gc], 2000);
    must(left.length === 0, `left 2 s after the server's SIGKILL: ${left.join(", ")} (fake ${leader}, grandchild ${gc})`);
    const ms = Date.now() - t0;
    const again = await serve();
    const reaped = /startup: reaped \d+[^\n]*/.exec(again.out())?.[0];
    must(reaped, "no startup reaped line after the restart");
    await post(`/api/mcp/${id}/enable`, { on: false });
    return `${ready.instances.length} instance, gone in ${ms} ms; ${reaped!.slice(0, 60)}`;
  },
} satisfies Step;
