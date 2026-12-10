// Stage 0 smoke test: pi-durable on Bun with node:sqlite storage, a real model via CLIProxyAPI, and a bash tool.
//   bun scripts/smoke.ts ab            # (a)+(b): question -> model calls bash -> answer
//   bun scripts/smoke.ts crash-start   # (c) part 1: start a run whose bash call sleeps; prints TOOL_RUNNING (kill -9 me)
//   bun scripts/smoke.ts crash-resume  # (c) part 2: reopen, resume, wait for the same submission, dump transcript
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AssistantEntry, createRegistry, defineExtension, Harness, section } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createSafeBashTool } from "../src/bash-tool.ts";
import { createCliproxyModels, PROVIDER_ID } from "../src/models.ts";

// (Stage 11.3f, D571: no umask) the sqlite db, -wal and -shm are private by their 700 folder, made with its mode
const ROOT = resolve(import.meta.dir, "..");
const DATA = join(ROOT, "data");
const SCRATCH = join(ROOT, "scratch");
for (const d of [DATA, SCRATCH]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
const MODEL_ID = process.env.PIAYN_MODEL ?? "claude-haiku-4-5-20251001";
const model = { provider: PROVIDER_ID, modelId: MODEL_ID };
const context = BACKGROUND_CONTEXT;
const mode = process.argv[2] ?? "ab";
const log = (...a: unknown[]) => console.log(`[${new Date().toISOString()}] [pid ${process.pid}]`, ...a);

// Defensive: mask anything key-like before printing provider errors.
const redact = (s: string) => s.replace(/(sk-|Bearer\s+|x-api-key[":\s]+)[A-Za-z0-9._-]{6,}/gi, "$1***");
const textOf = (content: any) => typeof content === "string" ? content
  : (content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");

async function open(dbName: string) {
  const models = createCliproxyModels();
  const registry = createRegistry();
  registry.install(defineExtension({
    name: "piayn-smoke",
    tools: [createSafeBashTool({ cwd: SCRATCH, maxTimeoutSec: 30 })],
    sections: [section("preamble", () => "You are a terse test agent. Use the bash tool exactly as asked. Never rerun an interrupted command.", { tag: false })],
  }));
  const dbPath = join(DATA, dbName);
  const storage = await openNodeSqliteStorage(dbPath);
  const harness = await Harness.open(storage, {
    models, registry,
    env: () => new NodeExecutionEnv({ cwd: SCRATCH }),
    onReport: (e: any) => log("pi-durable report:", e?.message ?? e),
  }, context);
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  const root = await harness.root(context, { agent: { model, cwd: SCRATCH } });
  return { harness, root, dbPath };
}

async function dump(harness: any, root: any) {
  const page = await root.entries({ order: "ascending" }, 200, undefined, context);
  log(`transcript (${page.items.length} entries):`);
  for (const e of page.items) {
    const m = e.model?.[0];
    let detail = "";
    if (e.kind === "pi.user") detail = JSON.stringify(textOf(m?.content)).slice(0, 160);
    else if (e.kind === "pi.assistant") {
      const calls = (m?.content ?? []).filter((p: any) => p.type === "toolCall").map((p: any) => `toolCall(${p.name} ${JSON.stringify(p.arguments)})`);
      detail = [JSON.stringify(textOf(m?.content)).slice(0, 160), ...calls, `stop=${m?.stopReason}`, m?.errorMessage ? `error=${redact(String(m.errorMessage)).slice(0, 400)}` : ""].join(" ");
    } else if (e.kind === "pi.tool-result") detail = `isError=${m?.isError} ${JSON.stringify(textOf(m?.content)).slice(0, 300)}`;
    console.log(`  - ${e.kind} ${detail}`);
  }
  const usage = await harness.usage(context);
  for (const [k, u] of Object.entries<any>(usage.models ?? {})) log(`usage ${k}: input=${u.input} output=${u.output} total=${u.totalTokens}`);
  const convs = await harness.commit((tx: any) => tx.scanConversations({}, 50), context);
  log(`conversations in db: ${convs.items.map((c: any) => c.id).join(", ")}`);
}

async function answerOf(root: any, settled: any) {
  if (settled.status !== "done" || settled.type !== "input") return `(${settled.status} ${JSON.stringify(settled.reason ?? settled)})`;
  const entry = await root.commit((tx: any) => tx.entry(AssistantEntry, settled.answer), context);
  return textOf(entry?.model?.[0]?.content);
}

if (mode === "ab") {
  const { harness, root, dbPath } = await open("smoke-ab.sqlite");
  log(`runtime: Bun ${Bun.version}; db ${dbPath}; model ${PROVIDER_ID}/${MODEL_ID}`);
  const sub = await root.submit({ type: "input", requestId: "smoke-ab-1",
    content: "Run this exact bash command once: echo hello && date && pwd\nThen reply with one line: the date it printed." }, context);
  log(`submitted ${sub.id}`);
  const settled = await sub.wait(context);
  log(`settled: ${settled.status}; answer: ${JSON.stringify(await answerOf(root, settled))}`);
  await dump(harness, root);
  await harness.close(context);
} else if (mode === "crash-start") {
  const { harness, root, dbPath } = await open("smoke-crash.sqlite");
  log(`runtime: Bun ${Bun.version}; db ${dbPath}; model ${PROVIDER_ID}/${MODEL_ID}`);
  const view = await root.viewState(context);
  let announced = false;
  view.subscribe((v: any) => {
    const tools = v.docs?.["pi.live"]?.tools ?? [];
    const running = tools.find((t: any) => t.status === "running");
    if (running && !announced) { announced = true; log(`TOOL_RUNNING callId=${running.callId}`); }
  });
  const sub = await root.submit({ type: "input", requestId: "crash-test-1",
    content: "Run this exact bash command once: echo start >> marker.txt && sleep 5 && echo done >> marker.txt\n" +
      "Then reply with one word: FINISHED. If the command was interrupted, do NOT run it again; reply with one word: INTERRUPTED." }, context);
  log(`submitted ${sub.id} (waiting; kill -9 me now)`);
  const settled = await sub.wait(context);
  log(`settled without crash?! ${settled.status}: ${await answerOf(root, settled)}`);
  await harness.close(context);
} else if (mode === "crash-resume") {
  const { harness, root } = await open("smoke-crash.sqlite");
  log(`runtime: Bun ${Bun.version}; reopened db`);
  const before = await root.viewState(context);
  log(`live before resume: run=${JSON.stringify(before.value.docs?.["pi.live"]?.run ?? null)} tools=${JSON.stringify((before.value.docs?.["pi.live"]?.tools ?? []).map((t: any) => ({ callId: t.callId, status: t.status })))}`);
  harness.resume();
  // Same requestId => same submission (exactly-once), then wait for it to settle.
  const sub = await root.submit({ type: "input", requestId: "crash-test-1",
    content: "Run this exact bash command once: echo start >> marker.txt && sleep 5 && echo done >> marker.txt\n" +
      "Then reply with one word: FINISHED. If the command was interrupted, do NOT run it again; reply with one word: INTERRUPTED." }, context);
  log(`re-submitted with same requestId -> ${sub.id}`);
  const settled = await sub.wait(context);
  log(`settled: ${settled.status}; answer: ${JSON.stringify(await answerOf(root, settled))}`);
  await dump(harness, root);
  const marker = join(SCRATCH, "marker.txt");
  log(`marker.txt: ${existsSync(marker) ? JSON.stringify(readFileSync(marker, "utf8")) : "(missing)"}`);
  await harness.close(context);
} else {
  console.error(`unknown mode ${mode}`); process.exit(2);
}
