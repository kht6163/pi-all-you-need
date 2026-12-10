// The page's helpers without page side effects (Stage 8.1f: public/lib.js and public/lib.d/*.js as TypeScript). Every
// module is one install(root) that adds to the export object PiaynLib, as the old classic scripts did: core.ts first
// (it makes the object and sets root.PiaynLib), then the feature modules in the byte order of their file names (the
// order src/static.ts served lib.d in). A new module is one import line and one list line here, in that order
// (tests/web-lib.test.ts checks that every file of this folder is listed, in order). Every module's helpers are also its
// named exports (Stage 8.8c core, 8.8f the features, D433; an install only registers and collects them), the first
// step to importing a helper alone.
// (Stage 8.8o, D433) One copy per page: core's install puts the object on window.PiaynLib. Where one is there already (a
// test that installed one), importing this returns it instead of making a second one (one set of registries, one
// layerStack). (Stage 8.8v) Tests only: the page imports each helper from its module and web/lib's registrations
// through web/core/lib-setup.ts (a module's register, which its install calls too, runs once), so the bundle keeps
// only what the page uses (tests/web-lib-imports.test.ts).
import { install as core } from "./core";
import { install as agentDefsFirst } from "./agent-defs-first";
import { install as agentDefs } from "./agent-defs";
import { install as allDesignsFirst } from "./all-designs-first";
import { install as allDesigns } from "./all-designs";
import { install as asciiKeys } from "./ascii-keys";
import { install as ask } from "./ask";
import { install as auxStreams } from "./aux-streams";
import { install as background } from "./background";
import { install as branch } from "./branch";
import { install as changeComments } from "./change-comments";
import { install as commit } from "./commit";
import { install as contextPanel } from "./context-panel";
import { install as coreComposer } from "./core-composer";
import { install as coreErrors } from "./core-errors";
import { install as coreHighlightLangs } from "./core-highlight-langs";
import { install as coreHighlight } from "./core-highlight";
import { install as coreMarkdown } from "./core-markdown";
import { install as coreModels } from "./core-models";
import { install as corePaneProviders } from "./core-pane-providers";
import { install as corePane } from "./core-pane";
import { install as corePaths } from "./core-paths";
import { install as coreSessions } from "./core-sessions";
import { install as coreTools } from "./core-tools";
import { install as coreUi } from "./core-ui";
import { install as designFirst } from "./design-first";
import { install as designSystemFirst } from "./design-system-first";
import { install as designSystem } from "./design-system";
import { install as design } from "./design";
import { install as deviceCache } from "./device-cache";
import { install as endpointsFirst } from "./endpoints-first";
import { install as endpoints } from "./endpoints";
import { install as entries } from "./entries";
import { install as extensions } from "./extensions";
import { install as filesFirst } from "./files-first";
import { install as files } from "./files";
import { install as held } from "./held";
import { install as incoming } from "./incoming";
import { install as limits } from "./limits";
import { install as lsp } from "./lsp";
import { install as math } from "./math";
import { install as mcpFirst } from "./mcp-first";
import { install as mcp } from "./mcp";
import { install as memoryFirst } from "./memory-first";
import { install as memory } from "./memory";
import { install as panels } from "./panels";
import { install as peek } from "./peek";
import { install as pipFirst } from "./pip-first";
import { install as pipRows } from "./pip-rows";
import { install as pip } from "./pip";
import { install as prCommentFirst } from "./pr-comment-first";
import { install as prComment } from "./pr-comment";
import { install as prCreate } from "./pr-create";
import { install as prWatch } from "./pr-watch";
import { install as priority } from "./priority";
import { install as progress } from "./progress";
import { install as pushFirst } from "./push-first";
import { install as push } from "./push";
import { install as quoteReply } from "./quote-reply";
import { install as reportView } from "./report-view";
import { install as running } from "./running";
import { install as schedulesFirst } from "./schedules-first";
import { install as schedules } from "./schedules";
import { install as sendId } from "./send-id";
import { install as sendOther } from "./send-other";
import { install as sessionTags } from "./session-tags";
import { install as sessionTree } from "./session-tree";
import { install as shell } from "./shell";
import { install as skillsFirst } from "./skills-first";
import { install as spendFirst } from "./spend-first";
import { install as spend } from "./spend";
import { install as sseHub } from "./sse-hub";
import { install as sshFirst } from "./ssh-first";
import { install as ssh } from "./ssh";
import { install as streamWatch } from "./stream-watch";
import { install as subagentModels } from "./subagent-models";
import { install as subagentsBoardFirst } from "./subagents-board-first";
import { install as subagentsBoard } from "./subagents-board";
import { install as subagents } from "./subagents";
import { install as teams } from "./teams";
import { install as thinkChip } from "./think-chip";
import { install as webhooksFirst } from "./webhooks-first";
import { install as webhooks } from "./webhooks";
import { install as workflowsFirst } from "./workflows-first";
import { install as workflows } from "./workflows";

const FEATURES: ((root: any) => void)[] = [
  agentDefsFirst,
  agentDefs,
  allDesignsFirst,
  allDesigns,
  asciiKeys,
  ask,
  auxStreams,
  background,
  branch,
  changeComments,
  commit,
  contextPanel,
  coreComposer,
  coreErrors,
  coreHighlightLangs,
  coreHighlight,
  coreMarkdown,
  coreModels,
  corePaneProviders,
  corePane,
  corePaths,
  coreSessions,
  coreTools,
  coreUi,
  designFirst,
  designSystemFirst,
  designSystem,
  design,
  deviceCache,
  endpointsFirst,
  endpoints,
  entries,
  extensions,
  filesFirst,
  files,
  held,
  incoming,
  limits,
  lsp,
  math,
  mcpFirst,
  mcp,
  memoryFirst,
  memory,
  panels,
  peek,
  pipFirst,
  pipRows,
  pip,
  prCommentFirst,
  prComment,
  prCreate,
  prWatch,
  priority,
  progress,
  pushFirst,
  push,
  quoteReply,
  reportView,
  running,
  schedulesFirst,
  schedules,
  sendId,
  sendOther,
  sessionTags,
  sessionTree,
  shell,
  skillsFirst,
  spendFirst,
  spend,
  sseHub,
  sshFirst,
  ssh,
  streamWatch,
  subagentModels,
  subagentsBoardFirst,
  subagentsBoard,
  subagents,
  teams,
  thinkChip,
  webhooksFirst,
  webhooks,
  workflowsFirst,
  workflows,
];

const root: any = typeof window !== "undefined" ? window : globalThis;
function make(): any {
  const api = core(root);
  for (const install of FEATURES) install(root);
  return api;
}
/** The helpers (globalThis.PiaynLib). */
export const PiaynLib: any = root.PiaynLib || make();
export default PiaynLib;
