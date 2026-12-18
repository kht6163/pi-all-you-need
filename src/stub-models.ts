// The tests' stub model (PIAYN_STUB) and stub providers (PIAYN_STUB_PROVIDERS), in one place (Stage 9.0f, D440: moved
// as written from src/models.ts and src/registry.ts; src/agent.ts builds them in only under those switches).

// ---------------------------------------------------------------------------------------------------------------------
// Stub model for tests (PIAYN_STUB=1): no network, deterministic replies driven by the last message.
//   "STUB_BASH:<cmd>"  -> calls bash with <cmd>, then summarizes the result (Stage 6.2w: also a team message's text)
//   "STUB_TOOL:<name> <json args>" -> calls any tool (read/write/edit) with those arguments
//   "STUB_CALLS:<json [[name, args], ...]>" -> one answer that calls several tools at once (Stage 3.2h: subagents spawned together)
//   "STUB_STEPS:<json [[name, args], ...]>" -> (Stage 11.9x) one call a round, in order (the answers since the request
//                         count the rounds), then "tool finished: …" (plan first's counting, src/work-gate.ts)
//   "STUB_READ_EDIT:<path>" -> read, then edit the first line exactly as the read result showed it
//   "STUB_LONG:<n>"    -> streams n numbered words (paced)
//   "STUB_LONG:<n>@<tps>" -> (Stage 7.8a, D408) the same words at <tps> tokens a second whatever PIAYN_STUB_TPS says: a
//                         test that watches an answer stream names its speed (the tests' default is 0, at once)
//   "STUB_HOLD:<absolute path>" -> (Stage 5.4a) streams STUB_HOLD_HEAD, then waits until that file exists (a test makes it:
//                         tests/helpers/gate.ts) or the request is stopped, then " released" and ends: a run a test
//                         holds open by a flag instead of a clock (a slow PIAYN_STUB_TPS); the file stays, so a rerun
//                         of the request (a retry, a restart's) passes at once (stubHoldOf, stubHoldStream)
//   "STUB_TOOLS_HOLD:<absolute path>" -> (Stage 11.9d) STUB_HOLD's, ending " " and the STUB_TOOLS answer of its request
//                         instead of " released": what a restart's rerun of a held request offers
//   "STUB_FAIL:<text>" -> (Stage 5.2g) a model error with <text> (stopReason "error"; not retried unless <text> says so)
//   "STUB_SECRET"      -> streams text containing $PIAYN_STUB_SECRET and a fake key, split across chunks
//   "STUB_SECRET_TOOL:<name> <json args>" -> like STUB_TOOL, with "@STUB_SECRET@" in the args replaced by the secret
//   "STUB_THINK_SECRET" / "STUB_THINK_PLAIN" -> signed thinking (with / without the secret) + a bash call; after the
//                         tool result it replies "thinking=<reasoning option it was called with>" (stubThinkingOn
//                         turns thinking on for these sessions, so the thinking guard can be observed)
//   "STUB_REASONING"   -> "reasoning=<reasoning option it was called with, or off>" (checks --thinking end to end)
//   "STUB_CWD"         -> "cwd=<the system prompt's cwd section>" (the folder the model is told it works in)
//   "STUB_CONTEXT"     -> "context=<the system prompt's project_context section, or (none)>" (AGENTS.md / CLAUDE.md)
//   "STUB_SKILLS"      -> "skills=<the system prompt's skills section, or (none)>" (the project's skills, prompts.ts)
//   "STUB_INSTRUCTIONS" -> "instructions=<the system prompt's instructions section, or (none)>" (per-session instructions)
//   "STUB_PLAN"        -> "plan=<the plan_mode section in effect, or (none)>" (plan mode, plan.ts PLANNING)
//   "STUB_SECTION:<key>" -> "<key>=<the tagged section <key> in effect, or (none)>" (like STUB_PLAN, for any section)
//   "STUB_SYSTEM"      -> "system=<sha256 of the whole system prompt in effect, 16 hex>" (Stage 3.8r: two sessions of a
//                         project share it, the provider's prompt-cache prefix)
//   "STUB_PROMPT_SIZES" -> "sizes=<JSON {system: the system prompt's characters, sections: {key: characters}, tools: {name: characters of {name, description,
//                         parameters} as JSON}}>" (Stage 4.1c, tests/prompt-budget.test.ts: the request's sections, the last
//                         patch winning, and its offered tools; sizes only, no text)
//   "STUB_BIG:<text>"  -> "big <n>" (n = the message's length): a large message with a short answer (compaction tests)
//   a compaction's summarization request (pi-durable's summarizer system prompt) -> "stub summary: focus=<the
//   "Additional focus" of a manual compaction, or none>"; a focus "STUB_HOLD:<absolute path>" answers only once
//                         that file exists or it is stopped (Stage 12.3h: a manual compaction still summarizing while a test looks)
//   PiP's own summary request (Stage 3.4m, src/pip-compact.ts: its system message starts "You write the notes PiP") ->
//                         "pip notes: leftOut=<how many "[left out: what a session said]" its source holds> canary=<yes|no:
//                         PIP_CANARY in it>"; STUB_PIP_SUMMARY_FAIL in it -> an error response (stopReason "error")
//   "STUB_CODE:<js>"   -> calls codemode with <js> as the script (the rest of the message, newlines kept)
//   "STUB_SAY_TOOL:<name> <json>\n<text>" -> (Stage 5.2d) one round with <text> as its words and a call of <name> with <json>
//   "STUB_SUMMARY"     -> (Stage 12.6d) "summary=<sha256 of the request's compaction summary message's content, 16 hex> end=<its
//                         last line>", or "summary=(none)"
//   "STUB_NOTES"       -> "notes=<the user messages of the context starting "[note] ", joined by " | ", or (none)>"
//   "STUB_TOOLS"       -> "tools=<offered tool names, comma-separated> codemode=<yes|no>" (the <codemode> section)
//   a title request (titles.ts TITLE_PROMPT, Stage 2.5r) -> `Title: "Stub <the message's first three words>".` (cleaned to
//                         "Stub w1 w2 w3"); a message holding STUB_TITLE_PROSE -> a long sentence (no title),
//                         STUB_TITLE_SECRET -> a title with $PIAYN_STUB_SECRET in it, STUB_TITLE_CUT -> cut off at the
//                         token limit (stopReason "length")
//   a typed skill's message ("/skill:<name> STUB_...": prompts.ts skillMessage's <skill> block, then the request) whose
//                         request starts with STUB_ -> as that request alone (Stage 3.9h: "/skill:archify STUB_TOOL:archify {…}")
//   "STUB_LIMIT:<json>" -> (Stage 3.9u) while the harness clock (Date.now() + PIAYN_CLOCK_OFFSET_MS) is before json.until
//                         (epoch ms): a provider limit, an error before any content, its response's status (json.status,
//                         default 429) and headers (json.headers, default retry-after: the seconds left) given to the
//                         request's onResponse, its text json.text (default "429 rate_limit_error: Too Many Requests");
//                         from then on "stub reply: limit cleared" (json.words: then that many numbered words, " w1 w2 ...",
//                         paced as STUB_LONG: a streamed answer after the wait, Stage 3.9y); json.hold (an absolute path,
//                         Stage 9.3f): that cleared answer streams its first half of words at once, then waits for that
//                         file (tests/helpers/gate.ts) or a stop as STUB_HOLD does, then the rest: a test sees the
//                         partial answer by a flag instead of a clock (stubLimitHoldOf); json.clear (an absolute path,
//                         Stage 12.3p): the limit is also over once that file exists (a test clears it by a flag, not by
//                         racing json.until against how soon the first request reaches the stub)
//   anything else      -> "stub reply: <the input>"

