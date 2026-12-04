// (Stage 8.9a, D437) web/lib/core.ts's syntax highlighting (offline, no library) and diff segments. core.ts holds the
// lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts its names on PiaynLib
// (web/lib/index.ts, tests only).
import { t } from "./core";
// ---- syntax highlighting ------------------------------------------------------------------------------------------
// Offline, no library. One forward scan per block, no backtracking: every rule either consumes at least one character
// or falls through to "plain"; closers are found with indexOf / sticky regexes from the current position, so a run of
// unterminated openers ('"' x 20K, "/*" x 10K) is consumed once (an unterminated block comment or multi-line string
// runs to the end, a single-line string to the end of its line). Output: [cls, text] segments, cls one of the fixed
// classes below ("" = plain); appendSegs maps cls through HL_CLASS, never to anything taken from the input.
// A streaming (still open) fence changes its source on every tick and is re-highlighted each time, so the caps bound
// that per-tick cost (about 1-2 ms of lexing for 20K characters). Finished blocks are not re-highlighted: fillMarkdown
// passes the shown sources and blocks() skips a fence whose source is unchanged. Accepted limits: js regex literals are not
// recognized (a /"/ starts a string that ends at the newline, so the damage stays on that line), template ${} is not
// parsed, nested rust block comments are not tracked.
const HL_MAX_CHARS = 20000, HL_MAX_LINES = 1000; // above either: one plain text node (no highlighting)
const words = (s: any) => new Set(s.split(" "));
const JS_KW = words("break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await as interface type enum implements declare readonly private protected public abstract namespace keyof infer satisfies is asserts");
const LANGS: Record<string, any> = {
  js: { line: "//", block: true, q: "\"'`", multi: "`", kw: JS_KW, lit: words("true false null undefined NaN Infinity"), caps: true, fn: true, at: true },
  json: { line: "//", block: true, q: "\"", kw: new Set(), lit: words("true false null"), key: true },
  py: { hash: true, q: "\"'", triple: true, kw: words("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case"), lit: words("True False None"), caps: true, fn: true, at: true },
  sh: { hash: true, q: "\"'", multi: "\"'", noesc: "'", kw: words("if then else elif fi for while until do done case esac function in return export local readonly declare select time unset shift exit break continue"), lit: new Set(), dollar: true },
  go: { line: "//", block: true, q: "\"'`", multi: "`", noesc: "`", kw: words("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var"), lit: words("true false nil iota"), types: words("bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any"), caps: true, fn: true },
  rust: { line: "//", block: true, q: "\"", multi: "\"", rustq: true, kw: words("as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while"), lit: words("true false"), types: words("i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box"), caps: true, fn: true, macro: true },
  css: { block: true, q: "\"'", kw: new Set(), lit: new Set(), css: true },
  sql: { line: "--", block: true, q: "'\"", ci: true, kw: words("select from where insert into values update set delete create table drop alter add column join left right inner outer full cross on as and or not is in exists like ilike between group by order having limit offset union all distinct case when then else end primary key foreign references index view returning with begin commit rollback default unique check if asc desc trigger function procedure replace temporary"), lit: words("true false null") },
  yaml: { hash: true, q: "\"'", kw: new Set(), lit: words("true false null yes no on off ~"), yaml: true },
  // Stage 2.5p: the keyword lists below are adapted from pi-pocket (MIT) web/highlight.js. Flags: pre ("#include" at
  // a line's start is meta), mkvar ($(VAR) / $@), lineKey ("key =" / "target:" at a line's start, toml / makefile),
  // kwStart (keywords only as a line's first word: Dockerfile instructions), longCom (lua --[[ ]] and [[ ]]).
  // Accepted limits: lua long brackets with "=" levels, C# verbatim / interpolated strings, kotlin / swift / ruby / php
  // string interpolation, ruby heredocs and %w() literals are not recognized; swift block comments do not nest.
  java: { line: "//", block: true, q: "\"'", triple: true, kw: words("abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while record sealed permits var yield"), lit: words("true false null"), types: words("boolean byte char short int long float double void String Object Integer Long Double Boolean List Map Set"), caps: true, fn: true, at: true },
  kotlin: { line: "//", block: true, q: "\"'", triple: true, kw: words("abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while"), lit: words("true false null"), types: words("Int Long Short Byte Double Float Boolean Char String Unit Any Nothing List Map Set Array"), caps: true, fn: true, at: true },
  c: { line: "//", block: true, q: "\"'", pre: true, kw: words("auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while _Alignas _Alignof _Atomic _Generic _Noreturn _Static_assert _Thread_local"), lit: words("true false NULL"), types: words("char double float int long short signed unsigned void bool _Bool _Complex size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE"), fn: true },
  cpp: { line: "//", block: true, q: "\"'", pre: true, kw: words("alignas alignof and asm auto bitand bitor break case catch class concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline mutable namespace new noexcept not operator or private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor override final"), lit: words("true false nullptr NULL"), types: words("bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t string vector map set unique_ptr shared_ptr std"), caps: true, fn: true },
  csharp: { line: "//", block: true, q: "\"'", pre: true, kw: words("abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly record ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while yield var get set init required"), lit: words("true false null"), types: words("bool byte sbyte char decimal double float int uint long ulong short ushort object string void dynamic nint nuint"), caps: true, fn: true },
  php: { line: "//", hash: true, block: true, q: "\"'", multi: "\"'", ci: true, dollar: true, kw: words("abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield"), lit: words("true false null") , fn: true },
  ruby: { hash: true, q: "\"'`", multi: "\"'`", kw: words("alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor private protected public raise"), lit: words("true false nil"), caps: true, fn: true, at: true },
  toml: { hash: true, q: "\"'", triple: true, noesc: "'", kw: new Set(), lit: words("true false inf nan"), lineKey: "=" },
  swift: { line: "//", block: true, q: "\"", triple: true, kw: words("actor as associatedtype async await break case catch class continue convenience default defer deinit didSet do else enum extension fallthrough fileprivate final for func get guard if import in indirect infix init inout internal is lazy let mutating nonmutating open operator optional override postfix precedencegroup prefix private protocol public repeat required rethrows return self Self set some static struct subscript super switch throws throw try typealias unowned var weak where while willSet"), lit: words("true false nil"), types: words("Int Int8 Int16 Int32 Int64 UInt UInt8 UInt16 UInt32 UInt64 Double Float Bool String Character Array Dictionary Set Optional Any AnyObject Void"), caps: true, fn: true, at: true },
  lua: { line: "--", longCom: true, q: "\"'", kw: words("and break do else elseif end for function goto if in local not or repeat return then until while"), lit: words("true false nil"), fn: true },
  dockerfile: { hash: true, q: "\"'", ci: true, dollar: true, kwStart: true, kw: words("from run cmd label maintainer expose env add copy entrypoint volume user workdir arg onbuild stopsignal healthcheck shell"), lit: new Set() },
  makefile: { hash: true, mkvar: true, lineKey: ":", kw: words("ifeq ifneq ifdef ifndef else endif include -include sinclude define endef export unexport override private vpath"), lit: new Set(), q: "" },
};
const ALIAS: Record<string, string> = { javascript: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", typescript: "js", tsx: "js", mts: "js", cts: "js", jsonc: "json", json5: "json", python: "py", py3: "py", bash: "sh", shell: "sh", zsh: "sh", console: "sh", shellscript: "sh", golang: "go", rs: "rust", scss: "css", less: "css", yml: "yaml", htm: "html", xml: "html", svg: "html", vue: "html", patch: "diff",
  kt: "kotlin", kts: "kotlin", h: "c", "c++": "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cs: "csharp", "c#": "csharp", rb: "ruby", docker: "dockerfile", containerfile: "dockerfile", make: "makefile", mk: "makefile", mak: "makefile", gnumakefile: "makefile", psql: "sql", mysql: "sql", sqlite: "sql", postgresql: "sql", plsql: "sql" };
/** Canonical highlighter id for a fence info string ("TS" -> "js"), or "" (no highlighting). Own keys only. */
export function hlLang(name: any) {
  const n = String(name || "").toLowerCase();
  const id = Object.hasOwn(ALIAS, n) ? ALIAS[n] : n;
  return Object.hasOwn(LANGS, id) || id === "html" || id === "diff" ? id : "";
}
const EXT: Record<string, string> = { js: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", tsx: "js", mts: "js", cts: "js", json: "json", jsonc: "json", py: "py", sh: "sh", bash: "sh", zsh: "sh", go: "go", rs: "rust", css: "css", scss: "css", less: "css", html: "html", htm: "html", xml: "html", svg: "html", vue: "html", diff: "diff", patch: "diff", yaml: "yaml", yml: "yaml", sql: "sql",
  java: "java", kt: "kotlin", kts: "kotlin", c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cs: "csharp", php: "php", rb: "ruby", rake: "ruby", gemspec: "ruby", toml: "toml", swift: "swift", lua: "lua", dockerfile: "dockerfile", mk: "makefile", mak: "makefile" };
// files known by their name, not an extension (pi-pocket (MIT) web/highlight.js matches dockerfile the same way)
const NAMED: any[] = [[/^(?:docker|container)file(?:\.[\w.-]+)?$/i, "dockerfile"], [/^(?:gnu)?makefile$/i, "makefile"], [/^(?:gemfile|rakefile|podfile|vagrantfile)$/i, "ruby"]];
/** Highlighter id for a file path by its extension ("src/a.ts" -> "js") or its name ("Makefile"), or "". */
export function langFromPath(path: any) {
  const s = String(path || ""), name = s.slice(s.lastIndexOf("/") + 1);
  for (const [re, id] of NAMED) if (re.test(name)) return id;
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  return m && Object.hasOwn(EXT, m[1].toLowerCase()) ? EXT[m[1].toLowerCase()] : "";
}
const IDENT = /[A-Za-z_$][\w$]*/y, IDENT_NO$ = /[A-Za-z_]\w*/y, WORD_DASH = /[A-Za-z_][\w-]*/y, HEX = /#[\da-fA-F]{3,8}\b/y;
const NUM = /0[xX][\da-fA-F_]+[a-zA-Z]*|0[bBoO][\d_]+[a-zA-Z]*|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?[a-zA-Z%]*/y;
const RUST_CHAR = /'(?:\\(?:x[\da-fA-F]{2}|u\{[\da-fA-F]{1,6}\}|.)|[^\\'\n])'/y, LIFETIME = /'[A-Za-z_]\w*/y;
const SH_VAR = /\$(?:\{[^}\n]{0,256}\}|[A-Za-z_]\w*|[0-9@#?*!$-])/y;
const MK_PREFIX = /(?:export|unexport|override|private)(?=[ \t])/y; // makefile: before "VAR = x" (highlight)
const MK_VAR = /\$(?:\([^)\n]{0,256}\)|\{[^}\n]{0,256}\}|[^\s])/y; // $(VAR) ${VAR} $@ $< $$
/** Whether the indentation before position i (on its line) has a tab. */
const tabIndented = (code: any, i: any) => { let b = i; while (b > 0 && (code[b - 1] === " " || code[b - 1] === "\t")) { if (code[b - 1] === "\t") return true; b--; } return false; };
const isIdStart = (c: any) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
const isDigit = (c: any) => c >= "0" && c <= "9";
/**
 * [cls, text] segments of `code` in language `lang` (a fence info / hlLang id), or null: unknown language or over the
 * caps (HL_MAX_*, a chat block's; `caps` {maxChars, maxLines} sets others: the file viewer's, highlightFile).
 */
