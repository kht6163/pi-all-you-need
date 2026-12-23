// The switch "secret-masking" (Stage 13.0g, D669; Settings > Extensions, order 60, off by default; the user's decision:
// a masked one-time token in an MCP result broke the upload it was for). On: known keys and tokens and text shaped like
// one are [REDACTED] in what is shown, stored and sent to the model, and a tool call, command, commit, push or pull
// request holding one is refused, or asked about when it only has the shape. Off: src/mask.ts changes and refuses
// nothing, and the server reads no key for it (src/host-keys.ts: ~/.pi/agent and gh's token; the login token's hash).
// It applies at once, without a restart (src/server.ts): what a run does from its next tool call, result or streamed
// chunk on, and every open session's stream is pushed again. What was stored while it was the other way stays stored so.
// Not masking, and the same either way: a settings page never gives a stored key back; MCP servers' and models.json's
// save checks that keep a secret out of a plain field (maskSecrets); agy's own shapes (src/agy.ts); src/fence.ts.
import { registerExtension } from "./features/extensions.ts";
import { MASKING_EXTENSION } from "./mask.ts";

registerExtension(MASKING_EXTENSION, { order: 60, default: false });
