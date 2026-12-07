// The `archify` tool (Stage 3.8q, D157; Stage 3.8r, D158; Stage 3.9m, D175): Archify's `finalize` (validate,
// deliver, strict check, real-browser check) as one tool call, so the chat shows the diagram's outcome and a Preview
// button on the call's card (public/app.d/archify.js). The skill (vendor/archify/SKILL.md, src/archify.ts) teaches how
// to write the candidate.
//
// The tool owns the session's Archify folder (src/features/archify.ts jail: $PIAYN_HOME/data/archify/<session>, on the
// server, deleted with the session; Stage 3.9m: nothing goes into the project folder, so it works the same for a local
// project and one on an SSH host), so no per-session path is in the system prompt (D158: a value that differs per
// session there would end the provider's shared prompt-cache prefix of every session of a project). A call names the
// request (`name`, a folder inside the session's) and passes the complete candidate (`candidate`, written to
// <name>/candidate.json, or candidate.archify.md for an explainer), or `candidatePath` (a file of the session's
// project, read through the session's env and written there the same way), or nothing (the stored candidate again);
// a repair passes the corrected complete candidate (the folder is the server's, not the project's). It delivers
// <name>/<name>.html by running
//   bun <archify's package>/bin/archify.mjs finalize <type> <candidate> <name>/<name>.html --quality <q> --json [--repo-root r] [--out-dir <name>/d]
// as an argv (no shell parsing) in the folder, on the host (Stage 6.3g, D349: src/features/archify.ts jail's archify:
// src/host-launch.ts, a HOME and TMPDIR of its own, no browser since Stage 10.5h; until then the folder's own sandbox; a
// local project's repository for --repo-root, which a remote project cannot use). Its answer to the model
// names the candidate's and the artifact's absolute paths, then the receipt (exec-masked, cut); details.archify
// (archifyCall) is what the card shows. Installed while the archify switch is on (agent.ts, as memory's tool).
//
// Explicit only (Stage 3.9h, D170): the skill is a /skill:archify command (not in the system prompt's list, vendor's
// disable-model-invocation), and the tool, always installed while the switch is on (the tool list, and with it every
// session's prompt-cache prefix, stays the same), runs only in a session the user has sent /skill:archify
// (meta.archify, set by sendMessage; deps.invoked); elsewhere it refuses before anything is written or run.
import { Type } from "./schema.ts";
import { defineTool } from "@earendil-works/pi-durable";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type { ArchifyJail } from "./features/archify.ts";
import { clipMasked, maskClip, maskExec } from "./mask.ts";

export const ARCHIFY_TOOL = "archify";
export const ARCHIFY_TYPES = ["architecture", "workflow", "sequence", "dataflow", "lifecycle", "erd", "class", "tree", "timeline", "waterfall", "explainer"] as const;
const GATES = ["validate", "deliver", "check", "browser-check"] as const;
/** Seconds a finalize may run (a browser check is about 3 s; a big diagram's validation more). */
export const ARCHIFY_TIMEOUT_SEC = 300;
/** Characters of the receipt the model gets back. */
const RECEIPT_MAX = 12_000;
/** Bytes of the command's output kept. */
const OUTPUT_MAX = 1024 * 1024;
/** Characters of a candidate passed in a call. */
export const CANDIDATE_MAX = 2 * 1024 * 1024;
/** A request's folder name: what the skill names `<type>-<slug>-<YYYYMMDD-HHMMSS>`. */
const NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/;

const GUIDE = [
  "Delivers an Archify diagram or explainer (the archify skill: read its SKILL.md first for how to write the candidate):",
  "writes the candidate you pass into this session's Archify folder (on the piayn server, deleted with the session) and",
  "runs finalize there: validate, deliver the standalone HTML, strict check and a real-browser check. The card shows the",
  "user the result with a preview. Use it instead of running finalize with bash. A failed gate comes back with its",
  "receipt: pass the corrected complete candidate and call again with the same name.",
  "Only for a request the user started with /skill:archify: otherwise do not call it (answer in text, e.g. a Mermaid code block).",
].join(" ");
/** The refusal in a session that never sent /skill:archify. */
export const NOT_INVOKED = "Not run: Archify runs only after the user sends /skill:archify in this session. Answer without it (for a diagram, e.g. a Mermaid code block), or tell the user to type /skill:archify <request>.";

