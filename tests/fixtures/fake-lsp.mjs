// A fake language server for the LSP tests (Stage 3.9p, D176): stdio, Content-Length frames, the requests piayn sends.
// tests/helpers/lsp.ts copies it to where piayn's shipped servers are (typescript-language-server/lib/cli.mjs,
// basedpyright/langserver.index.js) in a fixture folder named by PIAYN_LSP_DIR, so it runs exactly as a real one would
// (on this computer, with the server's bun). Behaviour, by the open documents' text:
//  - diagnostics: a line containing ERROR is an error ("fake error: <line>", code E1), WARN a warning; published 20 ms
//    after an open or a change;
//  - definition: the first line of any open document declaring the word (function / def / fn / class <word>);
//    references: every whole-word occurrence in the open documents; hover: "fake hover: <word>";
//    documentSymbol / workspace/symbol: the declarations; rename: every whole-word occurrence, in the open documents;
//  - a document containing CRASH_NOW makes the server exit 3 when it is opened;
//  - .fake-lsp-state.json in its working folder (the project root), rewritten after initialize, a folder change, an
//    executeCommand and an open: what the server saw (initialize's options and folders, its folders now, the commands,
//    the open documents, its env, cwd, argv, pid);
//  - (Stage 7.2a, D381) with a .env in its folder: its PIAYN_PROBE* variables, its execArgv, and those of one child of
//    its own runtime started there (process.execPath -e, as typescript-language-server starts tsserver: the child's
//    own arguments, the folder and the environment passed on) — tests/lsp-env.test.ts;
//  - (Stage 7.4e, D385) with a .lsp-env-probe in its folder: the runtime variables it got that name files or folders
//    (RUNTIME_VARS), and it runs there what a real server may: a child of its own runtime that requires a module it may
//    lack (NODE_PATH's entries are searched for it), and python3 -c with basedpyright's sys.path script (as basedpyright
//    does: no -I, the project's folder) — tests/lsp-runtime-env.test.ts.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const probe = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith("PIAYN_PROBE")).sort(([a], [b]) => (a < b ? -1 : 1)));
const probes = existsSync(".env") ? (() => {
  const code = `process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("PIAYN_PROBE")).sort(([a], [b]) => (a < b ? -1 : 1)))))`;
  const r = spawnSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 20_000 });
  let child = null;
  try { child = JSON.parse(r.stdout); } catch {}
  return { probe: probe(process.env), execArgv: process.execArgv, child };
})() : {};
const RUNTIME_VARS = ["NODE_OPTIONS", "NODE_PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONUSERBASE", "PYTHONPYCACHEPREFIX", "PYTHONSTARTUP", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS", "BUN_RUNTIME_TRANSPILER_CACHE_PATH", "OPENSSL_CONF", "GCONV_PATH", "XDG_CACHE_HOME",
  // (Stage 7.5a, D388) ICU's data and time zone folders, glibc's TZDIR, TZ, git's message catalogs, musl's and Nix's locale data
  "NODE_ICU_DATA", "ICU_DATA", "ICU_TIMEZONE_FILES_DIR", "TZDIR", "TZ", "GIT_TEXTDOMAINDIR", "MUSL_LOCPATH", "LOCALE_ARCHIVE"];
