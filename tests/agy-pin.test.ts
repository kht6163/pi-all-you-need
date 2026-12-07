// (Stage 10.5r, SR5 O9) The agy file an approval pins (src/features/antigravity.ts approval): the owner's settings name a
// path (or none: the PATH's first agy), so a user-writable agy swapped after the approval ran without a new one. Now the
// approval pins its realpath, identity and sha256; other bytes at the same path, or another file the settings now find,
// leave the approval "changed" (no run; the agent is told why) until the owner approves again, which trusts the file
// there then. An approval an older piayn wrote (no pin) pins the file at its first check. Only files in a temp folder
// run nothing (the service is asked, never agy). Run: bun test tests/agy-pin.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AntigravityService } from "../src/features/antigravity.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-agy-pin-");

function service(name: string, env: Record<string, string>) {
  const data = join(tmp, name, "data");
  mkdirSync(data, { recursive: true });
  const deps: any = {
    tasks: {}, extensions: { isEnabled: () => true }, log: () => {}, dataDir: data, agent: () => ({}),
    env, hostHome: join(tmp, name, "host-home"), runDir: join(data, "run"), pgids: join(data, "run", "pgids"),
  };
  return { svc: new AntigravityService(deps), deps, file: join(data, "antigravity", "settings.json") };
}

describe("the agy file an approval pins", () => {
  test("other bytes at the approved path, or another agy found: changed (no run, its own message); approving again trusts the file; an older approval is pinned at its check", async () => {
    const bin = join(tmp, "bin");
    mkdirSync(bin, { recursive: true });
    const agy = join(bin, "agy");
    writeFileSync(agy, "#!/bin/sh\necho agy 1\n", { mode: 0o755 });
    const { svc, deps, file } = service("one", { PATH: `${bin}:/usr/bin:/bin` });
    expect(svc.approve(svc.hash())).toBe(true);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect(saved.approved.bin).toMatchObject({ path: agy, real: agy, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(svc.approval()).toBe("approved");
    // the same path, other bytes
    writeFileSync(agy, "#!/bin/sh\necho swapped\n");
    expect(svc.approval()).toBe("changed");
    const why = await svc.prepare("1", { action: "start", task: "Look at the notes." } as any);
    expect(typeof why === "string" && why.includes("agy_pin_changed")).toBe(true);
    // the owner approves again: the file there now
    expect(svc.approve(svc.hash())).toBe(true);
    expect(svc.approval()).toBe("approved");
    // another agy the settings find now (an earlier PATH entry): changed
    const other = join(tmp, "other");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "agy"), "#!/bin/sh\necho swapped\n", { mode: 0o755 });
    deps.env.PATH = `${other}:${bin}:/usr/bin:/bin`;
    expect(svc.approval()).toBe("changed");
    deps.env.PATH = `${bin}:/usr/bin:/bin`;
    expect(svc.approval()).toBe("approved");
    // an approval an older piayn wrote (no pin): pinned at its first check, then held to it
    const older = JSON.parse(readFileSync(file, "utf8"));
    delete older.approved.bin;
    writeFileSync(file, JSON.stringify(older));
    const again = service("one", { PATH: `${bin}:/usr/bin:/bin` });
    expect(again.svc.approval()).toBe("approved");
    expect(JSON.parse(readFileSync(again.file, "utf8")).approved.bin).toMatchObject({ path: agy, real: agy, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    writeFileSync(agy, "#!/bin/sh\necho agy 3\n");
    expect(again.svc.approval()).toBe("changed");
  });
});
