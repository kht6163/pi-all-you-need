// Runs INSIDE the bwrap sandbox (bundled to data/run/fs-helper.js at server start). Serves the file operations of
// read/write/edit over JSON lines on stdin/stdout. Because it runs in the sandbox's mount namespace, where only the
// workspace (plus read-only /usr and a few /etc files) exists, a symlink swapped in after the host's path check can
// never reach ~/.pi, $PIAYN_HOME, ~/.ssh, etc.: there is nothing there to reach (no TOCTOU window to the host fs).
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

const workspace = process.argv[2]!;
const env: any = new NodeExecutionEnv({ cwd: workspace });
const readers = new Map<number, any>();
let nextReader = 1;

const enc = (v: unknown): unknown => {
  if (v instanceof Uint8Array) return { __b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
};
const dec = (v: any): any => (v && typeof v === "object" && typeof v.__b64 === "string" ? new Uint8Array(Buffer.from(v.__b64, "base64")) : v);
const result = (r: any) => (r && typeof r === "object" && "ok" in r)
  ? (r.ok ? { ok: true, value: enc(r.value) } : { ok: false, error: { code: r.error?.code ?? "unknown", message: String(r.error?.message ?? r.error), path: r.error?.path } })
  : { ok: true, value: enc(r) };

const ALLOWED = new Set(["absolutePath", "canonicalPath", "exists", "fileInfo", "readTextFile", "readTextLines", "readBinaryFile",
  "writeFile", "appendFile", "truncateFile", "flushFile", "createDir", "remove", "renameFile", "listDir"]);

async function call(m: string, a: any[]): Promise<unknown> {
  if (ALLOWED.has(m)) return result(await env[m](...a.map(dec), ctx));
  if (m === "openBinaryReader") {
    const r = await env.openBinaryReader(a[0], a[1], ctx);
    if (!r.ok) return result(r);
    const id = nextReader++;
    readers.set(id, r.value);
    return { ok: true, value: { handle: id } };
  }
  const reader = readers.get(a[0]);
  if (!reader) return { ok: false, error: { code: "invalid", message: "unknown reader" } };
  if (m === "r.info") return result(await reader.info(ctx));
  if (m === "r.read") return result(await reader.read(a[1], a[2], ctx));
  if (m === "r.scanLines") return result(await reader.scanLines(a[1], ctx));
  if (m === "r.close") { readers.delete(a[0]); await reader.close(ctx); return { ok: true, value: null }; }
  return { ok: false, error: { code: "not_supported", message: `unsupported ${m}` } };
}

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
    call(m, a ?? []).then(
      (r) => process.stdout.write(`${JSON.stringify({ id, r })}\n`),
      (e) => process.stdout.write(`${JSON.stringify({ id, r: { ok: false, error: { code: "unknown", message: String(e?.message ?? e) } } })}\n`),
    );
  }
});
process.stdin.on("end", () => process.exit(0));
process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
