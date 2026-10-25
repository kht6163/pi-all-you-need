// The `archify` tool (Stage 3.8q, D157): Archify's `finalize` (validate, deliver, strict check, real-browser check) as one
// tool call, so the chat shows the diagram's outcome and a Preview button on the call's card (public/app.d/archify.js).
// The skill (vendor/archify/SKILL.md, src/archify.ts) still teaches how to write the candidate; this tool only runs
//   bun /run/piayn/archify/bin/archify.mjs finalize <type> <candidate> <output> --quality <q> --json [--repo-root r] [--out-dir d]
// as an argv (no shell parsing) through the session's execution env: the project's bwrap sandbox, from the session's
// Archify folder (src/features/archify.ts ensure, the archify_output section), the same command the skill's bash
// fallback runs. Its answer to the model is the receipt (exec-masked, cut); details.archify (archifyCall) is what the
// card shows. Installed while the archify switch is on (agent.ts, as memory's tool).
import { Type } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-durable";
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

const GUIDE = [
  "Runs Archify's finalize on a candidate you wrote (the archify skill: read its SKILL.md first for how to write one):",
  "validate, deliver the standalone HTML, strict check and a real-browser check, in this session's Archify folder (the",
  "archify_output section; paths are relative to it). The call's card shows the result with a preview for the user.",
  "Use it instead of running finalize with bash. A failed gate comes back with its receipt: repair the candidate and call again.",
].join(" ");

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
  /** The session's Archify folder in the project at `root` (src/features/archify.ts ensure). */
  folder: (conversationId: string, root: string) => Promise<string | undefined>;
};

export function createArchifyTool(deps: ArchifyToolDeps) {
  const fail = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
  return defineTool({
    name: ARCHIFY_TOOL,
    description: GUIDE,
    parameters: Type.Object({
      type: Type.Union(ARCHIFY_TYPES.map((t) => Type.Literal(t)), { description: "The candidate's type (the skill's Type router), or explainer." }),
      candidate: Type.String({ description: "The candidate file (candidate.json, or candidate.archify.md for an explainer), relative to the Archify folder or absolute." }),
      output: Type.String({ description: "The HTML to deliver, e.g. <folder>/<slug>.html (relative to the Archify folder or absolute)." }),
      quality: Type.Optional(Type.Union([Type.Literal("showcase"), Type.Literal("standard")], { description: "meta.quality_profile's value (default showcase)." })),
      repoRoot: Type.Optional(Type.String({ description: "For a repository-backed candidate: the repository's root (absolute)." })),
      outDir: Type.Optional(Type.String({ description: "A later run's review folder (<folder>/review-<n>), when the output already has browser evidence." })),
    }),
    replay: "safe",
    callers: ["model"],
    execute: async (args: any, api: any, context: any) => {
      const type = ARCHIFY_TYPES.includes(args?.type) ? String(args.type) : undefined;
      const candidate = pathArg(args?.candidate), output = pathArg(args?.output);
      const quality = args?.quality === "standard" ? "standard" : "showcase";
      if (!type) return fail(`Not run: type is one of ${ARCHIFY_TYPES.join(", ")}.`);
      if (!candidate || !output) return fail("Not run: candidate and output are file paths (not empty, not starting with -).");
      const extra: string[] = [];
      for (const [flag, v] of [["--repo-root", args?.repoRoot], ["--out-dir", args?.outDir]] as const) {
        if (v === undefined || v === null || v === "") continue;
        const p = pathArg(v);
        if (!p) return fail(`Not run: ${flag === "--repo-root" ? "repoRoot" : "outDir"} is a path (not starting with -).`);
        extra.push(flag, p);
      }
      const env = api?.env, root = env?.piaynRoot;
      if (!env?.exec || typeof root !== "string") return fail("Not run: this session has no project sandbox.");
      const folder = await deps.folder(String(api.conversationId), root).catch(() => undefined);
      if (!folder) return fail("Not run: the session's Archify folder could not be made (is the archify switch on?).");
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
        return fail(`finalize gave no receipt (exit ${r.value?.exitCode}). Its output:\n${maskExec(out).slice(-4000) || "(none)"}`);
      }
      const status = word(receipt.status) ?? (receipt.ok ? "pass" : "fail");
      const gates = receipt.gates && typeof receipt.gates === "object" ? receipt.gates : {};
      const artifact = typeof receipt.artifact?.path === "string" ? receipt.artifact.path : undefined;
      const passed = status === "pass" && r.value?.exitCode === 0;
      const line = `finalize ${type}: ${status} (${GATES.map((g) => `${g} ${word(gates[g]) ?? "-"}`).join(", ")})${artifact ? `. Artifact: ${artifact}` : ""}.`;
      const body = maskExec(JSON.stringify(receipt));
      const text = `${line}${passed ? " The card shows the user a preview; link the artifact in your reply." : " Repair the candidate and call again."}\n\nReceipt:\n${body.length > RECEIPT_MAX ? `${body.slice(0, RECEIPT_MAX)}… (cut)` : body}`;
      const details = { archify: { status, type, ...(artifact ? { artifact } : {}), gates: Object.fromEntries(GATES.filter((g) => word(gates[g])).map((g) => [g, gates[g]])), diagnostics: Array.isArray(receipt.diagnostics) ? receipt.diagnostics.length : 0 } };
      return { output: [{ type: "text" as const, text }], ...(passed ? {} : { isError: true }), details };
    },
  });
}
