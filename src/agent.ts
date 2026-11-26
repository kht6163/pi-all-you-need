// The durable agent: one Harness over data/piayn.sqlite, many conversations (sessions), CodingTools in a sandbox.
import { statSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AgentDoc, configure, ConversationBusy, ConversationIdle, createRegistry, defineDoc, defineExtension, GenerationTask, Harness, hook, InboxDoc, LiveDoc, ProviderDoc, ToolTask, type Extension } from "@earendil-works/pi-durable";
import { calculateContextTokens, estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { type ImageProcessor } from "@earendil-works/pi-durable/tools";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { ARCHIFY_ID } from "./archify.ts";
import { ARCHIFY_TOOL, archifyCall, createArchifyTool, type ArchifyToolDeps } from "./archify-tool.ts";
import { ASK_EXTENSION, ASK_TOOL, askCall, createAskTool, type AskBoard } from "./ask.ts"; // the Ask card (Stage 4.1d, D192)
import { BACKGROUND_ENTRY_KIND, BACKGROUND_EXTENSION, BG_NEXT_PART, BG_STATUSES, BG_TELL_MAX, createBackgroundTool, type BackgroundToolDeps } from "./background.ts"; // background tasks (Stage 3.9v, D180)
import { createLspTools, LSP_EXTENSION, type LspToolDeps } from "./lsp/tool.ts";
import { createSafeBashTool } from "./bash-tool.ts";
import { compactionPolicyFor, reservingReader, type CompactionSettings } from "./compaction.ts"; // when a model's context compacts (Stage 3.9x, D182)
import { DESIGN_EXTENSION } from "./design/limits.ts"; // design mode's switch (Stage 4.0a, D189)
import { createDesignTool, designCall, DESIGN_TOOL, type DesignToolDeps } from "./design/tool.ts"; // the design tool (Stage 4.0e, D189)
import { callPath, CODEMODE_TOOL_NAME, codemodeCalls, countNested, createCodemodeRuntime, fixCodemodeResult, forgetNested, lockedTool, MAX_NESTED_CALLS, onlyOffered, resolveCodeMode, SCRIPT_ONLY_TOOLS, type CodeMode, type CodemodeRuntime, type EffectiveCodeMode } from "./codemode.ts";
import { transcriptMarkdown } from "./export.ts";
import { containsKnownSecret, containsKnownSecretDeep, cutTail as cutTailOf, DISPLAY_MAX_CHARS, type MaskMemo, maskAll, maskAllClipped, maskDeep, maskExec, maskExecDeep, scanExhausted } from "./mask.ts";
import { createStubModels, DEFAULT_MODEL_ID, maskingModels, type ModelResult, observingModels, PROVIDER_ID, responseSpeed, SECRET_REFUSED, STUB_PROVIDER, stubThinkingOn, timingModels } from "./models.ts";
import { pricingModels, type PriceSource } from "./models.ts"; // estimated prices at request time (Stage 3.4f, src/prices.ts)
import { CACHE_KEEPER_EXTENSION, createAgentCacheKeeper } from "./cache-keeper.ts"; // prompt cache warming (Stage 3.9w, D181)
import { InMemoryCredentialStore, type CredentialStore } from "@earendil-works/pi-ai";
import { ProviderError, type ModelRef, type ProviderStore } from "./provider.ts";
import { buildRegistry, createStubProviders, modelsGeneration, resolveThinking } from "./registry.ts";
import { createConfinedEnv, type SandboxFs } from "./sandbox.ts";
import type { PathFlavor } from "./path-flavor.ts";
import { within } from "./projects.ts";
import { CONTEXT_FILES_EXTENSION, createContextFiles } from "./context-files.ts";
import { extensionDefaults, type ExtensionSettings } from "./features/extensions.ts";
import { createRememberTool, MEMORY_EXTENSION, memoryCall, memorySection, REMEMBER_TOOL, type MemoryStore } from "./memory.ts";
import { sectionTable } from "./features/sections.ts";
import { entryViewTable, type EntryViewContext, type Stamp } from "./features/entry-views.ts";
import { toolGuardTable } from "./features/tool-guards.ts"; // beforeTool's guard table (Stage 3.4u)
import type { CommandSources, Expanded } from "./prompts.ts";
import { cleanTitle, titleRequest, TITLE_MAX_TOKENS, TITLE_TIMEOUT_MS, wantsTitle } from "./titles.ts";
import { SessionActivity, type RowStatus } from "./activity.ts";
import { viewOnce } from "./durable-views.ts"; // a view read once (pi-durable 1.5: no viewState, Stage 4.7j)
import { createDurableWake } from "./durable-wake.ts"; // sleeping tasks woken by piayn's timer (Stage 5.4h, D284)
import { blockedInPlanMode, blockedReadOnly, PLANNING, planField, READ_ONLY, registerReadOnlyCheck, type PlanState } from "./plan.ts";
import { allDone, createProgressTool, messageText, parseChecklist, PROGRESS_EXTENSION, PROGRESS_SCAN, PROGRESS_TOOL, progressCall, ProgressDoc, progressRow, progressState, shownList, type ProgressRow, type ProgressState, type StepList } from "./progress.ts"; // plan progress (Stage 5.2d, D274; its tool 5.2e, D275)
import { createMcpTools, GATE_UNREADABLE, gateOf, gatePending, MCP_PROJECT, mcpCardOf, mcpExtensionName, mcpOrigin, noteMcpOrigin, openMcpGate, type McpCard, type McpGate, type McpTools, type McpToolSource } from "./mcp/tools.ts"; // MCP servers' tools (Stage 3.7f; the unattended gate, 3.7g)
import { checkTail, CHECK_TIMEOUT_MS, COUNTED, CUT_OFF_TAIL, GOAL_ENTRY_KIND, GOAL_PREFIX, GOAL_CHECK_NOTES, GOAL_EVENTS, goalCheckNote, goalContinue, goalEndField, goalEntryText, goalField, GoalRefused, goalSection, MAX_CHECKS, type GoalCheck, type GoalEnd, type GoalEvent, type GoalState, type GoalView } from "./goals.ts";
import { createScheduleTask, MAX_SCHEDULES, SCHEDULE_ENTRY_KIND, SCHEDULE_GUIDE, ScheduleDoc, ScheduleRefused, scheduledContent, scheduleKind, schedulesField, scheduleNoteText, scheduleSkipText, SCHEDULED_PREFIX, ScheduleLate, SKIP_TEXT, type ScheduleItem, type ScheduleRequest, type ScheduleView, type SendOutcome } from "./schedules.ts";
import { nextRepeat } from "./when.ts"; // a resumed repeat's next run (Stage 5.0l)
import { editTime, handOff, noSuchSchedule, ownItem, ScheduleStale, type ScheduleEdit } from "./schedules.ts"; // edit, pause (Stage 5.0l)
import { createPip, isPipRelay, PIP_EXTENSION, PIP_RELAY_NOTE, PIP_REPORT_KIND, PIP_REPORT_STATUSES, VIA_PREFIX, type Pip, type PipDeps } from "./pip.ts";
import { defsSection } from "./agent-defs.ts";
import { blockedWrite, WORKFLOW_ENTRY_KIND, workflowCall } from "./workflows.ts";
import { createSubagents, REPORT_ENTRY_KIND, SUBAGENT_ENTRY_KIND, SUBAGENT_MESSAGE_KIND, SUBAGENT_TOOL, SubagentsDoc, SUBAGENTS_EXTENSION, type ChildRecord, type ReportStatus, type StallNews } from "./subagents.ts";
import { hiddenLink, linkInstructions, linkKind, withoutLinkInstructions, type SessionLink } from "./links.ts";
import { isLimitResend, type LimitGate } from "./limit-gate.ts"; // waiting out provider limits (Stage 3.9u, D179; 3.9y: no note for a waited request handed to the retry)
import { linkedModelsSection, type LinkedModelDeps } from "./linked-models.ts"; // the models of linked sessions (Stage 3.4s)
import { createTeams, MEMBER_ENTRY_KIND, MESSAGE_ENTRY_KIND, TEAM_NOTES, TEAM_TOOL, teamMessageBody, TeamDoc, TEAMS_EXTENSION, type TeamMember } from "./teams.ts";
import { SHELL_ENTRY_KIND, SHELL_STATUSES, shellMessage, type ShellData, type ShellStatus } from "./shell.ts";
import { SPEND_ENTRY_KIND, spendStopText } from "./spend.ts"; // the token limits' stop note (Stage 3.4i)
import { PUSH_ENTRY_KIND, pushNote } from "./push.ts"; // push's transcript note (Stage 3.5e, D116)
import { createPrComment, PR_COMMENT_ENTRY_KIND, PR_COMMENT_EXTENSION, PR_COMMENT_TOOL, prCommentCall, prCommentNote } from "./pr-comment.ts"; // PR comment (Stage 3.5b)
import { createPrWatch, PR_REPORT_ENTRY_KIND, PR_WATCH_ENTRY_KIND, PR_WATCH_EXTENSION, PR_WATCH_TOOL, prUrlParts, type PrWatchTiming, type SendResult } from "./pr-watch.ts";
import { createQueueMove, type Interrupter, type MoveMode, type MoveResult } from "./queue-move.ts";
import { createQueueHold } from "./queue-hold.ts";
import { HeldDoc } from "./held.ts";
import { readCodingTools } from "./read-images.ts"; // read's images resized and converted (Stage 4.9q, D261)
import { ModelImages } from "./model-images.ts"; // attached images made ready as they upload (Stage 4.6b, D213)
import { SESSION_TAGS_EXTENSION, tagsField } from "./session-tags.ts"; // session tags (Stage 3.8h, D151)
import type { Gh } from "./github.ts";
import type { GhWrite } from "./github-write.ts";
import { ATTACH_ENTRY_KIND, imageLimitsOf, MAX_ATTACHMENTS, sniffImage, UPLOAD_MAX_BYTES, type AttachmentRef, type ImageContent, type ImageMime, type ModelImageInput } from "./upload.ts";
import { Refusal } from "./refusal.ts";
import { NUM_ID } from "./ids.ts";

/**
 * The transcript's entry kind -> item converters (Stage 3.0y, src/features/entry-views.ts): viewItems hands each entry
 * to its kind's converter. A feature registers its kind beside its own code below, with the note codes it emits.
 */
const entryViews = entryViewTable();
/** The kinds the transcript shows (tests: the fixture covers each). */
export const entryViewKinds = (): string[] => entryViews.kinds();
/** Every note code the transcript can emit (tests: each has a `note.<code>` text in every dictionary). */
export const noteCodes = (): string[] => entryViews.noteCodes();

export const context = BACKGROUND_CONTEXT;

// Version stays 1; later fields are optional (absent = 0/false). pi-durable checks the stored version on every read
// (documents.js:78-97): a stored version above the definition throws "has newer version", one below it without a
// migrate throws "requires migration". A bump would therefore need a migrate AND would make an older piayn binary throw
// on every session whose meta was touched since. At equal versions the stored value is returned as-is (no shape check),
// so an older binary reading this home simply ignores archivedAt/deletedAt/titleSet (those sessions reappear there).
// - archivedAt: hidden from the default list (still openable via #id); cleared by a new message.
// - deletedAt: tombstone; getSession 404s, never listed (pi-durable 1.3.0 cannot delete a conversation, see deleteSession).
// - titleSet: the title was set by the user (rename); the first-message title never overwrites it.
// - modelSet: the model (and thinking level) was picked for this session (POST /api/sessions/:id/model); the default
//   model no longer overwrites it on send. Absent (every older session): the session follows the default.
// - ownModel: that pick ({provider, modelId, thinkingLevel}), kept apart from the conversation's model because a
//   --model / PIAYN_MODEL pin is written into the conversation on send; once the pin is gone the session gets its own
//   choice back. Absent with modelSet (sessions picked before this field): the conversation's model is the pick.
// - projectId: the project the session belongs to (projects.ts), fixed at creation (the conversation's cwd is that
//   project's root); every new session stores it. Absent or "default" (sessions of the old default project, before
//   Stage 2.1i): the project marked legacy in projects.json (legacy.ts migrates at startup; AgentOptions.legacyProject).
//   An older binary ignores it and runs such a session in its workspace (GUIDE.md "Projects in the meta; downgrade").
// - worktree: the session's own git worktree (Stage 2.3b, worktrees.ts) {path, branch, source}; the conversation's cwd
//   is then its path (inside the project root). Removed (Remove worktree) or absent: the cwd is the project root.
// - forkedFrom: the session it was forked from (Stage 2.3e, forkSession) {sessionId, entryId}: its history is that
//   session's through entry entryId (0: none of it, a resend of the session's first message, Stage 2.3f). Absent: not
//   a fork.
// - resends: the forks made by POST /resend with a requestId (Stage 2.3f, resendFork) [{requestId, id}], the last
//   RESENDS_KEEP: written in the fork's own commit, so a repeated request finds its fork instead of making another.
// - stoppedTasks: the generation tasks the user stopped (stopSession; the last STOPPED_KEEP), so summarize says
//   "Stopped." only for a Stop that happened. Absent (sessions stopped before Stage 2.2a's fix): those cut-off answers
//   read as cut_off.
// - plan: plan mode (Stage 2.5f, plan.ts) {on: true, at}: while on, the plan_mode section tells the model to plan and
//   beforeTool blocks what would change something. Removed when it goes off (setPlanMode, approvePlan). A fork starts
//   with it off (fork: "initial"; forkSession copies only its own fields).
// - goal: the session's "done when" check (Stage 2.5j, goals.ts) {command, tries, max, at, counted?, checking?}: after
//   each final answer the goal hook runs it (AgentOptions.runGoalCheck). Removed when it passes, after MAX_CHECKS
//   failed checks, by Stop, or by the user (setGoal / clearGoal). A fork starts without one.
// - goalEnd: how the last goal ended (Stage 5.6h, D292, goals.ts GoalEnd {event: met | gave_up, at, tries, max}), written
//   in the commit that removes it; cleared by a new goal, clearGoal (also Stop's) and the person's next message.
// - parent: the session this one works for (src/links.ts SessionLink {sessionId, kind, name}, Stage 3.2h / 3.3f): kind
//   "subagent", one the parent's `subagent` tool made (same project and folder, no worktree of its own; left out of the
//   session list (listSessions, unless `all`); deleting the parent deletes it); kind "team", a member of the parent's
//   agent team (listed; `ended` once its lead was deleted, Stage 3.5v: its row then has no `link`). A link with no known
//   kind reads as a subagent's. Absent: a top-level session.
// - toolset: "read-only" (Stage 3.4v, D112): a subagent its parent spawned with toolset read-only (subagents.ts): the
//   read_only section says so and the read_only tool guard blocks what would change something (plan.ts, plan mode's
//   policy; a script's nested calls too). Set only at the spawn; nothing lifts it. A fork or a resend does not copy it
//   (branchSession copies only its own fields): a branch is a top-level session with every tool. Absent: every tool.
// - pip: PiP's own conversation (Stage 3.3h, src/pip.ts; one per server, its id in data/pip.json): projectId "pip" (no
//   project has it), no folder and no environment, never in the session list (also not with `all`), never code mode.
// - titleTried: when the model-written title (Stage 2.5r, titles.ts; writeTitle in openAgent) looked at the session
//   after its first answer: set once, whether it then asked the model or not, so it never asks twice (also not after a
//   restart that cut the request off). Absent: not looked at yet. A fork copies no meta field but its own (forkSession).
// - mcpGate: the unattended gate (Stage 3.7g, D141; src/mcp/tools.ts) {source, at}: set by a message a person did not
//   send (a webhook, a PR watch report, a schedule, a team message, subagents' reports, PiP; sendMessage's meta commit,
//   before the message is queued; pending: their request ids), opened by a person's message (onPersonMessage notes it,
//   its sendMessage opens the gate once admitted, unless one of the pending messages is still queued). While set, only
//   MCP servers with `unattended` on run (the tool guard mcp_turn; a subagent or team member also follows its parent's).
//   A fork starts without it. Absent: a person's turns.
// - pipRelayed: the session has been sent a message PiP relayed (Stage 3.7v; src/pip.ts isPipRelay: sendPip's, or a
//   schedule whose text starts with "[via PiP] " firing, PiP's or the owner's; set in sendMessage's meta commit once
//   admitted, before its turn; never in a session with meta.parent, whose parent's raw messages could carry the prefix): the pip_relay section
//   says what "[via PiP] " means while the "pip" switch is on. Never cleared; a fork or a resend that keeps history
//   copies it (branchSession: the copied transcript may hold such messages). Absent: no PiP message yet (no section, the prompt bytes stay).
// - tags: the session's tags (Stage 3.8h, D151; src/session-tags.ts normalizeTags: lower case, sorted, at most 10), set
//   by POST /api/sessions/:id/tags (setSessionTags); list rows carry them only while the "session-tags" switch is on
//   (Agent.rowTags). Kept while the switch is off. A fork or a resend copies them (branchSession: the same work's
//   branch stays in a filtered list); a subagent or a team member starts without. Absent: no tags.
// - archify: the user has sent /skill:archify in the session (Stage 3.9h, D170; sendMessage's meta commit, a typed
//   skill command named archify, before its turn): the archify tool runs only then (src/archify-tool.ts). Never
//   cleared; a fork or a resend that keeps history copies it (branchSession, as pipRelayed); a subagent or a team
//   member starts without. Absent: the tool refuses.
// - design: design mode was opened in the session (Stage 4.0a, D189: POST /api/sessions/:id/design/open, from
//   /design-open, a card's or the viewer's "Open in Design"; Stage 4.0e: /skill:design too): the design tool runs only
//   then. Never set on PiP's conversation (markDesignOpened); never cleared; a fork or a resend that keeps history copies
//   it (branchSession, as archify; the design folder itself starts empty, Q2); a subagent or a team member starts without.
// - writes: a subagent its spawn gave writes (Stage 5.6j, D293, src/subagents.ts) {globs (normalizeGlob's, from its
//   folder), root (that folder)}: the "writes" tool guard keeps its write and edit inside them, as a workflow node's
//   (meta.workflow.writes). Never changed; a fork starts without (forkSession copies only its own fields).
export type OwnModel = { provider: string; modelId: string; thinkingLevel?: string };
/**
 * shared: not the session's own but its parent's (a subagent working in its parent's worktree, Stage 3.2h); owner: then
 * the id of the session whose worktree it is (meta.worktree is that one's).
 */
export type SessionWorktree = { path: string; branch: string; source: string; shared?: true; owner?: string };
export type ForkedFrom = { sessionId: string; entryId: number };
export const SessionMeta = defineDoc<{ title: string; createdAt: number; updatedAt: number; archivedAt?: number; deletedAt?: number; titleSet?: boolean; modelSet?: boolean; ownModel?: OwnModel; projectId?: string; stoppedTasks?: number[]; worktree?: SessionWorktree; forkedFrom?: ForkedFrom; resends?: { requestId: string; id: string }[]; plan?: PlanState; goal?: GoalState; goalEnd?: GoalEnd; titleTried?: number; parent?: SessionLink; pip?: true; toolset?: "read-only"; mcpGate?: McpGate; pipRelayed?: true; tags?: string[]; archify?: true; design?: true; progress?: ProgressRow; workflow?: { run: string; node: string; writes?: string[] }; writes?: { globs: string[]; root?: string } }>({
  kind: "piayn.meta",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ title: "", createdAt: 0, updatedAt: 0 }),
});

/**
 * An SSH remote project's prompt side (AgentOptions.projectRemote; src/ssh/remote.ts prompt): its host, the ssh_host
 * section's text, and its project_context / skills sections read on the host (the last text read while it is down).
 */
export type RemotePrompt = {
  hostId: string;
  root?: string;
  section?: () => string | undefined;
  context?: (cwd: string, root: string, top?: string) => Promise<string | undefined>;
  skills?: (cwd: string, root: string, top?: string) => Promise<string | undefined>;
};
/** What the env factory knows about a conversation (meta.projectId is read here; projects.ts resolveFor picks the project). */
/** projectId: a piayn session's project (null: it belongs to none; refused); absent: no piayn meta (a subagent). */
export type EnvTarget = { conversationId: unknown; cwd?: string; projectId?: string | null };
export type AgentOptions = {
  /**
   * The owner's extension switches (Stage 3.1a, src/features/extensions.ts extensionSettings: data/extensions.json).
   * Absent (tests): every switch is at its default (extensionDefaults).
   */
  extensions?: Pick<ExtensionSettings, "isEnabled"> & Partial<Pick<ExtensionSettings, "onChange">>;
  /**
   * Project memory (Stage 3.1b, src/memory.ts): the notes' store. Absent (tests): no remember tool and no memory section.
   */
  memory?: MemoryStore;
  /** The agent proposed a note in a project (the server pushes the sessions' memory state). */
  onMemory?: (projectId: string) => void;
  /** The `subagent` tool and its tasks (Stage 3.2h; the server: on). Absent (tests of a bare agent): neither. */
  subagents?: boolean;
  /**
   * The models linked sessions (subagent spawn, team start) may run on besides their session's own (Stage 3.4r, D111:
   * the owner's list, data/provider.json subagentModels, read on every use) and why one cannot be used now (undefined:
   * it can; the server: modelProblem). Absent (tests of a bare agent): none allowed. src/linked-models.ts picks with it.
   */
  linkedModels?: { allowed: () => readonly string[]; problem: (ref: ModelRef) => Promise<string | undefined> };
  /** A session's subagents changed (Stage 3.2h, subagents.ts: spawned, messaged, stopped, reported): the server pushes its state. */
  onSubagents?: (parentId: string) => void;
  /** A session's workflows changed (Stage 5.2h, src/workflows.ts): the server pushes its state's workflows. */
  onWorkflows?: (parentId: string) => void;
  /** PiP's tools and tasks (Stage 3.3h, src/pip.ts; the server: on, then src/features/pip.ts attaches its part). */
  pip?: boolean;
  /** The owner's standing instructions for PiP (Stage 4.3c, D205, src/pip.ts pipInstructions): $PIAYN_HOME/data/pip.md. */
  pipInstructions?: string;
  /**
   * PR comment (Stage 3.5b, src/pr-comment.ts): the server's gh read runner (PR watch's: the same instance, one budget)
   * and its write runner (src/github-write.ts; tests: fakes). Absent (tests of a bare agent): no pr_comment tool. The
   * server attaches the session folder's remotes and its state pushes (Agent.prComment.attach, src/features/pr-comment.ts).
   */
  prComment?: { gh: Gh; ghWrite: GhWrite };
  /**
   * PR watch (Stage 3.3j, src/pr-watch.ts): the host's read-only gh (src/github.ts createGhRunner; tests: a fake) and
   * shorter waits (tests). Absent (tests of a bare agent): no watch_pr tool and no watch task. The server attaches the
   * session folder's remotes and its state pushes (Agent.prWatch.attach, src/features/pr-watch.ts).
   */
  prWatch?: { gh: Gh; timing?: Partial<PrWatchTiming> };
  /** The `team` tool (Stage 3.3g, teams.ts; the server: on, behind the "teams" switch). Absent (tests of a bare agent): none. */
  teams?: boolean;
  /** A lead's team changed (Stage 3.3g, teams.ts: a member started, a message sent): the server pushes its sessions' state. */
  onTeams?: (leadId: string) => void;
  /**
   * MCP servers (Stage 3.7f, D140; src/mcp/tools.ts): the manager (src/mcp/manager.ts; tests: a fake over the SDK's
   * InMemoryTransport). Each project's servers' tools become that project's extension `piayn-mcp:<projectId>`, which its
   * sessions select (createSession, chooseNext); the `mcp` section, code mode's namespaces and the read-only marks follow.
   * Absent (tests of a bare agent): no MCP.
   */
  mcp?: McpToolSource;
  /** Tests: how long a burst of MCP changes waits before the project extensions are rebuilt (default 2 s). */
  mcpSyncMs?: number;
  /** Tests without envFor: the folder every conversation runs in when it has no cwd of its own. */
  workspace?: string;
  /**
   * The project holding the sessions of the old default project (those without a stored projectId, or "default"):
   * projects.ts ProjectStore.legacyId, set by legacy.ts at startup. Read on every use; absent: such sessions belong to
   * no project.
   */
  legacyProject?: () => string | undefined;
  /**
   * A project's default model (projects.ts Project.defaultModel; Stage 2.4d), read on every use: sessions of the project
   * that follow the default use it instead of the global default (pickModel). Absent: no project has one.
   */
  projectModel?: (projectId: string) => OwnModel | null | undefined;
  /** A project's folder (projects.ts Project.path; Stage 3.8f: a team member's cwd stays inside it). Absent: the lead's folder. */
  projectPath?: (projectId: string) => string | undefined;
  /**
   * A project's backend (Stage 5.2g, D276, src/backend.ts): where workflows write their nodes' handoff files
   * (src/workflows.ts). Absent (tests of a bare agent): no files are written.
   */
  projectBackend?: (projectId: string) => import("./backend.ts").ProjectBackend | undefined;
  /** How a team start's cwd is checked in a project's folder (Stage 3.9b3, src/teams.ts FolderIo: the project's backend). */
  projectIo?: (projectId: string) => import("./teams.ts").FolderIo | undefined;
  /**
   * Whether a project's tools run without the sandbox now (Stage 4.7c, D220, src/host-mode.ts): its sessions' preamble
   * says so instead of the sandbox's words. Absent: never.
   */
  projectHostMode?: (projectId: string) => boolean;
  /**
   * An SSH remote project's prompt side (Stage 3.9e, D165; undefined: a local project). Whether a session is remote is
   * decided from its project, never from its env (review I1): the project_context and skills sections of a remote
   * project never read this machine's folder of the same path.
   */
  projectRemote?: (projectId: string) => RemotePrompt | undefined;
  /** The env factory waits for it before building any environment (the server: the startup migration, legacy.ts). */
  ready?: Promise<unknown>;
  dbPath: string; shellPath?: string; log: (...a: unknown[]) => void;
  /**
   * The read tool's image processor (Stage 4.9q, D261, src/read-images.ts readCodingTools): absent, Photon's when it is
   * installed; tests may give one (still bounded) or false (none: read refuses images over the model's limits and BMP).
   */
  readImages?: ImageProcessor | false;
  /**
   * Builds the tools' environment for one conversation (the server: its project's sandbox, checked on every call;
   * throws when the project is unavailable, which ends that tool call with a clean error). Without it (tests), every
   * conversation runs in its cwd (else `workspace`) with `shellPath` / `fs`.
   */
  envFor?: (t: EnvTarget) => unknown | Promise<unknown>;
  /**
   * Estimated prices (Stage 3.4f, src/prices.ts PriceBook): a response of a model whose catalog price is all zero is
   * priced at request time (src/models.ts pricingModels). Absent (tests of a bare agent): catalog prices only.
   */
  modelPrices?: PriceSource;
  /**
   * Waiting out provider limits (Stage 3.9u, D179, src/limit-gate.ts): every request of a run goes through the gate
   * (outermost), which turns a limit it waits for into a durable deferred wait. Absent (tests of a bare agent): none.
   */
  limits?: LimitGate;
  /** The provider page's store: owns the "cliproxyapi" provider in the live registry and picks the model (hot reload). */
  provider?: ProviderStore;
  /** Without a provider store: a fixed model id (tests). */
  modelId?: string;
  fs?: SandboxFs; spillDir?: string; stub?: boolean; netNote?: string;
  /** `piayn serve --thinking` / PIAYN_THINKING (default "off"); see THINKING_LEVELS. */
  thinkingLevel?: ThinkingLevel;
  /** Built-in providers' credentials (data/credentials.json); default: in memory (tests). */
  credentials?: CredentialStore;
  /** PIAYN_STUB_PROVIDERS=1: add registry.ts createStubProviders (stub-key, stub-oauth, ...; no network). */
  stubProviders?: boolean;
  /**
   * The code mode setting (codemode.ts CODE_MODES). Default: the provider store's (data/provider.json, --code-mode),
   * else "off". Tests pass a value or a getter.
   */
  codeMode?: CodeMode | (() => CodeMode);
  /** Code mode sandbox limits (tests): worker cap, per-run timeout. */
  codemode?: { maxWorkers?: number; timeoutMs?: number; maxNestedCalls?: number };
  /**
   * pi-durable's compaction settings, read at each use (Stage 3.9x, D182: src/compaction.ts compactionReader of
   * data/compaction.json, general values and per-model modelOverrides). Absent (tests): pi-durable's defaults.
   */
  compaction?: () => CompactionSettings;
  /** Tests only: extensions installed after piayn's and before code mode (fake tools scripts can call). */
  extraExtensions?: Extension[];
  /** Prompt templates and skills (prompts.ts, Stage 2.5e): the project's skills go into the skills section. Absent: none. */
  commands?: CommandSources;
  /**
   * The session's Archify folder on the server and its own sandbox (Stage 3.9m, src/features/archify.ts jail), for the
   * archify tool (Stage 3.8r: the tool alone knows it; no prompt section names it, D158). Absent (tests): no tool.
   */
  /** After an archify call delivered its HTML (Stage 4.0d, D189): design mode keeps it as a version (src/features/design.ts designArchifyDelivered). */
  archifyDelivered?: ArchifyToolDeps["onDelivered"];
  archifyJail?: ArchifyToolDeps["jail"];
  /**
   * The Ask cards' board (Stage 4.1d, D192, src/ask.ts): the ask tool while the "ask" switch is on (a subagent or a
   * team member never gets it). Absent (tests of a bare agent): no tool.
   */
  ask?: AskBoard;
  /**
   * Design mode's store and self-check (Stage 4.0e, src/design/tool.ts), for the design tool while the "design" switch
   * is on (it runs only in a session with meta.design). Absent (tests): no tool.
   */
  design?: Omit<DesignToolDeps, "opened">;
  /**
   * Background tasks (Stage 3.9v, D180, src/features/background.ts): the background tool while the "background" switch
   * is on. Absent (tests of a bare agent): no tool.
   */
  background?: BackgroundToolDeps;
  /**
   * The projects' language servers (Stage 3.9p, D176, src/lsp/): the lsp and lsp_rename tools while the lsp switch is
   * on, and the errors a write / edit added appended to its result. Absent (tests): neither.
   */
  lsp?: LspToolDeps;
  /**
   * A project's agent definitions, its own then the global ones it does not shadow (Stage 3.9l, D174,
   * src/agent-defs.ts AgentDefs.effective): the agent_defs section names them, subagent spawn / team start take
   * `agent`. Absent (tests of a bare agent): none.
   */
  agentDefs?: (projectId: string) => Promise<import("./agent-defs.ts").FoundDef[]>;
  /**
   * Runs a session's goal check (Stage 2.5j, goals.ts; the server: project-sandbox.ts run() in the session's project and
   * folder): `output` is stdout and stderr together, RAW (the hook exec-masks it), at most its end; `code` null when it
   * was killed (timeout, `signal`). Absent: goals are never checked (a goal can still be set).
   */
  runGoalCheck?: (t: { conversationId: string; projectId?: string | null; cwd?: string }, command: string, o: { signal: AbortSignal; timeoutMs: number }) => Promise<{ code: number | null; output: string; timedOut: boolean }>;
  /** How long a goal check may run (default goals.ts CHECK_TIMEOUT_MS; tests shorten it). */
  goalTimeoutMs?: number;
  /** Called after the goal hook changed a session's goal (the server pushes the new state to its open streams). */
  onGoal?: (conversationId: string) => void;
  /** The harness clock (pi-durable HarnessOptions.now; default Date.now): schedules sleep on it. Tests move it ahead. */
  now?: () => number;
  /** How often a sleeping schedule looks at itself again (default schedules.ts SCHEDULE_TICK_MS; tests shorten it). */
  scheduleTickMs?: number;
  /**
   * Stop session `id`'s run `only` as POST /abort does (Stage 3.8c: a queued message's Interrupt, src/queue-move.ts;
   * the server's stopRun: the stop recorded for its open views, the goal loop ended). Absent (tests): stopSession.
   */
  stopRun?: (conv: any, id: string, only: number) => Promise<unknown>;
  /** Called after a schedule task changed a session's schedules (sent, moved on, ended): the server pushes the new state. */
  onSchedule?: (conversationId: string) => void;
  /**
   * Called when a model request made through the agent's models ended (models.ts observingModels: run steps, compaction
   * summaries): the server marks a provider whose sign-in could not be renewed (Stage 2.5l, ProviderDirectory.runFailed).
   * The error text is masked.
   */
  onModelResult?: (r: ModelResult) => void;
  /**
   * Model-written session titles (Stage 2.5r, titles.ts): read after each final answer. Default: the provider store's
   * setting (data/provider.json autoTitles), else off. Tests pass a getter.
   */
  autoTitles?: () => boolean;
  /** Called after the model's title replaced a session's first-message title (the server pushes `event: title`). */
  onTitle?: (conversationId: string, title: string) => void;
  /** (Stage 5.2d, D274) A session's plan progress changed (src/progress.ts): its row's numbers now (undefined: none). */
  onProgress?: (conversationId: string, row: ProgressRow | undefined) => void;
};
/**
 * Thinking levels `piayn serve --thinking` accepts (pi-ai's list). "off" sends no reasoning option at all. The level a
 * request uses is clampThinkingLevel(model, level): the nearest level the model supports.
 */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
/**
 * The preamble's third line (Stage 4.9o, D259; after pi-pocket (MIT) 66821341, its words): work is checked before the
 * agent calls it done, and what was not checked is said. The same bytes for every project kind (local, SSH, host mode),
 * so subagents and team members get it too; PiP has its own section.
 */
export const DONE_CHECK = "Before you say work is done, check it: run its tests, build, or app, and read the result. Say plainly what you did not check; never claim a check you did not run.";

/**
 * pi-durable's host settings (openAgent): a function, read at each use (Stage 3.9x, D182), so an edit of
 * data/compaction.json applies to the next generation and compaction. One tool at a time (toolExecution sequential): no
 * tool can race another tool's path check (and the file helper serializes I/O anyway); a script's nested calls ignore
 * this, the read/write lock (lockedTool) keeps them from racing. `extensions`: the default selection.
 * (Stage 5.3e) `compaction` is a getter, not a value made at each call: pi-durable calls the settings on every commit and
 * document touch for documentRetentionMs and progress.persistWithinMs alone, and reads compaction only where it resolves
 * every setting (a generation, a compaction, the scheduler's retention) — the reader (a stat of the file, each model's
 * reserve) runs there only. Not spread or copied here: a spread runs the getter.
 */
export function durableSettings(extensions: unknown, compaction?: () => CompactionSettings): () => Record<string, unknown> {
  return () => {
    const s: Record<string, unknown> = { toolExecution: "sequential", extensions };
    if (compaction) Object.defineProperty(s, "compaction", { get: compaction, enumerable: true, configurable: true });
    return s;
  };
}

