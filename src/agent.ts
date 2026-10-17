// The durable agent: one Harness over data/piayn.sqlite, many conversations (sessions), CodingTools in a sandbox.
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, defineDoc, defineExtension, Harness, hook, section, ToolTask } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { createSafeBashTool } from "./bash-tool.ts";
import { containsKnownSecretDeep, cutTail as cutTailOf, liveVisible, maskAll, maskDeep, maskExec, maskExecDeep, scanExhausted } from "./mask.ts";
import { createCliproxyModels, createStubModels, maskingModels, PROVIDER_ID, SECRET_REFUSED, STUB_PROVIDER, stubThinkingOn } from "./models.ts";
import { createConfinedEnv, type SandboxFs } from "./sandbox.ts";

export const context = BACKGROUND_CONTEXT;

export const SessionMeta = defineDoc<{ title: string; createdAt: number; updatedAt: number }>({
  kind: "piayn.meta",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ title: "", createdAt: 0, updatedAt: 0 }),
});

export type AgentOptions = {
  dbPath: string; workspace: string; shellPath: string; masks: string[]; modelId: string; log: (...a: unknown[]) => void;
  fs?: SandboxFs; spillDir?: string; stub?: boolean; netNote?: string;
  /** `piayn serve --thinking` / PIAYN_THINKING (default "off"); see THINKING_LEVELS. */
  thinkingLevel?: ThinkingLevel;
};
/** Thinking levels `piayn serve --thinking` accepts. "off" sends no reasoning option at all. */
export const THINKING_LEVELS = ["off", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export async function openAgent(opts: AgentOptions) {
  // Every model output is masked before pi-durable stores it (see maskingModels in models.ts).
  const models = opts.stub ? stubThinkingOn(maskingModels(createStubModels())) : maskingModels(createCliproxyModels());
  const model = opts.stub ? { provider: STUB_PROVIDER, modelId: "stub" } : { provider: PROVIDER_ID, modelId: opts.modelId };
  const registry = createRegistry();
  registry.install(CodingTools); // read, write, edit, bash
  registry.install(defineExtension({
    name: "piayn",
    tools: [createSafeBashTool({ cwd: opts.workspace, spillDir: opts.spillDir })], // same name: replaces CodingTools' bash
    hooks: [hook(ToolTask, {
      // A tool call whose arguments held an exact known secret (write/edit content, oldText/newText, a bash command) is
      // refused, not run with "[REDACTED]" in place of the value. The model output was already masked before storage
      // and the call marked (models.ts); the args check also covers nested calls. Logged without the value.
      beforeTool: (call: any, api: any) => {
        if (!call?.[SECRET_REFUSED] && !containsKnownSecretDeep(call?.arguments ?? {})) return undefined;
        opts.log(`tool call refused: ${String(call?.name).slice(0, 40)} in session ${api?.conversationId ?? "?"}: arguments contain a secret value`);
        return { block: "refused: arguments contain a secret value" };
      },
      // Execution-level masking of every tool result before it is stored or sent to the model: exact known secret values
      // only, so a read result equals the file on disk unless it holds one of the server's own secrets.
      // exact values first (a whole known secret at the cut becomes [REDACTED]), then the cut tail (see cutTail)
      afterTool: (call, result) => cutTail(call, maskExecDeep(result)) as any, // output, details and diagnostics
    })],
    sections: [
      section("preamble", () => [
        "You are piayn, a concise coding agent. Work in the workspace directory; tools cannot reach files outside it.",
        "bash runs in a sandbox with no network credentials. Never rerun a command that was interrupted unless asked.",
        opts.netNote ?? "",
      ].join("\n"), { tag: false }),
      section("cwd", () => opts.workspace),
    ],
  }));
  const harness = await Harness.open(await openNodeSqliteStorage(opts.dbPath), {
    models,
    registry,
    env: () => createConfinedEnv(opts.workspace, opts.shellPath, { masks: opts.masks, fs: opts.fs, spillDir: opts.spillDir }) as any,
    // One tool at a time: no tool can race another tool's path check (and the file helper serializes I/O anyway).
    settings: { toolExecution: "sequential" },
    onReport: (e: any) => opts.log("pi-durable:", maskAll(String(e?.message ?? e))),
  }, context);
  return { harness, model, thinkingLevel: opts.thinkingLevel ?? ("off" as ThinkingLevel) };
}

export type Agent = Awaited<ReturnType<typeof openAgent>>;

export async function listSessions(agent: Agent) {
  const page = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200), context);
  const out = [];
  for (const c of page.items as any[]) {
    if (c.owner) continue; // subagent conversations are not top-level sessions
    const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
    out.push({ id: String(c.id), title: meta?.title || "(untitled)", createdAt: meta?.createdAt ?? 0, updatedAt: meta?.updatedAt ?? 0 });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || Number(b.id) - Number(a.id));
}