import { existsSync } from "node:fs";
import { registerSecret } from "./mask.ts";
import { registerListen } from "./bind.ts";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { createFauxCore, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { calculateCost, createModels } from "@earendil-works/pi-ai/models";
import { getCurrentSystemMessage, getCurrentSystemPrompt } from "@earendil-works/pi-ai/utils/transcript";
import { createHash } from "node:crypto";
import { TITLE_PROMPT } from "./titles.ts";
import { STUB_PROVIDER } from "./models.ts";
import { createProvider, envApiKeyAuth, type Provider } from "@earendil-works/pi-ai";

/**
 * A workflow node's brief ends with the server's line (src/workflows.ts nodeFooter, Stage 5.2g); (Stage 12.0g) a worktree
 * node's line and the line of its dependencies' branches may follow it (worktreeLine, dependsBranchesLine).
 */
const NODE_FOOTER = /(?:\n\n\[(?:workflow wf\d+, node [a-z0-9-]+: |You work in a git worktree of your own: |[a-z0-9-]+ worked on branch )[^\n]*\])+$/;
const textOfMsg = (m: any) => typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
function stubReply(context: any, options?: any) {
  // section patches (a changed cwd section, pi-durable's pi.system entries) arrive as mid-transcript system messages:
  // the reply is driven by the conversation's own messages
  const all = context.messages ?? [];
  const msgs = all.filter((m: any) => m?.role !== "system");
  const last = msgs[msgs.length - 1];
  // (Stage 6.0t) a time-gap note right after the person's message (src/time-gap.ts, "[note] …"): the stub answers the message
  const noteAfter = last?.role === "user" && textOfMsg(last).startsWith("[note] ") && msgs[msgs.length - 2]?.role === "user";
  const prompt = noteAfter ? msgs[msgs.length - 2] : last;
  const lastUser = noteAfter ? prompt : [...msgs].reverse().find((m: any) => m.role === "user");
  // PiP's own summary (Stage 3.4m, src/pip-compact.ts): what reached the summarizer, so a test can see a session's fenced
  // text left out (PIP_CANARY) and the decline path (STUB_PIP_SUMMARY_FAIL)
  if (all.some((m: any) => m?.role === "system" && /^You write the notes PiP/.test(textOfMsg(m)))) {
    const text = textOfMsg(lastUser);
    if (text.includes("STUB_PIP_SUMMARY_FAIL")) return fauxAssistantMessage("", { stopReason: "error", errorMessage: "stub summary model failed" });
    return fauxAssistantMessage(`pip notes: leftOut=${text.split("[left out: what a session said]").length - 1} canary=${text.includes("PIP_CANARY") ? "yes" : "no"}`);
  }
  // pi-durable's compaction summarizer (harness/compaction.js SUMMARIZATION_SYSTEM_PROMPT): a short summary that names
  // the focus it was given, so a test can see a manual compaction's instructions arrive
  // (its system prompt is the request's first message, role "system", not context.systemPrompt)
  if ([String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map(textOfMsg)].some((t) => /^You are a context summarization assistant/.test(t))) {
    const focus = /\n\nAdditional focus: ([\s\S]*)$/.exec(textOfMsg(lastUser));
    return fauxAssistantMessage(`stub summary: focus=${focus ? focus[1].trim() : "none"}`);
  }
  if (textOfMsg(lastUser).startsWith(TITLE_PROMPT)) {
    const message = /<message>\n([\s\S]*?)\n<\/message>/.exec(textOfMsg(lastUser))?.[1] ?? "";
    if (message.includes("STUB_TITLE_PROSE")) return fauxAssistantMessage("Well, I think this session is mostly about something the user wants done, so a title could be many things really.");
    if (message.includes("STUB_TITLE_SECRET")) return fauxAssistantMessage(`Title: ${process.env.PIAYN_STUB_SECRET ?? ""} rollout notes`);
    if (message.includes("STUB_TITLE_CUT")) return fauxAssistantMessage("Partial title words", { stopReason: "length" });
    return fauxAssistantMessage(`Title: "Stub ${message.trim().split(/\s+/).slice(0, 3).join(" ")}".`);
  }
  const readEdit = /^STUB_READ_EDIT:(\S+)$/.exec(textOfMsg(lastUser).trim());
  if (readEdit && last?.role === "toolResult" && last.toolName === "read") {
    // Like a model: take the first line exactly as the read result showed it and edit it.
    const first = textOfMsg(last).split("\n")[0];
    return fauxAssistantMessage(fauxToolCall("edit", { path: readEdit[1], edits: [{ oldText: first, newText: `${first} // edited` }] }), { stopReason: "toolUse" });
  }
  if (readEdit && last?.role === "user") return fauxAssistantMessage(fauxToolCall("read", { path: readEdit[1] }), { stopReason: "toolUse" });
  const think = /^STUB_THINK_(SECRET|PLAIN)$/.exec(textOfMsg(lastUser).trim());
  if (think && last?.role === "toolResult") return fauxAssistantMessage(`thinking=${options?.reasoning ?? "off"}`);
  if (think && last?.role === "user") {
    const secret = think[1] === "SECRET" ? ` the value is ${process.env.PIAYN_STUB_SECRET ?? ""}` : "";
    const thinking: any = { ...fauxThinking(`planning the next step${secret}`), thinkingSignature: "stub-signature-0123456789" };
    return fauxAssistantMessage([thinking, fauxToolCall("bash", { command: "echo think-ok", timeout: 30 })], { stopReason: "toolUse" });
  }
  const steps = /^STUB_STEPS:([\s\S]+)$/.exec(textOfMsg(lastUser).trim());
  if (steps) {
    const list = JSON.parse(steps[1]!) as [string, any][];
    const round = msgs.slice(msgs.lastIndexOf(lastUser) + 1).filter((m: any) => m?.role === "assistant").length;
    if (round < list.length) return fauxAssistantMessage(fauxToolCall(list[round]![0], list[round]![1]), { stopReason: "toolUse" });
  }
  if (last?.role === "toolResult") return fauxAssistantMessage(`tool finished: ${(textOfMsg(last) || JSON.stringify(last.content ?? "")).slice(0, 2000)}`);
  // (Stage 5.2g) a workflow node's brief ends with the server's line (src/workflows.ts nodeFooter): the brief alone
  const typed = textOfMsg(prompt).replace(NODE_FOOTER, "");
  const skillReq = typed.startsWith("<skill ") ? /^<skill [^>]*>[\s\S]*?\n<\/skill>\n\n(STUB_[\s\S]*)$/.exec(typed) : null;
  const input = skillReq ? skillReq[1] : typed;
  // (Stage 5.0h: also as the text of a team message, so a member's run on a lead's message can fail; Stage 6.2w: or run
  // a command, so a member started with one works until it ends)
  const teamText = /\n<team-message>\n([\s\S]*)\n<\/team-message>$/.exec(typed)?.[1];
  const bash = /^STUB_BASH:([\s\S]+)$/.exec(input.trim()) ?? (teamText !== undefined ? /^STUB_BASH:([\s\S]+)$/.exec(teamText.trim()) : null);
  if (bash) return fauxAssistantMessage(fauxToolCall("bash", { command: bash[1], timeout: 60 }), { stopReason: "toolUse" });
  const stool = /^STUB_SECRET_TOOL:(\w+) ([\s\S]+)$/.exec(input.trim());
  if (stool) {
    const args = JSON.parse(stool[2].split("@STUB_SECRET@").join(JSON.stringify(process.env.PIAYN_STUB_SECRET ?? "").slice(1, -1)));
    return fauxAssistantMessage(fauxToolCall(stool[1], args), { stopReason: "toolUse" });
  }
  const calls = /^STUB_CALLS:([\s\S]+)$/.exec(input.trim());
  if (calls) return fauxAssistantMessage((JSON.parse(calls[1]) as [string, any][]).map(([name, args]) => fauxToolCall(name, args)), { stopReason: "toolUse" });
  // (Stage 5.2d) words and a call in one round: the first line names the call, the rest is the round's text
  const say = /^STUB_SAY_TOOL:(\w+) (\{[^\n]*\})\n([\s\S]+)$/.exec(input.trim());
  if (say) return fauxAssistantMessage([fauxText(say[3]!), fauxToolCall(say[1]!, JSON.parse(say[2]!))], { stopReason: "toolUse" });
  // (Stage 12.5k: also as a team message's text, and as a line a background task printed, in its "[background]" message:
  // a member's run, or one its task woke, starts the next task)
  const tool = /^STUB_TOOL:(\w+) ([\s\S]+)$/.exec(input.trim()) ?? (teamText !== undefined ? /^STUB_TOOL:(\w+) ([\s\S]+)$/.exec(teamText.trim()) : null)
    ?? (input.startsWith("[background] ") ? /^STUB_TOOL:(\w+) (\{.*\})$/m.exec(input) : null);
  if (tool) return fauxAssistantMessage(fauxToolCall(tool[1], JSON.parse(tool[2])), { stopReason: "toolUse" });
  const fail = /^STUB_FAIL:([\s\S]+)$/.exec(input.trim());
  if (fail) return fauxAssistantMessage([], { stopReason: "error", errorMessage: fail[1] });
  const long = /^STUB_LONG:(\d+)(?:@\d+)?$/.exec(input.trim());
  if (long) return fauxAssistantMessage(Array.from({ length: Number(long[1]) }, (_, i) => `w${i + 1}`).join(" "));
  if (input.trim() === "STUB_CWD") { // the cwd section in effect: the system prompt's, unless a later patch changed it
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.cwd ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<cwd>\n([\s\S]*?)\n<\/cwd>/g)];
    return fauxAssistantMessage(`cwd=${found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_CONTEXT") { // like STUB_CWD, for the project_context section
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.project_context ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<project_context>\n([\s\S]*?)\n<\/project_context>/g)];
    return fauxAssistantMessage(`context=${found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_SKILLS") { // like STUB_CONTEXT, for the skills section
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.skills ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<skills>\n([\s\S]*?)\n<\/skills>/g)];
    return fauxAssistantMessage(`skills=${found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_INSTRUCTIONS") { // like STUB_CONTEXT, for the instructions section (pi.agent.instructions)
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.instructions ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<instructions>\n([\s\S]*?)\n<\/instructions>/g)];
    // a patch that removed the section (null) after it was set: the last word is the removal
    const removed = all.some((m: any) => m?.role === "system" && m.sections && "instructions" in m.sections && m.sections.instructions === null);
    const lastPatch = [...all].reverse().find((m: any) => m?.role === "system" && m.sections && "instructions" in m.sections);
    return fauxAssistantMessage(`instructions=${lastPatch && lastPatch.sections.instructions === null && removed ? "(none)" : found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_PLAN") { // the plan_mode section in effect: the last patch wins (null: it was removed)
    let plan: string | undefined;
    const sp = /<plan_mode>\n([\s\S]*?)\n<\/plan_mode>/.exec(String(context.systemPrompt ?? ""));
    if (sp) plan = sp[1];
    for (const m of all) {
      if (m?.role !== "system") continue;
      if (m.sections && "plan_mode" in m.sections) { const v = m.sections.plan_mode; plan = v === null ? undefined : (/<plan_mode>\n([\s\S]*?)\n<\/plan_mode>/.exec(String(v))?.[1] ?? String(v)); }
      else { const f = /<plan_mode>\n([\s\S]*?)\n<\/plan_mode>/.exec(textOfMsg(m)); if (f) plan = f[1]; }
    }
    return fauxAssistantMessage(`plan=${plan ?? "(none)"}`);
  }
  if (input.trim() === "STUB_PROMPT_SIZES") {
    // replayed as STUB_TOOLS does: sections replaced / removed, tools added / removed
    const sections: Record<string, number> = {};
    const tools: Record<string, number> = {};
    const size = (t: any) => JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters }).length;
    for (const t of context.tools ?? []) tools[t.name] = size(t);
    for (const m of all) {
      if (m?.role !== "system") continue;
      for (const [k, v] of Object.entries(m.sections ?? {})) { if (typeof v === "string") sections[k] = v.length; else delete sections[k]; }
      for (const t of m.toolsRemoved ?? []) delete tools[typeof t === "string" ? t : t?.name];
      for (const t of m.toolsAdded ?? []) tools[t.name] = size(t);
    }
    return fauxAssistantMessage(`sizes=${JSON.stringify({ system: String(context.systemPrompt ?? "").length, sections, tools })}`);
  }
  if (input.trim() === "STUB_SYSTEM") { // the system prompt as a provider without mid-conversation system messages gets it
    const text = `${String(context.systemPrompt ?? "")}\n${getCurrentSystemPrompt(all as any)}`;
    return fauxAssistantMessage(`system=${new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 16)}`);
  }
  const sec = /^STUB_SECTION:([a-z_]{1,40})$/.exec(input.trim());
  if (sec) { // any tagged section in effect, as STUB_PLAN: the last patch wins (null: it was removed)
    const key = sec[1]!, re = new RegExp(`<${key}>\\n([\\s\\S]*?)\\n</${key}>`);
    let v: string | undefined = re.exec(String(context.systemPrompt ?? ""))?.[1];
    for (const m of all) {
      if (m?.role !== "system") continue;
      if (m.sections && key in m.sections) { const x = m.sections[key]; v = x === null ? undefined : (re.exec(String(x))?.[1] ?? String(x)); }
      else { const f = re.exec(textOfMsg(m)); if (f) v = f[1]; }
    }
    return fauxAssistantMessage(`${key}=${v ?? "(none)"}`);
  }
  const limit = /^STUB_LIMIT:(\{[\s\S]*\})$/.exec(input.trim()) ?? (teamText !== undefined ? /^STUB_LIMIT:(\{[\s\S]*\})$/.exec(teamText.trim()) : null);
  if (limit) {
    let o: any = {};
    try { o = JSON.parse(limit[1]!); } catch { /* a broken directive: no limit */ }
    const now = Date.now() + (Number(process.env.PIAYN_CLOCK_OFFSET_MS) || 0);
    const words = Math.min(Math.max(0, Math.floor(Number(o.words) || 0)), 2000);
    if (!stubLimitOn(o)) return fauxAssistantMessage(`stub reply: limit cleared${Array.from({ length: words }, (_, i) => ` w${i + 1}`).join("")}`);
    const status = Number(o.status) || 429;
    const headers = o.headers && typeof o.headers === "object" ? o.headers : { "retry-after": String(Math.ceil((Number(o.until) - now) / 1000)) };
    try { void options?.onResponse?.({ status, headers }, undefined); } catch { /* the stub's response is all the same */ }
    return fauxAssistantMessage([], { stopReason: "error", errorMessage: typeof o.text === "string" ? o.text : "429 rate_limit_error: Too Many Requests" });
  }
  if (input.startsWith("STUB_BIG:")) return fauxAssistantMessage(`big ${input.length}`);
  const code = /^STUB_CODE:([\s\S]+)$/.exec(input.trim());
  if (code) return fauxAssistantMessage(fauxToolCall("codemode", { code: code[1] }), { stopReason: "toolUse" });
  if (input.trim() === "STUB_SUMMARY") { // (Stage 12.6d) the request's compaction summary message, as sent
    const m = all.find((x: any) => x?.role === "user" && textOfMsg(x).startsWith("The conversation history before this point was compacted"));
    const t = m ? textOfMsg(m) : "";
    return fauxAssistantMessage(m ? `summary=${new Bun.CryptoHasher("sha256").update(JSON.stringify(m.content)).digest("hex").slice(0, 16)} end=${t.slice(t.lastIndexOf("\n") + 1)}` : "summary=(none)");
  }
  if (input.trim() === "STUB_NOTES") { // notes the server added for the model (a revert from the Changes view)
    const found = all.filter((m: any) => m?.role === "user").map(textOfMsg).filter((t: string) => t.startsWith("[note] "));
    return fauxAssistantMessage(`notes=${found.length ? found.join(" | ") : "(none)"}`);
  }
  if (input.trim() === "STUB_TOOLS") return fauxAssistantMessage(stubToolsText(context));
  if (input.trim() === "STUB_REASONING") return fauxAssistantMessage(`reasoning=${options?.reasoning ?? "off"}`);
  if (input.trim() === "STUB_SECRET") {
    const fake = "sk-ant-api03-" + "Z".repeat(40);
    return fauxAssistantMessage(fauxText(`begin ${process.env.PIAYN_STUB_SECRET ?? ""} middle ${fake} end ${"pad ".repeat(60)}`));
  }
  return fauxAssistantMessage(`stub reply: ${input}`);
}
/** Stub only: sessions driven by STUB_THINK_* run with reasoning "high", as a thinking-enabled real model would.
 * Wraps OUTSIDE maskingModels, so the thinking guard inside sees (and may switch off) that option. */
