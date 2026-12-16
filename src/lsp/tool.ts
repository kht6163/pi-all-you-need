// The agent's language-server tools (Stage 3.9p, D176; the wiki's LSP design page §4, §5), while the lsp switch is on:
//  - `lsp`: reads only (definition, implementation, references, hover, symbols, workspace symbols, diagnostics): allowed
//    in plan mode and read-only sessions (src/plan.ts ALWAYS_ALLOWED), run behind the session's shared tool lock;
//  - `lsp_rename`: the server's rename, applied by piayn through the project's file helper (every file inside the
//    project, or nothing), behind the exclusive lock like write / edit;
//  - after a write or an edit of a file a running server serves, the errors the edit added are appended to the tool's
//    result (afterEdit; the server is started in the background on the first edit, not waited for).
// A position is a 1-based line and the symbol's text on it (the column is found here: models miscount columns).
// Results name paths relative to the session's folder; a location outside the project shows its path only (never read).
import { defineTool } from "@earendil-works/pi-durable";
import { Type } from "../schema.ts";
import { relative } from "node:path";
import { registerExtension } from "../features/extensions.ts";
import { clipMasked, errLine, maskClip, maskExec } from "../mask.ts";
import { callPath } from "../codemode.ts";
import { LspError } from "./client.ts";
import { fileUri, uriPath, type LspInstance, type LspManager, type LspTarget } from "./manager.ts";

/** The switch (Settings > Extensions, order 50, on by default): the tools, the edit check and every server. */
export const LSP_EXTENSION = "lsp";
registerExtension(LSP_EXTENSION, { order: 50, default: true });
export const LSP_TOOL = "lsp";
export const LSP_RENAME_TOOL = "lsp_rename";
const ACTIONS = ["definition", "implementation", "references", "hover", "symbols", "workspace_symbols", "diagnostics"] as const;
/** How long a diagnostics action waits for a server's first answer about a file. */
const DIAG_WAIT_MS = 20_000;
/** How long an edit waits for the diagnostics of its change (a server already running). */
export const EDIT_WAIT_MS = 3_000;
const MAX_LOCATIONS = 200, MAX_TEXT_READS = 40, MAX_SYMBOLS = 300, MAX_DIAGS = 100, MAX_HOVER = 6000, MAX_EDIT_ERRORS = 10;

const SYMBOL_KINDS = ["", "file", "module", "namespace", "package", "class", "method", "property", "field", "constructor", "enum", "interface", "function", "variable", "constant", "string", "number", "boolean", "array", "object", "key", "null", "enum member", "struct", "event", "operator", "type parameter"];
const SEVERITY = ["", "error", "warning", "info", "hint"];

export type LspToolDeps = {
  manager: LspManager;
  /** The call's session: its project, backend and folder; a string says why there is none (no project, unavailable). */
  target: (conversationId: string) => Promise<LspTarget | string>;
};

const fail = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
const ok = (text: string) => ({ output: [{ type: "text" as const, text }] });
// (Stage 5.9p, D327) the source text and messages this tool cuts are masked whole first (exec level): afterTool masks
// the result after the cut, when a known value the cut split can no longer be recognized
const errText = (e: any) => e instanceof LspError ? e.message : errLine(e, 500, { exec: true });

type Resolved = { t: LspTarget; inst: LspInstance; abs: string; languageId: string };
async function resolve(deps: LspToolDeps, api: any, path: unknown): Promise<Resolved | string> {
  if (typeof path !== "string" || !path || path.includes("\0")) return "path is a file of the project (absolute, or relative to your working folder).";
  const t = await deps.target(String(api?.conversationId)).catch((e) => String(e?.message ?? e));
  if (typeof t === "string") return `No language server: ${t}`;
  let abs: string;
  try { abs = await (await t.backend.locate({ cwd: t.folder })).safe(path); } catch (e: any) { return `Not a file of the project: ${errLine(e, 300, { exec: true })}`; }
  const f = deps.manager.forPath(t, abs);
  if ("why" in f) return f.why;
  return { t, inst: f.inst, abs, languageId: f.languageId };
}

