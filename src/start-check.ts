// (Stage 9.7a, D454) Whether the server's code on disk loads: Settings > General > Restart server (and an update's
// check) runs this file in a child bun (src/deps.ts prepareRestart) before it restarts, and restarts only when it exits
// 0. It imports what `piayn serve` imports (bin/piayn.ts; supervised or not) and nothing runs: a module or package that
// is not there, a syntax error, an import of a name a module does not export end it non-zero with bun's message.
// (Stage 11.4m, AU2 #5) What bin/piayn.ts imports, read from it (its static and dynamic imports; reading it parses it,
// so its own syntax error stops this too) — a list here had left out src/env-files.ts and src/bind.ts.
// (Stage 10.9u) Given `--home DIR [--auth off|token]` (the running server's), it then asks what bin/piayn.ts asks of
// that home before a start, with the same functions: models.json (not with PIAYN_STUB=1, as a start) and, with --auth
// token, a usable login token. A refusal: `piayn: <reason>` and exit 78 (src/deps.ts START_REFUSED_CODE) — a restart
// would only have brought up a server that stops at once, again and again under its supervisor.
{
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const bin = join(import.meta.dir, "..", "bin");
  const imports = new Bun.Transpiler({ loader: "ts" }).scanImports(readFileSync(join(bin, "piayn.ts"), "utf8").replace(/^#!.*/, ""));
  for (const { path } of imports) await import(path.startsWith(".") ? join(bin, path) : path);
}
{
  const argv = process.argv.slice(2);
  const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const dir = arg("home");
  if (dir) {
    const { join } = await import("node:path");
    const { initHome, modelsJsonPath, resolvePaths } = await import("./home.ts");
    const refuse = (why: string): never => { console.error(`piayn: ${why}`); process.exit(78); };
    const paths = resolvePaths(initHome(dir));
    const { modelsStartProblem } = await import("./models-config.ts");
    const bad = process.env.PIAYN_STUB === "1" ? undefined : modelsStartProblem(modelsJsonPath(), join(paths.data, "provider-key"));
    if (bad) refuse(`model config: ${bad}`);
    if (arg("auth") === "token") {
      const { Auth, tokenModeRefusal } = await import("./auth.ts");
      const why = tokenModeRefusal(new Auth(paths.data), paths.data);
      if (why) refuse(why);
    }
  }
}
process.exit(0);