export function highlight(lang: any, code: any, caps?: any) {
  const id = hlLang(lang);
  code = String(code ?? "");
  const maxChars = caps && caps.maxChars > 0 ? caps.maxChars : HL_MAX_CHARS, maxLines = caps && caps.maxLines > 0 ? caps.maxLines : HL_MAX_LINES;
  if (!id || code.length > maxChars) return null;
  let lines = 1;
  for (let k = code.indexOf("\n"); k >= 0; k = code.indexOf("\n", k + 1)) if (++lines > maxLines) return null;
  const out: any = [];
  const emit = (cls: any, s: any) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && last[0] === cls) last[1] += s; else out.push([cls, s]);
  };
  if (id === "diff") return diffSegs(code, emit, out);
  if (id === "html") return htmlSegs(code, emit, out);
  const L = LANGS[id], n = code.length;
  let i = 0, depth = 0, lineStart = true; // depth: css braces / toml's open array "["s; lineStart: only spaces / "- " since the last newline (yaml, pre, lineKey, kwStart)
  const toEol = (from: any) => { const e = code.indexOf("\n", from); return e < 0 ? n : e; };
  while (i < n) {
    const c = code[i];
    if (c === "\n") { emit("", c); i++; lineStart = true; continue; }
    if (c === " " || c === "\t") { emit("", c); i++; continue; }
    // a C preprocessor line / a toml [table] header (both only as a line's first token, the rest of the line at most).
    // A toml header: outside any array value (depth 0: "  [1, 2]," inside "a = [ ... ]" is a row) with only spaces or a
    // comment after its "]" / "]]"; anything else falls through to plain punctuation.
    if (L.pre && c === "#" && lineStart) { const e = toEol(i); emit("meta", code.slice(i, e)); i = e; lineStart = false; continue; }
    if (L.lineKey === "=" && c === "[" && lineStart && depth === 0) {
      const e = toEol(i); let r = i + 1;
      while (r < e && code[r] !== "]") r++;
      const end = r >= e ? e : code[r + 1] === "]" ? r + 2 : r + 1;
      if (/^[ \t]*(#|$)/.test(code.slice(end, e))) { emit("meta", code.slice(i, end)); i = end; lineStart = false; continue; }
    }
    // makefile: "export" / "unexport" / "override" / "private" before an assignment is a keyword; lineStart stays set so
    // the rest of the line is scanned as a "VAR :=" / "target:" line below
    if (L.mkvar && lineStart && !tabIndented(code, i)) { MK_PREFIX.lastIndex = i; const m = MK_PREFIX.exec(code); if (m) { emit("kw", m[0]); i += m[0].length; continue; } }
    // "key =" (toml) / "target:" or "VAR :=" (makefile) at a line's start: one scan of this line, as yaml's keys below
    if (L.lineKey && lineStart && /[\w.-]/.test(c) && !(L.mkvar && tabIndented(code, i))) { // a tab: a recipe line
      let k = i;
      while (k < n && /[\w.\-/% ]/.test(code[k])) k++;
      const d = code[k], d1 = code[k + 1];
      const cls = L.lineKey === "=" ? (d === "=" ? "prop" : "")
        : d === ":" && d1 !== "=" && !(d1 === ":" && code[k + 2] === "=") ? "fn" : d === "=" || ("?+:!".includes(d || "x") && (d1 === "=" || (d1 === ":" && code[k + 2] === "="))) ? "var" : "";
      let e = k; while (e > i && code[e - 1] === " ") e--;
      if (cls && e > i) { emit(cls, code.slice(i, e)); emit("", code.slice(e, k)); i = k; lineStart = false; continue; }
    }
    // lua: --[[ block ]] comments and [[ long ]] strings (no "=" levels)
    if (L.longCom && c === "-" && code.startsWith("--[[", i)) { const e = code.indexOf("]]", i + 4); const end = e < 0 ? n : e + 2; emit("com", code.slice(i, end)); i = end; continue; }
    if (L.longCom && c === "[" && code[i + 1] === "[") { const e = code.indexOf("]]", i + 2); const end = e < 0 ? n : e + 2; emit("str", code.slice(i, end)); i = end; lineStart = false; continue; }
    // comments ("#" only at the start or after whitespace: "a#b" and URLs' fragments are not comments)
    if (L.line && code.startsWith(L.line, i)) { const e = toEol(i); emit("com", code.slice(i, e)); i = e; continue; }
    if (L.hash && c === "#" && id === "php" && code[i + 1] === "[") { emit("meta", "#["); i += 2; lineStart = false; continue; } // a PHP 8 #[Attribute]
    if (L.hash && c === "#" && (i === 0 || /\s/.test(code[i - 1]) || (id === "sh" && ";|&(".includes(code[i - 1])))) { const e = toEol(i); emit("com", code.slice(i, e)); i = e; continue; }
    if (L.block && c === "/" && code[i + 1] === "*") { const e = code.indexOf("*/", i + 2); const end = e < 0 ? n : e + 2; emit("com", code.slice(i, end)); i = end; continue; }
    // strings
    if (L.q.includes(c) && !(L.rustq && c === "'")) {
      let end;
      if (L.triple && code.startsWith(c + c + c, i)) { const e = code.indexOf(c + c + c, i + 3); end = e < 0 ? n : e + 3; }
      else {
        const multi = L.multi && L.multi.includes(c), esc = !(L.noesc && L.noesc.includes(c));
        let k = i + 1;
        for (; k < n; k++) {
          const d = code[k];
          if (esc && d === "\\") { k++; continue; }
          if (d === c) { k++; break; }
          if (d === "\n" && !multi) break;
        }
        end = Math.min(k, n);
      }
      const s = code.slice(i, end), first = lineStart;
      lineStart = false;
      // a JSON / YAML key: the string followed by ":" (the whitespace between is peeked, not consumed: scanned at most twice)
      let j = end; while (j < n && (code[j] === " " || code[j] === "\t")) j++;
      emit(((L.key || L.yaml) && code[j] === ":") || (first && L.lineKey === "=" && code[j] === "=") ? "prop" : "str", s); i = end; continue;
    }
    if (L.rustq && c === "'") { // 'x' / '\n' is a char, 'a a lifetime
      RUST_CHAR.lastIndex = i; let m = RUST_CHAR.exec(code);
      if (m) { emit("str", m[0]); i += m[0].length; continue; }
      LIFETIME.lastIndex = i; m = LIFETIME.exec(code);
      if (m) { emit("meta", m[0]); i += m[0].length; continue; }
      emit("", c); i++; continue;
    }
    if (L.mkvar && c === "$") { MK_VAR.lastIndex = i; const m = MK_VAR.exec(code); if (m) { emit("var", m[0]); i += m[0].length; lineStart = false; continue; } }
    if (L.dollar && c === "$") { SH_VAR.lastIndex = i; const m = SH_VAR.exec(code); if (m) { emit("var", m[0]); i += m[0].length; lineStart = false; continue; } }
    if (L.css) {
      if (c === "{") depth++; else if (c === "}") depth = Math.max(0, depth - 1);
      if (c === "@") { IDENT.lastIndex = i + 1; const m = IDENT.exec(code); if (m) { emit("kw", "@" + m[0]); i += 1 + m[0].length; continue; } }
      if (c === "#" && depth > 0) { HEX.lastIndex = i; const r = HEX.exec(code); if (r) { emit("num", r[0]); i += r[0].length; continue; } }
    }
    if (L.at && c === "@" && isIdStart(code[i + 1] || "")) { IDENT.lastIndex = i + 1; const m = IDENT.exec(code)!; emit("meta", "@" + m[0]); i += 1 + m[0].length; continue; }
    // numbers (an identifier is consumed whole below, so a digit here never sits inside one)
    if (isDigit(c) || (c === "." && isDigit(code[i + 1] || ""))) { NUM.lastIndex = i; const m = NUM.exec(code)!; emit("num", m[0]); i += m[0].length; lineStart = false; continue; }
    // identifiers / words
    if (isIdStart(c) || (c === "$" && !L.dollar && !L.css)) {
      const re = L.css || L.yaml ? WORD_DASH : L.dollar ? IDENT_NO$ : IDENT;
      re.lastIndex = i; const m = re.exec(code);
      if (!m) { emit("", c); i++; lineStart = false; continue; } // "$" in yaml: WORD_DASH cannot start with it
      const w = m[0], key = L.ci ? w.toLowerCase() : w, after = code[i + w.length];
      let cls = "";
      if (L.yaml && lineStart) {
        // "key:" / "key two:" at the start of a line: scan this line only, once (lineStart is cleared below). Never
        // indexOf(":") here: on a line without a colon that scans to the end of the document (quadratic).
        let k = i + w.length;
        while (k < n && code[k] !== ":" && code[k] !== "\n" && (code[k] === " " || code[k] === "." || code[k] === "-" || /\w/.test(code[k]))) k++;
        if (code[k] === ":" && (k + 1 === n || code[k + 1] === " " || code[k + 1] === "\n")) { emit("prop", code.slice(i, k)); i = k; lineStart = false; continue; }
      }
      if (L.css) cls = depth > 0 ? (after === ":" || (after === " " && code[i + w.length + 1] === ":") ? "prop" : "") : "tag";
      else if (L.kw.has(key) && (!L.kwStart || lineStart)) cls = "kw";
      else if (L.lit.has(key)) cls = "lit";
      else if (L.types && L.types.has(w)) cls = "type";
      else if (L.macro && after === "!") cls = "fn";
      else if (L.fn && after === "(") cls = "fn";
      else if (L.caps && c >= "A" && c <= "Z") cls = "type";
      emit(cls, w); i += w.length; lineStart = false; continue;
    }
    if (L.yaml && c === "-" && lineStart) { emit("", c); i++; continue; } // "- key: value" keeps lineStart
    if (L.lineKey === "=") { if (c === "[") depth++; else if (c === "]") depth = Math.max(0, depth - 1); } // toml arrays
    emit("", c); i++; lineStart = false;
  }
  return out;
}
/** diff / patch: one class per line (file headers and @@ meta, + ins, - del). */
function diffSegs(code: any, emit: any, out: any) {
  let i = 0;
  while (i <= code.length) {
    const e0 = code.indexOf("\n", i), e = e0 < 0 ? code.length : e0;
    const line = code.slice(i, e);
    const cls = /^(\+\+\+ |--- |diff |index )/.test(line) || line.startsWith("@@") ? "meta" : line[0] === "+" ? "ins" : line[0] === "-" ? "del" : "";
    emit(cls, line);
    if (e0 < 0) break;
    emit("", "\n"); i = e + 1;
  }
  return out;
}
const TAG = /<\/?[A-Za-z][\w:.-]*/y, ATTR = /[^\s"'<>\/=]+/y;
/** html / xml: comments, <!…> / <?…>, tag names, attribute names and quoted values; text and script/style bodies plain. */
function htmlSegs(code: any, emit: any, out: any) {
  const n = code.length;
  let i = 0;
  while (i < n) {
    const lt = code.indexOf("<", i);
    if (lt < 0) { emit("", code.slice(i)); break; }
    emit("", code.slice(i, lt)); i = lt;
    if (code.startsWith("<!--", i)) { const e = code.indexOf("-->", i + 4); const end = e < 0 ? n : e + 3; emit("com", code.slice(i, end)); i = end; continue; }
    if (code[i + 1] === "!" || code[i + 1] === "?") { const e = code.indexOf(">", i); const end = e < 0 ? n : e + 1; emit("meta", code.slice(i, end)); i = end; continue; }
    TAG.lastIndex = i; const t = TAG.exec(code);
    if (!t) { emit("", "<"); i++; continue; }
    emit("tag", t[0]); i += t[0].length;
    while (i < n && code[i] !== ">" && code[i] !== "<") { // attributes, until ">" (or a stray "<": a new tag)
      const c = code[i];
      if (c === "\"" || c === "'") { const e = code.indexOf(c, i + 1); const end = e < 0 ? n : e + 1; emit("str", code.slice(i, end)); i = end; continue; }
      ATTR.lastIndex = i; const a = ATTR.exec(code);
      if (a) { emit("attr", a[0]); i += a[0].length; continue; }
      emit("", c); i++;
    }
    if (code[i] === ">") { emit("tag", ">"); i++; }
  }
  return out;
}
/** Segments split at newlines: one segment array per line (N-1 newlines give N arrays, like text.split("\n")). */
export function splitLines(segs: any) {
  const lines: any[] = [[]];
  for (const [cls, s] of segs) {
    let a = 0;
    for (let k = s.indexOf("\n"); k >= 0; k = s.indexOf("\n", a)) { if (k > a) lines[lines.length - 1].push([cls, s.slice(a, k)]); lines.push([]); a = k + 1; }
    if (a < s.length) lines[lines.length - 1].push([cls, s.slice(a)]);
  }
  return lines;
}
// The only class names highlighting ever produces: fixed, never derived from the input.
const HL_CLASS: Record<string, string> = { kw: "hl-kw", str: "hl-str", com: "hl-com", num: "hl-num", lit: "hl-lit", fn: "hl-fn", type: "hl-type", prop: "hl-prop", tag: "hl-tag", attr: "hl-attr", var: "hl-var", meta: "hl-meta", ins: "hl-ins", del: "hl-del" };
/** Appends segments to parent: plain text as text nodes, the rest as <span class="hl-…"> with textContent. */
export function appendSegs(doc: any, parent: any, segs: any) {
  for (const [cls, s] of segs) {
    if (!cls || !Object.hasOwn(HL_CLASS, cls)) { parent.appendChild(doc.createTextNode(s)); continue; }
    const sp = doc.createElement("span"); sp.className = HL_CLASS[cls]; sp.textContent = s; parent.appendChild(sp);
  }
  return parent;
}
/**
 * Per-line segments for a write card's hunk (hunk.lang from the path), or null: one highlight pass over the shown
 * lines (at most MAX_DIFF_LINES), so strings and comments spanning lines are colored right. Edit hunks have no lang:
 * they join removed and added fragments, and a string opened in a removed line would color the added ones.
 */
export function hunkSegments(h: any) {
  if (!h || !h.lang) return null;
  const segs = highlight(h.lang, h.lines.map((l: any) => l.s).join("\n"));
  return segs ? splitLines(segs) : null;
}

/**
 * The diff view of tool cards and ```diff fences (Stage 2.4b): a .diff of rows, a hunk's header (or ⋯ where an edit
 * diff leaves lines out) above its lines. Each line is .ln.add / .del / .ctx / .meta with its old and new line numbers
 * (.no, empty on the side a line is not on; only in numbered hunks), a +/− gutter and its text (highlighted for a
 * write card: hunkSegments). Text only (textContent / appendSegs), never parsed.
 */
export function diffDom(doc: any, hunks: any) {
  const el = (tag: any, cls?: any, text?: any) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const d = el("div", "diff");
  d.setAttribute("role", "table");
  d.setAttribute("aria-label", t("diff.label"));
  for (const h of hunks) {
    if (h.gap) d.appendChild(el("div", "hunk", "⋯"));
    if (h.header) d.appendChild(el("div", "hunk", h.header));
    const segLines = hunkSegments(h); // write cards: highlighted by file extension (one pass per card); edits: plain
    h.lines.forEach((l: any, k: any) => {
      const ln = el("div", `ln ${l.t}`);
      if (h.numbered) {
        for (const v of [l.o, l.n]) { const no = el("span", "no", v === undefined ? "" : String(v)); no.setAttribute("aria-hidden", "true"); ln.appendChild(no); }
      }
      const body = el("span");
      if (segLines) appendSegs(doc, body, segLines[k] || []); else body.textContent = l.s;
      ln.appendChild(el("span", "g", l.t === "add" ? "+" : l.t === "del" ? "−" : " "));
      ln.appendChild(body);
      d.appendChild(ln);
    });
    if (h.more) d.appendChild(el("div", "hunk", t("diff.more", { count: h.more })));
  }
  return d;
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { hlLang, langFromPath, highlight, splitLines, appendSegs, hunkSegments, diffDom });
}