/** What the card shows of a call (from details.archify; anything else left out). */
export type ArchifyCall = { status: string; type: string; artifact?: string; gates: Record<string, string>; diagnostics: number };

const word = (v: unknown, max = 24) => typeof v === "string" && /^[a-z][a-z0-9-]*$/.test(v) && v.length <= max ? v : undefined;
export function archifyCall(details: any): ArchifyCall | undefined {
  const d = details?.archify;
  if (!d || typeof d !== "object") return undefined;
  const status = word(d.status), type = word(d.type);
  if (!status || !type) return undefined;
  const gates: Record<string, string> = {};
  for (const g of GATES) { const v = word(d.gates?.[g]); if (v) gates[g] = v; }
  const artifact = typeof d.artifact === "string" && d.artifact.startsWith("/") && d.artifact.length <= 4096 && !d.artifact.includes("\0") ? d.artifact : undefined;
  const diagnostics = Number.isSafeInteger(d.diagnostics) && d.diagnostics >= 0 ? d.diagnostics : 0;
  return { status, type, ...(artifact ? { artifact } : {}), gates, diagnostics };
}

/** A path argument: 1–1024 characters, no NUL or newline, not an option. */
const pathArg = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 1024 && !/[\0\n\r]/.test(v) && !v.startsWith("-") ? v : undefined;

export type ArchifyToolDeps = {
  /** The session's Archify folder, made, its candidates' writer and Archify's CLI there (src/features/archify.ts jail). */
  jail: (conversationId: string) => Promise<ArchifyJail | undefined>;
  /** Whether the user has sent /skill:archify in the call's session (agent.ts: meta.archify). */
  invoked: (api: any) => Promise<boolean>;
  /**
   * After a finalize that delivered the HTML (whatever its later gates said; Stage 4.0d, D189 Q11): design mode keeps
   * it as a version (src/features/design.ts designArchifyDelivered; nothing while its switch is off). Its failure is
   * logged by it and never fails the call.
   */
  onDelivered?: (conversationId: string, d: { type: string; name: string; dir: string; receipt: { status: string; gates: Record<string, string> } }) => Promise<void>;
};

export type FinalizeResult = { r: Awaited<ReturnType<ArchifyJail["archify"]>>; receipt?: any; status: string; gates: Record<string, any>; artifact?: string; passed: boolean };
/**
 * Writes `text` as request `name`'s candidate (<name>/candidate.json, or candidate.archify.md for an explainer) in the
 * folder (Stage 6.3g: by the server, src/features/archify.ts writeRequestFile: a link left in the folder is replaced,
 * never followed); undefined, or the reason (no path).
 */
export async function writeCandidate(jail: ArchifyJail, name: string, file: string, text: string): Promise<string | undefined> {
  const w = await jail.write(name, file, text).catch((e: any) => String(e?.message ?? e));
  return w === undefined ? undefined : maskClip(w, 300, { exec: true });
}
/** The candidate file of a type. */
export const candidateFile = (type: string) => (type === "explainer" ? "candidate.archify.md" : "candidate.json");
/**
 * Archify's finalize of request `name` in the session's folder (Stage 4.0d: shared by the tool and design mode's restore
 * and label edits): the same arguments (finalize <type> <candidate> <name>/<name>.html --quality <q> --json …) to
 * Archify's CLI on the host (src/features/archify.ts jail's archify), no model. Throws when the command cannot start.
 */
