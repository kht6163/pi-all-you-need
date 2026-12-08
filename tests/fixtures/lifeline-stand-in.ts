// A stand-in for the server's second-stage launches (Stage 10.5e, D515; tests/lifeline-marks.test.ts): starts its
// lifeline as the server does (src/lifeline.ts, data/run/lifeline under <runDir>), then one launch, prints a JSON line
// once it runs and waits to be killed. argv: <kind> <runDir> <tag>; kind:
//  - hostrun: src/host-launch.ts hostRun of `/bin/sh -c 'setsid sleep 6021.<tag> & sleep 6022.<tag>'` (a child that
//    left its session while its parent still runs: below the leader);
//  - mcp: an MCP run record (data/run/mcp/runs/<nonce>.json) and a setsid `sleep 6023.<tag>` carrying
//    PIAYN_MCP_RUN=<nonce>, under no pidfile (a server's descendant that left its group, its parent gone).
// The lifeline gets PIAYN_LIFELINE_NO_MARKS from this process' environment (startLifeline). (Stage 10.6d) setsid is
// tests/fixtures/own-session (setsid(1)'s shape on Linux and macOS, which has no setsid command).
import { spawn } from "node:child_process";
import { join } from "node:path";
import { buildLifeline, lifelineDir, startLifeline, writeNonces } from "../../src/lifeline.ts";
import { hostRun } from "../../src/host-launch.ts";
import { newNonce, writeRun } from "../../src/mcp/procs.ts";
import { ensureMcpDirs, mcpPaths } from "../../src/mcp/host.ts";

const [kind, runDir, tag] = process.argv.slice(2) as [string, string, string];
const ownSession = `'${join(import.meta.dir, "own-session")}'`;
const dir = lifelineDir(runDir), pgids = join(runDir, "pgids");
writeNonces(dir, [newNonce()]);
await buildLifeline(join(dir, "lifeline.js"));
const life = startLifeline({ js: join(dir, "lifeline.js"), dir, pgids, log: () => {} });
if (kind === "hostrun") {
  void hostRun({ argv: ["/bin/sh", "-c", `${ownSession} sleep 6021.${tag} & sleep 6022.${tag}`], env: { PATH: "/usr/bin:/bin" }, cwd: "/", pgids, tag: "test", timeoutMs: 600_000, maxBytes: 1024 }).catch(() => {});
} else if (kind === "mcp") {
  const mp = mcpPaths({ root: join(runDir, "..", "root"), run: runDir, logs: join(runDir, "..", "logs"), pgids });
  ensureMcpDirs(mp);
  const nonce = newNonce();
  writeRun(mp, nonce, { id: "mlifeline01", createdAt: Date.now() });
  // (setsid through a shell that exits at once: the sleep's parent is gone, it is in no pidfile's group or tree)
  spawn("/bin/sh", ["-c", `${ownSession} sleep 6023.${tag} > /dev/null 2>&1 < /dev/null &`], { env: { PATH: "/usr/bin:/bin", PIAYN_MCP_RUN: nonce }, stdio: "ignore" });
} else throw new Error(`unknown kind ${kind}`);
console.log(JSON.stringify({ started: true, lifeline: life.pid }));
setInterval(() => {}, 1 << 30);
