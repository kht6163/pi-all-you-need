// The prompt budget (Stage 4.1c; after pi-pocket (MIT) c3ad1d7a test/prompt-budget.test.ts): what piayn adds to the
// first request of a plain session stays small. A stub server (its default extensions) answers STUB_PROMPT_SIZES as a
// new session's first message with the request's sections (the last patch winning) and offered tools ({name,
// description, parameters} as JSON), in characters; Pi's own tools (read, bash, edit, write) and the owner's
// project_context and skills do not count. Code mode off (--code-mode off), the default (on: the codemode tool and
// section) and only (Stage 4.7o, D227). Over a limit it fails naming the 5 biggest. The limits sit a little above what was measured (4.1c log page);
// raise one only on purpose, in the change that needs more.
// A guard against a prompt that grows by accident, not a squeeze (Stage 4.9o, D259; after pi-pocket (MIT) 66821341,
// which raised its own limit for the same line): a rule that makes the work better is worth its tokens, and the change
// that needs more raises the limit, with what it measured.
// Tokens (Stage 4.7o, D227, after pi-pocket (MIT) d623bff5): tool schemas and this prose run at about 2.75 characters a
// real token (Anthropic's count_tokens, as pi-pocket measured), not 4 as the older notes below assumed; piayn's own part
// of a plain session's prompt (off and on) stays within about 4,000 real tokens (TOKENS_MAX characters).
// (Stage 11.7r, D586) Three servers (code mode off, on, only) for every test here: the teams, script and todo tests
// turn a switch on (or off), measure and put it back (each started its own server before: 6 here, 3 in progress.test.ts).
// The todo tool's cost (Stage 11.9r, D598; was the progress tool's, Stage 5.2e): at most TODO_PROMPT_MAX in each mode.
// Run: bun test tests/prompt-budget.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, runTools } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-prompt-budget-");
/** Code mode off. Measured 2026-10-31 (Stage 4.1c): 11,443 characters (about 2,900 tokens): tools subagent 3,794,
 * archify 2,312, lsp 1,431, remember 1,381, background 1,321, lsp_rename 783; sections preamble 363, cwd 58. Stage 4.1d's
 * tool ask (1,032) made it 12,475. Stage 4.1j (D198): archify deferred until /skill:archify: 10,163.
 * Stage 4.9o (D259), measured again 2026-11-18 before the change: 10,232 (the waves since); its preamble line
 * DONE_CHECK (163, in all three cases) makes it 10,395. The limits were raised on purpose for wave 4.9's planned
 * additions: #11 DONE_CHECK +163, #9 the subagent tool's list / message words about +120, #14 the background tool's
 * quiet limit about +200 (offered directly only here), #10 read's description +5: about 10,720 here.
 * Wave 4.9's end (d35ad48): 10,659. Stage 5.2a (the subagent guide: how to verify it, when to stop +32, the read-only
 * parenthesis -82; the tool is offered in all three cases): 10,609. Wave 5.2's end (119041d): 10,669. Stage 5.3i (D281:
 * the subagent tool's agent, instructions, extraInstructions and model parameters say only which action takes them, the
 * agent_defs section and the guide say the rest; tool subagent 3,955 -> 3,638): 10,352. Stage 5.6j (D293: the spawn's writes
 * parameter +133, the guide's parallel line -1 and actions "the rest optional" -16, toolset's description -39): 10,429.
 * Stage 6.0r (D338: the subagent tool's list "; with their background tasks" +29): 10,458. Stage 6.4c (D351: every
 * local project's preamble is a host-mode project's, the sandbox's words and network note gone; the background tool's
 * "and sandbox" and MCP's "outside the project sandbox" too): 10,433. Stage 6.5d (D353: the local preamble's first words
 * "This project runs without a sandbox: ", -37, in all three cases): 10,396. Stage 6.6b (D356: bash's `timeout` argument
 * says its default and cap, +7 in bash's schema, Pi's tool, not counted here): 10,396. Stage 11.0e (D555: pi-durable 1.9.0
 * and code mode's api() words change nothing here, OFF_SIZES): 10,479 (the waves since 6.6b). Stage 11.9r (D598, D599,
 * the user's decision of 2026-12-12: the todo tool on by default, its section): tool todo 1,274, section todo 756:
 * 12,509 measured (12,479 before the cwd); the limit raised with it, TOKENS_MAX too. Stage 12.0f (D614: one node per
 * workflow, node: to follow one, a node of yours doing): tool todo 1,330 (+56), section todo 788 (+32): 12,597.
 * Stage 12.0e (D613: the subagent tool's workflow parameter names op check, +47; the rules of writes, common, the
 * scratch folder and a patch are in the workflow guide, read on demand): 12,644. Stage 12.2b (D622, the user's decision
 * of 2026-12-14: the todo tool's decision parameter, +44 in the description and +70 in the schema): tool todo 1,444
 * (+114), 12,785 measured; the limit raised with it, TOKENS_MAX too. Stage 12.3a (D625, the user's decision of
 * 2026-12-14: jobs — the node's job, "set replaces the jobs its nodes name", "in its job", job {id: name} in the
 * description and schema +224; the section's sentence on one job per request +154): tool todo 1,668, section todo 942,
 * 13,163 measured; the limit raised with it, TOKENS_MAX too. Stage 12.1v (D624, the user's decision of 2026-12-14:
 * section session_tmp, the session's temporary folder — 63 characters (81 when its path is too long for TMPDIR), 92
 * (110) with tags): 13,255 measured; the limit raised with it, TOKENS_MAX too. Stage 12.3q (D630, the user's decision of
 * 2026-12-14: lsp "use it before grep or read" +119, lsp_rename "not edits by hand" +57, background "a long one you would
 * only wait on goes here, not in bash" +104): 13,535 measured; the limit raised with it. Stage 12.4g (D637, the user's
 * decision of 2026-12-15: web_fetch on by default, tool web_fetch 1,123): 14,684 measured (in a worktree: its cwd is
 * longer); the limit raised with it, TOKENS_MAX too. Stage 12.6d (D652, the user's decision of 2026-12-16: session_history
 * on by default, offered directly, tool session_history 852): 15,587 measured; the limit raised with it, TOKENS_MAX too.
 * Stage 12.6e (D653: subagent spawn's checks, the exact commands a read-only child may still run, +178): 15,765
 * measured; the limit raised with it, TOKENS_MAX too. */
