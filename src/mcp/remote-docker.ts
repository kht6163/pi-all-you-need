/**
 * A docker MCP server of an SSH host (Stage 7.7e, D407): its install on the host, as this computer's docker kind has
 * one (src/mcp/install.ts; docs/mcp-design.md §3.7) — the job of an approved server in needs_install, one at a time
 * server-wide (the manager's install(): its gate before every step, its log and failure), here run on the host by the
 * helper's mcp mode spawn (src/ssh/remote-mcp.ts runMcp: the docker CLI the approval pinned there, checked by the helper
 * right before each spawn; the server's neutral folder; a long channel of the session piayn-mcp):
 * - `docker pull <image:tag | image@digest>`, its output masked into the install log as it comes (10 minutes; a cancel
 *   cuts the channel: the helper ends it), then `docker image inspect` for the repo digest (repoDigestOf: never an image
 *   id, a local build refused as this computer's is: mcp_install_failed {pull}); a daemon the CLI cannot reach is
 *   mcp_docker_unavailable {reason} (src/docker-names.ts dockerTrouble).
 * - The pin goes into mcp/pkgs/<id>/install.json {remote: true, seq, approval, files} as `docker` {seq, hostId,
 *   specHash, image, tag, digest, ref, at} (src/mcp/remote-env.ts remoteImageOf), the record this approval wrote only.
 *   (the review) The digest the pull printed (`Digest: sha256:...`) must be the one the inspect found: a tag moved on the
 *   host between the two is refused, never pinned.
 * - remoteDockerEnv: what its docker calls get (the pull, the inspect, the sweep): the server's environment built on the
 *   host's login environment without its entries, passEnv or secrets (this computer's toolEnv); dockerPinOf: the
 *   docker CLI's pin in a record.
 * Nothing here imports the SSH side (types only).
 */
import type { McpHost } from "../ssh/remote.ts";
import type { McpPinned, McpProc } from "../ssh/helper-mcp.ts";
import { writeFileAtomic } from "../home.ts";
import { maskClip } from "../mask.ts";
import { dockerTrouble } from "../docker-names.ts";
import { McpRefused } from "./config.ts";
import { refuse } from "../refusal.ts";
import { installFile, readInstall, type McpPaths } from "./host.ts";
import { DOCKER_INSPECT_FORMAT, INSTALL_TIMEOUT_MS, repoDigestOf, specHash } from "./install.ts";
import { newNonce } from "./procs.ts";
import { remoteMcpEnv, sshRefusal, type RemoteImage, type RemotePrep } from "./remote-env.ts";
import { pinNow, runtimesOnHost } from "./remote-runtimes.ts";
import type { McpServer } from "./types.ts";

export { remoteImageOf, type RemoteImage } from "./remote-env.ts";

/** A docker CLI's pin as the helper checks it (path, realpath, sha256, identity). */
export type DockerPin = Pick<McpPinned, "path" | "real" | "sha256" | "identity">;

/** The docker calls' environment (see the module comment): the server's on the host's login one, no entry, passEnv or secret. */
export function remoteDockerEnv(o: { server: McpServer; login: Readonly<Record<string, string>>; prep: RemotePrep; nonce: string; win?: boolean }): Record<string, string> {
  const st = o.server.stdio!;
  const bare = { ...o.server, stdio: { ...st, env: [], passEnv: [] } } as McpServer;
  return remoteMcpEnv({ server: bare, secrets: undefined, login: o.login, nonce: o.nonce, prep: o.prep, project: null, ...(o.win ? { win: true } : {}) });
}
/** The docker CLI's pin in a server's record (its first file: what remotePinPaths gave a docker server). */
export function dockerPinOf(rec: Record<string, any> | undefined): DockerPin | undefined {
  const f = rec?.remote === true && Array.isArray(rec.files) ? rec.files[0] : undefined;
  if (!f || typeof f.path !== "string" || typeof f.real !== "string" || typeof f.sha256 !== "string" || typeof f.identity !== "string") return undefined;
  return { path: f.path, real: f.real, sha256: f.sha256, identity: f.identity };
}