export async function openAgent(opts: AgentOptions) {
  // Every model output is masked before pi-durable stores it (see maskingModels in models.ts).
  // The registry (registry.ts buildRegistry) holds pi-ai's built-in providers over the credential store; the provider
  // store sets (and later swaps) the "cliproxyapi" provider in it; the stub (PIAYN_STUB=1) adds "piayn-stub". pi-durable
  // looks models up on every request, so a swap or a new sign-in applies to the next request; a running one keeps its
  // provider.
  const store = opts.credentials ?? new InMemoryCredentialStore();
  const base = buildRegistry({ store, log: opts.log, extraProviders: opts.stubProviders ? createStubProviders() : undefined });
  // timingModels (Stage 2.5o) inside the masking: TTFT and tokens/s of the provider's own stream, stamped on the answer
  // pricingModels (Stage 3.4f) between them: a zero-cost model's response priced from opts.modelPrices before it is stored
  const masked = opts.stub ? stubThinkingOn(maskingModels(pricingModels(timingModels(createStubModels(base)), opts.modelPrices))) : maskingModels(pricingModels(timingModels(base), opts.modelPrices));
  // prompt cache warming (Stage 3.9w, D181, src/cache-keeper.ts): around the masked models (a refresh is masked, priced
  // and timed as a request), inside observingModels (a refresh is no run's request); its hook maps provider sessions
  const cacheKeeper = createAgentCacheKeeper({ harness: () => harnessRef, enabled: () => (opts.extensions ?? extensionDefaults).isEnabled(CACHE_KEEPER_EXTENSION), prices: opts.modelPrices, log: opts.log });
  const kept = cacheKeeper.keeper.wrap(masked);
  // how each model request ended (Stage 2.5l): the server checks a provider whose sign-in a failed request could not renew
  const observed = opts.onModelResult ? observingModels(kept, opts.onModelResult) : kept;
  // a run's request that meets a provider limit waits for it (Stage 3.9u): outermost, so the request it sends again is the whole chain
  const models = opts.limits ? opts.limits.wrap(observed) : observed;
  if (opts.provider) opts.provider.attach(base as any);
  const STUB_REF: ModelRef = { provider: STUB_PROVIDER, modelId: "stub" };
  /**
   * The default model for the next message (--model, the saved default, the CLIProxyAPI choice), or undefined when no
   * provider is configured. The stub model is the stub's fallback.
   */
  const modelRef = (): ModelRef | undefined => (opts.provider ? opts.provider.modelRef() : opts.modelId && !opts.stub ? { provider: PROVIDER_ID, modelId: opts.modelId } : undefined) ?? (opts.stub ? STUB_REF : undefined);
  const thinkingLevel = opts.thinkingLevel ?? ("off" as ThinkingLevel);
  // (Stage 4.9b, D247) with a reader, each model the registry knows gets room for its summary unless the owner set a reserve
  // (Stage 5.3e) the models listed again only when the registry changed (registry.ts modelsGeneration)
  const compactionRead = opts.compaction ? reservingReader(opts.compaction, () => base.getModels(), () => modelsGeneration(base)) : undefined;
  /** The compaction settings now (Stage 3.9x, D182; src/compaction.ts): {} without a reader (pi-durable's defaults). */
  const compactionNow = (): CompactionSettings => { try { return compactionRead?.() ?? {}; } catch { return {}; } };
  /** The level a request to `ref` uses for the wanted level: clampThinkingLevel (as given for an unknown model). */
  const clampThinking = (ref: ModelRef | undefined, level: string): string => {
    if (!ref) return level;
    try { return resolveThinking(base, ref, level) ?? level; } catch { return level; }
  };
  /** The default's thinking level for `ref`: the saved default's level, else --thinking; clamped. */
  const defaultThinking = (ref: ModelRef | undefined): string => opts.provider ? opts.provider.thinkingFor(ref) : clampThinking(ref, thinkingLevel);
  const pinnedRef = (): ModelRef | undefined => opts.provider?.pinnedRef();
  /**
   * The project's default model when the registry has it now. One the registry does not know (a CLIProxyAPI list
   * without it, an unknown provider) is skipped and the global default applies: the rule of the saved global default
   * (provider.ts savedRef), which then falls back to the automatic choice. A known model whose provider is signed out
   * stays chosen, and the send gate refuses it with its code (sessionModelInfo), as for the global default.
   */
  const projectRef = (projectId: string | undefined): OwnModel | undefined => {
    const d = projectId ? opts.projectModel?.(projectId) : undefined;
    if (!d) return undefined;
    try { return base.getModel(d.provider, d.modelId) ? d : undefined; } catch { return undefined; }
  };
  /**
   * The default for a session of `projectId` that follows it: --model > the project's default (its level, else the
   * default's level for that model) > the global default (modelRef). {} when nothing is configured.
   */
  const defaultFor = (projectId?: string): { model?: ModelRef; thinkingLevel?: string; source?: "pin" | "project" | "global" } => {
    const pin = pinnedRef();
    if (pin) return { model: pin, thinkingLevel: defaultThinking(pin), source: "pin" };
    const pd = projectRef(projectId);
    if (pd) {
      const ref = { provider: pd.provider, modelId: pd.modelId };
      return { model: ref, thinkingLevel: pd.thinkingLevel ? clampThinking(ref, pd.thinkingLevel) : defaultThinking(ref), source: "project" };
    }
    const ref = modelRef();
    return ref ? { model: ref, thinkingLevel: defaultThinking(ref), source: "global" } : {};
  };
  const registry = createRegistry();
  // read, write, edit, bash; read prepares images (resize, BMP to PNG) with Photon (Stage 4.9q, D261, src/read-images.ts)
  const codingTools = readCodingTools({ images: opts.readImages, log: (l) => opts.log(l) });
  registry.install(codingTools);
  // Code mode (codemode.ts): one sandbox per process; its extension is installed last but NOT in the default selection
  // (settings.extensions below), so a session runs without it until a send applies "on" / "only" (selectionChange).
  // (namespaces: the MCP servers' tool groups for scripts, Stage 3.7f; read at each section render and script start)
  let mcpTools: McpTools | undefined;
  const codemode = createCodemodeRuntime({ ...opts.codemode, log: opts.log, namespaces: () => mcpTools?.namespaces() ?? [] });
  const maxNested = opts.codemode?.maxNestedCalls ?? MAX_NESTED_CALLS;
  const ct = new Map<string, any>(codingTools.tools!.map((t: any) => [t.name, t]));
  const contextFiles = createContextFiles();
  // the extension switches (Stage 3.1a, Settings > Extensions); none given (tests): every switch at its default
  const ext = opts.extensions ?? extensionDefaults;
  // ---- the system prompt's sections (Stage 3.0x, src/features/sections.ts) ----
  // One table, built into the piayn extension below (the one durable extension): a feature registers its section next
  // to its own block with an explicit order (the orders are listed in features/sections.ts), instead of editing a list.
  const prompt = sectionTable();
  // ---- beforeTool's guards (Stage 3.4u, src/features/tool-guards.ts): a feature registers next to its block ----
  const toolGuards = toolGuardTable();
  /** The session's meta for a section (pi-durable's section input; a subagent without piayn meta: undefined). */
  const sectionMeta = (input: any): Promise<any> => input?.read?.snapshot?.(SessionMeta, input.conversationId, context).catch(() => undefined);
  /**
   * The session's SSH remote project, or undefined (Stage 3.9e): from its project (meta.projectId), never only from the
   * env (review I1: an env that could not be built must not turn a remote session into a read of this machine's folder
   * of the same path); an env that says it is remote counts too.
   */
  const remoteOf = async (input: any): Promise<RemotePrompt | undefined> => {
    const m: any = opts.projectRemote ? await sectionMeta(input) : undefined;
    const pid = m?.createdAt ? projectOf(m, opts.legacyProject?.()) : "";
    const r = pid ? opts.projectRemote?.(pid) : undefined;
    if (r) return r;
    const e = input?.env?.piaynRemote;
    return e && typeof e.hostId === "string" ? { hostId: e.hostId } : undefined;
  };
  /** A host-mode project's session (Stage 4.7c): its project's mode now, else its env's word (a session without meta). */
  const hostModeOf = async (input: any): Promise<boolean> => {
    const m: any = opts.projectHostMode ? await sectionMeta(input) : undefined;
    const pid = m?.createdAt ? projectOf(m, opts.legacyProject?.()) : "";
    if (pid) return opts.projectHostMode!(pid);
    return input?.env?.piaynHostMode === true;
  };
  /** Where a remote session's prompt files are looked for: its env's folders (the remote env), else its project's root. */
  const remoteWhere = (input: any, r: RemotePrompt): { cwd: string; root: string; top?: string } | undefined => {
    const env = input?.env;
    if (env?.piaynRemote && typeof env.cwd === "string" && typeof env.piaynRoot === "string") {
      const top = env.piaynContextRoot;
      return { cwd: env.cwd, root: env.piaynRoot, ...(typeof top === "string" && top !== env.piaynRoot ? { top } : {}) };
    }
    if (!r.root) return undefined;
    const cwd = typeof input?.agent?.cwd === "string" ? input.agent.cwd : r.root;
    return { cwd, root: r.root };
  };
  // An SSH remote project's host (Stage 3.9e2, §7.6, order 79): where its tools run (the host's name and stored
  // platform only: the same text for every session of the project, D158); a local project has none
  prompt.register("ssh_host", { order: 79, render: async (input: any) => (await remoteOf(input))?.section?.() });
  // (Stage 4.9o, D259) the third line of each kind's preamble below is DONE_CHECK; (Stage 5.3i, D281) the codemode line
  // says where a script's calls run, not their names: the codemode section names the tools scripts call
  prompt.register("preamble", {
    order: 0,
    tag: false,
    render: async (input: any) => {
      const cm = (input?.agent?.extensions ?? []).some((e: any) => e?.name === "codemode");
      // ("only": the codemode section's first line says the tools scripts call are not offered, Stage 4.7o, D227)
      // an SSH remote project (Stage 3.9e2, §7.3): its own words (no sandbox there; the ssh_host section says where);
      // a local project's bytes are the ones below, unchanged
      if (await remoteOf(input)) {
        return [
          "You are piayn, a concise coding agent. Work in the project directory (the cwd section) on the SSH host the ssh_host section names.",
          "bash runs on that host as its user account. Never rerun a command that was interrupted unless asked.",
          DONE_CHECK,
          ...(cm ? [
            `Prefer one codemode script that batches independent tool calls (\`await Promise.allSettled([...])\`) over many single calls; its calls run on that host. In codemode scripts check \`exitCode\` of \`tools.bash\`.`,
          ] : []),
        ].join("\n");
      }
      // a host-mode project (Stage 4.7c, D220): no sandbox, so not the sandbox's words (decided from the session's
      // project, as the remote case; a local project's bytes below stay unchanged)
      if (await hostModeOf(input)) {
        return [
          "You are piayn, a concise coding agent. Work in the project directory (the cwd section).",
          "This project runs without a sandbox: bash and the file tools act on this computer as its user (the user's HOME, the network, paths outside the project too). Change nothing outside the project unless asked. Never rerun a command that was interrupted unless asked.",
          DONE_CHECK,
          ...(cm ? [
            `Prefer one codemode script that batches independent tool calls (\`await Promise.allSettled([...])\`) over many single calls; its calls run on this computer too. In codemode scripts check \`exitCode\` of \`tools.bash\`.`,
          ] : []),
        ].join("\n");
      }
      return [
        "You are piayn, a concise coding agent. Work in the project directory (the cwd section); tools cannot reach files outside it.",
        "bash runs in a sandbox with no network credentials. Never rerun a command that was interrupted unless asked.",
        DONE_CHECK,
        ...(cm ? [
          `Prefer one codemode script that batches independent tool calls (\`await Promise.allSettled([...])\`) over many single calls; its calls run in the same sandbox. In codemode scripts check \`exitCode\` of \`tools.bash\`.`,
        ] : []),
        opts.netNote ?? "",
      ].join("\n");
    },
  });
  // The project's AGENTS.md / CLAUDE.md files (context-files.ts), from the cwd up to the project root (env.piaynRoot,
  // sandbox.ts), read on the host and masked; cached on mtime so the text is the same between turns. None: no section.
  // Its switch: "context-files" in Settings > Extensions (registered in context-files.ts, default on).
  prompt.register("project_context", {
    order: 10,
    render: async (input: any) => {
      // Settings > Extensions (Stage 3.1a): switched off, the section is left out (a prompt patch removes it)
      if (!ext.isEnabled(CONTEXT_FILES_EXTENSION, String(input?.conversationId ?? ""))) return undefined;
      // an SSH remote project (Stage 3.9e2, §7.5): its host's files, never this machine's folder of the same path
      const remote = await remoteOf(input);
      if (remote) { const w = remoteWhere(input, remote); return w && remote.context ? remote.context(w.cwd, w.root, w.top) : undefined; }
      const cwd = String(input?.env?.cwd ?? input?.agent?.cwd ?? opts.workspace ?? "");
      if (!cwd) return undefined;
      // piaynContextRoot: a worktree session's top folder (the walk stops there; the root's file fills in for it)
      const root = String(input?.env?.piaynRoot ?? cwd), top = input?.env?.piaynContextRoot;
      try { return contextFiles(cwd, root, typeof top === "string" && top !== root ? top : undefined); } catch (e: any) {
        opts.log(`project context files for ${cwd}: ${maskAll(String(e?.message ?? e))}`);
        return undefined;
      }
    },
  });
  // Plan mode (Stage 2.5f, plan.ts PLANNING): present while the session's meta.plan is on; turning it off removes the
  // section (a prompt patch), so the next request knows it may change things again.
  prompt.register("plan_mode", {
    order: 20,
    render: async (input: any) => {
      const meta: any = await sectionMeta(input);
      return meta?.plan?.on === true ? PLANNING : undefined;
    },
  });
  // ... and beforeTool blocks what would change something (plan.ts; a script's nested calls too) while it is on
  toolGuards.register("plan", { order: 30, reason: "plan mode", check: (call, meta) => meta?.plan?.on === true ? blockedInPlanMode(String(call?.name), call?.arguments ?? {}, meta) : undefined });
  // A read-only session (Stage 3.4v, D112: a subagent spawned with toolset read-only, meta.toolset): plan mode's policy
  // in its own words (plan.ts: the section text and the block text), always on: no approval lifts it, a fork drops it
  prompt.register("read_only", { order: 23, render: async (input: any) => (await sectionMeta(input))?.toolset === "read-only" ? READ_ONLY : undefined });
  toolGuards.register("read_only", { order: 33, reason: "read-only", check: (call, meta) => meta?.toolset === "read-only" ? blockedReadOnly(String(call?.name), call?.arguments ?? {}, meta) : undefined });
  // A workflow node (Stage 5.2i, D276, src/workflows.ts): its write and edit calls stay inside its writes (a bash command is not checked)
  // (Stage 5.6j, D293: a workflow node's writes and, since, a subagent's its spawn named: one guard)
  toolGuards.register("writes", { order: 43, reason: "writes", check: (call, meta) => meta?.workflow || meta?.writes ? blockedWrite(String(call?.name), call?.arguments ?? {}, meta) : undefined });
  // The project's skills (prompts.ts formatSkills, Stage 2.5e: .pi/skills and .agents/skills from the cwd up to the
  // project root; a worktree session: up to its top, as project_context), by name, description and path, for the
  // model to read when a task matches; cached on mtime like project_context. The global ones ($PIAYN_HOME/skills)
  // are outside the tools' reach: /skill:name only.
  prompt.register("skills", {
    order: 90,
    render: async (input: any) => {
      const cwd = String(input?.env?.cwd ?? input?.agent?.cwd ?? opts.workspace ?? "");
      if (!cwd || !opts.commands) return undefined;
      // an SSH remote project (Stage 3.9e2, §7.5): its host's skills, then this server's (built-in and global; Stage 3.9m: Archify too)
      const remote = await remoteOf(input);
      if (remote) { const w = remoteWhere(input, remote); return w && remote.skills ? remote.skills(w.cwd, w.root, w.top) : undefined; }
      const root = String(input?.env?.piaynRoot ?? cwd), top = input?.env?.piaynContextRoot;
      try { return opts.commands.skillsSection(cwd, root, typeof top === "string" && top !== root ? top : undefined); } catch (e: any) {
        opts.log(`skills for ${cwd}: ${maskAll(String(e?.message ?? e))}`);
        return undefined;
      }
    },
  });
  // the folder the tools actually run in (the env built for this request: the session's project), not the stored
  // conversation cwd, which may name a folder the session is no longer bound to
  prompt.register("cwd", { order: 100, render: (input: any) => String(input?.env?.cwd ?? input?.agent?.cwd ?? opts.workspace ?? "") });
  // ---- "done when" goals (Stage 2.5j, goals.ts; adapted from pi-pocket (MIT) extensions/goals.ts onYield) ----
  // The harness is opened below (the extension must exist first); the hook only runs once it is.
  let harnessRef: any;
  /** The goal checks running now, by session: Stop (cancelGoalCheck) kills one at once. */
  const goalChecks = new Map<string, AbortController>();
  const goalTimeout = opts.goalTimeoutMs ?? CHECK_TIMEOUT_MS;
  // the server is shutting down (closeGoals): a check its sandbox stop killed is no result
  let goalsClosing = false;
  class GoalShutdownCut extends Error {}
  /**
   * A check killed by the shutdown: wait (at most 10 s) until the harness closing aborts the hook, then throw. A phase
   * that throws while the harness closes leaves its task as it was (pi-durable scheduler #run), so after the restart the
   * hook runs again and finds the started memo: the check is cut off, not run again, and not counted as a failure.
   */
  const shutdownCut = async (signal: AbortSignal | undefined): Promise<never> => {
    if (signal && !signal.aborted) await new Promise<void>((r) => { const t = setTimeout(r, 10_000); signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); });
    throw new GoalShutdownCut("goal check cut off by the server's shutdown");
  };
  /** Change a session's goal in one commit (not under the session lock: the hook runs inside a run, which a locked action may be waiting for). */
  const goalCommit = async <T>(id: string, change: (m: any) => T): Promise<T | undefined> => {
    const conv = await harnessRef.conversation(id as any, context).catch(() => undefined);
    if (!conv) return undefined;
    return conv.commit(async (tx: any) => {
      const m = await tx.doc(SessionMeta, conv.id);
      if (!m.createdAt || m.deletedAt) return undefined;
      return change(m);
    }, context);
  };
  /** One check, run (or, after a restart that cut one off, not run again). undefined: Stop cancelled it. */
  const runGoal = async (id: string, meta: any, command: string, signal: AbortSignal | undefined): Promise<GoalCheck | undefined> => {
    const ac = new AbortController();
    const abort = () => ac.abort();
    signal?.addEventListener("abort", abort);
    goalChecks.get(id)?.abort();
    goalChecks.set(id, ac);
    const started = Date.now();
    await goalCommit(id, (m) => { if (m.goal?.command === command) m.goal.checking = started; });
    opts.onGoal?.(id);
    try {
      if (signal?.aborted) return undefined;
      if (goalsClosing) return await shutdownCut(signal);
      const r = await opts.runGoalCheck!({ conversationId: id, projectId: meta?.createdAt ? projectOf(meta, opts.legacyProject?.()) || null : undefined, cwd: meta?.worktree?.path }, command, { signal: ac.signal, timeoutMs: goalTimeout });
      if (goalsClosing) return await shutdownCut(signal);
      if (ac.signal.aborted) return undefined;
      const why = r.timedOut ? `It did not finish within ${goalTimeout >= 60_000 ? `${Math.round(goalTimeout / 60_000)} minute(s)` : `${Math.round(goalTimeout / 1000)} second(s)`}.` : "";
      return { command, passed: r.code === 0, code: r.code ?? -1, tail: checkTail(r.output, why) };
    } catch (e: any) {
      // shutdownCut's throw (above) must reach the harness: its wait ends with the hook's abort, which also aborted ac
      if (e instanceof GoalShutdownCut) throw e;
      if (goalsClosing) return await shutdownCut(signal);
      if (ac.signal.aborted) return undefined;
      return { command, passed: false, code: -1, tail: checkTail("", `The check could not run: ${maskExec(String(e?.message ?? e)).slice(0, 300)}`) };
    } finally {
      signal?.removeEventListener("abort", abort);
      if (goalChecks.get(id) === ac) goalChecks.delete(id);
      await goalCommit(id, (m) => { if (m.goal?.checking === started) delete m.goal.checking; }).catch(() => {});
      opts.onGoal?.(id);
    }
  };
  /**
   * After a final answer: run the goal's check and say how it went. Counted once per answer (the generation task):
   * a restart that runs the hook again finds the check in the task's memo; one cut off by the restart (the started
   * memo without a result) is not run again. Plan mode skips it (the agent only proposes; the check waits until the
   * plan is approved). Returns the next user message while the check fails and checks are left.
   */
  const goalYield = async (_answer: any, api: any, hookCtx: any): Promise<{ continue: { type: "text"; text: string }[] } | undefined> => {
    if (!opts.runGoalCheck || !harnessRef) return undefined;
    const id = String(api.conversationId);
    const meta: any = await api.snapshot(SessionMeta, api.conversationId, context).catch(() => undefined);
    const goal: GoalState | undefined = meta?.goal;
    if (!meta?.createdAt || meta.deletedAt || !goal?.command || meta.plan?.on === true) return undefined;
    let check = await api.memo(GOAL_CHECK_MEMO, hookCtx) as GoalCheck | undefined;
    if (check === undefined) {
      const started = (await api.memo(GOAL_STARTED_MEMO, hookCtx)) === true;
      if (!started) await api.memo(GOAL_STARTED_MEMO, true, hookCtx);
      const ran = started ? { command: goal.command, passed: false, code: -1, tail: CUT_OFF_TAIL, cutOff: true as const } : await runGoal(id, meta, goal.command, hookCtx?.abortSignal);
      if (!ran) return undefined; // stopped: nothing counted, no next message
      check = await api.memo(GOAL_CHECK_MEMO, ran, hookCtx) as GoalCheck;
    }
    // count it (once per answer) and see where the goal stands; a goal dropped or replaced meanwhile is left alone
    const task = String(api.taskId);
    const now = await goalCommit(id, (m) => {
      const g: GoalState | undefined = m.goal;
      if (!g || g.command !== check!.command) return undefined;
      delete g.checking; // (also one a restart left behind)
      const fresh = !(g.counted ?? []).includes(task);
      if (fresh) {
        g.counted = [...(g.counted ?? []), task].slice(-COUNTED);
        g.tries = (Number(g.tries) || 0) + 1;
      }
      const tries = g.tries, max = Number(g.max) || MAX_CHECKS;
      const event: GoalEvent | undefined = check!.passed ? "met" : tries >= max ? "gave_up" : undefined;
      // (Stage 5.6h, D292) how it ended stays, for the work chip, until the person's next message
      if (event) { delete m.goal; m.goalEnd = { event: event as GoalEnd["event"], at: Date.now(), tries, max }; }
      return { fresh, tries, max, event };
    }).catch(() => undefined);
    opts.onGoal?.(id);
    if (!now) return undefined;
    if (now.event) {
      // the note, after the answer: a write with a model message waits for the run's final boundary (pi-durable inbox)
      if (now.fresh) {
        const text = goalEntryText(now.event, check.command, now.tries, now.max, check.code);
        const conv = await harnessRef.conversation(api.conversationId, context).catch(() => undefined);
        await conv?.submit({ type: "write", entry: { kind: GOAL_ENTRY_KIND, data: { event: now.event, command: maskExec(check.command), tries: now.tries, max: now.max, code: check.code, ...(now.event === "gave_up" && check.tail ? { tail: check.tail } : {}), at: Date.now() }, model: [{ role: "user", content: [{ type: "text", text }], timestamp: Date.now() }] } }, context).catch((e: any) => opts.log(`session ${id}: goal note not written: ${maskAll(String(e?.message ?? e))}`));
        opts.log(`session ${id} goal ${now.event === "met" ? "met" : "given up"} after ${now.tries} check(s)`);
      }
      return undefined;
    }
    if (now.fresh) opts.log(`session ${id} goal check ${now.tries} of ${now.max} failed (exit code ${check.code})`);
    // as content parts: a typed pi.user message is plain text (sendMessage), so the transcript can tell them apart (viewItems)
    return { continue: [{ type: "text", text: goalContinue(check, now.tries, now.max) }] };
  };
  // (Stage 5.6h, D292) a person's next message clears how the last goal ended (as a finished progress list): one read,
  // a commit only when there is one
  onPersonMessage(async (cid) => {
    if (!harnessRef || goalsClosing) return;
    const meta: any = await harnessRef.snapshot(SessionMeta, Number(cid) as any, context).catch(() => undefined); // (the hook's id is a string)
    if (!meta?.goalEnd) return;
    const cleared = await goalCommit(String(cid), (m) => { if (!m.goalEnd) return false; delete m.goalEnd; return true; }).catch(() => false);
    if (cleared) opts.onGoal?.(String(cid));
  });
  // The session's goal (Stage 2.5j, goals.ts goalSection): present while it has one, so the model knows its answers
  // are checked; clearing it removes the section (a prompt patch).
  prompt.register("goal", {
    order: 30,
    render: async (input: any) => {
      const meta: any = await sectionMeta(input);
      return meta?.goal?.command ? goalSection({ command: meta.goal.command, max: Number(meta.goal.max) || MAX_CHECKS }) : undefined;
    },
  });
  // ---- model-written titles (Stage 2.5r, titles.ts; adapted from pi-pocket (MIT) src/server/titles.ts writeTitle) ----
  // After a final answer (the generation hook, beside the goal's): a session whose title is still its first message's
  // (not renamed, not a fork's) and was never looked at gets one request to its own model, NOT awaited by the hook (the
  // run ends as usual; the request goes on beside it). Only the session's first answer counts: while the setting is off
  // nothing is looked at; the first answer after it is turned on marks the session and asks nothing when that answer is
  // not the session's first. The hook runs BEFORE pi-durable stores the answer (generation.js answer(): onYield, then
  // the commit; a goal check can hold it for seconds), so the job gets the yielded answer too (firstExchange's pending).
  const autoTitles = (): boolean => (opts.autoTitles ? opts.autoTitles() : opts.provider?.autoTitles()) === true;
  /** The title requests running now, by session (one at a time each); settleTitles waits for them (tests, shutdown). */
  const titleJobs = new Map<string, Promise<void>>();
  const titleAborts = new Set<AbortController>();
  let titlesClosing = false;
  const titleOpen = (m: any): boolean => !!m?.createdAt && !m.deletedAt && !m.titleSet && !m.titleTried && !m.forkedFrom && typeof m.title === "string" && m.title !== "";
  const titleYield = (answer: any, api: any): void => {
    if (!harnessRef || titlesClosing || !autoTitles()) return;
    const id = String(api?.conversationId), task = api?.taskId;
    if (titleJobs.has(id) || task === undefined) return;
    const job = (async () => {
      const meta: any = await api.snapshot(SessionMeta, api.conversationId, context).catch(() => undefined);
      if (titleOpen(meta)) await writeTitle(api.conversationId, String(task), answer);
    })().catch((e: any) => opts.log(`session ${id}: no title: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`))
      .finally(() => { if (titleJobs.get(id) === job) titleJobs.delete(id); });
    titleJobs.set(id, job);
  };
  /**
   * The title request for the answer of generation task `task` (`answer`, the yielded message, maybe not stored yet):
   * when that answer is the session's first finished one
   * and its first message wants a title (wantsTitle), the session's model is asked; its reply, masked and cleaned
   * (cleanTitle, then normalizeTitle), replaces the first-message title unless someone renamed the session meanwhile.
   */
  const writeTitle = async (cid: unknown, task: string, answer: any): Promise<void> => {
    const id = String(cid);
    const conv = await harnessRef.conversation(cid as any, context).catch(() => undefined);
    if (!conv) return;
    if (titlesClosing) return;
    const first = await firstExchange(conv, { taskId: task, answer });
    if (!first) return; // no finished answer yet (or not within the first pages): a later answer looks again
    // marked once (under the session lock, as a rename): from here on the session is never looked at again
    const provisional: string | undefined = await withSessionLock(id, () => conv.commit(async (tx: any) => {
      const m = await tx.doc(SessionMeta, conv.id);
      if (!titleOpen(m)) return undefined;
      m.titleTried = Date.now();
      return m.title;
    }, context));
    if (provisional === undefined || first.taskId !== task || !wantsTitle(first.text)) return;
    const ref = (await conv.agent(context))?.model;
    let model: any;
    try { model = ref && (models as any).getModel(ref.provider, ref.modelId); } catch { model = undefined; }
    if (!model) return;
    // the conversation's identity with the provider, as pi-durable sends with its own requests (some providers refuse
    // a request without one); only read: a conversation without one simply sends none
    const sessionId = (await harnessRef.snapshot(ProviderDoc, conv.id, context).catch(() => undefined))?.sessionId;
    // the shutdown began meanwhile (closeTitles aborts only the requests already out): none is sent
    if (titlesClosing) return;
    const ac = new AbortController();
    titleAborts.add(ac);
    const timer = setTimeout(() => ac.abort(), TITLE_TIMEOUT_MS);
    let reply: any;
    try {
      reply = await (models as any).completeSimple(model, { messages: [{ role: "user", content: [{ type: "text", text: titleRequest(first.text, first.answer) }], timestamp: Date.now() }] },
        // (Stage 4.9a) disableContinuation: Pi 1.5.1 continues Anthropic conversations as threads under this session; a
        // side request that joined it would reset it (after pi-pocket (MIT) 0.28.2 e8d2b314, its cache warms)
        { maxTokens: Math.min(TITLE_MAX_TOKENS, Number(model.maxTokens) || TITLE_MAX_TOKENS), cacheRetention: "none", disableContinuation: true, signal: ac.signal, ...(typeof sessionId === "string" ? { sessionId } : {}) });
    } finally { clearTimeout(timer); titleAborts.delete(ac); }
    if (titlesClosing) return;
    // only a reply that ended by itself: one cut off at the token limit is a model that went on, not a title
    if (reply?.stopReason !== "stop") { opts.log(`session ${id}: no title (${String(reply?.stopReason ?? "no reply")}${reply?.errorMessage ? `: ${maskAll(String(reply.errorMessage)).slice(0, 200)}` : ""})`); return; }
    const raw = cleanTitle(maskAll(textOf(reply.content)));
    let title: string;
    try { title = maskAll(normalizeTitle(raw ?? "")).slice(0, TITLE_MAX); } catch { opts.log(`session ${id}: no title (the reply was no title)`); return; }
    const done = await withSessionLock(id, () => conv.commit(async (tx: any) => {
      const m = await tx.doc(SessionMeta, conv.id);
      // renamed (titleSet), deleted, or changed otherwise meanwhile: the reply is dropped
      if (!m.createdAt || m.deletedAt || m.titleSet || m.title !== provisional) return false;
      m.title = title;
      return true;
    }, context));
    if (!done) return;
    opts.log(`session ${id} titled by its model (${title.length} characters)`);
    opts.onTitle?.(id, title);
  };
  // ---- plan progress (Stage 5.2d, D274, src/progress.ts) ----
  // The checklist of the newest agent message that holds one: counted after each tool round (the round's own text, the
  // afterTools hook) and on the final answer (onYield, beside the title's), in a job detached from the run (as the
  // title's) and one after another per session. Its key unchanged: nothing is written; else one commit (under the
  // session lock, no submit) writes ProgressDoc.answer and SessionMeta.progress, and the server pushes (onProgress).
  const progressJobs = new Map<string, Promise<void>>();
  let progressClosing = false;
  const progressQueue = (id: string, fn: () => Promise<void>): Promise<void> => {
    const prev = progressJobs.get(id) ?? Promise.resolve();
    const job: Promise<void> = prev.then(fn).catch((e: any) => opts.log(`session ${id}: no progress: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`))
      .finally(() => { if (progressJobs.get(id) === job) progressJobs.delete(id); });
    progressJobs.set(id, job);
    return job;
  };
  /** Changes the session's lists with `change` (true: it changed something) in one commit with the row's numbers. */
  const progressWrite = async (cid: unknown, change: (doc: { answer?: StepList; tool?: StepList; at?: number }) => boolean): Promise<boolean> => {
    const id = String(cid);
    const conv = await harnessRef?.conversation(Number(cid) as any, context).catch(() => undefined);
    if (!conv || progressClosing) return false;
    // (the commit's answer: plain numbers only, never a draft: docs/coding-rules.md §4, a doc out of a commit)
    const done: { row?: ProgressRow } | undefined = await withSessionLock(id, () => conv.commit(async (tx: any) => {
      const m = await tx.doc(SessionMeta, conv.id);
      if (!m.createdAt || m.deletedAt || m.pip) return undefined;
      const d = await tx.doc(ProgressDoc, conv.id);
      if (!change(d)) return undefined;
      d.at = (opts.now ?? Date.now)(); // (also stores a doc left empty: a cleared session is not read from its entries again)
      const row = progressRow(shownList(d));
      if (row) m.progress = row; else delete m.progress;
      return row ? { row: { ...row } } : {};
    }, context));
    if (!done) return false;
    opts.log(`session ${id} progress ${done.row ? `${done.row.done}/${done.row.total}` : "cleared"}`);
    opts.onProgress?.(id, done.row);
    return true;
  };
  /** A message the agent wrote (its entry id when stored): its checklist, when it has one, becomes the answer's list. */
  const progressSeen = (cid: unknown, message: any, entry?: number): void => {
    if (!harnessRef || progressClosing || message?.role !== "assistant") return;
    const list = parseChecklist(messageText(message.content));
    if (!list) return; // (a message without one keeps the list shown)
    const id = String(cid);
    void progressQueue(id, async () => {
      const was: any = await harnessRef.snapshot(ProgressDoc, Number(cid) as any, context).catch(() => undefined);
      if (was?.answer?.key === list.key) return;
      await progressWrite(cid, (d) => {
        if (d.answer?.key === list.key) return false;
        d.answer = { ...list, at: (opts.now ?? Date.now)(), ...(entry !== undefined ? { entry } : {}) };
        return true;
      });
    });
  };
  const progressAfterTools = async (assistant: any, api: any): Promise<void> => {
    if (!harnessRef || progressClosing) return;
    const e: any = await api?.entry?.(assistant, context).catch(() => undefined);
    if (e?.kind === "pi.assistant") progressSeen(api.conversationId, e.model?.[0], Number(e.id));
  };
  // a person's next message clears a list whose every step is done (a session that never stored one: the one its
  // newest answers showed when it was last viewed, scannedProgress, is cleared by storing an empty doc)
  onPersonMessage((cid) => {
    if (!harnessRef || progressClosing) return;
    return progressQueue(String(cid), async () => {
      const was: any = await harnessRef.snapshot(ProgressDoc, Number(cid) as any, context).catch(() => undefined); // (the hook's id is a string)
      if (was) { if (!allDone(was.answer) && !allDone(was.tool)) return; }
      else if (!allDone(scanned.get(String(cid))?.list)) return; // (what a view of it read last: no reads here, a message's path)
      await progressWrite(Number(cid), (d) => {
        let changed = !was;
        if (allDone(d.answer)) { delete d.answer; changed = true; }
        if (allDone(d.tool)) { delete d.tool; changed = true; }
        return changed;
      });
    });
  });
  // ---- scheduled messages (Stage 2.5k, schedules.ts; adapted from pi-pocket (MIT) schedules.ts) ----
  // A schedule's message goes out as the session's next message, queued as a follow-up while it works (sendMessage with
  // the session's model choice, as a typed one would; its entry marks it scheduled). Not under a run: the session lock
  // is free unless a send or a meta change holds it for a moment. A refused sending (a full queue) leaves a note.
  const sendScheduled = async (cid: string, item: ScheduleItem, requestId: string, signal: AbortSignal | undefined, check: (tx: any) => Promise<"ok" | "late" | "stale">): Promise<SendOutcome> => {
    const conv = await harnessRef?.conversation(Number(cid) as any, context).catch(() => undefined);
    const meta: any = conv ? await harnessRef.snapshot(SessionMeta, conv.id, context).catch(() => undefined) : undefined;
    if (!conv || !meta?.createdAt || meta.deletedAt) return "gone";
    // (Stage 4.9n, D258; Stage 5.0l, D268) checked again in the commit that sends (schedules.ts scheduleCheck): still this
    // task's and not paused (an edit or a pause may come while a "!" command holds it), a windowed repeat's window open
    try {
      // a "!" command runs in the session (Stage 3.1c, registerSendGate): the message waits for it, as it waits for a
      // running answer (bounded by the command's timeout; a closing harness ends the wait)
      await sendWaiting(() => sendMessage(conv, item.text, { requestId, whenBusy: "followUp", choose: chooseNext, scheduled: { id: item.id, check } }), { signal });
      opts.log(`session ${cid} scheduled message ${item.id} sent (${scheduleKind(item)})`);
      return "sent";
    } catch (e: any) {
      if (e instanceof SessionGone) return "gone";
      if (e instanceof ScheduleLate) { opts.log(`session ${cid} scheduled message ${item.id} not sent: late past its window (${scheduleKind(item)})`); return "late"; }
      if (e instanceof ScheduleStale) { opts.log(`session ${cid} scheduled message ${item.id} not sent: changed, paused or cancelled meanwhile`); return "stale"; }
      if (signal?.aborted) throw e; // the harness closes: the phase runs again after the restart, with the same request id
      const code = e instanceof QueueFull ? "queue_full" : e instanceof InputRejected ? "input_unscannable" : "send_failed";
      opts.log(`session ${cid} scheduled message ${item.id} not sent (${code}): ${maskAll(String(e?.message ?? e)).slice(0, 200)}`);
      await conv.submit({ type: "write", entry: { kind: SCHEDULE_ENTRY_KIND, data: { event: "failed", code, id: item.id, at: Date.now() } } }, context).catch(() => {});
      return { failed: code };
    }
  };
  const scheduleTask = createScheduleTask({
    send: sendScheduled, onChange: (id) => opts.onSchedule?.(id), tickMs: opts.scheduleTickMs,
    // (Stage 4.9m, D257) a repeat skipped its turn: its last message still waits (ids and the count, never the text)
    // (Stage 5.1b) one a person's Stop held says so
    onSkip: (cid, item, held) => opts.log(`session ${cid} scheduled message ${item.id} skipped (${scheduleKind(item)}): ${held ? "its last one is held by a Stop" : "its last one still waits in the queue"} (${item.skipped} skipped)`),
    // (Stage 4.9n, D258) a windowed repeat due late past its window's end: the next window, a log line only (no chat note)
    onLate: (cid, item) => opts.log(`session ${cid} scheduled message ${item.id} not sent: late past its window (${scheduleKind(item)}); next run in a window`),
  });
  // a queued message moved to Steer / Queue or sent now as an Interrupt (Stage 3.8c, D146; src/queue-move.ts): its task
  // in the piayn extension (always installed, so one made before a restart resumes)
  const queueMove = createQueueMove({
    meta: SessionMeta, harness: () => harnessRef, log: opts.log, gone: () => new SessionGone("no such session"),
    stop: (conv, cid, run) => (opts.stopRun ? opts.stopRun(conv, cid, run) : stopSession(conv, undefined, run)),
    // (Stage 5.1a) the code mode change a send would apply now: the Interrupt's message applies it after the stop
    codeModeChange: async (conv) => {
      const cur = await conv.agent(context);
      const { modelSet, own, meta } = await readModelChoice(conv, cur);
      return chooseNext(cur, modelSet, own, meta).codeModeChange;
    },
  });
  // what a person's Stop held (Stage 5.0d, D263; src/queue-hold.ts): the server's stopRun holds, the held routes send,
  // edit and drop (src/features/held.ts)
  const queueHold = createQueueHold({
    meta: SessionMeta, harness: () => harnessRef, log: opts.log, gone: () => new SessionGone("no such session"), maxQueued: MAX_QUEUED,
    textOf: (content, entry) => String((userItem(content, entry) as any).text ?? ""), edit: queuedEdit, agentMessageKind: SUBAGENT_MESSAGE_KIND,
  });
  // ---- project memory (Stage 3.1b, memory.ts; adapted from pi-pocket (MIT) extensions/memory.ts) ----
  // The approved notes of the session's project (opts.memory), fenced as the owner's approved background (memorySection).
  // None approved, no store, a session without a project, or the "memory" switch off: no section (a patch removes it),
  // so a session without notes keeps the prompt bytes it had before memory.
  /** The project of a session's meta (a piayn session; a subagent or a session in none: undefined). */
  const memoryProject = (meta: any): string | undefined => {
    if (!meta?.createdAt || meta.deletedAt) return undefined;
    const pid = projectOf(meta, opts.legacyProject?.());
    return pid || undefined;
  };
  prompt.register("memory", {
    order: 50,
    render: async (input: any) => {
      if (!opts.memory || !ext.isEnabled(MEMORY_EXTENSION, String(input?.conversationId ?? ""))) return undefined;
      const pid = memoryProject(await sectionMeta(input));
      if (!pid) return undefined;
      try { return memorySection(opts.memory.approved(pid)); } catch (e: any) {
        opts.log(`memory of project ${pid}: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`);
        return undefined;
      }
    },
  });
  // The agent's `remember` tool (proposals wait for the owner) in an extension of its own with no sections (D84: the
  // sections stay piayn's, D81): it is in the default selection, and installed only while the switch is on. A selected
  // extension that is not installed is skipped (pi-durable selectExtensions), so turning the switch off takes the tool out
  // of every session's next request, and on puts it back.
  const memoryExt = opts.memory ? defineExtension({
    name: "piayn-memory",
    tools: [createRememberTool({
      store: opts.memory, log: opts.log, onChange: (pid) => opts.onMemory?.(pid),
      projectOf: async (api: any) => memoryProject(await api?.snapshot?.(SessionMeta, api.conversationId, context).catch(() => undefined)),
    }) as any],
  }) : undefined;
  // ---- the Ask card (Stage 4.1d, D192, src/ask.ts) ----
  // The ask tool in an extension of its own (below: installed while the "ask" switch is on, as memory's tool). A subagent
  // or a team member has it removed at its spawn / start (removeTools) and refused by execute (meta.parent).
  const askTool = opts.ask ? createAskTool({ board: opts.ask, meta: (api: any) => api?.snapshot?.(SessionMeta, api.conversationId, context), ...(opts.now ? { now: opts.now } : {}) }) : undefined;
  // ---- subagents (Stage 3.2h, subagents.ts; adapted from pi-pocket (MIT) extensions/subagents.ts) ----
  // The `subagent` tool in an extension of its own (in the default selection, installed while the "subagents" switch is
  // on, as memory's tool); its reporter and courier tasks in another, always installed, so reports go on while the switch
  // is off. A child is a real piayn session; messages to it and reports to its parent go through sendMessage (the
  // session lock, its send gates waited for, the model a typed message would get, masking).
  // `how` (Stage 3.3g, teams.ts): a team message queues as a follow-up (whenBusy) and waits for a send gate at most
  // `waitMs` (a tool call must not hang on a long command); subagents' reports and messages steer (a message with
  // followUp, Stage 3.4v, queues as a follow-up) and wait for it.
  const sendInto = async (cid: string, text: string, requestId: string, signal: AbortSignal | undefined, entry?: { kind: string; data: Record<string, unknown> }, how: { whenBusy?: WhenBusy; waitMs?: number } = {}): Promise<string | undefined> => {
    const conv = await harnessRef?.conversation(Number(cid) as any, context).catch(() => undefined);
    if (!conv) return undefined;
    // a "!" command runs in the session (registerSendGate): the message waits for it, as a scheduled one does
    try { return (await sendWaiting(() => sendMessage(conv, text, { requestId, whenBusy: how.whenBusy ?? "steer", choose: chooseNext, entry }), { signal, waitMs: how.waitMs })).id; }
    catch (e) { if (e instanceof SessionGone) return undefined; throw e; }
  };
  // the models a linked session may run on besides its session's own (Stage 3.4s, D111: src/linked-models.ts; the owner's
  // list and why a model cannot run now come from the server, opts.linkedModels, read at each use)
  const linkedModelDeps: LinkedModelDeps = {
    allowed: () => opts.linkedModels?.allowed() ?? [], problem: (r) => opts.linkedModels?.problem(r) ?? Promise.resolve("no model checks here"),
    known: (r) => { try { return !!base.getModel(r.provider, r.modelId); } catch { return false; } },
    pinned: () => pinnedRef(), clampThinking: (r, l) => clampThinking(r, l), levels: THINKING_LEVELS,
  };
  /** Which sessions work and when each last finished (activity.ts); the agent's `activity` below. */
  const activity = new SessionActivity();
  const subagents = createSubagents({
    meta: SessionMeta, projectOf: (m) => projectOf(m, opts.legacyProject?.()), log: opts.log, levels: THINKING_LEVELS,
    clampThinking: (ref, level) => clampThinking(ref, level), send: sendInto, harness: () => harnessRef,
    stop: async (id) => { const c = await harnessRef?.conversation(Number(id) as any, context).catch(() => undefined); if (c) await stopSession(c); },
    enabled: () => !!opts.subagents && ext.isEnabled(SUBAGENTS_EXTENSION), onChange: (id) => opts.onSubagents?.(id),
    removeTools: () => [...(opts.teams ? [teams.tool] : []), ...(askTool ? [askTool] : [])], // (a subagent never gets the team tool, Stage 3.3g, nor ask, 4.1d)
    models: linkedModelDeps, // (a spawn's model, Stage 3.4s)
    defs: opts.agentDefs, // (a spawn's agent definition, Stage 3.9l)
    stalledOf: (id) => activity.field(String(id)).stalled, // (list's stalled mark: the stall watch's, Stage 5.6a)
    ...(opts.projectBackend ? { files: opts.projectBackend } : {}), // (workflows' handoff files, Stage 5.2g)
    onWorkflows: (id) => opts.onWorkflows?.(id), // (Stage 5.2h)
  });
  // the parent's live children by name (none: no section, so a session without children keeps its prompt bytes)
  prompt.register("subagents", { order: 60, render: subagents.section });
  // ---- PR watch (Stage 3.3j, pr-watch.ts; adapted from pi-pocket (MIT) watches.ts) ----
  // A session watches PRs of its own repository (several since Stage 3.4k): a background task per PR looks with the
  // host's read-only gh (github.ts) and sends one follow-up (entry kind piayn.pr-watch-report) when something needs the
  // agent, never while the session works (sessionOccupied: an answer, queued messages, a "!" command). The watch_pr tool is in an extension of its own
  // (installed while the "pr-watch" switch is on), the task in another, always installed. No prompt section.
  const sendPrReport = async (cid: string, text: string, requestId: string, entry: { kind: string; data: Record<string, unknown> }, signal?: AbortSignal): Promise<SendResult> => {
    const conv = await harnessRef?.conversation(Number(cid) as any, context).catch(() => undefined);
    const meta: any = conv ? await harnessRef.snapshot(SessionMeta, conv.id, context).catch(() => undefined) : undefined;
    if (!conv || !meta?.createdAt || meta.deletedAt) return "gone";
    try { await sendMessage(conv, text, { requestId, whenBusy: "followUp", choose: chooseNext, entry }); return "sent"; }
    catch (e: any) {
      if (e instanceof SessionGone) return "gone";
      if (e instanceof SendRefused || e instanceof QueueFull) return "busy"; // (a "!" command, a full queue: looked at again soon)
      if (signal?.aborted) throw e;
      return { failed: e instanceof InputRejected ? "input_unscannable" : maskAll(String(e?.message ?? e)).slice(0, 200) };
    }
  };
  const prWatch = opts.prWatch ? createPrWatch({
    gh: opts.prWatch.gh, meta: SessionMeta, harness: () => harnessRef, log: opts.log, enabled: () => ext.isEnabled(PR_WATCH_EXTENSION),
    working: async (cid) => { const c = await harnessRef?.conversation(Number(cid) as any, context).catch(() => undefined); return c ? sessionOccupied(c) : true; },
    send: sendPrReport, now: () => (opts.now ?? Date.now)(), timing: opts.prWatch.timing,
  }) : undefined;
  // ---- PR comment (Stage 3.5b, pr-comment.ts; D115) ----
  // The agent proposes a comment on its session's PR (the pr_comment tool, in an extension of its own, installed while
  // the "pr-comment" switch is on); the owner posts or rejects it under the call (src/features/pr-comment.ts), the
  // server posts with the host's gh through the one write argv. No prompt section, no tool guard (plan mode and
  // read-only sessions block it as any tool outside ALWAYS_ALLOWED).
  const prComment = opts.prComment ? createPrComment({
    gh: opts.prComment.gh, ghWrite: opts.prComment.ghWrite, meta: SessionMeta, harness: () => harnessRef, log: opts.log,
    enabled: () => ext.isEnabled(PR_COMMENT_EXTENSION), now: () => (opts.now ?? Date.now)(),
  }) : undefined;
  // ---- agent teams (Stage 3.3g, teams.ts; adapted from pi-pocket (MIT) linked-sessions.ts / extensions/agent-teams.ts) ----
  // The `team` tool in an extension of its own (in the default selection, installed while the "teams" switch is on, as
  // subagents' tool). Members are real piayn sessions; every team message goes through sendInto (one path: the session
  // lock, a send gate waited for at most 30 s, the model a typed message would get, masking), queued as a follow-up.
  const teams = createTeams({
    meta: SessionMeta, projectOf: (m) => projectOf(m, opts.legacyProject?.()), projectPath: opts.projectPath, folderIo: opts.projectIo, log: opts.log, levels: THINKING_LEVELS,
    clampThinking: (ref, level) => clampThinking(ref, level), send: sendInto,
    enabled: () => !!opts.teams && ext.isEnabled(TEAMS_EXTENSION), onChange: (id) => opts.onTeams?.(id),
    removeTools: () => [...(opts.subagents ? [subagents.tool] : []), ...(askTool ? [askTool] : [])], // (a member never starts subagents, nor asks the person: 4.1d)
    models: linkedModelDeps, // (a start's model, Stage 3.4t)
    defs: opts.agentDefs, // (a start's agent definition, Stage 3.9l)
    harness: () => harnessRef, // (the team reporter, Stage 5.0h)
  });
  // the lead's members, or a member's lead and peers, by name (no team: no section, the prompt bytes stay)
  prompt.register("team", { order: 72, render: teams.section });
  // the models the owner allows linked sessions besides this session's own (Stage 3.4s, D111): only where a spawn or a
  // team start can name one (not in a linked session nor PiP; it names the tools whose switch is on, team start from
  // Stage 3.4t); no list or a --model pin: no section, the bytes stay
  prompt.register("linked_models", { order: 73, render: async (input: any) => { const m: any = await sectionMeta(input); return m?.parent || m?.pip ? undefined : linkedModelsSection(linkedModelDeps, { subagents: !!opts.subagents && ext.isEnabled(SUBAGENTS_EXTENSION), teams: !!opts.teams && ext.isEnabled(TEAMS_EXTENSION) }); } });
  // the user's agent definitions a spawn / team start may name (Stage 3.9l, D174, src/agent-defs.ts): only where one can
  // start (not a linked session nor PiP), for the tools whose switch is on; none: no section, the bytes stay
  prompt.register("agent_defs", { order: 75, render: async (input: any) => {
    const m: any = await sectionMeta(input);
    if (!opts.agentDefs || !m?.createdAt || m.parent || m.pip) return undefined;
    const on = { subagents: !!opts.subagents && ext.isEnabled(SUBAGENTS_EXTENSION), teams: !!opts.teams && ext.isEnabled(TEAMS_EXTENSION) };
    if (!on.subagents && !on.teams) return undefined;
    const pid = projectOf(m, opts.legacyProject?.());
    return defsSection(await opts.agentDefs(pid).catch(() => []), on);
  } });
  // Scheduled messages (Stage 2.5k, schedules.ts SCHEDULE_GUIDE): once the session has had a schedule, the model
  // learns what "[scheduled] " means (it may arrive after the schedule itself is gone, so not only while one waits).
  prompt.register("schedules", {
    order: 40,
    render: async (input: any) => {
      const doc: any = await input?.read?.snapshot?.(ScheduleDoc, input.conversationId, context).catch(() => undefined);
      return (Number(doc?.nextId) || 1) > 1 ? SCHEDULE_GUIDE : undefined;
    },
  });
  // ---- PiP (Stage 3.3h, src/pip.ts; adapted from pi-pocket (MIT) pip.ts) ----
  // PiP's messages to sessions and its reports into its own conversation go through sendMessage (the session lock, its
  // send gates, the model a typed message gets, masking). A message of PiP's is the owner's kind of message (piayn.user)
  // marked via "pip": the model reads VIA_PREFIX before it, the transcript shows it without (userItem). An untitled
  // session is titled by the text without the prefix (set first, as sendMessage would, so it is not "[via PiP] ..."; taken
  // back when the message is refused).
  const sendPip: PipDeps["send"] = async (cid, text, requestId, signal, o) => {
    const conv = await harnessRef?.conversation(Number(cid) as any, context).catch(() => undefined);
    if (!conv) return undefined;
    let preTitle: string | undefined;
    const title = (set: boolean) => withSessionLock(String(conv.id), () => conv.commit(async (tx: any): Promise<string | undefined> => {
      const m = await tx.doc(SessionMeta, conv.id);
      if (!m.createdAt || m.deletedAt || m.titleSet) return undefined;
      if (set && !m.title) return (m.title = maskAll(text).replace(/\s+/g, " ").trim().slice(0, TITLE_MAX));
      if (!set && m.title === preTitle) m.title = "";
      return undefined;
    }, context)).catch(() => undefined);
    if (o.via) preTitle = await title(true);
    const entry = o.via ? { kind: ATTACH_ENTRY_KIND, data: { userText: 1, attachments: [], via: "pip" } } : o.entry;
    // a send gate that says when it is over (pip_off while the switch is off, a "!" command): waited for when asked; a
    // refusal thrown at once takes the title back (one after a wait, or a deleted session, does not)
    try {
      return (await sendWaiting(() => sendMessage(conv, o.via ? `${VIA_PREFIX}${text}` : text, { requestId, whenBusy: o.whenBusy, choose: chooseNext, entry }), {
        signal, wait: !!o.wait, giveUp: async (e) => { if (preTitle && !(e instanceof SessionGone)) await title(false); },
      })).id;
    } catch (e) { if (e instanceof SessionGone) return undefined; throw e; }
  };
  const pip: Pip | undefined = opts.pip ? createPip({
    meta: SessionMeta, log: opts.log, harness: () => harnessRef, send: sendPip, enabled: () => ext.isEnabled(PIP_EXTENSION), compaction: compactionNow, runFailure: runFailureWhy,
    ...(opts.pipInstructions ? { instructionsFile: opts.pipInstructions } : {}),
    ...(opts.now ? { now: opts.now } : {}), // the harness clock (PIAYN_CLOCK_OFFSET_MS in tests): caps, looks, follows
  }) : undefined;
  // what a "[via PiP] " message is (Stage 3.7v, user decision of 2026-10-23: the owner's request through PiP), in a
  // session PiP has sent one (meta.pipRelayed, never PiP's own) while the "pip" switch is on; none: the bytes stay.
  // Never in a subagent or team member (meta.parent, kept even once the link ended): its parent's messages arrive as
  // the parent model's raw text, which could start with "[via PiP] " and pass for the owner's request.
  // The unattended MCP gate is unchanged: such a turn still runs only `unattended` servers (D141).
  prompt.register("pip_relay", { order: 74, render: async (input: any) => { if (!ext.isEnabled(PIP_EXTENSION)) return undefined; const m: any = await sectionMeta(input); return m?.pipRelayed === true && !m.pip && !m.parent ? PIP_RELAY_NOTE : undefined; } });
  // ---- MCP servers' tools (Stage 3.7f, D140; src/mcp/tools.ts, docs/mcp-design.md §5) ----
  /**
   * A call's unattended gates (Stage 3.7g): its session's own and its parent's (one level; not once the link ended, nor
   * for a parent that is gone). A live link whose parent meta cannot be read: closed (GATE_UNREADABLE).
   */
  const mcpGates = async (api: any): Promise<{ own?: McpGate; parent?: McpGate }> => {
    const meta: any = await api?.snapshot?.(SessionMeta, api.conversationId, context).catch(() => undefined);
    const link = meta?.parent;
    if (!link || link.ended || !/^\d+$/.test(String(link.sessionId))) return { own: gateOf(meta) };
    let pm: any;
    try { pm = await api.snapshot(SessionMeta, Number(link.sessionId), context); } catch { return { own: gateOf(meta), parent: GATE_UNREADABLE }; }
    return { own: gateOf(meta), parent: pm?.createdAt && !pm.deletedAt ? gateOf(pm) : undefined };
  };
  // Not in the default selection (settings.extensions is every session's): each project's tools are one extension of
  // its own, `piayn-mcp:<projectId>`, which a session of that project selects once (createSession; chooseNext for older
  // sessions) and keeps; an extension that is not installed is skipped, so PiP and sessions in no project never get one.
  // The tools come from the manager's cache (no server starts to be listed) and are rebuilt when the config, a tool
  // list or a switch changes; a call starts its server lazily. The results are fenced data (the `mcp` section says so).
  mcpTools = opts.mcp ? createMcpTools({ source: opts.mcp, registry, log: (l) => opts.log(l), wrap: (t) => lockedTool(t, "shared"), syncMs: opts.mcpSyncMs, gates: mcpGates }) : undefined;
  ext.onChange?.(() => mcpTools?.changed()); // (the "mcp" switch: effective servers are [] while it is off)
  // the section: the servers of the session's project with tools, their instructions (fenced), tool_search when deferred
  prompt.register("mcp", { order: 77, render: async (input: any) => {
    if (!mcpTools) return undefined;
    const cm = (input?.agent?.extensions ?? []).some((e: any) => e?.name === "codemode");
    const only = cm && onlyOffered(input?.agent?.tools);
    const selected = (input?.agent?.extensions ?? []).map((e: any) => String(e?.name));
    return mcpTools.promptSection(memoryProject(await sectionMeta(input)), { only, selected });
  } });
  // plan mode and read-only sessions: an MCP tool passes only when the user marked it read-only (never its annotations)
  if (mcpTools) registerReadOnlyCheck((tool, meta: any) => !!mcpTools && tool.startsWith("mcp__") && mcpTools.userReadOnly(memoryProject(meta) ?? "", tool));
  // The unattended gate (Stage 3.7g, D141; docs/mcp-design.md §5.9): in a turn a person did not start (meta.mcpGate, set
  // by sendMessage) only servers with `unattended` on run. The guard reads the session's own meta; execute also follows
  // a subagent's or team member's parent (gates below). A person's message opens the gate (one layer, no taint, Q4): the
  // hook only notes it; its sendMessage opens the gate once the message is admitted (mcpPersonNoted, there).
  toolGuards.register("mcp_turn", { order: 37, reason: "unattended turn", check: (call, meta) => mcpTools?.turnBlock(memoryProject(meta) ?? "", String(call?.name), gateOf(meta)) });
  if (mcpTools) onPersonMessage((cid) => { mcpPersonNoted.add(String(cid)); });
  // The language servers' tools (Stage 3.9p, D176): created once; installed while the lsp switch is on (below). A write
  // or an edit that worked gets the errors it added to its file appended (src/lsp/tool.ts afterEdit), inside its lock.
  const lspTools = opts.lsp ? createLspTools(opts.lsp) : undefined;
  function withLspCheck<T extends { name: string; execute: (...a: any[]) => any }>(tool: T): T {
    if (!lspTools) return tool;
    return {
      ...tool,
      execute: async (args: any, api: any, c: any) => {
        const res = await tool.execute(args, api, c);
        if (res?.isError || !Array.isArray(res?.output) || !ext.isEnabled(LSP_EXTENSION)) return res;
        const note = await lspTools.afterEdit(api, callPath(tool.name, args)?.path, c?.abortSignal).catch(() => undefined);
        return note ? { ...res, output: [...res.output, { type: "text", text: `\n\n${note}` }] } : res;
      },
    };
  }
  const piayn = defineExtension({
    name: "piayn",
    tasks: [scheduleTask as any, queueMove.task as any],
    // Same names: they replace CodingTools' tools. Each runs behind the session's read/write lock (codemode.ts): a
    // script's nested calls may run in parallel, and bash / write / edit must never race another tool (read is shared).
    tools: [lockedTool(ct.get("read"), "shared"), lockedTool(withLspCheck(ct.get("write")), "exclusive"), lockedTool(withLspCheck(ct.get("edit")), "exclusive"),
      lockedTool(createSafeBashTool({ spillDir: opts.spillDir }) as any, "exclusive")],
    hooks: [hook(ToolTask, {
      // A tool call whose arguments held an exact known secret (write/edit content, oldText/newText, a bash command, a
      // script's code) is refused, not run with "[REDACTED]" in place of the value. The model output was already masked
      // before storage and the call marked (models.ts); the args check also covers nested calls (a script's tools.*
      // calls, checked with their final arguments). Logged without the value.
      beforeTool: async (call: any, api: any) => {
        const inner = call?.parent ? " (nested in codemode)" : "";
        if (call?.[SECRET_REFUSED] || containsKnownSecretDeep(call?.arguments ?? {})) {
          opts.log(`tool call refused: ${String(call?.name).slice(0, 40)}${inner} in session ${api?.conversationId ?? "?"}: arguments contain a secret value`);
          return { block: "refused: arguments contain a secret value" };
        }
        // a runaway guard for scripts: at most maxNested tool calls each (counted in memory)
        if (call?.parent?.callId && !countNested(String(call.parent.callId), maxNested)) {
          opts.log(`tool call refused: ${String(call?.name).slice(0, 40)}${inner} in session ${api?.conversationId ?? "?"}: over ${maxNested} calls in one script`);
          return { block: `refused: a script may make at most ${maxNested} tool calls` };
        }
        // the guards (features/tool-guards.ts, registered beside their features: plan mode first), in order, after the
        // two checks above: the session's meta, read once per call (a nested call carries the session's conversation
        // id, so a script's tools.* calls get the same checks); a subagent without piayn meta: undefined
        const guards = toolGuards.list();
        if (!guards.length) return undefined;
        const meta: any = await api?.snapshot?.(SessionMeta, api.conversationId, context).catch(() => undefined);
        for (const g of guards) {
          const why = g.check(call, meta);
          if (why) {
            opts.log(`tool call blocked: ${String(call?.name).slice(0, 40)}${inner} in session ${api?.conversationId ?? "?"}: ${g.reason}`);
            return { block: why };
          }
        }
        return undefined;
      },
      // Execution-level masking of every tool result before it is stored or sent to the model: exact known secret values
      // only, so a read result equals the file on disk unless it holds one of the server's own secrets. A nested call's
      // value for the script is built from this masked result, so a script never sees a known secret either.
      // exact values first (a whole known secret at the cut becomes [REDACTED]), then the cut tail (see cutTail)
      afterTool: (call: any, result: any) => {
        if (call?.name === CODEMODE_TOOL_NAME && !call?.parent) { forgetNested(String(call.id)); result = fixCodemodeResult(result); }
        return cutTail(call, maskExecDeep(result)) as any; // output, details and diagnostics
      },
    }), hook(GenerationTask, { onYield: (async (answer: any, api: any, hookCtx: any) => { titleYield(answer, api); progressSeen(api?.conversationId, answer); return goalYield(answer, api, hookCtx); }) as any, afterTools: (async (assistant: any, _results: any, api: any) => progressAfterTools(assistant, api)) as any }),
    cacheKeeper.hook], // (Stage 3.9w) which conversation a provider session id belongs to
    // the system prompt's sections: the table above, in order (src/features/sections.ts)
    sections: prompt.sections(),
  });
  registry.install(piayn);
  /**
   * A tool extension that follows its switch (Settings > Extensions; at once, for every session's next request):
   * installed while switch `id` is on, uninstalled when it goes off (Stage 5.5c, review S5: eleven copies of these lines).
   * Undefined (the feature is not configured): nothing. What a request offers, and in which order, is defaultExtensions'.
   * (Stage 5.6f) `x` may be a function that picks one of the feature's same-name extensions by other switches, `also`
   * (installed in its place, by name, when one of them changes).
   */
  const switched = (id: string, x: Extension | (() => Extension) | undefined, also: readonly string[] = []): void => {
    if (!x) return;
    const pick = typeof x === "function" ? x : () => x;
    const sync = () => { const e = pick(); if (ext.isEnabled(id)) registry.install(e); else registry.uninstall(e); };
    sync();
    ext.onChange?.((v) => { if (v.id === id || also.includes(v.id)) sync(); });
  };
  /** Memory's tool follows its switch. */
  switched(MEMORY_EXTENSION, memoryExt);
  /** The subagent tool follows its switch the same way (Stage 3.2h); its tasks stay installed. */
  if (opts.subagents) registry.install(subagents.taskExtension);
  switched(SUBAGENTS_EXTENSION, opts.subagents ? subagents.toolExtension : undefined);
  // PiP's tools and its tasks (Stage 3.3h): always installed; only PiP's conversation selects the tools (its agent's
  // extensions: [pip.toolExtension]), so no other session gets them, whatever the "pip" switch says
  if (pip) { registry.install(pip.taskExtension); registry.install(pip.toolExtension); }
  /** PR watch's tool follows its switch the same way (Stage 3.3j); its task stays installed (a watch waits while off). */
  if (prWatch) registry.install(prWatch.taskExtension);
  switched(PR_WATCH_EXTENSION, prWatch?.toolExtension);
  /** PR comment's tool follows its switch the same way (Stage 3.5b; no tasks). */
  switched(PR_COMMENT_EXTENSION, prComment?.toolExtension);
  /** The archify tool (Stage 3.8q, src/archify-tool.ts: finalize in the session's Archify folder) follows the archify switch the same way. */
  const archifyExt = opts.archifyJail ? defineExtension({ name: "piayn-archify", tools: [createArchifyTool({ jail: opts.archifyJail, ...(opts.archifyDelivered ? { onDelivered: opts.archifyDelivered } : {}), invoked: async (api: any) => (await api?.snapshot?.(SessionMeta, api.conversationId, context))?.archify === true }) as any] }) : undefined;
  switched(ARCHIFY_ID, archifyExt);
  /** The design tool (Stage 4.0e, src/design/tool.ts) follows the design switch the same way (it runs only where meta.design is set). */
  const designExt = opts.design ? defineExtension({ name: "piayn-design", tools: [createDesignTool({ ...opts.design, opened: async (api: any) => (await api?.snapshot?.(SessionMeta, api.conversationId, context))?.design === true }) as any] }) : undefined;
  switched(DESIGN_EXTENSION, designExt);
  /** The ask tool (Stage 4.1d, src/ask.ts) follows the ask switch the same way (a card waiting meanwhile still takes its answer). */
  const askExt = askTool ? defineExtension({ name: "piayn-ask", tools: [askTool as any] }) : undefined;
  switched(ASK_EXTENSION, askExt);
  /** The language servers' tools (Stage 3.9p) follow the lsp switch the same way. */
  const lspExt = lspTools ? defineExtension({ name: "piayn-lsp", tools: [lockedTool(lspTools.lsp as any, "shared"), lockedTool(lspTools.rename as any, "exclusive")] }) : undefined;
  switched(LSP_EXTENSION, lspExt);
  /** The background tool (Stage 3.9v, src/background.ts) follows the background switch the same way (its tasks run on in the server). */
  const backgroundExt = opts.background ? defineExtension({ name: "piayn-background", tools: [createBackgroundTool(opts.background) as any] }) : undefined;
  switched(BACKGROUND_EXTENSION, backgroundExt);
  /** The progress tool (Stage 5.2e, D275, src/progress.ts) follows the progress switch the same way (off by default). */
  const progressExt = defineExtension({ name: "piayn-progress", tools: [createProgressTool({ meta: SessionMeta, ...(opts.now ? { now: opts.now } : {}), changed: (cid) => { void progressQueue(cid, async () => { await progressWrite(Number(cid), () => true); }); } }) as any] });
  switched(PROGRESS_EXTENSION, progressExt);
  /** The team tool the same way (Stage 3.3g; no tasks: a message is sent by the call itself). */
  /** (Stage 5.0h, D266) the team reporter: installed with the teams feature, whatever the switch, so answers keep coming. */
  if (opts.teams) registry.install(teams.taskExtension);
  // (Stage 5.6f) its guide points at the subagent tool's while that is offered too (teams.ts TEAM_GUIDE_WITH_SUBAGENTS)
  switched(TEAMS_EXTENSION, opts.teams ? () => (opts.subagents && ext.isEnabled(SUBAGENTS_EXTENSION) ? teams.toolExtensionWithSubagents : teams.toolExtension) : undefined, [SUBAGENTS_EXTENSION]);
  for (const e of opts.extraExtensions ?? []) registry.install(e);
  registry.install(codemode.extension as any);
  // one per line — parallel tracks insert their own line (docs/coding-rules.md §4, agent.ts format)
  const defaultExtensions = [
    codingTools,
    piayn,
    ...(memoryExt ? [memoryExt] : []),
    ...(opts.subagents ? [subagents.toolExtension] : []),
    ...(prComment ? [prComment.toolExtension] : []),
    ...(prWatch ? [prWatch.toolExtension] : []),
    ...(opts.teams ? [teams.toolExtension] : []),
    ...(archifyExt ? [archifyExt] : []),
    ...(designExt ? [designExt] : []),
    ...(askExt ? [askExt] : []),
    ...(lspExt ? [lspExt] : []),
    ...(backgroundExt ? [backgroundExt] : []),
    progressExt,
    ...(opts.extraExtensions ?? []),
  ];
  // (Stage 5.4h, D284) sleeping tasks are woken by piayn's timer (src/durable-wake.ts): pi-durable's own could be
  // disarmed at the moment a sleep came due and the task slept on; its resume() is the app's (wrapped below)
  // (Stage 5.4w) or pi-durable's own calls that enable scheduling too (submit, waitForIdle, waitForTask, ...): before
  // the app's resume() a wake looks at Harness.inspect()'s scheduling
  let resumeHarness: (() => void) | undefined, schedulingOf: (() => Promise<string>) | undefined;
  const durableWake = createDurableWake({ now: opts.now ?? Date.now, resume: () => resumeHarness?.(), scheduling: () => schedulingOf?.(), onError: (e) => opts.log(`durable wake: ${maskAll(String((e as any)?.message ?? e)).slice(0, 200)}`) });
  const harness = await Harness.open(await openNodeSqliteStorage(opts.dbPath), {
    models,
    registry,
    onWake: durableWake.onWake,
    // Per project (opts.envFor): the session's project is read from its meta on every build, and its folder checked.
    env: (async (target: any, ctx: any) => {
      if (opts.ready && opts.envFor) await opts.ready;
      const meta: any = await target.read.snapshot(SessionMeta, target.conversationId, ctx).catch(() => undefined);
      // PiP (Stage 3.3h, src/pip.ts): no project and no folder, so no environment (its tools need none; its made-up
      // project would fail every tool call and every request's sections with project_removed); also without envFor
      if (meta?.pip) return undefined;
      if (!opts.envFor) return createConfinedEnv(target.cwd ?? opts.workspace!, opts.shellPath ?? "/bin/sh", { fs: opts.fs, spillDir: opts.spillDir });
      // A piayn session (meta.createdAt) is bound to its stored project (the legacy project when it has none): the same
      // rule as listSessions / countByProject (projectOf), so a folder added as a project later never captures such a
      // session. Only conversations without piayn meta (subagents) are matched by their cwd in resolveFor.
      const projectId = meta?.createdAt ? projectOf(meta, opts.legacyProject?.()) || null : undefined;
      return opts.envFor({ conversationId: target.conversationId, cwd: target.cwd, projectId });
    }) as any,
    // The default selection leaves code mode out: "off" is a session without a stored selection.
    settings: durableSettings(defaultExtensions, opts.compaction ? compactionNow : undefined) as any,
    // (pi-durable 1.5: one Report, its kind and error)
    onReport: (r: any) => { opts.log("pi-durable:", reportLine(r)); },
    ...(opts.now ? { now: opts.now } : {}),
  }, context);
  harnessRef = harness;
  {
    // the app's resume() (the server's after its routes, a test's) starts the wakes; close() ends them first
    const resume0 = harness.resume.bind(harness), close0 = harness.close.bind(harness);
    resumeHarness = resume0;
    schedulingOf = () => harness.inspect(context).then((i) => i.scheduling);
    (harness as any).resume = () => { resume0(); durableWake.start(); };
    (harness as any).close = (c: any) => { durableWake.close(); return close0(c); };
    harness.subscribeClose(() => durableWake.close()); // (also a Harness a storage failure closes)
  }
  // The model's context window for the top-bar meter (usageSummary): from models.json (cliproxy default 128000 when a
  // model omits it, models.ts) or the stub's 200000. undefined for a model the registry does not know.
  const contextWindow = (provider: string, modelId: string): number | undefined => {
    try { return (models as any).getModel(provider, modelId)?.contextWindow; } catch { return undefined; }
  };
  // Attached images are prepared (oriented, resized, re-encoded when needed) by pi-durable's Photon processor, in a
  // worker thread started on the first image (it exits after 30 s idle). One promise, so concurrent sends share it.
  // (Since Stage 4.6b the server's Uploads prepare through modelImages below; this one is an Uploads' fallback.)
  let imagesP: Promise<ImageProcessor> | undefined;
  const images = () => (imagesP ??= createNodePhotonImages().catch((e) => { imagesP = undefined; throw e; }));
  // (Stage 4.6b, D213) attached images made ready as they upload, at most two at a time server-wide, each place on its
  // own processor (a worker thread of its own, started on its first image, gone after 30 s idle); every Uploads of the
  // server shares it (src/model-images.ts); a deleted session's prepared images go
  const modelImages = new ModelImages({ processor: () => createNodePhotonImages() });
  onSessionDeleted(async (cid) => { modelImages.forget(String(cid)); });
  /**
   * What a send applies, under the session lock (sendMessage's `choose`): with --model the pin (a session's own thinking
   * level is kept, clamped); a session with its own model keeps it and only a level it no longer supports is clamped;
   * every other session follows the default model and level: its project's default when it has one (defaultFor), else
   * the global one. The session's own pick is meta.ownModel when stored (the conversation may hold a pin written by an
   * earlier send), else the conversation's model. `meta`: the session's meta (its project; absent: the global default).
   */
  const pickModel = (cur: { model?: ModelRef; thinkingLevel?: string } | undefined, modelSet: boolean, own?: OwnModel, meta?: any): { model?: ModelRef; thinkingLevel?: string } => {
    const mine = modelSet ? (own ? { model: { provider: own.provider, modelId: own.modelId }, thinkingLevel: own.thinkingLevel ?? cur?.thinkingLevel } : cur) : undefined;
    const pin = pinnedRef();
    if (pin) return { model: pin, thinkingLevel: mine?.thinkingLevel ? clampThinking(pin, mine.thinkingLevel) : defaultThinking(pin) };
    if (mine?.model) return { model: mine.model, thinkingLevel: clampThinking(mine.model, mine.thinkingLevel ?? "off") };
    const d = defaultFor(meta?.createdAt ? projectOf(meta, opts.legacyProject?.()) : undefined);
    return d.model ? { model: d.model, thinkingLevel: d.thinkingLevel } : {};
  };
  /** The code mode setting in effect (--code-mode pin, the saved one, else DEFAULT_CODE_MODE "on"; without a provider store (tests, embedding) off). */
  const codeModeSetting = (): CodeMode => (typeof opts.codeMode === "function" ? opts.codeMode() : opts.codeMode) ?? opts.provider?.codeMode() ?? "off";
  /** The mode a request to `ref` runs with (auto: from the model's toolMode). */
  const codeModeFor = (ref: ModelRef | undefined): EffectiveCodeMode => {
    let m: any;
    try { m = ref ? (models as any).getModel(ref.provider, ref.modelId) : undefined; } catch { m = undefined; }
    return resolveCodeMode(codeModeSetting(), m);
  };
  /** The project's MCP extension for a selection (a placeholder by name: it may not be installed now). */
  const mcpSelection = (pid?: string): any[] => (mcpTools && pid && MCP_PROJECT.test(pid) ? [{ name: mcpExtensionName(pid) }] : []);
  /**
   * The agent change that sets `mode` and keeps the project's MCP extension selected (Stage 3.7f): extensions are the
   * default selection plus code mode and MCP; modelTools for "only": codemode and the tools scripts cannot call
   * (onlyModelTools, Stage 4.7o, D227). `modeChanged` false (only MCP to add):
   * no modelTools key, so the deferred tools tool_search loaded (modelTools.add) stay.
   * The tools offered (Stage 4.1j, D198; `tools`, else modeChanged writes them): "on" leaves SCRIPT_ONLY_TOOLS to scripts
   * (modelTools.remove); the deferred archify tool is loaded (modelTools.add) once the session has sent /skill:archify
   * (`tools.archify`), with the deferred tools `tools.cur` offers now (tool_search's loads) kept.
   */
  const selectionChange = (mode: EffectiveCodeMode, pid?: string, modeChanged = true, tools?: { cur?: any; archify?: boolean }): Record<string, unknown> => {
    const mcp = mcpSelection(pid);
    const add = [...(mode === "off" ? [] : [codemode.extension as any]), ...mcp];
    if (!modeChanged && !tools) return { extensions: { add } };
    if (mode === "only") return { extensions: { add }, modelTools: onlyModelTools(tools?.archify === true) };
    const modelTools = offeredFilter(mode, tools?.cur, tools?.archify === true);
    if (mode === "off") return { extensions: mcp.length ? { add } : null, modelTools };
    return { extensions: { add }, modelTools };
  };
  /**
   * What a send applies, under the session lock: the model and level (pickModel), and the code mode for that model,
   * with the configure change when the session's current mode (from its resolved agent) differs.
   */
  const chooseNext = (cur: any, modelSet: boolean, own?: OwnModel, meta?: any): NextChoice => {
    const next: NextChoice = pickModel(cur, modelSet, own, meta);
    // PiP (Stage 3.3h): never code mode: a code mode change resets (off) or adds to (on) the extension selection, and
    // PiP's must stay [piayn-pip]
    if (meta?.pip) { next.codeMode = "off"; return next; }
    const codeMode = codeModeFor(next.model ?? cur?.model);
    next.codeMode = codeMode;
    // the project's MCP tools (Stage 3.7f): an older session (made before its project had any) selects them once
    const pid = mcpTools && meta?.createdAt ? projectOf(meta, opts.legacyProject?.()) : undefined;
    const modeChanged = !!cur && currentCodeMode(cur) !== codeMode;
    const mcpMissing = !!cur && !!pid && mcpTools!.installed(pid) && !(cur.extensions ?? []).some((e: any) => e?.name === mcpExtensionName(pid));
    // (Stage 4.1j, D198) the offered tools as the mode and /skill:archify want them (an older session: once)
    const archify = meta?.archify === true;
    const toolsOff = !!cur && !modeChanged && !offeredAsWanted(cur, codeMode, archify);
    if (modeChanged || mcpMissing || toolsOff) next.codeModeChange = selectionChange(codeMode, pid, modeChanged, modeChanged || toolsOff ? { cur, archify } : undefined);
    return next;
  };
  return {
    harness, modelRef, pinnedRef, chooseNext, defaultFor, clampThinking, defaultThinking, codemode, codeModeSetting, codeModeFor, selectionChange, mcpSelection,
    /** The session's project id from its meta ("" when it belongs to none; see projectOf). */
    projectOf: (m: any): string => projectOf(m, opts.legacyProject?.()),
    /** The next message's model, with a placeholder when none is configured (new sessions get the real one on send). */
    get model(): ModelRef { return modelRef() ?? { provider: PROVIDER_ID, modelId: DEFAULT_MODEL_ID }; },
    thinkingLevel, contextWindow, models, images, modelImages,
    /** The compaction settings now (Stage 3.9x; {}: pi-durable's defaults): the top-bar meter's thresholds use them. */
    compaction: compactionNow,
    /** The unmasked live registry (provider directory, sign-in flows); requests go through `models`. */
    registry: base, credentials: store,
    /** Which sessions work and when each last finished (activity.ts): list rows' busy / endedAt. The server follows the
     * task graph (activity.follow); until then every row is idle. */
    activity,
    /** Kill the session's running goal check, if one runs (Stop): its run then ends without a next message. */
    cancelGoalCheck: (id: string): boolean => { const ac = goalChecks.get(String(id)); ac?.abort(); return !!ac; },
    /** The server shuts down (before it stops the sandboxes): a check killed now is cut off, not a result (shutdownCut). */
    closeGoals: (): void => { goalsClosing = true; },
    /** The durable task behind each schedule (addSchedule creates one per schedule). */
    scheduleTask,
    /**
     * Move queued message `sid` to "steer" / "followUp", or send it now ("interrupt"), under the session lock (Stage 3.8c,
     * src/queue-move.ts): "moved" | "gone" | "changing" | "not_movable"; SessionGone for a deleted session.
     */
    /**
     * A person's "@<agent> <work>" (Stage 3.9l, D174, src/subagents.ts spawnByPerson): the definition's subagent started
     * in `conv` at once; {name, sessionId} or {refuse} (nothing made). `text`: what the person wrote, for its card.
     */
    callAgent: (conv: any, agentName: string, message: string, text: string, requestId: string) => subagents.spawnByPerson(conv, context, agentName, message, text, requestId),
    /** The stall watch's news for a subagent's parent (Stage 5.0g, D265, src/features/stall-watch.ts; subagents.ts tellStalled). */
    tellSubagentsStalled: (parentId: string, news: readonly StallNews[]) => subagents.tellStalled(parentId, news, context),
    /** A person's retry and cancel of a workflow (Stage 5.2h, D276, src/features/workflows.ts; src/workflows.ts). */
    workflows: { retry: (conv: any, run: string, nodes: unknown) => subagents.workflows.retry(conv, context, run, nodes), cancel: (conv: any, run: string, nodes: unknown) => subagents.workflows.cancel(conv, context, run, nodes) },
    /** The stall watch's news for a team's lead (Stage 5.0i, D265; teams.ts tellStalled). */
    tellTeamStalled: (leadId: string, news: readonly StallNews[]) => teams.tellStalled(leadId, news, context),
    moveQueued: (conv: any, sid: number, mode: MoveMode): Promise<MoveResult> => withSessionLock(String(conv.id), () => queueMove.move(conv, sid, mode)),
    /** The durable task a queued message's Interrupt makes (moveQueued; tests rerun it as a restart would). */
    queueInterruptTask: queueMove.task,
    /** The composer's Interrupt (Stage 5.0a, D262): sendMessage's how.interrupt (src/queue-move.ts interrupter). */
    interrupter: queueMove.interrupter,
    /** What a person's Stop held (Stage 5.0d, D263; src/queue-hold.ts): hold, send, edit, drop, view. */
    held: queueHold,
    /** PR watch (Stage 3.3j, src/pr-watch.ts): start / stop / stopAll / get / list / view, attach (the server); undefined without opts.prWatch. */
    prWatch,
    /** PR comment (Stage 3.5b, src/pr-comment.ts): list / post / reject / field, attach (the server); undefined without opts.prComment. */
    prComment,
    /** Wait until the running title requests (Stage 2.5r) are done (tests; the shutdown, after closeTitles). */
    settleTitles: async (): Promise<void> => { while (titleJobs.size) await Promise.allSettled([...titleJobs.values()]); },
    /** The server shuts down: running title requests are aborted and new ones not started. */
    closeTitles: (): void => { titlesClosing = true; for (const ac of titleAborts) ac.abort(); },
    /** (Stage 5.2d) Wait until the progress jobs are done (tests; the shutdown, after closeProgress). */
    settleProgress: async (): Promise<void> => { while (progressJobs.size) await Promise.allSettled([...progressJobs.values()]); },
    /** (Stage 5.2d) The server shuts down: no new progress job starts (one under way still writes). */
    closeProgress: (): void => { progressClosing = true; },
    /** (Stage 5.2d) Hide the session's lists (POST /api/sessions/:id/progress {clear: true}): an empty doc; false for no session. */
    clearProgress: (cid: unknown): Promise<boolean> => { let ok = false; return progressQueue(String(cid), async () => { ok = await progressWrite(cid, (d) => { delete d.answer; delete d.tool; return true; }); }).then(() => ok); },
    /** Prompt cache warming (Stage 3.9w, D181, src/cache-keeper.ts): setAllowed (the spend check), recheck, status, close. */
    cacheKeeper: cacheKeeper.keeper,
    /** The harness clock (AgentOptions.now): when.ts reads times against it. */
    now: (): number => (opts.now ?? Date.now)(),
    /** PiP's tools and tasks (Stage 3.3h; AgentOptions.pip): src/features/pip.ts attaches the server's part. */
    pip,
    /** The MCP tools (Stage 3.7f; AgentOptions.mcp): the project extensions, the section; undefined without opts.mcp. */
    mcp: mcpTools,
    /** A list row's tags from its meta, only while the "session-tags" switch is on (Stage 3.8h, D151; rowOf through statusOf). */
    rowTags: (m: any): { tags?: string[] } => (ext.isEnabled(SESSION_TAGS_EXTENSION) ? tagsField(m) : {}),
  };
}
/** The goal hook's memos in the generation task (pi-pocket's CHECK_MEMO / STARTED_MEMO): a restart never runs it twice. */
const GOAL_CHECK_MEMO = "piayn.goal-check";
const GOAL_STARTED_MEMO = "piayn.goal-check-started";

