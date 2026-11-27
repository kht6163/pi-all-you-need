// The values `piayn serve` takes for --auth, --thinking and --code-mode (Stage 5.9h): bin/piayn.ts checks them before
// anything else loads (an invalid value exits 2 without creating a home), so they live here, importing nothing. Before,
// that check imported src/server.ts, src/agent.ts and src/codemode.ts for them (about 220 modules, some 140 ms of every
// run, and the --supervise process kept them all loaded). server.ts, agent.ts and codemode.ts export them again.

export type AuthMode = "off" | "token";
/** Parses --auth / PIAYN_AUTH: "off" (alias "none") or "token"; undefined/empty means "off". Throws on anything else. */
export function parseAuthMode(v: string | undefined): AuthMode {
  const m = (v ?? "").trim().toLowerCase();
  if (m === "" || m === "off" || m === "none") return "off";
  if (m === "token") return "token";
  throw new Error(`--auth must be "off" or "token" (got ${v})`);
}
/**
 * Thinking levels `piayn serve --thinking` accepts (pi-ai's list). "off" sends no reasoning option at all. The level a
 * request uses is clampThinkingLevel(model, level): the nearest level the model supports.
 */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
/**
 * The code mode setting (Settings -> Models, data/provider.json "codeMode", --code-mode / PIAYN_CODE_MODE):
 * - off: the model calls read / write / edit / bash directly;
 * - on: it may also call `codemode` (a script that calls those tools) — the default since Stage 3.9w2 (D186; before, off);
 * - only: it is offered only `codemode`; scripts still call the four tools;
 * - auto: per model, from the catalog's tool_mode (codemode.ts resolveCodeMode).
 */
export const CODE_MODES = ["off", "on", "only", "auto"] as const;