export async function runFinalize(jail: ArchifyJail, o: { type: string; name: string; quality: "showcase" | "standard"; extra?: string[]; signal?: AbortSignal }): Promise<FinalizeResult> {
  const candidate = `${o.name}/${candidateFile(o.type)}`, output = `${o.name}/${o.name}.html`;
  const r = await jail.archify(["finalize", o.type, candidate, output, "--quality", o.quality, "--json", ...(o.extra ?? [])], { timeoutMs: ARCHIFY_TIMEOUT_SEC * 1000, maxBytes: OUTPUT_MAX, ...(o.signal ? { signal: o.signal } : {}) });
  const out = r.stdout ?? "";
  const at = out.indexOf("{");
  let receipt: any;
  try { receipt = at >= 0 ? JSON.parse(out.slice(at)) : undefined; } catch { receipt = undefined; }
  if (!receipt || typeof receipt !== "object") return { r, status: "fail", gates: {}, passed: false };
  const status = word(receipt.status) ?? (receipt.ok ? "pass" : "fail");
  const gates = receipt.gates && typeof receipt.gates === "object" ? receipt.gates : {};
  const artifact = typeof receipt.artifact?.path === "string" ? receipt.artifact.path : undefined;
  // (Stage 10.5h, D521) no browser on the server: a finalize whose every other gate passed and whose browser gate was
  // skipped is delivered (status "skipped") — a pass, not a repair request (the geometry checks are the gate now)
  const geometryOnly = status === "skipped" && !!artifact && ["validate", "deliver", "check"].every((g) => word(gates[g]) === "pass") && word(gates["browser-check"]) === "skipped";
  return { r, receipt, status, gates, ...(artifact ? { artifact } : {}), passed: (status === "pass" && r.code === 0) || geometryOnly };
}
/**
 * (Stage 6.2j, D345) A finalize's output for its failure message: the last `max` characters of stdout, a line break and
 * stderr, exec-masked. run() keeps each stream's start (at most OUTPUT_MAX bytes): a cut stdout's end, in the middle
 * when stderr follows, may be the start of a known value or a login token, which is marked there (maskClip cut "end"
 * on each stream's own end; before, only the joined text's end). A stream is cut when run() truncated and it holds the
 * cap (a cut character decoded as U+FFFD: 3 bytes less).
 */
export function finalizeOutput(r: { stdout?: string; stderr?: string; truncated?: boolean }, max = 4000): string {
  const out = r.stdout ?? "", err = r.stderr ?? "";
  const cut = (s: string) => r.truncated === true && Buffer.byteLength(s, "utf8") >= OUTPUT_MAX - 3;
  if (!err) return maskClip(out, max, { exec: true, end: true, ...(r.truncated ? { cut: "end" as const } : {}) });
  // stderr masked whole (at most OUTPUT_MAX; a failure's message): what of stdout is left in the last `max` characters
  const e = maskClip(err, Infinity, { exec: true, ...(cut(err) ? { cut: "end" as const } : {}) });
  if (e.length >= max) return clipMasked(e, max, { end: true });
  const room = max - e.length - 1;
  // (masked again joined: a known value across "\n" between them, as the joined call masked it)
  return maskExec(`${room > 0 ? maskClip(out, room, { exec: true, end: true, ...(cut(out) ? { cut: "end" as const } : {}) }) : ""}\n${e}`);
}
/** A receipt's gates as fixed words (the card's and a design version's). */
export const gateWords = (gates: Record<string, any>) => Object.fromEntries(GATES.filter((g) => word(gates?.[g])).map((g) => [g, gates[g] as string]));

