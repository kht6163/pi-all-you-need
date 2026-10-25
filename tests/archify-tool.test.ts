// The archify tool (Stage 3.8q, D157, src/archify-tool.ts): offered while the archify switch is on; a call runs Archify's
// finalize in the session's Archify folder through the project sandbox and its item carries the card's outcome
// (status, type, artifact, gates); a failing candidate comes back as an error with its receipt; bad arguments are refused
// before anything runs; archifyCall keeps only what the card may show. Stub server, real sandbox (and Chrome when present).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { archifyCall } from "../src/archify-tool.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, stubTools, waitReply } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-archify-tool-");
const P = join(tmp, "proj");
const EXAMPLE = join(import.meta.dir, "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");
const CHROME = existsSync("/opt/google/chrome/chrome");

describe("archifyCall", () => {
  test("keeps known words, an absolute artifact path and a count; drops the rest", () => {
    expect(archifyCall({ archify: { status: "pass", type: "workflow", artifact: "/p/x.html", gates: { validate: "pass", deliver: "pass", other: "pass", check: "<b>" }, diagnostics: 2, extra: 1 } }))
      .toEqual({ status: "pass", type: "workflow", artifact: "/p/x.html", gates: { validate: "pass", deliver: "pass" }, diagnostics: 2 });
    expect(archifyCall({ archify: { status: "pass", type: "workflow", artifact: "rel.html", gates: {}, diagnostics: -1 } })).toEqual({ status: "pass", type: "workflow", gates: {}, diagnostics: 0 });
    for (const d of [undefined, {}, { archify: { status: "Pass!", type: "workflow" } }, { archify: { status: "pass" } }]) expect(archifyCall(d)).toBeUndefined();
  });
});

describe("the archify tool over HTTP", () => {
  let s: Srv, c: ReturnType<typeof client>, sid = "", folder = "";
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    s = await startServer({ home: join(tmp, "home"), env: { HOME: join(tmp, "fake-home") } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    sid = String((await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
    folder = join(P, ".piayn", "archify", sid);
  });
  afterAll(() => s?.stop());
  const tools = async () => { await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_TOOLS" }); return stubTools((await waitReply(c, sid, "tools=")).text).names; };
  const call = async (args: unknown) => (await runTools(c, sid, `STUB_TOOL:archify ${JSON.stringify(args)}`, 120_000))[0];

  test("offered while the switch is on, not while it is off", async () => {
    expect(await tools()).toContain("archify");
    expect((await c.post("/api/extensions", { id: "archify", on: false })).status).toBe(200);
    expect(await tools()).not.toContain("archify");
    expect((await c.post("/api/extensions", { id: "archify", on: null })).status).toBe(200);
    expect(await tools()).toContain("archify");
  }, 30000);

  test(`a good candidate: finalize passes in the session's folder; the item's archify holds the card${CHROME ? " (browser check included)" : ""}`, async () => {
    mkdirSync(join(folder, "workflow-demo"), { recursive: true }); // (the folder exists: the tools call above showed the section)
    writeFileSync(join(folder, "workflow-demo", "candidate.json"), readFileSync(EXAMPLE));
    const t = await call({ type: "workflow", candidate: "workflow-demo/candidate.json", output: "workflow-demo/demo.html" });
    expect(t.status).toBe("done");
    const artifact = join(folder, "workflow-demo", "demo.html");
    expect(t.archify).toEqual({ status: "pass", type: "workflow", artifact, gates: { validate: "pass", deliver: "pass", check: "pass", "browser-check": CHROME ? "pass" : "skipped" }, diagnostics: 0 });
    expect(t.output).toStartWith(`finalize workflow: pass (validate pass, deliver pass, check pass, browser-check ${CHROME ? "pass" : "skipped"}). Artifact: ${artifact}.`);
    expect(t.output).toContain("Receipt:\n{");
    expect(readFileSync(artifact, "utf8")).toContain("<html");
  }, 130000);

  test("a broken candidate: an error with the failed gate and its receipt; bad arguments: refused before running", async () => {
    writeFileSync(join(folder, "bad.json"), '{"meta":{}}');
    const t = await call({ type: "workflow", candidate: "bad.json", output: "bad.html" });
    expect(t.status).toBe("error");
    expect(t.archify?.status).not.toBe("pass");
    expect(t.archify?.gates?.validate).not.toBe("pass");
    expect(t.output).toContain("Repair the candidate and call again.");
    for (const [args, want] of [
      [{ type: "pie", candidate: "a.json", output: "a.html" }, ""], // (the harness's schema check refuses it first)
      [{ type: "workflow", candidate: "--help", output: "a.html" }, "Not run: candidate and output"],
      [{ type: "workflow", candidate: "a.json", output: "a.html", repoRoot: "-x" }, "Not run: repoRoot is a path"],
    ] as const) {
      const r = await call(args);
      expect([r.status, String(r.output).slice(0, want.length)]).toEqual(["error", want]);
      if (!want) expect(String(r.output)).toContain("Valid");
      expect(r.archify).toBeUndefined();
    }
  }, 130000);
});
