/**
 * (Stage 7.6e, D398) What the "ssh-http" kind (src/mcp/ssh-http.ts) needs of the SSH side, and its
 * deps for one instance over the SSH feature (src/features/mcp.ts gives them to the manager's attach as the host side).
 * Light on purpose: src/features/mcp.ts imports it at boot (the kind's module loads with the first start).
 */

/** An open way to the target: a unix socket here (the master's forward). */
export type SshWay = { readonly sock: string; readonly closed: boolean; close(): Promise<void> };

/** What the kind needs of the SSH side, for one server's host (bound to the host and to whether a person waits). */
export type SshHttpDeps = {
  /** The host's helper resolves a name: its IP literals (the server checks them). Throws the host's refusal. */
  resolve(name: string): Promise<readonly string[]>;
  /** The helper connects to ip:port once: whether it could (else why), and the host's own interface addresses. */
  reach(ip: string, port: number): Promise<{ reached: boolean; code?: string; addresses: readonly string[] }>;
  /** The master's -O forward to ip:port. */
  forward(ip: string, port: number): Promise<SshWay>;
  /** The instance answered once: from now on a new forward asks no person (a tool call's, not the start's). */
  settled?(): void;
};

/** The parts of the SSH feature (src/features/ssh.ts SshFeature) the deps use. */
export type SshHttpFeature = {
  transport: { forward(hostId: string, ip: string, port: number, o?: { interactive?: boolean }): Promise<SshWay> };
  remote: {
    mcpHost(hostId: string, o?: { interactive?: boolean }): {
      resolve(name: string): Promise<readonly string[]>;
      reach(ip: string, port: number): Promise<{ reached: boolean; code?: string; addresses: readonly string[] }>;
    };
  };
};

/**
 * One instance's deps over the SSH feature: the host's MCP side (the helper) and the master's forward. `person`: a person
 * started the instance — a login question then goes to the UI until the instance first answered (settled).
 */
export function sshHttpDeps(f: SshHttpFeature, hostId: string, person: boolean): SshHttpDeps {
  let interactive = person;
  const mh = () => f.remote.mcpHost(hostId, { interactive });
  // (async throughout: a refusal that comes at once, no such host, rejects as the others do)
  return {
    resolve: async (name) => mh().resolve(name),
    reach: async (ip, port) => mh().reach(ip, port),
    forward: async (ip, port) => f.transport.forward(hostId, ip, port, { interactive }),
    settled: () => { interactive = false; },
  };
}