const LIMIT_OFF = 15_830;
/**
 * (Stage 11.0e, D555) Code mode off's first request, every item but cwd (its folder's path), in characters as
 * STUB_PROMPT_SIZES counts them: measured on main 02067616 (Pi packages 1.8.0) and the same after 1.9.0 and the code mode
 * words of 11.0e (the user's decision: only code mode's bytes change). A change that means to change one of them
 * writes the new number here.
 */
const OFF_SIZES = {
  sections: { preamble: 476, todo: 942 /* Stage 12.3a, D625: +154, one job per request */ },
  tools: { read: 653, write: 399, edit: 1148, bash: 699, remember: 1381, subagent: 4023 /* Stage 12.1r, D618: +27, read-only does not block MCP tools; Stage 12.5k, D648: +46, a second report after its background task; Stage 12.6e, D653: +178, checks */, ask: 946 /* Stage 13.1a, D670: -24, no multiSelect */, lsp: 1550, lsp_rename: 840, background: 1759 /* Stage 12.3q, D630: +119, +57, +104 */, todo: 1668 /* Stage 12.2b, D622: +114, decision; Stage 12.3a, D625: +224, jobs */, web_fetch: 1128 /* Stage 12.4g, D637; 12.4j: +5, a PDF */, session_history: 852 /* Stage 12.6d, D652 */ },
};
/** Code mode on (the default). Measured in 4.1c: 17,523 (about 4,400 tokens): the off case's tools, section codemode
 * 4,196 (pi-durable's declarations of every tool scripts can call), tool codemode 1,636, preamble 612, cwd 57; 18,554
 * with ask. Stage 4.1i (D197): the section is one line (230) when the tools are offered directly too: 14,588. Stage 4.1j
 * (D198): lsp, lsp_rename and background for scripts only (a line each in the section, now 646) and archify deferred:
 * 9,158 (tools subagent 3,794, codemode 1,636, remember 1,381, ask 1,032; sections codemode 646, preamble 612, cwd 57).
 * Stage 4.9o (D259): 9,345 measured before, 9,508 with DONE_CHECK; with wave 4.9's #9 (+120) and #10 (+5), about 9,633
 * (background is for scripts here, a line in the codemode section). Wave 4.9's end: 9,590; Stage 5.2a: 9,540. Wave 5.2's
 * end: 9,600; Stage 5.3i (D281: the subagent tool -317, the preamble's codemode line leaves the tools' names to the codemode
 * section, 775 -> 738): 9,246. Stage 5.6j (D293, as off: +77): 9,323. Stage 6.0r (D338, as off: +29): 9,352. Stage 6.4c
 * (D351, as off): 9,340. Stage 6.5d (D353, as off: -37): 9,303. Stage 6.6b (D356, as off: not counted): 9,303.
 * Stage 11.0e (D555, the user's decision of 2026-12-10): measured before 9,222 (tool codemode 1,636, section codemode
 * 764); pi-durable 1.9.0's codemode tool description (it tells api(): 1,165, -471) and the section's first line and
 * script-only head without what that description says (566, -198): 8,553; the limit lowered with it. Stage 11.9r
 * (D598, D599, as off: +2,030): 10,595; the limit raised with it. Stage 12.2b (D622, as off: +114): 10,871 measured;
 * the limit raised with it. Stage 12.3a (D625, as off: +378): 11,249 measured; the limit raised with it. Stage 12.1v
 * (D624, as off: +92): 11,341 measured; the limit raised with it. Stage 12.3q (D630, the user's decision of 2026-12-14,
 * D198 reversed: background, lsp and lsp_rename offered directly again, their schemas as off's 4,149, the section's
 * script-only lines -316; the model did not reach for a tool it saw as one line): 15,174 measured, about 5,520 real
 * tokens; the limit raised with it, TOKENS_MAX too. Stage 12.4g (D637, as off: web_fetch offered directly, +1,123):
 * 16,340 measured; the limit raised with it. Stage 12.6d (D652, as off: session_history +852, its line in the codemode
 * section +23): 17,266 measured; the limit raised with it. Stage 12.6e (D653, as off: +178): 17,444 measured; the limit
 * raised with it. */
