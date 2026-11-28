// A session as one Markdown file (GET /api/sessions/:id/export; adapted from pi-pocket (MIT) src/server/export.ts
// transcriptMarkdown): every message in order, who wrote it, each tool call folded into a <details> block, so it reads
// well on GitHub or in any Markdown viewer. Built from summarize's items with opts.full (the whole history, not the
// 400-item window; the same notes, statuses and attachment names the UI shows), which are display-masked already; each
// section goes through maskAll once more before it is joined. The model's thinking is left out, as are queued inputs.
import { clipMasked, maskAll } from "./mask.ts";

/** Tool output and written files beyond this keep their start and end. */
export const EXPORT_MAX_OUTPUT = 4000;

export type ExportInput = {
  title: string;
  cwd: string;
  model?: string;
  exportedAt: Date;
  /** summarize(value, {full: true}).items, oldest first. */
  items: readonly any[];
};

/** A fenced code block that no backtick run inside `text` can close early (its fence is one longer than the longest). */
export function fence(text: string, language = ""): string {
  let longest = 2;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const marks = "`".repeat(longest + 1);
  return `${marks}${language}\n${text.replace(/\n$/, "")}\n${marks}`;
}

/** Text over EXPORT_MAX_OUTPUT: its start and end with a count of what was left out between them. */
export function clipped(text: string): string {
  if (text.length <= EXPORT_MAX_OUTPUT) return text;
  // (Stage 6.2n, D345) the masked text's start and end, each cut where no marker or surrogate pair splits (clipMasked)
  const half = EXPORT_MAX_OUTPUT / 2, head = clipMasked(text, half), tail = clipMasked(text, half, { end: true });
  return `${head}\n… ${text.length - head.length - tail.length} characters left out …\n${tail}`;
}

const escHtml = (s: string) => s.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** One line naming a tool call, for its <summary>. HTML-escaped: summaries are HTML. */
function callSummary(tool: any): string {
  const a = tool.args && typeof tool.args === "object" ? tool.args : {};
  const subject = [a.command, a.path, a.title, a.name].find((v) => typeof v === "string") ?? "";
  const line = `${tool.name}${subject === "" ? "" : `: ${subject.replace(/\s+/g, " ")}`}`;
  return escHtml(line.length > 120 ? `${line.slice(0, 119)}…` : line);
}

/** What a tool call did: its arguments as they matter to a reader, then its result (or why there is none). */
function callBody(tool: any): string {
  const a = tool.args && typeof tool.args === "object" ? tool.args : {};
  const parts: string[] = [];
  if (tool.name === "bash" && typeof a.command === "string") parts.push(fence(`$ ${a.command}`, "sh"));
  else if (tool.name === "write" && typeof a.content === "string") parts.push(fence(clipped(a.content)));
  else if (tool.name === "codemode" && typeof a.code === "string") parts.push(fence(clipped(a.code), "js"));
  else if (tool.name !== "read") parts.push(fence(clipped(JSON.stringify(a, null, 2)), "json"));
  const output = typeof tool.output === "string" ? tool.output : "";
  const head = tool.status === "error" ? "Failed:\n\n" : tool.status === "interrupted" ? "Interrupted:\n\n" : tool.status === "aborted" ? "Stopped:\n\n" : "";
  if (output.trim() !== "") parts.push(`${head}${fence(clipped(output))}`);
  else if (tool.status === "pending" || tool.status === "running") parts.push("_No result: the call did not finish._");
  else if (head) parts.push(`_${head.slice(0, -3)}._`);
  return parts.join("\n\n");
}

