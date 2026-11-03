// The Bun Worker that reads one Figma .fig file for the design scan (Stage 4.7x, D234; started by src/design/fig-run.ts,
// one file per worker). It decodes the bytes it is handed (src/design/fig.ts, every read bounded) and makes them draft
// tokens (src/design/scan-fig.ts), then answers one JSON text: {ok: FigTokens} or {error, fig} (fig: a FigError, a reason
// for a person). The answer is at most `out` characters: tokens are halved until it fits (none left: an error). The
// server's main thread never runs the decoder, so a file that takes long only costs this worker, which fig-run.ts
// terminates at its deadline. Nothing here touches files, the network or a process: the bytes come in a message.
import { decodeFig, FigError, type FigLimits } from "./fig.ts";
import { figTokens } from "./scan-fig.ts";

export type FigJob = { bytes: ArrayBuffer; file: string; limits: FigLimits; out: number; spin?: boolean };

declare const self: Worker;

self.onmessage = (e: MessageEvent<FigJob>) => {
  const job = e.data;
  // (tests only: fig-run.ts sets it from PIAYN_FIG_TEST_SPIN — a reader that never ends, for the deadline)
  if (job.spin) for (;;) {}
  let answer: string;
  try {
    const t = figTokens(decodeFig(new Uint8Array(job.bytes), job.limits), job.file);
    answer = JSON.stringify({ ok: t });
    while (answer.length > job.out && t.tokens.length) {
      t.tokens.length = Math.floor(t.tokens.length / 2);
      answer = JSON.stringify({ ok: t });
    }
    if (answer.length > job.out) answer = JSON.stringify({ error: "what it holds is more than the scan takes", fig: true });
  } catch (err: any) {
    answer = JSON.stringify({ error: String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 400), fig: err instanceof FigError });
  }
  postMessage(answer);
};