const LIMIT_ON = 17_510;
/**
 * Code mode only. Measured 2026-11-03 (Stage 4.7o) before D227: 8,480 (section codemode 6,137: pi-durable's declarations,
 * which hold Pi's own read / write / edit / bash too; tool codemode 1,636, preamble 648, cwd 59), but ask, remember and
 * subagent could not be used at all. D227 keeps the tools scripts cannot call offered and adds the section's first line:
 * 14,787 (section codemode 6,273, tools subagent 3,794, codemode 1,636, remember 1,381, ask 1,032; preamble 612, cwd 59),
 * about 5,400 real tokens, of which about 1,000 are Pi's tools' declarations: over TOKENS_MAX on purpose (the on case
 * offers the same tools, with Pi's own schemas not counted).
 * Stage 4.9o (D259): 14,856 measured before, 15,019 with DONE_CHECK; with wave 4.9's #9 (+120) and #10 (+5), about 15,144.
 * Wave 4.9's end: 15,280 (20 under the limit); Stage 5.2a: 15,230. Wave 5.2's end: 15,290 (10 under). Stage 5.3i (D281,
 * as on: -354): 14,936. Stage 5.6j (D293, as off: +77): 15,013 (287 under). Stage 6.0r (D338, as off: +29): 15,042
 * (258 under). Stage 6.4c (D351, as off; and bash's "Runs in a sandbox that only sees the project folder." in the
 * codemode section's declarations): 14,964 (336 under). Stage 6.5d (D353, as off: -37): 14,927 (373 under). Stage 6.6b
 * (D356: bash's `timeout` argument "(optional, default 120, at most 1800)" for "(optional, no default timeout)" in the
 * codemode section's declarations, +7): 14,934 (366 under).
 * Stage 11.0e (D555, the user's decision of 2026-12-10): measured before 14,998 (section codemode 6,538, tool codemode
 * 1,636); inlineBudget 0 (the section names the tools, a script asks api() for their declarations: 235, -6,303) and
 * pi-durable 1.9.0's codemode tool (1,165, -471): 8,224, under TOKENS_MAX now; the limit lowered with it.
 * Stage 11.9r (D598, D599: the todo section 756; the tool is a script's here, a name in the codemode section): 8,986.
 * Stage 12.3a (D625: the section's sentence on jobs, +154; the tool is a script's): 9,246 measured; the limit raised.
 * Stage 12.1v (D624, as off: +92): 9,338 measured; the limit raised with it.
 * Stage 12.6d (D652: session_history is a script's here, a name in the codemode section, +17): 9,438 measured; the
 * limit raised with it.
 * Stage 12.6e (D653, as off: +178): 9,616 measured; the limit raised with it.
 */