/** A path as the session sees it: relative to its folder when inside the project, else as it is. */
const shown = (t: LspTarget, p: string) => {
  const inProject = p === t.project.path || p.startsWith(t.project.path + "/");
  if (!inProject) return p;
  const r = relative(t.folder, p);
  return r && !r.startsWith("../") ? r : r || ".";
};
const lineAt = (text: string, line: number) => (text.split(/\r\n|\n|\r/)[line] ?? "");
/**
 * A file's line as the tool shows it: masked whole (exec), trimmed, at most 200 characters. (Stage 6.2h, D345) It is cut
 * from its file at line breaks: the part of a known value with line breaks (a PEM) on it is hidden (maskClip lines).
 */
export const sourceLine = (line: string): string => maskClip(line, 200, { exec: true, lines: "both", tidy: (s) => s.trim() });

/** The 0-based position of `symbol` on 1-based `line` (its first whole-word occurrence, else its first occurrence). */
function position(text: string, line: unknown, symbol: unknown): { line: number; character: number } | string {
  if (!Number.isInteger(line) || (line as number) < 1) return "line is the 1-based line number of the symbol.";
  if (typeof symbol !== "string" || !symbol.trim()) return "symbol is the name as written on that line.";
  const lines = text.split(/\r\n|\n|\r/);
  const l = (line as number) - 1;
  if (l >= lines.length) return `line ${line} is past the file's end (${lines.length} lines).`;
  const s = lines[l]!, name = symbol.trim();
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?<![\\w$])${esc}(?![\\w$])`).exec(s);
  const at = m ? m.index : s.indexOf(name);
  if (at < 0) return `"${name}" is not on line ${line}: ${sourceLine(s)}`;
  return { line: l, character: at };
}

/** Locations (Location | Location[] | LocationLink[]) as lines "path:line:col  text". */
async function locations(r: Resolved, result: any, max: number): Promise<string[]> {
  const list = (Array.isArray(result) ? result : result ? [result] : []).map((x: any) => ({ uri: x?.uri ?? x?.targetUri, range: x?.range ?? x?.targetSelectionRange ?? x?.targetRange }))
    .filter((x: any) => typeof x.uri === "string" && x.range?.start);
  const out: string[] = [];
  const texts = new Map<string, string | undefined>();
  let reads = 0;
  for (const x of list.slice(0, max)) {
    const p = uriPath(x.uri);
    const line = Number(x.range.start.line), col = Number(x.range.start.character);
    if (!p) { out.push(`${x.uri}:${line + 1}:${col + 1}`); continue; }
    const inProject = p === r.t.project.path || p.startsWith(r.t.project.path + "/");
    let text: string | undefined;
    if (inProject) {
      if (!texts.has(p)) {
        const open = r.inst.docs.get(x.uri)?.text;
        if (open !== undefined) texts.set(p, open);
        else if (reads++ < MAX_TEXT_READS) { const f: any = await r.t.backend.fs.call("readTextFile", [p]).catch(() => undefined); texts.set(p, f?.ok ? String(f.value) : undefined); }
        else texts.set(p, undefined);
      }
      text = texts.get(p);
    }
    out.push(`${shown(r.t, p)}:${line + 1}:${col + 1}${text !== undefined ? `  ${sourceLine(lineAt(text, line))}` : ""}`);
  }
  if (list.length > max) out.push(`… ${list.length - max} more`);
  return out;
}
function hoverText(h: any): string {
  const c = h?.contents;
  const one = (x: any): string => typeof x === "string" ? x : typeof x?.value === "string" ? (x.language ? "```" + x.language + "\n" + x.value + "\n```" : x.value) : "";
  const s = (Array.isArray(c) ? c.map(one) : [one(c)]).filter(Boolean).join("\n\n").trim();
  const m = maskExec(s);
  return m.length > MAX_HOVER ? `${clipMasked(m, MAX_HOVER)}\n…` : m;
}
function symbolLines(r: Resolved, result: any): string[] {
  const out: string[] = [];
  const walk = (xs: any[], depth: number) => {
    for (const s of xs) {
      if (out.length >= MAX_SYMBOLS) return;
      const range = s?.selectionRange ?? s?.range ?? s?.location?.range;
      out.push(`${"  ".repeat(depth)}${SYMBOL_KINDS[s?.kind] ?? "symbol"} ${s?.name}${range ? `  (line ${Number(range.start.line) + 1})` : ""}`);
      if (Array.isArray(s?.children)) walk(s.children, depth + 1);
    }
  };
  walk(Array.isArray(result) ? result : [], 0);
  return out;
}
const diagLine = (r: Resolved, path: string, d: any) => `${shown(r.t, path)}:${Number(d?.range?.start?.line) + 1}:${Number(d?.range?.start?.character) + 1} ${SEVERITY[d?.severity ?? 1] ?? "error"}: ${maskClip(String(d?.message ?? ""), 400, { exec: true, tidy: (m) => m.replace(/\s+/g, " ") })}${d?.code !== undefined ? ` [${d?.source ? `${d.source} ` : ""}${d.code}]` : ""}`;

/** (Stage 12.6k) A call after the use's first sync: its lockfiles looked at once a use (src/lsp/manager.ts readyFor). */
const looked = { looked: true } as const;

export function createLspTools(deps: LspToolDeps) {
  const lsp = defineTool({
    name: LSP_TOOL,
    description: "Ask the project's language server (TypeScript / JavaScript, Python, Rust) about code by meaning, not text: where a name is defined or implemented, every reference to it, its type and docs (hover), a file's symbols, symbols across the workspace, and a file's errors and warnings (diagnostics). Give the file (path), and for a position the 1-based line and the symbol as written on it. Use it before grep or read to find where a name is defined or implemented, its references or its type in these languages (grep is for text, strings and other languages), and to check a file for type errors after editing it.",
    parameters: Type.Object({
      action: Type.Union(ACTIONS.map((a) => Type.Literal(a)), { description: "What to ask." }),
      path: Type.String({ description: "The file (absolute, or relative to your working folder). For workspace_symbols, any file of the language to search in." }),
      line: Type.Optional(Type.Integer({ description: "definition / implementation / references / hover: the 1-based line of the symbol." })),
      symbol: Type.Optional(Type.String({ description: "definition / implementation / references / hover: the name as written on that line." })),
      query: Type.Optional(Type.String({ description: "workspace_symbols: the name (or part of it) to look for." })),
    }),
    replay: "safe",
    // (Stage 4.1j, D198: scripts call it too; Stage 12.3q, D630: offered directly with code mode on again)
    execute: async (args: any, api: any, context: any) => {
      const action = (ACTIONS as readonly string[]).includes(args?.action) ? String(args.action) : undefined;
      if (!action) return fail(`action is one of ${ACTIONS.join(", ")}.`);
      const r = await resolve(deps, api, args?.path);
      if (typeof r === "string") return fail(r);
      const signal: AbortSignal | undefined = context?.abortSignal;
      try {
        const doc = await r.inst.sync(r.abs, r.languageId);
        const td = { uri: doc.uri };
        const at = () => position(doc.text, args?.line, args?.symbol);
        if (action === "diagnostics") {
          const known = !doc.changed ? r.inst.known(doc.uri) : undefined;
          const diags = known ?? await r.inst.diagnostics(doc.uri, doc.seq, DIAG_WAIT_MS, signal);
          if (diags === undefined) return ok(`${r.inst.def.name} has not reported on ${shown(r.t, r.abs)} yet (it may still be loading the project): ask again shortly.`);
          if (!diags.length) return ok(`No problems reported in ${shown(r.t, r.abs)}.`);
          const sorted = [...diags].sort((a, b) => (a?.severity ?? 1) - (b?.severity ?? 1) || a?.range?.start?.line - b?.range?.start?.line);
          return ok([...sorted.slice(0, MAX_DIAGS).map((d) => diagLine(r, r.abs, d)), ...(diags.length > MAX_DIAGS ? [`… ${diags.length - MAX_DIAGS} more`] : [])].join("\n"));
        }
        if (action === "symbols") {
          const res = await r.inst.request("textDocument/documentSymbol", { textDocument: td }, undefined, signal, looked);
          const lines = symbolLines(r, res);
          return ok(lines.length ? lines.join("\n") : `No symbols in ${shown(r.t, r.abs)}.`);
        }
        if (action === "workspace_symbols") {
          if (typeof args?.query !== "string" || !args.query.trim()) return fail("query is the name (or part of it) to look for.");
          const res: any = await r.inst.request("workspace/symbol", { query: args.query.trim() }, undefined, signal, looked);
          const list = Array.isArray(res) ? res : [];
          const lines = await locations(r, list.map((s: any) => s?.location).filter(Boolean), MAX_SYMBOLS);
          const named = list.slice(0, MAX_SYMBOLS).map((s: any, i: number) => `${SYMBOL_KINDS[s?.kind] ?? "symbol"} ${s?.name}${s?.containerName ? ` (in ${s.containerName})` : ""}  ${lines[i] ?? ""}`);
          return ok(named.length ? named.join("\n") + (list.length > MAX_SYMBOLS ? `\n… ${list.length - MAX_SYMBOLS} more` : "") : `No symbols match "${args.query.trim()}".`);
        }
        const pos = at();
        if (typeof pos === "string") return fail(pos);
        const tdp = { textDocument: td, position: pos };
        if (action === "hover") {
          const h = await r.inst.request("textDocument/hover", tdp, undefined, signal, looked);
          const s = hoverText(h);
          return ok(s || `Nothing known about ${String(args.symbol).trim()} there.`);
        }
        const method = action === "definition" ? "textDocument/definition" : action === "implementation" ? "textDocument/implementation" : "textDocument/references";
        let res = await r.inst.request(method, action === "references" ? { ...tdp, context: { includeDeclaration: true } } : tdp, undefined, signal, looked);
        // TypeScript answers an imported name's definition with its import: ask for the source definition instead
        // (typescript-language-server's _typescript.goToSourceDefinition, TypeScript 4.7+); other servers follow imports
        if (action === "definition" && r.inst.def.id === "typescript") {
          const one = (Array.isArray(res) ? res : res ? [res] : []).map((x: any) => ({ uri: x?.uri ?? x?.targetUri, range: x?.targetSelectionRange ?? x?.range }));
          if (one.length === 1 && one[0]!.uri === doc.uri && one[0]!.range?.start && /^\s*(import|export)\b/.test(lineAt(doc.text, one[0]!.range.start.line))) {
            const src = await r.inst.request("workspace/executeCommand", { command: "_typescript.goToSourceDefinition", arguments: [doc.uri, pos] }, undefined, signal, looked).catch(() => undefined);
            if (Array.isArray(src) && src.length) res = src;
          }
        }
        const lines = await locations(r, res, MAX_LOCATIONS);
        return ok(lines.length ? lines.join("\n") : `No ${action === "references" ? "references" : action} found for ${String(args.symbol).trim()}.`);
      } catch (e) { return fail(`${r.inst.def.name}: ${errText(e)}`); }
    },
  });

  const rename = defineTool({
    name: LSP_RENAME_TOOL,
    description: "Rename a symbol everywhere it is used, through the project's language server (TypeScript / JavaScript, Python, Rust): safer than search and replace, as only the references the server resolves change. Give the file, the 1-based line and the symbol as written on it, and the new name. Every change must be inside the project, or nothing is changed. Use it, not edits by hand, to rename in these languages.",
    parameters: Type.Object({
      path: Type.String({ description: "The file (absolute, or relative to your working folder)." }),
      line: Type.Integer({ description: "The 1-based line of the symbol." }),
      symbol: Type.String({ description: "The name as written on that line." }),
      newName: Type.String({ description: "The new name." }),
    }),
    replay: "unsafe",
    // (Stage 4.1j, D198: scripts call it too, behind the same exclusive lock; plan mode checks nested calls one by one)
    execute: async (args: any, api: any, context: any) => {
      if (typeof args?.newName !== "string" || !args.newName.trim() || /[\r\n]/.test(args.newName)) return fail("newName is the new name (one line).");
      const r = await resolve(deps, api, args?.path);
      if (typeof r === "string") return fail(r);
      try {
        const doc = await r.inst.sync(r.abs, r.languageId);
        const pos = position(doc.text, args?.line, args?.symbol);
        if (typeof pos === "string") return fail(pos);
        const edit: any = await r.inst.request("textDocument/rename", { textDocument: { uri: doc.uri }, position: pos, newName: args.newName.trim() }, undefined, context?.abortSignal, looked);
        const byUri = new Map<string, any[]>();
        if (edit?.changes && typeof edit.changes === "object") for (const [u, es] of Object.entries(edit.changes)) byUri.set(u, [...(byUri.get(u) ?? []), ...(Array.isArray(es) ? es : [])]);
        for (const dc of Array.isArray(edit?.documentChanges) ? edit.documentChanges : []) {
          if (dc?.kind) return fail(`Not renamed: the server also wants to ${dc.kind} a file, which lsp_rename does not do.`);
          const u = dc?.textDocument?.uri;
          if (typeof u === "string") byUri.set(u, [...(byUri.get(u) ?? []), ...(Array.isArray(dc.edits) ? dc.edits : [])]);
        }
        if (!byUri.size) return fail(`Not renamed: ${r.inst.def.name} found nothing to rename at ${String(args.symbol).trim()}.`);
        // every file inside the project (its real path), read and edited in memory first: all or nothing
        const loc = await r.t.backend.locate({ cwd: r.t.folder });
        const planned: { path: string; text: string; count: number }[] = [];
        for (const [u, edits] of byUri) {
          const p = uriPath(u);
          let real: string | undefined;
          try { real = p ? await loc.safe(p) : undefined; } catch { real = undefined; }
          if (!real) return fail(`Not renamed: a change is outside the project (${p ?? u}).`);
          const f: any = await r.t.backend.fs.call("readTextFile", [real]);
          if (!f?.ok) return fail(`Not renamed: cannot read ${shown(r.t, real)}.`);
          const text = applyEdits(String(f.value), edits);
          if (text === undefined) return fail(`Not renamed: the server's edits of ${shown(r.t, real)} overlap or are out of range.`);
          planned.push({ path: real, text, count: edits.length });
        }
        for (const x of planned) {
          const w: any = await r.t.backend.fs.call("writeFile", [x.path, x.text]);
          if (!w?.ok) return fail(`Renamed only partly: writing ${shown(r.t, x.path)} failed (${String(w?.error?.message ?? "error")}); the files before it in this list were changed: ${planned.slice(0, planned.indexOf(x)).map((y) => shown(r.t, y.path)).join(", ") || "none"}.`);
        }
        for (const x of planned) await r.inst.sync(x.path, r.languageId, looked).catch(() => undefined);
        const n = planned.reduce((a, x) => a + x.count, 0);
        return ok([`Renamed ${String(args.symbol).trim()} to ${args.newName.trim()}: ${n} change${n === 1 ? "" : "s"} in ${planned.length} file${planned.length === 1 ? "" : "s"}:`, ...planned.map((x) => `- ${shown(r.t, x.path)} (${x.count})`)].join("\n"));
      } catch (e) { return fail(`${r.inst.def.name}: ${errText(e)}`); }
    },
  });

  /**
   * After a write or an edit (agent.ts, inside the exclusive lock): the errors this change added to the file, as a text
   * to append to the tool's result, or undefined. Only when the file's server is running (else it is started in the
   * background, for the next edit) and answers within EDIT_WAIT_MS. New errors: those not in what the server reported
   * before the change (by message and code); with no earlier report, every error.
   */
  const afterEdit = async (api: any, path: unknown, signal?: AbortSignal): Promise<string | undefined> => {
    if (!deps.manager.enabled) return undefined;
    const r = await resolve(deps, api, path);
    if (typeof r === "string") return undefined;
    if (r.inst.state !== "running") { if (r.inst.state !== "unavailable") void r.inst.ready().catch(() => undefined); return undefined; }
    try {
      const uri = fileUri(r.abs);
      const before = r.inst.docs.has(uri) ? r.inst.known(uri) : undefined;
      const doc = await r.inst.sync(r.abs, r.languageId);
      if (!doc.changed) return undefined;
      const after = await r.inst.diagnostics(doc.uri, doc.seq, EDIT_WAIT_MS, signal);
      if (!after) return undefined;
      const errs = after.filter((d) => (d?.severity ?? 1) === 1);
      let fresh = errs;
      if (before) {
        const left = new Map<string, number>();
        for (const d of before) if ((d?.severity ?? 1) === 1) { const k = `${d?.code}\0${d?.message}`; left.set(k, (left.get(k) ?? 0) + 1); }
        fresh = errs.filter((d) => { const k = `${d?.code}\0${d?.message}`; const n = left.get(k) ?? 0; if (n > 0) { left.set(k, n - 1); return false; } return true; });
      }
      if (!fresh.length) return undefined;
      const head = before ? `${fresh.length} new error${fresh.length === 1 ? "" : "s"} after this change` : `${fresh.length} error${fresh.length === 1 ? "" : "s"} in this file now`;
      return [`${r.inst.def.name}: ${head}:`, ...fresh.slice(0, MAX_EDIT_ERRORS).map((d) => `  ${diagLine(r, r.abs, d)}`), ...(fresh.length > MAX_EDIT_ERRORS ? [`  … ${fresh.length - MAX_EDIT_ERRORS} more (lsp diagnostics)`] : [])].join("\n");
    } catch { return undefined; }
  };
  return { lsp, rename, afterEdit };
}

