// (Stage 10.5v, D522, user decision 2026-12-07: "no version pin for agy either") The approval of how piayn runs
// Antigravity is its settings' hash only (D451): agy's own file is not pinned, so other bytes at its path (an update)
// or another agy the settings find keep the approval; 10.5r's pin (`approved.bin`) in a file it wrote is read by nothing
// and goes at the next save. Only files in a temp folder run nothing (the service is asked, never agy).
// Run: bun test tests/agy-pin.test.ts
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

describe("agy's file is not pinned", () => {
  test("other bytes at the approved path, or another agy found: still approved; a 10.5r pin in the file is ignored and dropped", async () => {
    const bin = join(tmp, "bin");
    mkdirSync(bin, { recursive: true });
    const agy = join(bin, "agy");
    writeFileSync(agy, "#!/bin/sh\necho agy 1\n", { mode: 0o755 });
    const { svc, deps, file } = service("one", { PATH: `${bin}:/usr/bin:/bin` });
    expect(svc.approve(svc.hash())).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8")).approved.bin).toBeUndefined();
    // an update of agy (the same path, other bytes)
    writeFileSync(agy, "#!/bin/sh\necho agy 2\n");
    expect(svc.approval()).toBe("approved");
    const why = await svc.prepare("1", { action: "start", task: "Look at the notes." } as any);
    expect(typeof why === "string" && why.includes("agy_pin_changed")).toBe(false);
    // another agy the settings find now (an earlier PATH entry)
    const other = join(tmp, "other");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "agy"), "#!/bin/sh\necho other\n", { mode: 0o755 });
    deps.env.PATH = `${other}:${bin}:/usr/bin:/bin`;
    expect(svc.approval()).toBe("approved");
    // a file 10.5r wrote (a pin of other bytes): approved, the pin gone at the next save
    const older = JSON.parse(readFileSync(file, "utf8"));
    older.approved.bin = { path: agy, real: agy, identity: "1:2", sha256: "0".repeat(64) };
    writeFileSync(file, JSON.stringify(older));
    const again = service("one", { PATH: `${bin}:/usr/bin:/bin` });
    expect(again.svc.approval()).toBe("approved");
    expect(again.svc.approve(again.svc.hash())).toBe(true);
    expect(JSON.parse(readFileSync(again.file, "utf8")).approved.bin).toBeUndefined();
  });
});
