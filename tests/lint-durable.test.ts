// related: whole-tree src/
// (Stage 11.6u, D582) Two rules of piayn's pi-durable code, read with the TypeScript parser over src/ (comments and
// strings are not code; a file that names neither defineTask nor admit is not parsed; each file's result is kept by its
// text, tests/helpers/ast-cache.ts). Both were broken once and found by hand (wave 11.6 review, fixed by Stage 11.6a):
// 1. A phase that looks again in a moment sleeps (runtime.sleepUntil) and does not commit its own checkpoint again:
//    pi-durable's rule 6 (its scheduler's #rules, "returned without durable progress") faults a phase that ends
//    running on the checkpoint it began with (RV4 #1: the team reporter's send, a member's answer lost). In
//    `defineTask({ phases: { X: … } })`, an object literal with `checkpoint: { phase: X … }` whose status is not
//    "sleeping" or "waiting" is refused.
// 2. A commit that admits into a session reads the session again first (src/session-base.ts liveMeta): a delete's
//    conversation abort passes background tasks by (pi-durable abortConversation; RV2 #1: an Interrupt sent into a
//    deleted session). Every `.admit(tx, …)` comes after a `liveMeta(` call of its own function, and a phase calls no
//    `.submit(` (its own commit with liveMeta, or sendMessage, whose commit reads it).
// Lexical only: a function a phase calls from outside the defineTask (pr-watch's send, agent.ts sendScheduled) is not
// followed — their sends go through sendMessage or a commit with liveMeta. Run: bun run t tests/lint-durable.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { cached, mayName, parsed } from "./helpers/ast-cache.ts";
import { ROOT, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";

const WORDS = ["defineTask", "admit"];
type Found = { hits: string[]; phases: number; admits: number };

/** A property's name or a phase value as written: a string literal's text, else the expression ("RELAY_HELD"). */
const nameOf = (n: ts.Node | undefined, sf: ts.SourceFile): string | undefined =>
  !n ? undefined : ts.isComputedPropertyName(n) ? n.expression.getText(sf) : ts.isStringLiteralLike(n) ? n.text : n.getText(sf);
const prop = (o: ts.ObjectLiteralExpression, name: string, sf: ts.SourceFile): ts.Expression | undefined => {
  for (const p of o.properties) if (ts.isPropertyAssignment(p) && nameOf(p.name, sf) === name) return p.initializer;
  return undefined;
};
const calls = (c: ts.Node, name: string): c is ts.CallExpression =>
  ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === name;

/** What a parsed file breaks ("<line> <what>"), with how many phases and admits it holds. */
function durableHits(sf: ts.SourceFile): Found {
  const out: Found = { hits: [], phases: 0, admits: 0 };
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const walk = (n: ts.Node, f: (x: ts.Node) => void): void => { f(n); ts.forEachChild(n, (c) => walk(c, f)); };
  walk(sf, (n) => {
    // 1 and 2b: each phase of a defineTask
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "defineTask" && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
      const phases = prop(n.arguments[0], "phases", sf);
      if (phases && ts.isObjectLiteralExpression(phases)) for (const p of phases.properties) {
        const phase = nameOf(p.name, sf);
        if (phase === undefined) continue;
        out.phases++;
        walk(p, (x) => {
          if (ts.isObjectLiteralExpression(x)) {
            const cp = prop(x, "checkpoint", sf);
            const status = prop(x, "status", sf);
            if (cp && ts.isObjectLiteralExpression(cp) && nameOf(prop(cp, "phase", sf), sf) === phase && !(status && ts.isStringLiteralLike(status) && (status.text === "sleeping" || status.text === "waiting")))
              out.hits.push(`${line(x)} phase ${phase} commits its own checkpoint (sleep instead: runtime.sleepUntil)`);
          }
          if (calls(x, "submit")) out.hits.push(`${line(x)} phase ${phase} submits (a commit that reads liveMeta, then admit)`);
        });
      }
    }
    // 2a: an admission into a session after liveMeta, in the same function
    if (calls(n, "admit") && n.arguments.length >= 2) {
      out.admits++;
      let fn: ts.Node | undefined = n.parent;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      let read = false;
      if (fn) walk(fn, (x) => { if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === "liveMeta" && x.getStart(sf) < n.getStart(sf)) read = true; });
      if (!read) out.hits.push(`${line(n)} admits without reading liveMeta first`);
    }
  });
  return out;
}

