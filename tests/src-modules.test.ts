// Stage 5.7s1 (review R8 S9, wave 5.7 track S): guards for moving code between src/ modules (src/agent.ts and
// src/server.ts split into modules that agent.ts and server.ts export again). Bun runs TypeScript without checking it,
// so a name a moved block still uses that its new file neither declares nor imports fails only when that line runs (a
// route, a kind's view), and `export { x } from "./m.ts"` makes no name x in the file that writes it (the trial copy:
// the server did not start, "runFailureWhy is not defined").
// - Every name src/ uses resolves: the TypeScript compiler's "Cannot find name" diagnostics over src/ (Bun's runtime
//   globals aside, no @types/bun here) are none.
// - No value-import cycle in src/: a module split from agent.ts imports agent.ts for types only (`import type`), as no
//   module agent.ts loads imports it back (in a cycle one module's top level runs before the other's exports exist).
// - What moved (from 5.7s2 on, a row per Stage): the new module exports each name, agent.ts (server.ts, from 5.7s8)
//   declares none of them, and its export of a name it exported before is the same value (so every module importing it
//   from there is as it was). The transcript's kinds stay in their order (the moves register them as agent.ts did, A1 -> A2 -> A3).
// - (wave 6.3 track T2, Stage 6.3l on) what stays when the sandbox goes (D348), moved out of src/sandbox.ts and
//   src/netproxy.ts: the same checks, its types too (exported again from the new module by name).
// Run: bun test tests/src-modules.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import * as agent from "../src/agent.ts";
import { cleanEnv, ROOT } from "./helpers/env.ts";
import { missingFrom } from "./helpers/source.ts";

cleanEnv();

const SRC = join(ROOT, "src");
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => join(SRC, f)).sort();
/** Bun's globals: TypeScript does not know them without Bun's type definitions. */
const RUNTIME_GLOBALS = new Set(["Bun", "HTMLRewriter"]);
const rel = (f: string) => f.slice(ROOT.length + 1);

/** The relative modules a file imports for values: import / export ... from, not `import type` and not dynamic import(). */
function valueImports(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, false);
  const out: string[] = [];
  for (const st of sf.statements) {
    let spec: ts.Expression | undefined;
    if (ts.isImportDeclaration(st)) {
      const c = st.importClause;
      if (c?.isTypeOnly) continue;
      const named = c?.namedBindings;
      if (c && !c.name && named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly)) continue;
      spec = st.moduleSpecifier;
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && !st.isTypeOnly) spec = st.moduleSpecifier;
    if (spec && ts.isStringLiteral(spec) && spec.text.startsWith(".")) out.push(resolve(dirname(file), spec.text));
  }
  return out;
}

