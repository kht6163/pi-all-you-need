// Writes tests/fixtures/request-bytes.json (Stage 6.2a, D344): the request bodies piayn's own providers send in the
// cases of tests/helpers/request-bytes.ts, with this checkout's pi-ai. Run it only on purpose: when a change is meant to
// alter what a model receives (and its D says so), or to pin a new case; tests/request-bytes.test.ts compares against it.
//
//   bun scripts/request-bytes-fixture.ts [out.json]     (default tests/fixtures/request-bytes.json)
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { requestBytes } from "../tests/helpers/request-bytes.ts";

cleanEnv();
const KEY_ENV = "PIAYN_REQUEST_BYTES_KEY";
process.env[KEY_ENV] = "request-bytes-key";
const out = process.argv[2] ?? join(ROOT, "tests/fixtures/request-bytes.json");
const cases = await requestBytes(KEY_ENV);
writeFileSync(out, JSON.stringify(cases, null, 1) + "\n");
console.log(`${Object.keys(cases).length} cases, ${Object.values(cases).flat().length} requests -> ${out}`);
