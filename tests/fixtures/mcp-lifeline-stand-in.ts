// A stand-in for the server running a stdio MCP server (Stage 10.5f, D518; tests/mcp-macos.test.ts): starts its
// lifeline as the server does (src/lifeline.ts, data/run/lifeline under <runDir>), then src/mcp/stdio.ts's transport
// on tests/fixtures/fake-mcp.ts --ignore-sigterm (the end of its stdin does not end it either) --grandchild
// <runDir>/gc.pid (a setsid'd /bin/sleep 600 below the server), prints a JSON
// line {leader, lifeline} once it runs and waits to be killed. argv: <runDir>. The lifeline gets
// PIAYN_LIFELINE_NO_MARKS from this process' environment (macOS hides a hardened program's environment from ps).
import { join } from "node:path";
import { buildLifeline, lifelineDir, startLifeline, writeNonces } from "../../src/lifeline.ts";
import { ensureMcpDirs, mcpPaths } from "../../src/mcp/host.ts";
import { newNonce } from "../../src/mcp/procs.ts";
import { HostStdioTransport } from "../../src/mcp/stdio.ts";

const runDir = process.argv[2]!;
const dir = lifelineDir(runDir), pgids = join(runDir, "pgids");
writeNonces(dir, [newNonce()]);
await buildLifeline(join(dir, "lifeline.js"));
const life = startLifeline({ js: join(dir, "lifeline.js"), dir, pgids, log: () => {} });
const mp = mcpPaths({ root: join(runDir, "..", "root"), run: runDir, logs: join(runDir, "..", "logs"), pgids });
ensureMcpDirs(mp);
const host = { env: {}, mp, messageMax: 1 << 20, projectPaths: () => [], recheck() {}, stderr() {}, exited() {}, grace: () => ({ stdinMs: 100, termMs: 100 }), once() {} } as any;
const t = new HostStdioTransport({ id: "mlifeline02", argv: [process.execPath, join(import.meta.dir, "fake-mcp.ts"), "--ignore-sigterm", "--grandchild", join(runDir, "gc.pid")], cwd: "/", env: { PATH: "/usr/bin:/bin" }, nonce: newNonce() }, host);
await t.start();
console.log(JSON.stringify({ leader: t.processId, lifeline: life.pid }));
setInterval(() => {}, 1 << 30);
