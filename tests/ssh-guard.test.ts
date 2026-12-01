// The SSH config guard (Stage 3.9c, D162; the wiki's SSH remote projects design §5.6, Q9): before every ssh that reads
// a config the static scan (src/ssh/config-scan.ts) must be able to check the owner's config; one it cannot is
// config_error {detail}, read again at each check. No project is compared since Stage 6.6a (D355; D354 for gh, push and
// MCP): a local project holding $PIAYN_HOME or the ssh folders stops no host (tests/ssh-routes.test.ts "(Stage 6.6a,
// D355)"). The remote helper bundle stays pinned at the server's start (Stage 3.9j, D172): a project at the piayn
// checkout changes no byte a host runs before a restart (tests/ssh-helper.test.ts "pinned").
// Run:
//   bun test tests/ssh-guard.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createSshGuard } from "../src/ssh/guard.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-guard-");
const ext = join(tmp, "ext");
const keys = join(tmp, "keys");
const progs = join(tmp, "progs");
for (const d of [ext, keys, progs]) mkdirSync(d, { recursive: true });
writeFileSync(join(progs, "hop"), "#!/bin/sh\n", { mode: 0o755 });
writeFileSync(join(ext, "more.conf"), "UserKnownHostsFile ~/.kh/known\n");

/** A server home, a fake account whose config names files outside ~/.ssh. */
function world(config = [`Include ${join(ext, "more.conf")}`, `IdentityFile ${join(keys, "id")}`, `ProxyCommand ${join(progs, "hop")} %h`, ""].join("\n")) {
  const root = join(tmp, `w-${Math.random().toString(36).slice(2)}`);
  const home = join(root, "piayn-home"), acct = join(root, "acct");
  for (const d of [home, join(acct, ".ssh"), join(home, SSH_PATHS.run)]) mkdirSync(d, { recursive: true });
  const file = join(acct, ".ssh", "config");
  writeFileSync(file, config);
  const guard = createSshGuard({ home, env: {}, userHome: acct, user: "alice" });
  return { root, home, acct, file, guard };
}

describe("createSshGuard", () => {
  test("a config the scan can check (an Include, files and a program outside ~/.ssh): ok", () => {
    expect(world().guard.check()).toEqual({ ok: true });
  });

  test("a config the scan cannot check is config_error {detail}; fixed, ok again (the config is read at each check)", () => {
    const w = world(`ProxyCommand no-such-proxy-${TAG} %h\n`);
    const a = w.guard.check();
    expect([a.ok, (a as any).reason, String((a as any).detail).includes("is not on /usr/bin:/bin")]).toEqual([false, "config_error", true]);
    writeFileSync(w.file, `ProxyCommand ${join(progs, "hop")} %h\n`);
    expect(w.guard.check()).toEqual({ ok: true });
  });

  test("the remote helper bundle is pinned when the server starts (Stage 3.9j, D172): whatever the switch, before the transport, never built again", () => {
    // a project at the piayn checkout (piayn developed in piayn) changes no byte a host runs before a restart
    const feature = readFileSync(join(import.meta.dir, "..", "src", "features", "ssh.ts"), "utf8");
    const reg = feature.slice(feature.indexOf("export function registerSshRoutes"));
    expect(reg.indexOf("remoteHelperBundle().catch(")).toBeGreaterThan(0);
    expect(reg.indexOf("remoteHelperBundle().catch(")).toBeLessThan(reg.indexOf("createSshTransport("));
    const client = readFileSync(join(import.meta.dir, "..", "src", "ssh", "helper-client.ts"), "utf8");
    const fn = client.slice(client.indexOf("export function remoteHelperBundle"), client.indexOf("export function remoteHelperBundle") + 200);
    expect(fn).not.toContain("pinned = undefined");
  });
});
