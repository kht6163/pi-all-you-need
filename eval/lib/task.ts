// Stage 12.6a (D649): an eval task's shape. One folder per task, eval/tasks/<id>/, in Harbor's task layout
// (instruction.md, environment/, solution/solve.sh, tests/test.sh) plus piayn's task.ts (suite, setup, steps, graders).
// - instruction.md: the first message (a step's send of "$instruction").
// - environment/: the files of the project the model works in (a fresh git repository per trial, fixed author and
//   date). environment/FROM (one line, another task's id) takes that task's environment instead.
// - solution/solve.sh: the oracle — makes the right end state without a model (run in the project folder).
// - tests/test.sh: the hidden check of the end state (exit 0 = pass), run in the project folder after the trial; the
//   model never sees it (it is not copied into the project).
// - task.ts: `export default task({...})`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Grader } from "./grade.ts";

export const TASKS_DIR = join(import.meta.dir, "..", "tasks");

export type Suite = "regression" | "capability";

/** A person's side of the trial, in order. */
export type Step =
  | { send: string }
  | { settle: true }
  | { planMode: boolean }
  | { when: { toolRunning: string; afterMs?: number }; do: "restart" | "stop" }
  | { answerAsk: { pick?: string[]; other?: string } | "decline" };

export type TaskSetup = {
  /** data/extensions.json's choices (ids of Settings > Extensions). */
  extensions?: Record<string, boolean>;
  /** Real trials only: the language servers (default true: <checkout>/node_modules). */
  lsp?: boolean;
};

export type EvalTask = {
  id: string;
  suite: Suite;
  /** Where the task comes from (a decision, a commit, a feedback). */
  source: string;
  /** Other items' measurements this task serves (design §3.8). */
  measures?: string[];
  setup?: TaskSetup;
  /** Defaults: 1.5M tokens (cache reads counted: the trial server's daily limit), 10 minutes. */
  limits?: { tokens?: number; minutes?: number };
  /** Default [{send: "$instruction"}, {settle: true}]. "$instruction" is instruction.md. */
  steps?: Step[];
  grade: Grader[];
  /** The stub model's model solution (eval check): every grader passes. Undefined: say why in `noReference`. */
  reference?: { steps: Step[] };
  noReference?: string;
  /** Why doing nothing passes the end-state graders (a "do not act" task): the null run must then fail a transcript grader. */
  nopPasses?: string;
};

/** The task file's helper (types only). */
export const task = (t: EvalTask): EvalTask => t;

export type LoadedTask = EvalTask & { dir: string; instruction: string; env: string; solve?: string; test?: string };

export const DEFAULT_STEPS: Step[] = [{ send: "$instruction" }, { settle: true }];
export const DEFAULT_TOKENS = 1_500_000;
export const DEFAULT_MINUTES = 10;

/** The tasks in `root` (default eval/tasks), by id; `only` picks some (an unknown id throws). */
export async function loadTasks(only?: string[], root = TASKS_DIR): Promise<LoadedTask[]> {
  const ids = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const id of only ?? []) if (!ids.includes(id)) throw new Error(`no task ${id} (have: ${ids.join(", ")})`);
  const out: LoadedTask[] = [];
  for (const id of only ?? ids) out.push(await loadTask(join(root, id), root));
  return out;
}

export async function loadTask(dir: string, root = TASKS_DIR): Promise<LoadedTask> {
  const t = (await import(join(dir, "task.ts"))).default as EvalTask;
  const id = dir.split("/").pop()!;
  if (t.id !== id) throw new Error(`task ${dir}: id ${t.id} is not its folder's name`);
  if (!t.reference && !t.noReference) throw new Error(`task ${id}: no reference and no noReference reason`);
  let env = join(dir, "environment");
  const from = join(env, "FROM");
  if (existsSync(from)) env = join(root, readFileSync(from, "utf8").trim(), "environment");
  if (!existsSync(env)) throw new Error(`task ${id}: no environment folder ${env}`);
  const opt = (p: string) => (existsSync(join(dir, p)) ? join(dir, p) : undefined);
  return { ...t, dir, instruction: readFileSync(join(dir, "instruction.md"), "utf8").trim(), env, solve: opt("solution/solve.sh"), test: opt("tests/test.sh") };
}

/** A step's send with "$instruction" filled in. */
export const sendText = (t: LoadedTask, s: string) => s.split("$instruction").join(t.instruction);