describe("src/ modules (Stage 5.7s1)", () => {
  test("every name src/ uses is declared or imported in its file (the compiler's Cannot find name: none)", () => {
    // (node's types are given as files: with noResolve their own references are not followed)
    const NODE_TYPES = join(ROOT, "node_modules/@types/node");
    const nodeTypes = (readdirSync(NODE_TYPES, { recursive: true }) as string[]).filter((f) => f.endsWith(".d.ts") && !/^ts\d/.test(f)).map((f) => join(NODE_TYPES, f));
    const prog = ts.createProgram([...files, ...nodeTypes], {
      noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true, skipLibCheck: true, types: ["node"], typeRoots: [join(ROOT, "node_modules/@types")], lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
      // (Stage 7.8e) src/'s files only, not the packages they import: a name an import brings is declared by the import
      // itself, so "Cannot find name" is the same without the packages' types, and the check costs a fraction
      noResolve: true,
    });
    const missing: string[] = [];
    let checked = 0;
    for (const sf of prog.getSourceFiles()) {
      if (!sf.fileName.startsWith(SRC + "/")) continue;
      checked++;
      for (const d of prog.getSemanticDiagnostics(sf)) {
        const name = /^Cannot find name '([^']+)'/.exec(ts.flattenDiagnosticMessageText(d.messageText, " "))?.[1];
        if (!name || RUNTIME_GLOBALS.has(name)) continue;
        missing.push(`${rel(sf.fileName)}:${sf.getLineAndCharacterOfPosition(d.start ?? 0).line + 1} ${name}`);
      }
    }
    expect(checked).toBe(files.length);
    expect(missing).toEqual([]);
  }, 120_000);

  test("no value-import cycle in src/ (a module split from agent.ts imports it with import type)", () => {
    const graph = new Map(files.map((f) => [f, valueImports(f)]));
    const unresolved = [...graph].flatMap(([f, ds]) => ds.filter((d) => !graph.has(d)).map((d) => `${rel(f)} -> ${rel(d)}`));
    expect(unresolved).toEqual([]);
    // Tarjan's strongly connected components: any with more than one module (or a module importing itself) is a cycle
    let n = 0;
    const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], on = new Set<string>(), cycles: string[][] = [];
    const visit = (v: string) => {
      index.set(v, n); low.set(v, n); n++; stack.push(v); on.add(v);
      for (const w of graph.get(v)!) {
        if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
      if (low.get(v) !== index.get(v)) return;
      const c: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); c.push(rel(w)); } while (w !== v);
      if (c.length > 1 || graph.get(v)!.includes(v)) cycles.push(c.sort());
    };
    for (const f of files) if (!index.has(f)) visit(f);
    expect(cycles).toEqual([]);
    // the graph sees agent.ts's imports and its importers (the check is not vacuous)
    const agentTs = join(SRC, "agent.ts");
    expect(graph.get(agentTs)!.length).toBeGreaterThan(20);
    expect([...graph].filter(([, ds]) => ds.includes(agentTs)).map(([f]) => rel(f))).toEqual(expect.arrayContaining(["src/server.ts", "src/features/plan.ts"]));
  });
});

/** The names a file declares at its top level (functions, classes, variables, types, enums). */
function topLevelNames(file: string): Set<string> {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, false);
  const out = new Set<string>();
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) { for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) out.add(d.name.text); }
    else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) out.add(st.name.text);
  }
  return out;
}

/**
 * What moved out of src/agent.ts, a row per Stage: [the module, the names agent.ts exports again (the same values), the
 * names agent.ts only uses (it never exported them)].
 */
const MOVED_FROM_AGENT: [string, string[], string[]][] = [
  ["transcript.ts", ["entryViewKinds", "noteCodes", "uploadOwner"], ["textOf", "userItem"]], // 5.7s2: the table and its helpers
  ["transcript.ts", ["BRANCH_ENTRY_KIND", "REVERT_ENTRY_KIND", "WORKTREE_ENTRY_KIND"], []], // 5.7s3: the features' kinds
  ["transcript.ts", ["activeEntries", "clipItems", "compactionSummary", "CONTINUABLE", "HISTORY_LIMIT", "historyItems", "MAX_CALL_OUTPUT", "MAX_EDIT_DIFF",
    "MAX_FULL_OUTPUT", "MAX_HISTORY_LIMIT", "MAX_ITEMS", "MAX_RETRY_ERROR", "MAX_SUMMARY_SHOWN", "MAX_TOOL_IMAGES", "MAX_TOOL_OUTPUT", "RUN_FAILURE_DETAIL",
    "RUN_FAILURE_TEXT", "runFailureItem", "runFailureWhy", "runSpeed", "summarize", "TOOL_IMAGE_MAX_BYTES", "toolResultImage", "toolResultText", "usageSummary",
    "windowItems"], ["HISTORY_PAGE", "HISTORY_SCAN", "isForkable", "isUserEntry"]], // 5.7s4: the core
  ["session-base.ts", ["checkSendable", "context", "forkedField", "getSession", "InputRejected", "isLegacySession", "linkField", "normalizeTitle", "projectOf",
    "SessionGone", "SessionMeta", "TITLE_MAX", "TitleInvalid", "withSessionLock", "worktreeField"], ["ownOf", "readModelChoice", "redactions", "sessionBusy"]], // 5.7s5
  ["fork.ts", ["branchSession", "forkedFromInfo", "forkPoint", "ForkRefused", "forkSession", "forkTitle", "isForkAncestor", "resendFork", "resendPoint",
    "RESENDS_KEEP", "resendText"], []], // 5.7s6
  ["context-ops.ts", ["compactOutcome", "compactSession", "ContextRefused", "contextText", "MAX_HANDOFF", "MAX_INSTRUCTIONS", "resetSession",
    "sessionInstructions", "setSessionInstructions"], []], // 5.7s7
  ["serve-settings.ts", ["THINKING_LEVELS"], []], // 5.9h: what bin/piayn.ts checks before anything loads
];
/** What moved out of src/server.ts, as MOVED_FROM_AGENT. */
const MOVED_FROM_SERVER: [string, string[], string[]][] = [
  ["bind.ts", ["addrClass", "bindRefusal", "canonicalHost", "checkPort", "ipv6Hextets", "isWildcardHost", "listenError", "normHostPort", "originFor",
    "PortInUse"], []], // 5.7s8
  ["serve-settings.ts", ["parseAuthMode"], []], // 5.9h
];
/**
 * What moved out of src/sandbox.ts and src/netproxy.ts (wave 6.3 track T2: what stays when the sandbox goes, D348), a
 * row per Stage: [the old module, the new one, the values the old module exports again (the same values), the types it
 * exports again, the names it only used (the new module declares them, the old one no more)].
 */
