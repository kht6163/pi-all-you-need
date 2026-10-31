// The prompt budget (Stage 4.1c; after pi-pocket (MIT) c3ad1d7a test/prompt-budget.test.ts): what piayn adds to the
// first request of a plain session stays small. A stub server (its default extensions) answers STUB_PROMPT_SIZES as a
// new session's first message with the request's sections (the last patch winning) and offered tools ({name,
// description, parameters} as JSON), in characters; Pi's own tools (read, bash, edit, write) and the owner's
// project_context and skills do not count. Code mode off (--code-mode off) and the default (on: the codemode tool and
// section). Over a limit it fails naming the 5 biggest. The limits sit a little above what was measured (4.1c log page);
// raise one only on purpose, in the change that needs more.
// Run: bun test tests/prompt-budget.test.ts
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-prompt-budget-");
/** Code mode off. Measured 2026-10-31 (Stage 4.1c): 11,443 characters (about 2,900 tokens): tools subagent 3,794,
 * archify 2,312, lsp 1,431, remember 1,381, background 1,321, lsp_rename 783; sections preamble 363, cwd 58. Stage 4.1d's
 * tool ask (1,032) made it 12,475. Stage 4.1j (D198): archify deferred until /skill:archify: 10,163. */
const LIMIT_OFF = 10_500;
/** Code mode on (the default). Measured in 4.1c: 17,523 (about 4,400 tokens): the off case's tools, section codemode
 * 4,196 (pi-durable's declarations of every tool scripts can call), tool codemode 1,636, preamble 612, cwd 57; 18,554
 * with ask. Stage 4.1i (D197): the section is one line (230) when the tools are offered directly too: 14,588. Stage 4.1j
 * (D198): lsp, lsp_rename and background for scripts only (a line each in the section, now 646) and archify deferred:
 * 9,158 (tools subagent 3,794, codemode 1,636, remember 1,381, ask 1,032; sections codemode 646, preamble 612, cwd 57). */
const LIMIT_ON = 9_500;
const NOT_OURS = new Set(["read", "bash", "edit", "write", "project_context", "skills"]);
const servers: Srv[] = [];
afterAll(async () => { for (const s of servers) await s.stop(); });

/** Our items of a new session's first request on a server started with `args`, biggest first, and their sum. */
async function measure(name: string, args: string[]) {
  const srv = await startServer({ home: join(tmp, name), seedProject: true, args });
  servers.push(srv);
  const c = client(srv.base);
  const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_PROMPT_SIZES" })).status).toBe(202);
  let text = "";
  for (const end = Date.now() + 20_000; Date.now() < end && !text; await Bun.sleep(20)) {
    const st = (await c.get(`/api/sessions/${id}/state`)).j;
    text = (st.items ?? []).find((x: any) => x.type === "assistant" && String(x.text).startsWith("sizes="))?.text ?? "";
  }
  const sizes = JSON.parse(text.slice("sizes=".length)) as { sections: Record<string, number>; tools: Record<string, number> };
  const items = [...Object.entries(sizes.sections).map(([k, n]) => [`section ${k}`, n, k] as const), ...Object.entries(sizes.tools).map(([k, n]) => [`tool ${k}`, n, k] as const)];
  const ours = items.filter(([, , k]) => !NOT_OURS.has(k)).map(([label, n]) => [label, n] as const).sort((a, b) => b[1] - a[1]);
  return { ours, total: ours.reduce((s, [, n]) => s + n, 0), sizes };
}
const over = (what: string, m: { ours: readonly (readonly [string, number])[]; total: number }, limit: number) =>
  `piayn's prompt (${what}) is ${m.total} characters, over the budget of ${limit}. Biggest: ${m.ours.slice(0, 5).map(([l, n]) => `${l} ${n}`).join(", ")}. Make it smaller, or defer a tool; raise the limit only on purpose.`;

test("a new session's sections and tool schemas fit the prompt budget: code mode off, and on (the default)", async () => {
  const [off, on] = await Promise.all([measure("off", ["--code-mode", "off"]), measure("on", [])]);
  console.log(`prompt budget: off ${off.total} / ${LIMIT_OFF}, on ${on.total} / ${LIMIT_ON}`);
  expect([off.sizes.system, on.sizes.system]).toEqual([0, 0]); // (all of the prompt is in sections)
  expect(Object.keys(off.sizes.tools)).not.toContain("codemode");
  expect(Object.keys(on.sizes.tools)).toContain("codemode");
  // (Stage 4.1j, D198) archify waits for /skill:archify; with code mode on, lsp, lsp_rename and background are for scripts
  expect(["archify", "background", "lsp", "lsp_rename"].map((n) => [n in off.sizes.tools, n in on.sizes.tools])).toEqual([[false, false], [true, false], [true, false], [true, false]]);
  expect(off.total <= LIMIT_OFF ? "" : over("code mode off", off, LIMIT_OFF)).toBe("");
  expect(on.total <= LIMIT_ON ? "" : over("code mode on", on, LIMIT_ON)).toBe("");
}, 60_000);

test("code mode on: a script calls the tools left to scripts (background, lsp, lsp_rename), which the model is not offered (Stage 4.1j, D198)", async () => {
  const srv = await startServer({ home: join(tmp, "script"), seedProject: true });
  servers.push(srv);
  const c = client(srv.base);
  const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  const [t] = await runTools(c, id, 'STUB_CODE:return await tools.background({ action: "list" })');
  expect([t.name, t.status, String(t.output)]).toEqual(["codemode", "done", expect.stringContaining("No background tasks")]);
  // the language server's tools too (not archify: the model's only, for its card)
  const [k] = await runTools(c, id, "STUB_CODE:return JSON.stringify([typeof tools.lsp, typeof tools.lsp_rename])");
  expect(String(k.output)).toContain('["function","function"]');
  const [d] = await runTools(c, id, 'STUB_TOOL:background {"action":"list"}');
  expect(String(d.output)).toContain("Tool background is not available");
}, 60_000);