export type Agent = Awaited<ReturnType<typeof openAgent>>;

/** A session's current code mode, from its resolved agent (conv.agent()): no codemode extension = off, only codemode
 * and tools scripts cannot call offered = only (codemode.ts onlyOffered), else on. */
export function currentCodeMode(cur: any): EffectiveCodeMode {
  if (!(cur?.extensions ?? []).some((e: any) => e?.name === "codemode")) return "off";
  return onlyOffered(cur?.tools) ? "only" : "on";
}
/**
 * The tools code mode "only" keeps offered besides `codemode` (Stage 4.7o, D227, after pi-pocket (MIT) c9eb90cb, which
 * keeps ask and memory): the tools scripts cannot call (callers ["model"]: their cards read the call's details, they wait
 * for a person, or they start or message other sessions), so "only" does not lose them. A name not installed or not
 * enabled (a switch off, a subagent's removed tools) offers nothing. archify waits for /skill:archify (onlyModelTools).
 * tests/codemode.test.ts checks that every model-only tool in src/ is here.
 */
export const ONLY_KEPT_TOOLS: readonly string[] = [ASK_TOOL, REMEMBER_TOOL, SUBAGENT_TOOL, TEAM_TOOL, DESIGN_TOOL, PR_WATCH_TOOL, PR_COMMENT_TOOL];
/** "only"'s pi-durable modelTools: exactly codemode and ONLY_KEPT_TOOLS, with archify once the session sent /skill:archify. */
export function onlyModelTools(archify: boolean): { name: string }[] {
  return [CODEMODE_TOOL_NAME, ...ONLY_KEPT_TOOLS, ...(archify ? [ARCHIFY_TOOL] : [])].map((name) => ({ name }));
}
/**
 * The offered-tools filter (pi-durable modelTools) for code mode off / on (Stage 4.1j, D198): "on" removes
 * SCRIPT_ONLY_TOOLS (scripts still call them); `add` keeps the deferred tools `cur` offers now (tool_search's loads) and
 * loads archify once the session has sent /skill:archify. null: pi-durable's default (every tool but deferred ones).
 */