export async function createSession(agent: Agent, workspace: string) {
  const conv = await agent.harness.createConversation({ ownership: { kind: "ownerless" }, agent: { model: agent.model, thinkingLevel: agent.thinkingLevel, cwd: workspace } }, context);
  const now = Date.now();
  await conv.commit(async (tx: any) => { Object.assign(await tx.doc(SessionMeta, conv.id), { title: "", createdAt: now, updatedAt: now }); }, context);
  return conv;
}

export async function getSession(agent: Agent, id: string) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) return undefined;
  const conv = await agent.harness.conversation(n as any, context).catch(() => undefined);
  if (!conv) return undefined;
  const meta = await agent.harness.snapshot(SessionMeta, conv.id, context);
  return meta?.createdAt ? conv : undefined; // only sessions created through piayn
}

/**
 * Input the server refuses to store (the login-token scan could not cover it; see mask.ts, fail closed). Over HTTP this
 * is unreachable in practice: a message body over 200 KB gets 413 first, and 200 KB cannot exhaust the 1.5 M-hash
 * budget (at most ~200 K windows). It guards direct callers and any future larger limit.
 */
export class InputRejected extends Error {}

// The read tool cuts a line longer than its byte limit (50KB) mid-line: a base64url run ending at that cut may be the
// start of a token whose rest was cut off (no hash can recognize a prefix), so the run's last (up to) 42 characters are
// masked (also a tail that is the start of a known secret). Other truncation (by lines, or bytes at a line boundary)
// only outputs whole lines, which never split a token. The tool's hint `… | tail -c +N` (continue after the shown part)
// is moved back by the masked bytes, so continuing from it shows them (the rest of the line is read whole).
export function cutTail(call: any, result: any) {
  const t = result?.details?.truncation;
  if (call?.name !== "read" || !t?.firstLineExceedsLimit || !Array.isArray(result.output)) return result;
  const out = [...result.output];
  let removed = "";
  for (let i = out.length - 1; i >= 0; i--) if (out[i]?.type === "text") { const c = cutTailOf(out[i].text); removed = c.removed; out[i] = { ...out[i], text: c.text }; break; }
  if (!removed) return result;
  const bytes = Buffer.byteLength(removed, "utf8");
  const diagnostics = Array.isArray(result.diagnostics)
    ? result.diagnostics.map((d: any) => typeof d?.message === "string" && /tail -c \+\d+/.test(d.message)
      ? { ...d, message: `${d.message.replace(/tail -c \+(\d+)/, (_m: string, n: string) => `tail -c +${Number(n) - bytes}`)} (the last ${bytes} bytes shown were masked as [CUT-REDACTED]; this offset starts at them)` }
      : d)
    : result.diagnostics;
  return { ...result, output: out, diagnostics };
}

export async function sendMessage(conv: any, text: string, requestId?: string, thinkingLevel?: ThinkingLevel) {
  if (scanExhausted(text)) throw new InputRejected(`message refused: ${text.length} characters cannot be fully scanned for secrets (token scan budget); send it in smaller parts`);
  // The server's thinking level applies to every session, also ones created under an earlier setting.
  if (thinkingLevel && (await conv.agent(context)).thinkingLevel !== thinkingLevel) await conv.configure({ thinkingLevel }, context);
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.title) m.title = maskAll(text).replace(/\s+/g, " ").slice(0, 80);
    m.updatedAt = Date.now();
  }, context);
  // User input is masked (execution level) before it is stored and before the model sees it.
  const sub = await conv.submit({ type: "input", content: maskExec(text), requestId, whenBusy: "steer" }, context);
  return { id: String(sub.id) };
}