export function createArchifyTool(deps: ArchifyToolDeps) {
  const fail = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
  return defineTool({
    name: ARCHIFY_TOOL,
    description: GUIDE,
    // (Stage 4.1j, D198) not offered until the session sends /skill:archify (agent.ts offeredFilter loads it then): its
    // schema stays out of every other request (about 2,300 characters); scripts can call it any time
    deferred: true,
    parameters: Type.Object({
      type: Type.Union(ARCHIFY_TYPES.map((t) => Type.Literal(t)), { description: "The candidate's type (the skill's Type router), or explainer." }),
      name: Type.String({ description: "This request's folder: <type>-<slug>-<YYYYMMDD-HHMMSS> (lower case), chosen once and reused for its repairs." }),
      candidate: Type.Optional(Type.String({ description: "The complete candidate (the JSON, or the explainer's Markdown). Leave it out to finalize the candidate stored under this name again." })),
      candidatePath: Type.Optional(Type.String({ description: "Instead: a candidate file in the project (absolute, or relative to your working folder), e.g. one the user gave." })),
      quality: Type.Optional(Type.Union([Type.Literal("showcase"), Type.Literal("standard")], { description: "meta.quality_profile's value (default showcase)." })),
      repoRoot: Type.Optional(Type.String({ description: "For a repository-backed candidate: the repository's root (absolute, inside the project; not for a project on an SSH host)." })),
      outDir: Type.Optional(Type.String({ description: "A later run's review folder inside the request's (review-<n>), when the output already has browser evidence." })),
    }),
    replay: "safe",
    callers: ["model"],
    execute: async (args: any, api: any, context: any) => {
      const type = ARCHIFY_TYPES.includes(args?.type) ? String(args.type) : undefined;
      if (!type) return fail(`Not run: type is one of ${ARCHIFY_TYPES.join(", ")}.`);
      const name = typeof args?.name === "string" && NAME.test(args.name) && !args.name.includes("..") ? args.name : undefined;
      if (!name) return fail("Not run: name is a folder name (lower-case letters, digits, . _ -; e.g. workflow-checkout-20261025-142500).");
      const content = args?.candidate;
      if (content !== undefined && content !== null && (typeof content !== "string" || !content.trim() || content.length > CANDIDATE_MAX)) return fail(`Not run: candidate is the candidate's text (not empty, at most ${CANDIDATE_MAX} characters).`);
      const given = args?.candidatePath === undefined || args?.candidatePath === null || args?.candidatePath === "" ? undefined : pathArg(args.candidatePath);
      if (args?.candidatePath && !given) return fail("Not run: candidatePath is a path (not starting with -).");
      if (typeof content === "string" && given) return fail("Not run: pass candidate or candidatePath, not both.");
      const quality = args?.quality === "standard" ? "standard" : "showcase";
      const extra: string[] = [];
      const repoRoot = args?.repoRoot === undefined || args?.repoRoot === null || args?.repoRoot === "" ? undefined : pathArg(args.repoRoot);
      if (args?.repoRoot && !repoRoot) return fail("Not run: repoRoot is a path (not starting with -).");
      const outDir = args?.outDir === undefined || args?.outDir === null || args?.outDir === "" ? undefined : (typeof args.outDir === "string" && NAME.test(args.outDir) && !args.outDir.includes("..") ? args.outDir : undefined);
      if (args?.outDir && !outDir) return fail("Not run: outDir is a folder name inside the request's (e.g. review-2).");
      if (outDir) extra.push("--out-dir", `${name}/${outDir}`);
      const env = api?.env;
      // explicit only (Stage 3.9h, D170): before anything is made, written or run
      if (!(await deps.invoked(api).catch(() => false))) return fail(NOT_INVOKED);
      // --repo-root: a folder of a local project (Stage 3.9m; read where it is since Stage 6.3g); an SSH remote
      // project's repository is on its host, where this machine's finalize cannot look
      let repoReal: string | undefined;
      if (repoRoot) {
        if (env?.piaynRemote) return fail("Not run: repoRoot is not available for a project on an SSH host (its files are on the host): call again without it.");
        const root = typeof env?.piaynRoot === "string" ? env.piaynRoot : undefined;
        try { repoReal = root && isAbsolute(repoRoot) ? realpathSync(repoRoot) : undefined; } catch { repoReal = undefined; }
        let rel = "..";
        try { if (repoReal && root) rel = relative(realpathSync(root), repoReal); } catch {}
        let dir = false;
        try { dir = !!repoReal && statSync(repoReal).isDirectory(); } catch {}
        if (!repoReal || rel.startsWith("..") || isAbsolute(rel) || repoReal === "/" || !dir) return fail("Not run: repoRoot is an absolute path of a folder inside the project.");
        extra.push("--repo-root", repoReal);
      }
      const jail = await deps.jail(String(api?.conversationId)).catch(() => undefined);
      if (!jail) return fail("Not run: the session's Archify folder could not be made (is the archify switch on?).");
      if (repoReal && !relative(repoReal, jail.dir).startsWith("..")) return fail("Not run: repoRoot holds piayn's own data folder: call again without it.");
      const file = candidateFile(type);
      const candidateAbs = join(jail.dir, `${name}/${file}`);
      let text0: string | undefined = typeof content === "string" ? content : undefined;
      if (given) {
        // the project's file, read as the session's file tools read it (the server's file helpers, or the SSH host)
        const r = await Promise.resolve(env?.readTextFile?.(given, context)).catch((e: any) => ({ ok: false, error: e }));
        if (!r?.ok || typeof r.value !== "string") return fail(`Not run: candidatePath could not be read: ${maskClip(String(r?.error?.message ?? "no such file"), 300, { exec: true })}`);
        if (!r.value.trim() || r.value.length > CANDIDATE_MAX) return fail(`Not run: the candidate file is empty or longer than ${CANDIDATE_MAX} characters.`);
        text0 = r.value;
      }
      const signal: AbortSignal | undefined = context?.abortSignal;
      if (text0 !== undefined) {
        // written by the server (a link left in the folder is replaced, never followed)
        const err = await writeCandidate(jail, name, file, text0);
        if (err !== undefined) return fail(`Not run: the candidate could not be written: ${err}`);
      }
      let f: FinalizeResult;
      try { f = await runFinalize(jail, { type, name, quality, extra, signal }); } catch (e: any) {
        return fail(`Not run: ${maskClip(String(e?.message ?? "the command could not start"), 500, { exec: true })}`);
      }
      const { r, receipt, status, gates, artifact, passed } = f;
      if (r.timedOut) return fail(`finalize did not finish in ${ARCHIFY_TIMEOUT_SEC} s (candidate ${candidateAbs}).`);
      if (r.code === null) return fail("Not run: stopped.");
      if (!receipt) {
        return fail(`finalize gave no receipt (exit ${r.code}; candidate ${candidateAbs}). Its output:\n${finalizeOutput(r) || "(none)"}`);
      }
      // design mode keeps the delivered HTML as a version (Stage 4.0d; also when a later gate failed, Q11)
      if (artifact && word(gates.deliver) === "pass" && deps.onDelivered) await deps.onDelivered(String(api?.conversationId), { type, name, dir: jail.dir, receipt: { status, gates: gateWords(gates) } }).catch(() => {});
      const line = `finalize ${type}: ${status} (${GATES.map((g) => `${g} ${word(gates[g]) ?? "-"}`).join(", ")}). Candidate: ${candidateAbs}.${artifact ? ` Artifact: ${artifact}.` : ""}`;
      const next = passed ? " The card shows the user a preview; link the artifact in your reply."
        : ` Repair: call again with name "${name}" and the corrected complete candidate.`;
      const body = maskExec(JSON.stringify(receipt));
      const text = `${line}${next}\n\nReceipt:\n${body.length > RECEIPT_MAX ? `${clipMasked(body, RECEIPT_MAX)}… (cut)` : body}`;
      const details = { archify: { status, type, ...(artifact ? { artifact } : {}), gates: gateWords(gates), diagnostics: Array.isArray(receipt.diagnostics) ? receipt.diagnostics.length : 0 } };
      return { output: [{ type: "text" as const, text }], ...(passed ? {} : { isError: true }), details };
    },
  });
}