/** Every .ts file under `root`/src (root-relative). */
const filesOf = (root: string): string[] =>
  (readdirSync(join(root, "src"), { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f)).map((f) => `src/${f}`).sort();

/** The hits of src/ under `root` as "<file>:<line> <what>", and the phases and admits seen. `keep`: the on-disk cache. */
function lint(root: string, keep: boolean): Found {
  const all: Found = { hits: [], phases: 0, admits: 0 };
  for (const f of filesOf(root)) {
    const text = readFileSync(join(root, f), "utf8");
    if (!mayName(text, WORDS)) continue;
    const r = keep ? cached("durable", `${WORDS}\n${nameOf}\n${prop}\n${calls}\n${durableHits}`, f, text, () => durableHits(parsed(f, text))) : durableHits(parsed(join(root, f), text));
    all.hits.push(...r.hits.map((h) => `${f}:${h}`));
    all.phases += r.phases;
    all.admits += r.admits;
  }
  return all;
}

const tmp = tmpHome("piayn-lint-durable-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("(Stage 11.6u, D582) durable phases make progress; admissions read the session again", () => {
  test("none in src/ (and the lint sees them: over 30 phases, 5 admissions or more)", () => {
    const { hits, phases, admits } = lint(ROOT, true);
    expect(hits).toEqual([]);
    expect(phases).toBeGreaterThan(30);
    expect(admits).toBeGreaterThanOrEqual(5);
  }, TREE_LINT_MS);

  test("planted: the code before Stage 11.6a fails it (teams' send, the Interrupt's admit and others); the fixed forms, sleeps and other phases pass", () => {
    const root = join(tmp, "tree");
    mkdirSync(join(root, "src", "x"), { recursive: true });
    const put = (f: string, text: string) => writeFileSync(join(root, "src", f), text);
    // src/teams.ts's send phase before 11.6a (cc677d4f^), the fixed one, and a sleep / another phase / a computed name
    put("teams.ts", [
      "const TeamReporter = defineTask<ReporterInput, ReporterState, null>({",
      "  phases: {",
      "    send: async (task, runtime, context) => {",
      "      try { await deps.send(); } catch (e: any) {",
      "        await pause(5_000, signal);",
      "        await runtime.commit(() => ({ status: \"running\", checkpoint: { phase: \"send\", report } }), context);",
      "        return;",
      "      }",
      "    },",
      "    again: async (task, runtime, context) => runtime.sleepUntil(runtime.now() + 5_000, { phase: \"again\", report }, context),",
      "    wait: (t, runtime, c) => runtime.commit(() => ({ status: \"sleeping\", checkpoint: { phase: \"wait\" }, until: 1 }), c),",
      "    look: (t, runtime, c) => runtime.commit(() => ({ status: \"running\", checkpoint: { phase: \"send\" } }), c),",
      "    [RELAY_HELD]: (t, runtime, c) => runtime.commit(() => ({ status: \"running\", checkpoint: { phase: RELAY_HELD } }), c),",
      "    \"quoted\"(t, runtime, c) { const again = { checkpoint: { phase: \"quoted\" } }; return runtime.commit(() => again, c); },",
      "    // send: runtime.commit(() => ({ status: \"running\", checkpoint: { phase: \"send\" } }))  (a comment)",
      "  },",
      "});",
      "const s = '{ status: \"running\", checkpoint: { phase: \"send\" } }';",
    ].join("\n"));
    // src/queue-move.ts's interrupt task before 11.6a: its admit read nothing again; the others went by submit
    put("x/queue-move.ts", [
      "const InterruptTask = defineTask<InterruptInput, { phase: \"send\" }, null>({",
      "  phases: {",
      "    send: async (task: any, runtime: any, ctx: any) => {",
      "      await runtime.commit(async (tx: any) => {",
      "        const receipts = await tx.doc(InterruptsDoc, id);",
      "        try { await conv.admit(tx, { type: \"input\", content, requestId, whenBusy: \"steer\" }); } catch (e) { throw e; }",
      "      }, ctx);",
      "      for (const o of others ?? []) await conv.submit({ type: \"input\", content: o.content }, context);",
      "    },",
      "  },",
      "});",
      "// the fixed forms, and liveMeta read after the admit or in another function",
      "await runtime.commit(async (tx: any) => { if (!(await liveMeta(tx, id))) return undefined; await conv.admit(tx, draft); }, ctx);",
      "await conv.commit(async (tx: any) => { const m = await liveMeta(tx, conv.id); if (m) await conv?.admit(tx, write); }, context);",
      "await conv.commit(async (tx: any) => { await conv.admit(tx, draft); await liveMeta(tx, id); }, context);",
      "const read = (tx: any) => liveMeta(tx, id);",
      "await conv.commit(async (tx: any) => { await read(tx); await conv.admit(tx, draft); }, context);",
      "await conv.submit(draft, context); // (not a phase: a route holds the session lock and read it)",
    ].join("\n"));
    put("x/readme.md", "send: runtime.commit(() => ({ status: \"running\", checkpoint: { phase: \"send\" } }))\n");
    expect(lint(root, false)).toEqual({
      hits: [
        "src/teams.ts:6 phase send commits its own checkpoint (sleep instead: runtime.sleepUntil)",
        "src/teams.ts:13 phase RELAY_HELD commits its own checkpoint (sleep instead: runtime.sleepUntil)",
        "src/teams.ts:14 phase quoted commits its own checkpoint (sleep instead: runtime.sleepUntil)",
        "src/x/queue-move.ts:8 phase send submits (a commit that reads liveMeta, then admit)",
        "src/x/queue-move.ts:6 admits without reading liveMeta first",
        "src/x/queue-move.ts:15 admits without reading liveMeta first",
        "src/x/queue-move.ts:17 admits without reading liveMeta first",
      ],
      phases: 7,
      admits: 5,
    });
  }, TREE_LINT_MS);
});
