// The `archify` tool (Stage 3.8q, D157; Stage 3.8r, D158): Archify's `finalize` (validate, deliver, strict check,
// real-browser check) as one tool call, so the chat shows the diagram's outcome and a Preview button on the call's card
// (public/app.d/archify.js). The skill (vendor/archify/SKILL.md, src/archify.ts) teaches how to write the candidate.
//
// The tool owns the session's Archify folder (src/features/archify.ts ensure: <root>/.piayn/archify/<session>, deleted
// with the session), so no per-session path is in the system prompt (D158: a value that differs per session there
// would end the provider's shared prompt-cache prefix of every session of a project, and a fork's changed section would
// rewrite a model's whole leading system prompt where mid-conversation system messages are not supported). A call
// names the request (`name`, a folder inside the session's) and passes the complete candidate (`candidate`, written to
// <name>/candidate.json, or candidate.archify.md for an explainer) or, for a repair after editing that file, nothing (the
// file as it is) or `candidatePath`; it delivers <name>/<name>.html by running
//   bun /run/piayn/archify/bin/archify.mjs finalize <type> <candidate> <name>/<name>.html --quality <q> --json [--repo-root r] [--out-dir <name>/d]
// as an argv (no shell parsing) through the session's execution env (the project's bwrap sandbox) from the session's
// folder. Its answer to the model names the candidate's and the artifact's absolute paths, then the receipt
// (exec-masked, cut); details.archify (archifyCall) is what the card shows. Installed while the archify switch is on
// (agent.ts, as memory's tool).
//
// Explicit only (Stage 3.9h, D170): the skill is a /skill:archify command (not in the system prompt's list, vendor's
// disable-model-invocation), and the tool, always installed while the switch is on (the tool list, and with it every
// session's prompt-cache prefix, stays the same), runs only in a session the user has sent /skill:archify
// (meta.archify, set by sendMessage; deps.invoked); elsewhere it refuses before anything is written or run.
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-durable";
import { join, resolve } from "node:path";
import { ARCHIFY_MOUNT } from "./archify.ts";
import { maskExec } from "./mask.ts";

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
  "writes the candidate you pass into this session's Archify folder (deleted with the session) and runs finalize there:",
  "validate, deliver the standalone HTML, strict check and a real-browser check. The card shows the user the result with",
  "a preview. Use it instead of running finalize with bash. A failed gate comes back with its receipt: edit the candidate",
  "file it names (or pass a corrected candidate) and call again with the same name.",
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
  /** The session's Archify folder in the project at `root`, made (src/features/archify.ts ensure). */
  folder: (conversationId: string, root: string) => Promise<string | undefined>;
  /** Whether the user has sent /skill:archify in the call's session (agent.ts: meta.archify). */
  invoked: (api: any) => Promise<boolean>;
};