export function offeredFilter(mode: "off" | "on", cur: any, archify: boolean): { remove?: { name: string }[]; add: { name: string }[] } | null {
  const add: { name: string }[] = (cur?.tools ?? []).filter((t: any) => t?.deferred === true && t?.name !== ARCHIFY_TOOL).map((t: any) => ({ name: String(t.name) }));
  if (archify) add.push({ name: ARCHIFY_TOOL });
  if (mode === "off") return add.length ? { add } : null;
  return { remove: Object.keys(SCRIPT_ONLY_TOOLS).map((name) => ({ name })), add };
}
/**
 * Whether `cur` offers its tools as offeredFilter (onlyModelTools for "only") would for `mode`: "on" offers none of
 * SCRIPT_ONLY_TOOLS, and a session that sent /skill:archify is offered archify when it is installed (not waiting in
 * `deferred`).
 */
export function offeredAsWanted(cur: any, mode: EffectiveCodeMode, archify: boolean): boolean {
  if (mode === "only") return !(archify && (cur?.deferred ?? []).some((t: any) => t?.name === ARCHIFY_TOOL));
  const offered = new Set<string>((cur?.tools ?? []).map((t: any) => String(t?.name)));
  if (mode === "on" && Object.keys(SCRIPT_ONLY_TOOLS).some((n) => offered.has(n))) return false;
  if (archify && (cur?.deferred ?? []).some((t: any) => t?.name === ARCHIFY_TOOL)) return false;
  return true;
}
/** Whether the session runs an answer now (pi.live run): a code mode change waits for an idle session. */
async function sessionBusy(conv: any): Promise<boolean> {
  try { return await conv.commit(async (tx: any) => (await tx.doc(LiveDoc, conv.id)).run !== undefined, context); } catch { return true; }
}

/**
 * Whether the session has work going on: an answer running (sessionBusy) or messages waiting in its queue (steer /
 * followUp; a queued write is pi-durable's own and is not counted). Project delete refuses such a project
 * (project_busy). Fail closed: a session that cannot be read counts as working.
 */
export async function sessionWorking(conv: any): Promise<boolean> {
  try {
    return await conv.commit(async (tx: any) => (await tx.doc(LiveDoc, conv.id)).run !== undefined
      || (await tx.doc(InboxDoc, conv.id)).items.some((i: any) => i.mode !== "write"), context);
  } catch { return true; }
}

/**
 * Does the session's model take images, and within which limits (pi-durable's read tool, tools/read.js, does the
 * same, but defaults to vision for an unknown model; here an unknown model gets no image parts).
 */
export async function imageInput(agent: Pick<Agent, "models">, conv: any, next?: ModelRef): Promise<ModelImageInput> {
  // the model the message will go to (the server's default is applied on send), else the session's stored one
  const ref = next ?? (await conv.agent(context))?.model;
  let m: any;
  try { m = ref && (agent.models as any).getModel(ref.provider, ref.modelId); } catch { m = undefined; }
  return imageLimitsOf(m);
}

/** Session titles: 1-80 characters after collapsing whitespace (the automatic first-message title uses 80 too). */
export const TITLE_MAX = 80;
/** The session was deleted (or is not a piayn session) meanwhile; the server answers 404. */
export class SessionGone extends Error {}
/** A rename with an unusable title; the server answers 400 with the message. */
/** A title refused by renameSession; code (+ params) is what the web UI shows in its own language. */
export class TitleInvalid extends Error {
  constructor(message: string, readonly code: string, readonly params?: Record<string, unknown>) { super(message); }
}

// Per-session in-process lock (one process per home, flock): send, rename, archive and delete of the same session run
// one after another. A message that passed getSession can then never be submitted after a delete committed its flag
// and aborted the session (it would start a run in a hidden session nobody can open or stop).
const locks = new Map<string, Promise<unknown>>();
export function withSessionLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return run;
}

/**
 * A send refused by a send gate (registerSendGate): {error, code} with `status` over HTTP. `until` settles when the
 * reason is gone (a scheduled message waits for it instead of failing: sendScheduled).
 */
export class SendRefused extends Refusal {
  constructor(message: string, code: string, status = 409, readonly until?: Promise<unknown>) { super(code, status, message); }
}
/**
 * Sends with `send` (a sendMessage) and, while a send gate refuses it saying when it is over (SendRefused with `until`:
 * a "!" command, PiP's switch off), waits for that and tries again (Stage 5.5d, review S6: the scheduled message's, the
 * linked sessions' and PiP's copies). The wait ends early when `signal` aborts (that refusal is thrown) or after
 * `waitMs` (then the next refusal is thrown). Any other error, a refusal without `until`, or `wait: false`: thrown at
 * once, after `giveUp` (not called for a refusal thrown after a wait).
 */
export async function sendWaiting<T>(send: () => Promise<T>, o: { signal?: AbortSignal; waitMs?: number; wait?: boolean; giveUp?: (e: unknown) => Promise<void> | void } = {}): Promise<T> {
  const signal = o.signal;
  const end = o.waitMs !== undefined ? Date.now() + o.waitMs : Infinity;
  for (;;) {
    try { return await send(); }
    catch (e) {
      if (o.wait === false || !(e instanceof SendRefused) || !e.until || signal?.aborted || Date.now() >= end) {
        await o.giveUp?.(e);
        throw e;
      }
      await new Promise<void>((resolve) => {
        const timer = end === Infinity ? undefined : setTimeout(() => done(), Math.max(0, end - Date.now()));
        const done = () => { if (timer) clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
        signal?.addEventListener("abort", done, { once: true });
        e.until!.then(done, done);
      });
      if (signal?.aborted) throw e;
    }
  }
}
/**
 * Send gates (Stage 3.1c): work other than an answer that keeps a session's folder busy (a "!" command,
 * src/features/shell.ts). sendMessage asks every gate under the session lock, before anything is stored, so a gate's
 * owner that takes the same lock to start its work (withSessionLock) never overlaps a run a send starts. Every path
 * that starts a run goes through sendMessage (POST /messages, plan approval, scheduled messages); a goal's next message
 * continues a run that is still live (onYield), so it never starts one. Module-level, keyed by the conversation id,
 * like the session locks. Returns the unregister function.
 * `occupies: false` (Stage 3.4i): a gate that only refuses runs (Spend's token limits, src/features/spend.ts) and keeps
 * no work of its own in the folder: sendMessage asks it, sendRefusal / sessionOccupied do not (an over-limit session
 * can still switch its branch, remove its worktree, be in a deleted project).
 */
const sendGates = new Map<(conversationId: string) => SendRefused | undefined, { occupies: boolean }>();
export function registerSendGate(gate: (conversationId: string) => SendRefused | undefined, opts: { occupies?: boolean } = {}): () => void {
  sendGates.set(gate, { occupies: opts.occupies !== false });
  return () => { sendGates.delete(gate); };
}
function checkSendGates(conversationId: string): void {
  for (const gate of sendGates.keys()) { const r = gate(conversationId); if (r) throw r; }
}
/**
 * What a send gate says of the session now (Stage 3.2i): its refusal while work of its own keeps the folder busy (a "!"
 * command), else undefined. For a check that must not change the folder under that work (a branch switch,
 * src/features/branches.ts), made under the session lock as sendMessage's. Only the occupying gates (not `occupies: false`).
 */
export function sendRefusal(conversationId: string): SendRefused | undefined {
  for (const [gate, o] of sendGates) { if (!o.occupies) continue; const r = gate(conversationId); if (r) return r; }
  return undefined;
}
/**
 * Does the session work in its folder (Stage 3.3a)? An answer running or messages waiting (sessionWorking), or a send
 * gate's own work (a "!" command, src/features/shell.ts: it holds the session lock only while it starts, so a lock
 * alone does not keep a checkout, a revert or a worktree removal from changing the files under it). For checks that
 * must not change or remove the session's folder: branch switch, Remove worktree, Changes revert, project delete.
 * sessionWorking stays the answer-only test (plan approval leaves a running command to sendMessage's gate:
 * shell_running). Fail closed like sessionWorking.
 */
export async function sessionOccupied(conv: any): Promise<boolean> {
  return !!sendRefusal(String(conv.id)) || await sessionWorking(conv);
}
/**
 * Person-message hooks (Stage 3.3g): run when a person sends a typed message (POST /api/sessions/:id/messages awaits
 * notePersonMessage once the message passed its checks, right before sendMessage, so what a hook changes is in place
 * before the run it starts), not for messages the server sends on its own (scheduled, webhook, a plan's approval,
 * subagents' reports, team messages) nor a resend. Agent Teams sets its relay count back to 0 (a person is in the loop
 * again); MCP's unattended gate notes the session (Stage 3.7g: sendMessage opens the gate once the message is admitted).
 * A hook's failure is ignored. Returns the unregister function.
 */
const personHooks = new Set<(conversationId: string) => Promise<void> | void>();
/** Sessions where a person's message was noted and its sendMessage has not run yet (the unattended gate, Stage 3.7g). */
const mcpPersonNoted = new Set<string>();
export function onPersonMessage(hook: (conversationId: string) => Promise<void> | void): () => void {
  personHooks.add(hook);
  return () => { personHooks.delete(hook); };
}
export async function notePersonMessage(conversationId: string): Promise<void> {
  await Promise.allSettled([...personHooks].map((hook) => Promise.resolve().then(() => hook(String(conversationId)))));
}
/**
 * Model-changed hooks (Stage 3.5u, D123): run when a person changes a session's model (POST /api/sessions/:id/model:
 * setSessionModel awaits noteModelChanged after its lock is released, for a model of its own and for {follow: true}), so
 * the state fields that compare it with a linked session's (subagents' and team members' model chips) are reloaded at
 * once. Not for a model the server switches by itself (a session following the default moves at its next run). A
 * hook's failure is ignored. Returns the unregister function.
 */
const modelHooks = new Set<(conversationId: string) => Promise<void> | void>();
export function onModelChanged(hook: (conversationId: string) => Promise<void> | void): () => void {
  modelHooks.add(hook);
  return () => { modelHooks.delete(hook); };
}
async function noteModelChanged(conversationId: string): Promise<void> {
  await Promise.allSettled([...modelHooks].map((hook) => Promise.resolve().then(() => hook(String(conversationId)))));
}
/**
 * Session-deleted hooks (Stage 3.1c): run by deleteSessionLocked once the tombstone is committed (new requests already
 * 404), before the session is aborted, so work of its own (a "!" command) ends before the server removes its worktree
 * folder. Every delete path goes through deleteSessionLocked (the session route, a project's delete, a new session
 * whose worktree failed). A hook's failure is ignored. Returns the unregister function.
 * `after` (Stage 3.2h): run by deleteSession once the session's lock is released (the session already aborted), before
 * it returns: for work that takes OTHER sessions' locks (a parent's delete deletes its subagents), which must never be
 * taken while this one's is held (a lock-order cycle with a caller holding several, src/features/branches.ts). A caller
 * of deleteSessionLocked itself runs none of them (a session made moments ago, whose worktree failed, has no such work).
 */
const deleteHooks = new Set<(conversationId: string) => Promise<void>>();
const afterDeleteHooks = new Set<(conversationId: string) => Promise<void>>();
export function onSessionDeleted(hook: (conversationId: string) => Promise<void>, opts: { after?: boolean } = {}): () => void {
  const set = opts.after ? afterDeleteHooks : deleteHooks;
  set.add(hook);
  return () => { set.delete(hook); };
}

/** The server's title rule (public/lib.js normalizeTitle is the same, for the UI): throws TitleInvalid. */
export function normalizeTitle(raw: unknown): string {
  if (typeof raw !== "string") throw new TitleInvalid("title must be a string", "title_required");
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t) throw new TitleInvalid("title is required", "title_required");
  if (t.length > TITLE_MAX) throw new TitleInvalid(`title is longer than ${TITLE_MAX} characters`, "title_too_long", { max: TITLE_MAX });
  // unreachable at 80 characters; kept so every stored user text goes through the same fail-closed scan as messages
  if (scanExhausted(t)) throw new TitleInvalid("title cannot be scanned for secrets", "title_unscannable");
  return t;
}

// One list row. The title is display-masked again on the way out (cheap at <= 80 characters): a login token registered
// after the title was stored is masked too, so nothing leaves the server unmasked.
// `of` maps the meta to its project id (Agent.projectOf; without it the legacy mapping is unknown: projectOf(m)).
// `status` adds busy / endedAt (Stage 2.5c, Agent.activity): only while it works, once a run ended in this process.
type ProjectOfFn = (m: any) => string;
// `status` also adds the row's tags while the switch is on (Stage 3.8h, Agent.rowTags: it reads the meta).
type StatusFn = (id: string, m?: any) => RowStatus & { tags?: string[] };
/** (Stage 5.2d, D274) A list row's plan progress: the numbers SessionMeta.progress holds (written with the lists). */
const progressField = (m: any): { progress?: ProgressRow } => {
  const p = m?.progress, n = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;
  return p && n(p.done) && n(p.total) && p.total > 0 && p.done <= p.total ? { progress: { done: p.done, total: p.total, ...(n(p.blocked) && p.blocked > 0 ? { blocked: p.blocked } : {}) } } : {};
};
const rowOf = (of: ProjectOfFn, id: string, m: any, status?: StatusFn) => ({ id, title: maskAll(m?.title || "") || "(untitled)", createdAt: m?.createdAt ?? 0, updatedAt: m?.updatedAt ?? 0, archived: !!m?.archivedAt, projectId: of(m), ...worktreeField(m), ...forkedField(m), ...linkField(m), ...(m?.plan?.on === true ? { plan: true } : {}), ...(m?.goal?.command ? { goal: true } : {}), ...progressField(m), ...status?.(id, m) });
const statusOf = (agent?: Partial<Pick<Agent, "activity" | "rowTags">>): StatusFn | undefined => {
  const a = agent?.activity, tg = agent?.rowTags;
  return a || tg ? (id, m) => ({ ...a?.field(id), ...tg?.(m) }) : undefined;
};
/** The session's list row (as GET /api/sessions shows it). */
export async function sessionRow(agent: Agent, conv: any) {
  return rowOf(agent.projectOf, String(conv.id), await agent.harness.snapshot(SessionMeta, conv.id, context), statusOf(agent));
}
/** A session's worktree for the browser (rows, /state): the branch (masked like any repository text), or nothing. */
export const worktreeField = (m: any): { worktree?: { branch: string } } =>
  m?.worktree && typeof m.worktree.branch === "string" ? { worktree: { branch: maskAll(m.worktree.branch) } } : {};
/** A fork's source for the browser (rows): {sessionId, entryId}, or nothing. */
export const forkedField = (m: any): { forkedFrom?: ForkedFrom } => {
  const f = m?.forkedFrom;
  return f && typeof f.sessionId === "string" && Number.isSafeInteger(f.entryId) ? { forkedFrom: { sessionId: f.sessionId, entryId: f.entryId } } : {};
};
/**
 * A team member's link for its list row (Stage 3.4w, D113: the sidebar's team mark): {kind: "team", sessionId (its lead),
 * name}, or nothing (a subagent's link, which `?all=1` lists, too; a member whose lead was deleted, its link `ended`:
 * Stage 3.5v, D124). From the meta the row reads anyway: no extra read.
 */
export const linkField = (m: any): { link?: { kind: "team"; sessionId: string; name: string } } =>
  m?.parent && linkKind(m.parent) === "team" && NUM_ID.test(String(m.parent.sessionId)) && !m.parent.ended ? { link: { kind: "team", sessionId: String(Number(m.parent.sessionId)), name: maskAll(String(m.parent.name ?? "")) } } : {};
/** A session of the old default project: no stored projectId, or "default" (legacy.ts). */
export const isLegacySession = (m: any): boolean => !(typeof m?.projectId === "string" && m.projectId && m.projectId !== "default");
/**
 * The session's project id: its stored projectId; for a session of the old default project, `legacy` (the project that
 * took it over, legacy.ts), else "" (it belongs to no project: listed under a stand-in group, its tools refused).
 */
export const projectOf = (m: any, legacy?: string): string => (isLegacySession(m) ? legacy ?? "" : m.projectId);

// The list holds the 200 most recent matching sessions. Conversations are scanned newest first in pages of 200 until
// 200 rows match, the scan ends, or 5000 conversations were looked at: archived and deleted sessions (and subagent
// conversations) no longer take the active list's slots, and the cap bounds the cost (one snapshot per conversation;
// measured with a warm cache at Stage 5.3h: 5000 in about 5-11 ms, ?archived=1 of a 6000-conversation home — 0.6-1 s
// before Stage 5.3e, when every snapshot made the compaction settings again; qa.sh checks /api/sessions stays under
// 0.5 s). A per-project list
// (?project=, the sidebar's Projects view when the global list stopped short) scans without the cap: otherwise a project
// whose sessions are older than the cap would look empty. `more` (Stage 5.0b): the list stopped short (200 rows, or the
// cap) — the page must not take it for every session (it counted rows before: 300 sessions with 5 subagents each gave
// 166 rows at the old cap of 1000, so the older sessions' drafts were pruned and their projects never loaded).
const LIST_MAX = 200, SCAN_MAX = 5000;
/** `all`: also subagents (meta.parent, Stage 3.2h; links.ts hiddenLink: every link but a team member's), which the list
 * leaves out by default (their parent shows them). {rows, more}: see above (GET /api/sessions). */
export async function listSessionPage(agent: Agent, opts: { archived?: boolean; projectId?: string; all?: boolean; scanMax?: number } = {}): Promise<{ rows: ReturnType<typeof rowOf>[]; more: boolean }> {
  const out: ReturnType<typeof rowOf>[] = [];
  let cursor: any, scanned = 0, more = false;
  const status = statusOf(agent);
  const cap = opts.projectId !== undefined ? Infinity : opts.scanMax ?? SCAN_MAX; // (scanMax: tests)
  scan: for (;;) {
    if (out.length >= LIST_MAX || scanned >= cap) { more = true; break; }
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (scanned >= cap || out.length >= LIST_MAX) { more = true; break scan; }
      scanned++;
      if (c.owner) continue; // subagent conversations are not top-level sessions
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      // not created through piayn (getSession 404s these), deleted, or in the other list
      if (!meta?.createdAt || meta.deletedAt || !!meta.archivedAt !== !!opts.archived) continue;
      if (hiddenLink(meta.parent) && !opts.all) continue;
      if (meta.pip) continue; // PiP's own conversation (Stage 3.3h): never a row, also not with `all`
      if (opts.projectId !== undefined && agent.projectOf(meta) !== opts.projectId) continue;
      out.push(rowOf(agent.projectOf, String(c.id), meta, status));
    }
    if (!page.next) break;
    cursor = page.next;
  }
  return { rows: out.sort((a, b) => b.updatedAt - a.updatedAt || Number(b.id) - Number(a.id)), more };
}
/** listSessionPage's rows alone (PiP's sessions tool, Priority, tests). */
export async function listSessions(agent: Agent, opts: { archived?: boolean; projectId?: string; all?: boolean } = {}) {
  return (await listSessionPage(agent, opts)).rows;
}

/**
 * Sessions per project for the settings tab and remove: {active, archived} of every non-deleted session, keyed by
 * project id. One scan of every conversation, with no cap: deletes are tombstones, so a capped scan would leave every
 * remove refused forever once a home had more conversations than the cap (the scan is one snapshot per conversation;
 * remove is rare). `complete` stays in the shape (always true) for the countsComplete field.
 */
export async function countByProject(agent: Agent): Promise<{ counts: Map<string, { active: number; archived: number }>; complete: boolean }> {
  const counts = new Map<string, { active: number; archived: number }>();
  let cursor: any;
  for (;;) {
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (c.owner) continue;
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      if (!meta?.createdAt || meta.deletedAt) continue;
      const k = agent.projectOf(meta);
      const n = counts.get(k) ?? { active: 0, archived: 0 };
      if (meta.archivedAt) n.archived++; else n.active++;
      counts.set(k, n);
    }
    if (!page.next) return { counts, complete: true };
    cursor = page.next;
  }
}

/**
 * Every non-deleted session of a project, active and archived (project delete: the ids, and whether each is archived
 * for the expected-counts check). One scan with no cap, like countByProject: a capped scan would leave older sessions
 * behind.
 */
export async function projectSessions(agent: Agent, projectId: string): Promise<{ id: string; archived: boolean }[]> {
  const ids: { id: string; archived: boolean }[] = [];
  let cursor: any;
  for (;;) {
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (c.owner) continue;
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      if (meta?.createdAt && !meta.deletedAt && agent.projectOf(meta) === projectId) ids.push({ id: String(c.id), archived: !!meta.archivedAt });
    }
    if (!page.next) return ids;
    cursor = page.next;
  }
}

/**
 * A new session in a project: the conversation's cwd is the project's root (realpath) and meta.projectId its id. A
 * plain path (tests of a bare agent) stores no projectId: the shape of a session of the old default project. It starts
 * with the default it follows (defaultFor: --model > the project's default > the global one); every send picks again.
 */
export async function createSession(agent: Agent, project: string | { id: string; path: string }) {
  const p = typeof project === "string" ? { id: "", path: project } : project;
  const d = agent.defaultFor(p.id || undefined);
  const model = d.model ?? agent.model;
  // the project's MCP extension (Stage 3.7f) selected from the start, whether it has tools now or later
  const mcp = agent.mcpSelection(p.id || undefined);
  if (mcp.length) agent.mcp?.installed(p.id);
  const conv = await agent.harness.createConversation({ ownership: { kind: "ownerless" }, agent: { model, thinkingLevel: (d.thinkingLevel ?? agent.defaultThinking(model)) as any, cwd: p.path, ...(mcp.length ? { extensions: { add: mcp } } : {}) } }, context);
  const now = Date.now();
  const own = p.id ? { projectId: p.id } : {};
  await conv.commit(async (tx: any) => { Object.assign(await tx.doc(SessionMeta, conv.id), { title: "", createdAt: now, updatedAt: now, ...own }); }, context);
  return conv;
}
/** The session's project id (agent.projectOf: "" when it belongs to none). */
export async function sessionProject(agent: Agent, conv: any): Promise<string> {
  return agent.projectOf(await agent.harness.snapshot(SessionMeta, conv.id, context));
}

export async function getSession(agent: Agent, id: string) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) return undefined;
  const conv = await agent.harness.conversation(n as any, context).catch(() => undefined);
  if (!conv) return undefined;
  const meta = await agent.harness.snapshot(SessionMeta, conv.id, context);
  // Only sessions created through piayn and not deleted: the single predicate, so every per-session route answers 404
  // for a deleted one. Archived sessions are returned (they stay openable via #id).
  return meta?.createdAt && !meta.deletedAt ? conv : undefined;
}

/**
 * Input the server refuses to store (the login-token scan could not cover it; see mask.ts, fail closed). Over HTTP this
 * is unreachable in practice: a message body over 200 KB gets 413 first, and 200 KB cannot exhaust the 1.5 M-hash
 * budget (at most ~200 K windows). It guards direct callers and any future larger limit.
 */
export class InputRejected extends Error {
  readonly code = "input_unscannable";
}

/**
 * What a message sent while the session works does (pi-durable's inbox, inbox.js / generation.js boundaries):
 * - "steer": placed at the next boundary, i.e. right after the current tool round, inside the running answer (or at
 *   its end if no tool runs any more). The old (and default) behavior.
 * - "followUp": placed only once the answer has ended; each one then starts its own run, one per turn, in send order.
 * An idle session places the message at once either way (a run starts in the same commit).
 */
export type WhenBusy = "steer" | "followUp";
/**
 * Queued (not yet placed) inputs per session. The SSE stream sends every queued text on every change (summarize), so
 * the queue is bounded: 10 x the 4000-character preview, not an unbounded pile of 200 KB messages.
 */
export const MAX_QUEUED = 10;
export class QueueFull extends Error {
  readonly code = "queue_full";
  readonly params = { max: MAX_QUEUED };
}
/** The composer's Interrupt (Stage 5.0a, D262): the queue kept changing while its request ids were read (409). */
export class QueueChanging extends Error {
  readonly code = "queue_changing";
}
/** The composer's Interrupt (Stage 5.0a, D262): its task ended without sending the message (409; a retry makes a new one). */
export class InterruptNotSent extends Error {
  readonly code = "interrupt_not_sent";
}

// The read tool cuts a line longer than its byte limit (50KB) mid-line: a base64url run ending at that cut may be the
// start of a token whose rest was cut off (no hash can recognize a prefix), so the run's last (up to) 42 characters are
// masked (also a tail that is the start of a known secret). Other truncation (by lines, or bytes at a line boundary)
// only outputs whole lines, which never split a token. The tool's hint `… | tail -c +N` (continue after the shown part)
// is moved back by the masked bytes, so continuing from it shows them (the rest of the line is read whole).
export function cutTail(call: any, result: any) {
  const t = result?.details?.truncation;
  if (call?.name !== "read" || !t?.firstLineExceedsLimit || !Array.isArray(result.output)) return result;
  const out = [...result.output];
  let removed = "";
  let cutText: { from: string; to: string } | undefined;
  for (let i = out.length - 1; i >= 0; i--) if (out[i]?.type === "text") { const c = cutTailOf(out[i].text); removed = c.removed; if (removed) cutText = { from: out[i].text, to: c.text }; out[i] = { ...out[i], text: c.text }; break; }
  if (!removed) return result;
  // (pi-durable 1.5, Stage 4.7j) read's structuredOutput is its text again (what a script's tools.read returns): the
  // same cut; any other string there is cut on its own
  const so = result.structuredOutput;
  const structured = typeof so !== "string" ? {} : { structuredOutput: so === cutText?.from ? cutText.to : cutTailOf(so).text };
  const bytes = Buffer.byteLength(removed, "utf8");
  const diagnostics = Array.isArray(result.diagnostics)
    ? result.diagnostics.map((d: any) => typeof d?.message === "string" && /tail -c \+\d+/.test(d.message)
      ? { ...d, message: `${d.message.replace(/tail -c \+(\d+)/, (_m: string, n: string) => `tail -c +${Number(n) - bytes}`)} (the last ${bytes} bytes shown were masked as [CUT-REDACTED]; this offset starts at them)` }
      : d)
    : result.diagnostics;
  return { ...result, output: out, ...structured, diagnostics };
}

/** What the upload layer adds to a message (Uploads.forMessage): references, image parts, the note for the model. */
export type MessageAttachments = { refs: AttachmentRef[]; images: ImageContent[]; note: string };

/**
 * What a send applies: the model and level, the code mode, and the configure change of the extension selection when the
 * mode differs or the project's MCP extension is to be selected (Stage 3.7f; the field keeps its old name).
 */
export type NextChoice = { model?: ModelRef; thinkingLevel?: string; codeMode?: EffectiveCodeMode; codeModeChange?: Record<string, unknown> };
/**
 * What a send applies to the session (Agent.chooseNext): its current model/level, whether it has its own model, and its
 * meta (the project whose default it follows).
 */
export type ChooseNext = (cur: any, modelSet: boolean, own?: OwnModel, meta?: any) => NextChoice;

const ownOf = (m: any): OwnModel | undefined => {
  const o = m?.ownModel;
  return o && typeof o.provider === "string" && typeof o.modelId === "string" ? { provider: o.provider, modelId: o.modelId, ...(typeof o.thinkingLevel === "string" ? { thinkingLevel: o.thinkingLevel } : {}) } : undefined;
};

/**
 * The session's meta.modelSet (false for a session without one), its own pick and its project fields (`meta`: what
 * chooseNext needs to find the project's default). `cur` (the conversation's model and level) is stored as the pick
 * when the session has its own model but no stored pick yet: done before a send may write a pin over the
 * conversation's model.
 */
async function readModelChoice(conv: any, cur?: { model?: ModelRef; thinkingLevel?: string }): Promise<{ modelSet: boolean; own?: OwnModel; meta: { createdAt: number; projectId?: string; pip?: true; archify?: true } }> {
  return conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const modelSet = m.modelSet === true;
    if (modelSet && !ownOf(m) && cur?.model) m.ownModel = { provider: cur.model.provider, modelId: cur.model.modelId, ...(cur.thinkingLevel ? { thinkingLevel: cur.thinkingLevel } : {}) };
    return { modelSet, own: modelSet ? ownOf(m) : undefined, meta: { createdAt: m.createdAt, ...(m.projectId !== undefined ? { projectId: m.projectId } : {}), ...(m.pip ? { pip: true as const } : {}), ...(m.archify === true ? { archify: true as const } : {}) } };
  }, context);
}

/** sendMessage's check of the text alone (InputRejected), also run by a resend before its fork exists (resendText). */
export function checkSendable(text: string): void {
  if (scanExhausted(text)) throw new InputRejected(`message refused: ${text.length} characters cannot be fully scanned for secrets (token scan budget); send it in smaller parts`);
}
/**
 * Sends a message. `thinkingLevel` / `model` are the default's; with `choose` (the server passes Agent.chooseNext) the
 * model and level are picked under the lock from the session's own state instead (a session with its own model keeps
 * it). Without either, the session's model and level stay as they are.
 */
/**
 * `command`: the text came from a typed prompt template or skill command (prompts.ts expandCommand, Stage 2.5e): the
 * session is titled by what was typed, and the entry (piayn.user) keeps it, so the transcript shows the command with
 * its expansion folded (userItem's `command`).
 * `scheduled`: a scheduled message going out (Stage 2.5k, schedules.ts): the model gets the text after SCHEDULED_PREFIX,
 * the entry (piayn.user) marks it, so the transcript shows the text alone with a "scheduled" mark (userItem). Its
 * `check` (Stage 4.9n; Stage 5.0l, D268: schedules.ts scheduleCheck) runs in the commit that would admit it (not for a
 * retry of an admitted request id): "late" throws ScheduleLate, "stale" (edited, paused, cancelled) ScheduleStale, and
 * nothing is written.
 * `input`: the input's entry kind and data instead (Stage 3.2h: subagents' reports to their parent, subagents.ts).
 * `how.interrupt` (Stage 3.8b, D145: POST /messages whenBusy "interrupt", a person's message only; Stage 5.0a, D262:
 * the queue stays): once every refusal of this send has passed (send gates, a deleted session), and when the session
 * works (a run, or queued messages) and `requestId` is not admitted yet (a retry must not stop the run its first
 * submission started), the commit that would admit the message instead takes the queue out and makes the interrupt task
 * with a receipt (src/queue-move.ts interrupter; the meta writes below in that commit too): the task stops only the run
 * seen now, sends the message, then queues the others again in their order with their modes. No queue cap (the others
 * leave the queue). A receipt already there (a retry, a second POST at the same moment, one after a restart) waits for
 * that task. The wait is outside the session lock (the task's stop takes it); the message's submission id then, or
 * InterruptNotSent (409 interrupt_not_sent) when the task sent nothing. A code mode change waiting for this send
 * applies from this message (Stage 5.1a: the task configures it after the stop, as for a send to an idle session).
 */
