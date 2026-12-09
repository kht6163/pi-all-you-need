// (Stage 6.5m, D354) scripts/qa.sh's servers and CLI calls never see the developer's HOME, Pi folder or gh: every
// `bin/piayn.ts` it runs goes through ISOLATE (a HOME of the run's own under its QA root, PI_CODING_AGENT_DIR, PIAYN_GH
// and GH_CONFIG_DIR naming nothing, no GH_TOKEN / GITHUB_TOKEN), since a server reads $HOME/.pi/agent and asks gh for
// its token to mask them (src/host-keys.ts), and PR watch and push would run the signed-in gh. The one exception is
// phase B's import of the owner's models.json, marked so. The script itself is not run here (it starts servers on a
// Tailscale address and reads ~/.piayn in its last step: the owner's to run). Run: bun test tests/qa-script.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SESSION_VARS } from "./helpers/env.ts";
import { NO_UPDATE } from "./helpers/server.ts";

const QA = readFileSync(join(ROOT, "scripts", "qa.sh"), "utf8");
const lines = QA.split("\n");

describe("scripts/qa.sh", () => {
  test("ISOLATE: a HOME under the QA root, no Pi folder, no gh, no gh token, no update check, none of the login session's variables (the tests' SESSION_VARS); defined before any use", () => {
    const def = lines.findIndex((l) => l.startsWith("ISOLATE=("));
    expect(def).toBeGreaterThan(0);
    const unset = ["GH_TOKEN", "GITHUB_TOKEN", ...SESSION_VARS].map((v) => `-u ${v}`).join(" ");
    expect(lines[def]).toBe(`ISOLATE=(env ${unset} HOME="$QHOME" PI_CODING_AGENT_DIR=/nonexistent/piayn-qa-pi-agent PIAYN_GH=/nonexistent/piayn-qa-gh GH_CONFIG_DIR=/nonexistent/piayn-qa-gh-config ${Object.entries(NO_UPDATE).map(([k, v]) => `${k}=${v}`).join(" ")})`); // (Stage 10.9o) no update check
    expect(lines.slice(0, def).some((l) => l.startsWith('QHOME=$QROOT/home; mkdir -p "$QHOME"'))).toBe(true);
    expect(lines.slice(0, def).some((l) => l.includes("ISOLATE[@]"))).toBe(false);
  });

  test("every bin/piayn.ts it runs goes through ISOLATE, but phase B's import of the owner's models.json", () => {
    const runs = lines.map((l, i) => [i + 1, l] as const).filter(([, l]) => l.includes('"$REPO/bin/piayn.ts"'));
    expect(runs.length).toBeGreaterThan(8);
    const bare = runs.filter(([, l]) => !/"\$\{ISOLATE\[@\]\}" (?:[A-Z_]+=\S* )*"\$BUN" "\$REPO\/bin\/piayn\.ts"/.test(l));
    expect(bare.map(([n, l]) => `${n}: ${l.trim()}`)).toEqual([expect.stringContaining('init --import-pi --force --home "$QH"')]);
    expect(bare[0]![1]).toContain("# (the owner's ~/.pi/agent/models.json: phase B's one read of it)");
    // the piayn() helper (init, token) too; no other bun runs piayn
    expect(QA).toContain('piayn(){ "${ISOLATE[@]}" "$BUN" "$REPO/bin/piayn.ts" "$@" --home "$QH"; }');
    expect(QA).not.toMatch(/--workspace "\$HOME"/);
  });

  test("bash -n: the script parses", () => {
    const r = Bun.spawnSync(["bash", "-n", join(ROOT, "scripts", "qa.sh")]);
    expect([r.exitCode, r.stderr.toString()]).toEqual([0, ""]);
  });
});
