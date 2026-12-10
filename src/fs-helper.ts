// The file helper (bundled to data/run/fs-helper.js at server start): serves the file operations of read/write/edit
// over JSON lines on stdin/stdout, on this computer (Stage 6.4b, D351: one pool for every project, src/fs-pool.ts
// hostHelperPool). It is a process of its own so a FIFO, a device or a huge file can only hang or fill it, never the
// server (the per-call timeout kills it). (Until Stage 6.4b it ran in each project's bwrap sandbox, whose mount
// namespace held only the project: a symlink swapped in after the host's path check could reach nothing outside it.
// The file tools are not confined now, D348.)
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createFsOps } from "./fs-ops.ts";
import { LineSplitter } from "./line-split.ts";

export { MAX_FILE_BYTES } from "./fs-ops.ts";

// (Stage 11.3f, D571) The umask is the server's as it was started (piayn sets none): a file the tools write in a
// project gets the default mode, as one the commands write (entry-host.sh) or one written in a terminal.
const workspace = process.argv[2]!; // the project root
// The operations themselves (the guards, createNewFile, the readers) are src/fs-ops.ts, shared with the SSH remote helper.
const { call } = createFsOps(new NodeExecutionEnv({ cwd: workspace }));

// (Stage 11.4r, AU3 #14: O(n) — a 10 MiB write's line in 64 KiB chunks was looked through from its start each time)
const split = new LineSplitter(Infinity);
process.stdin.on("data", (chunk: Uint8Array) => {
  for (const line of split.push(chunk)) {
    if (!line) continue;
    const { id, m, a } = JSON.parse(line);
    if (m === "ping" && id === undefined) continue; // a keep-alive line (the remote helper's protocol): no answer
    call(m, a ?? []).then(
      (r) => process.stdout.write(`${JSON.stringify({ id, r })}\n`),
      (e) => process.stdout.write(`${JSON.stringify({ id, r: { ok: false, error: { code: "unknown", message: String(e?.message ?? e) } } })}\n`),
    );
  }
});
// (Stage 10.5b c2, D512) It ends by itself once its server is gone, on Linux and macOS alike (no parent-death signal
// in front of it any more): at the end of its input — the server's pipe closes when the server dies, even killed
// outright — and when its parent changes (looked at every second: a server killed while something else still holds
// that pipe). One stuck in a blocking call does neither; it carries the server's marker (PIAYN_RUN in the env it is
// given, src/project-runner.ts), which the lifeline and the next start sweep (src/reap.ts reapAll).
process.stdin.on("end", () => process.exit(0));
const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 1000).unref();
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