const LIMIT_ONLY = 9_680;
/** About 4,000 real tokens at 2.75 characters a token (pi-pocket's budget for its own part, d623bff5); Stage 11.9r
 * (D598: the todo tool and section on by default, +2,030 off and on): about 4,600. Stage 12.2b (D622: the todo tool's
 * decision, +114): about 4,690. Stage 12.3a (D625: jobs, +378): about 4,820. Stage 12.1v (D624: session_tmp, +92):
 * about 4,850. Stage 12.3q (D630: background, lsp and lsp_rename offered with code mode on, +3,833): about 5,560.
 * Stage 12.4g (D637: web_fetch, +1,123): about 5,980. Stage 12.6d (D652: session_history, +875): about 6,300.
 * Stage 12.6e (D653: checks, +178): about 6,360. */
const TOKENS_MAX = 17_510;
const tokens = (chars: number) => Math.round(chars / 2.75);
const NOT_OURS = new Set(["read", "bash", "edit", "write", "project_context", "skills"]);
type Mode = "off" | "on" | "only";
const MODES: [Mode, string[]][] = [["off", ["--code-mode", "off"]], ["on", []], ["only", ["--code-mode", "only"]]];
const S = {} as Record<Mode, Srv>;
beforeAll(async () => {
  const started = await Promise.all(MODES.map(([name, args]) => startServer({ home: join(tmp, name), seedProject: true, args })));
  MODES.forEach(([name], i) => { S[name] = started[i]!; });
}, 60_000);
afterAll(async () => { await Promise.all(Object.values(S).map((s) => s.stop())); });

/** Our items of a new session's first request on `srv` with `switches` on and `offs` off (back to their defaults after), biggest first, and their sum. */
async function measure(srv: Srv, switches: string[] = [], offs: string[] = []) {
  const c = client(srv.base);
  for (const id of switches) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
  for (const id of offs) expect((await c.post("/api/extensions", { id, on: false })).status).toBe(200);
  try {
    const id = await newSession(c);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_PROMPT_SIZES" })).status).toBe(202);
    const text: string = await pollState(c, id, (st) => (st.items ?? []).find((x: any) => x.type === "assistant" && String(x.text).startsWith("sizes="))?.text, { ms: 20_000, what: "the sizes" });
    const sizes = JSON.parse(text.slice("sizes=".length)) as { system?: number; sections: Record<string, number>; tools: Record<string, number> };
    const items = [...Object.entries(sizes.sections).map(([k, n]) => [`section ${k}`, n, k] as const), ...Object.entries(sizes.tools).map(([k, n]) => [`tool ${k}`, n, k] as const)];
    const ours = items.filter(([, , k]) => !NOT_OURS.has(k)).map(([label, n]) => [label, n] as const).sort((a, b) => b[1] - a[1]);
    /** every item, Pi's own too (the todo test's difference: the same on both sides) */
    const all = items.reduce((s, [, n]) => s + n, 0);
    return { ours, total: ours.reduce((s, [, n]) => s + n, 0), all, sizes };
  } finally {
    for (const id of [...switches, ...offs]) expect((await c.post("/api/extensions", { id, on: null })).status).toBe(200); // (back to its default)
  }
}
const over = (what: string, m: { ours: readonly (readonly [string, number])[]; total: number }, limit: number) =>
  `piayn's prompt (${what}) is ${m.total} characters, over the budget of ${limit}. Biggest: ${m.ours.slice(0, 5).map(([l, n]) => `${l} ${n}`).join(", ")}. Make it smaller, defer a tool, or raise the limit on purpose in the change that needs it.`;

