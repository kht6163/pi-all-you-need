// piayn's steer worker: agy's PreInvocation hook (Stage 9.5k; lib/inbox.mjs). Before each model call it gives agy the
// run's queued steering messages as a user message. Anything wrong: {} (no change).
import { drainInbox, inboxRoot, readStdinJson, steeringText } from "./lib/inbox.mjs";

let out = {};
try {
  const root = inboxRoot();
  const messages = root ? drainInbox(root, readStdinJson().conversationId) : [];
  if (messages.length) out = { injectSteps: [{ userMessage: steeringText(messages) }] };
} catch {
  out = {};
}
process.stdout.write(`${JSON.stringify(out)}\n`);