export type RemoteDockerJob = {
  server: McpServer;
  mp: McpPaths;
  /** the host's MCP side (a person started the install: a login question may go to the UI) */
  host: McpHost;
  signal: AbortSignal;
  timeoutMs?: number;
  /** the gate and the guards again (throws the refusal): before every step and before the record */
  recheck(): void;
  /** one masked output line */
  line(text: string): void;
  /** the host's docker CLI was not the pinned one (the server's state pin_changed until a new approval) */
  notePin?(changed: boolean): void;
  now?: () => number;
};
const failed = (message: string) => refuse(McpRefused, "mcp_install_failed", message);
const OUT_KEEP = 64 * 1024;

/** The install on the host (see the module comment); resolves with the image it pinned. */
export async function installRemoteDocker(j: RemoteDockerJob): Promise<RemoteImage> {
  const s = j.server, st = s.stdio!, l = st.launch;
  if (l.kind !== "docker" || !s.remote) throw refuse(McpRefused, "bad_mcp", "only a docker server of an SSH host is installed there", { params: { field: "kind" } });
  const timeoutMs = j.timeoutMs ?? INSTALL_TIMEOUT_MS;
  const now = j.now ?? Date.now;
  j.recheck();
  const rec = readInstall(j.mp, s.id);
  if (!(rec?.remote === true && rec.seq === s.install.seq && rec.approval === s.approval?.hash)) throw refuse(McpRefused, "mcp_not_installed", "the docker program on the SSH host is not pinned: approve the server again");
  // (Stage 10.5v, D522) the host's docker as it is now (an update since the approval asks for none), its pin taken now:
  // each step runs exactly that file
  const found = await runtimesOnHost(j.host, s);
  const [pin] = await pinNow(j.host, found.server, found.win);
  const docker = found.server.stdio!.resolved.docker;
  if (!docker || !pin) throw refuse(McpRefused, "mcp_runtime_missing", "docker is not known on the SSH host", { params: { runtime: "docker" } });
  let info: Awaited<ReturnType<McpHost["info"]>>, prep: Awaited<ReturnType<McpHost["prep"]>>;
  try { info = await j.host.info(); prep = await j.host.prep(s.id); } catch (e) { throw sshRefusal(e, "docker"); }
  const win = info.platform?.os === "windows";
  const given = l.digest ? `${l.image}@${l.digest}` : `${l.image}:${l.tag}`;
  // (Stage 3.7m's: only images a registry serves)
  const notPullable = (why: string) => refuse(McpRefused, "mcp_install_failed", `docker ${why} ${given}: an MCP docker image must be pullable from a registry (a local build is not supported)`, { params: { pull: given } });
  const cancelled = () => failed("the install was cancelled");

  /**
   * One docker call on the host: its output lines into the log; its stdout's head kept (`keep`: 64 KiB) and its output's
   * tail (64 KiB, both streams); its exit, else a refusal.
   */
  const step = async (args: string[], keep: boolean, exitFail: () => McpRefused): Promise<{ head: string; tail: string }> => {
    j.recheck();
    if (j.signal.aborted) throw cancelled();
    const nonce = newNonce();
    const env = remoteDockerEnv({ server: found.server, login: info.env, prep, nonce, win });
    j.line(maskClip(`$ docker ${args.join(" ")}`, 2000));
    let proc: McpProc;
    try {
      proc = await j.host.spawn({ argv: [docker, ...args], cwd: { kind: "neutral", id: s.id }, env, pin: [pin], nonce, id: s.id, termMs: 2000 }, { signal: j.signal });
    } catch (e) {
      if (j.signal.aborted) throw cancelled();
      throw sshRefusal(e, "docker"); // ((Stage 10.5v) a pin_changed: the file changed during this install only)
    }
    let kept = "", seen = "", timedOut = false;
    const read = async (stream: ReadableStream<Uint8Array>, out: boolean) => {
      const dec = new TextDecoder();
      let pending = "";
      const take = (text: string) => {
        if (out && keep && kept.length < OUT_KEEP) kept += text.slice(0, OUT_KEEP - kept.length);
        seen = (seen + text).slice(-OUT_KEEP);
      };
      try {
        for await (const chunk of stream as any as AsyncIterable<Uint8Array>) {
          const t = dec.decode(chunk, { stream: true });
          take(t);
          pending += t;
          let nl: number;
          while ((nl = pending.indexOf("\n")) >= 0) { const line = pending.slice(0, nl).replace(/\r$/, ""); pending = pending.slice(nl + 1); if (line.trim()) j.line(maskClip(line, 2000)); }
          if (pending.length > 8192) { j.line(maskClip(pending, 2000, { cut: "end" })); pending = ""; }
        }
        if (pending.trim()) j.line(maskClip(pending, 2000));
      } catch {}
    };
    const timer = setTimeout(() => { timedOut = true; proc.terminate(); proc.terminate(); }, timeoutMs);
    (timer as any).unref?.();
    const onAbort = () => proc.kill();
    if (j.signal.aborted) onAbort(); else j.signal.addEventListener("abort", onAbort, { once: true });
    let end: Awaited<McpProc["ended"]>;
    try {
      [, , end] = await Promise.all([read(proc.stdout, true), read(proc.stderr, false), proc.ended]);
    } finally {
      clearTimeout(timer);
      j.signal.removeEventListener("abort", onAbort);
    }
    if (j.signal.aborted) throw cancelled();
    if (timedOut) throw failed(`docker did not finish in ${Math.round(timeoutMs / 60_000) || 1} minutes`);
    if (!("exit" in end)) throw refuse(McpRefused, "mcp_ssh_closed", "the SSH connection to the host closed during the install");
    if (end.exit.code !== 0) {
      const reason = dockerTrouble(seen);
      if (reason) throw refuse(McpRefused, "mcp_docker_unavailable", `the docker daemon on the SSH host cannot be reached (${reason})`, { params: { reason } });
      throw exitFail();
    }
    return { head: kept, tail: seen };
  };

  const pulled = (await step(["pull", given], false, () => notPullable("could not pull"))).tail;
  const out = (await step(["image", "inspect", "--format", DOCKER_INSPECT_FORMAT, given], true, () => failed(`docker image inspect ${given} failed on the SSH host`))).head;
  const pinned = repoDigestOf(out, l);
  if (!("ref" in pinned)) throw notPullable(`gave no registry digest${pinned.localId ? " (only a local image id)" : ""} for`); // never its image id (Stage 3.7m)
  const said = /^Digest: (sha256:[0-9a-f]{64})\s*$/m.exec(pulled)?.[1];
  if (said && said !== pinned.digest) throw failed(`${given} changed on the SSH host during the install (the pull got ${said.slice(0, 19)}, the image there is ${pinned.digest.slice(0, 19)}): install again`);
  j.recheck();
  const image: RemoteImage = { seq: s.install.seq, hostId: s.remote.hostId, specHash: specHash(s), image: l.image, tag: l.tag, digest: pinned.digest, ref: pinned.ref, at: now() };
  // into the record this approval wrote (an approval meanwhile wrote another: the gate above refused it already)
  const cur = readInstall(j.mp, s.id);
  if (!cur || cur.remote !== true || cur.seq !== s.install.seq || cur.approval !== s.approval?.hash) throw failed("the server's approval changed during the install");
  writeFileAtomic(installFile(j.mp, s.id), `${JSON.stringify({ ...cur, docker: image }, null, 2)}\n`);
  return image;
}