test("a new session's sections and tool schemas fit the prompt budget: code mode off, on (the default) and only", async () => {
  const [off, on, only] = await Promise.all([measure(S.off), measure(S.on), measure(S.only)]);
  console.log(`prompt budget: off ${off.total} / ${LIMIT_OFF} (~${tokens(off.total)} tokens), on ${on.total} / ${LIMIT_ON} (~${tokens(on.total)}), only ${only.total} / ${LIMIT_ONLY} (~${tokens(only.total)})`);
  expect(Math.max(LIMIT_OFF, LIMIT_ON, LIMIT_ONLY)).toBeLessThanOrEqual(TOKENS_MAX);
  // (Stage 11.0e, D555) code mode off: the bytes as they were (only code mode's changed)
  // (cwd and, Stage 12.1v, session_tmp name this home's folders: their sizes are its path's)
  const { cwd: _cwd, session_tmp: tmpLine, ...offSections } = off.sizes.sections;
  expect([tmpLine, on.sizes.sections.session_tmp, only.sizes.sections.session_tmp].every((n) => n === 63 + 29 || n === 81 + 29)).toBe(true); // (with or without $TMPDIR: this home's path)
  expect({ system: off.sizes.system, sections: offSections, tools: off.sizes.tools }).toEqual({ system: 0, ...OFF_SIZES });
  // (Stage 4.7o, D227) only: codemode and the tools scripts cannot call, Pi's four tools for scripts alone
  expect(Object.keys(only.sizes.tools).sort()).toEqual(["ask", "codemode", "remember", "subagent"]);
  expect(only.total <= LIMIT_ONLY ? "" : over("code mode only", only, LIMIT_ONLY)).toBe("");
  expect([off.sizes.system, on.sizes.system]).toEqual([0, 0]); // (all of the prompt is in sections)
  expect(Object.keys(off.sizes.tools)).not.toContain("codemode");
  expect(Object.keys(on.sizes.tools)).toContain("codemode");
  // (Stage 4.1j, D198) archify waits for /skill:archify; (Stage 12.3q, D630) lsp, lsp_rename and background offered in
  // off and on alike (D198 left them to scripts in on), with the same schemas
  expect(["archify", "background", "lsp", "lsp_rename"].map((n) => [n in off.sizes.tools, n in on.sizes.tools])).toEqual([[false, false], [true, true], [true, true], [true, true]]);
  expect([on.sizes.tools.background, on.sizes.tools.lsp, on.sizes.tools.lsp_rename]).toEqual([OFF_SIZES.tools.background, OFF_SIZES.tools.lsp, OFF_SIZES.tools.lsp_rename]);
  expect(off.total <= LIMIT_OFF ? "" : over("code mode off", off, LIMIT_OFF)).toBe("");
  expect(on.total <= LIMIT_ON ? "" : over("code mode on", on, LIMIT_ON)).toBe("");
}, 60_000);

/**
 * (Stage 9.5d, D450) The teams switch on (off by default, so not in the budgets above), with team-lead (on by default):
 * code mode on's items plus the team tool (TEAM_GUIDE_WITH_SUBAGENTS) and the team_lead section. Measured 2026-12-05:
 * 13,115 (about 4,770 tokens): code mode on's 9,306 (this home's cwd is 3 characters longer), tool team 3,183, section
 * team_lead 626 (LEAD_TEXT 601 and its tags); team-lead off it would be 12,489. The off, on and only budgets above stay:
 * teams is off by default. Stage 9.5e (D450: the stop action, +100 in the description, the reason parameter and the enum
 * +140): tool team 3,423, 13,355 (145 under). Stage 10.9h (D543: LEAD_TEXT's "Answer first" line as pi-pocket 0.33.1,
 * +87): section team_lead 713, 13,380 (120 under; code mode on's items 9,244 by then). Stage 11.0e (D555, as on: -669):
 * 12,692; the limit lowered with it. Stage 11.9u (D603: start's worktree, its parameter +272 and the guide's +127):
 * tool team 3,822, 13,088; the limit 100 over it again. Stage 11.9r (D598, D599: the todo tool and section on by
 * default, as on +2,042): about 15,130; the limit raised with it. Stage 12.2b (D622, as on: +114): 15,406 measured; the
 * limit raised with it. Stage 12.3a (D625, as on: +378): 15,784 measured; the limit raised with it. Stage 12.1v
 * (D624, as on: +92): 15,876 measured; the limit raised with it. Stage 12.3q (D630, as on: +3,833): 19,709 measured;
 * the limit raised with it. Stage 12.4g (D637, as on: +1,123): 20,875 measured; the limit raised with it.
 * Stage 12.6d (D652, as on: +875): 21,850 measured; the limit raised with it.
 * Stage 12.6e (D653, as on: +178): 22,028 measured; the limit raised with it. Stage 12.6e (D654: LEAD_TEXT 688 -> 1,120,
 * the criteria, side by side only what shares no decisions, one deliverable per member, a verifier; section team_lead
 * 1,145): 22,460 measured; the limit raised with it.
 */