export function sendMessage(conv: any, text: string, o: SendOptions): ReturnType<typeof sendWith>;
/** The positional form (before Stage 5.5d; callers move to the options one by one). */
export function sendMessage(conv: any, text: string, requestId?: string, thinkingLevel?: ThinkingLevel, whenBusy?: WhenBusy, attachments?: MessageAttachments, model?: ModelRef, choose?: ChooseNext, command?: Expanded, scheduled?: SendOptions["scheduled"], input?: SendOptions["entry"], how?: { interrupt?: Interrupter; context?: string }): ReturnType<typeof sendWith>;
export function sendMessage(conv: any, text: string, ...a: any[]): ReturnType<typeof sendWith> {
  if (a[0] !== null && typeof a[0] === "object") return sendWith(conv, text, a[0]);
  const [requestId, thinkingLevel, whenBusy, attachments, model, choose, command, scheduled, entry, how] = a;
  return sendWith(conv, text, { requestId, thinkingLevel, whenBusy, attachments, model, choose, command, scheduled, entry, interrupt: how?.interrupt, context: how?.context });
}
/**
 * sendMessage's options (Stage 5.5d, review S6: in place of eleven positional arguments, most of them undefined at
 * most calls). `entry` is the input's entry (the doc above calls it `input`); `interrupt` and `context` are `how`'s.
 */
export type SendOptions = {
  requestId?: string; thinkingLevel?: ThinkingLevel; whenBusy?: WhenBusy; attachments?: MessageAttachments; model?: ModelRef; choose?: ChooseNext;
  command?: Expanded; scheduled?: { id: string; check?: (tx: any) => Promise<"ok" | "late" | "stale"> }; entry?: { kind: string; data: Record<string, unknown> };
  interrupt?: Interrupter; context?: string;
};
async function sendWith(conv: any, text: string, o: SendOptions) {
  let requestId = o.requestId;
  const { thinkingLevel, whenBusy = "steer", attachments, model, choose, command, scheduled, entry: input } = o;
  const how = { interrupt: o.interrupt, context: o.context };
  // a person's message noted by onPersonMessage (the unattended gate, Stage 3.7g): taken now, so one refused below
  // (InputRejected, SendRefused, QueueFull) opens nothing; only a send that looks like a person's takes the note
  // (an Interrupt keeps a receipt by its request id: one without gets its own, a person's as before)
  if (how.interrupt && requestId === undefined) requestId = `interrupt:${crypto.randomUUID()}`;
  const personNoted = mcpOrigin(requestId, input) === "person" && mcpPersonNoted.delete(String(conv?.id));
  const refs = attachments?.refs ?? [];
  checkSendable(text);
  // Under the session lock: a delete of this session runs entirely before or after this send (see withSessionLock).
  const out = await withSessionLock(String(conv.id), async (): Promise<{ id: string } | { task: number; started: boolean }> => {
    checkSendGates(String(conv.id)); // (SendRefused: a "!" command runs in the session, Stage 3.1c)
    // The server's thinking level and default model (saved default / --model) apply to every session that follows the
    // default, also ones created under an earlier setting: from this message on (a message steered into a running
    // answer: from the next request). A session with its own model (meta.modelSet, read here under the lock) keeps it.
    const cur = await conv.agent(context);
    const { modelSet, own, meta: read } = await readModelChoice(conv, cur);
    // (Stage 4.1j, D198) this send's /skill:archify loads the archify tool for its own turn (meta.archify is written below)
    const meta = command?.kind === "skill" && command.name === ARCHIFY_ID ? { ...read, archify: true as const } : read;
    const want: NextChoice = choose ? choose(cur, modelSet, own, meta) : modelSet ? {} : { model, thinkingLevel };
    const change: { thinkingLevel?: ThinkingLevel; model?: ModelRef } = {};
    if (want.thinkingLevel && cur.thinkingLevel !== want.thinkingLevel) change.thinkingLevel = want.thinkingLevel as ThinkingLevel;
    if (want.model && (cur.model?.provider !== want.model.provider || cur.model?.modelId !== want.model.modelId)) change.model = { provider: want.model.provider, modelId: want.model.modelId };
    // Code mode (tools and the system prompt) changes only between answers: a running one keeps its tools (a script it
    // runs, also one resumed after a restart, needs the codemode tool until it settles). A send while busy leaves it
    // for a later send. Only when the mode differs: every change restarts the provider's prompt cache.
    // (Stage 4.7m, D225) Busy or idle is decided by the admission itself, not by a check before it that a run's end could
    // overtake: with a mode change pending, the message first goes in with whenIdle "reject" (pi-durable 1.5: it steers
    // or queues into the running work, or is refused with ConversationIdle and writes nothing); refused, the session is
    // idle, so the mode is configured and the message goes in again, now starting its run with the new tools.
    const cmWanted = want.codeModeChange;
    if (change.thinkingLevel || change.model) await conv.configure(change, context);
    // User input is masked (execution level) before it is stored and before the model sees it. With attachments the
    // content is parts: the text (if any), the note listing the paths, then the image parts. Image base64 is NOT masked:
    // it must stay byte-exact, and forMessage refused images holding a known secret. The entry records only the
    // references (summarize shows them; the note and the image parts never reach the UI state).
    // (Stage 5.0u, D271) how.context: a part for the model after the typed text (PiP's message about a quoted passage:
    // where it comes from, src/pip.ts aboutContext); the entry's userText shows the first part only (userItem)
    const about = how.context ? [{ type: "text", text: maskExec(how.context) }] : [];
    const content = refs.length
      ? [...(text.trim() ? [{ type: "text", text: maskExec(text) }] : []), ...about, { type: "text", text: maskExec(attachments!.note) }, ...attachments!.images]
      : scheduled ? scheduledContent(text) : about.length ? [{ type: "text", text: maskExec(text) }, ...about] : maskExec(text);
    const cmd = command ? { command: { kind: command.kind, name: command.name, typed: maskExec(command.typed) } } : {};
    const sched = scheduled ? { scheduled: { id: String(scheduled.id) } } : {};
    // `input`: an entry of a feature's own kind (Stage 3.2h: a subagent report), its text the content
    const entry = input ? { entry: { kind: input.kind, data: input.data } } : refs.length || command || scheduled || about.length ? { entry: { kind: ATTACH_ENTRY_KIND, data: { userText: text.trim() ? 1 : 0, attachments: refs, ...cmd, ...sched } } } : {};
    const draft = { type: "input", content, requestId, whenBusy, ...entry };
    // One commit admits the message together with piayn's own meta writes (Stage 4.7m, D225: pi-durable 1.5's
    // Conversation.submit(tx, draft)), so a crash or a refusal leaves neither: no title, unattended gate or tool flag
    // without the message they were written for, and the queue cap is checked in the commit that queues.
    const interrupter = how.interrupt, requests = new Map<number, string | undefined>();
    let idleOnly = !!cmWanted;
    for (let attempt = 0; ; attempt++) {
      if (interrupter && requestId !== undefined) await interrupter.requestIds(conv, requests);
      const r: { again: true } | { full: true } | { idle: true } | { id: unknown } | { task: number; started: boolean } = await conv.commit(async (tx: any) => {
        // Deleted meanwhile: refused before anything else (a throw rolls the whole commit back).
        const m = await tx.doc(SessionMeta, conv.id);
        if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
        // Queue cap, read before the admission (table reads come before the commit's first table write, which the
        // admission is). A full queue returns before touching the meta, so title and updatedAt stay as they were. A
        // requestId that was already admitted is an idempotent retry (the admission returns that same submission and
        // writes nothing), so it is never refused. The cap bounds the display size of the state, not a security bound.
        // Queued writes (compaction summary, reset) are not the user's messages and do not count.
        const known = requestId !== undefined && await tx.submissionByRequest(conv.id, requestId);
        const queued = (await tx.doc(InboxDoc, conv.id)).items.filter((i: any) => i.mode !== "write").length;
        // (Stage 4.9n, D258; after pi-pocket (MIT) f23f6240) a windowed repeat whose window shut meanwhile: rolled back
        // (a retry of an admitted request id still goes through: it writes nothing)
        // (Stage 5.0l, D268) and one no longer its task's, or paused, the same way: an edit between the task's read and
        // this commit never lets the old text out
        if (!known && scheduled?.check) {
          const v = await scheduled.check(tx);
          if (v === "late") throw new ScheduleLate("its window is shut");
          if (v === "stale") throw new ScheduleStale("the schedule changed");
        }
        // an Interrupt (how.interrupt, Stage 5.0a): an earlier POST's task that has not sent yet is waited for; a working
        // session gets a new one below (the queue leaves with it, so no cap)
        const receipt = interrupter && !known && requestId !== undefined ? await interrupter.receipt(tx, conv, requestId) : undefined;
        if (receipt !== undefined) return { task: receipt, started: false };
        const run = interrupter && !known && requestId !== undefined ? (await tx.doc(LiveDoc, conv.id)).run?.taskId : undefined;
        const interrupting = interrupter && !known && requestId !== undefined && (queued > 0 || run !== undefined);
        if (!interrupting && !known && queued >= MAX_QUEUED) return { full: true };
        // a person's message opens the unattended gate (Stage 3.7g), but not ahead of a message that set it and is still
        // queued (its own turn has not started): those stay pending
        let stillQueued: string[] | undefined;
        if (personNoted && gateOf(m)) {
          stillQueued = [];
          for (const rid of gatePending(gateOf(m))) {
            if (rid === "" ? queued > 0 : (await tx.submissionByRequest(conv.id, rid))?.status === "queued") stillQueued.push(rid);
          }
        }
        let id: unknown, task: number | undefined;
        if (interrupting) {
          const made = await interrupter!.begin(tx, conv, m, { content, requestId: requestId!, ...(draft.entry ? { entry: draft.entry } : {}) }, requests, run === undefined ? undefined : Number(run));
          if (made === "again") return { again: true };
          task = made.task;
          // the gate's pending messages left the queue with the others and come back behind this one, renamed
          if (stillQueued) stillQueued = stillQueued.flatMap((rid) => (rid === "" ? (made.taken.others.length ? [""] : []) : made.taken.renamed.has(rid) ? [made.taken.renamed.get(rid)!] : []));
        } else {
          try { id = await conv.submit(tx, idleOnly ? { ...draft, whenIdle: "reject" } : draft); }
          catch (e) { if (idleOnly && e instanceof ConversationIdle) return { idle: true }; throw e; }
        }
        // a title the user set (rename) is never replaced by the first message
        // (an attachment-only message is titled by its file names)
        const titleSrc = command ? command.typed : text.trim() ? text : refs.map((r) => r.display).join(", ");
        if (!m.title && !m.titleSet) m.title = maskAll(titleSrc).replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
        if (m.archivedAt) delete m.archivedAt; // a new message brings an archived session back to the list
        m.updatedAt = Date.now();
        // the unattended gate (Stage 3.7g, D141): a message a person did not send sets it in the commit that queues it,
        // so its turn never runs ahead of the gate; one the cap above refused sets nothing
        if (stillQueued) openMcpGate(m, stillQueued);
        else noteMcpOrigin(m, requestId, input);
        // a message PiP relayed (Stage 3.7v): the pip_relay section from this turn on (who sent it; the gate is as above).
        // Not in a linked session (meta.parent): its parent's raw messages could carry the prefix, and a fork, which
        // drops the link but copies the flag, would read them as the owner's
        if (!m.parent && isPipRelay(text, scheduled, input)) m.pipRelayed = true;
        // the user's /skill:archify (Stage 3.9h, D170): the archify tool runs in this session from this turn on
        if (command?.kind === "skill" && command.name === ARCHIFY_ID) m.archify = true;
        // the user's /skill:design (Stage 4.0e, D189): the design tool runs in this session from this turn on (never PiP's)
        if (command?.kind === "skill" && command.name === DESIGN_EXTENSION && !m.pip) m.design = true;
        return task !== undefined ? { task, started: true } : { id };
      }, context);
      if ("full" in r) throw new QueueFull(`queue full: at most ${MAX_QUEUED} queued messages; wait or withdraw some`);
      if ("again" in r) { if (attempt >= 3) throw new QueueChanging("the queue keeps changing; try again"); continue; }
      if ("idle" in r) { idleOnly = false; await conv.configure(cmWanted, context); continue; }
      if ("task" in r) return r;
      return { id: String(r.id) };
    }
  });
  if ("id" in out) return out;
  const sent = await how.interrupt!.wait(conv, out.task, requestId!, out.started);
  if (sent === undefined) throw new InterruptNotSent("the Interrupt message could not be sent; try again");
  return { id: sent };
}

/** What a model check needs from the provider directory (server.ts passes ProviderDirectory). */
export type ProviderChecks = { isConfigured(providerId: string): Promise<boolean>; needsSignIn(providerId: string): boolean };
const choiceError = (code: string, status: number, message: string) => new ProviderError(code, status, message);

/**
 * The model the session's next message uses and whether it can be sent: GET /api/sessions/:id/model and the send gate.
 * model: null when nothing is configured (no default). available: the registry has the model, its provider is
 * configured and does not need a new sign-in.
 */
export async function sessionModelInfo(agent: Agent, conv: any, checks: ProviderChecks) {
  const cur = await conv.agent(context);
  const meta = await agent.harness.snapshot(SessionMeta, conv.id, context);
  const modelSet = meta?.modelSet === true;
  const next = agent.chooseNext(cur, modelSet, modelSet ? ownOf(meta) : undefined, meta);
  const ref = next.model;
  let state: "ok" | "model_unavailable" | "provider_unconfigured" | "needs_sign_in" = "ok";
  if (!ref) state = "provider_unconfigured";
  else {
    let m: any;
    try { m = agent.registry.getModel(ref.provider, ref.modelId); } catch { m = undefined; }
    if (!m) state = "model_unavailable";
    else if (ref.provider !== STUB_PROVIDER && !(await checks.isConfigured(ref.provider))) state = "provider_unconfigured";
    else if (checks.needsSignIn(ref.provider)) state = "needs_sign_in";
  }
  // vision: the model takes images (as /api/me's vision, for this session's model): the attach button and the
  // "images skipped" notice follow the open session
  let vision = false;
  try { vision = !!ref && !!(agent.models as any).getModel(ref.provider, ref.modelId)?.input?.includes("image"); } catch {}
  return {
    model: ref ? { provider: ref.provider, modelId: ref.modelId } : null,
    thinkingLevel: next.thinkingLevel ?? cur?.thinkingLevel ?? "off",
    codeMode: next.codeMode ?? "off", // the mode the session's next message runs with
    modelSet, pinned: !!agent.pinnedRef(), available: state === "ok", state, vision,
    // a session that follows the default: whose default it is (its project's, Stage 2.4d, or the global one)
    ...(!modelSet && !agent.pinnedRef() && ref ? { follows: agent.defaultFor(agent.projectOf(meta) || undefined).source === "project" ? "project" : "global" } : {}),
  };
}

/**
 * A model choice {provider, modelId, thinkingLevel?} checked as setSessionModel checks it (also POST /resend's model,
 * before its fork exists): the ref and the level clamped to the model (the model's default level when none is given).
 * ProviderError: model_pinned 409, unknown_model 400, bad_thinking 400, provider_unconfigured 409, needs_sign_in 409.
 */
export async function checkModelChoice(agent: Agent, input: any, checks: ProviderChecks): Promise<{ ref: ModelRef; thinkingLevel: string }> {
  if (agent.pinnedRef()) throw choiceError("model_pinned", 409, "the model is pinned with --model / PIAYN_MODEL");
  const provider = input?.provider, modelId = input?.modelId, level = input?.thinkingLevel;
  if (typeof provider !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(provider) || typeof modelId !== "string" || !/^[^\s\x00-\x1f\x7f]{1,256}$/.test(modelId)) {
    throw choiceError("unknown_model", 400, "that model is not available; reload the list");
  }
  let m: any;
  try { m = agent.registry.getModel(provider, modelId); } catch { m = undefined; }
  if (!m) throw choiceError("unknown_model", 400, "that model is not available; reload the list");
  if (level !== undefined && level !== null && (typeof level !== "string" || !(THINKING_LEVELS as readonly string[]).includes(level))) throw choiceError("bad_thinking", 400, "unsupported thinking level");
  if (provider !== STUB_PROVIDER && !(await checks.isConfigured(provider))) throw choiceError("provider_unconfigured", 409, "this model's provider is not set up");
  if (checks.needsSignIn(provider)) throw choiceError("needs_sign_in", 409, "sign-in expired; sign in again under Providers");
  const ref = { provider, modelId };
  return { ref, thinkingLevel: agent.clampThinking(ref, typeof level === "string" ? level : agent.defaultThinking(ref)) };
}
/**
 * Why a model cannot be used now, as a short English clause for the agent (Stage 3.4r: AgentOptions.linkedModels'
 * problem, a linked session's model), or undefined when it can: checked in checkModelChoice's order (the registry,
 * the provider set up, a sign-in that needs renewing). No pin check: the caller looks at the pin itself.
 */
export async function modelProblem(agent: Pick<Agent, "registry">, checks: ProviderChecks, ref: ModelRef): Promise<string | undefined> {
  let m: any;
  try { m = agent.registry.getModel(ref.provider, ref.modelId); } catch { m = undefined; }
  if (!m) return "it is not in the model list now";
  if (ref.provider !== STUB_PROVIDER && !(await checks.isConfigured(ref.provider))) return "its provider is not set up";
  if (checks.needsSignIn(ref.provider)) return "its sign-in expired";
  return undefined;
}
/**
 * Picks the session's own model ({provider, modelId, thinkingLevel?}) or makes it follow the default again
 * ({follow: true}). Checked like the default (ProviderError codes): model_pinned 409 (--model), unknown_model 400,
 * bad_thinking 400, provider_unconfigured 409, needs_sign_in 409; SessionGone when deleted. The level is clamped to the
 * model. A running answer switches at its next request (pi-durable looks the model up per request).
 */
export async function setSessionModel(agent: Agent, conv: any, input: any, checks: ProviderChecks) {
  // also {follow: true}: under a pin the session's own pick (kept for when the pin is gone) is not dropped
  if (agent.pinnedRef()) throw choiceError("model_pinned", 409, "the model is pinned with --model / PIAYN_MODEL");
  if (input?.follow === true) {
    await withSessionLock(String(conv.id), async () => {
      const meta = await conv.commit(async (tx: any) => {
        const m = await tx.doc(SessionMeta, conv.id);
        if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
        delete m.modelSet;
        delete m.ownModel;
        return { createdAt: m.createdAt, projectId: m.projectId, ...(m.pip ? { pip: true } : {}), ...(m.archify === true ? { archify: true } : {}) };
      }, context);
      const next = agent.chooseNext(await conv.agent(context), false, undefined, meta);
      const cm = next.codeModeChange && !(await sessionBusy(conv)) ? next.codeModeChange : {};
      if (next.model) await conv.configure({ model: next.model, ...(next.thinkingLevel ? { thinkingLevel: next.thinkingLevel } : {}), ...cm }, context);
    });
    await noteModelChanged(String(conv.id));
    return sessionModelInfo(agent, conv, checks);
  }
  const { ref, thinkingLevel } = await checkModelChoice(agent, input, checks);
  const { provider, modelId } = ref;
  await withSessionLock(String(conv.id), async () => {
    // the code mode for the new model (auto follows its toolMode), when the session is idle
    const cur = await conv.agent(context);
    const want = agent.codeModeFor(ref);
    // (PiP, Stage 3.3h: never code mode, as chooseNext)
    const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
    const pip = meta?.pip === true;
    // (the change keeps the project's MCP extension selected, Stage 3.7f)
    const tools = { cur, archify: meta?.archify === true };
    const cm = !pip && (currentCodeMode(cur) !== want || !offeredAsWanted(cur, want, tools.archify)) && !(await sessionBusy(conv)) ? agent.selectionChange(want, meta?.createdAt ? agent.projectOf(meta) : undefined, true, tools) : {};
    await conv.configure({ model: ref, thinkingLevel, ...cm }, context);
    await conv.commit(async (tx: any) => {
      const mm = await tx.doc(SessionMeta, conv.id);
      if (!mm.createdAt || mm.deletedAt) throw new SessionGone("no such session");
      mm.modelSet = true;
      mm.ownModel = { provider, modelId, thinkingLevel };
    }, context);
  });
  await noteModelChanged(String(conv.id));
  return sessionModelInfo(agent, conv, checks);
}

// Meta change of one live session under its lock; SessionGone if it was deleted meanwhile. Returns the row after it.
// The meta document is not part of the conversation view (pi-durable mounts only its own documents, view.js), so
// these changes fire no SSE update: the UI updates its own list, other tabs on their next list refresh.
async function changeMeta(conv: any, change: (m: any) => void, of: ProjectOfFn = (m) => projectOf(m), status?: StatusFn, locked = false) {
  const run = () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    change(m);
    return rowOf(of, String(conv.id), m, status); // plain values read from the draft after the change
  }, context);
  // `locked`: the caller holds the session lock already (it is not reentrant)
  return locked ? run() : withSessionLock(String(conv.id), run);
}

/**
 * Rename: the title is checked first (TitleInvalid, before any write), stored display-masked (mask, then cut, as in
 * summarize: a cut must never split a secret so that it no longer matches) and marked user-set. updatedAt is not
 * touched: renaming must not reorder the list.
 */
export async function renameSession(conv: any, raw: unknown, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity" | "rowTags">>) {
  const t = normalizeTitle(raw);
  return changeMeta(conv, (m) => { m.title = maskAll(t).slice(0, TITLE_MAX); m.titleSet = true; }, agent?.projectOf, statusOf(agent));
}

/**
 * Set the session's tags (Stage 3.8h, D151): `tags` already normalized (src/session-tags.ts normalizeTags); [] removes
 * them. Replaces the whole list in one commit under the session's lock; updatedAt is not touched (the list keeps its
 * order). PiP's own conversation has none (TagsRefused). Returns the row after it.
 */
export async function setSessionTags(conv: any, tags: readonly string[], agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity" | "rowTags">>) {
  return changeMeta(conv, (m) => {
    if (m.pip) throw new TagsRefused("PiP's conversation has no tags");
    if (tags.length) m.tags = [...tags]; else delete m.tags;
  }, agent?.projectOf, statusOf(agent));
}
/**
 * Design mode opened in the session (Stage 4.0a, D189: meta.design, see SessionMeta): set once, kept; PiP's own
 * conversation never gets it. Answers whether the session has it now. updatedAt is not touched.
 */
export async function markDesignOpened(conv: any): Promise<boolean> {
  let on = false;
  await changeMeta(conv, (m) => { if (!m.pip && m.design !== true) m.design = true; on = m.design === true; });
  return on;
}
/** setSessionTags on a session that cannot have tags (PiP's): 409 tags_not_here. */
export class TagsRefused extends Error { readonly code = "tags_not_here"; }

/**
 * The id of the submission admitted with `requestId` in this session, or undefined (an approval sent again with the
 * same requestId after the first one went through: POST /plan answers as it did then).
 */
export async function submittedRequest(conv: any, requestId: string): Promise<string | undefined> {
  const sub = await conv.commit((tx: any) => tx.submissionByRequest(conv.id, requestId), context); // reads only (as sendMessage's check)
  return sub ? String(sub.id) : undefined;
}

/** The session's plan mode for the browser (/state, the SSE state): {plan: {on, at}} while on, nothing while off. */
export async function sessionPlan(agent: Pick<Agent, "harness">, conv: any): Promise<{ plan?: PlanState }> {
  return planField((await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined) as any)?.plan);
}

/** (Stage 5.2d) The checklists found in sessions that never stored one, by session: its newest entry then, and the list. */
const scanned = new Map<string, { newest: number; list?: StepList }>();
const SCANNED_KEEP = 200;
/**
 * The checklist of the newest agent message among a session's PROGRESS_SCAN newest entries, for a session whose
 * ProgressDoc was never written (one from before Stage 5.2d): read only, never stored; kept while its newest entry is
 * the same.
 */
export async function scannedProgress(conv: any): Promise<StepList | undefined> {
  const id = String(conv.id);
  let page: any = await conv.entries({}, 50, undefined, context).catch(() => undefined);
  const newest = Number(page?.items?.[0]?.id ?? 0);
  const was = scanned.get(id);
  if (was && was.newest === newest) return was.list;
  let list: StepList | undefined, seen = 0;
  outer: while (page) {
    for (const e of page.items ?? []) {
      if (++seen > PROGRESS_SCAN) break outer;
      if (e?.kind !== "pi.assistant") continue;
      const found = parseChecklist(messageText(e.model?.[0]?.content));
      if (found) { list = { ...found, at: Number(e.model?.[0]?.timestamp) || 0, entry: Number(e.id) }; break outer; }
    }
    if (!page.next) break;
    page = await conv.entries({}, 50, page.next, context).catch(() => undefined);
  }
  scanned.delete(id);
  scanned.set(id, { newest, ...(list ? { list } : {}) });
  while (scanned.size > SCANNED_KEEP) scanned.delete(scanned.keys().next().value!);
  return list;
}
/** (Stage 5.2d, D274) The session state's `progress` (src/features/progress.ts): the tool's list or the answer's. */
export async function sessionProgress(agent: Pick<Agent, "harness">, conv: any): Promise<{ progress?: ProgressState }> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  if (!meta?.createdAt || meta.deletedAt || meta.pip) return {};
  const doc: any = await agent.harness.snapshot(ProgressDoc, conv.id, context).catch(() => undefined);
  if (doc) return progressState(shownList(doc));
  if (meta.forkedFrom) return {}; // (a fork's own answers count from its first one: not its source's)
  const list = await scannedProgress(conv).catch(() => undefined);
  return list ? progressState({ ...list, source: "answer" }) : {};
}

/**
 * Turn plan mode on or off (Stage 2.5f, plan.ts). {changed, row, plan}: changed false when it already was so (nothing
 * written; `at` stays when it went on). Turning it on stamps `at`: an answer after it is the plan to approve (the UI's
 * planProposed). `at`: put back an earlier state's time instead (an approval whose send failed restores the plan mode
 * it turned off, so the answer before it is still the plan to approve). Under the session lock like every meta change.
 */
export async function setPlanMode(conv: any, on: boolean, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>, at?: number): Promise<{ changed: boolean; row: any; plan?: PlanState }> {
  let changed = false, plan: { plan?: PlanState } = {};
  const row = await changeMeta(conv, (m) => {
    if ((m.plan?.on === true) !== on) {
      changed = true;
      if (on) m.plan = { on: true, at: at ?? Date.now() }; else delete m.plan;
    }
    plan = planField(m.plan);
  }, agent?.projectOf, statusOf(agent));
  return { changed, row, ...plan };
}

/**
 * The session's goal for the browser (/state, the SSE state): {goal: {command (display-masked), tries, max, at,
 * checking?}} or nothing, and (Stage 5.6h, D292) {goalEnd: {event, at, tries, max}} while how the last one ended is kept.
 */
export async function sessionGoal(agent: Pick<Agent, "harness">, conv: any): Promise<{ goal?: GoalView; goalEnd?: GoalEnd }> {
  const m: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  return { ...goalField(m?.goal, maskAll), ...goalEndField(m?.goalEnd) };
}
/** The session's scheduled messages for the browser (/state, the SSE state): {schedules: [...]} (soonest first) or nothing. */
export async function sessionSchedules(agent: Pick<Agent, "harness">, conv: any): Promise<{ schedules?: ScheduleView[] }> {
  return schedulesField(await agent.harness.snapshot(ScheduleDoc, conv.id, context).catch(() => undefined));
}
/**
 * Set up a scheduled message (Stage 2.5k; `req` checked by schedules.ts scheduleRequest): its task is created in the
 * same commit. The text is stored execution-masked, as a sent message is. Refused: InputRejected (not fully scannable),
 * ScheduleRefused too_many_schedules (409, MAX_SCHEDULES), SessionGone. Under the session lock (a delete runs before or
 * after it).
 */
export async function addSchedule(agent: Pick<Agent, "scheduleTask" | "now">, conv: any, req: ScheduleRequest): Promise<ScheduleView> {
  checkSendable(req.text);
  return withSessionLock(String(conv.id), () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const doc = await tx.doc(ScheduleDoc, conv.id);
    if (Object.keys(doc.items).length >= MAX_SCHEDULES) throw new ScheduleRefused(`a session can have ${MAX_SCHEDULES} scheduled messages at most`, "too_many_schedules", 409, { max: MAX_SCHEDULES });
    const id = String(Number(doc.nextId) || 1);
    const taskId = await tx.createTask(agent.scheduleTask, { scheduleId: id }, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id });
    const item: ScheduleItem = { id, text: maskExec(req.text), next: req.next, ...(req.every ? { every: req.every } : {}), zone: req.zone, createdAt: agent.now(), runs: 0, taskId: Number(taskId) };
    doc.nextId = Number(id) + 1;
    doc.items[id] = item;
    return schedulesField({ items: { [id]: item } }).schedules![0];
  }, context));
}
/**
 * Cancel a scheduled message: it is removed and its task aborted. false when the session has no such schedule.
 * (Stage 5.0l, D268; after pi-pocket (MIT) 3ba2feaa) Read and removed in one commit, so an edit that hands it to a new
 * task in between cannot leave that task behind: the task aborted is the one it had when it was removed (and any task,
 * finding it gone, sends nothing more).
 */
export async function cancelSchedule(agent: Pick<Agent, "harness">, conv: any, id: string): Promise<boolean> {
  const taskId: number | undefined = await conv.commit(async (tx: any) => {
    const doc = await tx.doc(ScheduleDoc, conv.id);
    const item = ownItem(doc.items, id);
    if (item === undefined) return undefined;
    delete doc.items[id];
    return Number(item.taskId);
  }, context);
  if (taskId === undefined) return false;
  await agent.harness.abortTask(taskId as any, context).catch(() => undefined);
  return true;
}
/** A schedule as the browser sees it, from a commit's item (a deep copy: the draft is gone after the commit). */
const scheduleView = (item: ScheduleItem): ScheduleView => schedulesField({ items: { [item.id]: JSON.parse(JSON.stringify(item)) } }).schedules![0];
/**
 * (Stage 5.0l, D268; after pi-pocket (MIT) 297bfa2a, 38e83028) Edit a scheduled message in place (`edit` checked by
 * schedules.ts scheduleEdit): its text (execution-masked, as stored), and/or its time (in `edit.zone`, default its own;
 * the zone changes only with the time). runs, skipped and a pause stay; revision counts the edit. One commit hands it to
 * a new task (schedules.ts handOff), the old task is aborted after it (`keepOld`: tests only, a crash between the two).
 * Refused: ScheduleRefused no_such_schedule (404; 409 for a one-time message sent just now), schedule_changed (409: the
 * edit was made from another revision), a time's 400, InputRejected, SessionGone. Under the session lock.
 */
export async function updateSchedule(agent: Pick<Agent, "scheduleTask" | "now" | "harness">, conv: any, id: string, edit: ScheduleEdit, opts: { keepOld?: boolean } = {}): Promise<ScheduleView> {
  if (edit.text !== undefined) checkSendable(edit.text);
  const r = await withSessionLock(String(conv.id), () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const item = ownItem((await tx.doc(ScheduleDoc, conv.id)).items, id);
    if (item === undefined) throw noSuchSchedule();
    if (edit.revision !== undefined && edit.revision !== (Number(item.revision) || 0)) throw new ScheduleRefused("this scheduled message was changed meanwhile", "schedule_changed", 409, { revision: Number(item.revision) || 0 });
    const now = agent.now();
    const zone = edit.zone ?? item.zone;
    const time = edit.time ? editTime(edit.time, now, zone) : undefined;
    const old = await handOff(tx, conv.id, item, agent.scheduleTask, now);
    item.revision = (Number(item.revision) || 0) + 1;
    if (edit.text !== undefined) item.text = maskExec(edit.text);
    if (time) {
      item.next = time.next;
      if (time.every) item.every = time.every; else delete item.every;
      item.zone = zone;
    }
    return { old, view: scheduleView(item) };
  }, context));
  if (!opts.keepOld) await agent.harness.abortTask(r.old as any, context).catch(() => undefined);
  return r.view;
}
/**
 * (Stage 5.0l, D268; after pi-pocket (MIT) 2cca5517, 7546264c) Pause a scheduled message, or resume it. Paused, it sends
 * nothing and keeps its place (paused = when). Resumed, a repeat goes on from its next run still to come; a one-time
 * one whose time passed while paused goes out now. A change hands it to a new task (as an edit), so a sending under
 * way when it was paused is the last. `changed`: whether this call changed it (decided in the commit). Refused as
 * updateSchedule (no_such_schedule, SessionGone). Under the session lock.
 */
export async function pauseSchedule(agent: Pick<Agent, "scheduleTask" | "now" | "harness">, conv: any, id: string, paused: boolean): Promise<{ schedule: ScheduleView; changed: boolean }> {
  const r = await withSessionLock(String(conv.id), () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const item = ownItem((await tx.doc(ScheduleDoc, conv.id)).items, id);
    if (item === undefined) throw noSuchSchedule();
    if ((item.paused !== undefined) === paused) return { old: undefined as number | undefined, view: scheduleView(item) };
    const now = agent.now();
    const old = await handOff(tx, conv.id, item, agent.scheduleTask, now);
    if (paused) item.paused = now;
    else {
      delete item.paused;
      if (item.every !== undefined && item.next <= now) item.next = nextRepeat(item.every, now, item.zone);
    }
    return { old, view: scheduleView(item) };
  }, context));
  if (r.old !== undefined) await agent.harness.abortTask(r.old as any, context).catch(() => undefined);
  return { schedule: r.view, changed: r.old !== undefined };
}
// A scheduled message that could not be sent (Stage 2.5k): a note with the reason's code. A repeat's skipped turn
// (Stage 4.9m, D257): a note with its text (display-masked, SKIP_TEXT characters) and how many; the skips of one
// schedule right after each other (nothing shown between them) fold into the first one's line, counted. (Stage 5.1b)
// A skip because a Stop held its last message (`held`): its own code and line, folded with the same kind only.
entryViews.register(SCHEDULE_ENTRY_KIND, {
  notes: ["schedule_queue_full", "schedule_failed", "schedule_skipped", "schedule_skipped_held"],
  view: (entry, { items, message }) => {
    if (entry.data?.event === "skipped") {
      const id = String(entry.data.id ?? ""), text = String(entry.data.text ?? "").slice(0, SKIP_TEXT);
      const held = entry.data.held === true, code = held ? "schedule_skipped_held" : "schedule_skipped";
      const last = items[items.length - 1];
      if (last?.type === "note" && last.code === code && last.params?.id === id) {
        last.params.count += 1;
        last.text = scheduleSkipText(last.params.text, last.params.count, held);
        return;
      }
      items.push({ type: "note", code, params: { id, text, count: 1 }, text: scheduleSkipText(text, 1, held), ...stamp(entry, entry.data) });
      return;
    }
    if (entry.data?.event !== "failed") return;
    const code = String(entry.data.code ?? "send_failed");
    items.push({ type: "note", code: code === "queue_full" ? "schedule_queue_full" : "schedule_failed", params: { reason: code }, text: scheduleNoteText(code), ...stamp(entry, message ?? entry.data) });
  },
});
// A goal set, dropped, met or given up (Stage 2.5j): a note; a given-up one has the last check's output folded
entryViews.register(GOAL_ENTRY_KIND, {
  notes: GOAL_EVENTS.map((e) => `goal_${e}`),
  view: (entry, { items, message }) => {
    if (!entry.data || typeof entry.data.command !== "string") return;
    const d = entry.data, event: GoalEvent = GOAL_EVENTS.includes(d.event) ? d.event : "set";
    const params = { command: d.command, tries: Number(d.tries) || 0, max: Number(d.max) || MAX_CHECKS, code: Number(d.code ?? -1) };
    items.push({ type: "note", code: `goal_${event}`, params, text: goalEntryText(event, d.command, params.tries, params.max, params.code).replace(GOAL_PREFIX, ""), ...(typeof d.tail === "string" && d.tail ? { output: d.tail } : {}), ...stamp(entry, message ?? d) });
  },
});
/** A goal set / dropped note (display-only: the goal section tells the model). */
async function goalNote(conv: any, event: GoalEvent, g: GoalState): Promise<void> {
  await conv.submit({ type: "write", entry: { kind: GOAL_ENTRY_KIND, data: { event, command: maskExec(g.command), tries: g.tries, max: g.max, at: Date.now() } } }, context);
}
/**
 * Set the session's goal (Stage 2.5j; `command` checked by goals.ts goalCommand): replaces any goal, its checks start at
 * 0. The check runs after the agent's next final answer (not now). A transcript note says so. Under the session lock.
 * The display-masked command sent back unchanged keeps the stored one; an edit keeping [REDACTED] parts: goal_masked.
 * `replaced` (Stage 5.6h, for the server only: never sent out): the stored command of the goal it replaced.
 */
export async function setGoal(conv: any, command: string, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>): Promise<{ row: any; goal?: GoalView; replaced?: string }> {
  const g: GoalState = { command, tries: 0, max: MAX_CHECKS, at: Date.now() };
  let replaced = "";
  const row = await changeMeta(conv, (m) => {
    // The editor gets the command display-masked (sessionGoal), as the instructions: that text sent back unchanged keeps
    // the stored command; an edit that keeps a display-masked part (more [REDACTED] than stored) is refused
    // (goal_masked): the literal would run in place of the real value.
    const before = typeof m.goal?.command === "string" ? m.goal.command : "";
    const shown = maskAll(before);
    if (before && command === shown) g.command = before;
    else if (shown !== before && redactions(command) > redactions(before)) throw new GoalRefused("the command keeps hidden ([REDACTED]) parts", "goal_masked", 400);
    replaced = before;
    m.goal = g;
    delete m.goalEnd; // (Stage 5.6h: a new goal, no old end shown)
  }, agent?.projectOf, statusOf(agent));
  await goalNote(conv, "set", g).catch(() => {});
  return { row, ...goalField(g, maskAll), ...(replaced ? { replaced } : {}) };
}
/**
 * Drop the session's goal and how the last one ended (Stage 5.6h): {changed} false when it had neither; {dropped}: it
 * had a goal, which a transcript note says was dropped. Under the session lock (`locked`: the caller holds it, Stage
 * 3.8b: an Interrupt's Stop inside sendMessage). `only` (Stage 5.6h, a plan approval's send that failed): only the goal
 * set at that time (its `at`), else nothing.
 */
export async function clearGoal(conv: any, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>, locked = false, only?: number): Promise<{ changed: boolean; dropped: boolean; row: any }> {
  let old: GoalState | undefined, end = false;
  const row = await changeMeta(conv, (m) => {
    if (only !== undefined && m.goal?.at !== only) return;
    old = m.goal ? { ...m.goal } : undefined;
    end = !!m.goalEnd;
    delete m.goal;
    delete m.goalEnd;
  }, agent?.projectOf, statusOf(agent), locked);
  if (old?.command) await goalNote(conv, "dropped", old).catch(() => {});
  return { changed: !!old?.command || end, dropped: !!old?.command, row };
}