export function stubThinkingOn<M extends object>(models: M): M {
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      if (prop === "streamSimple") {
        return (model: any, context: any, options: any, ...rest: any[]) => {
          const msgs: any[] = context?.messages ?? [];
          const lastUser = [...msgs].reverse().find((m) => m?.role === "user");
          const on = /^STUB_THINK_/.test(textOfMsg(lastUser).trim());
          return target.streamSimple(model, context, on ? { ...options, reasoning: "high" } : options, ...rest);
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
/** The STUB_TOOLS answer of a request: "tools=<offered tool names, comma-separated> codemode=<yes|no>". */
function stubToolsText(context: any): string {
  // replay the system messages in order (pi-ai SystemMessage): sections replaced / removed (null), tools added / removed
  const tools = new Map<string, true>(((context.tools ?? []) as any[]).map((t) => [t.name, true]));
  const sections = new Map<string, string>();
  let text = String(context.systemPrompt ?? "");
  for (const m of context.messages ?? []) {
    if (m?.role !== "system") continue;
    text += `\n${textOfMsg(m)}`;
    for (const [k, v] of Object.entries(m.sections ?? {})) { if (v === null) sections.delete(k); else sections.set(k, String(v)); }
    for (const t of m.toolsRemoved ?? []) tools.delete(typeof t === "string" ? t : t?.name);
    for (const t of m.toolsAdded ?? []) tools.set(t.name, true);
  }
  const cm = sections.has("codemode") || (!sections.size && text.includes("<codemode>"));
  return `tools=${[...tools.keys()].join(",")} codemode=${cm ? "yes" : "no"}`;
}
/** The text of a request's last message when a user's (a node's brief without the server's line), or undefined. */
function lastAsked(context: any): string | undefined {
  const msgs = (context?.messages ?? []).filter((m: any) => m?.role !== "system");
  const last = msgs[msgs.length - 1];
  return last?.role === "user" ? textOfMsg(last).replace(NODE_FOOTER, "").trim() : undefined;
}
/** (Stage 7.8a, D408) The speed a "STUB_LONG:<n>@<tps>" request names (its last message, a node's brief without the
 * server's line), or undefined: the request streams at PIAYN_STUB_TPS. */
function stubPaceOf(context: any): number | undefined {
  const m = /^STUB_LONG:\d+@(\d+)$/.exec(lastAsked(context) ?? "");
  return m ? Number(m[1]) : undefined;
}
/** (Stage 5.4a) The file a "STUB_HOLD:<absolute path>" request waits for (its last message, a node's brief without the
 * server's line), or undefined: the request is no hold. */
function stubHoldOf(context: any): string | undefined {
  return /^STUB_HOLD:(\/\S+)$/.exec(lastAsked(context) ?? "")?.[1];
}
/** (Stage 12.3h) Resolves once `flag` exists or `signal` aborts (a held compaction summary's wait). */
function flagOrStop(flag: string, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearInterval(timer); signal?.removeEventListener("abort", done); resolve(); };
    const look = () => { if (signal?.aborted || existsSync(flag)) done(); };
    const timer = setInterval(look, HOLD_LOOK_MS);
    (timer as any).unref?.();
    signal?.addEventListener("abort", done, { once: true });
    look();
  });
}
/** Whether a "STUB_LIMIT:<json>" limit is still on: the harness clock before json.until and json.clear (Stage 12.3p) not there. */
function stubLimitOn(o: any): boolean {
  if (typeof o.clear === "string" && o.clear.startsWith("/") && existsSync(o.clear)) return false;
  return Number(o.until) > Date.now() + (Number(process.env.PIAYN_CLOCK_OFFSET_MS) || 0);
}
/** (Stage 9.3f) A cleared "STUB_LIMIT:<json>" request with json.hold (an absolute path): its file, what streams at once
 * and the rest after the file; undefined: no hold, or the limit is still on (the faux reply answers it). */
