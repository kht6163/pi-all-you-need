#!/usr/bin/env bun
// Imports Archify (https://github.com/tt-a1i/archify, MIT) into vendor/archify as piayn's built-in skill (Stage 3.8n).
//
//   bun scripts/vendor-archify.ts [<archify checkout>]     (default: example/archify, a clone of the upstream repo)
//
// Copies the checkout's skill package (<checkout>/archify) to vendor/archify, without the rendered example pages
// (examples/*.html, about 12 MB: nothing at run time reads them), then adapts its instructions to piayn:
//  - the CLI runs with bun: every `node bin/...`-style command in the .md files becomes `bun /run/piayn/archify/...`,
//    the package at ARCHIFY_MOUNT (src/archify.ts), where the file tools read it; a command run with bash takes the
//    folder the /skill:archify message names instead (Stage 6.5e, D353: nothing is at the mount on this computer;
//    until Stage 6.4e, D351, every project's sandbox had bun but no node and the package mounted read-only there);
//  - no update awareness: piayn pins the version (its own runs set ARCHIFY_UPDATE_CHECK_DISABLED=1), so the section, the
//    sentences that point at it and references/update-awareness.md go;
//  - the explainer opt-in line goes to the project's AGENTS.md (piayn's context file), not another agent's rules file;
//  - artifacts go to the session's Archify folder on the server through the archify tool (Stage 3.8p, 3.8r, 3.9m), not
//    .archify/ (and nothing in the project folder);
//  - the skill is a /skill:archify command only (Stage 3.9h, D170: `disable-model-invocation: true`, so the system
//    prompt's skill list leaves it out and the model never picks it by itself);
//  - visual-check closes its Chrome over the DevTools pipe before signalling it (Stage 5.9j): nothing left in TMPDIR.
// Every patch must match (an upstream change that moves the text fails here, to be adapted by hand), and PIAYN.md
// records the source commit and these changes. Run it again to take a newer upstream version.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const MOUNT = "/run/piayn/archify";
const repo = resolve(import.meta.dir, "..");
const checkout = resolve(process.argv[2] ?? join(repo, "example", "archify"));
const src = join(checkout, "archify"), dst = join(repo, "vendor", "archify");
if (!existsSync(join(src, "SKILL.md"))) throw new Error(`${src}/SKILL.md not found: pass an Archify checkout`);

const commit = Bun.spawnSync(["git", "-C", checkout, "rev-parse", "HEAD"]).stdout.toString().trim() || "unknown";
const version = JSON.parse(readFileSync(join(src, "package.json"), "utf8")).version as string;

rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true, filter: (p) => !(relative(src, p).startsWith("examples/") && p.endsWith(".html")) });

/** Replaces `from` (a string: exactly once; a RegExp: at least once) in a vendored file. */
function patch(file: string, from: string | RegExp, to: string) {
  const path = join(dst, file), text = readFileSync(path, "utf8");
  const n = typeof from === "string" ? text.split(from).length - 1 : (text.match(new RegExp(from.source, from.flags.includes("g") ? from.flags : from.flags + "g")) ?? []).length;
  if (typeof from === "string" ? n !== 1 : n < 1) throw new Error(`${file}: patch matched ${n} times: ${String(from).slice(0, 80)}`);
  writeFileSync(path, typeof from === "string" ? text.replace(from, () => to) : text.replace(new RegExp(from.source, "g" + from.flags.replace("g", "")), to));
}
const mdFiles = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? mdFiles(p) : n.endsWith(".md") ? [relative(dst, p)] : [];
});

// 1. Commands: `node bin/x.mjs`, `node archify/bin/x.mjs`, `node scripts/…`, `node archify/renderers/…` -> bun at the mount.
const CMD = /\bnode (?:archify\/)?(bin|scripts|renderers)\//g;
let commands = 0;
for (const f of mdFiles(dst)) {
  const t = readFileSync(join(dst, f), "utf8"), n = (t.match(CMD) ?? []).length;
  if (n) { writeFileSync(join(dst, f), t.replace(CMD, `bun ${MOUNT}/$1/`)); commands += n; }
}
if (commands < 20) throw new Error(`only ${commands} commands rewritten: the instructions changed`);