/**
 * Archive / unarchive: only organizes the list (updatedAt untouched). A running session is NOT stopped: it keeps going
 * and stays visible via #id.
 */
export async function archiveSession(conv: any, archived: boolean, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>) {
  return changeMeta(conv, (m) => { if (archived) m.archivedAt = Date.now(); else delete m.archivedAt; }, agent?.projectOf, statusOf(agent));
}

/**
 * Delete. pi-durable 1.3.0 has no hard delete for a conversation or its entries (Tx in types.d.ts has no removal for
 * them; the sqlite storage only INSERTs conversations and entries, storage.js), and removing rows with SQL would break
 * invariants it relies on (id order, fork ancestry, task ownership). So delete is a tombstone: deletedAt in the meta,
 * and the transcript stays in data/piayn.sqlite. retireDoc(SessionMeta) is not used: the conversation would still be
 * listed, and the next tx.doc() would silently recreate an empty meta.
 * Flag first, then abort, both under the lock: new requests 404 at once and no concurrent send can slip in; abort
 * withdraws steered/queued inputs and resolves once idle. Should abort throw, the session is already hidden and a run
 * still going ends harmlessly in a session nobody can open. The title stays (a possible future "restore").
 */
export async function deleteSession(conv: any): Promise<void> {
  await withSessionLock(String(conv.id), () => deleteSessionLocked(conv));
  // (outside the lock: onSessionDeleted's `after` hooks take other sessions' locks)
  for (const hook of afterDeleteHooks) await hook(String(conv.id)).catch(() => {});
}
/** deleteSession's work, for a caller that already holds the session's lock (a new session whose worktree failed). */
export async function deleteSessionLocked(conv: any): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    m.deletedAt = Date.now();
    delete m.archivedAt;
    // its schedules end (Stage 2.5k): each task finds its schedule gone at its next look (schedules.ts SCHEDULE_TICK_MS)
    const sched = await tx.doc(ScheduleDoc, conv.id);
    for (const k of Object.keys(sched.items)) delete sched.items[k];
    // what a Stop held goes with it (Stage 5.0d): a reporter following one hears it withdrawn
    const held = await tx.doc(HeldDoc, conv.id);
    if (held.items.length) held.items = [];
  }, context);
  for (const hook of deleteHooks) await hook(String(conv.id)).catch(() => {});
  // The session's uploads are kept on purpose (<project>/.piayn/uploads/<id>; workspace/uploads/<id> for sessions of the
  // old default project): those are the user's files in the project (the agent may have used them elsewhere); GUIDE.md says so.
  await conv.abort(context);
}

/**
 * The transcript note of a worktree change (Stage 2.3b): a display-only entry {event: "created" | "removed", branch,
 * skipped?} with no model message (pi-durable appends it at once, even mid-run, and it starts no run). The model learns
 * its new folder from the cwd section, which pi-durable patches into the context when it changes.
 */
export const WORKTREE_ENTRY_KIND = "piayn.worktree";
// its note: the session moved into its own worktree, or out of it (Remove worktree; the branch stays). No model message,
// so its time is the data's own (at, written since Stage 2.3c; older notes have none)
entryViews.register(WORKTREE_ENTRY_KIND, {
  notes: ["worktree_created", "worktree_created_skipped", "worktree_removed"],
  view: (entry, { items }) => {
    if (!entry.data || typeof entry.data.branch !== "string") return;
    const d = entry.data, branch = d.branch, skipped = Number(d.skipped) || 0;
    const w = stamp(entry, d);
    if (d.event === "removed") items.push({ type: "note", code: "worktree_removed", params: { branch }, text: `Removed the worktree; the branch ${branch} stays, and the session works in the project folder again.`, ...w });
    else if (skipped) items.push({ type: "note", code: "worktree_created_skipped", params: { branch, count: skipped }, text: `Working in its own git worktree on branch ${branch}. ${skipped} new file(s) were too big to copy.`, ...w });
    else items.push({ type: "note", code: "worktree_created", params: { branch }, text: `Working in its own git worktree on branch ${branch}.`, ...w });
  },
});
/** The session's worktree (meta.worktree), if it has one. */
export async function sessionWorktree(agent: Agent, conv: any): Promise<SessionWorktree | undefined> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  const w = meta?.worktree;
  if (w && typeof w.path === "string" && typeof w.branch === "string") return { path: w.path, branch: w.branch, source: String(w.source ?? "") };
  // a linked session (a subagent, Stage 3.2h, or a team member, links.ts: one level, neither has linked sessions of its
  // own) working in its parent's worktree: that one, marked shared (its delete, Remove worktree and the like never act
  // on it: the parent owns it); only while the linked session's folder is that worktree or one inside it (a team member
  // started in a cwd, Stage 3.8f)
  const p = meta?.parent;
  if (!p || typeof p.sessionId !== "string" || !NUM_ID.test(p.sessionId)) return undefined;
  const pw: any = (await agent.harness.snapshot(SessionMeta, Number(p.sessionId) as any, context).catch(() => undefined) as any)?.worktree;
  if (!pw || typeof pw.path !== "string" || typeof pw.branch !== "string") return undefined;
  const cwd = (await conv.agent(context).catch(() => undefined))?.cwd;
  return typeof cwd === "string" && within(cwd, pw.path) ? { path: pw.path, branch: pw.branch, source: String(pw.source ?? ""), shared: true, owner: String(Number(p.sessionId)) } : undefined;
}
/**
 * The live linked sessions of session `ownerId` whose folder is `path` (its worktree, which they share; Stage 3.2h,
 * named for every link kind in 3.3f): its subagents by spawn order, then its team's members by start order (Stage 3.3g),
 * not deleted. Its own delete, Remove worktree and a branch switch there act on them too. One level: neither has linked
 * sessions of its own.
 */
export async function worktreeSharers(agent: Agent, ownerId: string, path: string): Promise<any[]> {
  const doc: any = await agent.harness.snapshot(SubagentsDoc, Number(ownerId) as any, context).catch(() => undefined);
  const team: any = await agent.harness.snapshot(TeamDoc, Number(ownerId) as any, context).catch(() => undefined);
  const by = (a: { at: number }, b: { at: number }) => a.at - b.at;
  const recs = [
    ...Object.values((doc?.agents ?? {}) as Record<string, ChildRecord>).map((r) => ({ sessionId: r.sessionId, deletedAt: r.deletedAt, at: r.spawnedAt ?? 0 })).sort(by),
    ...Object.values((team?.members ?? {}) as Record<string, TeamMember>).map((r) => ({ sessionId: r.sessionId, deletedAt: r.deletedAt, at: r.startedAt ?? 0 })).sort(by),
  ];
  const out: any[] = [];
  for (const r of recs) {
    if (r.deletedAt) continue;
    const c = await getSession(agent, String(r.sessionId));
    const cwd = c ? (await c.agent(context).catch(() => undefined))?.cwd : undefined;
    if (typeof cwd === "string" && within(cwd, path)) out.push(c);
  }
  return out;
}
/**
 * The folder the browser's file features use for a session (Stage 3.8f, D149): its worktree's path (its own or the one
 * it shares), or undefined for the project root `root`, unless its own folder is an existing folder below that one (a
 * team member started in a cwd, src/teams.ts memberFolder), which it is then. The "!" commands, the @-mention list, the
 * viewer's relative paths, the templates and skills and the export's folder follow it; the Files tree, Changes and the
 * branch stay on the checkout (git's unit; their paths are absolute or the checkout's). `remote`: the project is on an SSH host.
 */
export async function sessionFolder(agent: Agent, conv: any, root: string, remote: boolean | PathFlavor = false): Promise<string | undefined> {
  const wt = (await sessionWorktree(agent, conv))?.path;
  const own = (await conv.agent(context).catch(() => undefined))?.cwd;
  const top = wt ?? root;
  // (an SSH remote project's path flavor: Windows paths on a Windows host, Stage 3.9e2; a local project's: posix as always)
  const P = typeof remote === "object" && remote.flavor === "win32" ? remote : undefined;
  const inside = P ? (p: string, d: string) => P.within(p, d) : within, joined = P ? P.join(root, ".piayn") : join(root, ".piayn");
  if (typeof own !== "string" || own === top || !inside(own, top) || (!wt && inside(own, joined))) return wt;
  // an SSH remote project (Stage 3.9e1): the folder is on its host, never this machine's of the same path; a gone one
  // falls back there (the helper takes the first existing folder of [cwd, worktree top, root], §6.4)
  if (remote) return own;
  try { return statSync(own).isDirectory() ? own : wt; } catch { return wt; }
}
/**
 * A new session moves into its worktree: the conversation's cwd becomes its path, meta.worktree is stored and the note
 * says so (`skipped`: new files left out for size). SessionGone when the session was deleted meanwhile. The caller holds
 * the session lock from the session's creation on (POST /api/sessions), so no message can start a run in the root first.
 */
export async function attachWorktree(conv: any, wt: SessionWorktree, skipped = 0): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    m.worktree = { path: wt.path, branch: wt.branch, source: wt.source };
  }, context);
  await conv.configure({ cwd: wt.path }, context);
  await conv.submit({ type: "write", entry: { kind: WORKTREE_ENTRY_KIND, data: { event: "created", branch: wt.branch, ...(skipped ? { skipped } : {}), at: Date.now() } } }, context);
}
/**
 * The session's worktree is on another branch now (Stage 3.1e, the branch picker switched it): meta.worktree.branch
 * follows, so its list row, the Remove worktree confirmation, answer, log line and note name the branch that keeps its
 * work. The caller holds the session lock. Nothing when the session has no worktree (any more).
 */
export async function setWorktreeBranch(conv: any, branch: string): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (m.createdAt && !m.deletedAt && m.worktree && typeof m.worktree === "object") m.worktree = { ...m.worktree, branch };
  }, context);
}
/**
 * After its worktree folder was removed: the session's cwd goes back to the project root `root`, meta.worktree goes and
 * the note says the branch stays. The caller holds the session lock (withSessionLock) and checked it is not working.
 */
export async function detachWorktree(conv: any, root: string, wt: SessionWorktree): Promise<void> {
  await conv.configure({ cwd: root }, context);
  await conv.commit(async (tx: any) => { const m = await tx.doc(SessionMeta, conv.id); if (m.createdAt) delete m.worktree; }, context);
  await conv.submit({ type: "write", entry: { kind: WORKTREE_ENTRY_KIND, data: { event: "removed", branch: wt.branch, at: Date.now() } } }, context);
}

// ---- Changes (Stage 2.5a, src/changes.ts): the files the agent edited, and the note of a revert.
/** Every entry of the session's history (fork-aware: inherited ones too), oldest first. */
async function allEntries(conv: any): Promise<any[]> {
  const entries: any[] = [];
  let cursor: unknown;
  do {
    const page = await conv.entries({ order: "ascending" }, EXPORT_PAGE, cursor, context);
    entries.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return entries;
}
const EDIT_TOOLS = new Set(["write", "edit"]);
/**
 * The files the agent wrote or edited in the session (adapted from pi-pocket (MIT) changes.ts piEdits): its own write /
 * edit calls whose result is not an error, and the ones its codemode scripts made (the script result's details.calls,
 * status "ok"), oldest first, each with the entry of the answer that made the call. Paths as the tools got them
 * (relative to the session's folder, or absolute): changes.ts resolves them. A call without a result yet is left out.
 */
export async function sessionEdits(conv: any): Promise<{ path: string; entryId: number }[]> {
  const calls = new Map<string, { name: string; args: any; entryId: number }>();
  const out: { path: string; entryId: number }[] = [];
  for (const entry of await allEntries(conv)) {
    const message = entry.model?.[0], id = Number(entry.id);
    if (entry.kind === "pi.assistant" && message) {
      for (const p of message.content ?? []) if (p?.type === "toolCall" && typeof p.id === "string") calls.set(p.id, { name: String(p.name ?? ""), args: p.arguments, entryId: id });
    } else if (entry.kind === "pi.tool-result" && message && !message.isError) {
      const call = calls.get(message.toolCallId);
      if (!call) continue;
      if (EDIT_TOOLS.has(call.name)) { const p = callPath(call.name, call.args)?.path; if (p) out.push({ path: p, entryId: call.entryId }); }
      else if (call.name === CODEMODE_TOOL_NAME) {
        for (const c of Array.isArray(message.details?.calls) ? message.details.calls : []) {
          const name = String(c?.name ?? "");
          if (!EDIT_TOOLS.has(name) || c?.status !== "ok") continue;
          const p = callPath(name, c.args)?.path;
          if (p) out.push({ path: p, entryId: call.entryId });
        }
      }
    }
  }
  return out;
}
/**
 * The transcript note of a revert from the Changes view (Stage 2.5a; after pi-pocket (MIT) commands.ts note): an entry
 * {path, kind: "restored" | "deleted", at} WITH a model message ("[note] The user …"), so the agent learns it at its next
 * request (pi-durable appends a passive write at once and starts no run). The caller holds the session lock and
 * checked the session is not working.
 */
export const REVERT_ENTRY_KIND = "piayn.revert";
// its note: a file reverted from the Changes view (Stage 2.5a); its model message tells the agent
entryViews.register(REVERT_ENTRY_KIND, {
  notes: ["file_reverted", "file_reverted_deleted"],
  view: (entry, { items, src }) => {
    if (!entry.data || typeof entry.data.path !== "string") return;
    const path = entry.data.path, deleted = entry.data.kind === "deleted";
    items.push({ type: "note", code: deleted ? "file_reverted_deleted" : "file_reverted", params: { path }, text: deleted ? `Reverted ${path}: it was new since the last commit and is deleted.` : `Reverted ${path} to the last commit.`, ...src });
  },
});
export async function noteRevert(conv: any, path: string, kind: "restored" | "deleted"): Promise<void> {
  const shown = maskExec(path);
  const text = kind === "deleted"
    ? `[note] The user reverted ${shown} from the Changes view: the file was new since the last commit and is deleted now.`
    : `[note] The user reverted ${shown} from the Changes view: its uncommitted changes are undone, it is as the last commit has it now.`;
  const at = Date.now();
  await conv.submit({ type: "write", entry: { kind: REVERT_ENTRY_KIND, data: { path, kind, at }, model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] } }, context);
}

// ---- Branch switching (Stage 3.1e, src/branches.ts): the note of a switch, which the agent reads at its next request.
/**
 * The transcript note of a branch switch from the branch picker (Stage 3.1e): an entry {from, to, created, by?, at}
 * WITH a model message ("[note] …"), like a revert's, so the model's next request sees that the folder's files are now
 * another branch's (its cwd does not change, so no prompt section would). `by`: the session that switched the shared
 * folder (the project root, or a worktree an owner shares with its subagents), on the note every other session working
 * in that folder gets. Written passively (no run starts).
 */
export const BRANCH_ENTRY_KIND = "piayn.branch";
// its note: switched to another branch, a new branch made from HEAD, or the shared folder (the project root, or a
// worktree shared with subagents) switched by another session
entryViews.register(BRANCH_ENTRY_KIND, {
  notes: ["branch_switched", "branch_created", "branch_switched_by"],
  view: (entry, { items, src }) => {
    const d = entry.data;
    if (!d || typeof d.to !== "string") return;
    const from = typeof d.from === "string" ? d.from : "", to = d.to;
    if (typeof d.by === "string") items.push({ type: "note", code: "branch_switched_by", params: { from, to, session: d.by }, text: `Session ${d.by} switched this folder from ${from} to ${to}.`, ...src });
    else if (d.created) items.push({ type: "note", code: "branch_created", params: { from, to }, text: `Made the branch ${to} from ${from} and switched to it.`, ...src });
    else items.push({ type: "note", code: "branch_switched", params: { from, to }, text: `Switched the branch from ${from} to ${to}.`, ...src });
  },
});
export async function noteBranch(conv: any, o: { from: string; to: string; created: boolean; by?: string }): Promise<void> {
  const from = maskExec(o.from || "(unknown)"), to = maskExec(o.to);
  const text = o.by !== undefined
    ? `[note] Session ${o.by} switched this folder (shared with this session) from ${from} to the git branch ${to}. The files here are now those of ${to}: re-read what you rely on before you change anything.`
    : o.created
      ? `[note] The user made the git branch ${to} from ${from} and switched this session's folder to it. The files did not change; new commits go to ${to}.`
      : `[note] The user switched this session's folder from ${from} to the git branch ${to}. The files here are now those of ${to}: re-read what you rely on before you change anything.`;
  const at = Date.now();
  const data = { from: o.from, to: o.to, created: o.created, ...(o.by !== undefined ? { by: o.by } : {}), at };
  await conv.submit({ type: "write", entry: { kind: BRANCH_ENTRY_KIND, data, model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] } }, context);
}

// A command the user ran from the composer (Stage 3.1c, src/shell.ts): its card (item type "shell"). With "!" its
// model message tells the agent; "!!" has none (display-only), so its time is the data's own.
entryViews.register(SHELL_ENTRY_KIND, {
  view: (entry, { items, message }) => {
    const d = entry.data;
    if (!d || typeof d.command !== "string") return;
    const status: ShellStatus = SHELL_STATUSES.includes(d.status) ? d.status : "done";
    items.push({
      type: "shell", command: d.command, context: d.context === true, status, code: typeof d.code === "number" ? d.code : null,
      ms: Number(d.ms) || 0, output: typeof d.output === "string" ? d.output : "", ...(d.truncated ? { truncated: true } : {}),
      ...(typeof d.error === "string" && d.error ? { error: d.error } : {}), ...stamp(entry, message ?? d),
    });
  },
});
// Background tasks (Stage 3.9v, D180, src/background.ts): a task's message to the agent when it ended (item type
// "background": the task, how it ended, how long it ran, the end of its output; the message's text folded under it).
// Stage 4.3a (D203): a message of several tasks that ended together (data {tasks}) is a card each, marked as one group
// (group: how many, gi: its place), each with its own part of the message's text. Stage 4.6f (D217): and how many of
// them did not exit with code 0 (groupFailed: the group's title line says so).
entryViews.register(BACKGROUND_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data;
    const list = (Array.isArray(d?.tasks) ? d.tasks.slice(0, BG_TELL_MAX) : [d]).filter((x: any) => x && typeof x.task === "string" && typeof x.command === "string");
    if (!list.length) return;
    const whole = textOf(message?.content), cut = list.length > 1 ? whole.split(BG_NEXT_PART) : [whole];
    const status = (x: any) => BG_STATUSES.includes(x.status) ? x.status : "exited", code = (x: any) => typeof x.code === "number" ? x.code : null;
    const failed = list.filter((x: any) => !(status(x) === "exited" && code(x) === 0)).length;
    list.forEach((x: any, i: number) => items.push({
      type: "background", task: x.task.slice(0, 40), command: x.command, status: status(x), ...(x.by === "person" ? { by: "person" } : {}), // (a person's stop, Stage 4.9l)
      code: code(x), ms: Number(x.ms) || 0, output: typeof x.output === "string" ? x.output : "",
      ...(x.clipped ? { clipped: true } : {}), text: cut.length === list.length ? cut[i] : i ? "" : whole,
      ...(list.length > 1 ? { group: list.length, gi: i, groupFailed: failed } : {}), ...src,
    }));
  },
});
// Subagents (Stage 3.2h, src/subagents.ts): a spawn's card in the parent (item type "subagent": the child's name and
// session; its status comes with the state's `subagents`), display-only, so its time is the data's own; and the parent's
// batched report message (item "subagent-report": who reported what, the message's text folded under it).
const REPORT_STATUSES: readonly ReportStatus[] = ["answered", "failed", "stopped", "stalled"]; // ("stalled": the stall watch, Stage 5.0g)
/** A card's agent definition (Stage 3.9l, src/subagents.ts CardAgent), checked; undefined when there is none. */
function cardAgent(a: any): { name: string; scope: "global" | "project"; over?: string[]; by?: "person" } | undefined {
  if (!a || typeof a.name !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(a.name)) return undefined;
  const over = Array.isArray(a.over) ? a.over.filter((x: unknown) => ["model", "thinking", "toolset", "instructions", "extraInstructions"].includes(x as string)) : [];
  return { name: a.name, scope: a.scope === "global" ? "global" : "project", ...(over.length ? { over } : {}), ...(a.by === "person" ? { by: "person" as const } : {}) };
}
entryViews.register(SUBAGENT_ENTRY_KIND, {
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || typeof d.name !== "string" || typeof d.sessionId !== "string") return;
    // (Stage 3.9l, D174) the agent definition it came from, and a person's "@<agent>" call: what they wrote, before it
    const agent = cardAgent(d.agent);
    if (agent?.by === "person" && typeof d.text === "string") items.push({ type: "agent-call", agent: agent.name, text: maskAll(d.text), sessionId: d.sessionId, ...stamp(entry, d) });
    items.push({ type: "subagent", name: d.name, sessionId: d.sessionId, ...(agent ? { agent } : {}), ...stamp(entry, d) });
  },
});
entryViews.register(REPORT_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const reports = (Array.isArray(entry.data?.reports) ? entry.data.reports : []).slice(0, 50).filter((r: any) => typeof r?.name === "string")
      .map((r: any) => ({ name: r.name, sessionId: String(r.sessionId ?? ""), status: REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
    items.push({ type: "subagent-report", reports, text: textOf(message?.content), ...src });
  },
});
// a workflow run's card (Stage 5.2k, D276, src/workflows.ts; item "workflow": its run id and name; its nodes come with
// the state's `workflows`), display-only
entryViews.register(WORKFLOW_ENTRY_KIND, {
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || typeof d.run !== "string" || !/^wf\d{1,9}$/.test(d.run)) return;
    items.push({ type: "workflow", run: d.run, ...(typeof d.name === "string" && d.name ? { name: maskAll(d.name).slice(0, 80) } : {}), ...(Number.isSafeInteger(d.nodes) && d.nodes > 0 ? { nodes: d.nodes } : {}), ...stamp(entry, d) });
  },
});
// the parent agent's message in a subagent (Stage 4.7n, D226; after pi-pocket (MIT) 10303069): the parent's card (item
// "subagent-message": its session, the message as sent), not a user bubble as if the person had typed it
entryViews.register(SUBAGENT_MESSAGE_KIND, {
  view: (entry, { items, message, src }) => {
    const fromId = String(entry.data?.fromId ?? "");
    items.push({ type: "subagent-message", fromId: NUM_ID.test(fromId) ? fromId : "", text: textOf(message?.content), ...src });
  },
});
// PiP's reports (Stage 3.3h, src/pip.ts): the batched report message in PiP's conversation (item "pip-report": which
// sessions reported how, the message's text folded under it)
entryViews.register(PIP_REPORT_KIND, {
  view: (entry, { items, message, src }) => {
    const reports = (Array.isArray(entry.data?.reports) ? entry.data.reports : []).slice(0, 50).filter((r: any) => typeof r?.sessionId === "string")
      .map((r: any) => ({ sessionId: r.sessionId, title: String(r.title ?? ""), status: PIP_REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
    items.push({ type: "pip-report", reports, text: textOf(message?.content), ...src });
  },
});
// PR watch (Stage 3.3j, src/pr-watch.ts): a watch's start and end as notes (display-only: no model message), and its
// message to the agent (item "pr-event": the PR, what was found, the message's text folded under it).
const PR_WATCH_EVENTS = ["started", "merged", "closed", "expired", "gave_up", "failed", "stopped"];
const PR_WATCH_NOTE_TEXT: Record<string, string> = {
  started: "Watching PR #{n} on GitHub.", merged: "PR #{n} was merged: the watch ended.", closed: "PR #{n} was closed: the watch ended.",
  expired: "PR #{n}: nothing new for two weeks: the watch ended.", gave_up: "PR #{n}: more to tell than the watch may send: it ended.",
  failed: "PR #{n}: the watch kept failing for an hour: it ended.", stopped: "Stopped watching PR #{n}.",
};
entryViews.register(PR_WATCH_ENTRY_KIND, {
  notes: PR_WATCH_EVENTS.map((e) => `prw_${e}`),
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || !PR_WATCH_EVENTS.includes(d.event) || !Number.isSafeInteger(d.number) || d.number < 1) return;
    items.push({ type: "note", code: `prw_${d.event}`, params: { number: d.number }, text: PR_WATCH_NOTE_TEXT[d.event]!.replace("{n}", String(d.number)), ...stamp(entry, d) });
  },
});
entryViews.register(PR_REPORT_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data;
    if (!d || !Number.isSafeInteger(d.number) || d.number < 1) return;
    // (gh's exact address of a PR on github.com or an Enterprise host, Stage 3.4j; anything else: no link)
    const url = prUrlParts(d.url) ? (d.url as string) : "";
    items.push({
      type: "pr-event", number: d.number, url, sha: typeof d.sha === "string" ? d.sha.slice(0, 12) : "",
      failed: (Array.isArray(d.failed) ? d.failed : []).filter((x: unknown) => typeof x === "string").slice(0, 10), conflict: d.conflict === true,
      remarks: Number.isSafeInteger(d.remarks) ? d.remarks : 0, more: Number.isSafeInteger(d.more) ? d.more : 0, text: textOf(message?.content), ...src,
    });
  },
});
// PR comment (Stage 3.5b, src/pr-comment.ts): what became of a proposed comment (posted, rejected, not posted, maybe
// posted) as a note; its write entry also tells the model (a [note] message: no new turn).
entryViews.register(PR_COMMENT_ENTRY_KIND, {
  notes: ["prc_posted", "prc_rejected", "prc_failed", "prc_unknown"],
  view: (entry, { items }) => {
    const n = prCommentNote(entry.data);
    if (!n) return;
    items.push({ type: "note", code: `prc_${n.event}`, params: n.params, text: n.text, ...stamp(entry, entry.data) });
  },
});
// Agent Teams (Stage 3.3g, src/teams.ts): a start's card in the lead (item type "team-member": the member's name and
// session; its status comes with the state's `team`), display-only, so its time is the data's own; and a team message
// (item "team-message": who sent it to whom, the message as sent, without the lines around its fence).
entryViews.register(MEMBER_ENTRY_KIND, {
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || typeof d.name !== "string" || typeof d.sessionId !== "string") return;
    const agent = cardAgent(d.agent);
    items.push({ type: "team-member", name: d.name, sessionId: d.sessionId, ...(agent ? { agent } : {}), ...stamp(entry, d) });
  },
});
entryViews.register(MESSAGE_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data ?? {};
    const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 80) : "");
    // (Stage 5.0h, D266) note: the end of a member's run told to its lead (its answer, a failure, a stop)
    const note = TEAM_NOTES.includes(d.note) ? { note: d.note } : {};
    items.push({ type: "team-message", from: str(d.from), fromId: NUM_ID.test(String(d.fromId ?? "")) ? String(d.fromId) : "", to: str(d.to), ...note, text: teamMessageBody(textOf(message?.content)), ...src });
  },
});
// Spend's token limits (Stage 3.4i, src/features/spend.ts): a run that crossed a limit was stopped (a note, display-only:
// no model message; its time is the data's own). Scope "session" (the session's limit, its subagents' usage included)
// or "daily" (today's, every session's); limit and used in tokens.
entryViews.register(SPEND_ENTRY_KIND, {
  notes: ["spend_session_stopped", "spend_daily_stopped"],
  view: (entry, { items }) => {
    const d = entry.data;
    const ok = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
    if (!d || d.event !== "stopped" || (d.scope !== "session" && d.scope !== "daily") || !ok(d.limit) || !ok(d.used)) return;
    items.push({ type: "note", code: `spend_${d.scope}_stopped`, params: { limit: d.limit, used: d.used }, text: spendStopText(d.scope, d.limit, d.used), ...stamp(entry, d) });
  },
});
// Push (Stage 3.5e, D116; src/push.ts notePush): the owner pushed the folder's branch to GitHub (a note; its write entry
// also tells the model, a [note] message: no new turn). A failed or cancelled push leaves no entry.
entryViews.register(PUSH_ENTRY_KIND, {
  notes: ["push_done"],
  view: (entry, { items }) => {
    const n = pushNote(entry.data);
    if (!n) return;
    items.push({ type: "note", code: "push_done", params: n.params, text: n.text, ...stamp(entry, entry.data) });
  },
});
/** Records a command's outcome (src/features/shell.ts): a write entry, with the agent's message when `context`;
 * `requestId` (Stage 5.0v: "shell:<the request's id>") lets a retry after a restart find it (submissionByRequest). */
export async function noteShell(conv: any, d: ShellData, timeoutMs?: number, requestId?: string): Promise<void> {
  const model = d.context ? { model: [{ role: "user", content: [{ type: "text", text: shellMessage(d, timeoutMs) }], timestamp: d.at }] } : {};
  await conv.submit({ type: "write", entry: { kind: SHELL_ENTRY_KIND, data: d, ...model }, ...(requestId !== undefined ? { requestId } : {}) }, context);
}
/**
 * The whole stored output of one command entry (GET /api/sessions/:id/shell/<entryId>), display-masked; undefined for
 * an id that is not one of this conversation's command entries.
 */
export async function shellEntryOutput(conv: any, entryId: number): Promise<{ entryId: number; text: string; truncated: boolean } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  if (!entry || Number(entry.id) !== entryId || entry.kind !== SHELL_ENTRY_KIND || typeof entry.data?.output !== "string") return undefined;
  const { text, truncated } = maskAllClipped(entry.data.output);
  return { entryId, text, truncated: truncated || entry.data.truncated === true };
}

/**
 * A refused fork (POST /api/sessions/:id/fork): 404 no_such_entry (not an entry of this session's history), 400
 * not_forkable (not one of the assistant's finished answers), 404 no such session (SessionGone covers it otherwise).
 */
export class ForkRefused extends Refusal {
  constructor(message: string, code: string, status: number) { super(code, status, message); }
}
/** An answer a fork may end with: one that called no tools (a fork ending in a call would wait for its results). */
const isForkable = (message: any): boolean =>
  message?.role === "assistant" && message.stopReason !== "toolUse" && !(message.content ?? []).some((p: any) => p?.type === "toolCall");
/**
 * The entry a fork of `conv` ends with: one of its visible entries (its own, or one it inherited as a fork; entries()
 * is fork-aware, so another session's entry is never found), an assistant answer that called no tools. ForkRefused
 * otherwise.
 */
export async function forkPoint(conv: any, entryId: number): Promise<any> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) throw new ForkRefused("invalid entryId", "bad_entry", 400);
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  if (!entry || Number(entry.id) !== entryId) throw new ForkRefused("no such message in this session", "no_such_entry", 404);
  if (entry.kind !== "pi.assistant" || !isForkable(entry.model?.[0])) throw new ForkRefused("fork from one of the assistant's finished answers", "not_forkable", 400);
  return entry;
}
/** The " (fork)" a fork's title ends with (a resend's: " (edit)" / " (retry)"); the source's title is cut so the whole fits TITLE_MAX. */
const FORK_SUFFIX = " (fork)";
export const forkTitle = (title: string, suffix = FORK_SUFFIX): string => `${maskAll(title || "(untitled)").slice(0, TITLE_MAX - suffix.length)}${suffix}`;
/** How a branch differs from its source (branchSession): its title suffix, a model of its own, the resend's request id. */
export type BranchOptions = { suffix?: string; model?: { ref: ModelRef; thinkingLevel: string }; requestId?: string };
/** How many resend request ids a session's meta remembers (resends). */
export const RESENDS_KEEP = 20;
/**
 * Fork session `src` at its entry `entryId` (Stage 2.3e; adapted from pi-pocket (MIT) commands.ts fork): a new
 * session of the same project whose history is the source's through that entry (pi-durable conv.fork: the entries
 * stay the parent's, the agent document as of the entry: its model, thinking level, instructions). Its meta is new
 * (SessionMeta forks "initial"): title "<title> (fork)", forkedFrom, the source's project (resolved: a session of the
 * old default project has none stored), its model choice (modelSet / ownModel: else the default would replace the
 * inherited model on the first send) and stoppedTasks (inherited stopped answers keep saying "Stopped."). Its cwd is
 * the project root `root.path`, also when the source works in a worktree: meta.worktree and a worktree cwd go together
 * (the pill, Remove worktree, the source's delete removing the folder), so a fork gets a worktree of its own or none
 * (the route makes it, attachWorktree). The caller checked the project (projects.exclusive) and forkPoint.
 */
export async function forkSession(agent: Agent, src: any, entryId: number, root: { id: string; path: string }) {
  return branchSession(agent, src, entryId, root);
}
/**
 * forkSession at any visible entry `at` (Stage 2.3f: a resend forks just before a user message, whatever entry that
 * is), or, with `at` undefined (the message was the session's first), a new session with none of its history: the
 * source's current model, thinking level and instructions, forkedFrom.entryId 0. `o.model`: the branch's own model
 * (modelSet / ownModel and the agent's model and level, all in the creating commit). `o.requestId`: recorded in the
 * source's meta (resends) in that same commit, so resendFork finds this branch for a repeated request.
 */
export async function branchSession(agent: Agent, src: any, at: number | undefined, root: { id: string; path: string }, o: BranchOptions = {}) {
  const meta: any = await agent.harness.snapshot(SessionMeta, src.id, context);
  if (!meta?.createdAt || meta.deletedAt) throw new SessionGone("no such session");
  const now = Date.now();
  const model = o.model ? { model: { provider: o.model.ref.provider, modelId: o.model.ref.modelId }, thinkingLevel: o.model.thinkingLevel as any } : {};
  const init = async (tx: any, id: any) => {
    Object.assign(await tx.doc(SessionMeta, id), {
      title: forkTitle(meta.title ?? "", o.suffix), createdAt: now, updatedAt: now,
      ...(root.id ? { projectId: root.id } : {}),
      forkedFrom: { sessionId: String(src.id), entryId: at ?? 0 },
      ...(o.model ? { modelSet: true, ownModel: { ...model.model!, thinkingLevel: o.model.thinkingLevel } }
        : { ...(meta.modelSet ? { modelSet: true } : {}), ...(meta.ownModel ? { ownModel: structuredClone(meta.ownModel) } : {}) }),
      ...(at !== undefined && Array.isArray(meta.stoppedTasks) && meta.stoppedTasks.length ? { stoppedTasks: [...meta.stoppedTasks] } : {}),
      ...(at !== undefined && meta.pipRelayed === true ? { pipRelayed: true } : {}), // (its history may hold PiP's messages, Stage 3.7v)
      ...(at !== undefined && meta.archify === true ? { archify: true } : {}), // (its history may hold the /skill:archify request, Stage 3.9h)
      ...(at !== undefined && meta.design === true ? { design: true } : {}), // (its history may hold design work, Stage 4.0a; the design folder starts empty)
      ...(Array.isArray(meta.tags) && meta.tags.length ? { tags: meta.tags.filter((x: unknown) => typeof x === "string") } : {}), // (Stage 3.8h: the same work's branch stays in a filtered list)
    });
    if (o.requestId !== undefined) {
      const sm = await tx.doc(SessionMeta, src.id);
      if (!sm.createdAt || sm.deletedAt) throw new SessionGone("no such session");
      sm.resends = [...(Array.isArray(sm.resends) ? sm.resends : []), { requestId: o.requestId, id: String(id) }].slice(-RESENDS_KEEP);
    }
  };
  // a linked session's branch is a top-level session (meta.parent is not copied): its restrictions, which live in its
  // agent document (a subagent's: no subagent tool, its instructions, subagents.ts spawn), do not come along (Stage
  // 3.2h; links.ts linkInstructions per kind, 3.3f)
  // (withoutLinkInstructions, Stage 3.3g: a team member's instructions are its own, then its lead's, which stay)
  const child = linkInstructions(meta.parent);
  if (at !== undefined) return src.fork(at, { ownership: { kind: "ownerless" }, agent: { cwd: root.path, ...model, ...(child !== undefined ? { tools: null } : {}) }, init: async (tx: any, id: any) => {
    await init(tx, id);
    // the instructions as of the entry: the linked session's part dropped while it is still there (a person's own stay)
    if (child !== undefined) {
      const a: any = await tx.doc(AgentDoc, id).catch(() => undefined);
      const rest = a ? withoutLinkInstructions(meta.parent, a.instructions) : undefined;
      if (a && rest !== a.instructions) await configure(tx, id, { instructions: (rest as string | null) || null });
    }
  } }, context);
  const cur = await src.agent(context);
  const kept = withoutLinkInstructions(meta.parent, cur?.instructions);
  return agent.harness.createConversation({
    ownership: { kind: "ownerless" },
    agent: {
      ...(cur?.model ? { model: cur.model } : {}), ...(cur?.thinkingLevel ? { thinkingLevel: cur.thinkingLevel } : {}),
      ...(typeof kept === "string" && kept ? { instructions: kept } : {}),
      cwd: root.path, ...model,
    },
    init,
  }, context);
}
/** The live session a resend with this request id already made from `src` (meta.resends), else undefined. */
export async function resendFork(agent: Agent, src: any, requestId: string): Promise<any> {
  const meta: any = await agent.harness.snapshot(SessionMeta, src.id, context);
  const hit = (Array.isArray(meta?.resends) ? meta.resends : []).findLast((r: any) => r?.requestId === requestId);
  return hit ? getSession(agent, String(hit.id)) : undefined;
}
/** `command`: the message was a typed template / skill (Stage 2.5e): what was typed; `text` is then its expansion. */
export type ResendCommand = { kind: "template" | "skill"; name: string; typed: string };
export type ResendPoint = { entryId: number; at?: number; text: string; attachments: { name: string; display: string }[]; owner?: string; command?: ResendCommand };
const isUserEntry = (e: any) => e?.kind === "pi.user" || e?.kind === ATTACH_ENTRY_KIND;
/** What a resend sends again: a user message, or a parent agent's message in a subagent (Stage 4.7n: its card; the fork is the person's). */
const isResendable = (e: any) => isUserEntry(e) || e?.kind === SUBAGENT_MESSAGE_KIND;
/**
 * The user message a resend sends again (Stage 2.3f; adapted from pi-pocket (MIT) commands.ts resend): entry
 * `entryId` when it is one (pi.user, or piayn.user with attachments); for an answer (pi.assistant: Retry on its model
 * error or cut-off note), the newest user message before it. `at`: the newest visible entry before that message (the
 * fork ends there; undefined when it was the first), `text` what the user typed as stored (execution-masked), and the
 * attachments to send again: their names and the session whose uploads folder holds them (owner). ForkRefused:
 * bad_entry 400, no_such_entry 404, not_resendable 400 (another kind, or no user message before the answer).
 */