const textOf = (content: any) => typeof content === "string" ? content
  : (content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");

/**
 * UI summary of a conversation view. Every string is masked before it leaves the server (display level, maskAll). Live
 * texts (the answer still streaming, a running tool's output) are execution-masked partials whose private-key body may
 * still be followed by an END (or be cut there): only liveVisible's part of them is shown (see mask.ts).
 */
export function summarize(value: any) {
  const items: any[] = [];
  const tools = new Map<string, any>();
  const assistant = (message: any, live: boolean, aborted = false) => {
    for (const part of message.content ?? []) {
      if (part.type === "text" && part.text) items.push({ type: "assistant", text: live ? liveVisible(part.text) : part.text, live, aborted });
      if (part.type === "thinking" && part.thinking) items.push({ type: "thinking", text: live ? liveVisible(part.thinking) : part.thinking, live });
      if (part.type === "toolCall") {
        const tool = { type: "tool", id: part.id, name: part.name, args: part.arguments, status: "pending", output: "" };
        tools.set(part.id, tool);
        items.push(tool);
      }
    }
    if (message.stopReason === "error" && message.errorMessage) items.push({ type: "note", text: `Model error: ${message.errorMessage}` });
    if (message.stopReason === "aborted") items.push({ type: "note", text: "Answer was cut off (aborted or crashed); it is retried automatically." });
  };
  for (const entry of value.entries ?? []) {
    const message = entry.model?.[0];
    if (entry.kind === "pi.user") items.push({ type: "user", text: textOf(message?.content) });
    else if (entry.kind === "pi.assistant" && message) assistant(message, false);
    else if (entry.kind === "pi.tool-result" && message) {
      const tool = tools.get(message.toolCallId);
      const output = textOf(message.content);
      // Status from the structured diagnostics pi-durable stores with the entry (code "interrupted"/"abandoned" after a
      // restart, "aborted" on stop); the text match is only a fallback for entries without data.
      const codes: string[] = (entry.data?.diagnostics ?? []).map((d: any) => d?.code);
      const status = !message.isError ? "done"
        : codes.includes("interrupted") || codes.includes("abandoned") ? "interrupted"
        : codes.includes("aborted") ? "aborted"
        : entry.data?.diagnostics === undefined && /was interrupted/i.test(output) ? "interrupted"
        : "error";
      if (tool) Object.assign(tool, { status, output });
    } else if (entry.kind === "pi.compaction") items.push({ type: "note", text: "Older messages were summarized." });
    else if (entry.kind === "pi.reset") items.push({ type: "note", text: "Started a fresh context." });
  }
  const live = value.docs?.["pi.live"] ?? {};
  if (live.generation?.message) assistant(live.generation.message, true);
  for (const running of live.tools ?? []) {
    const tool = tools.get(running.callId);
    if (tool && running.status !== "done") Object.assign(tool, { status: running.status, output: liveVisible(String(running.output ?? "")) });
  }
  for (const queued of value.docs?.["pi.inbox"]?.items ?? []) {
    const c = queued.entry?.model?.[0]?.content ?? queued.content;
    if (c) items.push({ type: "user", text: textOf(c), queued: true });
  }
  const agent = value.docs?.["pi.agent"]?.model;
  // Mask first, then truncate: a cut must never split a secret so that the pattern no longer matches.
  const masked = maskDeep({ busy: live.run !== undefined, model: agent ? `${agent.provider}/${agent.modelId}` : "", items });
  for (const item of masked.items) if (item.type === "tool" && typeof item.output === "string") item.output = item.output.slice(-8000);
  masked.items = masked.items.slice(-400);
  return masked;
}
