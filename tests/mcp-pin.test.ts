// The pinned files' check (Stage 5.5h, src/mcp/host.ts checkPinnedFiles): the command kind's pin (commandPin) and the
// npm / pypi kinds' (src/mcp/install.ts packagePin) check their recorded files the same way — a malformed entry, a
// path whose realpath is not the recorded one (a link pointed elsewhere), a file gone, another sha256: pin_changed; the
// same bytes under a new identity: in place, the identity updated in install.json (entryIdentity the first file's).
// One table, both callers, every state (it passes on the code before the shared check too, 54e8669); what differs
// stays each caller's: the command pin also refuses a file its arguments name now that was not pinned, the package pin
// answers needs_install without a record or files.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpHome } from "./helpers/env.ts";
import { fileIdentity } from "../src/github.ts";
import { sha256hex } from "../src/mcp/config.ts";
import { commandPin, installFile, mcpPaths } from "../src/mcp/host.ts";
import { packagePin, specHash } from "../src/mcp/install.ts";
import type { McpServer } from "../src/mcp/types.ts";

const tmp = tmpHome("mcp-pin");
const mp = mcpPaths({ root: join(tmp, "home"), run: join(tmp, "run"), logs: join(tmp, "logs") });

let n = 0;
/** A folder with one pinned file f (and a link to it when `link`), its install.json written for `kind`. */
function setup(kind: "command" | "npm", link = false) {
  const dir = join(tmp, `case-${++n}`);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "server.py");
  writeFileSync(f, "print(1)\n");
  const asWritten = link ? join(dir, "current.py") : f;
  if (link) symlinkSync(f, asWritten);
  const id = `pin${n}`;
  const files = [{ asWritten, path: f, identity: fileIdentity(f)!, sha256: sha256hex(readFileSync(f)) }];
  const s = (kind === "command"
    ? { id, install: { seq: 0 }, approval: { hash: "h".repeat(64) }, stdio: { launch: { kind: "command", command: asWritten, args: [] }, resolved: { command: asWritten }, env: [] } }
    : { id, install: { seq: 0 }, stdio: { launch: { kind: "npm", package: "srv", version: "1.0.0" }, resolved: { node: "/x/node", npm: "/x/npm" }, allowInstallScripts: false, env: [] } }) as unknown as McpServer;
  const rec = kind === "command"
    ? { seq: 0, approval: "h".repeat(64), specHash: "x", kind: "command", entry: f, entryIdentity: files[0]!.identity, sha256: files[0]!.sha256, files, at: 1 }
    : { seq: 0, specHash: specHash(s), kind: "npm", entry: f, entryIdentity: files[0]!.identity, sha256: files[0]!.sha256, files, at: 1 };
  mkdirSync(join(mp.pkgs, id), { recursive: true });
  writeFileSync(installFile(mp, id), JSON.stringify(rec));
  return { s, f, dir, asWritten, rec: () => JSON.parse(readFileSync(installFile(mp, id), "utf8")) };
}
const pinOf = (kind: "command" | "npm", s: McpServer) => (kind === "command" ? commandPin(s, mp, null) : packagePin(s, mp));

describe("the pinned files' check: the same answers for the command pin and the package pin", () => {
  for (const kind of ["command", "npm"] as const) {
    test(`${kind}: in place, moved with the same bytes, changed, gone, re-linked, malformed`, () => {
      const same = setup(kind);
      const before = same.rec();
      expect([pinOf(kind, same.s), same.rec()]).toEqual([null, before]); // nothing written
      // the same bytes under a new identity (rewritten, another mtime): in place, the new identity recorded
      const moved = setup(kind);
      writeFileSync(moved.f, "print(1)\n");
      utimesSync(moved.f, new Date(1_000_000), new Date(1_000_000));
      const id = fileIdentity(moved.f)!;
      expect(id).not.toBe(moved.rec().files[0].identity);
      expect(pinOf(kind, moved.s)).toBe(null);
      expect([moved.rec().files[0].identity, moved.rec().entryIdentity]).toEqual([id, id]);
      expect(pinOf(kind, moved.s)).toBe(null); // and in place from then on
      const changed = setup(kind);
      writeFileSync(changed.f, "print('evil')\n");
      const changedRec = changed.rec();
      expect([pinOf(kind, changed.s), changed.rec()]).toEqual(["pin_changed", changedRec]);
      const gone = setup(kind);
      unlinkSync(gone.f);
      expect(pinOf(kind, gone.s)).toBe("pin_changed");
      const relinked = setup(kind, true);
      expect(pinOf(kind, relinked.s)).toBe(null);
      writeFileSync(join(relinked.dir, "other.py"), "print(1)\n"); // the same bytes, but not the pinned file
      unlinkSync(relinked.asWritten);
      symlinkSync(join(relinked.dir, "other.py"), relinked.asWritten);
      expect(pinOf(kind, relinked.s)).toBe("pin_changed");
      const bad = setup(kind);
      writeFileSync(installFile(mp, bad.s.id), JSON.stringify({ ...bad.rec(), files: [{ asWritten: 1, path: bad.f }] }));
      expect(pinOf(kind, bad.s)).toBe("pin_changed");
    });
  }

  test("what stays each caller's: the package pin's needs_install, the command pin's newly named file", () => {
    const none = setup("npm");
    writeFileSync(installFile(mp, none.s.id), JSON.stringify({ ...none.rec(), files: [] }));
    expect(packagePin(none.s, mp)).toBe("needs_install");
    const later = setup("command");
    const script = join(later.dir, "later.py");
    writeFileSync(script, "print(2)\n");
    const s = { ...later.s, stdio: { ...later.s.stdio!, launch: { ...later.s.stdio!.launch, args: [script] } } } as McpServer;
    expect(commandPin(s, mp, null)).toBe("pin_changed");
  });
});
