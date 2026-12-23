<div align="center">

# Pi All You Need

**A self-hosted web coding agent for one person: durable sessions, any project folder, every tool call in view.**

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

<img src="assets/screenshots/hero.png" alt="piayn in a desktop browser: the sidebar lists sessions of the demo-app project, a running team lead with its members nested under it on top; the open session shows the agent's edit of src/routes/todos.ts expanded into a red/green diff, then a test edit, a bun test run and its answer" width="900">

<sub>A session at work: live tool cards with inline diffs, the session tree in the sidebar, token and context meter in the header.</sub>

</div>

piayn (Pi All You Need) is a small web coding harness that runs on **Bun** and
[@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable). You open it in a browser on your
computer or phone, pick a project folder, and chat with an agent that reads, writes, edits and runs commands there.
Each tool call shows up live as a card. Sessions are stored in SQLite, so they survive a crash or a `kill -9` and pick up
where they left off.

## Features

- **Durable sessions.** The conversation, tool calls and queued messages are stored in SQLite. After a restart, even a
  `kill -9`, a session resumes where it stopped.
- **Live tool cards.** `read` / `write` / `edit` / `bash` calls stream in as they run, with line diffs for edits,
  syntax highlighting, and a Changes view where you can revert one file.
- **Projects on your computer.** Any host folder can be a project, except piayn's own state folder. Each session's
  tools start in that folder and run on this computer as the user piayn runs as, with its home folder, sign-ins and
  network (there is no sandbox: read [Security](#security)). A session can also get its own git worktree, and a branch
  picker switches branches.
- **Many providers.** About 40 built-in pi-ai providers (Anthropic, OpenAI, Google, xAI, OpenRouter, Groq, Mistral,
  DeepSeek, GitHub Copilot, Amazon Bedrock, …), added with an API key or a subscription sign-in (Claude Pro/Max,
  ChatGPT, GitHub Copilot, SuperGrok). **CLIProxyAPI** is supported too: piayn fetches every model it offers.
- **Model picker.** Pick a model and thinking level for each session, set a default for a project or for everything,
  and star favorites. Optional **code mode** lets the model write one short script that calls several tools in a single
  step.
- **Subagents and teams.** The agent can start background helper sessions, or lead a team of named member sessions.
  The sidebar shows the members nested under their lead (teams are optional and off by default).
- **PiP.** A floating assistant window (a bottom sheet on phones) that can look into and steer your other sessions, with
  its own image attachments.
- **Automation and GitHub.** Scheduled and repeating messages, "done when" goals (`/until bun test`), webhooks that turn
  incoming POSTs into messages, **PR watch** (follows a session's GitHub pull requests with a read-only `gh`), **PR
  comments** (the agent proposes a comment and you approve the exact bytes before `gh` posts it), and **Push to GitHub**
  (preview commits, diffstat and warnings in a dialog and push from a server mirror with `git`, never from the agent's
  repository directly). Webhooks, PR watch, PR comments and push are optional and off by default.
- **MCP servers.** Connect stdio MCP servers (commands, or pinned `npm` / PyPI / Docker packages installed and run on
  the host after you approve their exact launch spec in **Settings > MCP**) and remote Streamable HTTP MCP servers,
  globally or per project (optional and off by default).
- **Spend and limits.** Token use by day, model, session and project, estimated cost where prices are known, and token
  limits per session and per day.
- **Workspace tools.** A Files tile, find in session, a launcher (Ctrl+K / ⌘K), slash commands, `!cmd` shell commands,
  file attachments and image paste, and project memory that you approve.
- **Four languages.** The UI is in Korean, English, Japanese and Simplified Chinese, with light, dark and system themes.
- **Works on phones.** A phone layout with a drawer, safe-area padding, and a web app manifest so you can add it to your
  home screen.
- **Secret masking, if you want it.** Off by default. Switch it on in **Settings > Extensions** and known keys (piayn's
  own, the ones in Pi's `~/.pi/agent` files, gh's tokens) and the login token are masked before anything is stored,
  shown or sent to the model, and a tool call, commit or push that contains one is refused.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/team.png" width="100%" alt="A lead session that started two team members (docs-writer, release-check) and a subagent (changelog-scan): the members' answers came back as cards, and the Running column at the right lists the subagent still at work and the members done; the sidebar nests the members under the lead"></td>
    <td width="50%"><img src="assets/screenshots/pip.png" width="100%" alt="The PiP assistant window floating at the right of a session, answering 'What is everyone working on?' with links to the sessions it names"></td>
  </tr>
  <tr>
    <td valign="top"><b>Agent teams and subagents</b>: the lead starts members and subagents, each a real session you can open; the Running column shows who is still at work, and the sidebar nests them under their lead.</td>
    <td valign="top"><b>PiP, the assistant window</b>: ask about all your sessions without leaving the one you are in; its links open those sessions.</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/changes.png" width="100%" alt="The Changes tab at the right showing the uncommitted diff of src/routes/todos.ts with Open file and Revert buttons, and Commit at its foot"></td>
    <td width="50%"><img src="assets/screenshots/files.png" width="100%" alt="The Files tile docked at the right: the demo-app tree with src/routes/todos.ts and tests/todos.test.ts marked M, next to the session"></td>
  </tr>
  <tr>
    <td valign="top"><b>Changes</b>: every uncommitted file the agent touched, with its diff, Open file, Revert and Commit.</td>
    <td valign="top"><b>The Files tile</b> (Alt+E): browse the project beside the conversation, with git marks on changed files.</td>
  </tr>
</table>

<table>
  <tr>
    <td width="62%"><img src="assets/screenshots/providers-light.png" width="100%" alt="Settings > Providers in the light theme: CLIProxyAPI (custom) set up with 5 models, OpenAI-compatible endpoints, then built-in providers with API key buttons and Anthropic's Sign in with Claude Pro/Max"></td>
    <td width="38%"><img src="assets/screenshots/mobile.png" width="100%" alt="Two phone screenshots at 390 px: a session's finished answer with its tool rows and a code block, and the sidebar drawer with the session tree"></td>
  </tr>
  <tr>
    <td valign="top"><b>Settings &gt; Providers</b> (light theme): API keys, subscription sign-in, CLIProxyAPI as a custom provider and OpenAI-compatible endpoints.</td>
    <td valign="top"><b>On a phone</b>: the same app at 390 px, with the session list in a drawer.</td>
  </tr>
</table>

## Requirements

- **Linux** or **macOS** (Apple silicon or Intel), with the same features on both. Windows is not a server: it can be
  an SSH host for remote projects.
- **[Bun](https://bun.sh) 1.4.3** or newer, one Bun such as `/usr/local/bin/bun`: the server runs its helpers on the Bun
  that started it, and a service records that one. piayn has no native modules: SQLite is Bun's `node:sqlite`.
- `/bin/bash`, `ps` (on Linux the procps package) and **git**, for worktrees, branches and the Changes view. On macOS,
  install the Xcode Command Line Tools (`xcode-select --install`): push runs only Apple's git that root owns (the
  Command Line Tools' or Xcode's), never Homebrew's. A project's commands there get Homebrew's `/opt/homebrew/bin` and
  the folders of `/etc/paths`, not your shell's `PATH` ([Linux and macOS](GUIDE.md#linux-and-macos) in the guide).
- Optional: systemd (Linux) or a login on the Mac's screen (launchd) to run piayn as a service,
  [Tailscale](https://tailscale.com) to reach piayn from your other devices, the GitHub CLI `gh` (signed in) for PR
  watch, PR comments and push, a desktop Chromium browser (Chrome, Edge, Arc, … 128 or newer) for design mode's checks,
  and Chrome or Chromium for the browser end-to-end tests.

## Quick start

```bash
bun install -g pi-all-you-need # or from GitHub: bun install -g github:kht6163/pi-all-you-need
piayn serve --host 127.0.0.1 --port 8788      # or --host <your Tailscale IP> (tailscale ip -4)
```

`bun install -g` installs piayn as a global Bun package and puts the `piayn` command in `~/.bun/bin` (when that folder
is not on your `PATH`, add the line bun prints). The npm package and the GitHub address give the same piayn; the
GitHub address alone takes the `main` branch, which can be ahead of the newest release; add `#v<version>` (see
[Releases](https://github.com/kht6163/pi-all-you-need/releases)) to install a release. To work on piayn's own
code, clone it instead ([Development](#development)).

1. **Open** `http://127.0.0.1:8788/`. By default there is no login (`--auth off`). Only loopback and Tailscale
   addresses can connect. Read [Security](#security) before you let other devices reach the port.
2. **Add a provider.** On the first run the UI opens **Settings > Providers**. Pick a provider and press **API key** to
   paste a key, or **Sign in with …** to use a subscription. For CLIProxyAPI, enter its address and key on its card and
   press **Load models**. The first provider you add becomes the default model.
3. **Add a project.** Press **New session**. The folder picker opens. Choose a folder, such as your repository, and the
   session starts there. Its tools start in that folder, but they can reach the rest of the computer too (see
   [Security](#security)).
4. **Chat.** Choose a model with the model chip in the composer, type `/` to see the commands, and press **Esc** twice
   to stop a run.

`serve` runs supervised: a small supervisor process starts the server as its child, starts it again after a crash, and
gives Settings > General a **Restart server** button (use it after an update). Ctrl+C stops both. The button keeps
the environment of the start: if you changed `.env` or the `serve` options, stop with Ctrl+C and run it again. To run
the server in one process instead, add `--no-supervise`.

`piayn --help` lists every command and option (`piayn help serve` shows one command), and `piayn --version` prints the
version, how piayn was installed (`npm`, `github <commit>`, or a checkout's git commit) and Bun's version.

To keep it running (started when you log in, or at boot with linger; restarted after a crash; every process it started
stopped with it), install it as a systemd user service on Linux or a launchd agent on macOS. One command writes the
unit (on macOS `~/Library/LaunchAgents/local.piayn.plist`, its log in `$PIAYN_HOME/logs/service.log`), has the system load
and start it, and waits until the address answers:

```bash
piayn service install --host <your Tailscale IP> --port 8788   # stop a server you started by hand first
piayn service status                                           # also: start, stop, restart, logs -f, uninstall
```

[Running as a systemd user service](GUIDE.md#running-as-a-systemd-user-service) and
[Running as a launchd agent (macOS)](GUIDE.md#running-as-a-launchd-agent-macos) in the guide have the details and how
to undo it. Whether or not it runs as a service, what the server started (commands, background tasks, MCP servers, SSH
connections) ends with it, also when it crashes or is killed, and its next start clears what is left.

**Updating.** When a newer release is out, Settings > General > About shows it and its notes, and its **Update**
button installs it and restarts: with `bun install -g` (npm or GitHub) as in a git checkout
([Updating](GUIDE.md#updating)). By hand, install the release the same way and restart (Settings > General > Restart
server, or `piayn service restart`; the service's unit stays as it is):

```bash
bun install -g pi-all-you-need@latest     # or: bun install -g github:kht6163/pi-all-you-need#v<version>
```

Use these rather than `bun update -g`. **Uninstall**: `piayn service uninstall` (if you installed the
service), then `bun remove -g pi-all-you-need`; piayn's state in `~/.piayn` stays until you delete it. Installed from GitHub
before the package took this name (Stage 11.0a: `<global>/node_modules/piayn`)? Run `bun remove -g piayn && bun install -g pi-all-you-need`
(the **Update** button refuses that install: two packages would share the `piayn` command).

## Configuration

The main options of `serve`, as a flag or an environment variable (a flag wins over the variable, except
`--allowed-host`, which is merged with `PIAYN_ALLOWED_HOSTS`):

| Flag | Environment | What it sets |
|---|---|---|
| `--home DIR` | `PIAYN_HOME` | where piayn keeps all its state (default `~/.piayn`); give it after the command |
| `--host ADDR` / `--port N` | `PIAYN_HOST` / `PIAYN_PORT` | bind address (loopback or Tailscale, or `PIAYN_ALLOW_HOST=<ip>` with `--auth token`) and port (default `127.0.0.1:8788`) |
| `--auth off\|token` | `PIAYN_AUTH` | `off`: no login, address-based access; `token`: a login token from `piayn token` |
| `--model PROVIDER/ID` | `PIAYN_MODEL` | pins one model for every session |
| `--thinking LEVEL` | `PIAYN_THINKING` | default thinking level (`off` … `max`) |
| `--code-mode MODE` | `PIAYN_CODE_MODE` | `off`, `on`, `only` or `auto` for this process |
| `--allowed-host LIST` | `PIAYN_ALLOWED_HOSTS` | extra Host names, e.g. your MagicDNS name (flag and variable are merged) |
| `--no-supervise` | | no supervisor: no restart from Settings > General, none after a crash (supervised is the default) |

All of piayn's state lives under the home folder: sessions, provider sign-ins, settings and logs. The
[guide](GUIDE.md#piayn_home-all-runtime-state) lists every file in it, and [Quick start](GUIDE.md#quick-start)
in the guide covers every option.

## Security

piayn runs an agent that can read, change and run things on your machine, so check who can reach it.

- With the default `--auth off`, the server accepts connections only from loopback and Tailscale addresses. It refuses
  to bind any other address.
- **There is no sandbox.** The agent's tools run on this computer as the user piayn runs as, with that user's home
  folder, files, sign-ins and network. The agent can read and change anything that user can (your other projects,
  `~/.ssh`, piayn's own `$PIAYN_HOME/data/` with provider keys and sign-ins), send it anywhere, and call piayn's own
  API, so it can also switch extensions on, approve an MCP server or confirm a push. The confirmation dialogs keep you
  in the loop; they do not stop an agent that follows bad instructions (a web page, a file, an MCP server's answer).
  What it reads goes to the model, the stored conversation and the logs as it is, keys included; the optional secret
  masking (Settings > Extensions, off by default) hides the exact values of known keys and nothing more. To keep the
  agent away from your own files, run piayn as a separate user.
- The server asks GitHub once a day whether a newer piayn release is out (no credentials; switch it off in Settings >
  General > About, or `PIAYN_UPDATE_SOURCE=off`): see [Network](GUIDE.md#network). Its **Update** button runs git in
  piayn's own checkout (a fast-forward to the release tag, as `git pull` would), or for a `bun install -g` install
  `bun add -g` of the release (npm's only with CI provenance), and anyone who can use piayn can press it: see
  [Updating](GUIDE.md#updating).

> **WARNING:** any peer allowed to reach piayn (with `--auth off`: every allowed loopback / Tailscale peer, no login)
> can run that agent, and so run commands on your machine as the server's user. It can also browse every folder that
> user can read and open **any host folder as a project** (all but piayn's own state). Use `--auth token` whenever
> anyone but you can reach the port.

> **WARNING:** what the agent writes can run later as you: git hooks (`.git/hooks/*`), `.git/config` entries git
> executes (`core.fsmonitor`, `core.pager`, `core.hooksPath`, `core.sshCommand`, aliases, filters), `.envrc` with
> direnv, editor task/launch files, `Makefile` and `package.json` scripts. Before you run git or other tools in a
> project an agent worked in, check `git config --local -l` and `.git/hooks`, or run git as
> `git -c core.fsmonitor=false -c core.hooksPath=/dev/null ...`.

To require a login:

```bash
piayn token                                          # prints a new login token once
piayn serve --auth token --host <your Tailscale IP>  # paste the token in the UI
```

The full security model (request checks, masking, what the agent can reach, uploads) is in the
[guide](GUIDE.md#security-model).

## Documentation

[GUIDE.md](GUIDE.md) is the full reference:

- [Quick start and every option](GUIDE.md#quick-start): help, exit codes, models, thinking, code mode, supervision,
  the systemd and launchd services, Linux and macOS
- [Providers and models](GUIDE.md#providers-and-models): API keys, subscription sign-ins, CLIProxyAPI, importing from Pi
- [PIAYN_HOME](GUIDE.md#piayn_home-all-runtime-state): every file piayn writes
- [Security model](GUIDE.md#security-model): auth modes, request checks, masking, what the agent can reach
- [Web UI](GUIDE.md#web-ui): settings, projects, sessions, shortcuts, attachments, languages
- [Agents, automation and extensions](GUIDE.md#agents-automation-and-extensions): subagents, teams, PiP, PR watch, PR
  comments, push, webhooks, spend, MCP servers
- [HTTP API](GUIDE.md#http): every route, including `GET /api/version`
- [Tests](GUIDE.md#tests)

## Development

The UI is React and TypeScript in `web/`, which the server bundles with Bun when it starts: there is no separate build
step and no CDN. The server is TypeScript run directly by Bun (`bin/piayn.ts`, `src/`). To work on it, run it from a
git clone:

```bash
git clone https://github.com/kht6163/pi-all-you-need.git
cd pi-all-you-need
bun install --frozen-lockfile
bun link                                   # the `piayn` command runs this checkout
piayn serve --host 127.0.0.1 --port 8788   # without bun link: bun bin/piayn.ts serve …
```

`bun link` and `bun install -g pi-all-you-need` use the same place (the global package `pi-all-you-need`): the one you ran last is the
`piayn` command. After `git pull && bun install --frozen-lockfile`, Settings > General > Restart server (or
`piayn service restart`) restarts all of it; on a clean `main` the **Update** button does the fast-forward for you.

```bash
bun run test                        # the whole suite in parallel (PIAYN_TEST_JOBS workers, default 8); no provider calls
bun test tests/<file>.test.ts       # one file; add -t '<name>' for one test
bun test --parallel tests/e2e       # browser end-to-end tests with headless Chrome, four files side by side (skipped without Chrome; CHROME_BIN=…)
bun test tests/e2e -t '<module>:'   # one browser module of tests/e2e.d/
```

Tests use a stub model and temporary homes, so they need no keys and no network. See [Tests](GUIDE.md#tests) in the
guide for what each file covers.

## License

MIT — see [LICENSE](LICENSE). Third-party code and assets are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
