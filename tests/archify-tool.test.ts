// The archify tool (Stage 3.8q, D157; Stage 3.8r, D158; Stage 3.9m, D175; src/archify-tool.ts): offered while the
// archify switch is on; a call writes the candidate it is given to <name>/candidate.json in the session's Archify
// folder on the server ($PIAYN_HOME/data/archify/<id>) and runs Archify's finalize there on the host (host-launch.ts),
// its item carrying the card's outcome (status, type, artifact, gates); nothing lands in the project folder; a failing
// candidate comes back as an error asking for the corrected candidate, the same name without one finalizes the stored
// file again, candidatePath reads a project file as the file tools do, repoRoot binds a folder of the project
// read-only; bad arguments are refused before anything runs or is written; archifyCall keeps only what the card may show.
// Explicit only (Stage 3.9h, D170): the tool refuses in a session whose user has not sent /skill:archify (a fork that
// keeps the history keeps it); since Stage 4.1j (D198) it is deferred: not offered to the model until then (the
// tool's own refusal, NOT_INVOKED, stays behind that). Stub server, real finalize on the host, never a browser (Stage
// 10.5h, D521: ARCHIFY_CHROME "" always): a finalize delivers with every gate but the browser's, its status
// "skipped", the item done (geometry only: not a repair request).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { archifyCall, finalizeOutput } from "../src/archify-tool.ts";
import { maskClip, registerSecret } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, stubTools, waitReply } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-archify-tool-");
const P = join(tmp, "proj"), OUT = join(tmp, "outside");
const EXAMPLE = join(import.meta.dir, "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");
/** A finalize that delivered on the server without a browser: every gate but the browser's passed. */
const DELIVERED = { validate: "pass", deliver: "pass", check: "pass", "browser-check": "skipped" };

describe("archifyCall", () => {
  test("keeps known words, an absolute artifact path and a count; drops the rest", () => {
    expect(archifyCall({ archify: { status: "pass", type: "workflow", artifact: "/p/x.html", gates: { validate: "pass", deliver: "pass", other: "pass", check: "<b>" }, diagnostics: 2, extra: 1 } }))
      .toEqual({ status: "pass", type: "workflow", artifact: "/p/x.html", gates: { validate: "pass", deliver: "pass" }, diagnostics: 2 });
    expect(archifyCall({ archify: { status: "pass", type: "workflow", artifact: "rel.html", gates: {}, diagnostics: -1 } })).toEqual({ status: "pass", type: "workflow", gates: {}, diagnostics: 0 });
    for (const d of [undefined, {}, { archify: { status: "Pass!", type: "workflow" } }, { archify: { status: "pass" } }]) expect(archifyCall(d)).toBeUndefined();
  });
});

// Stage 6.2j (D345): run() keeps each stream's start; a cut stdout's end was in the middle of "stdout\nstderr", where the
// old maskClip's cut "end" (the joined text's end) did not look: the start of a known value there showed to the model
describe("finalizeOutput (a finalize without a receipt)", () => {
  const KNOWN = "Q62j.archify.Lm4Np7Qr2"; // synthetic, at most 42 characters (tests/shell.test.ts "5.9r" in a serial run)
  const MAX = 1024 * 1024;
  const old = (r: { stdout: string; stderr: string; truncated: boolean }) => maskClip(r.stdout + (r.stderr ? `\n${r.stderr}` : ""), 4000, { exec: true, end: true, ...(r.truncated ? { cut: "end" as const } : {}) });
  test("a cut stdout's end before stderr: the known value's start there goes (before: shown); else the old output", () => {
    maskingOn();
    registerSecret(KNOWN, "archify test value");
    const r = { stdout: `${"o".repeat(MAX - 12)} ${KNOWN.slice(0, 11)}`, stderr: "finalize: failed\n", truncated: true };
    expect(old(r).includes(KNOWN.slice(0, 11))).toBe(true);
    const now = finalizeOutput(r);
    expect([now.includes(KNOWN.slice(0, 6)), now.endsWith("o [CUT-REDACTED]\nfinalize: failed\n"), now.length <= 4000]).toEqual([false, true, true]);
    // (review) a value with a line break across the "\n" between them: masked as the joined call did
    const ML = "Q62jP1xxxxxxx\nQ62jP2yyyyyyy";
    registerSecret(ML, "archify test value with a line break");
    expect(finalizeOutput({ stdout: `x ${ML.split("\n")[0]}`, stderr: `${ML.split("\n")[1]} y`, truncated: false })).toBe("x [REDACTED] y");
    // not truncated, a long stderr, no stderr, empty: the old output byte for byte
    for (const x of [{ stdout: `a ${KNOWN} b\n`, stderr: "err", truncated: false }, { stdout: "x".repeat(9000), stderr: `${"y".repeat(3990)} ${KNOWN}`, truncated: false },
      { stdout: "x".repeat(9000), stderr: "z".repeat(5000), truncated: false }, { stdout: `p ${KNOWN.slice(0, 9)}`, stderr: "", truncated: true }, { stdout: "", stderr: "", truncated: false }, { stdout: "", stderr: "only", truncated: false }]) {
      expect(finalizeOutput(x)).toBe(old(x));
    }
  });
});