function stubLimitHoldOf(context: any): { flag: string; head: string; tail: string } | undefined {
  const m = /^STUB_LIMIT:(\{[\s\S]*\})$/.exec(lastAsked(context) ?? "");
  if (!m) return undefined;
  let o: any = {};
  try { o = JSON.parse(m[1]!); } catch { return undefined; }
  if (typeof o.hold !== "string" || !o.hold.startsWith("/")) return undefined;
  if (stubLimitOn(o)) return undefined;
  const words = Array.from({ length: Math.min(Math.max(0, Math.floor(Number(o.words) || 0)), 2000) }, (_, i) => ` w${i + 1}`);
  const half = Math.ceil(words.length / 2);
  return { flag: o.hold, head: `stub reply: limit cleared${words.slice(0, half).join("")}`, tail: words.slice(half).join("") };
}
/** How often a held stub answer looks for its file. */
const HOLD_LOOK_MS = 20;
/** What a held stub answer streams at once: longer than the masker holds back (HOLD_BACK), so some of it shows live. */
export const STUB_HOLD_HEAD = `stub hold:${Array.from({ length: 50 }, (_, i) => ` h${i + 1}`).join("")}`;
/** A held stub answer once its file was there. */
export const STUB_HOLD_TEXT = `${STUB_HOLD_HEAD} released`;
/**
 * (Stage 5.4a) A held stub answer: STUB_HOLD_HEAD at once (the run streams: a live answer), then nothing until `flag`
 * exists, then " released" and the end (stopReason "stop"); a stop (the request's signal) ends it as an aborted answer,
 * as the faux provider ends one between chunks (stopReason "aborted", the text so far). (Stage 9.3f) `head`·`tail`: a
 * held STUB_LIMIT answer's own halves.
 */
