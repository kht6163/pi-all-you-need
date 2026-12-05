// piayn's steer worker: agy's Stop hook (Stage 9.5k; lib/inbox.mjs). A steering message that came while the run
// finished its turn makes it go on (decision "continue"), once: not while it already goes on for one. Anything wrong: {}.
import { drainInbox, inboxRoot, readStdinJson, steeringText } from "./lib/inbox.mjs";

let out = {};
try {
  const root = inboxRoot();
  const input = readStdinJson();
  if (root && input.continuationActive !== true) {
    const messages = drainInbox(root, input.conversationId);
    if (messages.length) out = { decision: "continue", reason: steeringText(messages, true) };
  }
} catch {
  out = {};
}
process.stdout.write(`${JSON.stringify(out)}\n`);