const MOVED_FROM_SANDBOX: [string, string, string[], string[], string[]][] = [
  ["netproxy.ts", "addresses.ts", ["addressClass", "DNS_TIMEOUT_MS", "isDeniedAddress", "isOwnAddress", "refreshOwnAddresses", "resolveChecked", "v6Words"],
    ["AddressClass", "LookupFn", "Resolved"], ["ownAddresses", "V4_DENY", "v4Denied", "v4FromWords", "v4int", "V4_RANGES"]], // 6.3l: the address rules
  ["sandbox.ts", "reap.ts", ["groupHasMembers", "processStartTime", "reapHostSessions", "reapProcessGroups"], [], ["procStat", "procTable"]], // 6.3m: the reapers
  ["sandbox.ts", "host-shell.ts", ["hostPidDir", "hostShellScript", "pdeathPrefix", "TOOL_ENV_ALLOWLIST", "toolEnv"], [], ["ENTRY_HOST_SH", "q", "SETPRIV"]], // 6.3n: the commands' shell and environment
  ["sandbox.ts", "fs-pool.ts", ["buildFsHelper", "FS_CALL_TIMEOUT_MS", "FS_HELPER_MAX", "HelperBudget", "HelperStartError", "ReaderLease"], ["HelperProc", "HelperSpawn", "PoolOptions"],
    ["FS_HELPER_MAX_IDLE", "FS_HELPER_READY_MS", "FS_READER_IDLE_MS", "Helper", "startCode"]], // 6.3o: the file helper pool (its class: HelperPool, below)
  ["sandbox.ts", "host-exec-env.ts", ["ownExecFailure", "spillFolderFailure"], [], ["errnoOf", "HostExecEnv", "logLine", "PRESERVE_FAILED", "SAFE_NAME_PART", "safeNamePart", "SPILL_UNUSABLE"]], // 6.3p: the spill (spill-env.ts, SpillEnv, spillFailure until 6.6p)
  ["sandbox.ts", "confined-env.ts", ["builtinPath", "confinePath", "createConfinedEnv", "cwdInside", "withBuiltinReads", "workspaceConfiner"], [],
    ["builtinRead", "checkInside", "decodeValue", "hostPathOf", "inside", "PATH_METHODS", "READ_METHODS", "toResult"]], // 6.3p: the tools' env
  ["host-mode.ts", "host-shell.ts", ["HOST_ENV_PASS", "HOST_PATH", "hostToolEnv"], [], ["SAFE_VALUE"]], // 6.6o: the commands' environment (host-mode.ts is gone)
];
/** The names a file exports again from `to` (export { x, type T } from "./to" / export type { T } from "./to"). */
function exportsFrom(file: string, to: string): Set<string> {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, false);
  const out = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isExportDeclaration(st) || !st.moduleSpecifier || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== `./${to}`) continue;
    if (st.exportClause && ts.isNamedExports(st.exportClause)) for (const e of st.exportClause.elements) out.add(e.name.text);
  }
  return out;
}
/** The kinds src/transcript.ts registers (entryViews.register's first argument as written), agent.ts none of them. */
const KINDS_IN_TRANSCRIPT = [
  // 5.7s3: the features' kinds
  "SCHEDULE_ENTRY_KIND", "GOAL_ENTRY_KIND", "WORKTREE_ENTRY_KIND", "REVERT_ENTRY_KIND", "BRANCH_ENTRY_KIND", "SHELL_ENTRY_KIND", "BACKGROUND_ENTRY_KIND",
  "SUBAGENT_ENTRY_KIND", "REPORT_ENTRY_KIND", "WORKFLOW_ENTRY_KIND", "SUBAGENT_MESSAGE_KIND", "PIP_REPORT_KIND", "PR_WATCH_ENTRY_KIND",
  "PR_REPORT_ENTRY_KIND", "PR_COMMENT_ENTRY_KIND", "MEMBER_ENTRY_KIND", "MESSAGE_ENTRY_KIND", "SPEND_ENTRY_KIND", "PUSH_ENTRY_KIND",
  // 5.7s4: pi-durable's and the attached message's
  '"pi.user"', "ATTACH_ENTRY_KIND", '"pi.assistant"', '"pi.tool-result"', '"pi.compaction"', '"pi.reset"',
];

