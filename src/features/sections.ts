/**
 * The system prompt's sections (Stage 3.0x). The piayn extension (src/agent.ts openAgent) takes its `sections` from one
 * table that features register into, instead of an inline list every feature edited in the middle. A feature registers
 * its key next to its own code (src/agent.ts, beside the feature's block) with an explicit order; the extension's list
 * is the table in ascending order, built once when the extension is defined (registering after that throws).
 *
 * The sections stay in the ONE durable extension (piayn): an agent's extension selection is stored per conversation by
 * name, and another extension's sections land after all of piayn's (code mode's `codemode` comes after `cwd`; pi-durable
 * appends the session's `instructions` last). Moving a section to another place changes every session's prompt once
 * (a section patch: pi-durable removes and re-adds every section when a minimal patch would leave another order), which
 * restarts the provider's prompt cache, so an order is fixed once given.
 *
 * Orders (the old inline order; a new key takes a free number between them):
 *   preamble 0, project_context 10, plan_mode 20, todo 21, read_only 23, goal 30, schedules 40, memory 50, subagents 60, team_lead 71, team 72, linked_models 73, pip_relay 74, agent_defs 75, mcp 77, ssh_host 79, antigravity 84, skills 90, session_tmp 97, cwd 100, append_system 104.
 * (append_system: Stage 11.1k, D564, src/system-files.ts, the owner's APPEND_SYSTEM.md, piayn's last section; their
 * SYSTEM.md is the preamble's text when there is one.)
 * (memory: Stage 3.1b, src/memory.ts memorySection; subagents: Stage 3.2h, src/subagents.ts; team: Stage 3.3g,
 * src/teams.ts; linked_models: Stage 3.4s, src/linked-models.ts linkedModelsSection; read_only: Stage 3.4v, src/plan.ts
 * READ_ONLY, a read-only subagent; mcp: Stage 3.7f, src/mcp/tools.ts mcpSectionText, MCP servers' tools; pip_relay:
 * Stage 3.7v, src/pip.ts PIP_RELAY_NOTE, a session PiP has sent a message; 78 was archify_output (Stage 3.8p, the
 * session's Archify folder), removed in Stage 3.8r (D158: no per-session value in the prompt), not to be given again;
 * ssh_host: Stage 3.9e2, src/ssh/remote-files.ts sshHostSection, an SSH remote project's host; team_lead: Stage 9.5d,
 * D450, src/teams.ts LEAD_TEXT, a session that can lead a team; antigravity: Stage 9.5j, D451, src/agy-tool.ts AGY_GUIDE,
 * while the antigravity tool is offered; todo: Stage 11.9r, D599, src/todo.ts todoSection, while the todo tool is offered
 * or a script's, a top session's words or a child's; session_tmp: Stage 12.1v, D624, src/session-tmp.ts tmpPromptLine, a
 * local project's session: its temporary folder; the free numbers are 70, 76, 80.)
 * tests/prompt-sections.test.ts pins the bytes of the assembled sections.
 */
import { section, type PromptSection } from "@earendil-works/pi-durable";

/** pi-durable's section input (generation.js prepare: conversationId, agent, env, shown, read) and its return. */
export type SectionRender = (input: any) => string | undefined | Promise<string | undefined>;
export type SectionOpts = {
  /** Its place in the prompt (ascending; two sections never share one). */
  order: number;
  /** undefined: the section is left out of this request (removed by a patch when it was shown). */
  render: SectionRender;
  /** false: the text goes in as it is; otherwise pi-durable wraps it as `<key>\n…\n</key>`. */
  tag?: false;
};
export type SectionEntry = { key: string } & SectionOpts;
/** Registers a section (throws on a key or an order taken twice, or once the extension's list was built). */
export type RegisterSectionFn = (key: string, opts: SectionOpts) => void;

/** The section table (src/agent.ts makes one per openAgent): register, the sections in order, the extension's list. */
export function sectionTable(): { register: RegisterSectionFn; list: () => readonly SectionEntry[]; sections: () => PromptSection[] } {
  const all: SectionEntry[] = [];
  let built = false;
  const register: RegisterSectionFn = (key, opts) => {
    if (built) throw new Error(`section ${key}: registered after the extension's sections were built`);
    if (all.some((s) => s.key === key || s.order === opts.order)) throw new Error(`section ${key}: key or order ${opts.order} registered twice`);
    all.push({ key, ...opts });
    all.sort((x, y) => x.order - y.order);
  };
  /** The extension's `sections`, in order (pi-durable section(): a `tag` field only for an untagged one, as before). */
  const sections = () => {
    built = true;
    return all.map((s) => s.tag === false ? section(s.key, s.render, { tag: false }) : section(s.key, s.render));
  };
  return { register, list: () => all, sections };
}
