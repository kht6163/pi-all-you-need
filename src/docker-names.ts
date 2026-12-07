/**
 * A docker MCP server's container as piayn names it, and what a docker CLI's error says about its daemon (Stage 3.7d's
 * names, D138; Stage 7.7d, D407: shared by this computer's MCP side and the SSH helper, which bundles it — no import).
 * - containerName / containerNameRe: `piayn-mcp-<tag>-<server id>-<nonce's first 8>`, the only names a reap or a sweep
 *   removes, always with the label CONTAINER_LABEL=<tag> as well. The tag says whose: this computer's home
 *   (sha256($PIAYN_HOME)'s first 8 hex, src/mcp/install.ts homeTagOf) or, on an SSH host, the home's id there (16 hex,
 *   src/ssh/hosts.ts server(): the folder ~/.cache/piayn/<id> is its own) — two lengths, so neither one's pattern takes
 *   the other's names. A tag that is not hex matches nothing.
 * - dockerTrouble: a docker CLI's output that says its daemon cannot be reached ("down": not running, Docker Desktop
 *   stopped; "denied": this account may not use it), else undefined.
 * - (the review) On an SSH host a second label, CONTAINER_SCOPE_LABEL=<scope>: the scope of the pidfiles a sweep there
 *   reads (src/ssh/remote-mcp.ts mcpScope: the machine, the account, the home's folder) — one home's host entries for
 *   two accounts (or machines) on one docker daemon sweep only their own runs' containers. containerTail: the run's
 *   tail as piayn builds it, the helper's check that the name and labels are this run's docker flags.
 */
export const CONTAINER_LABEL = "piayn.mcp";
export const CONTAINER_SCOPE_LABEL = "piayn.mcp.scope";
const TAG = /^[0-9a-f]{8,64}$/;
const SCOPE = /^[0-9a-f]{16}$/;
/**
 * An image pinned by its digest, or (Stage 10.5v, D522) written with a tag and run as that tag from what the host pulled
 * (src/mcp/config.ts DOCKER_IMAGE starts with a letter or digit: never an option; DOCKER_TAG).
 */
const DIGEST_REF = /^[a-z0-9][^@\s]*(@sha256:[0-9a-f]{64}|:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})$/;
export const scopeOk = (s: unknown): s is string => typeof s === "string" && SCOPE.test(s);
/**
 * Whether `argv` (`<docker> run ...`) has piayn's tail before its image: `--pull=never --name <name> --label
 * piayn.mcp=<tag> --label piayn.mcp.scope=<scope> <image@sha256:... | image:tag>` (src/mcp/remote-env.ts remoteLaunch) — `scope`
 * undefined: any scope.
 */
export function containerTail(argv: readonly string[], name: string, tag: string, scope?: string): boolean {
  for (let i = 2; i + 7 < argv.length; i++) {
    if (argv[i] !== "--pull=never" || argv[i + 1] !== "--name" || argv[i + 2] !== name || argv[i + 3] !== "--label" || argv[i + 4] !== `${CONTAINER_LABEL}=${tag}` || argv[i + 5] !== "--label") continue;
    const s = argv[i + 6]!;
    const okScope = s.startsWith(`${CONTAINER_SCOPE_LABEL}=`) && (scope === undefined ? scopeOk(s.slice(CONTAINER_SCOPE_LABEL.length + 1)) : s === `${CONTAINER_SCOPE_LABEL}=${scope}`);
    if (okScope && DIGEST_REF.test(argv[i + 7]!)) return true;
  }
  return false;
}
export const containerName = (tag: string, id: string, nonce: string) => `piayn-mcp-${tag}-${id}-${nonce.slice(0, 8)}`;
export const containerNameRe = (tag: string) => (TAG.test(tag) ? new RegExp(`^piayn-mcp-${tag}-m[a-z0-9]{10}-[0-9a-f]{8}$`) : /(?!)/);
/** A tag a container name and label may carry (hex: it goes into a pattern and a label filter as it is). */
export const containerTagOk = (tag: unknown): tag is string => typeof tag === "string" && TAG.test(tag);

export type DockerTrouble = "down" | "denied";
/**
 * What a docker CLI's output says about its daemon: "denied" (Linux's socket refused to this account; Windows' pipe
 * needing another group or elevation), "down" (no daemon at the socket or pipe: not running, Docker Desktop stopped or
 * paused), else undefined (any other failure).
 */
export function dockerTrouble(text: string): DockerTrouble | undefined {
  const t = text.slice(0, 64 * 1024);
  if (/permission denied while trying to connect to the docker (daemon|api)|got permission denied while trying to connect|access is denied|must be run with elevated privileges/i.test(t)) return "denied";
  if (/cannot connect to the docker daemon|is the docker daemon running|failed to connect to the docker api|error during connect|pipe\/docker_engine|dockerdesktop\w*engine|docker desktop is (manually )?(paused|stopped|not running)/i.test(t)) return "down";
  return undefined;
}