function stubHoldStream(model: any, flag: string, options: any, head = STUB_HOLD_HEAD, tail = " released") {
  const out = createAssistantMessageEventStream();
  const signal: AbortSignal | undefined = options?.signal;
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const partial: any = { role: "assistant", content: [], api: model?.api, provider: model?.provider, model: model?.id, usage, stopReason: "pending", timestamp: Date.now() };
  const aborted = () => {
    const m = { ...partial, content: partial.content.map((c: any) => ({ ...c })), stopReason: "aborted", errorMessage: "Request was aborted", timestamp: Date.now() };
    out.push({ type: "error", reason: "aborted", error: m } as any);
    out.end(m);
  };
  queueMicrotask(async () => {
    try { await options?.onResponse?.({ status: 200, headers: {} }, model); } catch { /* the stub's response is all the same */ }
    if (signal?.aborted) return aborted();
    out.push({ type: "start", partial: { ...partial } } as any);
    partial.content = [{ type: "text", text: "" }];
    out.push({ type: "text_start", contentIndex: 0, partial: { ...partial } } as any);
    partial.content[0].text = head;
    out.push({ type: "text_delta", contentIndex: 0, delta: head, partial: { ...partial } } as any);
    const released = await new Promise<boolean>((resolve) => {
      const done = (v: boolean) => { clearInterval(timer); signal?.removeEventListener("abort", stop); resolve(v); };
      const stop = () => done(false);
      const look = () => { if (signal?.aborted) done(false); else if (existsSync(flag)) done(true); };
      const timer = setInterval(look, HOLD_LOOK_MS);
      (timer as any).unref?.();
      signal?.addEventListener("abort", stop, { once: true });
      look();
    });
    if (!released) return aborted();
    if (tail) {
      partial.content[0].text += tail;
      out.push({ type: "text_delta", contentIndex: 0, delta: tail, partial: { ...partial } } as any);
    }
    out.push({ type: "text_end", contentIndex: 0, content: partial.content[0].text, partial: { ...partial } } as any);
    const message = { ...partial, content: [{ type: "text", text: partial.content[0].text }], stopReason: "stop", timestamp: Date.now() };
    out.push({ type: "done", reason: "stop", message } as any);
    out.end(message);
  });
  return out;
}
/**
 * The stub provider ("piayn-stub", model "stub"), set into `registry` (default: a new empty one; the server passes its
 * full registry so the built-in and PIAYN_STUB_PROVIDERS providers sit next to it). The model reasons ("reasoning":
 * true) so the --thinking level survives clampThinkingLevel and STUB_REASONING can report it.
 */
