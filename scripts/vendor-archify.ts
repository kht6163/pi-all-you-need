#!/usr/bin/env bun
// Imports Archify (https://github.com/tt-a1i/archify, MIT) into vendor/archify as piayn's built-in skill (Stage 3.8n).
//
//   bun scripts/vendor-archify.ts [<archify checkout>]     (default: example/archify, a clone of the upstream repo)
//
// Copies the checkout's skill package (<checkout>/archify) to vendor/archify, without the rendered example pages
// (examples/*.html, about 12 MB: nothing at run time reads them), then adapts its instructions to piayn:
//  - the CLI runs as `bun /run/piayn/archify/...`: the sandbox has bun (/usr/local/bin) but no node, and the package is
//    mounted read-only at ARCHIFY_MOUNT (src/archify.ts), so every `node bin/...`-style command in the .md files names it;
//  - no update awareness: piayn pins the version (the sandbox sets ARCHIFY_UPDATE_CHECK_DISABLED=1), so the section, the
//    sentences that point at it and references/update-awareness.md go;
//  - the explainer opt-in line goes to the project's AGENTS.md (piayn's context file), not another agent's rules file;
//  - artifacts go to the session's Archify folder through the archify tool (Stage 3.8p, 3.8r), not .archify/;
//  - the skill is a /skill:archify command only (Stage 3.9h, D170: `disable-model-invocation: true`, so the system
//    prompt's skill list leaves it out and the model never picks it by itself).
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
  `In piayn, Archify is built in: the package is at \`${MOUNT}\` (read-only), and every command below runs it with \`bun\` as written (there is no \`node\`). CLI input and output paths resolve from your working directory.`);

// 3. No update awareness.
patch("SKILL.md", "\n\n`finalize` includes a bounded update check in its delivery receipt; see Update awareness.", "");
patch("SKILL.md", /\n## Update awareness\n[\s\S]*?(?=\nBefore the first candidate)/, "");
patch("SKILL.md", " Keep the required update notice under Update awareness.", "");
rmSync(join(dst, "references", "update-awareness.md"));
for (const f of mdFiles(dst)) if (/update-awareness\.md|Update awareness/.test(readFileSync(join(dst, f), "utf8"))) throw new Error(`${f} still points at update awareness`);

// 4b. Where artifacts go (Stage 3.8p, D156; Stage 3.8r, D158): the archify tool keeps them in the session's Archify
// folder (src/features/archify.ts, deleted with the session), whose path is in no prompt section (D158): the model names
// each request (`name`) and passes the candidate; without the tool, a folder under .piayn/archify/manual/ (kept).
patch("SKILL.md",
  "Run commands from your working directory. Unless the user names another location, give each new artifact request its own folder `.archify/<type>-<slug>-<YYYYMMDD-HHMMSS>/` there",
  "In piayn, the `archify` tool keeps every artifact in this session's Archify folder, which piayn deletes with the session: give each new artifact request its own `name` (`<type>-<slug>-<YYYYMMDD-HHMMSS>`, lower case) and pass the complete candidate; the tool writes it to `<name>/candidate.json` (`candidate.archify.md` for an explainer), delivers `<name>/<name>.html` and answers both absolute paths. Only when the tool is not offered, run the commands below from the project root and, unless the user names another location, give each new artifact request its own folder `.piayn/archify/manual/<type>-<slug>-<YYYYMMDD-HHMMSS>/`");

// 4c. finalize through piayn's `archify` tool (Stage 3.8q, D157: src/archify-tool.ts; the card shows the outcome and a
// preview), the bash command as its fallback.
patch("SKILL.md",
  "4. Once the complete first candidate is written, run `finalize` directly.",
  "4. Once the complete first candidate is written, run `finalize` directly. In piayn, call the `archify` tool instead (type, name, the complete candidate as `candidate`, quality, and repoRoot / outDir when the commands below pass `--repo-root` / `--out-dir`): it runs this command in the session's Archify folder and shows the user the result with a preview. For a repair, edit the candidate file the tool named and call it again with the same type and name and no candidate. Use the bash command only when the tool is not offered.");

// 4. The explainer opt-in line: piayn's context file.
patch("SKILL.md",
  "to the global rules file of the current agent (such as `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` or `~/.config/devin/AGENTS.md`) and name the file",
  "to the project's `AGENTS.md` (piayn reads it as project context; create it at the project root when there is none) and name the file");

writeFileSync(join(dst, "PIAYN.md"), `# Archify in piayn

This folder is [Archify](https://github.com/tt-a1i/archify) ${version} (MIT, see LICENSE and THIRD_PARTY_NOTICES.md),
the skill package \`archify/\` of upstream commit \`${commit}\`, imported by \`scripts/vendor-archify.ts\`. Do not edit it
by hand: change the script and run it again.

piayn mounts it read-only at \`${MOUNT}\` in every project's sandbox and lists it as a built-in skill (src/archify.ts,
Settings > Extensions > Archify). Changes from upstream:

- \`examples/*.html\` (rendered example pages, unused at run time) left out;
- commands in the .md files run \`bun ${MOUNT}/...\` instead of \`node bin/...\` (${commands} commands);
- the update awareness section, its mentions and references/update-awareness.md removed (the sandbox sets
  \`ARCHIFY_UPDATE_CHECK_DISABLED=1\`: the version is piayn's);
- the explainer opt-in line goes to the project's AGENTS.md;
- finalize runs through piayn's \`archify\` tool (the bash command is its fallback);
- \`disable-model-invocation: true\`: only the user's \`/skill:archify\` starts it (not in the system prompt's skill list);
- artifacts go to the session's Archify folder (\`<root>/.piayn/archify/<session>\`, deleted with the session) through the
  \`archify\` tool, or \`.piayn/archify/manual/\` without it, instead of \`.archify/\` in the working directory.
`);
console.log(`vendor/archify: Archify ${version} (${commit.slice(0, 12)}), ${commands} commands rewritten`);
