// Runs INSIDE the bwrap sandbox (bundled to data/run/fs-helper.js at server start). Serves the file operations of
// read/write/edit over JSON lines on stdin/stdout. Because it runs in the sandbox's mount namespace, where only the
// project folder (plus read-only /usr and a few /etc files) exists, a symlink swapped in after the host's path check can
// never reach a host path outside the project: there is nothing there to reach (no TOCTOU window to the host fs).
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createFsOps } from "./fs-ops.ts";

export { MAX_FILE_BYTES } from "./fs-ops.ts";

// The server's umask (077) is inherited: files written in a project are normal 644 files, as the bash sandbox's
// (entry.sh umask 022). The default workspace itself stays 700.
process.umask(0o022);
const workspace = process.argv[2]!; // the project root
// The operations themselves (the guards, createNewFile, the readers) are src/fs-ops.ts, shared with the SSH remote helper.
const { call } = createFsOps(new NodeExecutionEnv({ cwd: workspace }));

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let i: number;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line) continue;
    const { id, m, a } = JSON.parse(line);
    if (m === "ping" && id === undefined) continue; // a keep-alive line (the remote helper's protocol): no answer
    call(m, a ?? []).then(
      (r) => process.stdout.write(`${JSON.stringify({ id, r })}\n`),
      (e) => process.stdout.write(`${JSON.stringify({ id, r: { ok: false, error: { code: "unknown", message: String(e?.message ?? e) } } })}\n`),
    );
  }
});
process.stdin.on("end", () => process.exit(0));
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