export async function resendPoint(conv: any, entryId: number): Promise<ResendPoint> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) throw new ForkRefused("invalid entryId", "bad_entry", 400);
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  let entry = page.items?.[0];
  if (!entry || Number(entry.id) !== entryId) throw new ForkRefused("no such message in this session", "no_such_entry", 404);
  if (entry.kind === "pi.assistant") {
    // the answer's prompt: the newest user message before it (pages newest first, at most HISTORY_SCAN entries)
    let cursor: unknown, seen = 0, found: any;
    do {
      const p = await conv.entries({ maxEntryId: entryId - 1 }, HISTORY_PAGE, cursor, context);
      found = (p.items ?? []).find(isResendable);
      seen += (p.items ?? []).length;
      cursor = p.next;
    } while (!found && cursor !== undefined && seen < HISTORY_SCAN);
    if (!found) throw new ForkRefused("no message of yours before this answer", "not_resendable", 400);
    entry = found;
  } else if (!isResendable(entry)) throw new ForkRefused("send one of your messages again", "not_resendable", 400);
  const id = Number(entry.id);
  const prev = (await conv.entries({ maxEntryId: id - 1 }, 1, undefined, context)).items?.[0];
  const item: any = userItem(entry.model?.[0]?.content, entry);
  const refs = entry.kind === ATTACH_ENTRY_KIND && Array.isArray(entry.data?.attachments) ? entry.data.attachments.slice(0, MAX_ATTACHMENTS) : [];
  const owner = refs.map((a: any) => uploadOwner(a).owner).find((x: any) => x !== undefined);
  return {
    entryId: id, ...(prev ? { at: Number(prev.id) } : {}), text: String(item.text ?? ""),
    attachments: refs.filter((a: any) => typeof a?.name === "string").map((a: any) => ({ name: a.name, display: String(a.display ?? a.name) })),
    ...(owner ? { owner } : {}), ...(item.command ? { command: item.command } : {}),
  };
}
/**
 * The text a resend sends: the stored one when `edited` is absent or what the user saw of it (the display-masked text,
 * ends trimmed): an edit that changes nothing is the same as sending the message again, and keeps the stored values
 * behind its [REDACTED] parts. An edit that keeps a display-masked part (more [REDACTED] than stored) is refused
 * (text_masked), as for instructions: the literal would replace the real value. Empty with no attachments:
 * text_required. An edit sendMessage would refuse (checkSendable: InputRejected) is refused here already.
 * A typed template / skill (point.command, Stage 2.5e): the Edit dialog shows what was typed, so that (display-masked)
 * is unchanged too, and the stored expansion is sent again with its command; an edit is checked against what was typed
 * (the caller expands an edited "/name ..." again).
 */
export function resendText(point: ResendPoint, edited: unknown): { text: string; edited: boolean; command?: ResendCommand } {
  if (edited !== undefined && typeof edited !== "string") throw new ForkRefused("text must be text", "bad_text", 400);
  const shown = maskAll(point.text), typed = point.command?.typed;
  const same = { text: point.text, edited: false, ...(point.command ? { command: point.command } : {}) };
  if (edited === undefined || edited.trim() === shown.trim()) return same;
  if (typed !== undefined && edited.trim() === maskAll(typed).trim()) return same;
  const base = typed ?? point.text; // what the user edited
  if (maskAll(base) !== base && redactions(edited) > redactions(base)) throw new ForkRefused("the message keeps hidden ([REDACTED]) parts", "text_masked", 400);
  if (!edited.trim() && !point.attachments.length) throw new ForkRefused("text is required", "text_required", 400);
  checkSendable(edited); // as sendMessage, before the fork exists (InputRejected: 400 input_unscannable)
  return { text: edited, edited: true };
}
/**
 * A fork's source for /state: {sessionId, entryId, title (display-masked; "" when untitled), gone (deleted, or no
 * longer a piayn session)}; undefined when the session is not a fork.
 */
export async function forkedFromInfo(agent: Agent, conv: any): Promise<(ForkedFrom & { title: string; gone: boolean }) | undefined> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  const f = forkedField(meta).forkedFrom;
  if (!f) return undefined;
  const src = await getSession(agent, f.sessionId).catch(() => undefined);
  const sm: any = src ? await agent.harness.snapshot(SessionMeta, src.id, context).catch(() => undefined) : undefined;
  return { ...f, title: sm ? maskAll(sm.title || "") : "", gone: !src };
}

/**
 * `id` is one of the sessions `conv` was forked from (its source, the source's source, ...), deleted ones included (a
 * delete is a tombstone: the meta stays). At most FORK_WALK_MAX steps, so a broken chain cannot loop.
 */
const FORK_WALK_MAX = 64;
export async function isForkAncestor(agent: Agent, conv: any, id: string): Promise<boolean> {
  let at = String(conv.id);
  for (let i = 0; i < FORK_WALK_MAX; i++) {
    const meta: any = await agent.harness.snapshot(SessionMeta, Number(at) as any, context).catch(() => undefined);
    const f = forkedField(meta).forkedFrom;
    if (!f || !/^\d+$/.test(f.sessionId)) return false;
    if (f.sessionId === id) return true;
    at = f.sessionId;
  }
  return false;
}

/** How many stopped generation tasks a session's meta remembers (stoppedTasks); older ones read as cut_off. */
export const STOPPED_KEEP = 50;

/**
 * Stop (the abort route, Esc Esc). First record the running generation task in meta.stoppedTasks, read from pi.live in
 * the same commit, so summarize can tell a Stop from a cut-off it did not cause (Stage 2.2a: a restart whose resumed
 * generation ends without answering looked exactly like a Stop). onRecorded runs before the abort (the server adds the
 * task to its open view's set, so the aborted entry never shows as anything else). A failed record never blocks the
 * Stop. Then pi-durable's abort, which also withdraws every queued message.
 * `only` (Stage 3.8c: a queued message's Interrupt, src/queue-move.ts): stop only that run; another run (or none) is
 * left alone (nothing recorded, no abort; false). Otherwise true.
 */
export async function stopSession(conv: any, onRecorded?: (taskId: number) => unknown, only?: number): Promise<boolean> {
  let task: number | undefined, other = false;
  try {
    task = await conv.commit(async (tx: any) => {
      const id = (await tx.doc(LiveDoc, conv.id)).run?.taskId;
      if (only !== undefined && Number(id) !== only) { other = true; return undefined; }
      if (id === undefined) return undefined;
      const m = await tx.doc(SessionMeta, conv.id);
      if (!m.createdAt) return undefined;
      const kept = (m.stoppedTasks ?? []).filter((t: number) => t !== id);
      m.stoppedTasks = [...kept, Number(id)].slice(-STOPPED_KEEP);
      return Number(id);
    }, context);
  } catch { task = undefined; if (only !== undefined) other = true; }
  if (other) return false;
  if (task !== undefined) await onRecorded?.(task);
  await conv.abort(context);
  return true;
}

/**
 * pi-durable's report as one log line (masked): its kind, the task it is about (its kind, id and session) with the
 * reason and, for `task_interrupted` (Stage 4.7l, D224: crashes ended a tool call, a compaction or a generation; a run
 * that ends so also leaves pi.live.runFailure, which the transcript and the list show), how often it was cut off; then
 * the error's message.
 */
export function reportLine(r: any): string {
  const e = r && typeof r === "object" && "error" in r ? r.error : r, task = r?.task;
  const about = task && typeof task === "object" ? ` session ${String(task.conversationId)} ${String(task.kind)} task ${String(task.id)}` : "";
  const why = typeof r?.reason === "string" ? ` (${r.reason}${typeof r.restarts === "number" ? `, cut off ${r.restarts} time${r.restarts === 1 ? "" : "s"}` : ""})` : "";
  const msg = e === undefined || e === null ? "" : String(e?.message ?? e);
  return maskAll(`${r?.kind ? `${r.kind}:` : ""}${about}${why}${msg ? `${about || why ? ": " : r?.kind ? " " : ""}${msg}` : ""}`);
}

/**
 * Why a run ended without an answer (Stage 4.7l, D224; pi-durable 1.5 pi.live.runFailure; after pi-pocket (MIT) #248
 * 223a03d8 / e55e001d / b704f214, whose failure line piayn gets from pi-durable's own record: kept with pi.live, so a
 * restart keeps it, and removed by the commit that starts the next run). The reasons a Continue resumes
 * (continueSession): every failure but a Stop (`aborted`: the transcript says "Stopped."), a reset (its note) and
 * `nothing_to_answer` (a continue after an answer: nothing is owed).
 */
export const CONTINUABLE: ReadonlySet<string> = new Set(["model_error", "no_model", "faulted", "orphaned", "interrupted", "restart_limit", "turn_limit"]);
/** The English line of each reason the transcript shows (the UI says it in its language: runfail.<reason>). */
export const RUN_FAILURE_TEXT: Readonly<Record<string, string>> = {
  model_error: "The run ended: the model returned an error.",
  no_model: "The run ended: its model is not available.",
  faulted: "The run ended: an internal error stopped it.",
  orphaned: "The run ended: its task could not run on this server.",
  interrupted: "The run ended: the server stopped while the model was answering, too often.",
  restart_limit: "The run ended: restarts cut it off too many times.",
  turn_limit: "The run stopped at its turn limit.",
  nothing_to_answer: "Nothing to continue: the last message already has its answer.",
};
/** How much of a failure's detail the transcript line carries (after masking). */
export const RUN_FAILURE_DETAIL = 300;
/**
 * The transcript's line for an idle conversation whose last run ended without an answer (`live`: its pi.live), NOT
 * masked (summarize masks it): {type "run-failure", reason, detail?, continuable?, text}; undefined while a run goes,
 * after a Stop or a reset, or when the last run answered. A model error's detail is left out (the answer's own note
 * says it), unless that note is hidden (a request the limit gate handed back, isLimitResend).
 */
export function runFailureItem(live: any): Record<string, unknown> | undefined {
  const rf = live?.runFailure;
  if (live?.run !== undefined || !rf || typeof rf.reason !== "string" || !(rf.reason in RUN_FAILURE_TEXT)) return undefined;
  const reason: string = rf.reason;
  const raw = typeof rf.detail === "string" ? rf.detail.slice(0, 4000) : "";
  const detail = reason === "model_error" && !isLimitResend({ stopReason: "error", errorMessage: raw }) ? "" : raw;
  return { type: "run-failure", reason, ...(detail ? { detail } : {}), ...(CONTINUABLE.has(reason) ? { continuable: true } : {}), text: RUN_FAILURE_TEXT[reason] };
}
/**
 * The session list's line for a failed run (agent.activity's `failed`, src/features/priority.ts), from pi.live's
 * runFailure: undefined for none, a Stop, a reset, nothing to answer, and a handed-back limit request (as the transcript
 * hides its note). Not masked, not cut: the caller does both.
 */
export function runFailureWhy(live: any): string | undefined {
  const rf = live?.runFailure;
  if (live?.run !== undefined || !rf || !CONTINUABLE.has(rf.reason)) return undefined;
  const detail = typeof rf.detail === "string" ? rf.detail.slice(0, 4000) : "";
  if (rf.reason === "model_error") return isLimitResend({ stopReason: "error", errorMessage: detail }) ? undefined : detail || "the model failed";
  const line = RUN_FAILURE_TEXT[rf.reason]!.replace(/^The run (?:ended|stopped)(?:: | )/, "").replace(/\.$/, "");
  return detail ? `${line}: ${detail}` : line;
}

/** Continue refused (POST /continue): {error, code} with `status` over HTTP. */
export class ContinueRefused extends Refusal {
  constructor(message: string, code: string, status = 409) { super(code, status, message); }
}
/**
 * Continue (Stage 4.7l, D224; pi-durable 1.5 `submit({type: "continue"})`): a run that ended without an answer
 * (pi.live.runFailure, a CONTINUABLE reason) runs again on the context as it is, without a message of the person's.
 * Under the session lock, after the send gates (a "!" command, Spend's limits) as sendMessage: the session must not be
 * deleted, must be idle (409 session_busy) and its last run must have failed (409 not_continuable). The model and the
 * level are chosen as for a message (agent.chooseNext: a session that follows the default takes the default now, so a
 * run that failed for a missing model goes on with the one set since). The session comes back from the archive and
 * moves up as a message brings it. `requestId`: a repeat finds the continue its first request made (pi-durable keeps
 * one submission per requestId) and is not refused for the run that one started.
 */
export async function continueSession(agent: Pick<Agent, "chooseNext">, conv: any, requestId?: string): Promise<{ id: string }> {
  return withSessionLock(String(conv.id), async () => {
    checkSendGates(String(conv.id));
    const cur = await conv.agent(context);
    const { modelSet, own, meta } = await readModelChoice(conv, cur); // SessionGone when deleted
    const known = await conv.commit(async (tx: any) => {
      const m = await tx.doc(SessionMeta, conv.id);
      if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
      if (requestId !== undefined && await tx.submissionByRequest(conv.id, requestId)) return true;
      const live = await tx.doc(LiveDoc, conv.id);
      if (live.run !== undefined) throw new ContinueRefused("the session is working", "session_busy");
      if (!live.runFailure || !CONTINUABLE.has(live.runFailure.reason)) throw new ContinueRefused("there is no failed run to continue", "not_continuable");
      if (m.archivedAt) delete m.archivedAt;
      m.updatedAt = Date.now();
      return false;
    }, context);
    if (!known) {
      const want = agent.chooseNext(cur, modelSet, own, meta);
      const change: Record<string, unknown> = {};
      if (want.thinkingLevel && cur.thinkingLevel !== want.thinkingLevel) change.thinkingLevel = want.thinkingLevel;
      if (want.model && (cur.model?.provider !== want.model.provider || cur.model?.modelId !== want.model.modelId)) change.model = { provider: want.model.provider, modelId: want.model.modelId };
      const cm = want.codeModeChange && !(await sessionBusy(conv)) ? want.codeModeChange : undefined;
      if (change.thinkingLevel || change.model || cm) await conv.configure({ ...change, ...(cm ?? {}) }, context);
    }
    try {
      const sub = await conv.submit({ type: "continue", ...(requestId !== undefined ? { requestId } : {}) }, context);
      return { id: String(sub.id) };
    } catch (e) {
      if (e instanceof ConversationBusy) throw new ContinueRefused("the session is working", "session_busy");
      throw e;
    }
  });
}

/** The generation tasks recorded as stopped (stopSession), for summarize's opts.stopped. */
export async function stoppedTasks(agent: Agent, conv: any): Promise<Set<number>> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  return new Set((Array.isArray(meta?.stoppedTasks) ? meta.stoppedTasks : []).map(Number));
}

/** Entries per page when the export reads the whole history (pi-pocket's allEntries uses the same). */
const EXPORT_PAGE = 256;
/**
 * The whole session as Markdown (GET /api/sessions/:id/export, src/export.ts): summarize with opts.full (every entry,
 * masked, no cuts), then transcriptMarkdown. The entries are the conversation's whole history (Conversation.entries,
 * paged oldest first, as pi-pocket's allEntries), not the view's: the view holds a window of the newest entries
 * (src/durable-views.ts VIEW_WINDOW). The docs (live run, model, inbox) still
 * come from the view; compaction and reset entries become inline notes. cwd: the session's folder as the caller knows
 * it (its project's path), else the conversation's own.
 */
export async function exportSession(agent: Agent, conv: any, cwd?: string, now = new Date()): Promise<{ title: string; markdown: string }> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  // deleted since the route found it: SessionGone (404), as the other session actions
  if (!meta?.createdAt || meta.deletedAt) throw new SessionGone("no such session");
  const stopped = await stoppedTasks(agent, conv);
  const view = await viewOnce(conv, context);
  const entries = await allEntries(conv);
  const s = summarize({ ...view, entries }, { stopped, full: true, mcpCard: await mcpCardFor(agent, conv) });
  const title = maskAll(String(meta?.title ?? ""));
  const folder = cwd ?? String(view?.docs?.["pi.agent"]?.cwd ?? "");
  return { title, markdown: transcriptMarkdown({ title, cwd: folder, model: s.model, exportedAt: now, items: s.items }) };
}

// ---- find in session (Stage 2.5i; adapted from pi-pocket (MIT) web/sheets/find.js searchText): the browser's find
// misses what the transcript has not drawn (earlier history, folded cards), so the server searches the session's whole
// stored history, the export's way (allEntries, summarize full: masked, not clipped).

/** Longest query, most matches per answer, and the snippet's context before / after the hit (characters). */
export const MAX_SEARCH_QUERY = 200;
export const MAX_SEARCH_RESULTS = 100;
const SNIPPET_BEFORE = 50, SNIPPET_AFTER = 90;
/** Arguments of a tool call that say what it worked on (its card's target), searched with its output. */
const SEARCH_ARGS = ["path", "command", "pattern", "url", "query", "code"];
/**
 * What a state item says, to find text in: messages (a typed command too), thinking, a tool call's target arguments
 * and output, a compaction's summary and a reset's handoff. A note's own line is not searched: the UI shows it in its
 * own language (note.<code>), the item's text is the server's English fallback.
 */
export function searchText(item: any): string {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  if (item?.type === "user") return [s(item.command?.typed), s(item.text)].filter(Boolean).join("\n");
  if (item?.type === "assistant" || item?.type === "thinking") return s(item.text);
  if (item?.type === "tool") {
    const a = item.args && typeof item.args === "object" ? item.args : {};
    return [...SEARCH_ARGS.map((k) => s(a[k])), s(item.output)].filter(Boolean).join("\n");
  }
  if (item?.type === "note") return [s(item.summary), s(item.handoff)].filter(Boolean).join("\n");
  if (item?.type === "shell") return [s(item.command), s(item.output)].filter(Boolean).join("\n"); // (Stage 3.1c)
  if (item?.type === "subagent-report") return s(item.text); // (Stage 3.2h)
  if (item?.type === "pip-report") return s(item.text); // (Stage 3.3h)
  if (item?.type === "pr-event") return s(item.text); // (Stage 3.3j)
  if (item?.type === "team-message") return s(item.text); // (Stage 3.3g)
  if (item?.type === "subagent-message") return s(item.text); // (Stage 4.7n)
  return "";
}
export type SearchMatch = { entryId: number; type: string; n: number; snippet: string; from: number; len: number; at?: number; name?: string };
/**
 * Matches of `query` (trimmed, runs of white space as one space, case-insensitive) in masked items (summarize's), newest
 * first, at most `max`: one per item, with its entryId and n (its place among the items of that entry: an answer's
 * thinking, texts and tool cards share one entry), and a snippet around the first hit (from/len: the hit in the
 * snippet). The items are already masked, so a secret is neither found nor shown. total: every matching item.
 */
export function searchItems(items: any[], query: string, max = MAX_SEARCH_RESULTS): { matches: SearchMatch[]; total: number } {
  const needle = query.trim().replace(/\s+/g, " ");
  const matches: SearchMatch[] = [];
  if (!needle) return { matches, total: 0 };
  // the client's matcher (lib.js findRanges): found in the text itself, so from/len are the text's offsets even when a
  // character before the hit changes length when lowercased (İ)
  const re = new RegExp(needle.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "iu");
  const n = new Map<number, number>(), place: number[] = [];
  items.forEach((it, i) => { if (typeof it?.entryId === "number") { place[i] = n.get(it.entryId) ?? 0; n.set(it.entryId, place[i] + 1); } });
  let total = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (typeof it?.entryId !== "number" || it.queued) continue;
    const text = searchText(it).replace(/\s+/g, " ");
    const hit = re.exec(text);
    if (!hit || !hit[0]) continue;
    total++;
    if (matches.length >= max) continue;
    const at = hit.index, len = hit[0].length;
    const start = Math.max(0, at - SNIPPET_BEFORE), end = Math.min(text.length, at + len + SNIPPET_AFTER);
    const lead = start > 0 ? "…" : "";
    matches.push({
      entryId: it.entryId, type: String(it.type), n: place[i], snippet: `${lead}${text.slice(start, end)}${end < text.length ? "…" : ""}`, from: at - start + lead.length, len,
      ...(typeof it.at === "number" ? { at: it.at } : {}), ...(it.type === "tool" && typeof it.name === "string" ? { name: it.name } : {}),
    });
  }
  return { matches, total };
}
/**
 * Find in the session (GET /api/sessions/:id/search?q=): its whole stored history (fork-aware, earlier history included;
 * the live answer and queued messages are not stored yet), summarized like the export (masked, unclipped), then
 * searchItems. The query is never logged.
 */
export async function searchSession(agent: Agent, conv: any, query: string, max = MAX_SEARCH_RESULTS): Promise<{ matches: SearchMatch[]; total: number }> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  if (!meta?.createdAt || meta.deletedAt) throw new SessionGone("no such session");
  const stopped = await stoppedTasks(agent, conv);
  const view = await viewOnce(conv, context);
  return searchItems(summarize({ ...view, entries: await allEntries(conv) }, { stopped, full: true, mcpCard: await mcpCardFor(agent, conv) }).items, query, max);
}

// ---- the session's context by hand (Stage 2.2d; adapted from pi-pocket (MIT) commands.ts compact / reset /
// setInstructions): pi-durable's Conversation.compact / reset / configure({instructions}). None of them is refused while
// the session works, as in pi-pocket: a manual compaction summarizes while the answer goes on and places its summary at
// the next boundary, a reset is placed at the next boundary, new instructions apply from the next request (a section
// patch). Refused: a second manual compaction while one runs (two summaries would race), and (server.ts) a compaction
// without a usable model, like a send.

/** Longest instructions for the model, and longest focus of a manual compaction (pi-pocket's MAX_INSTRUCTIONS). */
export const MAX_INSTRUCTIONS = 8000;
/** Longest handoff note carried into a new context (pi-pocket's MAX_HANDOFF). */
export const MAX_HANDOFF = 20_000;
/** A compact / reset / instructions request the server refuses: {error, code, params?} with this status. */
export class ContextRefused extends Refusal {
  constructor(message: string, code: string, status: number, params?: Record<string, unknown>) { super(code, status, message, params); }
}
/**
 * One of the three texts, checked before anything is written: absent / null is "", anything else must be a string;
 * trimmed; at most `max` characters (413 text_too_long {max}); fully scannable for secrets (fail closed, as messages).
 * The caller masks it (maskExec) before pi-durable stores it.
 */
export function contextText(raw: unknown, field: string, max: number): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new ContextRefused(`${field} must be text`, "bad_text", 400);
  const t = raw.trim();
  if (t.length > max) throw new ContextRefused(`${field} is longer than ${max} characters`, "text_too_long", 413, { max });
  if (scanExhausted(t)) throw new ContextRefused(`${field} cannot be scanned for secrets`, "input_unscannable", 400);
  return t;
}
/** The meta check of every action: SessionGone when the session was deleted meanwhile (read-only commit). */
async function requireLive(conv: any): Promise<void> {
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
  }, context);
}
/** Whether a compaction (manual or automatic) is running in the session (pi.live compactions). */
async function compactionRunning(conv: any): Promise<boolean> {
  return conv.commit(async (tx: any) => ((await tx.doc(LiveDoc, conv.id)).compactions ?? []).length > 0, context);
}

/**
 * Start a manual compaction; returns its task id. Under the session lock: the model and level a send would use now are
 * applied first (chooseNext; the code mode only when idle, as sendMessage), so the summary is written by the session's
 * current model, not a stale one (a session that follows the default stores the default of its last send). `raw` is an
 * optional focus for the summary (pi-durable appends it as "Additional focus: ..."). 409 compacting while one runs.
 * Stop (conv.abort) also aborts it: a manual compaction is not a background task.
 */
export async function compactSession(agent: Pick<Agent, "chooseNext">, conv: any, raw: unknown): Promise<number> {
  const focus = contextText(raw, "instructions", MAX_INSTRUCTIONS);
  return withSessionLock(String(conv.id), async () => {
    const cur = await conv.agent(context);
    const { modelSet, own, meta } = await readModelChoice(conv, cur); // SessionGone when deleted
    if (await compactionRunning(conv)) throw new ContextRefused("a compaction is already running", "compacting", 409);
    const want = agent.chooseNext(cur, modelSet, own, meta);
    const change: Record<string, unknown> = {};
    if (want.thinkingLevel && cur.thinkingLevel !== want.thinkingLevel) change.thinkingLevel = want.thinkingLevel;
    if (want.model && (cur.model?.provider !== want.model.provider || cur.model?.modelId !== want.model.modelId)) change.model = { provider: want.model.provider, modelId: want.model.modelId };
    const cm = want.codeModeChange && !(await sessionBusy(conv)) ? want.codeModeChange : undefined;
    if (change.thinkingLevel || change.model || cm) await conv.configure({ ...change, ...(cm ?? {}) }, context);
    return Number(await conv.compact(focus ? maskExec(focus) : undefined, context));
  });
}

/** How a manual compaction went, as far as known after waiting: "started" while it still summarizes. */
export type CompactOutcome = { outcome: "done" | "nothing" | "failed" | "aborted" | "started"; error?: string };
/**
 * Wait up to `ms` for compaction `taskId` (outside the session lock). "Nothing to compact" leaves no entry and no
 * failure behind, so only this answer can say it; it is decided in the first phase, without a model call, so it comes
 * well within the wait. A longer summary goes on: the state's `compacting` and `compactionFailure` follow it.
 */
export async function compactOutcome(agent: Pick<Agent, "harness" | "pip">, taskId: number, ms = 2500): Promise<CompactOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled: any = await Promise.race([
    agent.harness.waitForTask(taskId as any, context).catch(() => undefined),
    new Promise((r) => { timer = setTimeout(() => r(undefined), ms); }),
  ]);
  clearTimeout(timer);
  const o = settled?.state?.outcome;
  if (!o) return { outcome: "started" };
  // PiP's own summary failed (Stage 3.4m, src/pip-compact.ts): its hook declined, so the task completed with no entry
  if (o.status === "completed" && o.result?.entryId === undefined && o.result?.submissionId === undefined) { const why = agent.pip?.compactFailure(taskId); if (why) return { outcome: "failed", error: maskAll(why).slice(0, 300) }; }
  if (o.status === "completed") return { outcome: o.result?.entryId === undefined && o.result?.submissionId === undefined ? "nothing" : "done" };
  if (o.status === "failed") return { outcome: "failed", error: maskAll(String(o.error?.message ?? "")).slice(0, 300) };
  return { outcome: "aborted" };
}

/**
 * Start a new context: the model no longer sees what came before (the transcript keeps it; the UI shows the active
 * context only, so the earlier messages leave the view too). `raw`: an optional handoff note, the new context's first
 * user message. While the session works pi-durable places it at the next boundary.
 */
export async function resetSession(conv: any, raw: unknown): Promise<void> {
  const handoff = contextText(raw, "handoff", MAX_HANDOFF);
  await withSessionLock(String(conv.id), async () => {
    await requireLive(conv);
    await conv.reset(handoff ? maskExec(handoff) : undefined, context);
  });
}

/**
 * The session's instructions for the model, display-masked ("" when none). `masked`: the display mask hid parts of the
 * stored text (a key-like value, a URL password or ?token= parameter typed in on purpose), which the editor cannot show.
 */
export async function sessionInstructions(conv: any): Promise<{ text: string; masked: boolean }> {
  const stored = String((await conv.agent(context))?.instructions ?? "");
  const text = maskAll(stored);
  return { text, masked: text !== stored };
}
const redactions = (s: string) => s.split("[REDACTED]").length - 1;
/**
 * Set what the model is told in every request of this session, after piayn's own sections (pi-durable renders
 * pi.agent.instructions as the last section, `instructions`). "" clears them. Stored execution-masked (a known secret
 * becomes [REDACTED]); unchanged text writes nothing (each change is a prompt patch, which restarts the provider's
 * prompt cache). The editor gets the text display-masked (sessionInstructions): sending that back unchanged keeps the
 * stored values; an edit that keeps a display-masked part (more [REDACTED] than stored) is refused
 * (instructions_masked), since the literal would replace the real value. Returns the stored text, display-masked.
 */
export async function setSessionInstructions(conv: any, raw: unknown): Promise<string> {
  if (typeof raw !== "string") throw new ContextRefused("text must be text", "bad_text", 400);
  const text = contextText(raw, "instructions", MAX_INSTRUCTIONS);
  return withSessionLock(String(conv.id), async () => {
    await requireLive(conv);
    const before = String((await conv.agent(context))?.instructions ?? "");
    const shown = maskAll(before);
    if (text === shown) return shown; // the editor's text back unchanged
    if (shown !== before && redactions(text) > redactions(before)) {
      throw new ContextRefused("the instructions keep hidden ([REDACTED]) parts", "instructions_masked", 400);
    }
    const stored = text ? maskExec(text) : "";
    if (stored !== before) await conv.configure({ instructions: stored || null }, context);
    return maskAll(stored);
  });
}

/**
 * Withdraw queued (not yet placed) messages: the one with submission id `id`, or all. Returns how many were withdrawn;
 * 0 for an id that was already placed, already withdrawn or belongs to another session (the inbox doc is per
 * conversation, so scoping is implicit). One atomic commit, the same effect as pi-durable's unexported
 * withdrawQueuedInputs (inbox.js), optionally for one id: the submission is settled unanswered/aborted and its inbox
 * item removed. Harness.abortSubmission is not used on purpose: it checks only the status, never the type, so it would
 * also withdraw a queued write (a compaction summary or reset) that pi-durable must still place.
 */
export async function withdrawQueued(conv: any, id?: number): Promise<number> {
  return conv.commit(async (tx: any) => {
    const items = (await tx.doc(InboxDoc, conv.id)).items;
    let n = 0;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.mode === "write" || (id !== undefined && it.id !== id)) continue;
      tx.settleSubmission(it.id, { status: "unanswered", reason: "aborted" });
      items.splice(i, 1);
      n++;
    }
    return n;
  }, context);
}

/** What editQueued gives back: the message's words and its attached files (this session's uploads). */
export type EditedQueued = { text: string; attachments: { name: string; display: string; size: number; mime: string; image: boolean }[] };
/**
 * Take a queued (not yet placed) message back to edit it (Stage 4.1g, D195; after pi-pocket (MIT) 0.27.0 #194 9a2ac92):
 * in ONE commit it leaves the queue as withdrawQueued does (settled unanswered/aborted, its inbox item removed) and its
 * words and attachments come back for the composer: what was typed (a template / skill: the typed "/name ...", not its
 * expansion; a scheduled or PiP message: without the prefix the model got). Nothing changes when it cannot come back:
 * "gone" (placed, withdrawn, another session's id, or a queued write), "not_editable" (not a person's message: a report
 * batch or another entry kind; an attachment from another session's uploads), "masked" (its words hold a part the
 * display masks: the box would get [REDACTED] in place of the real value, the same rule as resendText's text_masked).
 */
export async function editQueued(conv: any, id: number): Promise<EditedQueued | "gone" | "not_editable" | "masked"> {
  return conv.commit(async (tx: any) => {
    const items = (await tx.doc(InboxDoc, conv.id)).items;
    const i = items.findIndex((it: any) => Number(it.id) === id && it.mode !== "write");
    if (i < 0) return "gone";
    const it = items[i];
    const r = queuedEdit(it.entry?.model?.[0]?.content ?? it.content, it.entry, String(conv.id));
    if (typeof r === "string") return r;
    tx.settleSubmission(it.id, { status: "unanswered", reason: "aborted" });
    items.splice(i, 1);
    return r;
  }, context);
}
/**
 * Send what a person's Stop held (Stage 5.0d, D263; src/queue-hold.ts send): under the session lock and its send gates
 * (SendRefused: a "!" command, a spend limit), all in their order or the one `key`. The count; "gone"; "full".
 */
export async function sendHeld(agent: Agent, conv: any, key?: string): Promise<number | "gone" | "full"> {
  return withSessionLock(String(conv.id), async () => {
    checkSendGates(String(conv.id));
    return agent.held.send(conv, key);
  });
}
/**
 * Whether a queued (or held, Stage 5.0d) input can come back to the composer, and what comes (editQueued's rule): only a
 * plain or attachment message (no other entry kind), only this session's uploads, and not words the display masks.
 */
export function queuedEdit(content: unknown, entry: any, convId: string): EditedQueued | "not_editable" | "masked" {
  const kind = entry?.kind;
  if (kind !== undefined && kind !== ATTACH_ENTRY_KIND) return "not_editable";
  const item: any = userItem(content, entry);
  const text = String(item.command?.typed ?? item.text ?? "");
  const atts = (Array.isArray(item.attachments) ? item.attachments : []) as any[];
  if (atts.some((a) => !a.name || (a.owner !== undefined && a.owner !== convId))) return "not_editable";
  if (maskAll(text) !== text) return "masked";
  return { text, attachments: atts.map((a) => ({ name: a.name, display: a.display || a.name, size: a.size, mime: a.mime, image: a.image === true })) };
}

