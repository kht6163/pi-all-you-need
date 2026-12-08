// A stand-in for a server with an SSH master up (Stage 10.5g, D519; tests/ssh-platform.test.ts): starts its lifeline as
// the server does (src/lifeline.ts, data/run/lifeline, data/run/pgids under <home>), then an SSH transport (the fake ssh)
// whose host's ProxyCommand leaves a child in the master's group (`sleep 6042.<tag>`) and one that left it (a new
// session, `sleep 6041.<tag>`; perl's POSIX::setsid, Stage 10.6e: macOS has no setsid command); connects, prints a
// JSON line and waits to be killed. argv: <home> <tag>.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { lifelineDir, buildLifeline, startLifeline, writeNonces } from "../../src/lifeline.ts";
import { newNonce } from "../../src/mcp/procs.ts";
import { SshHosts } from "../../src/ssh/hosts.ts";
import { createSshTransport } from "../../src/ssh/transport.ts";
import { SSH_PATHS } from "../../src/ssh/types.ts";
import { fakeSsh, sshEnv } from "../helpers/ssh.ts";

const [home, tag] = process.argv.slice(2) as [string, string];
const run = join(home, "data", "run"), dir = lifelineDir(run), pgids = join(run, "pgids");
writeNonces(dir, [newNonce()]);
await buildLifeline(join(dir, "lifeline.js"));
const life = startLifeline({ js: join(dir, "lifeline.js"), dir, pgids, log: () => {} });
const proxy = join(dirname(home), `stand-in-proxy-${tag}`);
writeFileSync(proxy, `#!/bin/sh\n/usr/bin/perl -MPOSIX -e 'POSIX::setsid() or die; exec @ARGV' sleep 6041.${tag} > /dev/null 2>&1 < /dev/null &\nsleep 6042.${tag} &\necho "fake-ssh-forward $1:$2"\nexec cat >/dev/null\n`, { mode: 0o755 });
const f = fakeSsh(dirname(home), { config: `Host devbox\n  HostName 192.0.2.67\n  ProxyCommand ${proxy} %h %p\n` });
const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
hosts.load();
const t = createSshTransport({ home, hosts, enabled: () => true, log: () => {}, env: sshEnv(f), readyMs: 10_000 });
const r = await t.resolve({ dest: "devbox" });
const id = (await hosts.add({ dest: "devbox" }, { approved: r.hash, addedBy: "stand-in" })).id;
const state = (await t.connect(id)).state;
console.log(JSON.stringify({ started: state === "ready", state, lifeline: life.pid }));
setInterval(() => {}, 1 << 30);