/** A person's message: what they wrote and the names of the files they attached. */
function userMarkdown(item: any): string {
  const body = typeof item.text === "string" ? item.text.trim() : "";
  const names = (Array.isArray(item.attachments) ? item.attachments : []).map((x: any) => String(x?.display || x?.name || "")).filter(Boolean);
  // a scheduled message (Stage 2.5k) says so in its heading
  const lines = [item.scheduled ? "**User** _(scheduled)_" : "**User**", "", body === "" ? "_(files only)_" : body];
  if (names.length > 0) lines.push("", `Attached: ${names.map((n: string) => `\`${n.replace(/`/g, "'")}\``).join(", ")}`);
  return lines.join("\n");
}

/** A server note (its English text) with what it carries: a compaction's summary or a goal check's output folded, a reset's handoff below. */
function noteMarkdown(item: any): string {
  if (typeof item.summary === "string" && item.summary) return `<details><summary>${escHtml(String(item.text ?? ""))}</summary>\n\n${fence(item.summary)}\n\n</details>`;
  // a goal check's output (Stage 2.5j: goal_failed, goal_gave_up), folded the same way
  if (typeof item.output === "string" && item.output) return `<details><summary>${escHtml(String(item.text ?? ""))}</summary>\n\n${fence(item.output)}\n\n</details>`;
  if (item.code === "reset") return ["---", "_New context._", typeof item.handoff === "string" ? item.handoff : ""].filter((s) => s !== "").join("\n\n");
  return item.code === "model_error" ? `> ${String(item.text ?? "").replace(/\n/g, "\n> ")}` : `_${String(item.text ?? "").trim()}_`;
}

/**
 * A command the user ran from the composer (Stage 3.1c, item type "shell"): who ran it and whether the agent saw it, the
 * command, how it ended, then its output folded.
 */
function shellMarkdown(item: any): string {
  const how = item.status === "timeout" ? "timed out" : item.status === "stopped" ? "stopped" : item.status === "killed" ? "killed"
    : item.status === "failed" ? `could not run${typeof item.error === "string" && item.error ? `: ${item.error}` : ""}` : `exit code ${item.code ?? "?"}`;
  const lines = [`**User ran a command** _(${item.context ? "the agent sees its output" : "not shown to the agent"}; ${how})_`, "", fence(`$ ${String(item.command ?? "")}`, "sh")];
  const output = typeof item.output === "string" ? item.output : "";
  if (output.trim() !== "") lines.push("", `<details><summary>Output${item.truncated ? " (its end)" : ""}</summary>\n\n${fence(clipped(output))}\n\n</details>`);
  return lines.join("\n");
}

/**
 * Subagents' reports to the session (Stage 3.2h, item type "subagent-report"): who reported how, then the message the
 * agent read. (A spawn's card, item "subagent", is display-only and left out, as the tool call says it.)
 */
function reportMarkdown(item: any): string {
  const who = (Array.isArray(item.reports) ? item.reports : []).map((r: any) => `${String(r?.name ?? "")} ${String(r?.status ?? "")}`).join(", ");
  return [`**Subagent reports**${who ? ` _(${who})_` : ""}`, "", fence(clipped(String(item.text ?? "")))].join("\n");
}

/**
 * A team message to the session (Stage 3.3g, item type "team-message"): who sent it, then the whole message as sent (not
 * clipped: the team tool caps a message at MAX_TEAM_MESSAGE, 20,000 characters, and the card's note "team.cut" sends the
 * reader here for the rest). (A start's card, item "team-member", is display-only and left out, as the tool call says it.)
 */
function teamMessageMarkdown(item: any): string {
  const from = String(item.from ?? "") || "?";
  // (Stage 5.0h, D266) the end of a member's run told to its lead by itself
  const note = item.note === "answer" ? " _(its final answer)_" : item.note === "failed" ? " _(its run failed)_" : item.note === "stopped" ? " _(it was stopped)_" : item.note === "stalled" ? " _(no progress)_" : "";
  return [`**Team message from ${from}**${item.fromId ? ` _(session ${String(item.fromId)})_` : ""}${note}`, "", fence(String(item.text ?? ""))].join("\n");
}

/** The parent agent's message in a subagent (Stage 4.7n, item type "subagent-message"): from whom, then the message. */
function subagentMessageMarkdown(item: any): string {
  return [`**Message from the parent session**${item.fromId ? ` _(session ${String(item.fromId)})_` : ""}`, "", fence(String(item.text ?? ""))].join("\n");
}

export function transcriptMarkdown(input: ExportInput): string {
  const when = input.exportedAt.toISOString().slice(0, 16).replace("T", " ");
  const sections: string[] = [
    `# ${input.title.replace(/\s+/g, " ").trim() || "(untitled)"}`,
    `_Exported from piayn on ${when} UTC. Folder \`${input.cwd}\`${input.model ? `, model \`${input.model}\`` : ""}._`,
  ];
  // One answer is often several model responses with tool calls between them: one "Assistant" heading for all of them.
  let speaking = false;
  for (const item of input.items) {
    if (item?.queued) continue; // not part of the conversation yet
    if (item?.type === "assistant" || item?.type === "tool") {
      const part = item.type === "assistant" ? String(item.text ?? "") : `<details><summary>${callSummary(item)}</summary>\n\n${callBody(item)}\n\n</details>`;
      if (part.trim() === "") continue;
      sections.push(speaking ? part : `**Assistant**\n\n${part}`);
      speaking = true;
      continue;
    }
    if (item?.type === "user") sections.push(userMarkdown(item));
    else if (item?.type === "shell") sections.push(shellMarkdown(item));
    else if (item?.type === "subagent-report") sections.push(reportMarkdown(item));
    else if (item?.type === "team-message") sections.push(teamMessageMarkdown(item));
    else if (item?.type === "subagent-message") sections.push(subagentMessageMarkdown(item));
    else if (item?.type === "note") {
      // notes about the answer (an error, a cut-off) stay under its heading
      sections.push(noteMarkdown(item));
      if (item.code !== "model_error" && item.code !== "aborted" && item.code !== "cut_off" && item.code !== "resumed") speaking = false;
      continue;
    } else continue; // thinking: left out
    speaking = false;
  }
  // every section display-masked once more (the items are masked already; this also covers title and folder)
  return `${sections.map((s) => maskAll(s)).join("\n\n")}\n`;
}

/**
 * (Stage 5.0p, D269) A file name as RFC 5987's ext-value (`filename*=UTF-8''<this>`): percent-encoded UTF-8, also the
 * ' ( ) * that encodeURIComponent leaves (a ' in it would end the value early for a strict reader).
 */
export const rfc5987 = (name: string) => encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/**
 * (Stage 5.0p) An attachment's Content-Disposition: `filename` the ASCII fallback (anything else, and the quote and
 * backslash, as "_"; "download" when empty), `filename*` the whole name (rfc5987).
 */
export function attachmentDisposition(name: string, ascii?: string): string {
  const plain = (ascii ?? name).replace(/[^\x20-\x7e]|["\\]/g, "_").trim() || "download";
  return `attachment; filename="${plain}"; filename*=UTF-8''${rfc5987(name)}`;
}

/**
 * The download's file name: the title with characters no file system takes (and control characters) turned into
 * "-", at most 80 characters, then ".md"; "session-<id>.md" for an empty title. ASCII-only for the header form.
 */
export function exportFileName(title: string, id: string, asciiOnly = false): string {
  let base = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-");
  if (asciiOnly) base = base.replace(/[^\x20-\x7e]+/g, "-");
  base = base.replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "").slice(0, 80).trim();
  return `${base || `session-${id}`}.md`;
}
