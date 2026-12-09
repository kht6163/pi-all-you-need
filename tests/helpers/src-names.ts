// (Stage 10.9e) tests/src-modules.test.ts's "every name" check, with each file's result kept on disk
// (tests/helpers/ast-cache.ts: node_modules/.cache/piayn-ast/src-names) so that a run checks only the files that changed
// (the whole check was 4-9 s on a developer's machine and 4-36 s on CI's runners, Stage 10.6bb's measure).
// The check: TypeScript's "Cannot find name" diagnostics over src/ with noResolve (no imported module is loaded: a name
// an import brings is declared by the import itself). A file's diagnostics then depend on that file and on the global
// scope only, and its entry's key holds all of it:
// - the file's own path and text;
// - this file's own text (the compiler options, the global names a check leaves out, how the result is put) and
//   TypeScript's version (its lib files) — tests/helpers/ast-cache.ts cacheKey;
// - the global context: node's type files (path and text, all of them, not only the ones given to the program), and
//   what each checked file gives the global scope (globalPart: a script file's, a declaration file's whole text; a
//   module's top-level `declare global` / `declare module` / namespace blocks). A change there checks every file again.
// The files whose entry is missing are checked by a program of those files, the files that give the global scope
// something and node's types: the same global scope as the whole program's, so the same diagnostics.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { cacheKey, cached, readEntry, writeEntry } from "./ast-cache.ts";

/** Bun's globals: TypeScript does not know them without Bun's type definitions. */
export const RUNTIME_GLOBALS = new Set(["Bun", "HTMLRewriter"]);
const KIND = "src-names";
/** This file's own text: in every key, so a changed check never reads an old result. */
export const OWN_TEXT = readFileSync(import.meta.path, "utf8");
/** lib's and node's type files, parsed once in this process (a run that checks a few files is mostly their parse). */
const outside = new Map<string, ts.SourceFile | undefined>();

/** All of node's type files under `root`, and the ones that declare global names (what the program is given). */
export function nodeTypeFiles(root: string): { all: string[]; globals: string[] } {
  const dir = join(root, "node_modules/@types/node");
  let all: string[] = [];
  try {
    all = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".d.ts") && !/^ts\d/.test(f)).map((f) => join(dir, f)).sort();
  } catch {}
  // (Stage 10.6ay, wave 10.6 SW W2) only the files that declare global names: a script file (no `declare module`) or a
  // module's `global { }` block (Buffer, process, setImmediate, ...); a module's own exports are not needed. Leaving a
  // global's file out could only add "Cannot find name" lines, never hide one.
  const declaresGlobals = (t: string) => !/\bdeclare module ["']/.test(t) || /^\s*(?:declare\s+)?global\s*\{/m.test(t);
  return { all, globals: all.filter((f) => declaresGlobals(readFileSync(f, "utf8"))) };
}

/**
 * What `text` gives the global scope: "" for a module with nothing global; else the text that may declare global names
 * (a script's or a declaration file's whole text, a module's top-level module and namespace declarations). Wide on purpose:
 * more text here only checks more files again.
 */
export function globalPart(file: string, text: string): string {
  if (file.endsWith(".d.ts")) return text;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
  if (!(sf as { externalModuleIndicator?: unknown }).externalModuleIndicator) return text;
  return sf.statements.filter((s) => ts.isModuleDeclaration(s)).map((s) => s.getText(sf)).join("\n");
}

export interface NamesRun {
  /** "<file>:<line> <name>" for each name no declaration or import gives, Bun's globals aside. */
  missing: string[];
  /** The same with Bun's globals (what each file's entry holds). */
  all: string[];
  /** The files that have a result (each of `files`). */
  checked: number;
  /** The files whose result was computed in this run (the rest came from the cache). */
  computed: string[];
}

/**
 * The "Cannot find name" lines of `files` (absolute paths under `root`), each file's from the cache when its key is
 * there. `nodeTypes`: node's type files (nodeTypeFiles(root), or none for a test's tree). `extra` goes into every key.
 */
export function missingNames(opts: { root: string; files: string[]; nodeTypes?: { all: string[]; globals: string[] }; extra?: string }): NamesRun {
  const { root, files } = opts;
  const nodeTypes = opts.nodeTypes ?? nodeTypeFiles(root);
  const rel = (f: string) => f.slice(root.length + 1);
  const texts = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
  const versionOfGlobal = `${OWN_TEXT}\0${globalPart.toString()}`;
  const parts = files.map((f) => [f, cached("src-global", versionOfGlobal, rel(f), texts.get(f)!, () => globalPart(f, texts.get(f)!))] as const);
  const g = createHash("sha256");
  for (const f of nodeTypes.all) g.update(rel(f)).update("\0").update(readFileSync(f, "utf8")).update("\0");
  g.update(nodeTypes.globals.map(rel).join("\n")).update("\0");
  for (const [f, part] of parts) if (part) g.update(rel(f)).update("\0").update(part).update("\0");
  const version = `${OWN_TEXT}\0${opts.extra ?? ""}\0${g.digest("hex")}`;
  const keys = new Map(files.map((f) => [f, cacheKey(version, rel(f), texts.get(f)!)]));
  const results = new Map<string, string[]>();
  for (const f of files) {
    const hit = readEntry<string[]>(KIND, rel(f), keys.get(f)!);
    if (hit && Array.isArray(hit.value) && hit.value.every((l) => typeof l === "string")) results.set(f, hit.value);
  }
  const missed = files.filter((f) => !results.has(f));
  if (missed.length > 0) {
    const roots = [...new Set([...missed, ...parts.filter(([, p]) => p).map(([f]) => f)])];
    const host = ts.createCompilerHost({});
    const readFile = host.readFile;
    host.readFile = (f) => texts.get(f) ?? readFile(f); // the text the keys were made from
    const getSourceFile = host.getSourceFile;
    host.getSourceFile = (f, ...rest) => {
      if (texts.has(f)) return getSourceFile(f, ...rest);
      if (!outside.has(f)) outside.set(f, getSourceFile(f, ...rest));
      return outside.get(f);
    };
    const prog = ts.createProgram([...roots, ...nodeTypes.globals], {
      noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true, skipLibCheck: true, types: ["node"], typeRoots: [join(root, "node_modules/@types")], lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
      // (Stage 7.8e) src/'s files only, not the packages they import: a name an import brings is declared by the import
      // itself, so "Cannot find name" is the same without the packages' types, and the check costs a fraction
      noResolve: true,
    }, host);
    for (const f of missed) {
      const sf = prog.getSourceFile(f);
      if (!sf) continue;
      const out: string[] = [];
      for (const d of prog.getSemanticDiagnostics(sf)) {
        const name = /^Cannot find name '([^']+)'/.exec(ts.flattenDiagnosticMessageText(d.messageText, " "))?.[1];
        if (name) out.push(`${rel(f)}:${sf.getLineAndCharacterOfPosition(d.start ?? 0).line + 1} ${name}`);
      }
      results.set(f, out);
      writeEntry(KIND, rel(f), keys.get(f)!, out);
    }
  }
  const all = files.flatMap((f) => results.get(f) ?? []);
  return { missing: all.filter((l) => !RUNTIME_GLOBALS.has(l.slice(l.lastIndexOf(" ") + 1))), all, checked: results.size, computed: missed.map(rel) };
}
