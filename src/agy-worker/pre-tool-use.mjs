// piayn's steer worker: agy's PreToolUse hook for run_command (Stage 9.5k; after pi-pocket (MIT) PR #461's guard). A
// command that starts a detached daemon (setsid, daemonize, disown, nohup ... &) at a command's place is denied:
// stopping the run would not stop it. Best effort (quoted text and comments are skipped; bash -c '...' passes). Anything
// wrong: nothing printed (the call goes through).
import { readStdinJson } from "./lib/inbox.mjs";

const WRAPPERS = new Set(["exec", "command", "time", "nice", "sudo", "builtin"]);

function commandName(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) { i += 1; continue; }
    const name = w.split("/").pop();
    if (name === "env") {
      i += 1;
      while (i < words.length && (words[i].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))) i += words[i] === "-u" || words[i] === "-C" ? 2 : 1;
      continue;
    }
    if (WRAPPERS.has(name)) {
      i += 1;
      while (i < words.length && words[i].startsWith("-")) i += words[i] === "-n" || words[i] === "-u" ? 2 : 1;
      continue;
    }
    return name;
  }
  return undefined;
}

/** The detached launch `command` makes, or undefined. */
function detachedLaunch(command) {
  const masked = command
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"|(?:^|(?<=\s))#[^\n]*/g, (m) => (m.startsWith("#") ? "" : "Q"))
    .replace(/[<>]&|&>>?/g, " ");
  const parts = masked.split(/(\n|&&|\|\||[;()&])/);
  for (let i = 0; i < parts.length; i += 2) {
    const background = parts[i + 1] === "&";
    for (const segment of parts[i].split("|")) {
      const name = commandName(segment.trim().split(/\s+/).filter(Boolean));
      if (name === "setsid" || name === "daemonize" || name === "disown") return name;
      if (name === "nohup" && background) return "nohup ... &";
    }
  }
  return undefined;
}

try {
  const call = readStdinJson().toolCall;
  if (call !== null && typeof call === "object" && call.name === "run_command") {
    const args = call.args !== null && typeof call.args === "object" ? call.args : {};
    const command = typeof args.CommandLine === "string" ? args.CommandLine : typeof args.command === "string" ? args.command : "";
    const found = detachedLaunch(command);
    if (found) process.stdout.write(`${JSON.stringify({ decision: "deny", reason: `Do not start a detached process (${found}) inside this run: stopping the run would not stop it. Run a short check in the turn and report the full command for piayn's agent to start as its own background task.` })}\n`);
  }
} catch {
  // (nothing printed: the call goes through)
}
