#!/usr/bin/env bun
// The real renderer for tests/webtools-render.test.ts (Stage 12.4i, D637 Q10; design §7.2): downloads Obscura's pinned
// release (src/webtools/obscura-pin.ts: URL and sha256) once into ~/.cache/piayn-test/obscura-<version>/<target>/ and
// prints the binary's path. The one place a test setup touches the internet; the tests themselves never download.
// CI caches that folder (actions/cache) and runs this before the suite. Usage: bun scripts/fetch-obscura.ts [--dir <d>]
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { OBSCURA_PINNED, rendererTarget } from "../src/webtools/obscura-pin.ts";
import { tarFile } from "../src/webtools/tar.ts";

const target = rendererTarget();
if (!target) { console.error(`no Obscura build for ${process.platform}-${process.arch}`); process.exit(2); }
const i = process.argv.indexOf("--dir");
const root = i > 0 ? process.argv[i + 1]! : join(homedir(), ".cache", "piayn-test");
const dir = join(root, `obscura-${OBSCURA_PINNED.version}`, target);
const exe = join(dir, "obscura");
if (!existsSync(join(dir, ".ok"))) {
  const a = OBSCURA_PINNED.assets[target];
  const r = await fetch(a.url, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) { console.error(`download failed: HTTP ${r.status}`); process.exit(1); }
  const gz = new Uint8Array(await r.arrayBuffer());
  const got = createHash("sha256").update(gz).digest("hex");
  if (got !== a.sha256) { console.error(`sha256 mismatch: got ${got}, pinned ${a.sha256}`); process.exit(1); }
  const bin = tarFile(gunzipSync(gz, { maxOutputLength: 512 * 1024 * 1024 }), "obscura", 128 * 1024 * 1024);
  if (!bin) { console.error("no obscura in the release"); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${exe}.part`, bin, { mode: 0o755 });
  chmodSync(`${exe}.part`, 0o755);
  renameSync(`${exe}.part`, exe);
  writeFileSync(join(dir, ".ok"), `${a.sha256}\n`);
}
console.log(exe);
