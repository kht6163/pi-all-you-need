// (Stage 8.8v, D433) What web/lib does for the page besides its helpers: each module's registrations in core's
// registries (settings tabs, slash commands, error texts, shortcuts, the GitHub extension group, session words), in the
// byte order of the modules' file names (core's lists keep the page's order: a tab after its neighbour, agent-models
// right after models), and the names core reads late of mcp and math. web/core/page-start.ts imports this first; the
// tests' web/lib object too (tests/helpers/web-lib.ts libObject; a module's register runs once).
import { lateLib } from "../lib/core.ts";
import { register as agentDefs } from "../lib/agent-defs-first.ts";
import { register as allDesigns } from "../lib/all-designs-first.ts";
import { register as branch } from "../lib/branch.ts";
import { register as design } from "../lib/design-first.ts";
import { register as designSystem } from "../lib/design-system-first.ts";
import { register as endpoints } from "../lib/endpoints-first.ts";
import { register as extensions } from "../lib/extensions.ts";
import { register as files } from "../lib/files-first.ts";
import { register as held } from "../lib/held.ts";
import { register as lsp } from "../lib/lsp.ts";
import { blockMath, mathAt, renderKind } from "../lib/math.ts";
import { mcpToolBadge, register as mcp } from "../lib/mcp-first.ts";
import { register as memory } from "../lib/memory-first.ts";
import { register as pip } from "../lib/pip-first.ts";
import { register as prComment } from "../lib/pr-comment-first.ts";
import { register as prWatch } from "../lib/pr-watch.ts";
import { register as progress } from "../lib/progress.ts";
import { register as push } from "../lib/push-first.ts";
import { register as sendOther } from "../lib/send-other.ts";
import { register as sessionTags } from "../lib/session-tags.ts";
import { register as skills } from "../lib/skills-first.ts";
import { register as spend } from "../lib/spend-first.ts";
import { register as ssh } from "../lib/ssh-first.ts";
import { register as subagentModels } from "../lib/subagent-models.ts";
import { register as subagentsBoard } from "../lib/subagents-board-first.ts";
import { register as webhooks } from "../lib/webhooks-first.ts";

/** In the byte order of the modules' file names (tests/web-lib-imports.test.ts checks it). */
export const LIB_REGISTERS: (() => void)[] = [
  agentDefs, allDesigns, branch, design, designSystem, endpoints, extensions, files, held, lsp, mcp, memory, pip, prComment,
  prWatch, progress, push, sendOther, sessionTags, skills, spend, ssh, subagentModels, subagentsBoard, webhooks,
];
for (const r of LIB_REGISTERS) r();
lateLib({ mcpToolBadge, mathAt, blockMath, renderKind });