const LIMIT_TEAMS = 22_520;

test("the teams switch on (Stage 9.5d, D450): the team tool and the lead's section on top of code mode on's; nothing of it while off", async () => {
  const on = await measure(S.on);
  const teams = await measure(S.on, ["teams"]);
  console.log(`prompt budget, teams on: ${teams.total} / ${LIMIT_TEAMS} (~${tokens(teams.total)} tokens); section team_lead ${teams.sizes.sections.team_lead}, tool team ${teams.sizes.tools.team}; off ${on.total}`);
  expect(["team_lead" in on.sizes.sections, "team" in on.sizes.tools]).toEqual([false, false]);
  expect(teams.sizes.sections.team_lead).toBeGreaterThan(0);
  expect(teams.total <= LIMIT_TEAMS ? "" : over("teams on", teams, LIMIT_TEAMS)).toBe("");
}, 60_000);

test("code mode on: the model calls background directly and a script calls background, lsp, lsp_rename (Stage 12.3q, D630; for scripts only from Stage 4.1j, D198)", async () => {
  const c = client(S.on.base);
  const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  const [t] = await runTools(c, id, 'STUB_CODE:return await tools.background({ action: "list" })');
  expect([t.name, t.status, String(t.output)]).toEqual(["codemode", "done", expect.stringContaining("No background tasks")]);
  // the language server's tools too (not archify: the model's only, for its card)
  const [k] = await runTools(c, id, "STUB_CODE:return JSON.stringify([typeof tools.lsp, typeof tools.lsp_rename])");
  expect(String(k.output)).toContain('["function","function"]');
  const [d] = await runTools(c, id, 'STUB_TOOL:background {"action":"list"}');
  expect([d.name, d.status, String(d.output)]).toEqual(["background", "done", expect.stringContaining("No background tasks")]);
}, 60_000);

/** At most this many characters in a new session's first request for the todo tool and its section (Stage 11.9r, D598; measured: see the log; Stage 12.2b, D622: decision, off +2,232, on +2,244; Stage 12.3a, D625: jobs, off +2,610, on +2,622, only +948). */
const TODO_PROMPT_MAX = 2_700;

test(`the todo tool (Stage 11.9r, D598; the progress tool before, Stage 5.2e): on by default, at most ${TODO_PROMPT_MAX} characters in code mode off, on and only; off: none of it; scripts call it in only`, async () => {
  const got = await Promise.all(MODES.map(async ([mode]) => {
    const off = await measure(S[mode], [], ["todo"]);
    const on = await measure(S[mode]);
    return { mode, more: on.all - off.all, offered: "todo" in on.sizes.tools, section: ["todo" in on.sizes.sections, "todo" in off.sizes.sections, "todo" in off.sizes.tools] };
  }));
  console.log(`todo tool prompt cost: ${got.map((g) => `${g.mode} +${g.more}`).join(", ")} (max ${TODO_PROMPT_MAX})`);
  for (const g of got) expect([g.mode, g.more > 0, g.more <= TODO_PROMPT_MAX, g.section]).toEqual([g.mode, true, true, [true, false, false]]);
  // (Stage 5.3a) the switch's description in every language says about as much: a number no smaller than the largest
  // cost, at most 15% over it
  const most = Math.max(...got.map((g) => g.more));
  for (const l of I18N_LOCALES) {
    require(`../public/i18n/${l}.js`); // (the dictionary as the page loads it: window.PiaynLocales)
    const desc = String((globalThis as any).PiaynLocales[l]["ext.todo.desc"]);
    const n = Number(/(\d{3,})/.exec(desc)?.[1]);
    expect([l, n >= most, n <= most * 1.15]).toEqual([l, true, true]);
  }
  expect(got.map((g) => g.offered)).toEqual([true, true, false]); // (only: a script's tool, in the codemode section)
  const only = client(S.only.base);
  const id = String((await only.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  const sc = (await runTools(only, id, 'STUB_CODE:return await tools.todo({ set: [{ id: "a", title: "first" }, { id: "b", title: "second", after: ["a"] }] })'))[0];
  expect(String(sc.output)).toContain('Plan 0/2. Next for you: a "first".');
}, 90_000);
