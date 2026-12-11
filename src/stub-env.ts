// (Stage 11.8m) A tests' knob: a PIAYN_<X> variable that only tests set (a shorter wait, a smaller cap, a failure on
// purpose). It is read on a stub server only (PIAYN_STUB=1, which every test server has: tests/helpers/server.ts
// serverEnv) — a real server never reads it, whatever its environment holds. tests/lint-env-knobs.test.ts keeps src/
// and bin/ to that. No import: any module may take it.

/** `env[name]` when `env.PIAYN_STUB` is "1", else undefined. */
export const stubEnv = (name: string, env: Readonly<Record<string, string | undefined>> = process.env): string | undefined =>
  env.PIAYN_STUB === "1" ? env[name] : undefined;