// 1b. Explicit only (Stage 3.9h, D170): not in the system prompt's skill list (prompts.ts skillFrom: hidden), only
// /skill:archify; the archify tool refuses in a session that never sent it (src/archify-tool.ts).
patch("SKILL.md", "---\nname: archify\n", "---\nname: archify\ndisable-model-invocation: true\n");

// 2. Where the package is.
patch("SKILL.md",
  "Replace `bin/archify.mjs` in every command with the installed package's absolute path, or its path relative to your working directory; CLI input and output paths resolve from that directory.",
  `In piayn, Archify is built in: your file tools read the package at \`${MOUNT}\` (read-only). Nothing is there for bash: in a local project, bash runs the package from the folder the \`References are relative to\` line names for bash, so put that folder in place of \`${MOUNT}\` in a command you run with bash (an SSH project's bash cannot run them). Every command below runs with \`bun\`, not \`node\`. CLI input and output paths resolve from your working directory.`);

// 3. No update awareness.
patch("SKILL.md", "\n\n`finalize` includes a bounded update check in its delivery receipt; see Update awareness.", "");
patch("SKILL.md", /\n## Update awareness\n[\s\S]*?(?=\nBefore the first candidate)/, "");
patch("SKILL.md", " Keep the required update notice under Update awareness.", "");
rmSync(join(dst, "references", "update-awareness.md"));
for (const f of mdFiles(dst)) if (/update-awareness\.md|Update awareness/.test(readFileSync(join(dst, f), "utf8"))) throw new Error(`${f} still points at update awareness`);

// 4b. Where artifacts go (Stage 3.8p, D156; Stage 3.8r, D158; Stage 3.9m, D175): the archify tool keeps them in the
// session's Archify folder on the piayn server (src/features/archify.ts, deleted with the session; never in the
// project), whose path is in no prompt section (D158): the model names each request (`name`) and passes the candidate.
patch("SKILL.md",
  "Run commands from your working directory. Unless the user names another location, give each new artifact request its own folder `.archify/<type>-<slug>-<YYYYMMDD-HHMMSS>/` there (local time, chosen once): keep the candidate and `<slug>.html` in it and reuse it for repairs.",
  "In piayn, the `archify` tool keeps every artifact in this session's Archify folder on the piayn server, which piayn deletes with the session: nothing goes into the project folder. Give each new artifact request its own `name` (`<type>-<slug>-<YYYYMMDD-HHMMSS>`, lower case, local time, chosen once) and pass the complete candidate; the tool writes it to `<name>/candidate.json` (`candidate.archify.md` for an explainer), delivers `<name>/<name>.html` and answers both absolute paths; repairs reuse the name. Never run `finalize` with bash: its commands below show what the tool runs.");

// 4c. finalize through piayn's `archify` tool (Stage 3.8q, D157: src/archify-tool.ts; the card shows the outcome and a
// preview); a repair passes the corrected complete candidate (Stage 3.9m: the folder is the server's).
patch("SKILL.md",
  "4. Once the complete first candidate is written, run `finalize` directly.",
  "4. Once the complete first candidate is ready, run `finalize` through piayn's `archify` tool (type, name, the complete candidate as `candidate`, quality, and repoRoot / outDir where the commands below pass `--repo-root` / `--out-dir`; repoRoot only for a project on this machine, leave it out for a project on an SSH host): it runs the command below in the session's Archify folder and shows the user the result with a preview. For a repair, call it again with the same type and name and the corrected complete candidate.");

// 4. The explainer opt-in line: piayn's context file.
patch("SKILL.md",
  "to the global rules file of the current agent (such as `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` or `~/.config/devin/AGENTS.md`) and name the file",
  "to the project's `AGENTS.md` (piayn reads it as project context; create it at the project root when there is none) and name the file");

// 5. visual-check's browser (Stage 5.9j): upstream ends Chrome with SIGTERM (then SIGKILL) to its main process alone and
// then removes the profile; Chrome then left its singleton folder ($TMPDIR/.com.google.Chrome.*: SingletonSocket and
// SingletonCookie) at every browser-check - on the host (a host-mode project's /tmp then, every project's since Stage
// 6.4) one per finalize; in a project's sandbox (until Stage 6.4) it went with the sandbox's private /tmp. Browser.close
// first (Chrome ends its own processes and that folder);
// the signals stay for a Chrome that has not closed within shutdownTimeoutMs.
patch("bin/visual-check.mjs",
  "  async finishClose() {\n    this.cdp.failAll(new Error('visual-check finished'));\n",
  `  async finishClose() {
    // piayn (scripts/vendor-archify.ts): Chrome is asked to close over the DevTools pipe first. The signals alone (to its
    // main process) left Chrome's singleton folder ($TMPDIR/.com.google.Chrome.*) behind at every check.
    if (this.child.exitCode === null && this.child.signalCode === null) {
      let timer, onExit;
      const exited = new Promise((resolve) => { onExit = resolve; this.child.once('exit', onExit); });
      this.cdp.send('Browser.close', {}, undefined, this.shutdownTimeoutMs).catch(() => {});
      await Promise.race([exited, new Promise((resolve) => { timer = setTimeout(resolve, this.shutdownTimeoutMs); })]);
      clearTimeout(timer);
      this.child.removeListener('exit', onExit);
    }
    this.cdp.failAll(new Error('visual-check finished'));
`);

writeFileSync(join(dst, "PIAYN.md"), `# Archify in piayn

This folder is [Archify](https://github.com/tt-a1i/archify) ${version} (MIT, see LICENSE and THIRD_PARTY_NOTICES.md),
the skill package \`archify/\` of upstream commit \`${commit}\`, imported by \`scripts/vendor-archify.ts\`. Do not edit it
by hand: change the script and run it again.

piayn lists it as a built-in skill (src/archify.ts, Settings > Extensions > Archify). Its instructions name the package
\`${MOUNT}\`: the agent's file tools read that name from this folder (src/confined-env.ts builtinPath; nothing is at
that path on the computer), bash in a local project runs it from this folder, which the /skill:archify message names
(src/prompts.ts skillMessage), and the \`archify\` tool runs Archify on the piayn server from this folder
(src/features/archify.ts). Changes from upstream:

- \`examples/*.html\` (rendered example pages, unused at run time) left out;
- commands in the .md files run \`bun ${MOUNT}/...\` instead of \`node bin/...\` (${commands} commands);
- the update awareness section, its mentions and references/update-awareness.md removed (the \`archify\` tool runs it
  with \`ARCHIFY_UPDATE_CHECK_DISABLED=1\`: the version is piayn's);
- the explainer opt-in line goes to the project's AGENTS.md;
- finalize runs through piayn's \`archify\` tool (a repair passes the corrected candidate again);
- \`disable-model-invocation: true\`: only the user's \`/skill:archify\` starts it (not in the system prompt's skill list);
- artifacts go to the session's Archify folder on the piayn server (\`$PIAYN_HOME/data/archify/<session>\`, deleted with
  the session) through the \`archify\` tool, instead of \`.archify/\` in the working directory: nothing in the project;
- \`bin/visual-check.mjs\` closes its Chrome with the DevTools \`Browser.close\` before the signals (upstream's SIGTERM to
  the main process left Chrome's singleton folder \`$TMPDIR/.com.google.Chrome.*\` at every browser-check).
`);
console.log(`vendor/archify: Archify ${version} (${commit.slice(0, 12)}), ${commands} commands rewritten`);