/**
 * A write or an edit with the errors it added to its file appended (afterEdit; src/agent.ts wraps write and edit with it,
 * inside their lock): while `on()` (the lsp switch) and the result is a success with output. Anything else, a park too
 * (pi-durable 1.6: no output; Stage 6.1c, tests/park-guards.test.ts), is returned as it is; `cancel` and the rest of the
 * tool are kept. Without the language servers (`check` undefined): the tool itself. (Moved here from agent.ts in 6.1c.)
 */
export function withLspCheck<T extends { name: string; execute: (...a: any[]) => any }>(tool: T, check: { afterEdit: (api: any, path: unknown, signal?: AbortSignal) => Promise<string | undefined> } | undefined, on: () => boolean): T {
  if (!check) return tool;
  return {
    ...tool,
    execute: async (args: any, api: any, c: any) => {
      const res = await tool.execute(args, api, c);
      if (res?.isError || !Array.isArray(res?.output) || !on()) return res;
      const note = await check.afterEdit(api, callPath(tool.name, args)?.path, c?.abortSignal).catch(() => undefined);
      return note ? { ...res, output: [...res.output, { type: "text", text: `\n\n${note}` }] } : res;
    },
  };
}

/**
 * TextEdits applied to a text (LSP positions: 0-based lines split at \r\n, \n or \r, UTF-16 columns — a JS string's
 * own indices). undefined when an edit is out of range or two overlap.
 */