export function createArchifyTool(deps: ArchifyToolDeps) {
  const fail = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
  return defineTool({
    name: ARCHIFY_TOOL,
    description: GUIDE,
    parameters: Type.Object({
      type: Type.Union(ARCHIFY_TYPES.map((t) => Type.Literal(t)), { description: "The candidate's type (the skill's Type router), or explainer." }),
      name: Type.String({ description: "This request's folder: <type>-<slug>-<YYYYMMDD-HHMMSS> (lower case), chosen once and reused for its repairs." }),
      candidate: Type.Optional(Type.String({ description: "The complete candidate (the JSON, or the explainer's Markdown). Leave it out to finalize the candidate file as it is (after editing it)." })),
      candidatePath: Type.Optional(Type.String({ description: "Instead: a candidate file elsewhere in the project (absolute, or relative to the Archify folder)." })),
      quality: Type.Optional(Type.Union([Type.Literal("showcase"), Type.Literal("standard")], { description: "meta.quality_profile's value (default showcase)." })),
      repoRoot: Type.Optional(Type.String({ description: "For a repository-backed candidate: the repository's root (absolute)." })),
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
      if (repoRoot) extra.push("--repo-root", repoRoot);
      const outDir = args?.outDir === undefined || args?.outDir === null || args?.outDir === "" ? undefined : (typeof args.outDir === "string" && NAME.test(args.outDir) && !args.outDir.includes("..") ? args.outDir : undefined);
      if (args?.outDir && !outDir) return fail("Not run: outDir is a folder name inside the request's (e.g. review-2).");
      if (outDir) extra.push("--out-dir", `${name}/${outDir}`);
      const env = api?.env, root = env?.piaynRoot;
      // an SSH remote project (Stage 3.9e, §8): Archify runs in this machine's sandbox only; its root is another machine's path
      if (env?.piaynRemote) return fail("Not run: Archify is not available for a project on an SSH host (remote_unsupported).");
      // explicit only (Stage 3.9h, D170): before anything is made, written or run
      if (!(await deps.invoked(api).catch(() => false))) return fail(NOT_INVOKED);
      if (!env?.exec || typeof root !== "string") return fail("Not run: this session has no project sandbox.");
      const folder = await deps.folder(String(api.conversationId), root).catch(() => undefined);
      if (!folder) return fail("Not run: the session's Archify folder could not be made (is the archify switch on?).");
      const file = type === "explainer" ? "candidate.archify.md" : "candidate.json";
      const candidate = given ?? `${name}/${file}`;
      const candidateAbs = resolve(folder, candidate), output = `${name}/${name}.html`;
      if (typeof content === "string") {
        const w = await env.writeFile(join(folder, name, file), content, context);
        if (!w?.ok) return fail(`Not run: the candidate could not be written: ${maskExec(String(w?.error?.message ?? "")).slice(0, 300)}`);
      }
      const argv = ["bun", `${ARCHIFY_MOUNT}/bin/archify.mjs`, "finalize", type, candidate, output, "--quality", quality, "--json", ...extra];
      let out = "";
      const r = await env.exec(argv, {
        cwd: folder, timeout: ARCHIFY_TIMEOUT_SEC,
        onOutput: (text: string, _c: unknown, o?: { stream?: string }) => { if (o?.stream !== "stderr" && out.length < OUTPUT_MAX) out += text; },
      }, context);
      if (!r?.ok) return fail(`Not run: ${maskExec(String(r?.error?.message ?? "the command could not start")).slice(0, 500)}`);
      const at = out.indexOf("{");
      let receipt: any;
      try { receipt = at >= 0 ? JSON.parse(out.slice(at)) : undefined; } catch { receipt = undefined; }
      if (!receipt || typeof receipt !== "object") {
        return fail(`finalize gave no receipt (exit ${r.value?.exitCode}; candidate ${candidateAbs}). Its output:\n${maskExec(out).slice(-4000) || "(none)"}`);
      }
      const status = word(receipt.status) ?? (receipt.ok ? "pass" : "fail");
      const gates = receipt.gates && typeof receipt.gates === "object" ? receipt.gates : {};
      const artifact = typeof receipt.artifact?.path === "string" ? receipt.artifact.path : undefined;
      const passed = status === "pass" && r.value?.exitCode === 0;
      const line = `finalize ${type}: ${status} (${GATES.map((g) => `${g} ${word(gates[g]) ?? "-"}`).join(", ")}). Candidate: ${candidateAbs}.${artifact ? ` Artifact: ${artifact}.` : ""}`;
      const next = passed ? " The card shows the user a preview; link the artifact in your reply."
        : ` Repair: edit the candidate file and call again with name "${name}" (no candidate: the file as it is).`;
      const body = maskExec(JSON.stringify(receipt));
      const text = `${line}${next}\n\nReceipt:\n${body.length > RECEIPT_MAX ? `${body.slice(0, RECEIPT_MAX)}… (cut)` : body}`;
      const details = { archify: { status, type, ...(artifact ? { artifact } : {}), gates: Object.fromEntries(GATES.filter((g) => word(gates[g])).map((g) => [g, gates[g]])), diagnostics: Array.isArray(receipt.diagnostics) ? receipt.diagnostics.length : 0 } };
      return { output: [{ type: "text" as const, text }], ...(passed ? {} : { isError: true }), details };
    },
  });
}
