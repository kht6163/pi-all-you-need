// A TCP relay that adds network delay (Stage 6.8a, D364): it listens on 127.0.0.1 and a free port and passes every
// connection to 127.0.0.1:<target>, each chunk held `oneWayMs` in each direction — a private sshd (tests/helpers/sshd.ts)
// behind it answers as a host about 2 x oneWayMs away (what an SSH remote project's calls cost on a real network).
// Chunks keep their order (same delay, timers in order); an end or a close follows the data before it.
import { connect, createServer, type Server, type Socket } from "node:net";

export type LagRelay = { port: number; close: () => Promise<void> };

export async function lagRelay(target: number, oneWayMs: number): Promise<LagRelay> {
  const socks = new Set<Socket>();
  const pipe = (from: Socket, to: Socket) => {
    from.on("data", (b) => { setTimeout(() => { if (!to.destroyed) to.write(b); }, oneWayMs); });
    from.on("end", () => { setTimeout(() => { if (!to.destroyed) to.end(); }, oneWayMs); });
    from.on("error", () => { setTimeout(() => to.destroy(), oneWayMs); });
    from.on("close", () => { setTimeout(() => to.destroy(), oneWayMs + 5); });
  };
  const server: Server = createServer((client) => {
    const up = connect({ host: "127.0.0.1", port: target });
    for (const s of [client, up]) { socks.add(s); s.on("close", () => socks.delete(s)); s.setNoDelay(true); }
    pipe(client, up);
    pipe(up, client);
  });
  await new Promise<void>((res, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", () => res()); });
  const port = (server.address() as { port: number }).port;
  return {
    port,
    close: () => new Promise<void>((res) => { for (const s of socks) s.destroy(); server.close(() => res()); }),
  };
}