describe("the archify tool over HTTP", () => {
  let s: Srv, c: ReturnType<typeof client>, sid = "", folder = "", pid = "";
  let sc: Srv | undefined, cc: ReturnType<typeof client>, csid = ""; // (the second server: a HOME of its own for the host finalize's checks)
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    [s, sc] = await Promise.all([
      startServer({ home: join(tmp, "home"), env: { HOME: join(tmp, "fake-home") } }),
      startServer({ home: join(tmp, "home-2"), env: { HOME: join(tmp, "fake-home") } }),
    ]);
    c = client(s.base);
    cc = client(sc.base);
    const cp = await cc.post("/api/projects", { path: P });
    csid = String((await cc.post("/api/sessions", { projectId: cp.j.project?.id ?? cp.j.id })).j.id);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    folder = join(tmp, "home", "data", "archify", sid);
  }, 40_000);
  afterAll(async () => { await Promise.all([s?.stop(), sc?.stop()]); });
  const tools = async () => { await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_TOOLS" }); return stubTools((await waitReply(c, sid, "tools=")).text).names; };
  const call = async (args: unknown) => (await runTools(c, sid, `STUB_TOOL:archify ${JSON.stringify(args)}`, 120_000))[0];

  test("explicit only: not offered and refused until the user sends /skill:archify; a fork keeps it, another session has not got it", async () => {
    const early = { type: "workflow", name: "early", candidate: "{}" };
    expect(await tools()).not.toContain("archify"); // (deferred, D198)
    const refused = await call(early);
    expect([refused.status, refused.output, refused.archify]).toEqual(["error", "<harness>\n[error] Tool archify is not available\n</harness>", undefined]);
    expect(existsSync(folder)).toBe(false); // (nothing made or written)
    const [t] = await runTools(c, sid, `/skill:archify STUB_TOOL:archify ${JSON.stringify(early)}`, 120_000);
    expect([t.status, String(t.output).split(" (")[0], existsSync(join(folder, "early", "candidate.json"))]).toEqual(["error", "finalize workflow: fail", true]);
    const other = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect(await tools()).toContain("archify");
    expect((await runTools(c, other, `STUB_TOOL:archify ${JSON.stringify(early)}`))[0].output).toContain("Tool archify is not available");
    // (Stage 12.7b, D659) /skill:archify in the middle of a message, after another skill token, loads it there too
    expect((await c.post(`/api/sessions/${other}/messages`, { text: "/skill:nope draw it with /skill:archify" })).status).toBe(202);
    const mid = await waitReply(c, other, "draw it with /skill:archify");
    expect(mid.state.items.find((x: any) => x.type === "user" && x.command)?.command).toEqual({ kind: "skill", name: "archify", typed: "/skill:nope draw it with /skill:archify", skills: ["archify"] });
    await c.post(`/api/sessions/${other}/messages`, { text: "STUB_TOOLS" });
    expect(stubTools((await waitReply(c, other, "tools=")).text).names).toContain("archify");
    // a fork at a later message (Resend): its history holds the /skill:archify request
    const st = (await c.get(`/api/sessions/${sid}/state`)).j;
    const entryId = [...st.items].reverse().find((x: any) => x.type === "user" && x.text === "STUB_TOOLS").entryId;
    const f = await c.post(`/api/sessions/${sid}/resend`, { entryId });
    expect(f.status).toBe(201);
    await waitReply(c, String(f.j.id), "tools=");
    const [ft] = await runTools(c, String(f.j.id), `STUB_TOOL:archify ${JSON.stringify(early)}`, 120_000);
    expect(String(ft.output).split(" (")[0]).toBe("finalize workflow: fail");
  }, 200000);

  test("offered (after /skill:archify) while the switch is on, not while it is off", async () => {
    expect(await tools()).toContain("archify");
    expect((await c.post("/api/extensions", { id: "archify", on: false })).status).toBe(200);
    expect(await tools()).not.toContain("archify");
    expect((await c.post("/api/extensions", { id: "archify", on: null })).status).toBe(200);
    expect(await tools()).toContain("archify");
  }, 30000);

  test("a candidate passed in the call: written to <name>/candidate.json, finalize delivers (no browser gate, even where the host has Chrome), the item's archify holds the card", async () => {
    // (on the second server, in the user's /skill:archify message there)
    const args = { type: "workflow", name: "workflow-demo-20261025-120000", candidate: readFileSync(EXAMPLE, "utf8") };
    const [t] = await runTools(cc, csid, `/skill:archify STUB_TOOL:archify ${JSON.stringify(args)}`, 120_000);
    expect({ status: t.status, ...(t.status === "done" ? {} : { output: t.output }) }).toEqual({ status: "done" }); // (a failure shows the tool's output)
    const dir = join(tmp, "home-2", "data", "archify", csid, "workflow-demo-20261025-120000"), artifact = join(dir, "workflow-demo-20261025-120000.html");
    expect(t.archify).toEqual({ status: "skipped", type: "workflow", artifact, gates: DELIVERED, diagnostics: 1 }); // (the one: the browser gate skipped)
    expect(t.output).toStartWith(`finalize workflow: skipped (validate pass, deliver pass, check pass, browser-check skipped). Candidate: ${join(dir, "candidate.json")}. Artifact: ${artifact}. The card shows the user a preview`);
    expect(t.output).toContain("Receipt:\n{");
    expect(readFileSync(join(dir, "candidate.json"), "utf8")).toBe(readFileSync(EXAMPLE, "utf8"));
    expect(readFileSync(artifact, "utf8")).toContain("<html");
    // (Stage 6.3g, moved from tests/host-launch.test.ts in Stage 7.8e) the finalize ran on the host: its bun wrote to
    // homes/archify-<id>, never the server's HOME (there only the server's own bun cache); nothing of it still runs in
    // the session's folder.
    expect(existsSync(join(tmp, "fake-home")) ? readdirSync(join(tmp, "fake-home")).filter((n) => n !== ".bun") : []).toEqual([]);
    expect((statSync(join(tmp, "home-2", "homes", `archify-${csid}`)).mode & 0o777).toString(8)).toBe("700"); // (its HOME)
    // (Stage 7.9h, D413) its bun's transpiler cache is the server's one shared folder (700, made at start), not the
    // session's HOME: a later session's first finalize starts warm
    const cache = join(tmp, "home-2", "data", "cache", "bun-transpiler");
    expect([(statSync(cache).mode & 0o777).toString(8), readdirSync(cache).length > 0, existsSync(join(tmp, "home-2", "homes", `archify-${csid}`, ".bun"))]).toEqual(["700", true, false]);
    const folder = join(tmp, "home-2", "data", "archify", csid);
    // (Stage 10.6d) this account's processes' working folders from lsof (Linux and macOS: no /proc there), a realpath
    const real = realpathSync(folder);
    const inFolder = () => {
      const out = Bun.spawnSync(["lsof", "-a", "-u", String(process.getuid!()), "-d", "cwd", "-F", "pn"], { stdout: "pipe", stderr: "ignore" }).stdout.toString();
      const found: number[] = [];
      let pid = 0;
      for (const l of out.split("\n")) if (l.startsWith("p")) pid = Number(l.slice(1)); else if (l.startsWith("n") && (l.slice(1) === real || l.slice(1).startsWith(`${real}/`))) found.push(pid);
      return found;
    };
    expect(inFolder()).toEqual([]);
  }, 130000);

  // (a candidate that passes delivers with every gate but the browser check's, DELIVERED)
  test("a broken candidate: an error asking for the corrected one; passed again it passes, and so does the stored one; candidatePath; repoRoot", async () => {
    const t = await call({ type: "workflow", name: "fix-me", candidate: '{"meta":{}}' });
    expect(t.status).toBe("error");
    expect(t.archify?.gates?.validate).not.toBe("pass");
    expect(t.output).toContain(`Candidate: ${join(folder, "fix-me", "candidate.json")}.`);
    expect(t.output).toContain('Repair: call again with name "fix-me" and the corrected complete candidate.');
    const fixed = await call({ type: "workflow", name: "fix-me", candidate: readFileSync(EXAMPLE, "utf8") });
    expect([fixed.status, fixed.archify?.status, fixed.archify?.gates, fixed.archify?.artifact]).toEqual(["done", "skipped", DELIVERED, join(folder, "fix-me", "fix-me.html")]);
    // (Stage 7.9h, D413) the shared transpiler cache: the same finalize again writes no new file there, none in the HOME
    const cache = join(tmp, "home", "data", "cache", "bun-transpiler"), cached = readdirSync(cache).length;
    const again = await call({ type: "workflow", name: "fix-me" }); // (the stored candidate)
    expect([again.archify?.status, again.archify?.gates]).toEqual(["skipped", DELIVERED]);
    expect([cached > 0, readdirSync(cache).length, existsSync(join(tmp, "home", "homes", `archify-${sid}`, ".bun"))]).toEqual([true, cached, false]);
    // (Stage 7.8e: the files read by candidatePath hold a broken candidate — what is asserted is the file read and
    // stored as candidate.json, and a broken one finalizes faster than one that delivers)
    const BROKEN = '{"meta":{"from":"a file"}}';
    mkdirSync(join(P, "docs"), { recursive: true });
    writeFileSync(join(P, "docs", "flow.json"), BROKEN);
    const other = await call({ type: "workflow", name: "from-docs", candidatePath: join(P, "docs", "flow.json") });
    expect([other.status, String(other.output).split(" (")[0]]).toEqual(["error", "finalize workflow: fail"]);
    expect(readFileSync(join(folder, "from-docs", "candidate.json"), "utf8")).toBe(BROKEN);
    // a file outside the project: the session's file tools read it (Stage 6.4a, D351: not confined), and so does the tool
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "flow.json"), BROKEN.replace("a file", "outside"));
    const out = await call({ type: "workflow", name: "from-out", candidatePath: join(OUT, "flow.json") });
    expect([out.status, String(out.output).split(" (")[0]]).toEqual(["error", "finalize workflow: fail"]);
    expect(readFileSync(join(folder, "from-out", "candidate.json"), "utf8")).toBe(BROKEN.replace("a file", "outside"));
    const missing = await call({ type: "workflow", name: "from-gone", candidatePath: join(OUT, "gone.json") });
    expect([missing.status, String(missing.output).slice(0, 40)]).toEqual(["error", "Not run: candidatePath could not be read"]);
    // repoRoot: a folder of the project (bound read-only for the evidence check); one outside it is refused
    const repo = await call({ type: "workflow", name: "with-repo", candidate: BROKEN, repoRoot: P });
    expect(String(repo.output)).toStartWith("finalize workflow: ");
    const far = await call({ type: "workflow", name: "far", candidate: "{}", repoRoot: OUT });
    expect([far.status, far.output]).toEqual(["error", "Not run: repoRoot is an absolute path of a folder inside the project."]);
    expect(existsSync(join(folder, "far"))).toBe(false);
    // nothing in the project folder (Stage 3.9m)
    expect(existsSync(join(P, ".piayn"))).toBe(false);
  }, 300000);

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
