// Stage 12.6a (D649): what a trial's transcript says, read from its home's piayn.sqlite (readonly, after the server
// stopped): every conversation of the trial (the top session, its subagents, team members), so tokens and calls
// include the helpers'.
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ToolCall } from "./grade.ts";

export type Metrics = {
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  /** List-price estimate (usage.cost.total), dollars. */
  costEst: number;
  modelCalls: number;
  toolCalls: Record<string, number>;
  toolErrors: Record<string, number>;
  compactions: number;
  todoStalled: number;
  conversations: number;
};

export type DbFacts = { answer: string; calls: ToolCall[]; metrics: Metrics };

const textOf = (content: unknown) => (Array.isArray(content) ? content.filter((p: any) => p?.type === "text").map((p: any) => String(p.text ?? "")).join("") : typeof content === "string" ? content : "");

export function readFacts(home: string, topConv: number): DbFacts {
  const m: Metrics = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, costEst: 0, modelCalls: 0, toolCalls: {}, toolErrors: {}, compactions: 0, todoStalled: 0, conversations: 0 };
  const file = join(home, "data", "piayn.sqlite");
  if (!existsSync(file)) return { answer: "", calls: [], metrics: m };
  const db = new Database(file, { readonly: true });
  try {
    const rows = db.query("select conversation_id c, json_extract(record, '$.kind') k, record from entries order by id").all() as { c: number; k: string; record: string }[];
    const calls: ToolCall[] = [];
    const byId = new Map<string, ToolCall>();
    const convs = new Set<number>();
    let answer = "";
    for (const r of rows) {
      convs.add(r.c);
      if (r.k === "pi.compaction") { m.compactions++; continue; }
      if (r.k === "piayn.todo") { if (r.record.includes('"stalled"')) m.todoStalled++; continue; }
      if (r.k !== "pi.assistant" && r.k !== "pi.tool-result") continue;
      const msg = (JSON.parse(r.record) as any).model?.[0];
      if (!msg) continue;
      if (r.k === "pi.assistant") {
        m.modelCalls++;
        const u = msg.usage ?? {};
        m.tokens.input += u.input ?? 0; m.tokens.output += u.output ?? 0; m.tokens.cacheRead += u.cacheRead ?? 0; m.tokens.cacheWrite += u.cacheWrite ?? 0;
        m.costEst += u.cost?.total ?? 0;
        for (const p of Array.isArray(msg.content) ? msg.content : []) {
          if (p?.type !== "toolCall") continue;
          const call: ToolCall = { conv: r.c, name: String(p.name), args: p.arguments, isError: false, text: "" };
          calls.push(call);
          byId.set(String(p.id), call);
          m.toolCalls[call.name] = (m.toolCalls[call.name] ?? 0) + 1;
        }
        const t = textOf(msg.content).trim();
        if (r.c === topConv && t) answer = t;
      } else {
        const call = byId.get(String(msg.toolCallId));
        if (call) { call.isError = msg.isError === true; call.text = textOf(msg.content).slice(0, 4000); }
        if (msg.isError === true) m.toolErrors[String(msg.toolName)] = (m.toolErrors[String(msg.toolName)] ?? 0) + 1;
      }
    }
    m.tokens.total = m.tokens.input + m.tokens.output + m.tokens.cacheRead + m.tokens.cacheWrite;
    m.conversations = convs.size;
    return { answer, calls, metrics: m };
  } finally { db.close(); }
}
