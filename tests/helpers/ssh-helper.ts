// The SSH remote helper's test channels (Stage 3.9d, D163): an SshChannel (src/ssh/types.ts) that runs the remote
// command string locally with /bin/sh -c in a fake remote home, the way a mux channel's sshd would — so the helper
// client and the helper itself are tested without any ssh. Like a real channel, kill() only drops the client's side:
// the remote command sees its stdin end and its output go nowhere (the watchdog's case), it is not signalled. Tests
// that need the real thing over a master use the fake ssh (tests/helpers/ssh.ts) instead.
import type { Subprocess } from "bun";
import type { SshChannel, SshChannelRequest } from "../../src/ssh/types.ts";

export type LocalChannels = {
  open: (req: SshChannelRequest) => Promise<SshChannel>;
  /** every command string opened, in order */
  commands: string[];
  /** every remote process (the outer /bin/sh), for the file's afterAll */
  procs: Subprocess[];
};

/**
 * Channels into `home`: the remote environment HOME, USER, LOGNAME, SHELL (/bin/sh unless `shell`), PATH; `motd`:
 * text the "login shell" prints on stdout before the command (as a .bashrc may); `env`: more remote variables.
 */
export function localChannels(home: string, o: { motd?: string; shell?: string; env?: Record<string, string> } = {}): LocalChannels {
  const commands: string[] = [];
  const procs: Subprocess[] = [];
  const open = async (req: SshChannelRequest): Promise<SshChannel> => {
    commands.push(req.command);
    const script = o.motd !== undefined ? `printf '%s' '${o.motd.replace(/'/g, `'\\''`)}'; ${req.command}` : req.command;
    const env = {
      HOME: home, USER: process.env.USER ?? "user", LOGNAME: process.env.USER ?? "user", SHELL: o.shell ?? "/bin/sh",
      PATH: "/usr/local/bin:/usr/bin:/bin", SSH_CONNECTION: "127.0.0.1 50022 127.0.0.1 22", ...o.env,
    };
    const p = Bun.spawn(["/bin/sh", "-c", script], { cwd: home, env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    procs.push(p);
    let dropped = false;
    let dropOut = () => {};
    const src = (p.stdout as ReadableStream<Uint8Array>).getReader();
    const stdout = new ReadableStream<Uint8Array>({
      start(ctl) { dropOut = () => { try { ctl.close(); } catch {} src.cancel().catch(() => {}); }; },
      async pull(ctl) {
        if (dropped) return;
        const r = await src.read().catch(() => ({ done: true as const, value: undefined }));
        if (dropped) return;
        if (r.done) ctl.close(); else ctl.enqueue(r.value!);
      },
    });
    let resolveExit!: (v: { code: number | null; signal: string | null }) => void;
    const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { resolveExit = r; });
    p.exited.then((code) => resolveExit({ code, signal: null }));
    const stdin = p.stdin as import("bun").FileSink;
    let stdinOpen = true;
    return {
      stdout,
      stderr: p.stderr as ReadableStream<Uint8Array>,
      write: async (bytes) => { if (!stdinOpen) throw new Error("channel closed"); stdin.write(bytes); await stdin.flush(); },
      end: () => { if (stdinOpen) { stdinOpen = false; try { stdin.end(); } catch {} } },
      kill: () => {
        if (dropped) return;
        dropped = true;
        if (stdinOpen) { stdinOpen = false; try { stdin.end(); } catch {} }
        dropOut();
        resolveExit({ code: 255, signal: null }); // ssh's own exit for a killed client's channel
      },
      exited,
    };
  };
  return { open, commands, procs };
}
