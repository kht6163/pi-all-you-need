/**
 * The workflow guide (Stage 5.2j, D277): how to use the `subagent` tool's workflow action, loaded only when the agent
 * wants it (op "guide" returns it as the tool's result), so ordinary sessions do not carry it in every request. The
 * prompt has one pointer in SUBAGENT_GUIDE's actions; a session that never read this version of the guide gets its
 * first start or amend refused once (guide_first, src/workflows.ts). A constant, not a file: the same words in a
 * local and an SSH remote project, and in every code mode.
 *
 * Ideas from oh-my-openagent's mass-ulw skill and its planning reference (packages/omo-senpi/skills/mass-ulw: small by
 * default, a chain per item, the node brief's five parts, a report is a claim; their text is under the Sustainable Use
 * License and is not copied).
 * (Stage 12.6e, D653·D654, version 4) A read-only node may take checks (the exact commands it may still run); a job with
 * criteria ends with such a node that judges each pass or fail and fixes nothing (D277 extended).
 */
/** Bumped when the guide changes in a way a session that read an older one should read again. */
export const WORKFLOW_GUIDE_VERSION = 4;

export const WORKFLOW_GUIDE = `Workflow guide (version ${WORKFLOW_GUIDE_VERSION})
A workflow runs up to 32 parts (nodes) of one job as subagents; a node starts once every node it depends on completed. Use one when parts must wait on others. Two or three parts with no order between them are not a workflow: spawn them as subagents.
Plan small. Look first (the files, the diff, how many items) and then make the nodes. A node is one deliverable done end to end, its change and its check. For many items, chain each item (a-1 -> b-1, a-2 -> b-2) rather than one wide wave waiting on another. Before you start, tell the user the nodes, the files each writes, and how the work is checked.
Definition: subagent {action: "workflow", workflow: {op: "start", name, common?, nodes: [{id, brief, dependsOn?, writes?, toolset?, checks?, worktree?, model?, thinking?}]}}. id: lower-case letters, digits and "-", up to 30. dependsOn orders nodes and hands nothing over by itself. common: text put before every node's brief (the rules they all share, written once; up to 8000 characters). writes: the paths or globs (* ? **) inside your folder the node may change, never under .piayn/; nodes whose writes overlap run one after the other. A node of toolset all (the default) may change files, so it needs writes, and its write and edit calls outside them are refused; toolset read-only changes no files (writes and commands are blocked, MCP tools are not) and has no writes; checks: the exact commands such a node may still run, as written. Every node may also write in its own scratch folder, .piayn/workflows/<run>/<node>.scratch/, for notes, scripts and measurements (a read-only node too; its commands stay read-only): no writes for that. model and thinking as for spawn. In plan mode every node must be read-only, without checks.
worktree: true: the node works in a git worktree of its own from your folder's HEAD (uncommitted changes stay out), so nodes whose writes overlap run at once, or each commits. It commits on its branch and names it in its answer; the nodes after it are told; nothing merges by itself.
The whole definition is checked at once. op check takes the same definition and answers ok or every problem, starting nothing. A refused or checked definition is kept 30 minutes: fix it with {op: "start", patch: [{id, only the fields to change}]} (null removes a field, a new id adds a node, {id, remove: true} drops one; name and common may come along), not the whole definition again.
Results: each node's final answer is saved as .piayn/workflows/<run>/<node>.md in your folder; the nodes after it are told to read the files of those they depend on (a missing one fails the node). So a node's final answer is its deliverable: what it did, what it found, the paths.
A node does not see this conversation or the other nodes' talk. Write each brief in the user's language with five parts: TASK: what to do. DELIVERABLE: what its final answer must hold. SCOPE: the files and limits. VERIFY: how it checks its work. STOP WHEN: when it is done or must give up. A brief should let anyone tell pass from fail without asking you.
After start, do not poll: one message comes when the run ends or pauses. A failed node blocks only the nodes after it; the rest go on. op status {run?} shows where it is.
Operations, each {op, run, ...}: retry {nodeIds?}: failed, stopped, cancelled or skipped nodes again, each in a new session (none named: every failed, stopped or cancelled one). send {node, message}: more for a node at work (at its next pause), or a finished node again in its own session with the message as its work. amend {nodes, name?}: the whole new definition; only changed or new nodes and those after them run again; a node at work cannot change. cancel {nodeIds?}: those nodes or the whole run; say why, and do not cancel only because it takes time.
A report is a claim: read each result. When the job has criteria you can check (a UI, a feature), end it with a node of toolset read-only with checks (the commands it may run) that judges each criterion pass or fail and fixes nothing; otherwise do the final check yourself before you call the work done. The user can open any node, retry and cancel in the chat.`;
