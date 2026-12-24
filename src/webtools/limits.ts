// The web tools' numbers and their network limit (Stage 12.4g, D637; design .wt/notes/12.4/design-web-tools.md §3.3,
// §5.5, §7.2). One table for the HTTP path (web_fetch), the extraction and the cache; web_search (SearXNG) and the
// renderer read webNet() too, so a test that opens loopback opens it for every web tool at once.
//
// PIAYN_WEB_NET:
// - "off": a pin (read without PIAYN_STUB, tests/lint-env-knobs.test.ts OPS): every request of the web tools is refused.
//   Every test server has it (tests/helpers/server.ts NO_WEB), so a test that forgot PIAYN_STUB never reaches the internet.
// - "loopback:<port>[,<port>…]": a tests' knob (src/stub-env.ts stubEnv: PIAYN_STUB=1 only): only 127.0.0.1 on those
//   ports, everything else refused (public too). Without PIAYN_STUB, or any other value: off (the closed side).
// - unset or empty: public addresses only (the server's own run).
import { isDeniedAddress } from "../addresses.ts";
import { stubEnv } from "../stub-env.ts";

const MiB = 1024 * 1024;
export const WEBTOOLS_LIMITS = Object.freeze({
  /** A URL's most characters. */
  urlMax: 2000,
  /** Redirects followed (each target checked again); the sixth fails. */
  redirects: 5,
  /** Until the response's headers. */
  headerMs: 10_000,
  /** The whole body, from the headers on. */
  bodyMs: 20_000,
  /** The body's most bytes, after decompression. */
  bodyBytes: 5 * MiB,
  /** A text body's most bytes (more is cut, said in the result). */
  textBytes: 2 * MiB,
  /** A JSON body up to this many bytes is indented in a json block; a larger one is given as it came. */
  jsonPrettyBytes: 1 * MiB,
  /** Fetches at once in the server, and how long one waits for a slot ("busy" after). */
  concurrent: 6,
  waitMs: 30_000,
  /** One extraction in a worker; then the worker ends and the plain-text fallback reads the page. */
  extractMs: 10_000,
  /** (Stage 12.4j) A PDF: the pages read (the first ones; the rest said), the time to read them in the worker (then the
   * worker ends and the fetch fails), and the text's most characters (more is cut, said). */
  pdfPages: 300,
  pdfMs: 20_000,
  pdfChars: 2 * MiB,
  /** Extraction workers at once; an idle one ends after this. */
  workers: 2,
  workerIdleMs: 5 * 60_000,
  /** web_fetch's limit argument (characters). */
  limitDefault: 20_000,
  limitMin: 1000,
  limitMax: 40_000,
  /** A part's end moves back to a paragraph's at most this far. */
  cutBack: 2000,
  /** The cache: how long an entry lives, its most characters in all and per entry (UTF-16: 2 bytes each). */
  cacheMs: 15 * 60_000,
  /** (Stage 13.2p) How long an answer that may pass lives (429, 5xx, a page that could not be rendered now,
   * (13.3i) any page of render "always": its status is not known). */
  passingMs: 60_000,
  cacheChars: 32 * MiB,
  entryChars: 4 * MiB,
  /** The same failure this many times within failWindowMs is given at once for failWindowMs. */
  failRepeat: 3,
  failWindowMs: 60_000,
});

/** Where the web tools may connect: public addresses (the server's own run), nowhere, or loopback ports (tests). */
export type WebNet = { kind: "public" } | { kind: "off" } | { kind: "loopback"; ports: ReadonlySet<number> };

/** The web tools' network limit from `env` (above). */
export function webNet(env: Readonly<Record<string, string | undefined>> = process.env): WebNet {
  const pin = env.PIAYN_WEB_NET;
  if (pin === undefined || pin === "") return { kind: "public" };
  if (pin === "off") return { kind: "off" };
  const knob = stubEnv("PIAYN_WEB_NET", env);
  const m = knob === undefined ? null : /^loopback:(\d{1,5}(?:,\d{1,5})*)$/.exec(knob);
  if (!m) return { kind: "off" };
  const ports = new Set(m[1]!.split(",").map(Number).filter((p) => p >= 1 && p <= 65535));
  return ports.size ? { kind: "loopback", ports } : { kind: "off" };
}

/** Whether `net` lets a connection go to `ip` on `port`. */
export function netAllows(net: WebNet, ip: string, port: number): boolean {
  if (net.kind === "off") return false;
  if (net.kind === "loopback") return ip === "127.0.0.1" && net.ports.has(port);
  return !isDeniedAddress(ip);
}
