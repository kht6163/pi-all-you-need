// The archify tool (Stage 3.8q, D157; Stage 3.8r, D158; src/archify-tool.ts): offered while the archify switch is on; a
// call writes the candidate it is given to <name>/candidate.json in the session's Archify folder and runs Archify's
// finalize there through the project sandbox, its item carrying the card's outcome (status, type, artifact, gates); a
// failing candidate comes back as an error naming the file to edit, and the same name without a candidate finalizes the
// edited file; bad arguments are refused before anything runs or is written; archifyCall keeps only what the card may show.
// Explicit only (Stage 3.9h, D170): the tool refuses in a session whose user has not sent /skill:archify (a fork that
// keeps the history keeps it). Stub server, real sandbox (and Chrome when present).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { archifyCall, NOT_INVOKED } from "../src/archify-tool.ts";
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
  let s: Srv, c: ReturnType<typeof client>, sid = "", folder = "", pid = "";
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    s = await startServer({ home: join(tmp, "home"), env: { HOME: join(tmp, "fake-home") } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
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

  test("explicit only: refused until the user sends /skill:archify; a fork keeps it, another session has not got it", async () => {
    const early = { type: "workflow", name: "early", candidate: "{}" };
    const refused = await call(early);
    expect([refused.status, refused.output, refused.archify]).toEqual(["error", NOT_INVOKED, undefined]);
    expect(existsSync(folder)).toBe(false); // (nothing made or written)
    const [t] = await runTools(c, sid, `/skill:archify STUB_TOOL:archify ${JSON.stringify(early)}`, 120_000);
    expect([t.status, String(t.output).split(" (")[0], existsSync(join(folder, "early", "candidate.json"))]).toEqual(["error", "finalize workflow: fail", true]);
    const other = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await runTools(c, other, `STUB_TOOL:archify ${JSON.stringify(early)}`))[0].output).toBe(NOT_INVOKED);
    // a fork at a later message (Resend): its history holds the /skill:archify request
    await tools();
    const st = (await c.get(`/api/sessions/${sid}/state`)).j;
    const entryId = [...st.items].reverse().find((x: any) => x.type === "user" && x.text === "STUB_TOOLS").entryId;
    const f = await c.post(`/api/sessions/${sid}/resend`, { entryId });
    expect(f.status).toBe(201);
    await waitReply(c, String(f.j.id), "tools=");
    const [ft] = await runTools(c, String(f.j.id), `STUB_TOOL:archify ${JSON.stringify(early)}`, 120_000);
    expect(String(ft.output).split(" (")[0]).toBe("finalize workflow: fail");
  }, 200000);

  test(`a candidate passed in the call: written to <name>/candidate.json, finalize passes, the item's archify holds the card${CHROME ? " (browser check included)" : ""}`, async () => {
    const t = await call({ type: "workflow", name: "workflow-demo-20261025-120000", candidate: readFileSync(EXAMPLE, "utf8") });
    expect(t.status).toBe("done");
    const dir = join(folder, "workflow-demo-20261025-120000"), artifact = join(dir, "workflow-demo-20261025-120000.html");
    expect(t.archify).toEqual({ status: "pass", type: "workflow", artifact, gates: { validate: "pass", deliver: "pass", check: "pass", "browser-check": CHROME ? "pass" : "skipped" }, diagnostics: 0 });
    expect(t.output).toStartWith(`finalize workflow: pass (validate pass, deliver pass, check pass, browser-check ${CHROME ? "pass" : "skipped"}). Candidate: ${join(dir, "candidate.json")}. Artifact: ${artifact}.`);
    expect(t.output).toContain("Receipt:\n{");
    expect(readFileSync(join(dir, "candidate.json"), "utf8")).toBe(readFileSync(EXAMPLE, "utf8"));
    expect(readFileSync(artifact, "utf8")).toContain("<html");
  }, 130000);

  test("a broken candidate: an error naming the file to edit; edited, the same name without a candidate passes; candidatePath", async () => {
    const t = await call({ type: "workflow", name: "fix-me", candidate: '{"meta":{}}' });
    expect(t.status).toBe("error");
    expect(t.archify?.gates?.validate).not.toBe("pass");
    expect(t.output).toContain(`Candidate: ${join(folder, "fix-me", "candidate.json")}.`);
    expect(t.output).toContain('Repair: edit the candidate file and call again with name "fix-me"');
    writeFileSync(join(folder, "fix-me", "candidate.json"), readFileSync(EXAMPLE)); // (the model's edit)
    const again = await call({ type: "workflow", name: "fix-me" });
    expect([again.status, again.archify?.status, again.archify?.artifact]).toEqual(["done", "pass", join(folder, "fix-me", "fix-me.html")]);
    mkdirSync(join(P, "docs"), { recursive: true });
    writeFileSync(join(P, "docs", "flow.json"), readFileSync(EXAMPLE));
    const other = await call({ type: "workflow", name: "from-docs", candidatePath: join(P, "docs", "flow.json") });
    expect([other.status, other.archify?.artifact]).toEqual(["done", join(folder, "from-docs", "from-docs.html")]);
  }, 200000);

  test("bad arguments: refused before anything runs or is written", async () => {
    for (const [args, want] of [
      [{ type: "pie", name: "a" }, ""], // (the harness's schema check refuses it first)
      [{ type: "workflow", name: "../up", candidate: "{}" }, "Not run: name is a folder name"],
      [{ type: "workflow", name: "Upper", candidate: "{}" }, "Not run: name is a folder name"],
      [{ type: "workflow", name: "a", candidate: "   " }, "Not run: candidate is the candidate's text"],
      [{ type: "workflow", name: "a", candidate: "{}", candidatePath: "x.json" }, "Not run: pass candidate or candidatePath, not both."],
      [{ type: "workflow", name: "a", candidatePath: "--help" }, "Not run: candidatePath is a path"],
      [{ type: "workflow", name: "a", candidate: "{}", repoRoot: "-x" }, "Not run: repoRoot is a path"],
      [{ type: "workflow", name: "a", candidate: "{}", outDir: "../x" }, "Not run: outDir is a folder name"],
    ] as const) {
      const r = await call(args);
      expect([r.status, String(r.output).slice(0, want.length)]).toEqual(["error", want]);
      if (!want) expect(String(r.output)).toContain("Valid");
      expect(r.archify).toBeUndefined();
    }
    expect(existsSync(join(folder, "a"))).toBe(false);
    expect(existsSync(join(folder, "..", "up"))).toBe(false);
  }, 130000);
});
