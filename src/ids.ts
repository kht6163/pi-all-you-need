/**
 * Id shapes the server checks in many places (Stage 5.5l, review S8 — they were spelled out where they were used):
 * - NUM_ID: a numeric id as URLs, docs and tool arguments spell it, 1-15 digits (a session's, an entry's, a note's, a
 *   schedule's; src/features/route.ts ID_SUB is this one);
 * - HEX64: a sha256 in lower-case hex (a hash a dialog showed, a pin, a token's digest);
 * - SHELL_ENV_NAME: an environment variable's name a sandboxed or remote command gets (src/project-sandbox.ts,
 *   src/ssh/helper-client.ts; MCP's and the registry's own shapes differ and stay theirs).
 * The regexps have no g / y flag: test() keeps no state, one object serves every caller. No imports.
 */
export const NUM_ID = /^\d{1,15}$/;
export const HEX64 = /^[0-9a-f]{64}$/;
export const SHELL_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
