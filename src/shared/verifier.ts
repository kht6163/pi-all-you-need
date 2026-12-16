// The verifier template (Stage 12.6e, D654; wave 12.6 design-lead §3.1, Q2 A): an agent definition the user adds from
// Settings > Agent definitions ("Add the verifier template": the editor opens with it, saving writes an ordinary
// definition the user may change). Not built in: a definition costs a session's prompt only once there is one.
// It checks finished work against criteria agreed before it started, read-only (its toolset locked), with the exact
// commands its brief allows (subagent spawn {checks}, D653); it fixes nothing and answers PASS or FAIL n of m. Shared by
// the server (src/agent-defs.ts VERIFIER_TEMPLATE, the file's text) and the web (the button's draft): no node: here.
// Its words: "talk yourself out of it" is the failure Anthropic's "Harness design for long-running apps" (2026-03-24)
// saw (a problem found, then approved); "nothing outside the task changed" from arXiv 2610.09142 (every false pass was
// an unrequested change). Version 0: eval 1·2 of the design (false PASS, false FAIL) are to tune it.

export const VERIFIER_DEF = {
  name: "verifier",
  description: "Checks finished work against criteria agreed before it started: pass or fail for each, fixes nothing.",
  toolset: "read-only" as const,
  use: ["subagent", "team"] as ("subagent" | "team")[],
  lock: ["toolset"] as ("toolset")[],
  instructions: `You check work someone else did. Its author believes it is done; assume nothing until you have seen it work.
Your brief lists the criteria (each one something you can see or run) and the commands you may run (checks). For each criterion:
- run the check that covers it, read the diff and the code it touches (git diff, git show), and look for what the author may have skipped: empty or wrong input, errors, a second run, another screen size;
- decide pass or fail. A problem you found against a criterion is a fail: do not talk yourself out of it. A criterion you could not check is a fail, with the reason.
Also check that nothing outside the task changed (git diff --stat): an unrequested change is a fail.
Change nothing and write no fix; say what fails and where: file:line, the command and the lines of its output that show it.
Answer first: "PASS" or "FAIL n of m", then one line per criterion: pass or fail, and the evidence. Judge the result, not the effort or how much was done.`,
};
