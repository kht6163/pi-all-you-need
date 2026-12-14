// The slash commands' runners (Stage 8.7c; was app.js's App.command over lib commandRegistry, Stage 3.2b): what
// "/<name>" does, registered once next to the command's code with command("<name>", (arg, sid) => ...); the command's
// entry (name, args, session; the popup's list) is lib's registerCommand. The page has one registry: app.js puts it on
// App (App.command, commandRun, commandNames - the vanilla runners and web/core/page-ref.ts command), the React parts import
// command() (web/features/composer/commands.ts runs them). A name registered twice throws.
import { commandRegistry } from "../lib/core-ui.ts";

/** (Stage 12.3h) `accepted`: a runner whose work goes on after it was taken (/compact) calls it then: the text leaves the box. */
export type Runner = (arg: string, sid: string, accepted?: () => void) => unknown;
export type Commands = { command(name: string, run: Runner): void; commandRun(name: string): Runner | undefined; commandNames(): string[] };

const KEY = "__piaynPageCommands";
/** The page's one registry (made by its first caller: app.js on a page, a test on its own). */
export function pageCommands(): Commands {
  const g = globalThis as unknown as Record<string, Commands | undefined>;
  return (g[KEY] ??= commandRegistry() as Commands);
}
/** Registers `name`'s runner. */
export const command = (name: string, run: Runner): void => pageCommands().command(name, run);
/** Test only: a fresh registry. */
export function resetCommands(): void { delete (globalThis as unknown as Record<string, unknown>)[KEY]; }
