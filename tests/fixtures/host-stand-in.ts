// A stand-in for the server (Stage 6.4a, tests/host-pdeath.test.ts; Stage 5.8g's sandbox-stand-in.ts before): starts
// one command the way the server does and waits to be killed. argv: <kind> <runDir> <project folder> <tag>; kind: run
// (run()), long (spawnLong()) or shell (the bash tool's shell script, started as pi-durable's NodeExecutionEnv starts a
// command: detached, `<shell> -c <command>`). The command is `sleep 600.<tag>`. Prints "started" once the spawn returned.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ProjectSandboxes, run, spawnLong } from "../../src/project-sandbox.ts";

const [kind, runDir, folder, tag] = process.argv.slice(2) as [string, string, string, string];
const sbs = new ProjectSandboxes({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), hostHome: folder, hostEnv: (h) => ({ PATH: "/usr/bin:/bin", HOME: h }) });
const sb = sbs.get({ id: "pstandinaaa", path: folder });
const cmd = ["sleep", `600.${tag}`];
if (kind === "run") void run(sb, cmd, { timeoutMs: 600_000 }).catch(() => {});
else if (kind === "long") await spawnLong(sb, cmd);
else if (kind === "shell") spawn(sb.shellPath, ["-c", cmd.join(" ")], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
else throw new Error(`unknown kind ${kind}`);
console.log("started");
setInterval(() => {}, 1 << 30);