export function applyEdits(text: string, edits: any[]): string | undefined {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13 && text.charCodeAt(i + 1) === 10) { starts.push(i + 2); i++; }
    else if (c === 10 || c === 13) starts.push(i + 1);
  }
  const off = (p: any): number | undefined => {
    const l = Number(p?.line), ch = Number(p?.character);
    if (!Number.isInteger(l) || !Number.isInteger(ch) || l < 0 || ch < 0 || l >= starts.length) return undefined;
    const end = l + 1 < starts.length ? starts[l + 1]! : text.length;
    return Math.min(starts[l]! + ch, end);
  };
  const list: { s: number; e: number; t: string }[] = [];
  for (const e of edits) {
    const s = off(e?.range?.start), en = off(e?.range?.end);
    if (s === undefined || en === undefined || en < s || typeof e?.newText !== "string") return undefined;
    list.push({ s, e: en, t: e.newText });
  }
  list.sort((a, b) => a.s - b.s || a.e - b.e);
  for (let i = 1; i < list.length; i++) if (list[i]!.s < list[i - 1]!.e) return undefined;
  let out = text;
  for (let i = list.length - 1; i >= 0; i--) { const x = list[i]!; out = out.slice(0, x.s) + x.t + out.slice(x.e); }
  return out;
}