/** The goal hook's next message (goalYield): one text part, never a typed message's plain string. */
const isGoalContinue = (content: any) => Array.isArray(content) && content.length === 1 && content[0]?.type === "text" && typeof content[0].text === "string";
const textOf = (content: any) => typeof content === "string" ? content
  : (content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
/**
 * The session's first message and its first finished answer (Stage 2.5r, the model-written title): the text as the
 * transcript shows it (a typed template / skill: its expansion; attachments: only the typed text), the answer's text,
 * and the generation task that wrote it. Only the first finished answer (stopReason "stop"): a failed or stopped one
 * before it is passed over. undefined when there is none yet (or not within the first few pages). `pending`: an answer
 * yielded but maybe not stored yet (the generation hook runs before pi-durable's commit): with no stored finished answer
 * after the first message (all pages read), a finished pending one is the first.
 */
export async function firstExchange(conv: any, pending?: { taskId: string; answer: any }): Promise<{ text: string; answer: string; taskId?: string } | undefined> {
  let cursor: unknown, text: string | undefined, pages = 0;
  do {
    const page = await conv.entries({ order: "ascending" }, HISTORY_PAGE, cursor, context);
    for (const e of page.items ?? []) {
      const message = e?.model?.[0];
      if (text === undefined) { if (isUserEntry(e)) text = String(userItem(message?.content, e).text ?? ""); continue; }
      if (e?.kind === "pi.assistant" && message?.stopReason === "stop") return { text, answer: textOf(message.content), ...(e.byTaskId !== undefined ? { taskId: String(e.byTaskId) } : {}) };
    }
    cursor = page.next;
  } while (cursor !== undefined && ++pages < 4);
  if (text !== undefined && cursor === undefined && pending?.answer?.stopReason === "stop") return { text, answer: textOf(pending.answer.content), taskId: pending.taskId };
  return undefined;
}
/**
 * The session whose uploads folder holds an attachment: the <id> of its stored path <prefix>/<id>/<name> (either
 * prefix). A fork's inherited messages hold the source's files (Stage 2.3e), so the thumbnail URL names that session
 * (GET /uploads/<name>?from=<owner>, allowed for the fork's ancestors only). Nothing for a path of another shape.
 */
export const uploadOwner = (a: any): { owner?: string } => {
  const m = typeof a?.path === "string" ? /(?:^|\/)(\d{1,15})\/([^/]+)$/.exec(a.path) : null;
  return m && m[2] === a.name ? { owner: m[1] } : {};
};
/**
 * A user item for the UI. A message with attachments (entry kind piayn.user) shows only what the user typed (its first
 * text part, when userText says there was one) plus the references from the entry data: the note for the model and
 * the image parts never go into state (image base64 would be resent on every change).
 */
const userItem = (content: any, entry: any) => {
  if (entry?.kind !== ATTACH_ENTRY_KIND) return { type: "user", text: textOf(content) };
  const data = entry.data ?? {};
  const first = Array.isArray(content) ? content.find((p: any) => p?.type === "text") : undefined;
  const text = data.userText ? (typeof content === "string" ? content : String(first?.text ?? "")) : "";
  const attachments = (Array.isArray(data.attachments) ? data.attachments : []).slice(0, MAX_ATTACHMENTS).map((a: any) => ({
    name: String(a?.name ?? ""), display: String(a?.display ?? a?.name ?? ""), size: Number(a?.size) || 0, mime: String(a?.mime ?? ""), image: a?.image === true, sent: a?.sent === true,
    ...uploadOwner(a),
  }));
  // a typed template / skill command (Stage 2.5e): what was typed, shown with the text it became folded below it
  const c = data.command;
  const command = c && typeof c.typed === "string" && (c.kind === "template" || c.kind === "skill") ? { command: { kind: c.kind, name: String(c.name ?? ""), typed: c.typed } } : {};
  // a scheduled message (Stage 2.5k): the text without the prefix the model got, and the mark
  // (one PiP scheduled into a session, Stage 3.3h: its VIA_PREFIX after that prefix goes too, and it is marked via "pip")
  if (data.scheduled) {
    const t = text.startsWith(SCHEDULED_PREFIX) ? text.slice(SCHEDULED_PREFIX.length) : text;
    return { type: "user", text: t.startsWith(VIA_PREFIX) ? t.slice(VIA_PREFIX.length) : t, attachments, ...command, scheduled: true, ...(t.startsWith(VIA_PREFIX) ? { via: "pip" } : {}) };
  }
  // a message PiP sent (Stage 3.3h): the text without the prefix the model got, and the mark
  if (data.via === "pip") return { type: "user", text: text.startsWith(VIA_PREFIX) ? text.slice(VIA_PREFIX.length) : text, attachments, ...command, via: "pip" };
  return { type: "user", text, attachments, ...command };
};

export type SummarizeOptions = {
  contextWindow?: (provider: string, modelId: string) => number | undefined;
  /** The compaction settings now (Agent.compaction, Stage 3.9x); absent: pi-durable's defaults. */
  compaction?: () => CompactionSettings;
  /** The generation tasks the user stopped (stoppedTasks); without it no cut-off answer reads as "Stopped.". */
  stopped?: ReadonlySet<number>;
  /** When the running run's task started (runStartedAt): the elapsed timer's origin. Without it the UI counts from
   * when it first saw the run. */
  runStartedAt?: number;
  /** The server clock (tests pin it); Date.now by default. */
  now?: () => number;
  /** The whole transcript (GET /export, src/export.ts): no per-item cuts and no 400-item window. Still masked. */
  full?: boolean;
  /** Tasks with an answer (pi.assistant) newer than every entry given (historyItems: a page's later entries): a cut-off
   * answer by one of them was "resumed", as in the state, which sees both. */
  laterTasks?: ReadonlySet<unknown>;
  /**
   * (Stage 3.7m) An MCP call's card from the start (item.mcp: running, blocked by a guard, interrupted), before its
   * result's details carry it: the session's project's MCP tool index (mcpCardFor). Without it a call's card has item.mcp
   * only from its result.
   */
  mcpCard?: McpCardLookup;
  /** (Stage 4.7k, D223) The session stream's masking memo (mask.ts createMaskMemo): a tick masks only what is new. */
  maskMemo?: MaskMemo;
  /**
   * (Stage 4.7m, D225) This conversation's booked cost and the part of it the provider billed (the spend ledger's
   * costOf, micro-dollars): the meter's usage.billed. Absent (or undefined: the ledger off, not counted yet): an estimate.
   */
  billed?: () => { costMicro: number; billedMicro: number } | undefined;
  /** (Stage 4.5c) Given every item of the view, masked and clipped, before the 400-item window (the hub checks a tab's
   * cursor against them: src/state-cursor.ts stateDelta). */
  unwindowed?: (items: any[]) => void;
};
/** The card of an exposed MCP tool name in one session's project (src/mcp/tools.ts McpTools.cardOf), or undefined. */
export type McpCardLookup = (tool: string) => { mcp: McpCard } | undefined;
/**
 * (Stage 3.7m, design §12.10) SummarizeOptions.mcpCard for a session: its project's MCP tool index (agent.mcp.cardOf);
 * undefined without MCP or a project. Every caller of summarize / historyItems for a session passes it (the hub, /history,
 * the export, find in session, PiP), so a call's badge is the same from its start to its result.
 */
export async function mcpCardFor(agent: Agent, conv: any): Promise<McpCardLookup | undefined> {
  const mcp = agent.mcp;
  if (!mcp) return undefined;
  const pid = await sessionProject(agent, conv).catch(() => "");
  return pid ? (tool) => mcp.cardOf(pid, tool) : undefined;
}
/**
 * When the run's task (pi.live run.taskId, the generation that settles its inputs) first ran: pi-durable stamps
 * startedAt on its record and keeps it through waits and recovery, so a run resumed after a restart keeps counting from
 * its start. undefined when idle, before the task first runs, or when the record cannot be read.
 */
export async function runStartedAt(agent: Pick<Agent, "harness">, value: any): Promise<number | undefined> {
  const id = value?.docs?.["pi.live"]?.run?.taskId;
  if (id === undefined) return undefined;
  const rec: any = await agent.harness.getTask(id, context).catch(() => undefined);
  return typeof rec?.startedAt === "number" && Number.isFinite(rec.startedAt) ? rec.startedAt : undefined;
}
/** pi-durable wraps a summary in this text before it stores the compaction entry (harness/compaction.js placeSummary). */
const SUMMARY_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const SUMMARY_SUFFIX = "\n</summary>";
/** The summary a compaction entry carries, without pi-durable's wrapping (left as is when it is not wrapped). */
export function compactionSummary(entry: any): string {
  const text = textOf(entry?.model?.[0]?.content);
  return text.startsWith(SUMMARY_PREFIX) && text.endsWith(SUMMARY_SUFFIX) ? text.slice(SUMMARY_PREFIX.length, -SUMMARY_SUFFIX.length) : text;
}
/** Longest compaction summary in state (items are resent on every change): the tool output's cap. */
export const MAX_SUMMARY_SHOWN = 8000;
/** Longest retry error in state. */
export const MAX_RETRY_ERROR = 200;

const n0 = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
const estimate = (m: any) => { try { return m && typeof m.role === "string" ? estimateMessageTokens(m) : 0; } catch { return 0; } };
/**
 * The active transcript of a view's entries (Stage 4.7j), as pi-durable 1.4's view held it: the newest head marker (a
 * compaction's summary, a reset) first, then the entries from its head on (a compaction's kept entries, older ids, and
 * everything after it), older markers left out; without a marker, the entries as they are. pi-durable 1.5's view is a
 * window over the whole transcript in id order with the markers where they were written (src/durable-views.ts).
 */
export function activeEntries(entries: unknown): any[] {
  const all: any[] = Array.isArray(entries) ? entries : [];
  const hm = all.findLastIndex((e) => e?.head !== undefined);
  if (hm < 0) return all;
  const marker = all[hm], from = marker.head === "self" ? Number(marker.id) : Number(marker.head);
  return [marker, ...all.filter((e, i) => i !== hm && e?.head === undefined && Number(e?.id) >= from)];
}
/**
 * Numbers for the top-bar meter (state is resent on every change: numbers only, never texts). Totals are the session's
 * pi.usage ledger, both buckets (models: every assistant response and compaction summary; tools: nested usage reported
 * by tools, none today); per-model keys are not sent. Context fullness is pi-durable's own measure (compaction.js
 * estimateContext): the newest stored assistant response with usage appended AFTER the head marker, plus estimates of
 * every message after it. After a compaction the context is [head marker (new, high id), the kept entries (older,
 * lower ids, often including the last pre-compaction responses, whose usage measured the full old context), newer
 * entries]: like estimateContext, responses with id <= the marker's id are never the measure (only estimated), so the
 * meter drops right after a compaction instead of waiting for the next response. A live (still streaming)
 * answer has no usage yet and is ignored; error / aborted responses report 0 tokens and are skipped, i.e. estimated.
 * The estimate covers only the current tool round (each round ends in a measured assistant entry), so this stays cheap
 * on the 80 ms ticks.
 */
/** usageSummary's `billed` (Stage 4.7m): "all" when every booked micro-dollar was billed, "part" when some was. */
function billedMark(billed: SummarizeOptions["billed"]): { billed?: "all" | "part" } {
  let c: { costMicro: number; billedMicro: number } | undefined;
  try { c = billed?.(); } catch { c = undefined; }
  if (!c || !(c.billedMicro > 0)) return {};
  return { billed: c.billedMicro >= c.costMicro ? "all" : "part" };
}
export function usageSummary(value: any, opts: SummarizeOptions = {}) {
  const doc = value?.docs?.["pi.usage"];
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let unpriced = 0; // tokens of models with no cost at all (Stage 3.4f): not in the estimate
  for (const u of [...Object.values(doc?.models ?? {}), ...Object.values(doc?.tools ?? {})] as any[]) {
    t.input += n0(u?.input); t.output += n0(u?.output); t.cacheRead += n0(u?.cacheRead); t.cacheWrite += n0(u?.cacheWrite);
    t.cost += n0(u?.cost?.total);
    if (!(n0(u?.cost?.total) > 0)) unpriced += n0(u?.input) + n0(u?.output) + n0(u?.cacheRead) + n0(u?.cacheWrite);
  }
  const entries = activeEntries(value?.entries);
  // the head marker is entries[0] (activeEntries puts it in front); without one every response may measure
  const head = entries[0]?.head !== undefined ? Number(entries[0].id) : undefined;
  let context = 0, k = entries.length - 1;
  for (; k >= 0; k--) {
    if (entries[k]?.kind !== "pi.assistant") continue;
    if (head !== undefined && !(Number(entries[k].id) > head)) continue; // kept from before the compaction
    const m = entries[k].model?.[0];
    let c = 0;
    try { c = m?.usage ? n0(calculateContextTokens(m.usage)) : 0; } catch { c = 0; }
    if (c > 0) { context = c; break; }
  }
  // k = -1 when no response was measured yet: everything is estimated
  for (let j = k + 1; j < entries.length; j++) for (const msg of entries[j]?.model ?? []) context += n0(estimate(msg));
  const ref = value?.docs?.["pi.agent"]?.model;
  const win = ref && opts.contextWindow ? Math.floor(n0(opts.contextWindow(ref.provider, ref.modelId))) : 0;
  // pi-durable's thresholds (generation.js): blocking compaction above window - reserveTokens, background compaction
  // from backgroundTokens below that; the policy of this model (Stage 3.9x: openAgent's settings.compaction, the same
  // reader, with its modelOverrides entry)
  const P = compactionPolicyFor(opts.compaction?.(), ref);
  const compactAt = P.enabled && win > P.reserveTokens ? win - P.reserveTokens : 0;
  const compactBackgroundAt = compactAt && P.backgroundTokens > 0 && compactAt > P.backgroundTokens ? compactAt - P.backgroundTokens : 0;
  return {
    input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, cost: Math.round(t.cost * 1e6) / 1e6,
    context: Math.round(context), contextWindow: win, compactAt, compactBackgroundAt,
    // only beside an estimate (some cost known): the meter then says how many tokens it leaves out
    ...(t.cost > 0 && unpriced > 0 ? { unpriced } : {}),
    // (Stage 4.7m) "all": the provider billed the whole booked cost (the meter shows "billed", no "≈"); "part": some of it
    ...(t.cost > 0 ? billedMark(opts.billed) : {}),
  };
}

/**
 * An item's origin (Stage 2.3c): the pi-durable entry id it came from and its time `at` (ms): the message timestamp
 * pi-durable / pi-ai stamp on every user, assistant and tool-result message (for a display-only entry without one,
 * `timed.at`), kept only when positive and within the Date range (so the browser can format it). Left out when
 * unknown, so an item without them is what it was before. The client's reconcile keys do not use them
 * (PiaynLib.itemKeys): a live answer, which has no entry yet, keeps its node when it is stored.
 */
const stamp = (entry: any, timed: any): Stamp => {
  const id = Number(entry?.id), at = timed?.timestamp ?? timed?.at;
  return { ...(entry?.id !== undefined && Number.isFinite(id) ? { entryId: id } : {}), ...(typeof at === "number" && Number.isFinite(at) && at > 0 && at <= 8.64e15 ? { at } : {}) };
};
/**
 * summarize's items, NOT masked and not clipped (raw tool outputs and texts): summarize masks them; historyItems also
 * counts them per entry without masking (masking every full tool output of each scanned page was its cost). Never sent
 * as they are.
 */
function viewItems(value: any, opts: SummarizeOptions): any[] {
  const items: any[] = [];
  const tools = new Map<string, any>();
  const live = value.docs?.["pi.live"] ?? {};
  // A cut-off answer (stopReason "aborted") looks the same in every case; the task that wrote it and what follows tell
  // them apart. A fault/orphan: pi-durable's scheduler writes the entry without a task scope (no byTaskId, live.js
  // settleSchedulerOutcome) -> cut_off. Restart/crash: the resumed generation converts the partial at the start of its
  // request phase and sends the request again, so the run is still that task or a later answer by it exists ->
  // resumed. Stop: only on a positive record (opts.stopped, stopSession wrote the run's task before aborting) ->
  // aborted. Anything else (a resumed generation that ended without answering: no model, a fault before its first
  // partial; or a Stop from before the record existed) -> cut_off: never "Stopped." without a Stop. Only pi.assistant
  // entries count as "later": a Stop in a tool round adds aborted tool results by the same task.
  const lastAnswer = new Map<unknown, number>();
  (value.entries ?? []).forEach((e: any, i: number) => { if (e?.kind === "pi.assistant" && e.byTaskId !== undefined) lastAnswer.set(e.byTaskId, i); });
  const cutOff = (entry: any, i: number) => {
    const by = entry.byTaskId;
    if (by === undefined) return "cut_off";
    if (live.run?.taskId === by || (lastAnswer.get(by) ?? -1) > i || opts.laterTasks?.has(by)) return "resumed";
    return opts.stopped?.has(Number(by)) ? "aborted" : "cut_off";
  };
  const assistant = (message: any, isLive: boolean, why?: string, src: Stamp = stamp(undefined, message)) => {
    // forkable: the last text of a stored answer that called no tools (POST /fork refuses the others, forkPoint)
    const parts = message.content ?? [];
    const lastText = parts.findLastIndex((p: any) => p.type === "text" && p.text);
    const last = !isLive && src.entryId !== undefined && isForkable(message) ? lastText : -1;
    // speed (Stage 2.5o): the stored answer's TTFT and tokens/s (models.ts responseSpeed), on its last text (numbers only)
    const speed = !isLive && src.entryId !== undefined ? responseSpeed(message) : undefined;
    parts.forEach((part: any, j: number) => {
      if (part.type === "text" && part.text) items.push({ type: "assistant", text: part.text, live: isLive, ...src, ...(j === last ? { forkable: true } : {}), ...(j === lastText && speed ? { speed } : {}) });
      if (part.type === "thinking" && part.thinking) items.push({ type: "thinking", text: part.thinking, live: isLive, ...src });
      if (part.type === "toolCall") {
        const tool = { type: "tool", id: part.id, name: part.name, args: part.arguments, status: "pending", output: "", ...src };
        // (Stage 3.7m) an MCP call's badge from its start: the project's index (the result's details.mcp, below, the same)
        if (opts.mcpCard && typeof part.name === "string" && part.name.startsWith("mcp__")) Object.assign(tool, opts.mcpCard(part.name) ?? {});
        tools.set(part.id, tool);
        items.push(tool);
      }
    });
    // retryable: a stored answer's error / cut-off note offers Retry (POST /resend with the answer's entryId)
    const retry = src.entryId !== undefined ? { retryable: true } : {};
    if (message.stopReason === "error" && message.errorMessage && !isLimitResend(message)) items.push({ type: "note", code: "model_error", params: { message: message.errorMessage }, text: `Model error: ${message.errorMessage}`, ...src, ...retry });
    if (message.stopReason !== "aborted") return;
    if (why === "resumed") items.push({ type: "note", code: "resumed", text: "Answer was cut off by a server restart; it was requested again.", ...src });
    else if (why === "aborted") items.push({ type: "note", code: "aborted", text: "Stopped.", ...src });
    else items.push({ type: "note", code: "cut_off", text: "Answer was cut off; it was not retried.", ...src, ...retry });
  };
  // each entry goes to its kind's converter (entryViews; registered beside each feature's code); other kinds show nothing
  (value.entries ?? []).forEach((entry: any, i: number) => {
    const message = entry.model?.[0];
    const view = entryViews.get(entry.kind);
    if (view) view(entry, { items, tools, message, src: stamp(entry, message), index: i, assistant, cutOff });
  });
  if (live.generation?.message) assistant(live.generation.message, true);
  for (const running of live.tools ?? []) {
    const tool = tools.get(running.callId);
    if (tool && running.status !== "done") Object.assign(tool, { status: running.status, output: String(running.output ?? "") });
  }
  // A script's card lists its tool calls (codemode.ts codemodeCalls): live slots until its result exists, then the
  // result's details.calls. Targets only, never full arguments (state is resent on every tick).
  for (const tool of tools.values()) {
    if (tool.name !== CODEMODE_TOOL_NAME) continue;
    const done = "__details" in tool;
    const r = codemodeCalls(String(tool.id), live, tool.__details, done);
    delete tool.__details;
    tool.calls = r.calls;
    if (r.callsDropped) tool.callsDropped = r.callsDropped;
  }
  // Queued inputs last (the UI relies on this to place its "working" row before them), each with its submission id (a
  // stable item key, and what DELETE /queue/<id> takes) and mode ("steer" / "followUp"; "write" for a queued compaction
  // summary or reset, which cannot be withdrawn). textOf keeps only text parts: no attachment data ever enters state.
  for (const queued of value.docs?.["pi.inbox"]?.items ?? []) {
    // (an input item's entry is {kind, data} without model: its content is queued.content; a queued write has model)
    const c = queued.entry?.model?.[0]?.content ?? queued.content;
    if (c) items.push({ ...userItem(c, queued.entry), queued: true, id: String(queued.id), mode: queued.mode });
  }
  return items;
}
// The core kinds' entry views (pi-durable's own entries and an attachment message; src/features/entry-views.ts).
// A goal check's message to the agent (goals.ts goalContinue) reads as a check note, its output folded under it. Only
// the hook's own message (content parts: goalYield); typed text is a plain string, so text that reads like one (a pasted
// check message) stays the user's message.
entryViews.register("pi.user", {
  notes: GOAL_CHECK_NOTES,
  view: (entry, { items, message, src }) => {
    const check = isGoalContinue(message?.content) ? goalCheckNote(message.content[0].text) : undefined;
    if (check) items.push({ type: "note", ...check, ...src });
    else items.push({ ...userItem(message?.content, entry), ...src });
  },
});
entryViews.register(ATTACH_ENTRY_KIND, { view: (entry, { items, message, src }) => { items.push({ ...userItem(message?.content, entry), ...src }); } });
// an answer: its text, thinking and tool cards, then its error or cut-off note (viewItems's assistant; the live answer too)
entryViews.register("pi.assistant", {
  notes: ["model_error", "resumed", "aborted", "cut_off"],
  view: (entry, { message, src, index, assistant, cutOff }) => {
    if (message) assistant(message, false, message.stopReason === "aborted" ? cutOff(entry, index) : undefined, src);
  },
});
entryViews.register("pi.tool-result", {
  view: (entry, { message, tools }) => {
    if (!message) return;
    const tool = tools.get(message.toolCallId);
    const output = textOf(message.content);
    // Status from the structured diagnostics pi-durable stores with the entry (code "interrupted"/"abandoned" after a
    // restart, "aborted" on stop); the text match is only a fallback for entries without data.
    const codes: string[] = (entry.data?.diagnostics ?? []).map((d: any) => d?.code);
    const status = !message.isError ? "done"
      : codes.includes("interrupted") || codes.includes("abandoned") ? "interrupted"
      : codes.includes("aborted") ? "aborted"
      : entry.data?.diagnostics === undefined && /was interrupted/i.test(output) ? "interrupted"
      : "error";
    // resultEntryId: the entry holding the whole result (GET /entry/<id>: the full output of a clipped card)
    const rid = Number(entry.id);
    // diff: an edit's real diff (Stage 2.4b), as pi-durable's edit tool writes it to details.diff (`+12 text` added at
    // new line 12, `-12 text` removed from old line 12, ` 12 text` unchanged, a `...` line for left-out lines; the
    // client's PiaynLib.parseEditDiff reads it). Only a successful edit has one; never details.patch (the same again).
    const diff = tool?.name === "edit" && !message.isError && typeof message.details?.diff === "string" && message.details.diff !== "" ? { diff: message.details.diff } : {};
    // images (Stage 2.5m): how many image parts the result holds (a read of a png); only the count goes into the state,
    // the bytes come from GET /image/<resultEntryId>/<n> (toolResultImage). Only with a result entry id to load them by.
    const imgs = Array.isArray(message.content) ? Math.min(MAX_TOOL_IMAGES, message.content.filter((p: any) => p?.type === "image").length) : 0;
    const ids = entry.id !== undefined && Number.isFinite(rid) ? { resultEntryId: rid, ...(imgs ? { images: imgs } : {}) } : {};
    // memory (Stage 3.2f): what a remember call proposed ({id, kind, text?}, memory.ts memoryCall): its card offers the
    // owner's decision under the call and says what became of it (public/app.d/memory.js)
    const mem = tool?.name === REMEMBER_TOOL && !message.isError ? memoryCall(message.details) : undefined;
    // PR comment (Stage 3.5b): the proposal a pr_comment call made ({id, nonce}; its card: public/app.d/pr-comment.js)
    const prc = tool?.name === PR_COMMENT_TOOL && !message.isError ? prCommentCall(message.details) : undefined;
    // mcp (Stage 3.7i): an MCP call's server, transport, scope and tool name from its details (src/mcp/tools.ts mcpCardOf;
    // the card's badge, public/app.d/mcp.js)
    // archify (Stage 3.8q): a finalize call's outcome ({status, type, artifact?, gates, diagnostics}; its card's preview:
    // public/app.d/archify.js)
    const arc = tool?.name === ARCHIFY_TOOL ? archifyCall(message.details) : undefined;
    // design (Stage 4.0e): a save's or check's outcome ({action, design, name, version, added?, check?}; its card:
    // public/app.d/design-tool.js)
    const dsg = tool?.name === DESIGN_TOOL && !message.isError ? designCall(message.details) : undefined;
    // ask (Stage 4.1d): the answers a call got, or that it was declined ({answers} | {declined}; its card: public/app.d/ask.js)
    const ask = tool?.name === ASK_TOOL && !message.isError ? askCall(message.details) : undefined;
    // progress (Stage 5.2e): the list a call left ({done, total, blocked?, now?, nowBlocked?} | {cleared}; its card: public/app.d/progress.js)
    const prg = tool?.name === PROGRESS_TOOL && !message.isError ? progressCall(message.details) : undefined;
    // workflow (Stage 5.2k): the subagent tool's workflow action ({op, run?, code?}; its card: public/app.d/workflows.js)
    const wfc = tool?.name === SUBAGENT_TOOL ? workflowCall(message.details) : undefined;
    if (tool) Object.assign(tool, { status, output }, diff, ids, mem ? { memory: mem } : {}, prc ? { prComment: prc } : {}, arc ? { archify: arc } : {}, dsg ? { design: dsg } : {}, ask ? { ask } : {}, prg ? { progress: prg } : {}, wfc ? { workflow: wfc } : {}, mcpCardOf(tool.name, message.details), tool.name === CODEMODE_TOOL_NAME ? { __details: message.details ?? null } : {});
  },
});
// the summary the model now sees in place of the older messages: shown folded under the note
entryViews.register("pi.compaction", {
  notes: ["compaction"],
  view: (entry, { items, src }) => {
    const summary = compactionSummary(entry);
    items.push({ type: "note", code: "compaction", text: "Older messages were summarized.", ...(summary ? { summary } : {}), ...src });
  },
});
// a reset with a handoff note carries it as its user message (resetSession): shown under the note
entryViews.register("pi.reset", {
  notes: ["reset"],
  view: (_entry, { items, message, src }) => {
    const handoff = message ? textOf(message.content) : "";
    items.push({ type: "note", code: "reset", text: "Started a fresh context.", ...(handoff ? { handoff } : {}), ...src });
  },
});
/**
 * UI summary of a conversation view. Every string is masked before it leaves the server (display level, maskAll). Live
 * texts (the answer still streaming, a running tool's output) are execution-masked partials (known secrets never
 * appear, also not split across chunks) and get the same display masking as finished ones.
 */
export function summarize(value: any, opts: SummarizeOptions = {}) {
  // the state shows the active transcript (activeEntries); the export, search and history (opts.full) all they are given
  if (!opts.full && value?.entries !== undefined) value = { ...value, entries: activeEntries(value.entries) };
  const items = viewItems(value, opts);
  const live = value.docs?.["pi.live"] ?? {};
  // (Stage 4.7l, D224) why the idle session's last run ended without an answer, after its entries (before the queue);
  // the state only (not the export, the history or search)
  const failed = opts.full ? undefined : runFailureItem(live);
  if (failed) { const qi = items.findIndex((i) => i.queued); items.splice(qi < 0 ? items.length : qi, 0, failed); }
  const agent = value.docs?.["pi.agent"]?.model;
  const thinking = String(value.docs?.["pi.agent"]?.thinkingLevel ?? "off");
  // Mask first, then truncate: a cut must never split a secret so that the pattern no longer matches.
  // usage: numbers only (maskDeep leaves them alone), see usageSummary.
  // compacting: a compaction runs (manual or automatic); compactionFailure: the newest failed one, kept by pi-durable
  // until a compaction succeeds (the UI shows each task's once). instructions: whether the session has its own (never
  // the text: state is resent on every change; GET /instructions has it).
  const failure = live.compactionFailure;
  // live: the working line's clock and backoff, only while something runs (busy, a compaction, a backoff). `now` is the
  // server clock for the client's offset; it is left out when idle so an idle state stays the same string (the hub only
  // resends a changed state). retry: the provider backs off before attempt `attempt` (the generation's, else a
  // compaction's summarization request); error masked, then cut to MAX_RETRY_ERROR.
  const compactions: any[] = live.compactions ?? [];
  const backoff = live.generation?.retry ? { ...live.generation.retry, attempt: live.generation.attempt, what: "generation" }
    : (() => { const c = compactions.find((x) => x?.retry); return c ? { ...c.retry, attempt: c.attempt, what: "compaction" } : undefined; })();
  const running = live.run !== undefined || compactions.length > 0 || backoff !== undefined;
  const speed = runSpeed(value);
  const liveLine = running ? {
    now: (opts.now ?? Date.now)(),
    ...(live.run !== undefined && opts.runStartedAt !== undefined ? { startedAt: opts.runStartedAt } : {}),
    ...(speed ? { speed } : {}),
    ...(backoff ? { retry: { at: Number(backoff.at) || 0, attempt: (Number(backoff.attempt) || 0) + 1, what: backoff.what, error: String(backoff.error ?? "") } } : {}),
  } : undefined;
  const masked = (opts.maskMemo?.deep ?? maskDeep)({
    busy: live.run !== undefined, model: agent ? `${agent.provider}/${agent.modelId}` : "", thinking, items, usage: usageSummary(value, opts),
    compacting: (live.compactions ?? []).length > 0,
    ...(failure ? { compactionFailure: { taskId: Number(failure.taskId), reason: String(failure.trigger ?? failure.reason ?? ""), error: String(failure.error ?? "") } } : {}),
    instructions: typeof value.docs?.["pi.agent"]?.instructions === "string" && value.docs["pi.agent"].instructions !== "",
    ...(liveLine ? { live: liveLine } : {}),
  });
  if (masked.compactionFailure) masked.compactionFailure.error = masked.compactionFailure.error.slice(0, 300);
  if (masked.live?.retry) masked.live.retry.error = masked.live.retry.error.slice(0, MAX_RETRY_ERROR);
  if (opts.full) return masked;
  for (const it of masked.items) if (it.type === "run-failure" && typeof it.detail === "string") it.detail = it.detail.slice(0, RUN_FAILURE_DETAIL);
  clipItems(masked.items);
  // earlier: the conversation has entries this state does not show (cut by the window: MAX_ITEMS, or before the view's
  // window, pi-durable 1.5's `before`; or before a compaction's or a reset's head marker, which activeEntries puts
  // first): the UI offers "Load earlier messages" (GET /history). Only when true, so a session without either sends what
  // it sent before.
  if (masked.items.length > MAX_ITEMS || value.before !== undefined || value.entries?.[0]?.head !== undefined) masked.earlier = true;
  opts.unwindowed?.(masked.items);
  masked.items = windowItems(masked.items);
  return masked;
}
/**
 * The working line's speed (Stage 2.5o): the newest measured answer (models.ts responseSpeed) of the running run, i.e. a
 * pi.assistant entry written by the run's task (pi.live run.taskId); undefined when idle or before its first answer (an
 * older run's speed would read as this one's).
 */
export function runSpeed(value: any) {
  const task = value?.docs?.["pi.live"]?.run?.taskId;
  if (task === undefined) return undefined;
  const entries: any[] = Array.isArray(value?.entries) ? value.entries : [];
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k];
    if (e?.kind !== "pi.assistant" || e.byTaskId !== task) continue;
    const s = responseSpeed(e.model?.[0]);
    if (s) return s;
  }
  return undefined;
}
/** Items the state holds (the newest; GET /history pages through the rest). */
export const MAX_ITEMS = 400;
/**
 * The newest MAX_ITEMS items, cut at an entry boundary: an entry's items (an answer's thinking, text and tool cards
 * share its entryId) are all shown or none, since "Load earlier messages" asks for the entries older than the oldest
 * one shown (before = its entryId) and the client drops history items of entries the live list shows. So when the cut
 * falls inside an entry, its kept items go too (GET /history returns it whole). One entry wider than the window keeps
 * the plain cut (never an empty list).
 */
export function windowItems(items: any[]): any[] {
  let cut = items.length - MAX_ITEMS;
  if (cut <= 0) return items;
  const id = items[cut - 1].entryId;
  if (typeof id === "number") while (cut < items.length && items[cut].entryId === id) cut++;
  return items.slice(cut < items.length ? cut : items.length - MAX_ITEMS);
}
/** Longest tool output on a card (the end is kept); calls' running output in a script card. */
export const MAX_TOOL_OUTPUT = 8000;
export const MAX_CALL_OUTPUT = 2000;
/** Longest edit diff on a card (the start is kept, cut at a line end; diffMore counts the lines left out). */
export const MAX_EDIT_DIFF = 16000;
/**
 * The per-item cuts of masked items (state and history: they are resent / paged, never the export): a long tool output
 * keeps its end and is marked truncated (with its resultEntryId the UI loads the whole of it, GET /entry/<id>); long
 * notes and queued texts keep their start.
 */
export function clipItems(items: any[]) {
  for (const item of items) {
    // (a call's output is only its running tail: codemode.ts keeps none once it is done, so there is no full one to load)
    if (item.type === "tool" && Array.isArray(item.calls)) for (const c of item.calls) if (typeof c.output === "string" && c.output.length > MAX_CALL_OUTPUT) { c.output = c.output.slice(-MAX_CALL_OUTPUT); c.truncated = true; }
    // an edit's diff keeps its start, whole lines only: a line cut in half would read as a line of its own
    if (item.type === "tool" && typeof item.diff === "string" && item.diff.length > MAX_EDIT_DIFF) {
      const end = item.diff.lastIndexOf("\n", MAX_EDIT_DIFF);
      // (a first line longer than the cap leaves nothing: the card falls back to the arguments' oldText/newText)
      if (end <= 0) delete item.diff;
      else { item.diffMore = item.diff.split("\n").length - item.diff.slice(0, end).split("\n").length; item.diff = item.diff.slice(0, end); }
    }
    if (item.type === "tool" && typeof item.output === "string") {
      if (item.output.length > MAX_TOOL_OUTPUT) { item.output = item.output.slice(-MAX_TOOL_OUTPUT); item.truncated = true; }
    }
    // a command's card (Stage 3.1c) the same way, marked clipped (its own truncated: run() kept only the end); GET
    // /shell/<entryId> has all that was kept
    else if (item.type === "shell" && typeof item.output === "string" && item.output.length > MAX_TOOL_OUTPUT) { item.output = item.output.slice(-MAX_TOOL_OUTPUT); item.clipped = true; }
    // subagents' reports (Stage 3.2h) keep their start: the children's sessions hold the whole answers
    else if (item.type === "subagent-report" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${item.text.slice(0, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // PiP's reports (Stage 3.3h) the same way: the sessions hold the whole answers
    else if (item.type === "pip-report" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${item.text.slice(0, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // a PR watch's message (Stage 3.3j) the same way: its start (the GitHub page has the rest)
    else if (item.type === "pr-event" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${item.text.slice(0, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // a team message (Stage 3.3g) the same way: the sender's tool call and the target's session hold all of it
    else if (item.type === "team-message" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${item.text.slice(0, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // a parent's message in a subagent (Stage 4.7n) the same way: the parent's tool call holds all of it
    else if (item.type === "subagent-message" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${item.text.slice(0, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    else if (item.type === "note" && typeof item.handoff === "string" && item.handoff.length > 4000) item.handoff = `${item.handoff.slice(0, 4000)}…`;
    else if (item.type === "note" && typeof item.summary === "string" && item.summary.length > MAX_SUMMARY_SHOWN) item.summary = `${item.summary.slice(0, MAX_SUMMARY_SHOWN)}…`;
    // up to 10 queued messages of up to 200 KB each would otherwise go out in full on every state change
    else if (item.queued && typeof item.text === "string" && item.text.length > 4000) item.text = `${item.text.slice(0, 4000)}…`;
  }
  return items;
}

// ---- earlier history and full tool output (Stage 2.3d; adapted from pi-pocket (MIT) transcripts.ts history /
// fullEntry). The state holds the view's newest MAX_ITEMS items, and the view starts at the last compaction or reset;
// these read the conversation's whole stored history (Conversation.entries, fork-aware, this conversation only).

/** Entries per scanned page; the most a history request scans before it answers with what it has (hasMore), once it
 * has at least one item. */
const HISTORY_PAGE = 256;
const HISTORY_SCAN = 4096;
/** Items per history page: default and most. */
export const HISTORY_LIMIT = 200;
export const MAX_HISTORY_LIMIT = 400;
/** Most of a tool result GET /entry/<id> returns (characters): the display masking's own cap (mask.ts DISPLAY_MAX_CHARS). */
export const MAX_FULL_OUTPUT = DISPLAY_MAX_CHARS;

/**
 * Items older than entry `before` (GET /api/sessions/:id/history): the entries with smaller ids, newest pages first,
 * converted oldest first by summarize (so a call and its result pair up), masked and clipped like the state. Whole
 * entries only: items are counted per entry and the oldest entries are dropped past `limit` (always at least one
 * entry's items). A result whose call is older than the page shows nothing here: it has no item of its own, so the
 * next page (before = the oldest item's entryId) reads it again, with its call. The
 * live run (pi.live run) is passed so a resumed answer is told apart; no live answer, tools or queue are added.
 * hasMore: older entries remain. `before` undefined: from the newest entry. The client drops items it already shows.
 *
 * Cost: the scan counts each page's items unmasked (viewItems; an entry's count depends on that entry alone: a result
 * adds none), and only the kept entries are converted and masked, once. It stops at the limit, or after HISTORY_SCAN
 * entries once it has an item: a run of entries without items (results whose calls are older) never gives an empty
 * page with hasMore, which the client could not page past (its next `before` would be the same).
 */
export async function historyItems(conv: any, before: number | undefined, limit = HISTORY_LIMIT, stopped: ReadonlySet<number> = new Set(), live?: any, mcpCard?: McpCardLookup): Promise<{ items: any[]; hasMore: boolean }> {
  limit = Math.max(1, Math.min(MAX_HISTORY_LIMIT, Math.floor(limit) || HISTORY_LIMIT));
  const desc: any[] = [];
  const count = new Map<number, number>();
  let cursor: unknown, more = false, total = 0;
  const query = before === undefined ? {} : { maxEntryId: before - 1 };
  const docs = live?.run !== undefined ? { "pi.live": { run: live.run } } : {};
  for (;;) {
    if (before !== undefined && before <= 1) break;
    const page = await conv.entries(query, HISTORY_PAGE, cursor, context);
    desc.push(...page.items);
    cursor = page.next;
    more = cursor !== undefined;
    for (const it of viewItems({ entries: [...page.items].reverse(), docs }, {})) {
      if (typeof it.entryId === "number") { count.set(it.entryId, (count.get(it.entryId) ?? 0) + 1); total++; }
    }
    if (!more || total > limit || (desc.length >= HISTORY_SCAN && total > 0)) break;
  }
  // whole entries, newest first, until the limit: an entry's items are those stamped with its id (a tool result has
  // none of its own: its output is on its call's card)
  let keep = desc.length, n = 0;
  for (let i = 0; i < desc.length; i++) {
    const c = count.get(Number(desc[i].id)) ?? 0;
    if (n > 0 && n + c > limit) { keep = i; break; }
    n += c;
  }
  const kept = desc.slice(0, keep);
  // a cut-off answer whose retry (an answer by the same task) is newer than this page: one look at the entries from
  // `before` on (a retry follows its cut-off answer closely), only when the page has such an answer
  const laterTasks = new Set<unknown>();
  const cut = kept.filter((e) => e?.kind === "pi.assistant" && e.byTaskId !== undefined && e.model?.[0]?.stopReason === "aborted");
  if (before !== undefined && cut.length && !cut.every((e) => kept.some((x) => x.kind === "pi.assistant" && x.byTaskId === e.byTaskId && Number(x.id) > Number(e.id)))) {
    const after = await conv.entries({ minEntryId: before, order: "ascending" }, HISTORY_PAGE, undefined, context);
    for (const e of after.items ?? []) if (e?.kind === "pi.assistant" && e.byTaskId !== undefined) laterTasks.add(e.byTaskId);
  }
  const items = summarize({ entries: [...kept].reverse(), docs }, { stopped, full: true, laterTasks, mcpCard }).items;
  return { items: clipItems(items), hasMore: more || keep < desc.length };
}

/**
 * The whole output of one stored tool result (GET /api/sessions/:id/entry/:entryId): its text parts, masked (display
 * level) and cut at MAX_FULL_OUTPUT (truncated; maskAllClipped never splits a possible token). undefined for an id that is not one of this conversation's tool
 * results (another session's entry, another kind, none).
 */
export async function toolResultText(conv: any, entryId: number): Promise<{ entryId: number; toolCallId: string; text: string; truncated: boolean } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  const message = entry?.model?.[0];
  if (!entry || Number(entry.id) !== entryId || entry.kind !== "pi.tool-result" || !message) return undefined;
  const { text, truncated } = maskAllClipped(textOf(message.content));
  return { entryId, toolCallId: maskAll(String(message.toolCallId ?? "")), text, truncated };
}

// ---- images a tool returned (Stage 2.5m; adapted from pi-pocket (MIT) transcripts.ts entryImage and the
// GET /api/c/:id/image/:entry/:index route): a tool result's image parts (pi-durable's read of a png/jpeg/gif/webp
// returns one) are shown as thumbnails; the state only says how many (item.images), the bytes come from here.
/** Image parts shown per tool result (the rest are not linked). */
export const MAX_TOOL_IMAGES = 8;
/** Largest image served (decoded bytes): the upload cap, as the raw route's. */
export const TOOL_IMAGE_MAX_BYTES = UPLOAD_MAX_BYTES;

/**
 * The `n`th image part of one stored tool result (GET /api/sessions/:id/image/:entryId/:n), as bytes and the type its
 * magic number says (png/jpeg/gif/webp; never SVG, whatever mimeType the part claims). undefined for an id that is not
 * one of this conversation's tool results, an index past its images (or MAX_TOOL_IMAGES), data that is not strict
 * base64, an image over TOOL_IMAGE_MAX_BYTES, bytes that are no known image, or bytes holding a known secret (image
 * bytes cannot be masked: refused, as the raw route does).
 */
export async function toolResultImage(conv: any, entryId: number, n: number, log?: (l: string) => void): Promise<{ bytes: Uint8Array; mime: ImageMime } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1 || !Number.isSafeInteger(n) || n < 0 || n >= MAX_TOOL_IMAGES) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  const message = entry?.model?.[0];
  if (!entry || Number(entry.id) !== entryId || entry.kind !== "pi.tool-result" || !Array.isArray(message?.content)) return undefined;
  const part = message.content.filter((p: any) => p?.type === "image")[n];
  const data = part?.data;
  // strict base64 (Buffer.from would skip anything else), its length checked before decoding
  if (typeof data !== "string" || data.length % 4 !== 0 || data.length > Math.ceil(TOOL_IMAGE_MAX_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return undefined;
  const bytes = new Uint8Array(Buffer.from(data, "base64"));
  const mime = sniffImage(bytes);
  if (!mime || bytes.length > TOOL_IMAGE_MAX_BYTES) return undefined;
  if (containsKnownSecret(Buffer.from(bytes).toString("utf8"))) {
    log?.(`tool image refused: contains a known secret (${bytes.length} bytes)`);
    return undefined;
  }
  return { bytes, mime };
}
