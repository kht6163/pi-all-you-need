// A stand-in for the server (Stage 6.4a, tests/host-pdeath.test.ts; Stage 5.8g's sandbox-stand-in.ts before): starts
// one command the way the server does and waits to be killed. argv: <kind> <runDir> <project folder> <tag>; kind: run
// (run()), long (spawnLong()), shell (the bash tool's shell script, started as pi-durable's NodeExecutionEnv starts a
// command: detached, `<shell> -c <command>`) or helper (Stage 6.4b: a file helper of the one pool, kept idle after its
// call; a stand-in helper that answers and does not end when its input does, as one stuck in a blocking call would
// not). The command is `sleep 600.<tag>`. Prints "started" once the spawn returned.
// (Stage 10.5b, D512) The commands die with it through its lifeline (src/lifeline.ts), started as the server starts
// one, with its marker; (c2) the stuck helper too: it carries the marker in its env and the lifeline sweeps it.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { buildLifeline, lifelineDir, startLifeline, writeNonces } from "../../src/lifeline.ts";
import { newNonce } from "../../src/mcp/procs.ts";
import { ProjectRunners, run, spawnLong } from "../../src/project-runner.ts";

const [kind, runDir, folder, tag] = process.argv.slice(2) as [string, string, string, string];
const nonce = newNonce(), dir = lifelineDir(runDir);
writeNonces(dir, [nonce]);
await buildLifeline(join(dir, "lifeline.js"));
startLifeline({ js: join(dir, "lifeline.js"), dir, pgids: join(runDir, "pgids"), log: () => {} });
const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), hostHome: folder, hostEnv: (h) => ({ PATH: "/usr/bin:/bin", HOME: h }), nonce });
const runner = runners.get({ id: "pstandinaaa", path: folder });
const cmd = ["sleep", `600.${tag}`];
if (kind === "run") void run(runner, cmd, { timeoutMs: 600_000 }).catch(() => {});
else if (kind === "long") await spawnLong(runner, cmd);
else if (kind === "shell") spawn(runner.shellPath, ["-c", cmd.join(" ")], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
else if (kind === "helper") {
  writeFileSync(join(runDir, "fs-helper.js"), `process.stdout.write(JSON.stringify({ ready: true }) + "\\n");
process.stdin.on("data", (d) => { for (const l of String(d).split("\\n").filter(Boolean)) process.stdout.write(JSON.stringify({ id: JSON.parse(l).id, r: { ok: true, value: true } }) + "\\n"); });
process.stdin.on("end", () => {});
setInterval(() => {}, 1 << 30);
`);
  const r = await runner.fs.call("exists", ["/"]);
  if (!r?.ok) throw new Error("the helper did not answer");
}
else throw new Error(`unknown kind ${kind}`);
console.log("started");
setInterval(() => {}, 1 << 30);