// (basedpyright's FullAccessHost getPythonSearchPaths script, as it runs it)
const PY_SYS_PATH = 'import os, os.path, sys\nnormalize = lambda p: os.path.normcase(os.path.normpath(p))\ncwd = normalize(os.getcwd())\norig_sys_path = [p for p in sys.path if p != ""]\nsys.path[:] = [p for p in sys.path if p != "" and normalize(p) != cwd]\nimport json\njson.dump(dict(path=orig_sys_path, prefix=sys.prefix), sys.stdout)';
const runtimeProbe = existsSync(".lsp-env-probe") ? (() => {
  const vars = Object.fromEntries(RUNTIME_VARS.map((k) => [k, process.env[k] ?? null]));
  spawnSync(process.execPath, ["-e", 'try { require("hijack"); } catch {}'], { timeout: 20_000 });
  const py = spawnSync("python3", ["-c", PY_SYS_PATH], { encoding: "utf8", timeout: 20_000 });
  // (which python that was: -I reads none of the variables)
  const ver = spawnSync("python3", ["-I", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8", timeout: 20_000 });
  return { runtimeVars: vars, python: py.error ? null : py.status, pythonVersion: ver.error ? null : ver.stdout.trim() };
})() : {};
const docs = new Map();
let init = null, folders = [];
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b])); };
const lines = (t) => t.split(/\r\n|\n|\r/);
const wordAt = (uri, pos) => {
  const l = lines(docs.get(uri) ?? "")[pos.line] ?? "";
  let s = pos.character, e = pos.character;
  while (s > 0 && /[\w$]/.test(l[s - 1])) s--;
  while (e < l.length && /[\w$]/.test(l[e])) e++;
  return l.slice(s, e);
};
const occurrences = (word) => {
  const out = [];
  const re = new RegExp(`(?<![\\w$])${word.replace(/[$]/g, "\\$")}(?![\\w$])`, "g");
  for (const [uri, t] of docs) lines(t).forEach((l, i) => { for (const m of l.matchAll(re)) out.push({ uri, range: { start: { line: i, character: m.index }, end: { line: i, character: m.index + word.length } } }); });
  return out;
};
const decls = () => {
  const out = [];
  for (const [uri, t] of docs) lines(t).forEach((l, i) => {
    const m = /\b(function|def|fn|class)\s+([\w$]+)/.exec(l);
    if (m) out.push({ name: m[2], kind: m[1] === "class" ? 5 : 12, uri, range: { start: { line: i, character: m.index }, end: { line: i, character: l.length } }, sel: { start: { line: i, character: l.indexOf(m[2], m.index) }, end: { line: i, character: l.indexOf(m[2], m.index) + m[2].length } } });
  });
  return out;
};
const publish = (uri) => setTimeout(() => {
  const diagnostics = [];
  lines(docs.get(uri) ?? "").forEach((l, i) => {
    if (l.includes("ERROR")) diagnostics.push({ range: { start: { line: i, character: l.indexOf("ERROR") }, end: { line: i, character: l.length } }, severity: 1, code: "E1", source: "fake", message: `fake error: ${l.trim()}` });
    else if (l.includes("WARN")) diagnostics.push({ range: { start: { line: i, character: 0 }, end: { line: i, character: l.length } }, severity: 2, code: "W1", source: "fake", message: `fake warning: ${l.trim()}` });
  });
  send({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics } });
}, 20);
const commands = [];
const save = () => writeFileSync(".fake-lsp-state.json", JSON.stringify({ init, folders, commands, pid: process.pid, open: [...docs.keys()], env: { HOME: process.env.HOME, LANG: process.env.LANG, PATH: process.env.PATH }, cwd: process.cwd(), argv: process.argv.slice(1), ...probes, ...runtimeProbe }));
const handle = (m) => {
  const p = m.params;
  switch (m.method) {
    case "initialize":
      init = { options: p.initializationOptions ?? null, rootUri: p.rootUri, folders: (p.workspaceFolders ?? []).map((f) => f.uri), status: p.capabilities?.experimental?.serverStatusNotification === true };
      folders = init.folders.slice();
      save();
      return send({ id: m.id, result: { capabilities: { textDocumentSync: 1, definitionProvider: true, referencesProvider: true, hoverProvider: true, documentSymbolProvider: true, workspaceSymbolProvider: true, renameProvider: true, implementationProvider: true }, serverInfo: { name: "fake-lsp", version: "1.0" } } });
    case "initialized": // (as rust-analyzer: its status, when the client asked for it)
      if (init?.status) send({ method: "experimental/serverStatus", params: { health: "ok", quiescent: true } });
      return;
    case "workspace/executeCommand": commands.push(p); save(); return send({ id: m.id, result: null }); // (Stage 12.6f)
    case "shutdown": return send({ id: m.id, result: null });
    case "exit": return process.exit(0);
    case "workspace/didChangeWorkspaceFolders":
      folders = folders.filter((u) => !p.event.removed.some((r) => r.uri === u)).concat(p.event.added.map((a) => a.uri));
      return save();
    case "textDocument/didOpen":
      if (p.textDocument.text.includes("CRASH_NOW")) process.exit(3);
      docs.set(p.textDocument.uri, p.textDocument.text); save(); return publish(p.textDocument.uri);
    case "textDocument/didChange": docs.set(p.textDocument.uri, p.contentChanges.at(-1).text); return publish(p.textDocument.uri);
    case "textDocument/didClose": docs.delete(p.textDocument.uri); return;
    case "textDocument/definition":
    case "textDocument/implementation": {
      const w = wordAt(p.textDocument.uri, p.position);
      const d = decls().find((x) => x.name === w);
      return send({ id: m.id, result: d ? [{ uri: d.uri, range: d.sel }] : [] });
    }
    case "textDocument/references": return send({ id: m.id, result: occurrences(wordAt(p.textDocument.uri, p.position)) });
    case "textDocument/hover": return send({ id: m.id, result: { contents: { kind: "markdown", value: `fake hover: ${wordAt(p.textDocument.uri, p.position)}` } } });
    case "textDocument/documentSymbol": return send({ id: m.id, result: decls().filter((d) => d.uri === p.textDocument.uri).map((d) => ({ name: d.name, kind: d.kind, range: d.range, selectionRange: d.sel })) });
    case "workspace/symbol": return send({ id: m.id, result: decls().filter((d) => d.name.includes(p.query)).map((d) => ({ name: d.name, kind: d.kind, location: { uri: d.uri, range: d.sel } })) });
    case "textDocument/rename": {
      const changes = {};
      for (const o of occurrences(wordAt(p.textDocument.uri, p.position))) (changes[o.uri] ??= []).push({ range: o.range, newText: p.newName });
      return send({ id: m.id, result: { changes } });
    }
    default:
      if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `fake: ${m.method}` } });
  }
};
let buf = Buffer.alloc(0);
process.stdin.on("data", (c) => {
  buf = Buffer.concat([buf, c]);
  for (;;) {
    const h = buf.indexOf("\r\n\r\n");
    if (h < 0) return;
    const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, h).toString())[1]);
    if (buf.length < h + 4 + len) return;
    const msg = JSON.parse(buf.subarray(h + 4, h + 4 + len).toString());
    buf = buf.subarray(h + 4 + len);
    if (process.env.FAKE_LSP_LOG) appendFileSync(process.env.FAKE_LSP_LOG, `${msg.method ?? "answer"}\n`);
    handle(msg);
  }
});
process.stdin.on("end", () => process.exit(0));
