// ---- reports as formatted text (Stage 5.8t, D319): a subagents' report batch (item "subagent-report": what the parent's
// model read, one report after another) read back into its reports, so the card shows each answer as Markdown under its
// own head (app.d/subagents.js fillSubagentReport) and keeps the text as the model got it behind its Original toggle;
// and a team message's whole text (item "team-message": its body, the lines around its fence in `lead` / `tail`). The
// shapes are the server's (src/subagents.ts REPORT_PREFIX, REPORT_TAG, reportText; src/workflows.ts
// WORKFLOW_REPORT_PREFIX, workflowReportText; src/teams.ts MESSAGE_TAG, teamMessageParts): tests/ui-report-view.test.ts
// reads them back from the server's own functions. An answer is data between the tags with every tag in it defanged
// (src/fence.ts unfence), so its first closing tag ends it: a head line or a closing tag an answer writes stays inside.
"use strict";
(function (root) {
  const api = root.PiaynLib;
  const REPORT_PREFIX = "[subagent ", REPORT_TAG = "subagent-answer", WORKFLOW_REPORT_PREFIX = "[workflow ", TEAM_MESSAGE_TAG = "team-message";
  /** The line after an answer cut at the report's cap (src/subagents.ts reportText). */
  const REPORT_CUT = "\n… (cut: the rest is in its session)";
  const STATUSES = ["answered", "failed", "stopped", "stalled"];
  const ID = /^\d{1,15}$/;
  /**
   * The reports of a batch's text, in `reports`' order (the item's: { name, sessionId, status }): [{ name, sessionId,
   * status, kind, head, body, cut }] — kind "answer" (head: its head line; body: the answer as written, between the
   * tags; cut: the answer was cut at the report's cap), "line" (a one-line report: failed, stopped, stalled; head: the
   * line) or "workflow" (a run's report: head its first line, body the rest). `clipped`: the state cut the text (it ends
   * "…"; the card says so): the last report runs to that end, and one cut before its head is left out. null when the text is not in these
   * shapes (a report written before Stage 5.3c, D278): the card shows the text as it is.
   */
  function reportParts(text, reports, clipped) {
    const list = Array.isArray(reports) ? reports : [];
    let s = typeof text === "string" ? text : "";
    if (clipped && s.endsWith("…")) s = s.slice(0, -1);
    if (!list.length || !s) return null;
    const open = `\n<${REPORT_TAG}>\n`, close = `\n</${REPORT_TAG}>`;
    const out = [];
    const short = () => (clipped && out.length ? out : null); // (the state's cut: what came before it)
    let at = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i] && typeof list[i] === "object" ? list[i] : {};
      const name = typeof r.name === "string" ? r.name : "";
      const part = { name, sessionId: ID.test(String(r.sessionId ?? "")) ? String(r.sessionId) : "", status: STATUSES.includes(r.status) ? r.status : "answered" };
      if (i > 0) {
        if (!s.startsWith("\n\n", at)) return short();
        at += 2;
      }
      const answered = `${REPORT_PREFIX}${name} answered, no reply needed]`;
      if (name && s.startsWith(answered + open, at)) {
        const start = at + answered.length + open.length, end = s.indexOf(close, start);
        if (end < 0) {
          if (!clipped) return null;
          out.push({ ...part, kind: "answer", head: answered, body: s.slice(start), cut: false }); // (the card says the state cut it)
          return out;
        }
        let next = end + close.length;
        const cut = s.startsWith(REPORT_CUT, next);
        if (cut) next += REPORT_CUT.length;
        out.push({ ...part, kind: "answer", head: answered, body: s.slice(start, end), cut });
        at = next;
      } else if (s.startsWith(WORKFLOW_REPORT_PREFIX, at)) {
        // (its lines are one line each: the next report starts after a blank line)
        const next = i === list.length - 1 ? s.length : [`\n\n${REPORT_PREFIX}`, `\n\n${WORKFLOW_REPORT_PREFIX}`].map((m) => s.indexOf(m, at)).filter((x) => x >= 0).reduce((a, b) => Math.min(a, b), Infinity);
        if (next === Infinity) return short();
        const whole = s.slice(at, next), nl = whole.indexOf("\n");
        out.push({ ...part, kind: "workflow", head: nl < 0 ? whole : whole.slice(0, nl), body: nl < 0 ? "" : whole.slice(nl + 1), cut: false });
        at = next;
      } else if (name && part.status !== "answered" && s.startsWith(`${REPORT_PREFIX}${name} `, at)) {
        const nl = s.indexOf("\n", at), end = nl < 0 ? s.length : nl;
        out.push({ ...part, kind: "line", head: s.slice(at, end), body: "", cut: false });
        at = end;
      } else return short();
    }
    return at === s.length ? out : short();
  }
  /** A team message's text as its target's model got it: the body between its fence's lines, else the body alone. */
  function teamRawText(item) {
    const it = item && typeof item === "object" ? item : {};
    const body = typeof it.text === "string" ? it.text : "";
    if (typeof it.lead !== "string") return body;
    return `${it.lead}\n<${TEAM_MESSAGE_TAG}>\n${body}\n</${TEAM_MESSAGE_TAG}>${typeof it.tail === "string" ? it.tail : ""}`;
  }
  Object.assign(api, { REPORT_PREFIX, REPORT_TAG, WORKFLOW_REPORT_PREFIX, TEAM_MESSAGE_TAG, REPORT_CUT, reportParts, teamRawText });
})(typeof window !== "undefined" ? window : globalThis);
