// A stand-in for the server (Stage 5.8g, tests/sandbox-pdeath.test.ts): starts one sandbox the way the server does and
// waits to be killed. argv: <kind> <runDir> <project folder> <tag>; kind: run (run()), long (spawnLong()), helper (the
// file helper pool's own spawn: a call would wait for the helper's ready line) or shell (the bash tool's shell script,
// started as pi-durable's NodeExecutionEnv starts a command: detached, `<shell> -c <command>`). PIAYN_BWRAP may name a
// fake bwrap. Prints "started" once the spawn returned.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ProjectSandboxes, run, spawnLong } from "../../src/project-sandbox.ts";

const [kind, runDir, folder, tag] = process.argv.slice(2) as [string, string, string, string];
const sbs = new ProjectSandboxes({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), net: "off", homesDir: join(runDir, "homes") });
const sb = sbs.get({ id: "pstandinaaa", path: folder });
const cmd = ["sleep", `600.${tag}`];
if (kind === "run") void run(sb, cmd, { timeoutMs: 600_000 }).catch(() => {});
else if (kind === "long") await spawnLong(sb, cmd);
else if (kind === "helper") (sb.fs as any).spawnBwrap();
else if (kind === "shell") spawn(sb.shellPath, ["-c", cmd.join(" ")], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
else throw new Error(`unknown kind ${kind}`);
console.log("started");
setInterval(() => {}, 1 << 30);