export function createStubModels<M extends { setProvider(p: any): void }>(registry?: M): M {
  const tps = Number(process.env.PIAYN_STUB_TPS ?? 400);
  const models = [{ id: "stub", reasoning: true, contextWindow: 200000, maxTokens: 8000 }];
  const faux = fauxProvider({ provider: STUB_PROVIDER, models, tokensPerSecond: tps, tokenSize: { min: 3, max: 6 } });
  // (Stage 7.8a) a "STUB_LONG:<n>@<tps>" request streams from a core of its own speed (the same api and provider, so its
  // answer is stored as the stub's)
  const paced = new Map<number, ReturnType<typeof createFauxCore>>();
  const pacedCore = (speed: number) => {
    let core = paced.get(speed);
    if (!core) paced.set(speed, core = createFauxCore({ api: faux.api, provider: STUB_PROVIDER, models, tokensPerSecond: speed, tokenSize: { min: 3, max: 6 } }));
    return core;
  };
  registerSecret(process.env.PIAYN_STUB_SECRET, "PIAYN_STUB_SECRET");
  const reg: any = registry ?? createModels();
  reg.setProvider(faux.provider as any);
  const base: any = reg;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream" || prop === "completeSimple" || prop === "complete") {
        return (model: any, context: any, ...rest: any[]) => {
          // only requests to the stub model take a scripted reply (other providers answer on their own); a held one
          // (Stage 5.4a, STUB_HOLD) is its own stream
          // (Stage 12.3h) a compaction summary (completeSimple) whose focus is "STUB_HOLD:<path>": answered once the file is there
          const summaryHold = model?.provider === STUB_PROVIDER && (prop === "completeSimple" || prop === "complete") ? /\n\nAdditional focus: STUB_HOLD:(\/\S+)$/.exec(lastAsked(context) ?? "")?.[1] : undefined;
          if (summaryHold) return flagOrStop(summaryHold, rest[0]?.signal).then(() => { faux.appendResponses([(ctx: any, options: any) => stubReply(ctx, options)]); return target[prop](model, context, ...rest); });
          const hold = model?.provider === STUB_PROVIDER && (prop === "streamSimple" || prop === "stream") ? stubHoldOf(context) : undefined;
          if (hold) return stubHoldStream(model, hold, rest[0]);
          const toolsHold = model?.provider === STUB_PROVIDER && (prop === "streamSimple" || prop === "stream") ? /^STUB_TOOLS_HOLD:(\/\S+)$/.exec(lastAsked(context) ?? "")?.[1] : undefined;
          if (toolsHold) return stubHoldStream(model, toolsHold, rest[0], STUB_HOLD_HEAD, ` ${stubToolsText(context)}`);
          const limitHold = model?.provider === STUB_PROVIDER && (prop === "streamSimple" || prop === "stream") ? stubLimitHoldOf(context) : undefined;
          if (limitHold) return stubHoldStream(model, limitHold.flag, rest[0], limitHold.head, limitHold.tail);
          const pace = model?.provider === STUB_PROVIDER && (prop === "streamSimple" || prop === "stream") ? stubPaceOf(context) : undefined;
          if (pace !== undefined) {
            const core = pacedCore(pace);
            core.appendResponses([(ctx: any, options: any) => stubReply(ctx, options)]);
            return core.streamSimple(model, context, rest[0]);
          }
          if (model?.provider === STUB_PROVIDER) faux.appendResponses([(ctx: any, options: any) => stubReply(ctx, options)]);
          return target[prop](model, context, ...rest);
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Stub providers (tests; PIAYN_STUB_PROVIDERS=1 in Phase 2). No network: OAuth URLs point at example.invalid.
//   stub-key           api-key login (one secret prompt); replies "stub-key reply: <input>"
//   stub-oauth         select (browser | copy code), auth_url + manual_code, returns {access, refresh, expires}
//   stub-device        device_code notify, then resolves
//   stub-port          opens a 127.0.0.1:0 listener (port in a progress event) and waits until the flow is aborted
//   stub-refresh-fail  refresh throws "invalid_grant" (credential field failWith: "network" throws a fetch error;
//                      delayMs delays it)

const randHex = (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) return rej(signal.reason);
  const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); res(); }, ms);
  const onAbort = () => { clearTimeout(t); rej(signal!.reason); };
  signal?.addEventListener("abort", onAbort, { once: true });
});
export function createStubProviders(): Provider[] {
  // extra: more models of the provider (stub-key also has a text-only one, for the per-session vision flag)
  const make = (id: string, name: string, auth: Provider["auth"], extra: any[] = []) => {
    const core = createFauxCore({ provider: id, api: `${id}-api`, models: [{ id: `${id}-model`, name: `${name} model`, reasoning: true, input: ["text", "image"] }, ...extra], tokensPerSecond: 2000 });
    // the input: the last message that is not a system-section patch (a section that changes between requests is
    // patched after the user's message, Stage 3.8p)
    const reply = (ctx: any) => fauxAssistantMessage(`${id} reply: ${textOfMsg([...(ctx.messages ?? [])].reverse().find((m: any) => m?.role !== "system"))}`);
    const streams = {
      stream: (m: any, c: any, o: any) => { core.appendResponses([reply]); return core.stream(m, c, o); },
      streamSimple: (m: any, c: any, o: any) => { core.appendResponses([reply]); return core.streamSimple(m, c, o); },
    };
    return createProvider({ id, name, auth, models: core.models, api: streams as any });
  };
  const tokens = (extra: Record<string, unknown> = {}) => ({ type: "oauth" as const, access: `stub-access-${randHex()}`, refresh: `stub-refresh-${randHex()}`, expires: Date.now() + 3600_000, ...extra });
  const toAuth = async (c: any) => ({ apiKey: c.access });
  return [
    make("stub-key", "Stub Key", { apiKey: envApiKeyAuth("Stub API key", ["PIAYN_STUB_KEY"]) }, [{ id: "stub-key-text", name: "Stub Key text model", reasoning: false, input: ["text"] }]),
    make("stub-oauth", "Stub OAuth", {
      oauth: {
        name: "Stub subscription", loginLabel: "Sign in with Stub", isSubscription: true,
        login: async (i) => {
          const how = await i.prompt({ type: "select", message: "How do you want to sign in?", options: [
            { id: "browser", label: "Browser login" },
            { id: "headless", label: "Copy code login (headless)" },
          ] });
          const state = randHex();
          i.notify({ type: "auth_url", url: `https://example.invalid/oauth/authorize?client_id=stub&response_type=code&code_challenge=${randHex()}&state=${state}`, instructions: how === "headless" ? "Paste the code shown after signing in" : "Complete sign-in in the browser" });
          const code = await i.prompt({ type: "manual_code", message: "Paste the code or the final redirect URL" });
          if (!code.includes(state) && !/^[A-Za-z0-9_-]+(#[A-Za-z0-9_-]+)?$/.test(code)) throw new Error("stub: code did not match");
          return tokens();
        },
        refresh: async () => tokens(),
        toAuth,
      },
    }),
    make("stub-device", "Stub Device", {
      oauth: {
        name: "Stub device", loginLabel: "Sign in with Stub Device",
        login: async (i) => {
          i.notify({ type: "device_code", userCode: "STUB-0000", verificationUri: "https://example.invalid/device", intervalSeconds: 1, expiresInSeconds: 600 });
          await sleep(20, i.signal);
          return tokens();
        },
        refresh: async () => tokens(),
        toAuth,
      },
    }),
    make("stub-port", "Stub Port", {
      oauth: {
        name: "Stub callback port",
        login: async (i) => {
          const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
          const forget = registerListen(server.port); // (Stage 10.5c: a port of this process, never an egress target)
          try {
            i.notify({ type: "progress", message: `callback port ${server.port}` });
            await new Promise<never>((_, rej) => {
              if (i.signal.aborted) return rej(i.signal.reason);
              i.signal.addEventListener("abort", () => rej(i.signal.reason), { once: true });
            });
            throw new Error("unreachable");
          } finally { server.stop(true); forget(); }
        },
        refresh: async () => tokens(),
        toAuth,
      },
    }),
    make("stub-refresh-fail", "Stub Refresh Fail", {
      oauth: {
        name: "Stub refresh failure",
        login: async () => tokens({ expires: 0 }),
        refresh: async (c: any) => {
          if (typeof c.delayMs === "number") await sleep(c.delayMs);
          if (c.failWith === "network") throw new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:443");
          if (c.failWith === "none") return tokens();
          throw new Error('token endpoint 400: {"error":"invalid_grant","error_description":"refresh token revoked"}');
        },
        toAuth,
      },
    }),
    ...(Number(process.env.PIAYN_STUB_CACHE_TTL) > 0 ? [stubCacheProvider(Number(process.env.PIAYN_STUB_CACHE_TTL))] : []),
  ];
}
/**
 * stub-cache (tests of prompt cache warming, Stage 3.9w: only with PIAYN_STUB_CACHE_TTL=<seconds>, the model's
 * promptCache.short; api key PIAYN_STUB_KEY): an Anthropic-like model with a price and a prompt cache. Each request
 * hands its payload (the messages, tools and max_tokens) to onPayload as an adapter does (a throw there ends it before
 * anything is "sent"), and its usage is faux's per-session prompt cache estimate, priced at the model's rates.
 * "STUB_BASH:<cmd>" calls bash; after a tool result: "tool finished: <result>"; anything else: "stub-cache reply".
 * (Stage 12.8a, D660) "STUB_TOOL:<name> <json args>" calls that tool; "STUB_PROMPT:<n>" answers "prompt <n>=<JSON {head:
 * sha256 (16 hex) of the system prompt and tools the request carries (pi-ai's fold of its system messages), keys: the
 * head's section keys, msgs: a sha256 (16 hex) of each other message in order, notes: the user messages starting
 * "[note] "}>" (tests/cache-keeper.test.ts: what src/stable-request.ts sent).
 */
function stubCacheProvider(ttlSeconds: number): Provider {
  const id = "stub-cache";
  // (Stage 10.4e, D492) a hundred times Sonnet's rates: pi-ai's warming wants a refresh to save $0.05 at least, which at
  // Sonnet's rates takes a 15,878-token prompt; at these a stub session's prompt of a few hundred tokens is warmed
  const cost = { input: 300, output: 1500, cacheRead: 30, cacheWrite: 375 };
  const core = createFauxCore({ provider: id, api: `${id}-api`, models: [{ id: `${id}-model`, name: "Stub Cache model", reasoning: false, input: ["text"], cost }], tokensPerSecond: 2000 });
  const models = core.models.map((m: any) => ({ ...m, promptCache: { short: ttlSeconds, long: 3600 } }));
  const reply = (ctx: any) => {
    const msgs = (ctx.messages ?? []).filter((m: any) => m?.role !== "system");
    // (Stage 12.8a) the message answered: a rule's [note] (src/stable-request.ts) may follow it
    const last = msgs.findLast((m: any) => !(m?.role === "user" && textOfMsg(m).startsWith("[note] ")));
    if (last?.role === "toolResult") return fauxAssistantMessage(`tool finished: ${textOfMsg(last).slice(0, 500)}`);
    const probe = /^STUB_PROMPT:(\d+)$/.exec(textOfMsg(last).trim());
    if (probe) {
      const h = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
      const head: any = getCurrentSystemMessage(ctx.messages ?? []);
      const notes = msgs.filter((m: any) => m?.role === "user" && textOfMsg(m).startsWith("[note] ")).map((m: any) => textOfMsg(m));
      return fauxAssistantMessage(`prompt ${probe[1]}=${JSON.stringify({ head: h(head), keys: Object.keys(head?.sections ?? {}), msgs: msgs.map(h), notes })}`);
    }
    const tool = /^STUB_TOOL:(\S+) (\{[\s\S]*\})$/.exec(textOfMsg(last).trim());
    if (tool) return fauxAssistantMessage(fauxToolCall(tool[1]!, JSON.parse(tool[2]!)), { stopReason: "toolUse" });
    const bash = /^STUB_BASH:([\s\S]+)$/.exec(textOfMsg(last).trim());
    if (bash) return fauxAssistantMessage(fauxToolCall("bash", { command: bash[1], timeout: 120 }), { stopReason: "toolUse" });
    return fauxAssistantMessage(`${id} reply`);
  };
  const streamSimple = (m: any, c: any, o: any) => {
    const out = createAssistantMessageEventStream();
    (async () => {
      const fail = (e: any) => {
        const msg: any = { role: "assistant", content: [], api: m.api, provider: id, model: m.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "error", errorMessage: String(e?.message ?? e), timestamp: Date.now() };
        out.push({ type: "error", reason: "error", error: msg } as any);
        out.end(msg);
      };
      try { await o?.onPayload?.({ model: m.id, max_tokens: o?.maxTokens ?? m.maxTokens, messages: c.messages, tools: c.tools ?? [] }, m); } catch (e) { return fail(e); }
      core.appendResponses([reply]);
      const inner: any = core.streamSimple(m, c, o);
      const priced = (msg: any) => { if (msg?.usage) { msg.usage = { ...msg.usage, cost: { ...msg.usage.cost } }; calculateCost({ cost } as any, msg.usage); } return msg; };
      try {
        for await (const ev of inner) {
          if (ev?.type === "done") priced(ev.message);
          else if (ev?.type === "error") priced(ev.error);
          out.push(ev);
        }
        out.end(priced(await inner.result()));
      } catch (e) { fail(e); }
    })();
    return out;
  };
  return createProvider({ id, name: "Stub Cache", auth: { apiKey: envApiKeyAuth("Stub API key", ["PIAYN_STUB_KEY"]) }, models: models as any, api: { stream: streamSimple, streamSimple } as any });
}