describe("moved out of src/agent.ts and src/server.ts (Stage 5.7s2 on)", () => {
  test("each moved name: its module exports it, agent.ts declares it no more, agent.ts's export is the module's", async () => {
    const declared = topLevelNames(join(SRC, "agent.ts"));
    for (const [file, again, used] of MOVED_FROM_AGENT) {
      const mod = await import(join(SRC, file));
      for (const name of [...again, ...used]) {
        expect([file, name, mod[name] !== undefined, declared.has(name)]).toEqual([file, name, true, false]);
      }
      for (const name of again) expect([file, name, (agent as any)[name] === mod[name]]).toEqual([file, name, true]);
    }
  });

  test("each name moved out of src/server.ts: the same checks", async () => {
    const server = await import("../src/server.ts");
    const declared = topLevelNames(join(SRC, "server.ts"));
    for (const [file, again, used] of MOVED_FROM_SERVER) {
      const mod = await import(join(SRC, file));
      for (const name of [...again, ...used]) expect([file, name, mod[name] !== undefined, declared.has(name)]).toEqual([file, name, true, false]);
      for (const name of again) expect([file, name, (server as any)[name] === mod[name]]).toEqual([file, name, true]);
    }
  });

  test("(5.9h) src/codemode.ts exports src/serve-settings.ts's CODE_MODES and declares it no more", async () => {
    const [codemode, settings] = [await import("../src/codemode.ts"), await import("../src/serve-settings.ts")];
    expect([codemode.CODE_MODES === settings.CODE_MODES, topLevelNames(join(SRC, "codemode.ts")).has("CODE_MODES")]).toEqual([true, false]);
  });

  test("(6.3l on) each name moved out of src/sandbox.ts and src/netproxy.ts: the new module declares it, the old one no more and exports it again; (6.4d on) an old module that is gone, nothing", async () => {
    for (const [from, to, again, types, used] of MOVED_FROM_SANDBOX) {
      if (!existsSync(join(SRC, from))) {
        const newNames = topLevelNames(join(SRC, to));
        for (const name of [...again, ...types, ...used]) expect([to, name, newNames.has(name)]).toEqual([to, name, true]);
        continue;
      }
      const [old, mod] = [await import(join(SRC, from)), await import(join(SRC, to))];
      const [oldNames, newNames, reexported] = [topLevelNames(join(SRC, from)), topLevelNames(join(SRC, to)), exportsFrom(join(SRC, from), to)];
      for (const name of [...again, ...types, ...used]) expect([to, name, newNames.has(name), oldNames.has(name)]).toEqual([to, name, true, false]);
      for (const name of again) expect([from, name, mod[name] !== undefined, old[name] === mod[name]]).toEqual([from, name, true, true]);
      for (const name of types) expect([from, name, reexported.has(name)]).toEqual([from, name, true]);
    }
  });

  test("(6.4b) src/fs-pool.ts hostHelperPool is a HelperPool whose helpers start on this computer unless the pool's spawn says otherwise; SandboxFs is gone", async () => {
    const { HelperPool, hostHelperPool } = await import("../src/fs-pool.ts");
    // (Stage 6.4e) src/sandbox.ts and src/netproxy.ts are gone altogether
    expect([topLevelNames(join(SRC, "fs-pool.ts")).has("SandboxFs"), existsSync(join(SRC, "sandbox.ts")), existsSync(join(SRC, "netproxy.ts"))]).toEqual([false, false, false]);
    // a helper that cannot start (no such bundle): the call's answer
    const bare = hostHelperPool("/nowhere/fs-helper.js", { timeoutMs: 2000 });
    expect(bare).toBeInstanceOf(HelperPool);
    expect(await bare.call("exists", ["/"])).toEqual({ ok: false, error: { code: "unknown", message: "file helper failed to start" } });
    bare.stop();
    // a pool's own spawn is used instead (the SSH remote helper's)
    let spawned = 0;
    const own = hostHelperPool("", { timeoutMs: 2000, spawn: async () => { spawned++; throw new Error("own spawn"); } });
    expect([await own.call("exists", ["/"]), spawned]).toEqual([{ ok: false, error: { code: "unknown", message: "own spawn" } }, 1]);
    own.stop();
  });

  test("src/transcript.ts registers the moved kinds, agent.ts none of them", () => {
    const at = (f: string) => new Set([...readFileSync(join(SRC, f), "utf8").matchAll(/^entryViews\.register\(([^,]+),/gm)].map((m) => m[1]!));
    const mine = at("transcript.ts"), agentKinds = at("agent.ts");
    for (const k of KINDS_IN_TRANSCRIPT) expect([k, mine.has(k), agentKinds.has(k)]).toEqual([k, true, false]);
    // (5.7s4) every kind is registered there: agent.ts has no converter table left (D306)
    expect(readFileSync(join(SRC, "agent.ts"), "utf8")).not.toContain("entryViews");
  });

  test("the transcript's kinds keep the order agent.ts registered them in", () => {
    const before = ["piayn.schedule", "piayn.goal", "piayn.worktree", "piayn.revert", "piayn.branch", "piayn.shell", "piayn.background", "piayn.subagent",
      "piayn.subagent-report", "piayn.workflow", "piayn.subagent-message", "piayn.pip-report", "piayn.pr-watch", "piayn.pr-watch-report", "piayn.pr-comment",
      "piayn.team-member", "piayn.team-message", "piayn.spend", "piayn.push", "pi.user", "piayn.user", "pi.assistant", "pi.tool-result", "pi.compaction", "pi.reset"];
    expect(missingFrom(agent.entryViewKinds(), before)).toEqual([]);
  });
});

describe("(Stage 6.6y) one rule for PATH's absolute entries (src/search-path.ts)", () => {
  test("absolutePathEntries: absolute entries only, each once, in order, `keep` drops more; no other copy of the rule in src/", async () => {
    const { absolutePathEntries } = await import("../src/search-path.ts");
    expect(absolutePathEntries("/a::.:bin:/b:/a:/c\u0007d:~/x:/b")).toEqual(["/a", "/b", "/c\u0007d"]);
    expect([absolutePathEntries(undefined), absolutePathEntries(""), absolutePathEntries("/a:/c\u0007d", (d) => !/\p{Cc}/u.test(d))]).toEqual([[], [], ["/a"]]);
    // (the five that had a copy: src/github.ts ghPath, src/git-host.ts gitHostPath, src/ssh/binary.ts findClient and madePath, src/service.ts)
    const copies = files.filter((f) => !f.endsWith("search-path.ts")).filter((f) => /\.split\(":"\)\.filter\(\(\w+\) => (?:\w+\.startsWith\("\/"\)|isAbsolute\()/.test(readFileSync(f, "utf8")));
    expect(copies.map((f) => f.slice(SRC.length + 1))).toEqual([]);
  });
});
