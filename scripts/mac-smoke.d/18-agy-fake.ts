// 18 (stage-2-3.md §7, D515): Antigravity with the fake agy (tests/fixtures/fake-agy through a wrapper: the fixture's
// own #! names /usr/local/bin/bun): the switch turns on (no platform refusal) and the settings sheet's lookups run —
// `agy --version` (the spec's version line) and `agy models` — as host launches without setpriv.
import { join } from "node:path";
import { FIX, bunWrapper, get, must, serve, switchOn, type Step } from "./_lib.ts";

export default {
  n: 18, name: "agy-fake", limitMs: 60_000,
  async run() {
    await serve({ env: { PIAYN_AGY: bunWrapper("agy", join(FIX, "fake-agy")) } });
    await switchOn("antigravity");
    const spec = await get("/api/antigravity/spec");
    must(spec.status === 200 && spec.t.includes("0.0.0-fake"), `spec (agy --version): ${spec.status} ${spec.t.slice(0, 300)}`);
    const models = await get("/api/antigravity/models");
    must(models.status === 200 && Array.isArray(models.j.models), `models: ${models.status} ${models.t.slice(0, 200)}`);
    await switchOn("antigravity", false);
    return `version agy 0.0.0-fake, ${models.j.models.length} model(s)`;
  },
} satisfies Step;
