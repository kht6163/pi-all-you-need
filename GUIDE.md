# Pi All You Need (`piayn`)

**The reference guide.** Everything piayn does, with every command, option, file and route. For a short
overview, screenshots and a quick start, see the [README](README.md).

## Contents

- [Overview](#overview)
- [Quick start](#quick-start)
  - [Install and run](#install-and-run)
  - [Linux and macOS](#linux-and-macos)
  - [Help, version, exit codes and signals](#help-version-exit-codes-and-signals)
  - [First run: add a provider](#first-run-add-a-provider)
  - [Projects](#projects)
  - [Keeping an existing Pi models.json](#keeping-an-existing-pi-modelsjson)
  - [Model choice](#model-choice)
  - [Login token and host names](#login-token-and-host-names)
  - [Thinking level](#thinking-level)
  - [Code mode setting](#code-mode-setting)
  - [Running under a supervisor](#running-under-a-supervisor)
  - [Running as a systemd user service](#running-as-a-systemd-user-service)
  - [Running as a launchd agent (macOS)](#running-as-a-launchd-agent-macos)
  - [Updating](#updating)
- [Providers and models](#providers-and-models)
  - [Adding a provider](#adding-a-provider)
  - [Signing in when piayn runs on another machine](#signing-in-when-piayn-runs-on-another-machine)
  - [Expired sign-ins](#expired-sign-ins)
  - [Models](#models)
  - [Code mode hint (`toolMode`)](#code-mode-hint-toolmode)
  - [CLIProxyAPI: GPT, Fast and prices](#cliproxyapi-gpt-fast-and-prices)
  - [Importing Pi's sign-ins](#importing-pis-sign-ins)
- [PIAYN_HOME: all runtime state](#piayn_home-all-runtime-state)
  - [Deleting sessions](#deleting-sessions)
  - [Projects in the meta; downgrade](#projects-in-the-meta-downgrade)
  - [The old default project (Stage 2.1i)](#the-old-default-project-stage-21i)
  - [Pi's config directory and a missing models.json](#pis-config-directory-and-a-missing-modelsjson)
- [Security model](#security-model)
  - [Auth modes](#auth-modes)
  - [Provider page (CLIProxyAPI address and key)](#provider-page-cliproxyapi-address-and-key)
  - [OpenAI-compatible endpoints (what is sent where)](#openai-compatible-endpoints-what-is-sent-where)
  - [Built-in providers and sign-ins](#built-in-providers-and-sign-ins)
  - [Request checks](#request-checks)
  - [Login token (`--auth token`)](#login-token---auth-token)
  - [Uploads](#uploads)
  - [CSRF](#csrf)
  - [Secrets and masking: two levels](#secrets-and-masking-two-levels)
  - [Projects: what the agent can reach](#projects-what-the-agent-can-reach)
  - [The bash tool](#the-bash-tool)
  - [Network](#network)
  - [MCP servers on SSH hosts](#mcp-servers-on-ssh-hosts)
  - [File tools: read / write / edit](#file-tools-read--write--edit)
  - [Crash safety for processes](#crash-safety-for-processes)
  - [Single instance](#single-instance)
  - [Limits: thinking blocks](#limits-thinking-blocks)
  - [Code mode](#code-mode)
- [Web UI](#web-ui)
  - [Slash commands](#slash-commands)
  - [Done when (goals)](#done-when-goals)
  - [Scheduled messages](#scheduled-messages)
  - [Branches](#branches)
  - [Changes: commit and line comments](#changes-commit-and-line-comments)
  - [Settings](#settings)
  - [Model chip](#model-chip)
  - [Language](#language)
  - [Theme](#theme)
  - [Layout](#layout)
  - [Projects in the sidebar](#projects-in-the-sidebar)
  - [New sessions and worktrees](#new-sessions-and-worktrees)
  - [Folder picker](#folder-picker)
  - [Sessions](#sessions)
  - [Launcher](#launcher)
  - [Keyboard shortcuts](#keyboard-shortcuts)
  - [Appearance](#appearance)
  - [Session actions](#session-actions)
  - [Find in session](#find-in-session)
  - [Chat log](#chat-log)
  - [Answers](#answers)
  - [Tool cards](#tool-cards)
  - [Script cards](#script-cards)
  - [Usage meter](#usage-meter)
  - [Answer speed](#answer-speed)
  - [Working state](#working-state)
  - [Attachments](#attachments)
  - [Long pastes and long messages](#long-pastes-and-long-messages)
  - [Busy input](#busy-input)
  - [Adding or translating a language](#adding-or-translating-a-language)
- [Agents, automation and extensions](#agents-automation-and-extensions)
  - [Shell commands (`!cmd`)](#shell-commands-cmd)
  - [Files tile](#files-tile)
  - [Design checks](#design-checks)
  - [Background tasks](#background-tasks)
  - [Subagents and teams](#subagents-and-teams)
  - [PiP](#pip)
  - [PR watch](#pr-watch)
  - [PR comments](#pr-comments)
  - [Push to GitHub](#push-to-github)
  - [Create a pull request](#create-a-pull-request)
  - [Webhooks](#webhooks)
  - [Spend and token limits](#spend-and-token-limits)
  - [Memory](#memory)
  - [MCP servers](#mcp-servers)
- [HTTP](#http)
  - [Static files and caching](#static-files-and-caching)
  - [Server and login](#server-and-login)
  - [Providers, models and settings](#providers-models-and-settings)
  - [Projects and folders](#projects-and-folders)
  - [Extensions, memory, webhooks, spend, PiP and MCP](#extensions-memory-webhooks-spend-pip-and-mcp)
  - [Sessions](#sessions-1)
  - [Not yet](#not-yet)
- [Tests](#tests)
  - [Shared test helpers](#shared-test-helpers)

## Overview

A small web coding harness on **Bun** + [@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable):
a browser chat that streams answers and shows every `read` / `write` / `edit` / `bash` tool call, with sessions that
survive `kill -9` (conversation, tool calls and queued messages live in SQLite and resume on restart).

Pinned: `@earendil-works/pi-durable@1.3.0`, `@earendil-works/pi-ai@1.3.0`, `@earendil-works/chord@1.3.0`. No native modules
(SQLite is `node:sqlite`, which Bun 1.4 provides).

## Quick start

### Install and run

```bash
bun install -g pi-all-you-need                # or: bun install -g github:kht6163/pi-all-you-need
piayn serve --host 127.0.0.1 --port 8788      # or --host <your Tailscale IP> (tailscale ip -4)
piayn --help                                  # every command and option (piayn help serve: one command's)
piayn --version                               # e.g. "piayn 2026.12.10 (npm, bun 1.4.3)"
```

`serve` runs supervised (since Stage 10.9l): a small supervisor process starts the server as its child, so Settings >
General has **서버 다시 시작** and a crashed server comes back (see
[Running under a supervisor](#running-under-a-supervisor)); `--no-supervise` runs the server in the one process.

There are three ways to install piayn (since Stage 10.9s, D550). All three need Bun 1.4.3 or newer: bun does not
enforce `package.json`'s `engines`, so `serve` checks it at start (below 1.4 it stops with exit 1; below 1.4.3 it
warns).

| | Command | Where it is | `piayn --version` | To update |
|---|---|---|---|---|
| npm package | `bun install -g pi-all-you-need` | `$BUN_INSTALL/install/global/node_modules/pi-all-you-need` (`$BUN_INSTALL` is `~/.bun` by default), the command `$BUN_INSTALL/bin/piayn` | `(npm, bun …)` | `bun install -g pi-all-you-need@latest`, then restart |
| From GitHub | `bun install -g github:kht6163/pi-all-you-need#v<version>` (without `#…`: the `main` branch, which can be ahead of the newest release) | the same place; the whole repository (bun applies `package.json`'s `files` to a registry package, not to a git one) | `(github <commit>, bun …)` | `bun install -g github:kht6163/pi-all-you-need#v<version>`, then restart |
| git clone (development) | `git clone https://github.com/kht6163/pi-all-you-need.git`, `bun install --frozen-lockfile`, `bun link` | the checkout; `bun link` links it from the same global place | `(<commit>, bun …)` | Settings > General > About > **업데이트** ([Updating](#updating)), or `git pull && bun install --frozen-lockfile` and a restart |

Restart after an update with Settings > General > **서버 다시 시작** or `piayn service restart`. A service needs no new
unit: the package's path stays the same across versions.

- **How piayn tells which** (`src/install-kind.ts`, no git run): a folder with `.git` is a **checkout**; a folder
  `<G>/node_modules/pi-all-you-need` whose `<G>/package.json` names `pi-all-you-need` among its dependencies is a
  **package** (its spec there says npm, GitHub, or a file / other source; `<G>` ending in `/install/global` is bun's own
  global folder); anything else is an unpacked archive (a **tree**). `pi-all-you-need` is the npm package's name since
  Stage 11.0a (D554: npm refused `piayn` as too like `pify`); the command is still `piayn`. A package at
  `<G>/node_modules/piayn`, the name before (a GitHub install of v2026.12.9-4 or the `main` of then), is told apart:
  **Update** refuses it and names `bun remove -g piayn` then `bun install -g pi-all-you-need`, as the two packages would
  share the `piayn` command. `GET /api/version`'s `install` is `checkout`, `npm`, `github`, `package` (a
  file or another source) or `tree`. Only a checkout shows a git commit (a package inside another repository, such as
  a home folder kept in git, does not show that repository's).
- **Dependencies**: piayn's direct dependencies are exact versions. What they need in turn bun picks when it installs,
  within their ranges: a global install ignores a package's `bun.lock`, `overrides` and `npm-shrinkwrap.json`, so it is
  not exactly the release's `bun.lock`. A package's `serve` checks that the direct dependencies are there at their
  versions and installs nothing itself (only a checkout runs `bun install --frozen-lockfile`, when `bun.lock` changed);
  when one is missing or another version, it stops (exit 1) and names the command that installs piayn again. piayn has
  no install scripts.
- **Holding back newer packages (optional)**: to keep out every package version published after the piayn release you
  install, give bun that release's age in seconds:
  `bun install -g pi-all-you-need@<version> --minimum-release-age=<seconds since that version was published, less a minute>`.
  Bun 1.4.3 takes a number of seconds only (`3d` is ignored without a word) and holds back piayn itself too when it
  is younger than that, so the number has to be smaller than piayn's own age (the release's date is on its GitHub page).
  The versions bun had already put in its global `bun.lock` stay as they are.
- **Not `bun update -g`**: `bun install -g pi-all-you-need` records a range (`^2026.12.9-3`), and a second release on one day is
  `-2`, `-3` …, which semver counts as a prerelease of that day, below `2026.12.9`; `bun update -g` can pick another
  version than the newest release. `bun install -g pi-all-you-need@latest` follows npm's `latest` tag, which every release sets.
- **`bun link` and a package use one place**: `bun link` in a checkout and `bun install -g pi-all-you-need` (or `github:`) both
  put it at `<global>/node_modules/pi-all-you-need`, and the last one replaces the other without asking. To go back to the
  checkout, run `bun link` in it again; to the package, `bun install -g pi-all-you-need`.
- **Do not run two installs at once**: bun's global folder is shared by every global package; run one
  `bun install -g` at a time.
- **Uninstall**: `piayn service uninstall` (if you installed the service), then `bun remove -g pi-all-you-need` (or, for a
  checkout, `bun unlink` in it). `$PIAYN_HOME` (`~/.piayn`) stays until you delete it.

### Linux and macOS

The server runs on **Linux** and, since Stage 10.5, on **macOS** (Apple silicon and Intel), with the same features on
both: every extension switch can be turned on on either. Besides one Bun (1.4.3 or newer: the server, its helpers and its
language servers all run on the Bun that started it, so a service records one, such as `/usr/local/bin/bun`) it needs
only `/bin/bash`, `/bin/sh`, `/usr/bin/env`, `ps` (`/bin/ps` or `/usr/bin/ps`; on Linux the procps package) and git.
Nothing Linux-only is left (no `setpriv`, `setsid`, `/proc` or native calls): what the server knows of its processes it
reads from `ps`. Windows does not run the server; a Windows machine can be an SSH host for remote projects and their MCP
servers.

On macOS:
- **git** is Apple's: install the Xcode Command Line Tools (`xcode-select --install`). Push runs only a git that root
  owns in folders only root can write: the Command Line Tools' (`/Library/Developer/CommandLineTools/usr/bin/git`) or
  Xcode's (only where `/Applications` is not writable by the admin group), never `/usr/bin/git` (the `xcrun` shim) or
  Homebrew's; without one, push says `push_git_missing`.
- **The commands' `PATH`**: a project's commands (bash, `!cmd`, background tasks, goal checks), the file helpers and
  the server's own git get the server's own `PATH` first (its absolute folders only, each once: an empty entry, `.` or
  a relative one is left out), so nvm's `node` or `~/.local/bin` answer as in the terminal that started piayn (a
  service: the shell that ran `piayn service install`). Behind it come the folders a login shell has: Homebrew's
  `/opt/homebrew/bin` and `/opt/homebrew/sbin` when they are there, then the folders of `/etc/paths` and of the files in
  `/etc/paths.d` in name order (an Intel Mac's Homebrew, `/usr/local/bin`, is in `/etc/paths`). On Linux those are
  `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`. The `PATH` is read when the server starts: after
  changing it (a new nvm version), start the server again from that shell, or run `service install` again there.
- **Names ignore case**: macOS' usual volume treats `.Piayn/` as `.piayn/` and `.GIT/` as `.git/`, so piayn does too
  wherever it refuses or hides a path (its own `$PIAYN_HOME`, a project's `.piayn/` and `.git` in Changes, the composer's `@`
  file list and a new worktree's copies); on Linux names keep their case.
- **The service** is a launchd agent instead of a systemd unit (see
  [Running as a launchd agent (macOS)](#running-as-a-launchd-agent-macos)).
- A program macOS hardens hides its environment from `ps`, so the marker piayn puts in its commands' environment is
  not seen there: what such a program leaves behind is found through the process files and the process tree instead
  (see [Crash safety for processes](#crash-safety-for-processes)).

### Help, version, exit codes and signals

`piayn --help` / `piayn help [command]` / `piayn <command> --help` and `piayn --version` / `piayn version` / `-V`
(package.json's version, the git commit of this checkout when there is one or how piayn was installed — `npm`,
`github <commit>` — and Bun's version; also in Settings > General >
**정보** and `GET /api/version`) never create a home directory. A port that is already taken stops `serve` with
"port N on HOST is already in use" and **exit 4**, before anything else starts (exit codes: 1 error, 2 bad option or
`--port` outside 0–65535, 3 the home is in use by another piayn, 4 the port is in use; the supervisor ends with the
server's 2, 3 and 4 instead of starting it again). SIGINT, SIGTERM and **SIGHUP** (the terminal closed) all stop the
server gracefully (exit 0); supervised, Ctrl+C stops the server and then the supervisor, and nothing is left.

### First run: add a provider

Open `http://127.0.0.1:8788/`. With no provider set up the UI opens **settings > providers** (설정 > 프로바이더): pick a
provider and press **API 키** (paste a key) or **…(으)로 로그인** (sign in with a subscription such as Claude Pro/Max,
ChatGPT, GitHub Copilot or SuperGrok; see **Providers and models** below). The first provider you add becomes the
default model. **CLIProxyAPI** is one card on the same page (the custom provider): enter its address (e.g.
`http://127.0.0.1:8317`, with or without `/v1`) and its API key, press **모델 불러오기**, and piayn fetches **every**
model it offers (`GET /v1/models`, plus names, context sizes and reasoning levels from `/v1/models?client_version=pi`
when available). The model chip in the composer picks a model per session or makes one the default; the default applies
to the next message of every session that follows it, without a restart. By default there is **no login**
(`--auth off`); access is limited to loopback and Tailscale addresses (see **Auth modes** below).

### Projects

**Projects** (pi-pocket style). Every session belongs to a project: a host folder its tools start in. There is **no
default project**: add a folder (e.g. `~/code/app`) as a project and start sessions in it (with no project yet,
"새 세션" opens the folder picker and asks you to add one first). Each session's `read` / `write` / `edit` / `bash`
work in that folder **on this computer, as the user the server runs as**: relative paths start there, but nothing keeps
the agent inside it (there is no sandbox; see **Projects: what the agent can reach** under **Security model**).
**Any** folder can be a project (`/`, `$HOME`, `~/.ssh`, another project's subfolder) with one rule (Stage 6.5i):
`$PIAYN_HOME` itself and piayn's own folders in it (`data/` with `credentials.json`, `logs/`, `homes/`, `mcp/`) and
what is inside them are refused (`project_in_piayn_home`: every command, worktree and cleanup of such a project would
run over piayn's sessions and keys), and a folder that holds them (`$HOME`, `/`) is added only after a warning (the
folder picker shows it; press 열기 again). Another folder inside `$PIAYN_HOME` (the old `workspace/`, your own) is a
folder like any other. A project an older version added there is kept, and the server logs a warning about it at
every start. `gh`, push, MCP and **SSH remote projects** (since Stage 6.6a) no longer compare the project list with what
they depend on: a project that holds `$PIAYN_HOME`, `~/.ssh` or the ssh client's folder stops none of them (MCP still
refuses an argument that reaches piayn's own files).
> **WARNING:** the agent has your account's power. It can read and change every file the server user can (your other
> projects, `~/.ssh`, `~/.pi`, piayn's own `$PIAYN_HOME/data/` with provider keys and sign-ins), reach every address
> this computer can, and call piayn's own API (switch extensions on, approve an MCP server, confirm a push).
> Confirmation dialogs keep you in the loop; they do not stop an agent that follows bad instructions. What it
> reads goes to the model, the stored conversation and the logs as it is; the optional secret masking (off by default)
> hides the exact values of known keys, nothing more.
>
> **WARNING:** any peer allowed to reach piayn (with `--auth off`: every allowed loopback / Tailscale peer, no login)
> can run such an agent, browse every folder the server user can read and open **any host folder as a project** (all
> but piayn's own state). Use `--auth token` whenever anyone but you can reach the port.
>
> What the agent writes runs later as you too: git hooks (`.git/hooks/*`), `.git/config` entries git executes
> (`core.fsmonitor`, `core.pager`, `core.hooksPath`, `core.sshCommand`, aliases, filters), `.envrc` with direnv,
> editor task/launch files, `Makefile` and `package.json` scripts. Before running git or tools in a project an agent
> worked in, check `git config --local -l` and `.git/hooks`, or run git as
> `git -c core.fsmonitor=false -c core.hooksPath=/dev/null ...`.

### Keeping an existing Pi models.json

The previous setup still works unchanged: a `models.json` with an env-reference key keeps being used as is (the page
shows it as hand-written and only replaces it when you save there; the old file is kept as `models.json.bak-<time>`):

```bash
export CLIPROXYAPI_API_KEY=...            # must be in the server's environment; never written anywhere by piayn
bun bin/piayn.ts init --import-pi         # creates ~/.piayn (700) and copies Pi's models.json once (600)
```

### Model choice

**Model choice**: `--model PROVIDER/ID` / `PIAYN_MODEL` pin the model for every session (the picker shows it locked).
`anthropic/claude-sonnet-4-5` splits at the first `/` when that part is a provider id; anything else (`foo/bar`, a bare
`claude-haiku-4-5-20251001`) is a CLIProxyAPI model id, since those ids may contain `/`. Without a pin: a session's own
model (picked in the composer) for that session; otherwise the saved default (picked in the composer or on the
CLIProxyAPI card; the first sign-in sets one when none was saved and CLIProxyAPI is not set up); otherwise, while
CLIProxyAPI is set up, `claude-haiku-4-5-20251001` if listed, else its first Anthropic model, else its first model.
Never "the first model of any provider". `GET /api/me` reports the effective default.

### Login token and host names

To require a login token instead of address-based access:

```bash
bun bin/piayn.ts token                    # prints a new login token ONCE (stored only as a SHA-256 hash)
bun bin/piayn.ts serve --auth token --host <your Tailscale IP> --port 8788   # or PIAYN_AUTH=token; paste the token in the UI
```

To open it by its MagicDNS name, allow that Host: `--allowed-host <your-machine>.<your-tailnet>.ts.net` (or
`PIAYN_ALLOWED_HOSTS=name[:port],…`). `bun link` makes the `piayn` command available (`package.json` → `bin.piayn`).

### Thinking level

**Thinking level**: `serve --thinking off|minimal|low|medium|high|xhigh|max` or `PIAYN_THINKING` (precedence: flag >
env > default `off`; any other value exits 2). It is the default level: each model gets the nearest level it supports
(pi-ai `clampThinkingLevel`; e.g. `xhigh` becomes `high` on a model that tops out there). It is sent as pi-ai's
`reasoning` option (`off` sends none), applies to every session that follows the default (an existing session is
switched on its next message) and is shown by `GET /api/me` and the startup log line. A session with its own model
keeps its own level (the thinking row in the model menu). The
thinking guard below can still turn it off for the rest of one tool loop. pi-ai sends a thinking level only for models
declared with `"reasoning": true` in `models.json`; with `--thinking` other than `off` and a model without it, startup
logs a warning (the level would be silently ignored).

### Code mode setting

**Code mode** (pi-coding-agent / OpenCode 2's "code mode"): the model may write one short JavaScript script that calls
several tools (`tools.read/write/edit/bash`) in one step instead of calling them one by one. Set it in **settings > 모델 >
코드 모드** (saved as `codeMode` in `data/provider.json`): `off` (the default: the model calls the tools directly), `on`
(it also gets the `codemode` tool), `only` (it gets `codemode` and the tools scripts cannot call, such as `ask`,
`remember` and `subagent`; scripts call every other tool, the four included) or `auto` (per
model: `only` for a model CLIProxyAPI marks `tool_mode: code_mode_only`, `on` for `code_mode`, else `off`; CLIProxyAPI
marks every one of its models `code_mode_only`, so with CLIProxyAPI `auto` means `only`). `serve --code-mode
off|on|only|auto` or `PIAYN_CODE_MODE` overrides the saved value for this process (precedence: flag > env > saved; any
other value exits 2) and makes the setting read-only. A change applies to each session from its **next message** while
the session is idle (an answer that is running, or a script resumed after a restart, keeps its tools; a message steered
into it does not switch the mode), and restarts the provider's prompt cache for that session (the tool list and the
system prompt change). An older binary drops `codeMode` on its next write of `provider.json` (a downgrade resets it to
off). See **Security model > Code mode**.

### Running under a supervisor

Any Bun 1.4.3 binary or newer runs the server: its file helpers (`src/fs-helper.ts`) and language servers run with the same one
(`process.execPath`). (Until Stage 6.4 the sandbox showed only `/usr`, so the server's Bun had to live there, such as
`/usr/local/bin/bun`.) The Bun processes the server starts for itself (the file helpers, the lifeline, ssh's askpass,
Archify, the Antigravity worker) read no `.env` of the folder they start in (`--no-env-file`; since Stage 7.3f and 7.4g).

**`serve`** runs the server as a child of a small supervisor (`src/supervise.ts`; the child gets the same
arguments and `PIAYN_SUPERVISED=1`). This is the default since Stage 10.9l (D547) for a server you start by hand too
(before, only `serve --supervise` and the services did); `--supervise` is still taken (the service units give it) and
`--no-supervise` runs the server in the one process (both together: exit 2). Bun reads the `.env` files of the folder you start it in once, in the supervisor,
as a plain `serve` reads them; the child gets that environment and reads none itself (since Stage 7.4f:
`--no-env-file`; a `BUN_OPTIONS` only `.env` gave is not applied, as in a plain `serve`), so every start has the same
variables (a change to `.env` counts from the supervisor's next start; as a systemd service, a restart from the app is
one; else stop piayn with Ctrl+C and start it again — at a restart from the app the supervisor logs the names of the
`.env` keys that changed since its start, never their values: `src/env-files.ts`, Stage 10.9u). The child is started again **at once** when it exits 75 (a restart asked for by
`POST /api/restart`, Settings > General > **서버 다시 시작**, or `kill -USR2` of either process) and **after a crash** with a
backoff of 1 s, 2 s, 4 s, … up to 30 s (a run of 60 s or more starts the count again; `PIAYN_SUPERVISE_BACKOFF_MS`
changes the first step, for tests). It stops with the child's code when the child exits 0, exits 2 (bad arguments), 3
(the home is locked by another piayn) or 4 (the port is in use), or fails before its first start completed. Ctrl+C / SIGTERM / SIGHUP go to the
child and the supervisor exits once it has (a second one kills it); a child whose supervisor is gone stops too. Before it
closes, the child tells the supervisor the code it will exit with; a child that has not exited **30 s** later (a close or
an exit that hangs) is killed (SIGKILL) and that code still decides: a restart starts it again, a stop ends supervision
(`PIAYN_SUPERVISE_STOP_MS` changes the 30 s, for tests). With
`--no-supervise` the restart route answers 409 `not_supervised` and the settings card is hidden. `PIAYN_SUPERVISED=1`
counts only together with the supervisor's IPC channel, so the variable left in a shell does not turn restarts on (and
does not keep a `serve` from supervising: only the supervisor's own child never supervises). A server started by hand
reads `.env` this way now as well: once, in the supervisor. As
piayn's systemd service, a restart asked for is the whole service's (below).

### Running as a systemd user service

On Linux with systemd, run piayn as a **user service** (on macOS the same commands make a launchd agent: see
[Running as a launchd agent (macOS)](#running-as-a-launchd-agent-macos)) (Stage 6.4n–6.4p, D350; one command since Stage 6.7, D362–D363;
`src/service.ts`): it starts when you log in (at boot too, with linger below), restarts after a failure, and every
process it started ends with it. One command sets it up and starts it:

```bash
bun link                                                       # once, in the checkout: the `piayn` command
piayn service install --host <your Tailscale IP> --port 8788  # writes the unit, starts it, waits until it answers
piayn service status                                           # systemd's status, and whether the address answers
piayn service logs -f                                          # its log (logs/server.log has it too)
```

`bun link` (once, in the checkout) puts `piayn` in `~/.bun/bin`: a link to this checkout's `bin/piayn.ts`
(`package.json` → `bin.piayn`); without it, write `bun bin/piayn.ts` where these say `piayn`. That file starts with
`#!/usr/bin/env bun`, so `piayn` runs on the first `bun` on your `PATH`, and the unit records that Bun's absolute path:
to have the service run on `/usr/local/bin/bun`, install with `/usr/local/bin/bun bin/piayn.ts service install …`.
Installed as a package (`bun install -g pi-all-you-need`, see [Install and run](#install-and-run)), the `piayn` command is there
already: skip `bun link` (with another Bun: `/usr/local/bin/bun "$(command -v piayn)" service install …`).

`service install [--force] [serve options]` goes to the end, saying each step:

1. The serve options are checked as `serve` checks them (`--host`, `--port`, `--auth`, `--model`, `--thinking`,
   `--code-mode`, `--allowed-host`, `--home` made absolute, `--secure-cookie`; `--supervise` is always there). While
   another piayn holds the home the service would use (a server you run in tmux, say: the service would exit 3), it
   stops before it writes anything: stop that one first (Ctrl+C, until the supervisor and the server have exited).
2. It writes `piayn.service` (644) in `$XDG_CONFIG_HOME/systemd/user` (default `~/.config/systemd/user`):
   `ExecStart=<this Bun> <this checkout>/bin/piayn.ts serve --supervise <serve options>` in this checkout (a package:
   its folder `…/node_modules/pi-all-you-need`, and the unit's `WorkingDirectory` is the serve's home, `$PIAYN_HOME`, because
   every reinstall replaces the package's folder; so that service's Bun reads `$PIAYN_HOME/.env`, a checkout's reads
   the checkout's `.env`), `KillMode=mixed`, `Restart=on-failure` with `RestartSec=5` (not after exit 2, a bad option, or 3, the home in use:
   starting again changes neither), `After=network-online.target`, `StartLimitIntervalSec=0` (a few restarts from the
   app in a row would otherwise reach systemd's 5 starts in 10 s and leave it failed; a unit written before Stage 6.7h
   lacks it: run `service install` again). The unit gets this shell's `PATH` and the `PIAYN_*`
   settings set here, never a key: a key your `models.json` names as `$VAR` goes in with `systemctl --user edit piayn`
   (`[Service]`, `Environment=NAME=value`). A unit piayn wrote is replaced and the lines that changed are shown;
   another file of that name, or a link, only with `--force`.
3. `systemctl --user daemon-reload`, and systemd must then load the unit from that file (when your user manager's
   `XDG_CONFIG_HOME` differs from this shell's, it says so and stops).
4. `systemctl --user enable --now piayn`; when it runs already, `enable` and (only if the unit changed) `restart`.
5. It waits up to 30 s for the address to answer while the home's lock is held (another program on that port does not
   count), then prints the address and the commands below. When it does not come up: why, systemd's status and the last
   30 lines of its log, exit 1; the service stays installed and enabled (fix what the log says, then
   `piayn service restart`).

It does not run `loginctl enable-linger`, which keeps the service running after you log out and starts it at boot: it
says so when lingering is off, and you run it yourself once (a setting of your account in systemd-logind, not of the
service; it may ask for a password).

**Day to day**: `piayn service status`, `piayn service logs [-f] [-n N]` (the last 200 lines, then what comes with
`-f`), `piayn service stop` / `start` / `restart` (start and restart wait for the address as install does; a stopped
service starts again at your next login or boot while it is enabled). They pass `systemctl`'s (or `journalctl`'s) exit
code on; a service that is not installed is exit 1.

**Updating piayn**: `git pull && bun install --frozen-lockfile` in the checkout, then Settings > General >
**서버 다시 시작** or `piayn service restart`. As a service, the app's restart is the whole service's (Stage 6.7e, D363):
the supervisor asks systemd to restart the unit (`systemctl --user --no-block restart piayn`, the one `systemctl` the
server's side ever runs), so a new supervisor and a new Bun start from the unit; Settings says so. If systemd does not
take it (or has not stopped the supervisor 30 s later), the supervisor starts the server again itself, as outside a
service. **Changing the options**: `piayn service install <the options you want>` again. **Undo**:
`piayn service uninstall` (`systemctl --user disable --now piayn`, the unit removed, `systemctl --user daemon-reload`,
and `reset-failed` when it had failed; one piayn did not write only with `--force`), then start piayn by hand as before.

**What the service adds**: every process the server starts is in the unit's cgroup, so all of them end when the unit
stops or its supervisor dies, also the daemons a command started with `setsid`, which the reaper at start-up cannot
reach. When the server exits to be started again, the supervisor stops what it left in the cgroup (SIGTERM, 3 s,
SIGKILL) first, and says so once in the log ("running as the systemd service …"). It does that only as the unit's main
process (`INVOCATION_ID`, `SYSTEMD_EXEC_PID` and its cgroup are checked), never in tmux or a login shell, whose cgroup
holds your own processes. Stopping the unit (`piayn service stop`, a reboot) signals the supervisor only
(`KillMode=mixed`): it stops the server, whose shutdown ends a running command (the agent sees that call as
interrupted, as after a restart from the app), then stops what is left in the cgroup the same way, and systemd kills
anything still there. If the supervisor itself dies (a crash, `kill -9`), systemd SIGKILLs the server and the rest at
once (no graceful shutdown) and starts the unit again 5 s later. A unit written before Stage 6.5l says
`KillMode=control-group`, which signalled every process at once (a command could end with a signal, recorded as its
result): `piayn service install` writes it again. A user manager has no `network-online.target`: a Tailscale address
that is not up yet fails the start (exit 1) and `Restart=` tries again every 5 s.

### Running as a launchd agent (macOS)

On macOS the same `piayn service …` commands (since Stage 10.5i, D516; `src/service-launchd.ts`) run piayn as a launchd
**LaunchAgent** of your account: `piayn service install --host <address> --port 8788` (after `bun link`, as on Linux)
writes `~/Library/LaunchAgents/local.piayn.plist` (644; label `local.piayn`) to run
`<this Bun> <this checkout>/bin/piayn.ts serve --supervise <serve options>`, loads it in your login's domain
(`gui/<uid>`), and waits until the address answers with the home's lock held. Installed as a package, it runs in the
serve's home (`WorkingDirectory` `$PIAYN_HOME`, as on Linux), and an update of the package needs no new plist. `status`, `logs [-f] [-n N]`, `start`,
`stop`, `restart` and `uninstall` work as on Linux; `/bin/launchctl` is the only program they run.

- **When it runs**: from your login on the Mac's screen on (`RunAtLoad`, `LimitLoadToSessionType Aqua`), not at boot
  before a login and not for an ssh login alone: with no screen login, `service install` stops with exit 2 and says so
  (log in on the screen once, or run `piayn serve …` in tmux). `service stop` unloads it, and it loads again at your
  next login; `service uninstall` unloads it and removes the plist.
- **After a failure** launchd starts it again, at least 10 s apart (`KeepAlive` on an unsuccessful exit,
  `ThrottleInterval 10`). launchd cannot leave out exit 2 (a bad option) or 3 (the home in use), as systemd does: those
  are tried again every 10 s too, which `piayn service status` shows (its state, pid and last exit code — or the signal that ended it,
  "last ended by signal Terminated: 15").
- **Its log** is `$PIAYN_HOME/logs/service.log` (600; the server's stdout and stderr): the supervisor cuts it when it
  grows past 10 MiB, keeping its last 1 MiB in `service.log.1`.
- **Its environment** is launchd's with the installing shell's `PATH` and `PIAYN_*` settings, never a key: a key your
  `models.json` names as `$VAR` goes in with `launchctl setenv NAME value` before it starts, or keep the key in
  `~/.pi/agent`.
- **Folders macOS protects**: what launchd starts cannot read `~/Desktop`, `~/Documents`, `~/Downloads` or iCloud
  Drive, and cannot ask: `service install` names the projects that are there. Move them, or give that Bun Full Disk
  Access (System Settings > Privacy & Security).
- **Restarts and cleanup**: Settings > General > Restart server restarts the whole agent (`launchctl kickstart -k`: a
  new supervisor and a new Bun). launchd has no cgroup, so the supervisor ends what a server left behind (its commands,
  MCP servers, SSH connections; see [Crash safety for processes](#crash-safety-for-processes)) before it starts the
  server again and before it exits, and `service stop` and `uninstall` do the same after the unload.

### Updating

The server checks GitHub's releases once a day (see [Network](#network)). When a newer release is out, the settings
button carries a dot and Settings > General > About shows the new version, its release notes and an **업데이트** button
(since Stage 10.9o). After a confirmation the server, in its own checkout only:

1. checks the checkout: a git checkout of its own (not an unpacked archive, not a folder inside another repository), no
   merge, rebase or cherry-pick under way, on `main` (or detached at a release tag), no changed tracked files (untracked
   files are left alone);
2. fetches that one tag from `https://github.com/kht6163/pi-all-you-need.git` (https only, no credentials, no
   redirects, no global or system git config, the checkout's hooks and fsmonitor off, 120 s) and compares its id with
   the one GitHub's API lists for the tag, and the version in its `package.json` with the tag's;
3. fast-forwards `main` to it (`git merge --ff-only`; a checkout detached at a release is detached at the new one) —
   the same commit `git pull` would give, since `main` moves only at releases; `origin/main` is left for your next
   `git fetch` (until then `git status` may say `main` is ahead of it);
4. runs the restart's check: `bun install --frozen-lockfile` when `bun.lock` changed, then whether the new code loads.
   If that fails, the checkout goes back to the commit before (`git reset --keep`) and the server goes on. If going
   back, or installing the old dependencies again, fails too, the card says not to restart and shows what to run in
   piayn's folder first (`git reset --keep <that commit>`, `bun install --frozen-lockfile`). When git stopped halfway
   (a full disk, its 60 s limit) the files are a mix of both versions, and `git stash` (`-u`: untracked files too) comes
   first: your own changes are kept in it (`git stash list`), next to the release's files. A git that was killed leaves
   its lock file (`.git/index.lock`), which makes git refuse these commands: the card says so. Make sure no git runs in
   that folder, then delete the file first; piayn never deletes it. If someone committed on top of the new version
   meanwhile, the card gives no commands;
5. restarts: as a systemd service or launchd agent the whole unit (a new supervisor too); under `serve`'s own
   supervisor only the server (if the release changed the supervisor's code, the card says to stop `serve` with Ctrl+C
   and start it again); with `--no-supervise` nothing restarts — the card says to restart it by hand.

It refuses, with the reason and the commands to run by hand in piayn's folder, when the checkout is on another branch,
has changed files or commits the release does not have, or is a shallow clone that cannot tell (`git fetch
--unshallow origin` first). Without git, or from an unpacked archive, the card shows the release and a link to its
page; download it yourself. The trust is the same as a hand-run `git pull` (release tags are not signed); anyone who
can use piayn's API (an allowed peer with `--auth off`, the agent) can press it, and it only ever moves to the newest
official release. `PIAYN_UPDATE_SOURCE=off` turns the check and the button off. The last update's result is kept in
`data/update.json` (`last`: from which commit to which tag, whether it was rolled back; `depsRestored: false`: the old
dependencies were not). It is written before the files move: when the server dies in the middle (a power cut, a kill),
the card of the next one shows what to run. Once the files were seen as they were before, it is not shown again.

**When the server does not start after that**, there is no card. In a terminal, in piayn's folder:

```bash
ls .git/index.lock                    # is it there, and no git runs in this folder? delete it first
git stash -u                          # your own changes are kept in it too (git stash list)
git reset --keep <the commit before>  # detached at a release: git checkout --detach <the commit before>
bun install --frozen-lockfile
```

then start piayn again. The commit before is `last.from.sha` in `~/.piayn/data/update.json` (`$PIAYN_HOME/data` when you
set it). A `bun install -g` install: `bun install -g --force <spec>` with `last.back` of that file as the spec. Without
`--force`, bun leaves a folder that already names that version as it is, even with files missing.

**Installed with `bun install -g`** ([Install and run](#install-and-run): an npm or GitHub install in bun's global
folder), the button reinstalls piayn at the release instead, with no git of piayn's own:

1. checks the install: in bun's global folder (`$BUN_INSTALL/install/global`, not a project's `node_modules` or
   another global folder), from npm or from this repository on GitHub (not a file, a tarball or a fork), and that the
   server's user can write there (never with sudo);
2. for npm, asks `https://registry.npmjs.org/pi-all-you-need` (no credentials, no redirects, 20 s) whether that version is
   published with a sha512 integrity and **provenance made by this repository's CI** — piayn's releases are published
   by its GitHub Actions with npm's trusted publishing, and npm takes a provenance only from the CI of the repository
   the version names; a version without provenance, or naming another repository (a token used elsewhere), is not
   installed. For GitHub, asks GitHub's API which commit the release's tag is;
3. runs `bun add --global --ignore-scripts --minimum-release-age=<N> pi-all-you-need@<version>` (or
   `github:kht6163/pi-all-you-need#v<version>`) with the server's bun, from an empty folder under
   `$PIAYN_HOME/data/run/update`, with `BUN_INSTALL` set to where piayn is, git's global config off and no tokens
   (10 minutes at most). N is the seconds since the release was published, less a minute: no package (piayn's
   dependencies' dependencies included) published after the release is taken. For GitHub, bun runs no git: it
   downloads the tag's tarball (`api.github.com`, then `codeload.github.com`, without a token);
4. checks that piayn's folder is at the release (the same path: the service's unit stays), that the files bun
   installed are the release's — npm: the integrity bun recorded in `$BUN_INSTALL/install/global/bun.lock` is npm's;
   GitHub: the commit bun recorded is the tag's — and runs the restart's check (piayn's direct packages found, the new
   code loads — nothing installed by piayn itself); if any of that fails, the version before is installed again the
   same way and the server goes on. If that install fails too, or the server died in the middle, the card says not to
   restart and shows the `bun install -g <version before>` to run first (`--force` when bun was cut off among the files);
5. restarts as above.

bun reads, for that `bun add`, your `~/.npmrc` and `~/.bunfig.toml` (a registry; `globalBinDir`, where the `piayn`
link goes) and the `.npmrc` and `bunfig.toml` in `$BUN_INSTALL/install/global` (a registry), not the server's folder's
and not `$XDG_CONFIG_HOME/.bunfig.toml` (a registry set only there is not used by the button, unlike a `bun install -g`
you run yourself). A registry set there is where the packages come from, but piayn's own files must still be npm's.
**With a mirror or another registry**, the button may not work: a mirror that gives other bytes is refused (the
version before is installed again), and one that lists the release later than npm makes the release gate refuse
piayn itself (nothing changes) — run `bun install -g pi-all-you-need@<version>` in a terminal instead. It refuses, with the
command to run in a terminal, for an install outside bun's global folder, from a file or from a fork, or in a folder
the server cannot write. Do not run `bun install -g` yourself while it updates. `last` in `data/update.json` then
holds the specs (`pi-all-you-need@<version>`) instead of commits; it says the install is under way from before bun runs, so a
server that ended in the middle leaves `pending` there (run `bun install -g <back>` to go back; `back` is the spec of the version before).

## Providers and models

piayn uses pi-ai's built-in providers (about 40: Anthropic, OpenAI, Google, xAI, OpenRouter, Groq, Mistral, DeepSeek,
GitHub Copilot, Amazon Bedrock, Google Vertex, Azure OpenAI, Cloudflare, …) next to CLIProxyAPI. The **providers tab** of
settings (the gear button in the sidebar footer) lists them all with a search box: CLIProxyAPI first as a foldable card (its
address + key form, model list and default model, as before), then the providers needing a new sign-in, the configured
ones and the rest by name; `openai-codex` sits in a folded "legacy" group. Each row says where its credential comes
from, never the value:

- **저장된 키 / 구독 로그인** (stored): added on this page or with `piayn import-pi-auth`; kept in
  `data/credentials.json`. Only these have **로그아웃**.
- **환경변수 NAME** (env): a key in the server's environment (e.g. `ANTHROPIC_API_KEY`). piayn cannot remove it: unset the
  variable and restart. After logging out a stored key, an environment key for the same provider is used instead (the
  page says so).
- **서버 로컬 자격증명** (ambient): credentials the SDK finds on the server itself (an AWS profile, Google ADC, …).

### Adding a provider

**API 키** asks for the key (a password field; it goes to the server once and is never shown
again). Some providers ask for more: Azure (resource name or base URL, optional deployment map), Cloudflare (account id,
gateway id), Amazon Bedrock (bearer token, AWS profile or the server's credential chain) and Google Vertex (API key,
ADC or a service-account key file, plus project and location; the key file must be an absolute path to an existing
file, anywhere: there is no location rule, so a key file inside a project folder is readable by that project's tools). Changing any of these means entering the key again. Keys are stored without a
test call; a wrong key shows up on the first message. **…(으)로 로그인** starts a subscription sign-in in a card under
the row: an **로그인 페이지 열기** link, a device code to type on the provider's page, choices (the one marked
"원격 접속에 권장" works from another device), or a box for a code. Closing the card, leaving the page or closing the tab
cancels it. One sign-in runs at a time per server (another tab gets "다른 로그인이 진행 중이에요"); it ends after 10
minutes, or 2 minutes after the page stopped asking for it.

### OpenAI-compatible endpoints

Under the CLIProxyAPI card, **OpenAI 호환 엔드포인트** adds servers that speak the OpenAI API (Ollama, LM Studio, vLLM,
SGLang, a hosted proxy, …): a name, the base URL (the address before `/chat/completions` and `/models`, usually
`…/v1`), an API key or **키 없음**, then **모델 찾기** (the server asks `GET <base URL>/models`) or model ids typed by
hand. Each endpoint becomes a provider `ep-<name>` whose models appear in every model menu (text only, 128K context
unless the list names one; what each model can do and costs: below). The key is kept in `data/endpoint-keys.json` (600) with the address it was saved for and is
never shown again; `models.json` (yours or Pi's) is not touched. A local, LAN or tailnet address is asked about first.
At most 20 endpoints of 500 models each. Under each model **더 보기** (More) says what it can do and costs, and its
folded line says it in short ("이미지 · thinking 5단계 · 33K / 8K · $0.5/$1.5"): **이미지 입력** (images in a message or
`read` go to it), **Thinking** (each of off, minimal, low, medium, high, xhigh, max on or off, with the value sent as
`reasoning_effort`; turning it on picks off to high, each sending its own name, off sending nothing: the model menus then
offer those levels), the **context window** and **longest answer** (an answer limit under 8192 tokens is warned about:
the session's summary is cut there too), and the **price** in $ per million tokens (input, output, cache read, cache
write) or **무료** (Free: no models.dev estimate, so Spend and the limits count it $0). Left empty, a field is as before
(128K, 16K, text only, no thinking, models.dev's estimate when it knows the model).

### Signing in when piayn runs on another machine

**Signing in when piayn runs on another machine** (e.g. over Tailscale): subscription sign-ins redirect the browser to
`http://localhost:<port>/…` on the **server**, which your phone or laptop cannot reach. Pick the option marked
"원격 접속에 권장" (Anthropic's "copy code", ChatGPT's "device code"), or, after signing in, copy the final address-bar
URL (the page that failed to load) or the shown code into the card's box. GitHub Copilot and xAI use device codes only.

### Expired sign-ins

A refresh token the provider refused (revoked, `invalid_grant`, 400/401) marks the row
**다시 로그인 필요** and puts a dot on the plug button; network and TLS errors never do. Checks run at startup, on
**로그인 상태 확인** and when the page is opened more than 10 minutes after the last check. Sending with such a model
answers 409 `needs_sign_in`.

### Models

The **model chip** in the composer opens a menu of every model of the configured providers, grouped by
provider (a search box from 9 models on; arrow keys and Enter work). Picking a model gives **this session** its own
model: the default no longer changes it until you pick **기본값 따르기** (follow default). Sessions created before this
version, and sessions you never picked a model for, follow the default. Under the current model a **추론** row sets the
session's thinking level (only the levels that model supports). **기본 모델로 지정** makes the session's model the
default for every session that follows it. With `--model` the menu is read-only; a session's own pick is kept and comes
back once the server runs without `--model` again.

### Code mode hint (`toolMode`)

CLIProxyAPI's rich model list (`?client_version=pi`) carries `tool_mode`, a hint for the
Codex client. piayn keeps it as `toolMode` in the generated `models.json` (only `code_mode` and `code_mode_only`; other
values are dropped) and shows a **코드** tag on such models in the model menus. It matters only with code mode `auto`;
built-in providers' models have none.

### CLIProxyAPI: GPT, Fast and prices

Besides names, sizes and reasoning levels, CLIProxyAPI's rich list (`?client_version=pi`) gives an answer limit as
`max_output_tokens` or `max_completion_tokens` (the request's `max_tokens`), a window as `max_context_window`, and
reasoning levels and input kinds in any case (piayn lowercases them). A model marked `supports_decisions` answers only
the decisions API: it is left out of the model menus (the save log counts it). Such changes reach `models.json` when
the CLIProxyAPI card's list is fetched again (**다시 불러오기**).

- **Dropped streams are retried**: CLIProxyAPI's passing stream errors (`closed network connection`, `stream
  disconnected before completion: stream closed before response.completed`, `invalid SSE data JSON`) are retried as a
  network error (the shown error then starts with `network error:`); each retry is a new request and counts in usage.
- **A prompt cache per session**: a GPT model's (owner `openai`) Chat Completions request carries `prompt_cache_key` =
  the conversation's id, so the provider keeps that session's cache together; a session title and PiP's summary send
  none.
- **GPT through Responses** (on by default): the pure Codex models (owner `openai` with a non-empty `service_tiers` in
  the rich list; `codex` in the provider page's list) go through the OpenAI Responses API (`<address>/v1/responses`,
  with `session-id` and `x-client-request-id` headers = the conversation's id), so in a tool loop the model gets its
  own (encrypted) reasoning back; a model the list marks `supports_reasoning_effort_updates` may change its thinking
  level within a conversation. The card's **GPT를 Responses로 보내기** switch turns it off (Chat Completions as before;
  `provider.json` `gptResponses: false`) and on again without fetching the list: it rewrites a generated `models.json`
  in place (a hand-written one is yours: its `api` is left as it is) and the next request of a running session goes
  the new way, missing its cache once and without the earlier turns' reasoning. After the upgrade that brought it,
  press **다시 불러오기** once so the list marks the Codex models.
- **Fast and Ultra Fast**: for a model with `service_tiers` (`fast` in `GET /api/models`) the model chip's menu has a
  **속도** (Speed) row under the thinking level: 표준 / Fast / Ultra Fast, for this session only (a subagent, a team
  member, a fork and a resend start at 표준). A run's requests then start with `"service_tier": "priority"` (Fast) or
  `"ultrafast"`; compaction summaries and titles stay standard. It answers sooner and costs more: Spend prices it at
  models.dev's fast price, else pi-ai's multiplier (×2, gpt-5.5 ×2.5); Ultra Fast has no published price and is priced
  as Fast. The price note says `fast`, or `fast est.` / `fast×2 est.` for an estimate; the tier priced is the one asked
  for. The answer's speed gets a **Fast** tag and the overview's model line "· Fast".
- **Prices**: models.dev's prices are also matched through CLIProxyAPI's own price aliases (six model names priced as
  another model).

### Importing Pi's sign-ins

**Importing Pi's sign-ins** (CLI only, never from the web):

```bash
bun bin/piayn.ts import-pi-auth                         # API keys from ~/.pi/agent/auth.json into data/credentials.json
bun bin/piayn.ts import-pi-auth --providers anthropic,openai --include-oauth --force
```

It reads `~/.pi/agent/auth.json` read-only, copies only entries of built-in providers that pass the same checks as the
page (`cliproxyapi` and unknown ids are listed as skipped), keeps entries piayn already has unless `--force`, and prints
provider ids and types only, never values. It refuses to run while the server holds the home (exit 3; stop it first).
Keys that Pi resolves itself are skipped with the reason: a value starting with `!` (`command_reference`, Pi runs it as
a command) or holding `$` (`env_reference`, `$NAME` / `${NAME}`); piayn never runs or expands them. Sign in on the page
instead, or export the variable for the server.
**OAuth entries need `--include-oauth`**: the refresh token is then shared with Pi, and whichever side refreshes first
rotates it, so the other one has to sign in again. Signing in on the page instead avoids that.

## PIAYN_HOME: all runtime state

Precedence: `--home DIR` > `$PIAYN_HOME` > `~/.piayn` (an empty `PIAYN_HOME` counts as unset; an empty `--home` is an
error). The path is normalized at startup (`~` expanded, relative paths resolved, created with mode 700, then
`realpath`). An existing directory you point `--home` at keeps its mode; piayn's own state dirs (`data/`, `data/run/…`,
`logs/`, `homes/`) are always set to 700. Project folders are never chmodded, and piayn creates no `workspace/` folder
(there is no default project; see "The old default project" below).

| Path | What |
|---|---|
| `$PIAYN_HOME/models.json` | model config, same schema as Pi's `models.json`, provider `cliproxyapi`. `apiKey` **must** be an env reference such as `"$CLIPROXYAPI_API_KEY"` or `"@piayn/stored-key"` (the key saved by the provider page; it is only sent to the address it was saved with, even if the file is edited); plaintext keys are refused. `headers` values that look secret (Authorization, `*key*`, `*token*`, … or a value matching a secret pattern) must be `"$ENV"` references too. Written by the provider page (600, atomic) with every fetched model and a `piaynGenerated` marker; extra fields `ownedBy` / `hidden` are for the page only. Override the file with `PIAYN_MODELS_JSON` (the page is then read-only). |
| `$PIAYN_HOME/models.json.bak-<YYYYMMDDHHMMSS>` | a hand-written `models.json`, moved aside the first time the provider page saves over it |
| `$PIAYN_HOME/data/provider-key` | the CLIProxyAPI key entered on the provider page, with the address it belongs to: `{"v":1,"baseUrl","apiKey"}` (600, atomic write). The only file that holds it. Readable by the agent of any project (its tools run as the server's user); no project can be `data/` or inside it (Stage 6.5i) |
| `$PIAYN_HOME/data/provider.json` | provider settings without the key: CLIProxyAPI address, last fetch time and count, the default model `defaultModel: {provider, modelId, thinkingLevel?}` (600). For a CLIProxyAPI default the old `model` string is written too, so an older piayn still reads it |
| `$PIAYN_HOME/data/credentials.json` | built-in provider sign-ins and API keys, in Pi's `auth.json` format (`{providerId: {type: "api_key", key, env?} \| {type: "oauth", access, refresh, expires, …}}`; 600, atomic writes, ≤ 1 MiB). Every value is registered for masking when loaded or written (OAuth refreshes included). A file that does not parse is never overwritten (sign-ins fail with `credentials_corrupt` until you fix or remove it); an entry with a bad shape is skipped and logged by provider id only |
| `$PIAYN_HOME/data/endpoints.json`, `endpoint-keys.json` | the OpenAI-compatible endpoints (`{v: 1, endpoints: [{id, name, baseUrl, net, noKey?, models, createdAt, updatedAt}]}`, 600) and their keys with the origin each was saved for (`{v: 1, keys: {<id>: {origin, apiKey}}}`, 600; the only file that holds them, every key registered for masking when loaded or saved). A file that does not parse is logged and ignored until the next save, which keeps it as `.bad` (next row) |
| `<file>.bad` (`.bad-2`, …) | an `endpoints.json`, `endpoint-keys.json`, `provider.json`, `webhooks.json`, `skill-lock.json`, `memory/<project id>.json` or a session's design list or comments that this piayn could not read whole (broken, or written by a newer version), kept as it was (600) right before the first change replaced it; nothing is saved when it cannot be kept. It holds what the file held, keys and secrets too: delete it once you have what you need. A project's go with its notes, a session's with its designs |
| `$PIAYN_HOME/data/device-id` | a random id (600) some subscription sign-ins (ChatGPT) send as the device id |
| `$PIAYN_HOME/data/piayn.sqlite` (+`-wal`/`-shm`) | all sessions (600), including deleted ones (see "Deleting sessions" below) |
| `$PIAYN_HOME/data/auth.json`, `sessions.json` | SHA-256 of the login token and of browser session cookies (600). Still piayn's login token, not a provider file (provider sign-ins are in `credentials.json`) |
| `$PIAYN_HOME/data/lock/home.db`, `data/piayn.lock` | single-instance lock (since Stage 10.5a: an exclusive SQLite lock on `home.db`, held for the server's life; `piayn.lock` holds `v2 <pid> <start time>` for messages only) |
| `$PIAYN_HOME/data/projects.json` | the project list `{v: 1, projects: [{id, path (realpath), name, color, createdAt, lastUsed, legacy?, defaultModel?}]}` (600, atomic writes). `legacy: "default"` marks the project that took over the old default project's sessions (see below). `defaultModel: {provider, modelId, thinkingLevel?}` is the project's default model (a malformed one is ignored). A file that does not parse is logged once and never overwritten: the server runs with no project and every project change answers 503 `projects_unreadable` until you fix or remove it |
| `$PIAYN_HOME/data/compaction.json` | when a model's context compacts, general and per model (`modelOverrides`); written by hand, optional (see "Usage meter") |
| `$PIAYN_HOME/data/update.json`, `data/update.lock` | the update check (600): the daily check's switch, when the last check worked or failed, the releases it kept (tag, title, plain-text notes, date; at most 20) and the last update's result (`last`); `update.lock` is held while an update runs |
| `$PIAYN_HOME/data/extensions.json`, `prices.json`, `webhooks.json` | global extension switches (`extensions.json`, 600), cached `models.dev` price table (`prices.json`, 600), and webhook definitions with their secrets (`webhooks.json`, 600) |
| `$PIAYN_HOME/data/memory/<project id>.json` | approved project notes and pending proposals for each project (600, dir 700; removed when its project is removed) |
| `$PIAYN_HOME/data/pip.json`, `data/pip/uploads/<PiP id>/` | PiP's session id and persisted rate-limit state (`pip.json`, 600), and images attached in the PiP panel (up to 50 kept, written through the server's file helpers; deleted when PiP is reset) |
| `$PIAYN_HOME/data/pr-comment.json`, `data/push.json`, `data/push/` | repositories the owner has posted PR comments to (`pr-comment.json`, 600), confirmed push targets and pushed branches per project (`push.json`, 600), and per-project × target bare mirrors (`data/push/<project id>/<owner>__<name>.git`) plus temporary bundle/quarantine directories (`data/push/tmp/`, `data/push/home/`) |
| `$PIAYN_HOME/data/mcp.json`, `mcp-secrets.json`, `mcp-state.json`, `$PIAYN_HOME/mcp/` | MCP server definitions and approval hashes (`mcp.json`, 600), write-only secrets and full URLs bound to their origin (`mcp-secrets.json`, 600), expected file SHA-256 digests (`mcp-state.json`, 600), and installed `npm` / PyPI / Docker package pins, caches and tool schemas (`$PIAYN_HOME/mcp/pkgs/`, `mcp/tools.json`, `logs/mcp/<id>.log`) |
| `$PIAYN_HOME/data/run/` | the projects' shell scripts (`sh/<project id>`, one per project, 700) and `entry-host.sh`, the file helper bundle (`fs-helper.js`), pidfiles (`pgids/`: `host/<project id>/` for the projects' commands, `push-*`, `mcp-*`, `ssh-*` and the like for the server's own), the lifeline (`lifeline/`: its bundle, pid, the run markers and its log; see "Crash safety for processes"), `spill/` (700, the tool runtime's temp files; emptied at start), `gh/` (700, empty working directory for host `gh` and `git`), `mcp/` (700, neutral cwd and run records), `ssh/` (SSH remote projects). What the sandbox of an older version left there (`entry.sh`, `fwd.py`, `node-proxy.cjs`, `proxy/`) is no longer used or removed: delete it by hand |
| `$PIAYN_HOME/homes/<project id>/` | until Stage 6.4, the sandbox's `HOME` of each project (mounted at `/run/piayn/home`); no tool uses it now (they get your real `HOME`), and piayn neither reads nor removes them (the cleanup card's button for them went in Stage 7.0d): delete them by hand. `homes/archify-<session id>/` and `homes/design-<session id>/` are the scratch `HOME`s of an Archify finalize and a design check (700), removed with the session |
| `$PIAYN_HOME/logs/server.log`, `logs/service.log` | server log (masked while `secret-masking` is on, 600; rotated at 10 MiB, 2 old files kept: `.1`, `.2`); as a macOS launchd agent also `service.log`, the server's stdout and stderr (600, cut at 10 MiB to its last 1 MiB in `.1`). An older version's `proxy.log` (the sandbox's proxy) is left as it was |
| `<project>/.piayn/worktrees/<session id>/` | a session's own git worktree (a new session of a project whose new sessions start in a new worktree, one made from the **새 워크트리 세션** sheet, a fork or resend with its worktree box: see **New sessions and worktrees** under Web UI; made on branch `piayn/<session id>`, then renamed to the project's branch prefix + the session's number or the name the sheet gave, when either is not that). Removed with "Remove worktree" or when the deleted session leaves the trash (deleted for good; its confirmation says what goes with it: uncommitted changes, env files git ignores); the branch stays. Creating one adds `/.piayn/` to the repository's `.git/info/exclude`. While one is made, a file `.claim-<folder name>` next to it reserves the folder and the branch picked (they share the name; another piayn home's session of the same id takes the next one); a make that does not end in the session (git fails, the server or an SSH host's helper is killed meanwhile) has them removed — only those, the folder only when git says it is that worktree, the branch only when it has no commits of its own and no worktree has it — then or at the next start (an SSH project's once its host is connected) |
| `<project>/.piayn/uploads/<session id>/` | files attached in the Web UI (see "Attachments"; add `.piayn/` to the project's `.gitignore`). Ordinary project files the agent sees and may change; they are kept when removed from a draft and while a deleted session is in the trash, and go when it is deleted for good (unless a fork that is still there, or in the trash, shows them: then with that fork; a folder holding anything but plain files stays). Removing a project from the list keeps them (delete them yourself), deleting it with its sessions removes them. Uploads of the old default project stay in `workspace/uploads/<session id>/` and are still shown |
| `<project>/.piayn/tmp/<session id>/` | a session's temporary files (Stage 12.1v): made (700) at its first command; its commands (bash, a script's bash, `!` commands, background tasks) get `TMPDIR`, `TMP` and `TEMP` = this folder (Stage 12.3g: when its path is longer than 61 characters, 57 on macOS — sockets under it would not fit — a short alias of it instead: a link `$XDG_RUNTIME_DIR/piayn-t/<hash>-<id>` or `/tmp/piayn-<uid>-t/<hash>-<id>` to this folder, in a folder only this account owns with mode 700; the files stay in the project; writes through it are allowed, a link to it opens, it goes with its folder, a dangling one at a start; no safe place for one: no TMPDIR, the server log says why), the system prompt names it, and the agent's write and edit under `/tmp`, `/var/tmp` (macOS: `/private/tmp`, `/var/folders`) outside the project are refused with "Write temporary files under $TMPDIR (…), not /tmp." (read is not). A path the conversation shows opens in the viewer (it is in the project); the Files list and search leave `.piayn/` out. Kept while the session is in the trash and through a restore, removed when it is deleted for good; a start removes, in every project, the folders of sessions neither live nor in the trash that did not change for a day. Settings > Projects > **임시 파일 살펴보기** lists and removes them (see "Cleaning up archived sessions"). A project on an SSH host (Stage 12.3g): the same on the host — the folder made there by piayn's helper, its bash commands, `!` commands and background tasks (Stage 12.3m) get TMPDIR, TMP and TEMP (the alias on the host: its `$XDG_RUNTIME_DIR` or `/tmp/piayn-<uid>-t`; 57 characters on a macOS host), write and edit under the host's `/tmp`, `/var/tmp` (macOS: `/private/tmp`, `/var/folders`) refused, removed when the session is deleted for good (a host that is not connected then: when it is next), the folders of gone sessions swept when a host is first connected after a start; a Windows host: none of this yet |
| `$PIAYN_HOME/workspace/` | only in homes from before Stage 2.1i: the old default project's folder. Never created any more; if sessions still belong to it, it becomes a normal project at startup (below) |

### Deleting sessions

pi-durable 1.3.0 cannot remove a conversation or its entries (its storage records for them are
immutable; only documents can be retired). Deleting a session is therefore a tombstone: `deletedAt` in the session's
`piayn.meta` document. The session disappears from the UI and the API (every route answers 404, it is never listed),
but its transcript stays in `data/piayn.sqlite`. Rows are not removed with SQL behind pi-durable's back (that would
break the id order, fork ancestry and task ownership it relies on). The only purge is deleting `data/piayn.sqlite*`
(all sessions) while the server is stopped. The meta document stays at version 1 and the new fields (`archivedAt`,
`deletedAt`, `titleSet`) are optional: a version bump would make an older piayn throw on every session touched since.
The other side of that choice: an older piayn reading the same home ignores the flags, so archived and deleted
sessions reappear there (and renamed titles may be replaced by the first message).

**The trash** (Stage 9.5g1): a deleted session stays restorable for 7 days (`GET /api/trash`, `POST /api/trash/<id>/restore`;
the sessions its delete took along — subagents, team members in its worktree, a workflow's earlier attempts — come back
with it). What was running in it is stopped at the delete and does not come back: the run and queued messages, its
schedules, held messages, a "!" command, background tasks and their logs, PR watches, webhooks, its Spend limit. Its
worktree folder, uploads, design and Archify folders stay until it is deleted for good: when its 7 days are up (looked
at when the server starts and every hour) or with `POST /api/trash/<id>/purge` (`/api/trash/purge`: all). A record of
each (`piayn.deleted`) is written with the tombstone, so a delete or a finishing cut short by a stop goes on at the next
start. A project deleted with its sessions, PiP's session and a session that failed to be made skip the trash; a deleted
project's sessions already in the trash are deleted for good with it (Stage 13.1e: they could not be restored without it).
In the Web UI (Stage 9.5g3): Settings > Projects > **Trash and database** (or the launcher's "Trash") opens the list —
each session with its project, when it was deleted and the days left, the sessions deleted with it under it,
**Restore** and **Delete for good** (asked first), and **Empty the trash**. Deleting for good removes the worktree folder
with its uncommitted changes, and its branch when that has no commit of its own. A worktree that was not removed is said
in the result and in the session's row, with why (Stage 13.2k; `worktree.left` of `GET /api/trash`, `left` of a purge's
answer): `in_use` (another session works in it, or one in the trash that can still be restored did), `nested` (a worktree inside it has something to lose or could not be
checked), `offline` (the SSH host is not connected), `unread` (the sessions or its git record could not be read), `no_project`
(the project was deleted, or its folder is not there now), `failed`, `project` (the folder was added as a project, or holds
one's: it stays, Stage 13.3a). A worktree that waits for its project's folder or SSH host is looked at again (at a start,
every hour, when the host connects); only a project no longer in the list ends it (Stage 13.3b). A session deleted before the trash existed
shows as not restorable. The same card's database line shows the database's size and free space, how many deleted
sessions' records leave it at the next start, what the last clean-up did (or why it skipped or failed: **Try again**),
the backup kept from before the first clean-up, and **Compact the database** (at the next start; a database over
1 GiB is compacted only this way) — `GET /api/trash/database`, `POST /api/trash/database/compact | retry`.

### Projects in the meta; downgrade

`piayn.meta` has an optional `projectId`; every new session stores it. Version stays
1. An **older piayn** reading a home with projects lists sessions of every project together and runs them all in its
workspace (it ignores the session's cwd); `data/projects.json` and `homes/` are simply unused there.

A version **with the sandbox** (before Stage 6.4) reading a home this version used runs every project in its
bubblewrap sandbox again (it needs `bwrap` and a Bun under `/usr`, and its scratch `homes/<id>`), except the projects
whose sandbox its host mode had turned off and this version has not written `projects.json` since: this version
drops `sandboxOff` on its next write of the file (Stage 7.0d), so those projects come back sandboxed. The
`host-projects` switch stays in `extensions.json` without being listed (as any switch this version does not have).
That version writes the sandbox's files again on its first start, and a project's `homes/<id>` again on first use.

### The old default project (Stage 2.1i)

Earlier versions had a default project (기본 프로젝트) at `$PIAYN_HOME/workspace`
(or `PIAYN_WORKSPACE`), whose sessions stored no `projectId`. There is no default project any more: `PIAYN_WORKSPACE` is
ignored and `--workspace` exits 2. At startup, before the server answers, piayn checks once whether any session (active
or archived) still has no `projectId` (or `"default"`). If so, the old folder becomes a **normal project** with a
regular id, named after its folder (`workspace`) unless you had renamed the default project, and marked `legacy:
"default"` in `projects.json`; those sessions belong to it from then on. Nothing else is rewritten: the session metas
stay as they are and the mark is the mapping, so the change is one atomic write of `projects.json` (a crash before it
changes nothing; a second start finds the mark and does nothing). The folder is the one those sessions recorded as their
working directory (where `PIAYN_WORKSPACE` pointed, else `$PIAYN_HOME/workspace`) while it still exists, else
`$PIAYN_HOME/workspace` (a home that was moved); a folder that is gone still gets its project, listed as unavailable, so the sessions stay visible and can be deleted. If that folder
already is a project, that project is marked instead. With no such session nothing is created. Afterwards it is an
ordinary project (rename, recolor, delete with its sessions). Its tools now run like every project's: on this
computer, with your real `HOME` (from Stage 2.1i to 6.4 the sandbox's `homes/<id>`, before that the folder itself);
dotfiles the agent left in the folder stay as files of the project. A `projects.json` that cannot be read
skips this (logged): those sessions then belong to no project until the file is fixed.

### Pi's config directory and a missing models.json

piayn never reads Pi's config directory at runtime and has no fallback to it. A missing `models.json` is not an error:
the server starts, `GET /api/me` reports `provider.configured: false`, sending answers 409 and the UI opens the provider
page. A broken one (invalid JSON, a plaintext key, an unset `$ENV` variable) still stops the start with its error.
`piayn init --import-pi` is the only place Pi's file is read; it refuses to
overwrite an existing `models.json` unless `--force` is given, and replaces any literal `apiKey` with
`$CLIPROXYAPI_API_KEY` instead of copying it. Header values that look secret are not copied either: each becomes a
`$PIAYN_HDR_<NAME>` reference and the command prints only the variable names you must export. Claude models use `/v1/messages`; all others `/v1/chat/completions`.

## Security model

### Auth modes

**Auth modes** (`serve --auth off|token`, env `PIAYN_AUTH`; precedence flag > env > default `off`; `none` is an
alias of `off`; any other value exits 2). The login-token code is unchanged and used only with `--auth token`.
- **`off` (default): no login.** No login screen, no token (the server starts and works without ever running
  `piayn token`), no cookie, no 429 lockout; `/api/login` and `/api/logout` answer 404 and Bearer headers are ignored.
  Access control is by address instead: the **bind address** must be loopback (`127.0.0.0/8`, `::1`, `localhost`) or
  Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`), and **every request's peer address** (the socket's remote IP,
  never a header) must be loopback or Tailscale too (IPv4-mapped `::ffff:…` spellings count as their IPv4 address),
  otherwise 403 `remote address not allowed`. This stops e.g. a LAN host that routes packets for 100.x through this
  box. Bind refusals exit non-zero with the reason: wildcards (`0.0.0.0`, `::`, …: "binds all interfaces"), private
  LAN (10/8, 172.16/12, 192.168/16), link-local (169.254/16, fe80::/10), unique-local fc00::/7 outside Tailscale's
  /48, IPv4-mapped IPv6, public addresses, and 100.x outside 100.64/10, each naming `--auth token` as the way to
  serve such an address. **Hostnames**: only IP literals and `localhost` are accepted; every other name is refused
  without a DNS lookup, even one that resolves to a Tailscale address (a name can resolve differently later; bind the
  Tailscale IP and add the name with `--allowed-host`). `PIAYN_ALLOW_HOST` cannot open other addresses in this mode.
  **Behind `tailscale serve`, Funnel or a reverse proxy, use `--auth token`** (such a hop connects from loopback, so
  every visitor would pass the peer-address check).
  **Who can reach it with auth off**: Tailscale is the only gate. Any other device on your tailnet, and nodes or
  users a machine was **shared** with (shared-in nodes/users), can open the UI and run the agent (which runs
  commands on this computer as the server's user and can change any file that user can), browse your host folders
  and **add any allowed host folder as a project** if your tailnet ACLs let them reach this port; with a loopback bind
  (127.0.0.1) every other process and user on this box can. Restrict it with Tailscale ACLs, or use `--auth token`.
- **`token`**: exactly the 1.7 behavior described under **Auth** below (login token, cookie, Bearer, lockout), and the
  bind rule: loopback (`127.0.0.0/8`, `::1`, `localhost`) or any Tailscale address (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`), plus one specific extra IP
  named by `PIAYN_ALLOW_HOST=<ip>` (the only way to serve a LAN address). Wildcard addresses (`0.0.0.0`, `::`, `0`,
  `0.0.0`, `0x0`, `*`, …) are refused in both modes, also when `PIAYN_ALLOW_HOST` names one.

An unknown CLI command exits 2 before anything (including the home directory) is created.

### Provider page (CLIProxyAPI address and key)

**Provider page (CLIProxyAPI address and key)**. With `--auth off` **any allowed peer** (a loopback process, any
device that can reach the port over Tailscale) can change the provider address, key and default model, exactly as it
can run the agent. It can never read the key back: no route, SSE state or log line contains it (`GET /api/provider`
only says whether one is stored). Pointing the stored key at another address requires typing the key again (else
**400** `key_required`), so a peer cannot redirect it to a host it controls. **What is sent where**: the key travels
once from the browser to piayn in the POST body (plain HTTP on loopback / Tailscale's WireGuard), is written only to
`data/provider-key` (600), and leaves piayn only as `Authorization: Bearer` to `<address>/v1/models` (the list) and to
inference at that same address. With a hand-written `models.json` (`"$VAR"` key) the address is taken only from that
file (never from an older `provider.json`), so refresh sends the env key only where the file already sends it. The list fetch has one 15 s deadline for both requests, byte caps (1 MiB for `/v1/models`, 8 MiB for the
`?client_version=pi` list, measured at 8 KB and 979 KB), never follows redirects (the key is not re-sent), and never
shows upstream text: errors are fixed messages chosen by code (unreachable, timeout, 401/403, HTTP status, bad JSON,
too large, redirect). Since the server fetches whatever http(s) address a peer gives it, it can be used to probe which
ports answer (only the code comes back, never a body). Large fields (`base_instructions`, …) are dropped before
`models.json` is written. The stored key is registered as a known secret (masked everywhere) at startup and on every
successful save (a typed key the fetch did not accept is not registered); a replaced key stays masked until the server restarts. Keys shorter than 16 characters are accepted but cannot
be masked by exact match (the save answer says so). **Sent with each request** (Stage 10.4r): a GPT model's request
carries the conversation's id (`prompt_cache_key`; with Responses also the `session-id` and `x-client-request-id`
headers), which CLIProxyAPI passes on as `Session-Id`; it is a random id, not a secret, and goes to the same address.
Responses' reasoning items (encrypted by the provider) are stored with the answer and sent back in that tool loop;
one over 256 KB is not kept (only its thinking text stays), and one whose text holds a known secret is dropped, as a
signed thinking block is (see **Limits: thinking blocks**). A dropped stream that is retried is a new request and is
billed again.

### OpenAI-compatible endpoints (what is sent where)

**OpenAI-compatible endpoints** (Stage 4.7q, `src/endpoints.ts`). With `--auth off` any allowed peer can add one, as it
can change the CLIProxyAPI address; the server logs each change with the peer, never a key. The server sends requests
only to a saved endpoint's own origin: `GET <base URL>/models` when **모델 찾기** is pressed, and the model requests of its
models. Every request (both kinds) goes through one fetch that checks the origin, resolves the name (5 s) and requires
every address to be in the class the endpoint was saved with (public, loopback, tailnet, private, as remote MCP:
`src/addresses.ts addressClass`; a link-local / metadata / reserved / mapped address is never allowed, a non-public class only
after the owner confirmed it), refuses piayn's own ports, DevTools, docker and the clouds' service addresses, connects to
exactly the checked IP (no DNS rebinding between the check and the connection), never follows a redirect, sends no
cookies and no proxy, and requires https for a public address. **모델 찾기** has 10 s and 5 MiB; its errors are fixed
codes, never the endpoint's text. The key goes only to the origin it was saved for (another address needs it typed
again: **400** `ep_key_required`), **키 없음** sends no `Authorization` at all, and a key is registered for masking when it
is saved or loaded (a typed key **모델 찾기** saw refused is not). Like the CLIProxyAPI page, the form can be used to
probe which local ports answer (only a code comes back). A model marked as taking images sends the images of a
message or a `read` to that same endpoint (its text goes there already); nothing else is sent anywhere new.

### Built-in providers and sign-ins

With `--auth off` any allowed peer can add keys, start a sign-in, or log a
provider out, exactly as it can run the agent (`--auth token` is recommended whenever other devices can reach the
port). It can never read a credential back: `/api/providers`, `/api/models`, sign-in events, SSE and logs carry
provider ids, names, types and environment variable **names** only; request bodies of the key and answer routes are
never logged; errors are a `code` plus a masked, shortened detail. Answers typed into a sign-in card are cleared from
the page once sent. **Masking** covers three choke points: every credential loaded from or written to
`credentials.json` (keys, OAuth access and refresh tokens, also after each refresh), every environment key pi-ai reads
through piayn (names matching `KEY|TOKEN|SECRET|PASSWORD`, not `…_FILE`/`…_PATH`/`…_URL`), and the API key, secret
headers and secret env values of every outgoing model request (tokens minted per request, e.g. Copilot's). **Not
covered**: tokens an SDK fetches internally (Vertex ADC / service-account access tokens, Bedrock credential-chain or
STS tokens), which piayn never sees; and keys shorter than 16 characters (the sign-in card warns). A typed key is
registered for masking even if it turns out wrong, so a peer can add strings to the mask set (display only).
**Callback ports**: subscription sign-ins listen on the server's `127.0.0.1` (ports 53692, 1455, 1456 or random;
`PI_OAUTH_CALLBACK_HOST` changes the host) while the card is open; the agent's tools run on this computer and can
reach them like any other local process, so a command or another local process could race a callback. One sign-in
at a time, 10 minutes at most, cancelled 2 minutes after the page stops polling, and cancelling frees the port. Provider settings in the server's
environment (e.g. `AZURE_OPENAI_BASE_URL`) are read by pi-ai from `process.env` whatever piayn does; such rows show as
env / ambient without a logout button.

### Request checks

**Request checks (both modes, every request, in this order)**: (0) a missing or empty `Host` header gets **400**
(never a 500). (1) **Host allowlist** (DNS-rebinding guard; static
files, GET, SSE and API alike): the bound `host:port`; with a loopback bind also `localhost`, `127.0.0.1` and
`[::1]` on that port; names from `--allowed-host` / `PIAYN_ALLOWED_HOSTS` (comma-separated, flag and env merged; a
name without a port means the bound port; e.g. the MagicDNS name, which piayn does not detect on its own); hosts of
`PIAYN_ALLOWED_ORIGINS`. Anything else gets **421** `unexpected Host header`. The allowed list is logged at startup.
(2) Auth off only: the peer address rule above (**403**). (3) **Origin**: the allowed origins are `http://` and
`https://` on every allowed host, plus `PIAYN_ALLOWED_ORIGINS`. A request that carries an `Origin` not on that list
gets **403** `origin not allowed` (GET and SSE included); a state-changing request (any method but GET/HEAD/OPTIONS,
so `DELETE` too, and any request with an `Upgrade` header such as a WebSocket handshake) **without** `Origin` gets **403** `origin
required`. There is no Referer fallback and no exception for non-browser clients: **CLI tools and scripts must send
an Origin header for state-changing requests**, e.g. `-H "Origin: http://<host>:<port>"` (with `--auth token` this
applies to Bearer requests too; 1.7 let them omit it).
`--host` values with whitespace or an IPv6 zone (`%eth0`) are refused at startup. (4) **Content-Type**: state-changing `/api/*` requests must be `application/json` (parameters such as
`; charset=utf-8` allowed), otherwise **415** `content-type must be application/json`: an HTML form or a CORS
"simple" request (form-urlencoded, multipart, text/plain) cannot reach the API even with a forged Origin.

### Login token (`--auth token`)

**Auth** (`--auth token` only): every `/api/*` route including SSE needs a session cookie or `Authorization: Bearer <token>` (static files
are public). Comparisons use `crypto.timingSafeEqual` on SHA-256 digests. Login (`POST /api/login`) exchanges the
token for an `HttpOnly; SameSite=Strict` cookie. `Secure` is added when the bound origin is https or with
`--secure-cookie` / `PIAYN_SECURE_COOKIE=1` (default off, because plain-http Tailscale/loopback would then drop the
cookie). Tokens never go in URLs. Failed token checks (login form and Bearer header share the counter): after 5
failures within 60 s from one IP, that IP is locked out until the window ends: every login/Bearer request gets 429
**without the token being compared**, so even the correct token waits (no guessing oracle during lockout; lead's
decision, reversing 1.2). Browser sessions that already hold a valid cookie keep working during the lockout.
`PIAYN_RATE_WINDOW_MS` shortens the window for tests. `piayn token` rotates the token and
takes effect immediately in a running server (it watches `auth.json`): the old token and every browser session stop
working and open SSE streams are closed. SSE streams are also re-validated every 5 s and closed at once on logout.
Every route has its own body cap, checked against the declared `Content-Length` before reading and counted while
reading (so a chunked body without a length cannot get past it): 1 MiB (messages 200 KB, rename/archive/delete 4 KB,
the `DELETE …/queue` routes 1 KB) and 14 MiB of JSON for `POST /api/sessions/:id/uploads` (a 10 MiB file as base64).
Bun's server-wide limit equals the upload cap, so no other route accepts more than before.

### Uploads

**Uploads** (attachments, `src/upload.ts`): stored in the session's project as `.piayn/uploads/<session id>/<name>`
(the project that took over the old default project also still reads its old `uploads/<session id>/<name>`), with an ASCII slug
name (`[A-Za-z0-9][A-Za-z0-9._-]{0,99}`: basename only, no leading dot or dash), written by the file helper
with an exclusive create (`O_CREAT|O_EXCL|O_NOFOLLOW`): an upload never overwrites a file (an existing name gets
`-2`, `-3`, …) and never writes through a symlink; a symlinked `.piayn`, `uploads` or `uploads/<id>` is refused (409
`not_plain`). Limits: 10 MiB per file (the read tool's cap, so the agent can read every upload), 200 files per
session directory (409), 2 uploads in flight server-wide (429), 10 attachments per message. Every file, images and
binaries included, is checked for known secrets (as lossy UTF-8, so ASCII inside binaries counts): a file holding
one is **refused** (400 `secret`), not masked, because masking would silently corrupt it and piayn never writes known
secrets into the project; a file the token scan cannot cover is refused too (400 `unscannable`, fail closed). The
scan runs once per upload (one pass of the bounded login-token hash scan, not two). The same holds for **names**: a
slug that holds a known secret or that display masking would change (it looks like a key, e.g. `sk-ant-…`) is
stored as `file.<ext>` (`file` when the extension itself is unsafe), and the display name then falls back to that
stored name, so no secret is ever a project file name, a response field or a thumbnail URL. A message that
references a stored name holding a secret (a file the agent created) is refused (400 `secret`).
Images are recognized by their magic number only (PNG, JPEG, GIF, WebP; never SVG) and stored with the extension
their bytes say (`x.txt` holding a PNG becomes `x.png`). They are sniffed again on every thumbnail request and on
send (the agent may have replaced the file), and checked for known secrets again on both (a thumbnail holding one
is a 404, logged with lengths only), and served with the sniffed type, `nosniff`,
`Cross-Origin-Resource-Policy: same-origin`, `no-store`, and refused (403) when `Sec-Fetch-Site` says another site.
Images go to the **model** only when it declares image input (models.json `"input": ["text", "image"]`; the stub
does), prepared by pi-durable's Photon processor in a worker thread (at most 2000 px per side, 2 MiB of base64, 4
per message, or the model's `inputLimits.images` when lower). The agent's `read` of an image goes through the same
processor on the server (`src/read-images.ts`): a larger one is resized (with a note of the original size and the
coordinate scale), a BMP becomes a PNG; an image whose header claims over 64 megapixels is refused before it is
decoded, one at a time, 30 s each, 2 MiB of base64. Since Stage 10.4h every tool result's images (an MCP server's,
a code mode script's, `read`'s) are fitted to the model's limits the same way before they are
stored and masked: a larger one is resized with a note such as `<harness>[info] Resized … Multiply coordinates by
1.50…</harness>`, one that cannot be decoded (broken, over 64 megapixels, too slow) is left out with a note why. These
are decoded by a processor of their own, apart from `read`'s: at most 2 images of results at once in the server, one
result's images 30 s in all (the rest are left out with a note), and after an image that took over 30 s the same
conversation's next images are left out for 30 s (other conversations are not held up); Stop may wait for the image
being decoded. Attached images are then stored in SQLite with the message (and
in the `pi.inbox` document while a steered or queued message waits) and resent on every turn. **EXIF / location
metadata is NOT removed** when an image passes through unchanged (only resized, rotated or converted images are
re-encoded); the project copy is always the original file. The UI state and SSE carry only references (name,
size, type), never file contents or base64. Logs record paths and sizes only.

### CSRF

**CSRF**: see **Request checks** above (Origin required on every state-changing request, JSON only); the cookie is
also `SameSite=Strict`.

### Secrets and masking: two levels

**Masking is a switch, off by default** (Settings > Extensions > Secret masking, `secret-masking`, Stage 13.0g).
**Wherever this guide says that something is masked, or refused for a secret in it, that holds while the switch is on.**

- **Off**: text is shown, stored, logged and sent to the model as it is, keys and tokens included, so a one-time token
  in a tool's or an MCP server's result can be used. Nothing is refused or asked about for a secret in it: tool calls,
  scripts, `!cmd`, goals, attachments, tags, commits, pushes, pull request texts and branch names. Streams are not held
  back. The server does not open `~/.pi/agent`, does not ask gh for its token and does not scan for the login token.
  An MCP server's own "Mask secret-looking text in results" does nothing and is not shown. Texts are still cut to
  their limits (1 MiB of one string in the UI and logs). A commit or push is not read for secrets, so the limits of that
  check (a commit's change over 32 MiB, a pushed object over 10 MiB, 64 MiB in all) refuse nothing; Git LFS, objects
  that do not pass git's checks and a push over 256 MiB are refused either way.
- **On**: everything below.
- **It applies at once, without a restart**: open sessions are shown again (the transcript, the goal, scheduled messages,
  background tasks, a running `!cmd`, linked sessions), with the session list and the running board; an answer or a
  command under way follows from its next piece of output, the next tool call and result on; a web page read before is
  read again, and a push previewed while it was off is previewed again. Earlier messages you had loaded are dropped, in
  a session preview too: **Load earlier messages** asks for them again, and what you were reading stays in its place (an
  earlier message being read gives way to the first message still shown). An output or a call's arguments opened whole
  with **Show full output** go back to the short text; press it again for the whole. The notes and PR comments proposed
  in the conversation's cards are asked for again. The prompt files of an SSH host that cannot be reached now are used
  as last read, masked as the switch is now. What was stored stays as it was stored: a value
  replaced by `[REDACTED]` does not come back when the switch is turned off, and one stored while it was off is hidden on
  the screen after it is turned on (when it is known or has a key's shape) but stays in the database and in what the
  model gets. MCP tool definitions kept from before follow when the server lists its tools again.
  Not until it is opened or loaded again: what the page asked for by itself (an open file, diff, preview, search result,
  dialog or settings tab), and a tab that was asleep or offline at that moment (its earlier messages: open the session
  again or reload the page). Turned off, error lines and MCP, language server and sign-in logs the server keeps in
  memory stay masked until they are made again.
- **After an update from a version that always masked**, conversations from then show what only the screen hid: text
  shaped like a key (`sk-…`, `ghp_…`, a Bearer credential, a JWT, a password in an address) was stored as it was.
- **The same either way** (not masking): no settings page or route gives a stored key back; an MCP server's plain
  environment value or argument that looks like a secret is refused when it is saved, an import puts such a value in a
  secret field, and a literal credential in a `models.json` header is refused; what is sent to Antigravity (`agy`) is
  checked for the shapes of keys; fences and control characters in outside text are cleaned.

With the switch on: the CLIProxyAPI key stays in the server process. Known values: the API key,
every `$ENV`-referenced header value, registered secrets, the login token, and the secrets of Pi's own files: every
`*.json` directly in `~/.pi/agent` (or `$PI_CODING_AGENT_DIR`: `auth.json`'s keys and OAuth tokens, `models.json`,
`mcp.json`, `mcp-auth.json`, an extension's file such as `cliproxyapi.json`), read when the server starts and again
whenever one changes, so an agent that reads them gets `[REDACTED]` (values found by their JSON key's name; never
logged: the log names the file and counts), and gh's tokens: one stored in plain text in gh's `hosts.yml`, and the
one gh keeps in the keyring for each account `hosts.yml` lists, which the server reads with the host's gh
(`gh auth token --hostname H [--user U] --no-refresh`, a local read; when it starts, when `hosts.yml` changes and
every 5 minutes while gh answers). **With `--auth off`** the login-token
hash scan below runs only if a token is stored (`data/auth.json`, e.g. from an earlier `--auth token` setup or a
`piayn token` run while the server runs, picked up within 1 s): such a token is still masked and refused exactly as
in token mode (it would log in once token mode is turned back on). Without a stored token there is nothing to
compare against, so the sliding-window scan, its budget and its fail-closed `[UNSCANNED]` / HTTP 400 paths are
skipped. A corrupt `auth.json` is only a warning with auth off. All other masking (known secrets, display patterns)
is the same in both modes. The server stores only the token's
SHA-256, so every base64url run of 43+ characters is scanned with a 43-character sliding window and each window is
hashed and compared with it: the token is masked/refused even if this process never saw it (after a restart, with
cookie-only sessions) and even when glued to other base64url characters (`abc<token>def`). Only an exact hash match
masks, so nothing else can be hit (0 false positives over a 20 MiB random base64url corpus, ~5 M hashes). A token
found once is then kept in memory as an exact known value. Cost bound (`src/mask.ts`): only windows whose last
character can end a token are hashed (the token's last character carries 4 bits: 1/4 of random text). Runs of **any
length** are scanned; the only limit is `TOKEN_SCAN_BUDGET` = 1.5 M hashes per masking call (≈ 6 MiB of dense random
base64url; tool outputs are far smaller). Measured on this box: ~18 MiB/s on dense random base64url, a 10 MiB worst
case (all windows hashed) stops at the budget after ≈ 0.35–0.4 s, a 50 KB single run ~3 ms (~11 ms when every window is hashed).
**Fail closed when the budget runs out** (logged in `logs/server.log` with lengths and offset only, at most one
line per second): the display *and* the execution/storage path replace the base64url run where scanning stopped and
every later run of 43+ characters with `[UNSCANNED]`; the tool-call secret check answers "contains a secret" (the
call is refused); a user message that cannot be fully scanned is **rejected** with HTTP 400 instead of being stored
(practically unreachable: messages are capped at 200 KB, far below the budget). Other cases: streamed bash output
with no whitespace for 64 KB is released except a held-back tail (≥ 42 characters, moved back before any token or
known secret it would split; that check hashes only the 84 characters around the cut, so the streamed text is
hashed once, by the masking scan itself), so a token prefix is never emitted; display masking handles at most 1 MiB per string
(the cut moves back so it never splits a base64url run or an occurrence of a known secret; the rest is shown as
`[... N more characters not shown]`). When the `read` tool cuts a line longer than 50 KB mid-line, the base64url
run ending at the cut loses its last (up to) 42 characters to `[CUT-REDACTED]`, since they may be the start of a
token whose rest was cut off; a tail that is the start of a known secret (any characters) is replaced too. The
tool's hint `sed -n 'Np' file | tail -c +M` is moved back by the masked bytes, so continuing from it shows them again
(the note says so). The masking path re-checks `auth.json` at most once per second (the server also watches it, so
a rotation applies at once). A corrupt `auth.json` (invalid JSON, no valid `tokenSha256`) keeps the previous token
active and logs one warning per version of the file (never its content); at startup it is refused with its own
message (not "no login token yet"); `piayn token` writes a new one.
**Limits**: a token split across lines or pieces is not recognized (unless this process already knows it); the
*rest* of a cut line, read separately (e.g. the suggested `sed … | tail -c +M`), starts with the token's remaining
characters, which no hash can recognize; at most 1 MiB of one string is shown in the UI/logs. **Minimum length 16**: exact-value masking and refusal apply only to known values of at least 16
characters (shorter ones would match ordinary text); a shorter `$ENV` header value or key is not masked, and startup
logs a warning naming where it came from (never the value).
- **Execution level / storage** (`maskExec`): **only those exact known values** are replaced. Applied before
  anything is persisted to SQLite and to everything the model sees or tools execute: user messages (before
  `submit`), model output (a wrapper around the pi-ai `Models` object masks each streamed partial, the final message,
  errors and compaction summaries; pi-durable stores only those), tool-call arguments, every tool result incl.
  `read` (an `afterTool` hook) and streamed bash output. No patterns and no heuristics, so code and fixtures survive
  write/read/edit/bash byte-for-byte: `sk-folding-cube` CSS classes, `--sk-spinner-color`, an `sk-video-processing`
  package name, the jwt.io sample JWT, a test `-----BEGIN PRIVATE KEY-----` fixture, `AKIAIOSFODNN7EXAMPLE`,
  `ghp_xxxx…`, `const token = getToken();`, `password = input()`, `` Authorization: Bearer ${t} ``,
  `apiKey: process.env.OPENAI_API_KEY,`, `export GITHUB_TOKEN=$GH_TOKEN`; bash commands are never rewritten.
- **Tool calls carrying a known secret are refused.** If the model puts an exact known secret into tool arguments
  (write/edit content, `oldText`/`newText`, a bash command), the stored call has it masked and the call is **not
  executed**: the model gets `Tool call blocked: refused: arguments contain a secret value`, and `logs/server.log`
  records the tool name, session and reason (never the value). Nothing is silently written as `[REDACTED]`. The
  check walks every string inside the arguments (not their JSON text), so a secret containing `"` or `\` is caught.
  Limitation: only the literal value is recognized; a bash command that assembles the secret from pieces (quote
  splitting, concatenation, `base64 -d`, reading it from a file) cannot be detected.
- **Display level** (`maskAll`): exact values + vendor-prefix patterns (`sk-…`, `sk-ant-…`, `ghp_…`,
  `github_pat_…`, `xox…`, `AKIA…`, `AIza…`, `glpat-…`, JWTs) + `Bearer`/`Basic` credentials + secrets in URLs
  (`scheme://user:password@host`, `?token=`/`key=`/`password=`… query parameters). Vendor patterns match real key
  shapes only (2.0c), so package and identifier names stay visible: `sk-ant-` needs `sk-ant-<kind><2 digits>-<20+>`;
  `sk-…` (also `sk-proj-`/`sk-svcacct-`/`sk-admin-`) and `github_pat_…` need a 20+ letters-and-digits run containing
  a digit (or 40+ characters mixing upper case, lower case and digits); `xox…-` needs a 6+ digit id or such a run.
  So `npm i sk-slider-component-for-react-native`, `pip install sk-learn-utils-extra-tools`,
  `sk-ant-design-system-icons-pack`, `xoxb-my-slack-bot-name-here`, `github_pat_token_expiry_warning_message_text`
  and an `sk-ant-xxxx…` placeholder are shown. `ghp_`/`gho_`…, `AKIA`, `AIza` and `glpat-` are unchanged (fixed
  prefixes that do not occur in words). Limit: an `sk-` key whose payload has no digit at all is not recognized
  by the pattern (exact known secrets are always masked). There is **no key=value
  guessing** (removed in 2.0a): `credentials: "same-origin"`, `password = hunter2-like-value` or
  `OPENAI_API_KEY=abc123` are shown as they are unless the value itself is vendor-shaped or a known secret.
  Used for the browser state/SSE, session titles and logs (patterns also match right after a `\n`-style escape, as
  in file content shown inside a JSON tool call). Every display regex is linear (a regression test runs each one and `maskAll` on
  194 worst-case 1 MiB inputs, e.g. `eyJ-` repeated: each < 1 s, measured ≤ 20 ms per regex and ≤ 100 ms for
  `maskAll`). So a JWT is recognized only where a token starts (text
  start, after whitespace, `=`, `:`, a quote, a `\n` escape…). **Limit**: a JWT glued right after a base64url character, e.g.
  `x-eyJ…` or `id_eyJ…` (one run), is not recognized on the display level.
  **PEM private keys are not masked** (removed in 1.9, user's decision): a `-----BEGIN … PRIVATE KEY-----` block,
  an orphan body or a header-less base64 run is shown, stored and streamed as it is, like any other file content
  (unless it contains an exact known secret). The 1 MiB display cut only keeps base64url runs (a possible login
  token) and known-secret occurrences whole. Live texts (an answer still streaming, a running tool's output) get the
  same `maskAll` as finished ones, so live and final agree.
  **Streaming**: the production streams (`StreamMasker` for bash output, `StreamingPrefix` for model text) run at
  the execution level (`maskExec`) and hold back only what a known secret or the login token needs (below). Bash
  output with no whitespace for `STREAM_HOLD_MAX` = 64 KiB is released except a short tail (see the token section
  above), so a stream holds at most 64 KiB + one chunk and output keeps flowing (256 MiB of key-like lines with no
  END: held ≤ ~200 characters, RSS flat, ~0.5 s; 64 MiB without whitespace: held ≤ 64 KiB, first output after
  128 KiB). 1 MiB of prose in 64-character steps: ~30 ms through `StreamingPrefix` (told each delta), ~30-50 ms through `StreamMasker`.
- Streamed text and thinking hold back up to the last 128 characters (cut at whitespace) until more arrives or the
  stream ends, so a known secret split across chunks is still caught. The hold-back is at least the longest known
  secret minus one, and the cut never falls inside a known secret, so secrets that contain whitespace (a `Bearer …`
  header value from `"$VAR"`, a passphrase) are never released in pieces (live partials and live bash output alike). Each streamed block is masked incrementally
  (only the newly released part; 1 MiB in 4 KB steps: ~3 ms instead of ~200 ms). Streaming partials carry **no tool-call
  arguments** (an empty object until the call is complete; partial JSON could hold a secret's prefix); the completed
  call and the final message are exact-masked. A command's output is never written to a file (no spill): the model
  gets the last 400 lines / 16 KB and a notice of what was dropped; what an older version left in `data/run/spill/`
  is deleted when the server starts.
- **Tradeoff**: the server's own secrets never reach SQLite/WAL, the UI or logs. Anything else that merely looks
  like a credential (a vendor-shaped key in a file the agent reads, `db_password = hunter2xyz`, a JWT) **is stored
  in SQLite and sent to the model as is**; the UI and logs hide the vendor-shaped ones (`db_password = hunter2xyz`
  is shown too: no name-based guessing) (private keys are not hidden
  anywhere since 1.9). Correct code and working edits were chosen over
  pattern-guessing on the execution path. Keep real third-party credentials where the agent cannot read them (it
  can read every file of the server's user: run piayn as a user of its own for that), or register them as known
  secrets. Masking is not a boundary: it hides exact values, and an agent that transforms one gets it unmasked.
- **The file viewer's Download is not masked** (Stage 5.0p): it saves a file's bytes as they are, a `.env` with its
  values too, the same access as opening the session's folder. The viewer's text, inline images (`/raw`, refused when
  they hold a known secret) and HTML previews stay masked.

### Projects: what the agent can reach

**Projects** (`src/projects.ts`). A project is **any host folder** the server user can read and enter, with **one
rule** (Stage 6.5i, D354): piayn's own state is never a project. `$PIAYN_HOME` itself and its `data/`, `logs/`,
`homes/`, `mcp/` (and `models.json`), or anything inside them, also through a link, are refused (400
`project_in_piayn_home`): every command, worktree and cleanup of such a project would run over piayn's sessions, keys
and run files. A folder that holds them (`$HOME` when piayn lives in `~/.piayn`, `/`) is added only after a warning
(409 `project_holds_piayn_home` until the request says `holdsHome: true`; the folder picker shows the warning at the
first 열기 and adds the folder at the second; the server logs it with the peer). Any other folder is accepted (user's
decision): credential folders (`~/.ssh`, `~/.gnupg`, `~/.aws`, ...), system and runtime folders (`/usr`, `/tmp`,
`/proc`, ...), another folder inside `$PIAYN_HOME` (the old `workspace/`, one of yours), a folder inside or containing
another project. A project an older version added against the rule is kept and works; the start logs a warning line
for it. Only validity is checked, on the `realpath` (symlinks resolved first): an
absolute path that exists, is a directory, and is readable and searchable (`path_no_access` otherwise); one project per
realpath (`project_exists`). **Write access is not required**: a read-only folder becomes a project whose writes fail;
the folder picker marks it read-only (the `writable` flag of `GET /api/fs`) but still opens it. The folder picker
(`GET /api/fs`, `POST /api/fs/mkdir`) lists and creates folders anywhere the server user can (still at most 1000
entries / 2 s per listing, small bodies, the Origin and Content-Type checks). Each session is bound to one project at
creation and its tools start in that folder (its worktree if it has one).

**There is no sandbox** (since Stage 6.4, D348 / D351: bubblewrap and its network proxy are gone). The tools of a local
project run **on this computer, as the user the server runs as** (`src/project-runner.ts`, `src/host-shell.ts`):
bash, the file tools (any path: relative ones against the session's folder, `~` your real `HOME`), background tasks,
`!cmd`, goal checks, language servers and piayn's own git calls in the project's folders. piayn's own git (the Changes
view, the Files tile, branches, worktrees, the delete confirmation) runs with `core.fsmonitor=false`,
`core.hooksPath=/dev/null`, no system or global git config (`~/.gitconfig`, `~/.config/git/config`) and no lazy fetch,
so no hook, filter or merge driver runs when piayn looks; the agent's own git keeps your config. The commands'
environment is built, not inherited: `PATH`, your real `HOME`, `LANG`, `TERM`, `TZ`, `USER` / `LOGNAME` and, when set,
`XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS` and `SSH_AUTH_SOCK` (so git, `gh` and ssh use your sign-ins); none of the
server's other variables (provider keys, `PIAYN_*`). The network is this computer's: loopback, the LAN and your tailnet
included, no proxy (see **Network** below). `umask` is 022 (files the agent writes are 644, folders 755), although the
server itself runs with 077. A project on an SSH host runs its tools there, as the account you connect with: your
bash, `!` commands and goal checks get that account's login environment as it is, while piayn's own git, scripts and
language servers there get only the absolute entries of its `PATH` and of the loader's library lists
(`LD_LIBRARY_PATH` and the like), git's `GIT_EXEC_PATH`, `GIT_CONFIG_GLOBAL` and `XDG_CONFIG_HOME` only when absolute,
and no `BASH_ENV` (since Stage 7.1m), so a repository's own `git-lfs`, `tar` or library is not found through an
empty, `.` or relative entry when piayn looks (a program only such an entry reaches is not found by them). The same
goes for what the language servers' Node, Bun and Python (and the C library under them) read there (since Stage
7.4e): `NODE_PATH`, `PYTHONPATH`, `GCONV_PATH`, `LOCPATH` and `SSL_CERT_DIR` keep their absolute entries; `HOME`, the
`XDG_*_HOME` folders, `PYTHONHOME`, `PYTHONUSERBASE`, `PYTHONPYCACHEPREFIX`, `NODE_COMPILE_CACHE`,
`NODE_EXTRA_CA_CERTS`, `OPENSSL_CONF`, `OPENSSL_MODULES`, `OPENSSL_ENGINES`, `SSL_CERT_FILE` and
`BUN_RUNTIME_TRANSPILER_CACHE_PATH` stay only when absolute; and `NODE_OPTIONS` keeps only the options on a short
list (since Stage 7.4h; the heap sizes alone before): `--import` and `--experimental-loader` (`--loader`) with an
absolute path (none with a blank, a quote, a backslash or a `..` in it, none under `/proc` or `/dev`),
`--use-openssl-ca`, `--use-bundled-ca`, `--use-system-ca`, `--openssl-legacy-provider`, `--use-env-proxy`,
`--tls-min-v1.0` to `--tls-min-v1.3`, `--tls-max-v1.2`, `--tls-max-v1.3`, `--enable-source-maps`, `--no-warnings`,
`--no-deprecation`, `--dns-result-order=ipv4first` or `verbatim`, `--max-http-header-size` and the heap sizes
(`--max-old-space-size`, `--max-semi-space-size`, `--max-old-space-size-percentage`), as Node would apply the string
(a later `--no-…` turns an option off) and only those the host's Node takes, written anew. Never `--require`, not
even with an absolute path (Node looks that up through the project's `package.json` first, which can name a file
of the project in its place: write `--import /path/to/setup.js` instead), `--openssl-config` (a configuration's
relative `.include` is read in the project), `--inspect`, `--env-file` or a relative path. So an account's
`PYTHONPATH=.` or `NODE_OPTIONS=--require ./x` does not run a project's `sitecustomize.py` or `x` in its language
servers, while its company CA (`--use-openssl-ca`) or proxy (`--use-env-proxy`, `--import /opt/proxy/setup.js`) still
reaches them; your own commands keep them as they are. The same goes for the data they read by a variable (since
Stage 7.5a): ICU's `NODE_ICU_DATA`, `ICU_DATA` and `ICU_TIMEZONE_FILES_DIR` and musl's `MUSL_LOCPATH` keep their
absolute entries (Guix's `GUIX_LOCPATH` too), `TZDIR`, NixOS's `LOCALE_ARCHIVE`, Python's `PYTHONEXECUTABLE` and git's
`GIT_TEXTDOMAINDIR` and `GIT_CONFIG_SYSTEM` stay only when absolute, and a `TZ` naming a file by `.` (`:./zone`), with
a `..` in it or under `/proc` is dropped (a zone's name such as `Asia/Seoul` or a rule such as `KST-9` stays).
An absolute `OPENSSL_CONF` stays, and since Stage 7.5c a relative `.include` in it is read next to that file, not in
the project: `OPENSSL_CONF_INCLUDE` is set to its folder unless you set an absolute one (OpenSSL 3 only; it then
overrides a `.pragma includedir` in any OpenSSL configuration those commands read). A relative `dynamic_path` in your
own file is still read in the project, so write it absolute.
On a Windows host (since Stage 7.5b) piayn starts no language server, but its git starts what your git config names
(a Node or Python filter, say) in the project: there `NODE_PATH`, `PYTHONPATH`, `SSL_CERT_DIR` and the ICU folders
keep their drive (`C:\…`) and UNC entries, `HOME`, git's paths above and the single files and folders above stay only
when they are one (`APPDATA` and the py launcher's `VIRTUAL_ENV` too), and `NODE_OPTIONS` keeps the same list with a
module only as a file URL (`--import=file:///C:/corp/setup.mjs`, the one form Node takes for a drive's file there; a
folder with a blank or a letter past ASCII by its short name, `PROGRA~1`), whatever the spelling of the variable's name.
(A local project's commands get none of the server's variables.) A language
server, here or there, runs in the project's folder and runs the project's own code as an editor's would, on purpose
(the owner's decision, D381): the project's TypeScript (`node_modules/typescript`), a `.venv`'s Python, Rust build
scripts and proc macros, and Bun's `bunfig.toml` with its `preload`. It reads none of the project's `.env` files
(since Stage 7.2a: Bun runs it with `--no-env-file`, and `BUN_OPTIONS=--no-env-file` reaches the Bun processes it
starts, such as tsserver; Node reads none by itself), so the secrets there stay out of its environment. On an SSH
host whose runtime is Bun, the TypeScript and Python servers need Bun 1.2.15 or later: one older than 1.3.3 (the
first with that flag) ignores it and gets `--env-file=/dev/null` in both places instead (since Stage 7.4a), while one
older than 1.2.15 reads no `BUN_OPTIONS`, so tsserver would load them again; with such a Bun they do not start and
Settings > LSP says so: update it, or name a Node 20 or later as the host's runtime. A `bun` you or the agent run (bash, `!`, goal checks) still loads them as usual. The helper piayn runs on an
SSH host starts in the account's home, and with Bun it loads none of the `.env` files there either (since Stage 7.3e:
`--no-env-file`, or `--env-file=/dev/null` with a Bun older than 1.3.3, which ignores that flag), so they do not reach
the login environment every command there gets (yours, piayn's, the language servers'), nor a project that is the
home; the home's `bunfig.toml` still applies to it as before.

**The agent has your account's power** (accepted with D348, the owner's decision):

- It can read and change every file you can: your other projects, `~/.ssh`, `~/.pi`, gh's sign-in, and piayn's own
  `$PIAYN_HOME/data/` (provider keys and sign-ins in `credentials.json` and `provider-key`, endpoint and MCP secrets,
  the session database, the settings). As the same user it can read the server's environment too
  (`/proc/<pid>/environ`).
- It can send anything to anywhere this computer can reach, and talk to every service here (loopback ports, Docker,
  the D-Bus session bus, an ssh agent).
- It can call **piayn's own HTTP API**: with `--auth off` it is an allowed loopback peer, and with `--auth token` it can
  make itself a token as you (`piayn token`). So it can switch extensions on, approve an MCP server, confirm a PR
  comment, a push, a pull request or a commit, change providers and start other sessions. **Confirmation dialogs keep you in the loop; they are
  not a boundary** against an agent that follows bad instructions (a web page, a file in the repository, an MCP
  server's answer).
- **Masking** (above; a switch, off by default) replaces the exact values of known secrets (piayn's keys and sign-ins, the secrets in Pi's
  `~/.pi/agent` files, gh's tokens) in everything the agent reads, so a plain `cat` of such a file does not hand them
  to the model or the transcript. It is not a boundary either: a value the agent transforms (`base64`, a cut, a
  reversed string) is not recognized.
- What it leaves behind runs later, as you: git hooks (`.git/hooks/*`), `.git/config` entries git executes
  (`core.fsmonitor`, `core.pager`, `core.hooksPath`, `core.sshCommand`, aliases, filters), `.envrc` with direnv, editor
  task / launch files, `Makefile` and `package.json` scripts, a crontab or a systemd unit. Before you run git or other
  tools in a project an agent worked in, check what it changed (`git config --local -l`, `.git/hooks`), or run git as
  `git -c core.fsmonitor=false -c core.hooksPath=/dev/null ...`. piayn's own commit from the Changes view does this:
  it runs none of the repository's hooks (it names the ones `git commit` would have run) and never signs; a
  repository that asks for signed commits (`commit.gpgSign`) is refused there, commit it in a terminal.

To keep the agent away from your own files and sign-ins, run piayn as a user of its own (with its own `HOME` and
`PIAYN_HOME`): the agent then has that user's power, not yours.

**New worktrees: fetch, setup command, file copy** (Stage 10.3, D485–D487; each only when the project's worktree
settings or the new worktree's sheet turn it on, see **New sessions and worktrees** under Web UI):

- **The fetch** is a user command's git, like your own `git fetch` in the project: your git config, credential helper,
  `url.insteadOf` and ssh apply, and so does the repository's config, whose programs run: `core.sshCommand`,
  `core.gitProxy`, `core.alternateRefsCommand` (also with a local path as the remote), an `include.path`,
  `credential.helper=!…` or `core.askPass` when the remote asks for a sign-in, `remote.<r>.vcs` (a `git-remote-<x>` in
  `PATH`). What piayn adds is one layer, not a boundary: no prompt, no hooks or fsmonitor, the `ext::` and `fd::`
  transports refused, the remote's `uploadpack` replaced by `git-upload-pack`, no tags, submodules, pruning or
  maintenance, only `refs/remotes/<r>/<b>` moved, 20 s (on an SSH host also without the login's
  `GIT_ALLOW_PROTOCOL`). It reaches the remote's address from this computer (an SSH project's from its host). Opening
  the settings or the sheet, listing branches and saving never fetch. On an SSH host the fetch gets the login's `PATH`
  as it is, so a relative entry there (`.`, an empty one) finds a project's own `git` or `ssh` first, as for a `!git
  fetch` there. A worktree made from a branch fetched from someone else checks out that branch's tree, whose
  `.gitattributes` and `.lfsconfig` choose among the filters your config defines (git-lfs may then ask the address
  the tree names).
- **The setup command** is a `!cmd` that **stays**: whoever can save the project's settings (with `--auth off` anyone
  who reaches the page, and the agent through piayn's API) can set a command that then runs in every new worktree of
  the project. The save is logged with the peer and the names of the fields changed (the command by its length only);
  the secret check runs when it is saved and again just before it runs (a refused one does not run, its card says
  why). Of its environment only the four `PIAYN_*` values come from piayn (fixed names, no control characters).
- **The file copy** runs through piayn's file helper with the rules above: confined to the new worktree, the source
  and the target each checked by the real path of the opened file, nothing replaced, nothing through a link, the mode
  kept without setuid / setgid; only files git ignores in both the project folder and the new worktree. The copy's
  **preview** (Stage 10.4a) lists the same candidates by the same function when the settings or the sheet are opened
  (`GET /api/projects/:id/worktree`): names and sizes only (an `lstat`, never a file's contents), masked, 5 s at most
  (then its git is ended and there is no preview); overlapping requests for a project share one listing, kept 10 s,
  so a file changed meanwhile shows at the next one. The last check (the base's own ignores) is made only when the
  worktree is.
> **WARNING:** anyone who can reach piayn can run such an agent, and through it run commands on this computer as the
> server's user. With `--auth off` that is every allowed peer without a login: every process and user on this machine
> with a loopback bind, and with a Tailscale bind every device your tailnet ACLs let reach the port (shared-in nodes
> and users included). They can also browse every folder the server user can read (`GET /api/fs`) and open any of them
> as a project (all but piayn's own state). Use `--auth token` whenever anyone but you can reach the port.

**Every tool call re-checks its project**: the stored realpath must still resolve to itself (a component swapped for a
symlink: `project_replaced`) and exist as a directory (`project_missing`); otherwise the call ends with a clean tool
error and the server keeps running. A session's project is fixed (moving a session is not supported yet). Uploads go to
`<project>/.piayn/uploads/<session id>/` (add `.piayn/` to its `.gitignore`); removing a project from the list deletes
nothing on disk.

### The bash tool

**bash** runs the command with `/bin/bash` through the project's shell script (`data/run/sh/<project id>`, 700) in the
session's folder, with the commands' `PATH` (see [Linux and macOS](#linux-and-macos)): 120 s unless the call passes `timeout` (at most 1800 s; a server or a watcher belongs in a background
task), and the model gets the end of the output, at most 400 lines / 16 KB, with a notice of what was dropped. Nothing
of it is written to a file (no spill: what an older version left in `data/run/spill/` is deleted when the server
starts). Stop, Esc or the timeout kills the command's process group.

### Network

The tools use this computer's network as it is, the same as any program you run: no network namespace, no proxy, no
allowlist. Until Stage 6.4 the sandbox had a network of its own, reached through piayn's egress proxy
(`--sandbox-net proxy|allowlist|off`); that is gone, and since Stage 7.0d so is the warning: `serve` reads neither
`--sandbox-net` nor `PIAYN_SANDBOX_NET` (as any option it does not read) and `service install` refuses the option; an old `$PIAYN_HOME/sandbox-allowlist.txt` and `logs/proxy.log` stay where
they are, unused. The **server's own** requests (the price list, saved endpoints, remote MCP servers, package
registries, GitHub) keep their checks, described with each feature.

**Update check** (since Stage 10.9o): the server asks GitHub whether a newer piayn release is out —
`GET https://api.github.com/repos/kht6163/pi-all-you-need/releases?per_page=20`, a minute after it starts and then once
a day (a failure waits about an hour; GitHub's rate limit until its reset, also across restarts), and when you press
**업데이트 확인** (at most once a minute). No credentials or cookies are sent, redirects are not followed, 20 s and
2 MiB at most; only each release's tag, title, notes (plain text) and date are kept, in `data/update.json`. GitHub sees
your address once a day. Switch the daily check off in Settings > General > About (the button still works), or set
`PIAYN_UPDATE_SOURCE=off` in the server's environment to never ask (the card then says it does not check).
`PIAYN_UPDATE_SOURCE=<owner>/<name>` makes a fork look at its own github.com repository's releases. A release is newer
when its version is above `package.json`'s: a checkout with commits after the latest release, at that release's
version, is not told to update. Pressing **업데이트** adds, in a git checkout, one `GET …/git/ref/tags/<tag>` and the
tag's fetch from github.com; in a `bun install -g` install, one `GET https://registry.npmjs.org/pi-all-you-need` (npm installs
only: no credentials, no redirects, 20 s, 8 MiB, only that version's integrity, provenance, repository and date kept)
and bun's downloads from your registry, or for a GitHub install one `GET …/git/ref/tags/<tag>` (and `git/tags/<sha>`
for an annotated tag) and bun's tarball download from `api.github.com` and `codeload.github.com`
([Updating](#updating)).

### MCP servers on SSH hosts

Since Stage 7.6 an MCP server can run on an SSH host instead of this computer (Settings > MCP: a host's view, or a
remote project's own servers; both the `mcp` and the `ssh` switch must be on, and turning `ssh` off stops them). What
that means:

- **It runs there as the account you connect with**, with that account's rights and that machine's network, and no
  sandbox, as the remote project's own tools do. A server of a host serves every remote project on that host; a
  remote project's own server only that project. A remote project's sessions also get this computer's global servers,
  which keep running **here**: in such a session the `mcp` part of the prompt ends each server's line with
  `(this computer)` or `(host <name>)`, so the model knows which machine a tool touches (a local project's session
  reads as before). A project's server hides a host's of the same name, a host's hides a global one, and each host or
  global server can be turned off in one remote project. Nothing is read from the host's own MCP configuration files.
- **Always approved**, also a public HTTP address, and the approval names the host (its name and destination); the
  same server on another host is another approval. Removing the host deletes its servers with their secrets and, when
  the host is connected then, stops them and removes piayn's MCP folder there first (`~/.cache/piayn/<server id>/mcp`:
  their folders and npm's and uv's caches); a host not connected keeps that folder (remove it there by hand).
- **stdio**: when you save, the host looks the program up on the account's login `PATH` and its real path is what the
  approval shows; when you approve a `command` server, piayn records the SHA-256 of the program and of the script files
  among its arguments **on the host**, and every start checks them there and starts that very file. A file changed
  since then stops it ("installed files changed") until you press **Trust the current file** and approve again. A
  package's runtime (`npx` and `node`, or `uvx` and `uv`) is not recorded (since Stage 10.5v): the host looks it up
  again at every start and runs the file it found then, so updating node or uv there needs no new approval. piayn's helper on the host
  starts it in an empty folder of its own (`~/.cache/piayn/<server id>/mcp/cwd/<id>`, 700, holding only an empty
  `node_modules` so npm looks no further up for a project config) unless you approve the
  project's folder, with an environment built on the account's login environment, not this computer's: a few of its
  variables (`HOME`, `USER`, the locale, the time zone, proxies and CA certificates), a `PATH` of the found `node`'s
  and `uv`'s folders and the absolute entries of the login `PATH`, npm's and uv's settings and caches in piayn's
  folders there (the account's `~/.npmrc` registry and token are not used), package install scripts and builds off
  unless you approve them, git hooks off, and the variables you pass. Stop ends the server and everything it started,
  also what left its process group: on Linux and macOS the helper watches the process tree and ends it frozen, deepest
  first. A limit remains: a child that leaves between two
  looks and whose environment the system hides (macOS hides it for hardened programs) can be missed. Up to three stdio
  servers (with the HTTP relays below) run on one host at a time; a fourth waits up to 30 s, then reports the host busy.
  When the SSH connection drops the server shows "connection closed · reconnects on next use", not a crash.
- **Deleting a server tidies the host**: its empty folder there goes, and npm's and uv's caches in piayn's folders as
  far as no server left on the host can use them (npm: the packages of the npm servers left are kept, the rest of
  `npx`'s folders go, the whole cache when none is left; uv: the whole cache and its pythons when no PyPI server is
  left; a command server left keeps both whole, since it may run `npx` or `uvx` itself), and piayn's whole MCP folder
  there when no server of the host is left. This happens at once when the host is connected, else at its next
  connection (piayn never connects for it). A remote project's own server that ran in the project's folder leaves that
  folder as it is.
- **npm and PyPI packages have no lock there**: the host runs `npx --yes <package>@<version>` or
  `uvx --from <package>==<version>` with the exact version you approved, but their dependencies are fetched on the
  host, from its registry, when it first runs (the approval dialog says so). There is no install job for them on a host.
  A package written without a version (or with a tag or range) runs as written there too: `npx --yes <package>`,
  `uvx --from <package> <package>` (since Stage 10.4c; see [MCP servers](#mcp-servers)).
- **Docker images** (since Stage 7.7) run on a host as they run on this computer, with that host's own `docker`: when
  you save, the host finds `docker` on the account's login `PATH`, else where it is usually installed (Linux
  `/usr/bin`, `/usr/local/bin`; macOS Docker Desktop's `/usr/local/bin`, Homebrew's `/opt/homebrew/bin`,
  `~/.docker/bin` and `Docker.app`; Windows Docker Desktop's `docker.exe` under Program Files; a snap's `docker` is
  snapd itself and is refused). Since Stage 10.5v it is found that way again at every start and install, and `npx`,
  `node`, `uvx` and `uv` too: none of them is pinned or part of the approval, so updating Docker Desktop or node on the
  host needs no new approval (only a `command` server's own file stays pinned). After the approval, **Install** runs
  `docker pull` there (its output in the server's log); every start then runs
  `docker run -i --rm --pull=never --name piayn-mcp-… --label piayn.mcp=<this home's id on the host> <image>` — the
  `@sha256:` digest when you wrote one, else the digest the last pull there got for the tag (`<image>@sha256:…`: a
  pull or build on the host that moves the tag changes nothing; a new pull only when you press **Check for updates**,
  since Stage 10.5x) — never a local build. Its `-e NAME` values come from the server's env entries; `DOCKER_HOST`,
  `DOCKER_CONTEXT` and `DOCKER_CONFIG` come from the account's login environment there (else `~/.docker`), never from a
  server's entry. The same flags are taken as here, with the same warnings (`--privileged`, a host folder mounted,
  docker's socket or Windows' engine pipe, `--network host`): they give the container that host's rights. If the host's docker
  cannot reach its daemon (Docker Desktop not running, an account not allowed to use docker), starting and installing
  say so. The container goes when the server stops — also when the SSH connection drops (piayn's helper on the host
  removes it). What a run left anyway (its helper killed) is removed at the host's next connection and before every
  start of a Docker server there, and when you delete the server or the host; only containers with this piayn home's
  name and label are ever touched, never another home's or another program's. Images are not removed (`docker image
  prune` there frees them), as on this computer.
- **HTTP**: the host resolves the address, and the address class is as the host sees it (its `localhost` is the host
  itself, its LAN is its own); link-local and metadata addresses are refused. On the host's loopback piayn's own ports,
  Chrome DevTools (9222–9229) and Docker (2375/2376) are refused; on this computer's own LAN and tailnet addresses
  those ports and the local providers' ports; the cloud and tailnet service addresses on any port; and, when the host
  shares this computer's network, everything this computer's own checks refuse. piayn connects through the SSH
  connection: ssh forwards a socket of piayn's (in `data/run/ssh/fwd/<host id>/`, 700; the socket 600) to the one
  address that was checked. When the host's sshd refuses forwarding (`AllowTcpForwarding no`), piayn's helper on the
  host relays the connections over one SSH channel instead, and piayn remembers that for the host until the server
  restarts or the relay fails too. Redirects stay on the same origin; secrets stay bound to the origin as for any
  remote server.
- **Operating systems**: stdio servers run on Linux, macOS and Windows hosts. On Windows the helper starts the program
  itself, never through `cmd` or PowerShell, and only an `.exe` or `.com`: a `.bat` or `.cmd` is refused, except npm's
  `npx.cmd`, which piayn runs as what it runs (`node.exe` with npm's `npx-cli.js` beside it; an npm upgraded globally
  elsewhere is not followed), and a `.js` runs by `node.exe`. Before it starts the server the helper puts itself in a
  Windows job object (a short PowerShell compiles it, a second or so), so the server and everything it starts are in it
  and end with it; what another service starts for it (a scheduled task, WMI, a COM server, an elevation) is not. On a
  host where PowerShell may not compile code (Constrained Language Mode) the helper ends the server as it ends a
  command: what it saw below the server. npm itself runs a package's program through `cmd` on Windows, so an npm
  server's arguments are read by `cmd` there: keep `% ! ^ & | < >` and line breaks out of them.

### File tools: read / write / edit

**read / write / edit** take any path the server user can reach: a relative one is resolved against the session's
folder, `~` is your real `HOME`, and `../`, absolute paths and symlinks go wherever they point (there are no path
rules). The actual I/O runs in a long-lived helper process on this computer (`src/fs-helper.ts`, bundled at start),
never in the server, so a FIFO or a huge file can only hold up a helper. Helpers get the commands' environment and end
with the server: a helper whose input from the server closes, or whose parent changes, exits within a second (since
Stage 10.5b; one that hangs is ended by the server's lifeline, below). The helper refuses to open non-regular files (FIFO, socket, device) for
read/write/append, so a FIFO can't hang it: the helper opens the path with `O_NONBLOCK`, `fstat`s that descriptor and,
for whole-file reads, reads from the same descriptor (no swap between check and read). **Size cap**: one constant,
`MAX_FILE_BYTES` = 10 MiB (`src/fs-helper.ts`), for whole-file reads (`edit`, which then diffs the file in the server
process) and for any single read window (the `read` tool already reads files in truncated windows; images are capped
too). It is checked with `fstat` before any content is read, so a 300 MB file fails in milliseconds with
`file_too_large` (edit: `Could not edit file: … Error code: file_too_large.`) and the server never holds or diffs it.
Whole-file reads then read at most `MAX_FILE_BYTES + 1` bytes from that descriptor, so a file that grows after the
`fstat` still fails with `file_too_large` instead of being read in full. Limitation (FIFO TOCTOU): a path swapped for a
FIFO between the server's look and the helper's open is still refused by `O_NONBLOCK` + `fstat`; in the worst case a
call blocks until its 30 s deadline, then that helper is killed and replaced. The helpers form **one pool for the whole
server** (`src/fs-pool.ts`: every project's file tools, PiP's uploads and the Archify viewer) and each serves one call
at a time (up to 8 busy, 2 kept warm), so a call that hits its 30 s deadline, or a helper that prints a line that is
not valid JSON, only fails that call: that helper is killed and replaced while other calls carry on (a slow session
can still keep the others waiting for a free helper). Abnormal helper deaths in the last minute delay the next start
(100 ms, doubling, max 5 s); a slot is reserved during that delay (never more than 8 helpers), a pool stopped meanwhile
starts nothing, a helper that is not ready within 10 s is killed, and each failure counts once. A `read` tool reader
(open/info/read/scan/close) **leases one helper exclusively** for its lifetime, so readers of concurrent sessions never
share or mix helper state; the helper is released on close and killed on error, timeout, or when the reader has not
been used for 60 s (measured from its last call; logged as `fs binary reader <n> idle for 60s, reclaimed`). Using a
closed or reclaimed reader fails with `reader is closed`. The `__sleep` and `__fds` test RPCs exist only in test builds
of the helper. Tool calls run one at a time (`toolExecution: "sequential"`). The tool runtime's own temp files
go to `data/run/spill/` (700), not to `/tmp`.

### Crash safety for processes

**Crash safety for processes**: every command a project runs (bash, `!cmd`, a background task, a goal check, a language
server) leads its own session and process group, writes its PID to `data/run/pgids/host/<project id>/<pid>` as it
starts (the file's time is the process' start), and carries a marker of this server in its environment
(`PIAYN_RUN=<nonce>`); the server's own detached programs (push's and Archify's runs, Antigravity, MCP servers and
installs, SSH connections) are recorded in `data/run/pgids/` the same way. Stop, a timeout or removing the project ends
that group and what is still below its process. Since Stage 10.5b (D512) the same works on Linux and macOS, from `ps`:

- **When the server ends, everything it started ends with it**: its commands, background tasks, MCP servers and SSH
  connections, also when the server is killed (`kill -9`, out of memory) or hangs and is killed. A small process of its
  own, the **lifeline** (`data/run/lifeline/`), watches the server's pipe: when that closes without a goodbye it ends,
  within moments, every recorded group, what it saw below each recorded process, and every process with the server's
  marker, then exits. Nothing piayn started outlives its server: a background task or a running command is not carried
  over a restart (the agent sees that call as interrupted). A background task on an SSH host (Stage 12.3m) is stopped
  there by the server's stop; one a killed server or a host that could not be reached left is killed when the host next
  connects.
- **The next start cleans up the rest** (a server and its lifeline killed together, a power cut): it ends what the
  files record the same way. A process counts only when `ps` shows it started within a few seconds of its file's time
  (a reused PID is never hit), and a `ps` table that cannot be read whole keeps the files for a later look instead of
  guessing.
- **A limit**: a child that leaves its group and whose parent ends before the lifeline's next look (every 1–5 s), and
  whose environment `ps` cannot show (macOS hides it for hardened programs), can be missed. Run the server as a
  **systemd user service** (see [Running as a systemd user service](#running-as-a-systemd-user-service)) and every
  process it started, those included, ends with the service's cgroup: its supervisor clears what a server left behind
  before it starts the server again and when the service stops. A launchd agent has no cgroup; its supervisor runs the
  same cleanup as a start.

The bubblewrap sandboxes an older piayn left running are no longer killed at the start: stop that version's server
before upgrading. Interrupted tool calls are not rerun; the model and the UI see "interrupted" (the UI derives it from pi-durable's tool-result diagnostics codes `interrupted`/`abandoned`;
`aborted` shows as aborted). Unhandled rejections are logged (masked); an uncaught exception is logged (masked) and the
process exits 70 so a supervisor restarts it cleanly.

### Single instance

**Single instance** (since Stage 10.5a, D511): the server holds an exclusive SQLite lock on `data/lock/home.db` for
its whole life (Bun's SQLite, on Linux and macOS alike); the system drops it when the process dies, so a restart after
`kill -9` is never blocked and a reused PID can't fake a live owner. `data/piayn.lock` beside it says who holds it
(`v2 <pid> <start time>`), for messages only. A second live instance exits 3 (after waiting about a second). A server
of version 10.4 or older that still runs on the home (its own lock in `data/piayn.lock`) is refused too; the other way
round an older version does not know the new lock, so stop the old server before you start a new one on the same home.

### Limits: thinking blocks

**Thinking blocks**: the raw thinking text is stored in SQLite (and resent to the
provider verbatim with its signature); it is masked only for display. Exception: if it contains an exact known secret,
the text is masked and the signature dropped. The same holds for an OpenAI Responses reasoning item (CLIProxyAPI's
GPT through Responses): its encrypted item is the signature, checked inside too, and one over 256 KB is not stored
(its text stays, it is not sent back). pi-ai replays an unsigned block as plain text, and Anthropic rejects a
thinking-enabled tool loop whose continued assistant turn lacks a signed thinking block (400), so piayn then sends the
**next requests of that tool loop with thinking off** (until the loop ends with an assistant message without a tool
call; a user steer inserted after a tool result does not end it, and assistant messages that ended in error or were
aborted are skipped, as pi-ai drops them from the request); other APIs are untouched. Limitation: a model whose
`thinkingLevelMap` in `models.json` has `"off": null` declares that thinking cannot be disabled, and pi-ai then keeps
thinking on even when piayn asks for it off, so for such a model that tool loop can fail with the provider's 400 (the
error is shown; an error does not end the loop, so further messages in that session can hit the same 400; start a new
session). Leave `off` unset (or a value) for Anthropic models. The UI shows streamed text up to
~128 characters behind the model.

### Code mode

The `codemode` tool is pi-durable's code mode extension (`@earendil-works/pi-durable/codemode`, backed by
`@earendil-works/pi-codemode`; no interpreter of piayn's own):

- **The script itself can do nothing.** It runs in a QuickJS wasm VM in a worker thread: no `fetch`, `process`,
  `require`, timers, modules, file system or network. Its only effects are `tools.read/write/edit/bash(...)` calls (and
  `text()` / `image()` / `console` output, `store()` / `load()` values kept per session). `models.*` (model catalog,
  classifiers, image generation) is off: scripts get no credentials and make no model calls.
- **Every inner call is a normal tool call.** It goes through the same hooks as a direct one: arguments holding a known
  secret are refused (also when the script assembled the value: the call's final arguments are checked), results are
  masked before the script sees them, and a script whose own code holds a known secret is refused before a VM starts.
  A call refused for a secret the script assembled is refused before pi-durable stores it (no task row with the raw
  arguments; its row on the script card shows the masked arguments, masked before they are cut), and the script's own
  outcome (`text()` output, its error, `store()` values) is masked before it is stored, so a value built inside the VM
  never reaches SQLite either.
  Inner calls run in the session's project on this computer (the same `envFor`), exactly as direct calls do.
- **Inner calls are serialized per session**: `bash`, `write` and `edit` hold a per-session exclusive lock, `read` a
  shared one (reads may overlap), so a script's parallel calls never race each other, as direct calls never do
  (`toolExecution: "sequential"`).
- **Limits:** 128 MiB per VM; 10 minutes per script, counted from its first start (a resume after a restart gets only
  what is left; a script's `// @options: {"timeout_ms": N}` line can only shorten it); output cut at its `max_output_tokens` (default 10000) and pi-durable's 4 MiB / 100000 lines; at most 200 inner
  calls per script (counted in memory; a restart starts the count again); at most 4 scripts running at once in the
  process (`PIAYN_CODEMODE_WORKERS`, 1–16; a script over the cap fails at once with "code mode is busy"). Bun caveat: a
  timed-out VM stuck in a built-in that never checks the interrupt flag can keep using CPU until its worker really exits;
  it counts against the cap until then.
- **Nothing is spilled to files:** when a script's output is cut, its full text is not saved (the result says "Full
  output not kept; print less"), and `image()` output stays inline in the result without a file copy.
- **Esc / stop** aborts the script: the VM is interrupted, inner calls still running are aborted (a running `bash` gets
  its normal process-group kill) and calls that already finished are not undone. The aborted card shows the script
  without its inner rows.
- **Durability:** the script survives a restart (`kill -9` included). The next process reruns it from its stored start
  data and journal: inner calls that had finished are not run again (their results are replayed), then it continues. An
  inner `bash` (or any piayn tool) that was running at the crash is not re-run: the script gets an "interrupted"
  rejection for it and goes on. An upgrade of pi-durable / pi-codemode between the crash and the restart ends the script
  with "cannot resume".

## Web UI

Plain HTML/CSS/JS in `public/` (no build step, no framework, no external CDN or fonts; CSP stays `'self'` with no inline
script or style). Multilingual UI: Korean (the source text), English, Japanese and Simplified Chinese, all four complete (see
**Language** below). `index.html` loads `theme.js`
(applies the saved theme before first paint), the page's language's dictionary, `lib.js` (pure helpers, unit-tested under
bun with a tiny fake DOM, and the i18n runtime `web/core/i18n.ts`) and `app.js`; all are content-hashed `immutable`
assets. With the web build each dictionary is served in two parts: the keys the first screen's code names (on the page)
and the rest (fetched when the page is idle; a lazy part waits for it; a language picked switches once both its parts
have come).
`app.js` may have a fragment directory, `public/app.d/*.js`: the server serves the file with its fragments appended (sorted by the bytes of their names) as one
asset under the same `{{APP_JS}}`-style placeholder, hash, ETag and compression; with no fragments the asset is the file
as is. The stylesheet is the web build's (`web/styles/tokens.css`, `base.css`, `shell.css`, then each
`web/features/<f>/<f>.css`, folders in byte order: the cascade order), one minified `/assets/web/styles-<hash>.css`
linked in the page's head. Every script asset is sent without its whitespace and comments (names kept, the same program; printed by Bun's
transpiler on its first request, off the request path, then kept; a script it cannot print is sent as written). A
feature can live in a fragment of its own, so branches that add features rarely touch the same lines. The rules
(shared top-level scope, no name declared twice, `app.js`'s boot runs after every fragment) are in
`public/app.d/README.md`; `lib.js` is `web/lib` (TypeScript, one module per feature adding to `PiaynLib`, built by the
server: `web/lib/README.md`); `tests/fragments.test.ts`
checks them. `app.js`'s hub functions emit hooks instead of calling every feature (`App.on(name, fn, order)` /
`App.emit`, `lib.js` `hookRegistry`): `render(state)` emits `"state"`, `openSession` `"sessionOpen"` (id), a language
switch `"relocalize"`; each feature registers its part next to its own code (or in its fragment), and the handlers run by
their order numbers (pinned by `tests/hooks.test.ts`).

### Slash commands

**Slash commands**: typing `/` at the start of the composer lists the app's commands (`/compact [what to keep]`,
`/reset [handoff note]`, `/instructions` (opens the editor), `/model [name | default]`, `/thinking [level]`, `/stop`, `/changes`,
`/export`, `/plan [on | off]`, `/until [command]`, `/schedule [when message]`, `/branch [name | -c name]`,
`/pip [message]`, `/watch [pr | stop [pr] | list]`, `/push [origin | upstream]`, `/spend [tokens | off]`, `/help`), filtered as the name is typed; ↑/↓ move, Tab completes, Enter picks, Esc closes, a tap picks.
They run in the app with the routes below and are never sent to the model. Only these names are taken: a message such
as `/usr/bin/foo is broken` is sent as usual, and so is a command without an argument followed by text. While a
message is still being sent `/stop` works at once and the others say to wait; `/help` lists every command even with
no session open (those that need one are dimmed).
The same list shows the session's prompt templates (`/name args`) and skills (`/skill:name`) after them. Skills also
work anywhere in a message, several at once (Stage 12.7b): typing `/` after a space in the middle of the text lists the
skills alone (picking one puts `/skill:name ` there, the rest of the text kept; nothing shows when no skill matches,
as for a path), and each skill named gets its instructions sent once, in order, before your text.

### Done when (goals)

**Done when** (goals): `/until bun test`, the session ⋯ menu's "Done when…" or the header's work chip (Change… / Set a
goal… in its popover) set a check command for the session. After each of the agent's final answers the server runs it
on this computer like the agent's commands, in the session's folder (its worktree if any), 10 minutes at most.
Exit 0: a note says the goal is met and it is cleared. Otherwise the agent gets the end of the output (exact known
secrets masked) as its next message and keeps going, 5 checks at most, then a note says it stopped. Stop drops the goal;
plan mode skips the check; a check cut off by a server restart is not run again (the agent is told so). The work chip
shows the goal (`◎ Until: bun test`, `◎ 2/5` beside a checklist, accent while it checks) and, once it is met or given
up, `✓` or `✗` until your next message (or Hide in its popover). When a plan is ready and the session has no goal, the
plan bar offers "Keep going until this check passes" with the last command you set in that project: checked, Approve
plan sets the goal before the approved plan starts, so that work is checked.

### Progress

**Progress** (Stage 5.2d): when the agent writes a checklist (`- [ ] step` open, `- [x] step` done, `- [~] step`
blocked; `*`, `+`, `1.` and `1)` items too), the header's work chip shows it, such as `☑ 4/10 · Now: write the tests`
(`☑ 4/10 · ◎ 2/5` with a goal beside it; on a phone the numbers only), the session's row in the sidebar `4/10`, and Running now a pill. The newest agent message that holds
a checklist counts, also the words of a round that called tools; a message without one keeps the list shown, a newer
checklist replaces it. Only the outermost checklist items of that message count (a numbered list's checkboxes when
there are no shallower ones), two at least; code blocks and quoted (`>`) lines are skipped. "Now" is the first open step
(else, with only blocked ones left, the first blocked one); `[~]` counts in the total but is neither done nor next. A
list with every step done goes away at your next message. A click on the chip lists the steps; Hide takes the list
away until the agent writes a new checklist; under the steps the goal's part (see [Done when](#done-when-goals)). The
plan chip and bar have their own map icon. With the `todo` switch off, plan mode asks for the plan as such a checklist,
and an approved plan is carried out with its finished steps marked when the agent reports. Step names are shown masked
and cut.

**To-do** (Stage 11.9r): with the `todo` switch on (settings > Extensions, on by default) the agent keeps its plan as
a graph with the `todo` tool: nodes with an id, a title, what each waits for (`after`) and who does it (`by`: the
agent itself, a subagent, a team member or a workflow run), such as
`todo({set: [{id: "read", title: "read the code"}, {id: "fix", title: "fix it", after: ["read"]}]})`; `add` adds nodes,
`doing`, `done`, `blocked`, `open` and `drop` mark them by id, `note` keeps a result line, `decision` logs a one-line
choice the agent made on a node (the newest 8 kept, with their times; Stage 12.2b), `set: []` removes the plan
(at most 50 nodes). That plan wins over the checklists in its answers until removed; "Now" is the agent's node in
progress, else its next one, else one handed to someone else (with that one's name). A node handed to a subagent or a
team member is done only when the agent marks it after checking the report. A workflow is one node
(`by: {workflow: "<run name>"}`), following the run; `by: {workflow, node}` follows that one node of the run instead
(Stage 12.0f): its node's state, and on the map one card with that node's session, its line and Retry, the run's band
without it. A node handed to someone follows them: `doing` on it changes nothing and the answer says so, and when none
of the agent's own nodes is ready the answer names its next one and what that waits for. A call with an unknown id, a node waiting
for itself or for one that waits for it, or one id marked twice changes nothing and says why. Plan mode asks for the
plan with the tool, and an approved plan asks the agent to keep it current. Subagents, team members and code mode
scripts (`tools.todo`) can use it too. Its card says `To-do 1/3 · Next: fix it` (Stage 12.0a). In the overview the
row is named To-do, with what is next and how many steps are handed off or back with a report to check; its Details
lists the nodes in the plan's order (a mark, the id, the title, the state or `← t2, t4` while one waits, whose it is
and its note) with Hide and Work map, and the row's map icon opens the Work map on the plan. The switch adds about 2,300
characters to every session's prompt; off, progress comes from the checklists in the agent's messages only. (It
replaced the `progress` tool of Stage 5.2e; old cards still show.)

**Work map** (Stage 11.9y as the agent map; a pane since Stage 12.0c; named Work map in every language since Stage
12.2a): the open session's to-do plan (its To-do band, or a band per job — the ended jobs behind one folded
**Ended jobs n** line with when the last one ended, opened for the time the map is open), a workflow run a step handed work to under
that step, the other runs, the other agents (those no step names) and the ended workflows (one folded group). A card with a
session of its own (a subagent's, a team member's, a workflow node's, a step handed to one) opens that session's
conversation over the map, with that card's feedback box where the message box would be (to whom, when, Tell the main
agent too, Redo or Opinion only for an ended step); a card of yours, or one not started, opens a short detail in the
map's place (decisions, calls, changes, the feedback sent, the same box; ← Work map or Esc goes back). Inside a band (Stage 12.4b) the steps are grouped by what links them: first **Tasks**, the
open steps that wait for nothing and that nothing waits for, a row each; then a **Chain** per set of linked steps,
each its own small graph top to bottom (an arrow per wait), the chains needing attention first, then those at work,
then those waiting. The groups are not boxed: a thin rule between them, and a small head (its most urgent state, Tasks
or Chain) when the band has more than one group or the chain has done first steps folded; a chain's cards take the
band's width (640 px at most). In the list view, where there are no arrows, a chain card's last line says what it waits
for (open ones first, done ones with ✓, `+n` when they do not fit) and what waits for it.
Done and dropped steps are folded: a chain's done first steps behind `✓ Done n ▸` at its head's right, the done tasks
and the chains all done behind one `✓ Done n ▸` line under the band, the dropped ones (and their links) behind
`Dropped n ▸`. They open on a click and fold again when the map opens again. Every word in the map follows the
language — the groups' and bands' names (Chain, Tasks, Done, Dropped, To-do, Working now, Ended jobs, Other agents,
Ended workflows, …), List / Graph, the detail's and the feedback box's heads and buttons; only the name Work map is
English in every language (in English a job's head says `1/3 steps`; in Korean, Japanese and Chinese it says done, as
a run's head does, not the word of a run's waves); the state words and the sentences follow the language (the state words show only in a card's detail and the legend; elsewhere icons say
the state — the To-do band's numbers, a job's head, a dot; a Tasks or Chain head says its word only).
Above them a summary line (none when no chip shows) counts the cards by state (an icon and a number a chip, only for a state some card is in —
working, waiting their turn, needs a check, blocked, failed — no done count and no bar: each job's head, the To-do band's
head of a plan with no jobs and each run's head say done of total; in a plan of workflow runs only, no working or failed
chip for the runs' steps either: each run's head says its state, done of total and how many failed, once each — not
the wave, which the level heads say); a chip goes to its first card, again to the next; `?` in the map's head beside List / Graph
shows what each icon means, Esc closes it, and the first time a line at the top says the same until **Got it**, kept in
this browser as `piayn.agmap.legend`) and a Working now box lists what works now
with the tool it runs, and what waits its turn behind another step handed to the same agent (an estimate: the one
handed first works) — only those whose card is folded away (a folded job or band, another run), so no box while every
one shows. A card shows its state in colour and an icon (Stage 12.4d — a pill with no word, the word on
hover and for a screen reader: a pulsing dot working or handed off, a clock waiting its turn, a ring waiting, a triangle
needing a check, a stopped circle blocked, ✕ failed, ✓ done, a faint – dropped; working in blue, done in green, a check
or blocked in amber, failed in red; with how long it has worked or how long it took — a line of its own only then, else
the icon starts the title), its owner when it is not you (right of the title; the detail says Me; one not handed
yet in a dashed chip, "To hand to …" — on a phone its icon and name only, the sentence on hover; a screen reader hears it in the card's name, "handed to …" once handed), the id and title (three
lines at most, the whole on hover), its result (two lines) and, when the server counts them, a linked session's
files, commits, tests and feedback. The cards are one tab stop: the arrows move between them, Home and End, `]` and
`[` to the next and previous card that needs attention; a screen reader hears a card's new state. On a desktop it is a pane right of the conversation (the right
panel, Overview / Changes, stays right of it): the top bar's Work map button (its icon and the name, the icon alone in a narrow top bar) opens and closes it, as do a workflow card's
Graph, the overview's map icon and the Agents tab's link. Drag its left edge (or focus it and press ← →) to size it;
the width is kept in this browser (`piayn.agmap.w`, 360 px at least, the conversation keeps 480). With the right panel
open too and no room for the three, the one opened earlier closes. It opens by itself when a session's to-do plan with
open steps first shows; once closed there it stays closed for that session (`piayn.agmap.pane`). List | Graph
switches between the graphs and the same groups as lists by level. On a phone (Stage 12.0d) the top bar has a [Chat | Work map]
switch while the session has a plan, a workflow run or other agents: Work map shows the map in the conversation's place
(the top bar stays), Chat, Back or Esc return. It never switches by itself: when the plan changes while the
conversation shows, Work map gets a dot until you look. The ways in (the overview's map icon, a workflow card's Graph, the
Agents link) switch to the map.

**Plan first and going on** (Stage 11.9x): in a session you started (not a subagent, team member, workflow node or
PiP; not in plan mode), a turn's third work call without a plan is refused, and its card says "Plan first" — the agent
then sets a plan and makes the call again. Reads (`read`, read-only commands such as `grep … 2>/dev/null | head`,
`git log`, MCP tools that read) and coordination (`todo`, `ask`, sending to team members, listing) are not work; a
code mode script counts once; a turn that starts by handing work to others (team start, subagent spawn, workflow
start) gets three. A plan set in your request counts even once every node is done. When the agent ends its answer
while steps of its own are ready or in progress, or someone it handed a step to reported back, it goes on (a note
"Steps are still open, so the agent goes on"); twice without the plan changing, or four times for one of your
messages, it stops with a note. A goal, if set, decides instead; a worktree folder that is gone stops it too.

### Scheduled messages

**Scheduled messages**: `/schedule in 30m check the build`, the session ⋯ menu's "Scheduled messages…" or the
header's clock chip set up a message that goes to the session later or on repeat (`in 30m`, `7:00`, `7pm`,
`tomorrow 9:00`, `fri 17:30`, `every 2h`, `every day 8:00`, `every weekday 8:00`, `every mon,thu 9:00`; clock times
in the browser's time zone, repeats at most every 10 minutes, a year ahead at most, 50 per session). At its time it is
sent as the session's next message (queued as a follow-up while the agent works), marked "Scheduled", also with no
browser open; each is a durable task, so a server restart keeps it, and one whose time passed while the server was
down goes out at once (never twice). Waiting, it holds no process and writes nothing until its time (it looks once
every 15 minutes at most); a paused one not even that, until you resume, edit or delete it. The chip, the menu entry, the launcher's "Scheduled messages" and `/schedule`
alone open the session's schedules sheet (at the bottom, full width, on a phone): quick add in the same words at the
top, New, and a card per schedule with when it goes out next, how many turns it skipped, a Paused badge and Pause /
Resume. A card opens its editor in its place: the message, When (Once on a date and time with quick chips "in 30m",
"in 2h", "tomorrow 9:00"; On days at a time; Every so many minutes, hours or days, maybe "Only between" two times on
picked days), the next times it would go out, Save, Cancel, Pause / Resume and Delete (asked once more). Saving edits it
in place (runs and skips stay); the time zone becomes this browser's only when you changed the time. If someone changed
it meanwhile, the editor says so and does not save over it. Paused, a schedule sends nothing, also past its time and
across restarts; resumed, a repeat goes on from its next run still to come, and a one-time message whose time passed
goes out at once (the card says so beside Resume). An edit or a pause never sends a message twice nor in its old words,
even right when it was due. Only people pause and edit (PiP and agents can add, list and cancel). Running now shows a
paused one as paused. The header's clock chip counts down to the next one that is not paused ("2 scheduled · 12:04",
minutes and seconds under an hour, then hours and minutes; on a phone the countdown only), as do the cards, by the
server's clock (a device whose clock is off still counts right); with every schedule paused it says "2 paused".
Deleting the session ends them; a fork starts with none. A Stop holds one that is queued (with the rest of the queue,
below). A repeat whose last message still waits in the queue, or is held after a Stop, skips its turn instead of queueing another (one chat line counts the skips in a row and says which of the two it was; the list and Running now
show how many it skipped). A repeat every so many minutes may run only inside a time window: `every 30m between 9:00
and 17:00 on weekdays` (`on weekends`, `on mon,wed`; the end is not in it; `22:00 and 2:00` runs over midnight; not on a
clock-time repeat or one of a day or more). One that comes due late past its window's end (the server was down) waits
for its next window instead. A repeat can **compact first** ("Compact first" in its editor, "Compacts first" on its
card; PiP's `compact_before`): before each sending after the first, everything before its last message is summarized,
so each run starts on the last run and what was said since instead of carrying all the runs before it (a weekly job
would pay for every past week again). It suits a job that keeps its state in files. A session at work then (a run, a
queued message, a `!` command, a compaction), another of its repeats compacting at the same time, or a compaction that
fails sends without it; the session's own compaction settings are only set aside for that one summary.

### Branches

**Branches**: the header's branch pill (Enter or a click), the session ⋯ menu's "Switch branch…", the launcher, or
the project header menu (a session in the project folder) open the branch picker: the session folder's local
branches, the current one first then the newest, a filter, and "Make branch <name>" for a name that is none yet (from
HEAD). A session in its own worktree switches only its worktree; one in the project folder switches the folder every
such session of the project shares (the picker says how many, and each of them gets a note). A branch another worktree
has checked out is shown but cannot be picked (git refuses it there). Switching is refused while the session (or, in
the project folder, another session there: the refusal names it) works, and while tracked files have uncommitted changes (commit or undo
them; a new branch keeps them). The transcript gets a note the agent reads at its next request.

### Changes: commit and line comments

**Commit**: the Changes tab (the top bar's Changes, Alt+E's file list, the overview) lists the session folder's
uncommitted files with a check box each; its band's **커밋 만들기** opens a sheet with the branch, the picked files,
the author (the repository's `user.name` / `user.email`, or one you type, kept in this browser) and a message to
edit. The server commits only those files with its own git, from a temporary index (your staged changes stay as they
are): **no hooks run** (the sheet names the ones a `git commit` would have run: `pre-commit`, a
`.pre-commit-config.yaml`; run them in a terminal or ask the agent) and **nothing is signed** — a repository with
`commit.gpgSign` set is refused. Refused too while the session or a subagent of it works, or another session in the same folder does (one of
another project too; the refusal names it), on a detached HEAD, during a merge or rebase, and for a subagent's or team member's session; if the files or HEAD changed
since the sheet showed them, it asks again. The transcript gets a note the agent reads; **되돌리기** takes the last
commit back (not once piayn pushed it). No switch: like a revert, it changes only the folder's own repository.

**Line comments**: in a file's diff in the Changes tab, a click on a line number (or **c** / Enter on it) opens a box
under the line; the comment is kept by the server with the session (up to 100; a path or text the display mask
would change is refused) and shows under its line, on every device. The band's **댓글 n개 보내기** sends the unsent
ones to the agent as one message (path, line, the quoted line and your words); sent ones stay below the diff, marked
sent, until cleared. A comment whose line changed since shows as stale after the diff.

### Settings

**Settings** (the gear button in the sidebar footer; `#settings/<tab>`): one dialog over the app. On desktop a large
centered panel with the tabs in a column on the left; below 900px (the drawer breakpoint) it fills the screen and the
tabs are a segmented row on top. The sidebar and the chat are `inert` behind it (Tab stays inside). It has its own
history entry (Back closes it, also on phones); switching tabs replaces the URL, so Back never steps through tabs.
Esc closes it (a running sign-in card first, and Esc in a filled search box only clears it), as do the ✕ button and a
click on the dimmed backdrop; focus moves to the selected tab on open and back to what opened it on close (on phones,
where the gear sits in the closed drawer, to the menu button). The tabs are a `tablist`: arrow keys (either
orientation), Home and End move and select. Deep links: `#settings/providers`, `#settings/models`,
`#settings/projects`, `#settings/general`; `#settings` alone is the providers tab and the old `#provider` is rewritten to
`#settings/providers` in place. The gear opens the providers tab while it carries a dot, else the tab used last; the
model name under the status opens the models tab.
- **프로바이더** (providers): the built-in providers with search, status, **API 키** / sign-in / **로그아웃** buttons
  and the inline sign-in card (see **Providers and models**), and **로그인 상태 확인**. A dot on the gear and on this
  tab means nothing is set up or a sign-in expired. The **CLIProxyAPI** card (folded; its open state is remembered in
  `localStorage` `piayn-pv-card`) holds the CLIProxyAPI address, API key (a password field; never filled back, the
  server only says whether a key is stored; cleared after each save), **모델 불러오기** (save + fetch) and **다시
  불러오기** (fetch again), the model count and last fetch time, errors in the UI language. Below, its default model:
  every fetched model grouped by owner (non-chat image/voice/video models in a collapsed group), searchable, one radio
  list; the choice applies to the next message of every session. Then **GPT를 Responses로 보내기** (on; see
  [CLIProxyAPI: GPT, Fast and prices](#cliproxyapi-gpt-fast-and-prices)) with how many models it sends that way. Pinned by `--model` / `PIAYN_MODEL`, the list is
  locked with a note. Leaving settings cancels a running sign-in; switching tabs does not.
- **모델** (models): the default model of new sessions and of every session that follows the default
  (`POST /api/models/default`), as a radio list of every available model grouped by provider (starred models first,
  in a "Favorites" group: star them in the composer's model menu; searchable above 8 models), and the **default thinking level** as a row of the levels that model supports (hidden, with a note, for a
  model without levels). Arrow keys move between rows and levels without saving; Space, Enter or a click chooses.
  Choosing another model keeps the current level when the new model has it. Pinned by `--model`, both are locked with
  a note. The per-session model stays on the composer's model chip. Below, **코드 모드** (끄기 / 켜기 / 코드 모드만 /
  모델 설정 따르기, see **Code mode** under Quick start) with a hint per value and a note when the default model's
  provider recommends code mode; saved on the server (`POST /api/settings/codemode`), locked by `--code-mode`. Then
  **세션 제목** (첫 메시지 / 모델이 짓기; default 첫 메시지, `POST /api/settings/titles`): with the second, a session
  whose first message is long (9+ words, 40+ characters or several lines) is retitled once, after its first answer, by
  its own model (one short request, a 3–6 word title in the message's language, masked; adapted from pi-pocket's
  titles.ts). A title set by hand is never replaced, a fork keeps its "(fork)" title, and a session already past its
  first answer when the setting is turned on keeps its title.
- **프로젝트** (projects): every project (`GET /api/projects?counts=1`) as a card: its color square, its name (click
  it or the pencil to rename in place: Enter or leaving the field saves, Esc cancels; the session-title rules, 1–80
  characters), the full path, the session counts (active · archived) and its status (사용 가능, or why the folder
  cannot be used now: missing, or replaced by a link). **색상** opens a row of swatches (자동 = the color
  computed from the folder name, then the eight colors, each with its name for screen readers; arrow keys move, Space
  / Enter / a click chooses). The ✦ button opens the project's **기본 모델** (default model): "전역 기본값 사용" (follow
  the global default) and the models of the models tab as the same radio list, then the levels of the chosen model;
  a choice saves at once (`POST /api/projects/:id/model`). The card says which model it is, or why it cannot be used
  now (a model no provider offers any more: its sessions follow the global default). The project menu in the sidebar
  shows it too and opens this list. Each card's **워크트리** group (Stage 10.3d): what the project's new sessions
  start in and how a new worktree is made (see **New sessions and worktrees** below), each saved as it changes; a
  project that cannot have a worktree has them off, with the reason above them. The trash button deletes the project together with its sessions, the same as
  "프로젝트 삭제" in the sidebar (see below). **프로젝트 추가** opens the
  folder picker in "add" mode (it adds the project and starts no session). Under the projects, the **보관 세션** card's
  **보관 세션 정리…** (also in the launcher) opens the archived sessions' cleanup (see "Cleaning up archived
  sessions" below).
- **일반** (general): the language menu, the theme (라이트 / 다크 / 시스템) and the busy-input mode (끼어들기 / 대기열,
  the same setting as the toggle above the composer). These three are kept in this browser's `localStorage` only.
  When supervised (`serve`'s default; `/api/me` `supervised`) a **서버 다시 시작** card: after a confirmation it calls
  `POST /api/restart`, waits for a new process (`/api/me` `boot` changes; 60 s at most) and reloads that page. Other
  open tabs and devices reconnect and, when the web code changed, reload by themselves (a hidden tab once it shows);
  one with input a reload would lose (a preview's message, a commit message, an upload) shows a notice with a Reload
  button instead, until that input is gone. An **정보** (About) card shows piayn's version, the git
  commit and Bun's version (`GET /api/version`).

**The storage failed**: after one error of its database (`data/piayn.sqlite`: a full disk, an I/O error) piayn reads and
saves no session until it is started again. The bar above the composer says so in every open tab (a full disk by name:
free some space first), with **다시 시작** to the restart card above, or, with `--no-supervise`, that you restart piayn
by hand. The server logs it once and never restarts for it by itself, since the cause may still be there. One request
that fails alone shows no such bar.

**Nothing configured**: the UI opens settings > providers on load (the URL is replaced, so Back never lands on a view
that cannot send), the gear carries a dot, the footer says "모델 미설정",
the empty view offers "프로바이더 설정하기", and the composer shows "프로바이더가 설정되지 않아 메시지를 보낼 수
없어요" with send and attach disabled (typing still works; sessions can still be opened, renamed, archived, deleted).
Sending is gated on the next model's state, not on "a provider exists": with providers but no default chosen the bar
says "기본 모델이 없어요" and its link opens the model menu; with an expired sign-in it links to settings > providers.

### Model chip

**Model chip** (composer, left of the hint; on phones on its own line under the text): this session's model and its
thinking level when not off; outlined while the session has its own model, amber when it cannot be used. It opens the
model menu described under **Providers and models** (Esc closes it and returns to the chip); for a CLIProxyAPI model
that has it, a **속도** row (표준 / Fast / Ultra Fast, this session only) under the thinking level, with a warning
that it costs more. Picking a model with no
session open creates the session first, like a first attachment.

### Language

**Language**: picked automatically from the browser's languages (`navigator.languages`: `ko*` → 한국어, `en*` →
English, `ja*` → 日本語, any `zh*` → 简体中文; nothing matching → Korean). The language menu in settings > general and the one
on the login card override it; the choice is remembered in `localStorage` (`piayn-lang`) and in a cookie of the same
name, and sets `<html lang>`. The page carries one dictionary: the server picks it by that cookie, else by the
browser's `Accept-Language` (the same mapping), else Korean. Another language's dictionary is fetched when it is picked
(the switch comes with it; if it cannot be fetched the language stays); a saved choice the page did not come with is
fetched before the app shows. Switching re-renders in place without a reload: the open session, its stream, the composer text,
attachment drafts, open tool cards and the scroll position are kept. Dates and times use `Intl` for the language
(relative times, "yesterday 11:20 PM", dates), numbers `Intl.NumberFormat`. Server errors carry a stable `code`
(plus `params` where the text needs values) and an English `error`; the UI shows the code in its own language and
falls back to the English message only for codes it does not know; chat notes the server adds (model error, cut-off
answer, summary, fresh context) carry a `code` (+ `params`) the same way, with the English `text` as fallback. Server
log lines stay English.

### Theme

**Theme**: dark by default; settings > general picks light, dark or system (follows the OS's
`prefers-color-scheme`, live), remembered in `localStorage` (`piayn-theme`: `light` / `dark` / `system`); `theme.js`
applies it before the first paint. The browser's `theme-color` follows the effective theme.

### Layout

**Layout**: 272px sidebar on desktop (the panel button collapses it); below 900px it is a drawer (menu button,
scrim, Esc). `viewport-fit=cover` plus `env(safe-area-inset-*)` paddings keep the composer clear of notches/home bars.

### Projects in the sidebar

**Projects** (see the project notes near the top: each session lives in one project folder, the tools see only that
folder): the sidebar has a segmented switch **최근 | 프로젝트 | 보관됨** (a radio group: arrow keys switch). 최근 is
the day-grouped list below; 프로젝트 shows one group per project, in the order the projects were added, each group's
sessions in the order they were made, newest first (sending a message moves no row there; 최근 is the list by activity), each header with the project's color square, its name, its `~/path` (full path in the
tooltip), a **+** (a new session in that project), a **⋯** menu and a chevron that folds the group (folded groups
are remembered in `localStorage` `piayn.closedProjects`). The **⋯** menu (arrow keys move, Esc closes) offers
**프로젝트 설정** (settings > projects) and **프로젝트 삭제**: an in-app confirmation names the project and how many
sessions (active and archived) will be deleted with it, and says the folder and its files stay, except its sessions'
own worktrees: how many of those folders go and, added up, the uncommitted changes and the env files git ignores in
them (and how many could not be checked: at most 3 at once, none started after 6 s), the worktrees agents made among
them; and, when there are some, how many of its sessions in the trash go for good with it, how many memory notes and
how many MCP servers added to the project (their settings and secret values) (Stage 13.1e); asked again after a delete
that could not finish, how many of its deleted sessions are still being cleaned up, with what their worktrees would lose;
that another worktree inside one of them may keep its folder; and, when the project's SSH host is not connected, that
their worktrees and uploads stay on the host (Stage 13.2a). When something may have stayed on the disk, the result says of how many sessions. Confirming deletes
the project and all its sessions (`{sessions: "delete"}`; refused while one of them is working, or when the counts changed meanwhile; they skip the trash: their worktrees and uploaded files go at once). The active list holds only the 200 most recent sessions, so while it stopped short (the server's `more`)
each expanded group also loads its project's own list (`GET /api/sessions?project=<id>`, again on every list refresh)
and shows "Loading sessions…" rather than "No sessions" until it arrives; 보관됨 is one flat list of archived sessions. 최근 / 프로젝트 is remembered
(`piayn.sideView`), 보관됨 never is. A project whose folder cannot be used now shows a warning icon and its **+** is
disabled, with the reason in the tooltip. Every session row starts with its project's color square (tooltip: the
project). Colors are one of eight names, `data-color` on the element and a `--proj-<name>` token per theme (no inline
styles: the CSP stays `style-src 'self'`); automatic colors hash the folder name exactly like the server.
**새 세션** (and its button in the phone top bar) creates the session in the open session's project, else in the most
recently used project; its tooltip names the target ("새 세션 (app)"). With no usable project (none added yet, or
every folder missing) it opens the folder picker with "프로젝트를 먼저 추가하세요" above it, and the session starts in the
folder you open there. A first message, an attachment or a model choice with no session open uses the same target
(and the same prompt; the typed text stays). The chevron next to it opens the **project chooser**: every
project (a click starts a session there; the target is checked) and **프로젝트 추가…**, which opens the folder picker.
The top bar shows a **project chip** before the title (the open session's project, or with none open where the next
session goes; only the square below 600px); clicking it shows that project's group in the 프로젝트 view. The session
search also matches the project name and path; in the 프로젝트 view its results are one flat list.

### New sessions and worktrees

**What a new session starts in** is each project's choice (Stage 10.3, D484; Stage 12.4m, D638): settings > 프로젝트 >
the project's **워크트리** group, **새 세션**: **이 폴더** (the project folder), **새 워크트리** (a git worktree of the
session's own, `<project>/.piayn/worktrees/<session id>` on a new branch) or **매번 묻기**. It is stored on the server
(`projects.json`), so every device and tab follows it. A project whose choice was never made asks each time when it can
have a worktree (its folder is the top of a git repository with a real `.git` folder and a commit — checked again about
every 30 seconds, on an SSH host there) and starts in its folder otherwise, without asking; a choice made in the
settings (이 폴더 too) stays. The old browser-wide "Own git worktree" option is gone: its `localStorage` key
`piayn.ownWorktree` is removed, and a browser where it was on says once that the choice is now made per project.
The quick ways (a project's **+**, **새 세션** and **Alt+N**, the launcher, the project chooser) follow the project's
choice; with 매번 묻기 they open a small menu — under the **+** or **새 세션** that was pressed, under **새 세션** for
Alt+N, the launcher and the chooser — with **이 폴더**, **새 워크트리** (made by the project's worktree settings: base,
copy, setup command, branch prefix) and, after a line, **워크트리 설정…** (the **새 워크트리 세션** sheet below). One
click (or ↑ ↓ and Enter) makes the session; Esc closes the menu. A first message typed with no session open starts in
the folder. A project that cannot have a worktree gets a normal session instead and a notice says why.

**Choosing for one session**: the project menu (the sidebar's and the project header's **⋯**) and the launcher have
**새 워크트리 세션…**, which opens the sheet whatever the project's choice. The home view's composer has a chip (**이
폴더** / **새 워크트리**; its menu ends with **워크트리 설정…**): it chooses for this tab's next session in that
project only, and 워크트리 설정… opens the sheet with **적용** in place of **만들기**. A fork's or resend's "별도 git
워크트리" box starts checked when the project's choice is 새 워크트리; that worktree starts from the source session's
folder (its HEAD and changes) and takes the project's file copy, branch prefix and setup command.

**The sheet** (a glass sheet; Esc or its × closes it, Enter presses its button) starts at the project's settings and
changes them for this session only: the project (another can be picked), **기준** (the base: the current HEAD, the
default branch (the remote's `HEAD`, e.g. `origin/main`) or a local or remote-tracking branch, in their groups; the
list is what git has locally, never the network), **원격에서 먼저 가져오기** (with a remote-tracking base only),
**변경 옮기기** (from the current HEAD only), **무시된 파일 복사** and **설정 명령** on or off (what is copied and
run stays the project's settings) and **새 브랜치** (empty: the project's prefix + the session's number; a name in
`piayn/` is refused, and an existing one says so). A refusal stays in the sheet. With more than 9 branches to pick,
기준 (here and in the settings) is a button that opens a search box over the list (typing narrows it, asking the
server again when its list was cut; ↑ ↓ move, Enter picks, Esc closes only the list). Under the copy box (here and in
the settings) a preview says what the copy would take now: **복사할 파일 n개 (size)** ("over" past 1000 files),
the names on a click, and that files the new worktree's base does not ignore are left out when it is made (see the
security note).

**The project's 워크트리 settings** (`GET` / `POST /api/projects/:id/worktree`):

- **기준**: as in the sheet; default the current HEAD. Any other base starts the new branch at that branch's commit
  (no upstream is set).
- **원격에서 먼저 가져오기** (default off; a remote-tracking base only): when a worktree is made, one `git fetch` of
  that branch from its remote first (20 s at most). A fetch that fails (offline, a sign-in, too slow) does not stop
  it: the worktree starts from what was fetched last and a note says so. Listing branches, opening the sheet or
  settings and saving never fetch (see **New worktrees: fetch, setup command, file copy** under Security model).
- **변경 옮기기** (default on; from the current HEAD only): the folder's uncommitted changes and its new files (not
  ignored, 50 MB together at most) go to the new worktree.
- **무시된 파일 복사** (default **끔**): **자동** copies what the repository's `.worktreeinclude` at the project's top
  names (gitignore syntax; 64 KB and 1000 lines at most), or without one the env files git ignores (`.env`,
  `.env.local`, `prod.env`, not `.env.example` and the like); **직접 적기** takes up to 20 patterns written here
  instead (one per line, gitignore syntax, `!` leaves one out). Only files git ignores in the project folder **and**
  in the new worktree (by its base's `.gitignore` files) are copied, so a copy never becomes a new file a commit
  picks up; regular files only, never over a file that is there or through a link, never `.piayn/` or `.git`, 1000
  files and 50 MB at most. The session's meta lists the copies, so the delete confirmation does not count a copy that
  is still the same as its original as lost.
- **설정 명령** (none by default; 4000 characters at most): a shell command run once in the new worktree, as a `!cmd`
  (by the shell of the computer the project is on; its output is a command card titled 설정 명령), 10 minutes at
  most (`timeoutS` 10–3600 through the API). It is written only here: piayn never runs a file of the repository for
  it (`conductor.json`, `.cursor/worktrees.json` and the like) and a request can only turn it on or off. It gets
  `PIAYN_ROOT_PATH` (the project folder), `PIAYN_WORKTREE_PATH`, `PIAYN_SESSION_ID` and `PIAYN_BRANCH`, so
  `cp "$PIAYN_ROOT_PATH/.env" .` or `bun install` fit. The first message waits for it; the run bar above the composer
  says **설정 명령** while it runs and its stop button stops it (`POST /api/sessions/:id/shell/stop`). A failure, a timeout or a stop is its card's, never the session's;
  one a server stop cut short leaves a card saying so. Forks and resends with a worktree run it too.
- **브랜치 앞부분** (default `piayn/`, 40 characters at most, no other prefix in `piayn/`): a new branch is the prefix +
  the session's number. The worktree is made on `piayn/<id>` and its branch renamed after; a rename git refuses keeps
  `piayn/<id>` and says so.

**While it is made** the session is there at once (a message sent meanwhile waits), and the header pill says the
step: fetching, making the folder, copying files, running the setup command. At the end one info line says what did
not go as asked (new files too big to carry, a failed fetch, ignored files not copied, the branch name not taken, a
setup command that failed, timed out or was stopped). A worktree that cannot be made deletes the session again. An SSH
remote project works the same way on its host (the fetch with the host account's git and network). PiP's
`session_start` takes `worktree` (left out: the project's choice) and a `base` by name (`main`, `origin/main`).

### Folder picker

**Folder picker** (a modal over everything, settings included; Esc, ✕, 취소 or the backdrop close it, focus returns
to what opened it, Tab stays inside): places on the left (홈, 컴퓨터 `/`, the projects, the last 8 folders browsed in
this browser, `piayn.pickerRecent`), on phones a full-screen sheet with the places as one scrolling row. A breadcrumb
path bar (`~` inside home, else `/`) with a parent button; the pencil (or `/`, `~`, Ctrl+L, outside a text field)
types a path, and a path that does not exist offers "<path> 만들기". The list shows the folder's subfolders
(`GET /api/fs`; links marked, projects with their square and name): a click selects, a double click opens, a tap
opens on touch screens; keyboard: arrows / Home / End move, Enter opens, Space selects, Backspace or Alt+↑ goes up,
typing letters jumps to the first folder whose name starts with them, Ctrl+Enter (⌘+Enter) presses 열기. Every
listed folder can become a project but `$PIAYN_HOME` and piayn's own folders in it (refused); for one that holds them
(`~`, `/`) the first 열기 shows a warning in the picker and a second 열기 of that folder adds it (Stage 6.5i). One
piayn cannot write to says so in its tooltip and footer.
**숨김 폴더 표시** (remembered, `piayn.pickerHidden`) lists dot-folders; **새 폴더** creates one inside the shown
folder (`POST /api/fs/mkdir`) and opens it. The footer shows the folder **열기** would use (the selected one, else
the shown one) and whether it is read-only for piayn; 열기 adds it (`POST /api/projects`; a folder that already is a
project is used as is) and starts a session there. Answers to an older browse request are dropped.

### Sessions

**Sessions**: title (from the first message; "새 세션" until there is one) and relative time in local time ("방금",
"N분 전", "N시간 전", "어제 오후 11:20", "10월 3일", older years "2025. 12. 31."), grouped 오늘 / 어제 / 지난 7일 / 이전.
The search box filters the list; Enter opens the first match, Esc clears it.

### Launcher

**Launcher** (**Cmd+K** on macOS / **Ctrl+K**, or the button next to the search box): one box that fuzzy-searches the
sessions, the projects and actions (new session, new session in a project, add a project, settings tabs, appearance,
keyboard shortcuts; with a session open also find, Changes, export, instructions). ↑/↓ move, Enter runs, Esc closes;
start with `>` for actions only, `@` for sessions, `#` for projects. Client-side only (no route).

### Keyboard shortcuts

**Keyboard shortcuts** (judged by the physical key, `KeyboardEvent.code`): **Alt+1…9** opens the n-th session the
sidebar shows, **Alt+N** a new session, **?** (outside a text field) lists the shortcuts. No Alt shortcut with AltGr,
nor on a Mac while typing (Option types characters there).

### Appearance

**Appearance** (설정 > 일반, saved in this browser: `piayn.font`, `piayn.width`, `piayn.density`, applied before the
first paint by `theme.js`): text size S/M/L (the transcript and the message box), content width normal (720 px)/wide
(1040 px, the default since Stage 12.0c; a `normal` saved before then follows it unless chosen again)/full,
density comfortable/compact, and the glass of the sidebar, the top bar, the message box and the menus: 투명 효과
자동/줄이기 (`piayn.transparency`: reduce makes them opaque) and 대비 자동/높게 (`piayn.contrast`: more makes them opaque
with strong edges and darker faint text); 자동 follows the OS (`prefers-reduced-transparency`, `prefers-contrast`). The relative times refresh every minute by changing only their text (focus, selection and the
search box are untouched). The URL `#<id>` reopens a session on reload, also one older than the list (the list
holds the 200 most recent active sessions, up to 5000 conversations scanned; an id outside it is checked with
`GET /api/sessions/<id>/state`). Only a **404** drops
the `#id` (the newest session opens instead, and no event stream is opened for it); a **401** keeps it and shows
the login form (the session opens after signing in); any other failure (network, 5xx) keeps it and shows an error
instead of silently switching. When the hash changes again while the list or that check is still loading (fast
back/forward), only the latest hash is opened. The header title follows the session's title as soon as it is known
(from the first message, then from the list).

### Session actions

**Session actions**: each row has a ⋯ menu (always visible on touch devices; on hover, keyboard focus and the open
row otherwise; arrow keys / Home / End move through it, Esc or Tab closes it) with 이름 바꾸기 / 보관 (보관 해제
for an archived one) / 삭제. 이름 바꾸기 edits the title in place (Enter or leaving the field saves, Esc cancels);
clicking the header title does the same for the open session. A title is 1–80 characters after collapsing
whitespace; once renamed, the first message no longer sets it, and renaming does not move the session in the list.
The 보관됨 view of the sidebar switch shows the archived sessions instead.
An archived session stays openable (its `#id`, the archived list) and shows a 보관됨 pill in the header; sending it
a message brings it back to the list. Archiving does not stop a running session. 삭제 asks for confirmation
(`confirm()`, noting that a running task is stopped and that the record stays in the server's data file). A session in
its own git worktree: the confirmation also says that the worktree folder goes (its branch and commits stay) and what
goes with it: how many uncommitted changes (tracked files changed, new files git does not ignore) and the env files
git ignores (`.env`, `.env.local`, `prod.env`, also inside ignored folders, not in `node_modules`, not the templates
`.env.example` and the like; how many and the first three paths). It is looked at with piayn's own git on this computer (an SSH
project's on its host), at most 8 s; a part that could not be checked (git failed, too slow, over 1000 env files) says
so, never "nothing", and an answer later than about a second shows "checking" first. 삭제 still deletes: the
lines warn, they do not refuse. Another
tab showing the deleted session drops it with a notice (its event stream ends with `event: gone`). Rename and archive
are not part of the live state (the session's meta document is not in the SSE view): other tabs show them on their
next list refresh. A tab whose live connection goes quiet without an error (a network change, a laptop or phone that
slept, a proxy that dropped it) notices by the server's pings, every 15 s: one that hears nothing for about 40 s (or
nothing at all in its first 10 s) connects again by itself, and so does a tab shown again after it missed them; the
open session gets only what changed meanwhile. Opening an `#id` that is in neither list loads the archived list once (so a reloaded archived
session shows its renamed title and the pill). Known limit: a session outside both lists (beyond the scan window)
shows its first-message title in the header, not a later rename.

### Cleaning up archived sessions

**보관 세션 정리** (Settings > 프로젝트's 보관 세션 card, or the launcher) is a sheet over the app for the archived
sessions of every project that were not used for a while: **마지막 사용 뒤** 7일 / 30일 (the start) / 90일 / 전체
(by the session's last activity, the oldest first, at most 500: the rest wait for another round, the sheet says so).
It lists them (title, project, last use; a worktree's branch, its size and what it holds: uncommitted changes, env
files git ignores, or "확인 못 함") and adds them up: how many have worktrees and their size on disk, the uncommitted
changes and env files that would go with them, the worktrees it could not check or measure. The sizes and the looks
run on this computer (an SSH project's on its host: `du -sk` and the git commands of the delete
confirmation), at most 3 at once, 5 s a size, none started after 15 s. Two ways: **워크트리만 지우기** removes their
worktrees as "Remove worktree" does (the sessions stay, working in the project folder; a branch
with commits of its own stays, the others go too)
and **세션까지 지우기** deletes the sessions as 삭제 does (into the trash: their worktrees and uploaded files go when they are deleted for good). Each asks in
the sheet first, with the same lines as the delete confirmation (Esc goes back to the list), then works through them
ten at a time with its progress, says how many went and how many stayed (a session working, a worktree another
session works in or one in the trash worked in, or one changed meanwhile: no longer archived, deleted) and looks again. Esc or 닫기 closes the
sheet (not while it works).

**임시 파일** (Stage 12.1v; the sheet's fourth kind, or Settings > Projects > **임시 파일 살펴보기**): every project's
sessions' temporary folders (`.piayn/tmp/<session id>`, see the data table), the most recently changed first — the
session's title (**지워진 세션** for one whose session is gone; marked when it is in the trash or working), its project,
size, number of files and last change (a folder past 20,000 entries or 3 s is shown as "at least"). Folders of sessions
not in use start ticked; **고른 것 지우기** asks first — a live session's folder with a warning that a command of it may
be writing there — then removes them and looks again. A project on an SSH host is listed from its host when it is
connected; one that is not gets a line of its own (its host is not connected) and is not waited for (Stage 12.3g).

**Worktrees an agent made** (Stage 12.9): a git worktree the agent makes itself (`git worktree add` in its bash, a
script's bash, a background task or a `!` command) is recorded on the session that ran the command, a subagent's or
a team member's on its own session. It goes with that session: when the session is deleted for good (its 7 days in
the trash are up, or **Delete for good**) the worktree folder is removed like the session's own worktree, uncommitted
changes in it too; its branch the agent made with it goes only when it has no commits of its own. The delete
confirmation says how many worktrees go that way (the session's own, the ones its agents made, its subagents' and
those of team members in its worktree) — to remove them now, delete the session for good in the trash. One a session
made inside its own worktree goes too. While another session works in one of these folders, or is in the trash and could
still be restored to work there, the folder stays; it goes when that session is gone (Stage 13.2v). One that was
added as a project, or holds one's folder, stays for good: it is yours, also once that project is deleted (Stage 13.3a). Any other worktree in there that still has something to lose, or a lock, when the
trash period ends keeps the session's worktree folder; removed or cleaned up before then, the folder goes with the
changes in it, so the confirmation always says what the folder itself would lose. Settings >
Projects > **워크트리·브랜치 살펴보기** shows them as **에이전트가 만든 것**, each with the session that made it (live,
in the trash or deleted), and that branch with it; a folder a session in the trash worked in says so and is not ticked
(Stage 13.3a: a restore does not bring it back), nor is the folder of a project in the list; a clean one can be removed there by hand, one with changes whose
session is live is removed in a terminal, one whose session is in the trash or deleted shows what it loses before it
is removed. A
worktree made before this, or by hand, is not recorded and stays under **piayn 밖**.

### Find in session

**Find in session** (Stage 2.5i): **Ctrl+F** / **⌘F** (or the open session's ⋯ menu > 세션에서 찾기) opens a find bar
under the top bar. The server searches the whole history (`GET /api/sessions/:id/search`), so matches in earlier
history and in folded cards count too; the count shows how many, Enter (↑) goes to the next older match and
Shift+Enter (↓) to the next newer one, loading earlier history until it is shown, unfolding its tool group and card,
outlining it and scrolling to it; the line under the bar shows who said it and the snippet. Every hit in the shown log
is highlighted (CSS Custom Highlight API; browsers without it get the outline only). Esc closes the bar; Ctrl+F again
while its box has focus is the browser's own find.

### Chat log

**Chat log**: updated in place by item key (tool call id + offset), so open/closed cards, text selection and the
scroll position survive the full state the server sends on every change; auto-scroll only while at the bottom.

### Answers

**Reply to a passage**: select text inside one answer and press **Reply** over the composer; the passage waits in a
strip above the box and goes first in your next message as a `> ` quote. Reply again to stack more (up to 10, each
with its own ×, "Remove all" from two on; they stay through a reload, in this browser per session); they go out in
order, one quote block each. A quote cannot go with a `/command` or `!command`. With PiP on, **Send to PiP** beside
"Remove all" moves them all over PiP's box (none when PiP would then hold more than 10).

**Answers** are rendered as a small markdown subset (headings, lists, quotes, bold/italic/strike, inline code, fenced
code blocks, links, hr, GFM tables) built only with `createElement`/text nodes, never by parsing HTML; links are http(s) only and
open with `rel="noopener noreferrer"`. Tables: a header row plus a `---` / `:---` / `---:` / `:---:` delimiter row
(same cell count), outer pipes optional, `\|` for a literal pipe, inline markdown in cells, short/long rows
padded/truncated to the header; shown in a horizontally scrollable box; linear on huge input (more than 128
columns stays text); while streaming, a table appears once its delimiter row is complete. Masking happens on the server before rendering, so the renderer sees
`[REDACTED]` as ordinary characters: it is shown as that text, brackets included, and markdown around it applies
as usual (`**[REDACTED]**` is bold, inside backticks or a fenced block it is code). Like any `[label](url)`,
`[REDACTED](https://…)` becomes a link labelled "REDACTED"; a bare URL containing a masked part (e.g.
`https://user:[REDACTED]@host/`, `?token=[REDACTED]`) is linked with the masked text in its href, never the
secret. A bare URL is linked up to 2048 characters after `https://` (the rest stays text); a `"` ends it. Code blocks have a
copy button: `navigator.clipboard` in a secure context, else (plain http on the Tailscale IP) a hidden textarea +
`document.execCommand("copy")`. Fenced code is **syntax-highlighted** offline (no library) by the fence language:
js/ts (jsx, tsx, mjs…), json, py, sh/bash/zsh, go, rust, css/scss, html/xml/svg, diff/patch, yaml, sql, java,
kotlin, c, cpp (c++), csharp (cs), php, ruby, toml, swift, lua, dockerfile, makefile; anything else is plain text
(files by extension or by name: `Makefile`, `Dockerfile`, `Gemfile`…). It is built only from `<span class="hl-…">` and text nodes with a fixed set of class names
(nothing taken from the input), in one linear pass, and skipped above 20,000 characters or 1,000 lines (the cap
also bounds the cost of re-highlighting a block that is still streaming). Known limits: JS regex literals are not
recognized (a `/"/` colors the rest of that line as a string), `${}` inside template strings is not parsed. Code
blocks longer than **40 lines** are folded to their first 20 lines behind "전체 N줄 보기" / "접기". A block that is
still streaming stays open (with "접기"), so its progress stays visible, and folds once when its fence closes; a
fold you set by hand (open or closed) is kept across re-renders and when the fence closes. While an answer streams
only the open fence is highlighted again on each update: finished code blocks whose source did not change are not
rebuilt. Copy always copies the whole block.

### Tool cards

**Tool cards** (Lucide icons, verb, target, `L10–20` chip for ranged reads, `+N −M` for edit/write, status badge):
collapsed once done, expanded while running and on error/interrupted; a card you toggled keeps your choice.
`edit`/`write` show a line diff (up to 400 lines per hunk). `write` content is highlighted by the file's extension
(one pass over the shown lines, so multi-line strings and comments are right); `edit` diffs are not (they join
removed and added fragments, so a string opened in a removed line would color the added ones).

### Script cards

**Script cards** (code mode): the summary shows **스크립트**, the script's first line and the number of tool calls;
inside, the script highlighted as JavaScript (copy button; folded over 40 lines), then one row per tool call the
script made, in call order (status icon, the tool's icon and verb, its target such as `$ command` or the path, the
duration, a **실패** / **취소됨** badge; an error's text under the row, folded when long; a running `bash` shows its
output tail), then the script's output. Rows update in place while the script runs (at most 256 rows; the rest are
counted).

### Usage meter

**Usage meter** (top bar): session totals from pi-durable's `pi.usage` ledger (every response and compaction
summary): "입력" (uncached input) · "출력" · "캐시" (cache reads) · cost (only when prices are known and the
total is above 0). Then the context fullness as a small ring and %: the newest response's total tokens plus estimates
of the messages after it (pi-ai's `estimateContextTokens`: a response that ended in an error or was cut off is not
taken as the measure; only responses after the compaction head count, so a compaction resets it at once, even while
idle), against the model's `contextWindow` from models.json (128000 when omitted; the stub has 200000). pi-durable's
own choice to compact also takes such a cut-off response's usage, so after one the meter can show more or less room
than compaction sees, until the next finished answer. Past the background-compaction threshold (window − 16384 −
32768) the ring says "곧 참", past the blocking one (window − 16384) "가득", from pi-durable's default compaction
policy, or from `data/compaction.json` (below) for the session's model. Below 900px only the ring and % show; the
tooltip has the full numbers and the cache hit rate: cache reads among all input tokens (uncached + cache read +
cache write).

**A click on the meter** opens the session's **개요** (overview). Its **이 세션** group shows the context in full
under the **컨텍스트** row (Stage 10.4k): the total against the window and the model, a bar with both compaction
points and their legend, how much of it is estimated, a warning past the auto-summary point, what takes it (the
system prompt by section, tool definitions by source, an earlier summary, messages, tool outputs by tool, images;
folded parts open) and the biggest tool outputs (a click shows that card; on a phone it closes the overview first),
with **요약하기** and **새 컨텍스트** on the row; under the **사용량** row the session's totals (input, output, cache
read and write, cache hit, the estimated or billed cost). There is no separate context panel and no 자세히 button any
more: the meter is the way in (a session without usage opens the overview from its ⋯ menu).

**When a context compacts** (`$PIAYN_HOME/data/compaction.json`, optional; no settings page): pi-durable's compaction
settings in the shape of Pi's `compaction` settings. `reserveTokens` (room kept free: compaction blocks above the
model's window minus it, default 16384), `keepRecentTokens` (what a summary keeps verbatim, default 20000),
`backgroundTokens` (compaction starts in the background this far below that, 0 = never, default 32768; without a
general `reserveTokens` each model keeps room for its summary: its whole output up to 32768 and a quarter of its window,
at least 16384 — but a model with a window under 65536 keeps a quarter of it, so a small window still has room left) and `enabled`
apply to every model; `modelOverrides`, keyed by the exact `provider/modelId`, gives one model its own values (the
fields it leaves out are the general ones), e.g. to compact a model with a large window much earlier:

```json
{ "modelOverrides": { "openai-codex/gpt-6.1-sol": { "reserveTokens": 350000 } } }
```

A value that is not valid (not a whole number of 0 or more, `enabled` not true/false, a name without a provider) is
left out on its own and the server log says so once; the other values still count. A file that is not JSON counts as
none. The server reads it again when it changes: an edit applies to the next request, with no restart. PiP's own
summary uses its model's `reserveTokens` too.

### Answer speed

**Answer speed**: every model stream is timed (time to first token; output tokens a second after it, from streams of
at least 250 ms). A finished answer shows it small beside its time ("42 tok/s", or "TTFT 450ms" for one that came in
one flush; every figure in the tooltip), and the working line shows the current run's latest answer's.

### Working state

**Working state**: a "Thinking…" shimmer while the agent is busy without streaming text or a running tool (placed
above any queued messages); a suggestion screen for an empty session; Stop shows while the agent works (in place of
Send while the composer is empty). **Send keys**: Enter (and Shift+Enter) is a new line; **⌘+Enter** on a Mac,
**Ctrl+Enter** elsewhere sends; IME composition never sends. On a touch screen (a phone or a tablet, even with a
hardware keyboard) no key sends: only the Send button. The PiP panel's composer works the same way. There is no
setting for this.

**Tool lines**: each tool call in the log is named by the tool the model called (`bash`, `read`, `edit`, `write`,
`codemode`, `subagent`, an MCP tool by its server's tool name), in every UI language; two or more calls in a row fold
under one line in the UI language: one built-in tool alone as a sentence (`Ran 4 commands`, `Read 3 files`), several
as a word and count each in the order first called (`Command 2 · Script 1 · Write 1 · Subagent 1`; an extension's or
MCP tool by its name; read, edit and write count a path once). Thinking shows as `Thinking…` while it streams and `Thinking · 2s` after. The
state words (running, failed, stopped) follow the UI language.

### Attachments

**Attachments**: the paperclip button (file picker, several at once), pasting files (screenshots get a
`paste-YYYYMMDD-HHMMSS.png` name; text pasted along with them is pasted as usual) and dropping files anywhere on the
page (a drop outside the composer never opens the file). Each file is uploaded at once, one at a time per tab, into
`<project>/.piayn/uploads/<session id>/` (a session is created first when none is open); chips above the text show 준비 중… /
업로드 중 N% / the size and a server thumbnail for images, or the error (by its code, in the UI language) with 다시 시도
(network, busy) and 첨부 빼기. Send is disabled while an upload runs or one failed. The draft (attachments and the typed text) is per
session and kept in this browser's `localStorage`: a reload shows the typed text (up to 50,000 characters), the long
pastes and the uploaded attachments again (those whose file is still in the project and not sent yet); a file still
uploading, or whose upload failed, has to be attached again. (Text typed with no session open moves into the session that
opens next, unless that one has a draft of its own: then both stay, a notice says so, and the text is back in the box of
the next session you make with New session, or when no session is open. Each tab keeps its own such text and long
pastes over a reload, in its `sessionStorage`; a new tab shows the ones stored last. When one tab's session takes them,
they leave every other tab that shows the same ones, and a notice there says so; text that only reads the same stays.)
The draft also survives a failed send; a message sent while the first attachment is still creating the session
waits for that session instead of creating a second one; removing a chip leaves the file in the project. A message may be
attachments only. The agent gets the paths in a note (with the original names); images also as images when the
model takes them, otherwise a gray notice says only the paths were sent (the paperclip tooltip says so too). Sent
messages show image thumbnails (a link opens the full image) and file chips above the bubble.

On an Ask card you can pick any number of a question's answers, write your own words, or do both (since Stage 13.1a, for
every question); a second tap takes a pick back.

An Ask card's picks and own words not sent yet are kept in this browser's `localStorage` (`piayn.ask.<session id>`, the
newest 8 cards of a session, 7 days), so a reload, the tab opened again or a server restart shows them again; they are
forgotten once the answer is sent, the call ends or the session is deleted (own words are kept unmasked, as drafts are).
The card itself is kept by the server with the waiting call: a restart shows the same card at once and you can answer
it right away (nothing is asked again). A card shows whoever started the turn (since Stage 10.6k): a lead woken by a
team member's answer, a webhook, a schedule or a background task's report asks you on a card as well, and its session
is marked as asking in the list, the tab title and Needs you, so you find it without having the session open. Only a
message you write in that session's chat declines the card ("chat"); a member's next report, a webhook or another
report arriving meanwhile waits behind the card and reaches the model after your answer.

### Long pastes and long messages

**Long pastes and long messages**: pasted text over 1000 characters or 20 lines goes into the composer as a
`[Pasted #1: 300 lines]` token (a hint line says so); the text is kept with the session's draft (in this browser's
`localStorage`, so a reload keeps it) and goes out in full in the token's place when the message is sent (commands
too). The text is kept until the message is sent, so a token deleted and brought back (undo, cut and paste) still
expands. A sent message over 600 characters or 15 lines shows folded to its first lines, with Show more / Show less
(only when it does not fit anyway); find in session unfolds it.

### Busy input

**Busy input**: a message sent while the agent works goes in the default mode, set in settings > general > 작업 중에
보낼 때 (지금 반영 = steer, the default, or 끝나고 = queue; this browser, `localStorage` `piayn-busy-mode`); a queued
message is a chip in the message box with its own mode menu, and the count with 모두 취소 sits in the box. A message
sends in that mode (⌘/Ctrl+Shift+Enter, or **Alt+Enter**, sends one the other way: queued when steer is the default,
steered when queue is; a send that interrupts is never swapped): 끼어들기 (`steer`) is placed right after the current tool round, inside the running answer; 대기열
(`followUp`) runs after the answer ends, one per turn, in send order. The third choice, Interrupt (`interrupt`), stops
the running answer at once (its tool run too, "Stopped.", a goal loop ends as on Stop) and sends the message first; the
messages already queued (yours, a team's, a schedule's, a webhook's, subagent reports) stay queued behind it in their
order and modes (a subagent's parent, a team's lead or PiP that sent one of them gets its answer back when it comes,
as without the Interrupt, not "stopped"); a code mode change made meanwhile applies from that message, as for a send to an idle session. The send answers once the message went (a retry of the same send stops nothing more); if it could
not go, the composer says so and keeps the text. Queued bubbles are dimmed with their mode
(끼어들기 대기 / 대기열) and an x that withdraws one; 모두 취소 withdraws all (a message already placed cannot be
withdrawn: a soft notice says so). On a phone the bar stays one line: its labels never wrap, the count shortens with
an ellipsis if it must, and on a low screen (480 px tall or less: a phone's keyboard up) the message box shows two lines
of text (the rest scrolls inside it) with tighter spacing, so the chat keeps some room; there the top bar is one row
(the meter, Changes, PiP and the work and schedule chips come back with the keyboard down; the session menu, the
launcher and Alt+A reach them meanwhile), and on a phone the model and plan chips under the box and the subagents
line wait too (/model, /plan and the session menu still work). Withdrawn text is not put back into the composer (the bubble shows display-masked
text). Queued text is shown up to 4000 characters; at most 10 messages can wait (the 11th send is refused, the text
stays in the composer). **Esc twice within 1 s** stops the run: not during IME composition, not on key auto-repeat,
not while idle; the Esc that closes the drawer or clears the search box does not count; the first press shows a hint.
**Stop and Esc Esc hold the queued messages** instead of dropping them (also a Stop by PiP's `session_stop` and a
spend limit's stop; the hint and the Stop tooltip say so while some are queued): the queue bar's held group, above
the Steer / Queue toggle, says how many wait, with **View** (each one's start, who it is from: you, a team member, a schedule, a webhook, subagent
reports, PiP, a background task, PR watch, the parent agent or unknown, and its mode) and **Send all**; in the list each one has
**Send**, **Edit** (your own messages only: back into the message box, its files too) and **×** (cancel sending it,
as for a queued one). Sending
goes in their order, each as it was queued (its mode; a webhook's or a team's message keeps its author), and only when the queue has room for them. Held messages stay
across a restart; nothing else sends them. A message that comes meanwhile (yours, a report, a schedule) goes as usual
and the held ones go after it when sent. The goal loop ends with the Stop and is not brought back by Send. PiP's own
conversation, an Interrupt's stop and an agent stopping or deleting its subagent still withdraw the queue. A subagent
whose parent's message is held tells the parent at once; once you send it, its answer comes back as any other (if you
cancel it, the parent hears that). The same goes for a team member holding its lead's message and a session holding
PiP's: the lead (or PiP) is told it waits, not to send it again, and gets the answer once you send it.

### Adding or translating a language

The dictionaries are `public/i18n/<locale>.js`; `public/i18n/ko.js` is the source and documents the format at its top:
one flat object of `"namespace.name": "text"` in `// ---- <feature>` sections, `{name}` placeholders (keep
each one, same name), ICU-lite plurals `{count, plural, one {# file} other {# files}}` (`#` is the formatted count;
`other` is required; the categories are `Intl.PluralRules`' for the locale), plain text only (never HTML), keys marked
`SHORT` must stay short for phones, and `lang.name` is the language's own name. A missing key falls back to Korean,
then to the key itself.

New keys go in their feature's section in all four files. A new feature adds its own `// ---- <feature>` section
(lowercase, `a-z0-9-`) at its alphabetical place, never at the end of the file: two features built at once then touch
different lines.

To translate an existing locale, edit its values. To add a new one (e.g. `fr`):

1. Copy `public/i18n/en.js` to `public/i18n/fr.js`, change `.en =` / `["en"]` to `["fr"]`, set `lang.name` and
   translate the values.
2. Add `"fr"` to `LOCALES`, `NAMES` and `normalize()` in `web/core/i18n.ts` and to `I18N_LOCALES` in `src/web-build.ts`
   (the page names every language's dictionary by itself).
3. Run `bun test tests/unit-ui-lib.test.ts`: the tests load every locale of `I18N_LOCALES`, check that the two lists agree,
   that the new dictionary has exactly ko's keys (as a set), the same sections with the same keys, no key written twice,
   the same placeholders and an `other` form in every plural. Run `bun test tests/ui-sources.test.ts` and
   `bun test tests/web-i18n-split.test.ts` too: the first fails while `public/i18n/fr.js` is on disk but missing from
   `I18N_LOCALES`, the second checks its two parts.

## Agents, automation and extensions

A short map of the features that sit on top of the sessions above. Most of them can be turned on or off in **settings >
Extensions** (one switch per feature, global, saved in `data/extensions.json`; a change applies from each session's next
model request and reaches every open tab at once). The table lists every switch, in the order that tab shows them.
`pr-watch`, `push` and `pr-comment` show as three switches on one **GitHub** card there (each still its own switch,
with its own default and warning).

| Switch | Default | What it does |
|---|---|---|
| `context-files` | on | puts the project's `AGENTS.md` / `CLAUDE.md` into the system prompt |
| `system-files` | on | your `SYSTEM.md` in place of piayn's own instructions and your `APPEND_SYSTEM.md` at the end of the system prompt (see [SYSTEM.md and APPEND_SYSTEM.md](#systemmd-and-append_systemmd)); nothing changes until such a file exists |
| `memory` | on | project notes: the agent's `remember` tool only *proposes* a note; only notes you approve (under the call, or in settings > Memory) go into later sessions' prompts of that project |
| `session-history` | on | the `session_history` tool: the agent searches (every word), lists and reads its own session's whole stored history, also what a summary replaced, masked like the find in a session (see [Find in session](#find-in-session)); about 900 more characters in every session's prompt |
| `webhooks` | off | addresses other services POST to; each delivery becomes a session's next message |
| `pr-create` | off | a pull request from a branch piayn pushed into the repository's default branch (`/pr`): made with `gh` only after you confirm its title, description and branches; with `--auth off` anyone who can reach the server can create one under your GitHub account |
| `pr-watch` | off | watches a session's GitHub pull requests with a read-only `gh` |
| `push` | off | server-side GitHub push dialog (`/push`, session menu): previews commits, diffstat and warnings from a quarantine repository and pushes from a server mirror |
| `pr-comment` | off | the `pr_comment` tool: the agent proposes a comment on the session's PR; only a comment you approve in the confirmation dialog is posted with `gh` |
| `subagents` | on | the `subagent` tool (spawn / message / stop / list): named background helper sessions in the same project that report back to their parent |
| `team-lead` | on | while `teams` is on, a session you talk to leads: it answers first, hands long work to team members, and does not run their checks again or add reviews you did not ask for; members follow the lead's newest message |
| `teams` | off | the `team` tool: the lead starts named members, which are real sessions listed in the sidebar under their lead; a member's answer to the lead's message comes back to the lead by itself |
| `session-tags` | off | labels on sessions: chips on their rows, a filter by the list's search that keeps the sessions with every chosen tag, and the search and the launcher find sessions by them (edit them from a session's ⋯ menu or the launcher); off hides them, they stay stored |
| `pip` | on | PiP, one assistant session per server that can look after every session |
| `spend` | on | token use per day, model, session and project, estimated cost, token limits |
| `cache-keeper` | on | while a run waits on a tool call, refreshes the model's prompt cache just before it expires when that saves at least $0.05 over writing it again (pi-ai's rule; at most 30 minutes after the request; each refresh counts in usage and spend; none past a token limit); `PIAYN_CACHE_KEEPER=off` on the server turns it off whatever the switch says |
| `mcp` | off | MCP servers (stdio on the host after approval in Settings > MCP, or remote Streamable HTTP), globally or per project, and with `ssh` on also on an SSH host (see [MCP servers on SSH hosts](#mcp-servers-on-ssh-hosts)) |
| `archify` | on | the built-in Archify skill, only when a request holds `/skill:archify` (anywhere, Stage 12.7b): checked, explorable HTML diagrams and one-page explainers, kept and checked on the server (its geometry checks; no browser since Stage 10.5h) |
| `ssh` | off | projects on a host you reach over SSH (Settings > SSH): their tools, `!` commands and git run there as that account. ssh reads your `~/.ssh/config` with its `ProxyCommand`, `Match exec` and the like (since Stage 6.6c piayn no longer refuses a config it cannot check; piayn's own options come first), but the programs it starts get a small environment (`HOME`, `USER`, `LOGNAME`, `LANG=C`, `SSH_AUTH_SOCK`, and the server's `PATH`, with `/usr/bin` and `/bin`, since Stage 6.6d; no other variable): a program the server's `PATH` does not reach needs its full path (`$HOME/bin/...` works); what such a program leaves running in the background ends with the ssh that started it (since Stage 6.6e: a helper meant to stay must detach itself, as a daemon does). Since Stage 6.8l the connection to a host opens ahead when you are about to use it (the project menu lists one of its projects, a session of one opens), quietly: never with a login question (a host that asks for a password connects at the first request, as before) and a failure waits for that request |
| `lsp` | on | the `lsp` tool: agents ask a language server about code (definitions, references, types, symbols, errors) and rename symbols; an edit gets the errors it added (Settings > LSP shows the servers) |
| `design` | off | a canvas beside the chat for HTML designs Pi makes and Archify diagrams: device sizes, pinned comments you send to Pi, versions to compare and restore; each new version is checked in your open piayn tab (see [Design checks](#design-checks)) |
| `todo` | on | the `todo` tool: the agent keeps its plan as a to-do graph, which the header's work chip shows instead of its answers' checklists (see [Progress](#progress)); about 2,300 more characters in every session's prompt |
| `background` | on | the `background` tool: commands the agent does not wait for (see [Background tasks](#background-tasks)) |
| `antigravity` | off | the `antigravity` tool (with `background` on): the agent hands a whole task to Google's Antigravity CLI (`agy`), signed in as you on this computer, as a background task in the session's folder. You approve how piayn runs it (its path, permission mode, isolation, agent) and, by default, allow each run on a card; a run cut off by a server restart goes on in the same conversation at the next start (three times in a row at most). What it is sent goes to Google, which may review it; anyone who can open piayn can approve and allow runs on your Antigravity account. Sign in by running `agy` once in a terminal |
| `web-fetch` | on | the `web_fetch` tool: the agent reads a public web page as Markdown, part by part (see [Web fetch](#web-fetch)) |
| `web-search` | off | the `web_search` tool: the agent searches the web through your own SearXNG and gets a list of results (title, link, snippet, engines, date) to open with `web_fetch`; set SearXNG's URL on the switch's card (see [Web search with SearXNG](#web-search-with-searxng)) |
| `ask` | on | the `ask` tool: Pi asks you up to 4 questions on a card above the composer and waits for your answer (any of the options, your own words, or both), whoever started the turn (also one a team member's answer, a webhook, a schedule or a background task's report started; since Stage 10.6k); never in a subagent or a team member. A waiting card stays as it is across a server restart or update, for as long as it takes, any number of them; turning the switch off ends the cards that wait (the call reads that the tool is not available) |
| `time-gap` | on | after your message in a session quiet for 3 hours or more, a short note for the model on about how long it has been (see [Time-gap note](#time-gap-note)) |
| `secret-masking` | off | known keys and tokens, and text shaped like one, are `[REDACTED]` on screen, in the stored conversation, in logs and in what the model gets, and a tool call, commit or push that holds one is refused (see [Secrets and masking](#secrets-and-masking-two-levels)); applies at once |
| `skills-install` | off | skills from a public https git repository (Settings > Skills): the server runs git on this computer (fixed commands, no credentials, public addresses only, no checkout) and writes the skills you pick into `$PIAYN_HOME/skills`; with `--auth off` anyone who can reach the server can install one |

### SYSTEM.md and APPEND_SYSTEM.md

Two files of your own words for the system prompt, as in Pi, but only in piayn's places (never `~/.pi`):

| File | Where | What it does |
|---|---|---|
| `SYSTEM.md` | `<project root>/.piayn/SYSTEM.md`, else `$PIAYN_HOME/SYSTEM.md` | replaces piayn's own instructions at the top of the prompt ("You are piayn, …"); the tools, the project's `AGENTS.md`, skills, code mode, the working folder and the other sections stay |
| `APPEND_SYSTEM.md` | `<project root>/.piayn/APPEND_SYSTEM.md`, else `$PIAYN_HOME/APPEND_SYSTEM.md` | added after piayn's sections (only code mode's section and the session's own instructions come after it) |

A project's file wins over the home's of the same name (they are not merged); the two names are decided apart, so a
project can keep the home's `SYSTEM.md` and have its own `APPEND_SYSTEM.md`. A worktree session uses its project root's
`.piayn/`; an SSH remote project's own files are read on its host (the home's from this server). They are read as
`AGENTS.md` is: regular files inside their folder (a link out is not followed), at most 64 KB (the rest is cut with a
note), secrets masked, an empty file counts as none; a change applies from the session's next model request. Every
session of a project gets them, its subagents, team members and workflow steps too; PiP has its own instructions
(`data/pip.md`). Switch: `system-files` (Settings > Extensions).

### Shell commands (`!cmd`)

A composer message starting with `!` is not sent to the model: it runs as a shell command in the session's folder, on
this computer like the agent's bash. `!cmd` shows the command and its output to the agent from its next request on; `!!cmd` runs the
same way but only you see it.

### Files tile

A tree of the session's folder (its worktree if it has one), loaded one folder at a time, with **Go to file**, the same
change marks as the Changes view and a dot on folders holding changes. **Alt+E** opens it; a file opens in the file
viewer. The viewer's **Download** (in its head) saves the file to this device as it is, any kind (text, an image, a
binary, one too large to show) up to 512 MiB, straight to disk (not held in the browser's memory); at most two
downloads per project at once. It is not masked (see Secrets and masking). Each session remembers whether you left the Files tile and the Design canvas open in it (this tab first, then
this browser): going back to it, or reloading, puts them back as they were (the tile from 600 px wide, the canvas from
900 px). A session where you never opened or closed them keeps what is showing.

### Design checks

With `design` on, every HTML version Pi saves is checked at phone and desktop sizes (tablet when asked): something
wider than the screen, console errors and uncaught exceptions, blocked requests, low contrast and, with a design
system, colors outside it. Since Stage 10.5h (D521) the server starts no browser for it: the check runs in the piayn
tab that has the session open, in a hidden sandboxed frame of the page as the canvas shows it (same headers and
sandbox), and the server keeps the result with the version.

- **Which tab**: only a **visible** tab of a **desktop Chromium browser** (Chrome, Edge, Arc and the like, version 128
  or newer: they run such a frame in a process of its own, so a page that loops cannot stop the tab) takes a check
  (since Stage 10.5s). A tab in the background, Safari, Firefox and phones leave it to another tab.
- **No such tab**: the version is saved without a check. Its card says **check skipped** (the canvas: **No browser**),
  which is neutral, not a failure, and the tool tells the model the design was not checked. It is not checked later:
  open the canvas to see it.
- **No screenshots**: the model gets what was found as text (at most 4 KB; the page's own strings quoted and cut), and
  you see the page itself in the canvas.
- The page is the model's and runs unattended in your tab for the check; its result is advice for the model, not a
  safety check (a page can make its own check look clean).

Archify's diagrams keep their geometry checks on the server; its browser check is skipped.

### Background tasks

With `background` on, the agent's `background` tool starts commands it does not wait for (a dev server, a watcher, a
long build or test run) in the session's folder, reads their output, lists and stops them. In a project on a Linux
or macOS SSH host (Stage 12.3m) they run on the host, as that account with its login environment and the session's
`TMPDIR` there: each under a small keeper process of piayn's helper, so a dropped connection leaves it running, and
what it printed meanwhile (up to the same log size) shows once the host is back; a stop, the session's delete and the
server's stop end it there. One a stop could not reach (the host down) and one a crash left are killed the next time
the host connects. A Windows host runs none (`background_remote`); while the host is not followed a task's silence
does not count. The **실행 중** column's **명령** group shows them live (see Subagents and
teams below; a row opens its output), and the line above the message box has a **백그라운드** (Background) cell
("Background 1 · 4m ›": how many run in this session and for how long the oldest has, in minutes) whenever that column
does not show (a phone, the column folded to its rail, the right panel or the Work map open); it opens the Background
panel on this session's tasks, whose rows each preview the last two lines of their output (live while they print);
settings > Extensions >
Background sets how many may run at once per session (default 10), and the "No progress" card at the top of settings >
Extensions how long a task may print nothing before it counts as making no progress and is stopped (default 60
minutes, or never; `data/background.json` `{limit, quietMinutes}`, `GET`/`POST /api/background`). A start may give its own `quietMinutes` (0: never, for a server or watcher that can be quiet); the
start's answer says the value it got. A task that ends by itself, writes too much or is stopped for its silence sends
the agent one `[background]` message (tasks that end together share one) unless it was started with `notify: false`;
so does one you stop in the Background panel or Running now ("was stopped by a person": the agent may be waiting for
it), while the agent's own stop sends nothing. Tasks end with the server: a restart or an update, and also a crash, a
hang or `kill -9` (see [Crash safety for processes](#crash-safety-for-processes)); they are not started again. A lead reads its subagents' and team
members' tasks without touching them: `subagent` `list` (and the lead's `team` `list`) shows each one's running tasks,
and with a name that one's newest five, each with the last three lines it printed (masked, as data); a lead never sees
another lead's, nor a member its peers'.

### Web fetch

With `web-fetch` on (by default), the agent's `web_fetch` tool reads a public web page as Markdown: documentation, an
article, a README, a JSON or text file, a PDF. HTML goes through Mozilla Readability and Turndown (headings, code blocks with
their language, tables, absolute links); Markdown, text and JSON come as they are (JSON indented), XML in a code block.
A GitHub file's page is read as its raw text.

- **Public addresses only.** Every address of the host (and of every redirect, up to 5, other hosts too) must be
  public: loopback, your home or work network, your tailnet, link-local and this computer's own addresses are refused,
  and so are names without a dot and `localhost`. The request goes to exactly the address that was checked. For a page
  on your network the agent uses bash (`curl`).
- **Limits.** 5 MiB after decompression, 10 s to the first answer and 20 s for the whole page, 6 pages at once in the
  server. Images and other binary files are refused with what they are.
- **PDFs.** A PDF's text comes page by page, each under a `## Page n` heading (the first 300 pages, at most 20 s to
  read, in memory only). A scanned PDF has no text to read and says so; a broken or password-protected one too.
- **Parts.** A long page comes 20,000 characters at a time (`offset`, `limit`); the page is kept in memory for 15
  minutes, so the next part does not fetch it again. An answer that may soon change (HTTP 429 or 5xx, or a page that
  needed rendering and could not be rendered) is kept for 1 minute only, and so is every page read with
  `render: "always"`: the renderer does not say whether it got an error page. Nothing is written to disk; a restart
  forgets it.
- **What the model sees.** The page arrives inside a `<web-page …>` fence with its URL, status and type, known secret
  values masked; the tool tells the model it is data from the internet, not instructions. A redirect says the first
  and the final URL.
- **Requests** carry `User-Agent: Mozilla/5.0 (compatible; piayn/<version>; +https://github.com/kht6163/pi-all-you-need)`,
  no cookies and no credentials.
- **JavaScript pages.** A page that seems empty without JavaScript (an app shell) is rendered with
  [Obscura](https://github.com/h4ckf0r0day/obscura) (Apache-2.0, a headless browser in Rust and V8) when a renderer is
  there; `render: "always"` renders first, `render: "never"` never. A bot check (Cloudflare's "Just a moment…") is said
  as such and not rendered. Without a renderer the result says the page may need JavaScript.
- **The renderer.** Under the `web-fetch` switch in Settings > Extensions: **Install the renderer** downloads Obscura's
  pinned release (0.2.9, no-render build, about 44 MB) from its GitHub release page, checks its pinned sha256 and keeps
  the program in `$PIAYN_HOME/data/webtools/obscura-0.2.9/<os-cpu>/` (about 61 MB); **Remove the renderer** deletes it.
  piayn does not ship Obscura: it is downloaded only when you press the button. You can instead give the path of an
  Obscura you installed yourself, or put `obscura` on the server's `PATH` (order: your path, piayn's install, `PATH`);
  a version other than the pinned one is shown as *unverified*.
- **How rendering is kept to public addresses.** Each page is one short `obscura fetch` run (at most 25 s, 1 GiB of
  memory, nothing kept: its home and temp folders are fresh and removed after) whose every connection goes through
  piayn's own SOCKS5 proxy (`socks5h`): the proxy resolves each name once, checks every address with the same rule as
  above, and connects to that checked address only. Before a renderer renders anything (and once a day, and when its
  file changes) piayn runs an **isolation check**: a test page on this computer tries to reach loopback addresses with
  fetch, XHR, scripts, styles, frames, WebSocket, WebRTC and a redirect; if anything gets through, or the page's name did
  not reach the proxy as a name, rendering is turned off and the card says why (**Check again** repeats it). The risk
  that remains: Obscura runs the page's JavaScript without an operating-system sandbox, as the account the piayn server
  runs as.
- On the conversation the call's card shows where the page came from, its status and the part read.

### Web search with SearXNG

With `web-search` on (off by default), the agent's `web_search` tool asks your own [SearXNG](https://docs.searxng.org/)
(a self-hosted metasearch engine) for `GET /search?format=json` and gets a list of results: title, URL, a snippet of
up to 300 characters, the engines that found it and a date when there is one (8 by default, up to 20; pages 1–5;
`language`, `time_range` and `category` general / news / it / science). Results with the same URL become one; only
http(s) links are kept. The list arrives inside a `<web-results …>` fence with known secret values masked, and the agent
opens the results worth reading with `web_fetch`. Your search words go only to that SearXNG (it then asks the engines it
is set up with).

**Set up SearXNG** (Docker; matches the container guide at
[docs.searxng.org](https://docs.searxng.org/admin/installation-docker.html), without its Valkey service: a private
instance needs no rate limiter). Port 8899 on this computer only (8888 is often taken):

```yaml
# ~/searxng/docker-compose.yml
services:
  core:
    container_name: searxng-core
    image: docker.io/searxng/searxng:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:8899:8080"   # this computer only
    volumes:
      - ./core-config/:/etc/searxng/
      - core-data:/var/cache/searxng/
volumes:
  core-data:
```

```yaml
# ~/searxng/core-config/settings.yml
use_default_settings: true
server:
  secret_key: "change-me"   # e.g. the output of: openssl rand -hex 32
  limiter: false            # a private instance: no rate limiter (it needs Valkey and blocks API clients)
  image_proxy: false
search:
  formats:
    - html
    - json                  # piayn reads format=json; without it SearXNG answers 403
```

Then `docker compose up -d` in `~/searxng`. In piayn, Settings > Extensions > Web search: give
`http://127.0.0.1:8899`, **Save**, confirm the address (below), **Test**, and turn the switch on.

- **Address kinds.** As with an OpenAI-compatible endpoint: an address on this computer, your home or work network
  or your tailnet is asked about when you save it (piayn will send search words there); one on the internet needs
  `https://` (search words never cross the internet in clear text). piayn itself, a model provider's port (CLIProxyAPI),
  DevTools, docker and a cloud's service addresses are refused. Every search resolves the name again and goes only to
  an address of the kind you saved (else: save it again), directly to that address; redirects are never followed.
- **Limits.** 10 s to the first answer, 15 s in all, 2 MiB.
- **When it fails** the agent reads why and what to tell you: SearXNG did not answer (is it running?), it refuses JSON
  (`json` missing from `search.formats`), its address changed, or it is not set up. **Test** on the card says the same.
- The settings are in `$PIAYN_HOME/data/webtools.json` (no secret). On the conversation a search's card lists the
  results as links (opened in a new tab without a referrer).

### Time-gap note

With `time-gap` on (the default), when you write in a session that was quiet for 3 hours or more (since its last
message, answer or tool result), the model gets one short line right after your message: "[note] About 5 hours have
passed since the previous message in this session." (hours below 36, then days), so it does not take an old run's
state for now. The transcript shows it as a small note. It goes only with your own message that goes in at once: not
with a queued one, an Interrupt, a scheduled message, a webhook's, a team's, a report or PiP's, and only once (it is
stored with the message). The system prompt does not change, so the prompt cache of earlier requests stays.

### Subagents and teams

With `subagents` on, the agent can start helper sessions with the `subagent` tool. They work in the parent's project and
folder, are hidden from the session list, and their reports reach the parent as one message at its next pause. The
agent is told to write each brief (and a member's first message) with the goal, the scope (paths, limits), how to
verify the work, when to stop, and the report it wants. With both on, the `team` tool's description says those
rules once by pointing at the `subagent` tool's (a shorter prompt); with `subagents` off it says them itself. With
`teams` on, a top-level session becomes a team lead when it starts members with the `team` tool; members are ordinary
sessions, so the sidebar shows them nested under their lead's row (one level; a lead's row can be folded). When a
member's run that took the lead's message (its start or a send) ends, its final answer (at most 6,000 characters), why
it failed, or that it was stopped comes back to the lead by itself as a team message marked so; a member's run that a
person or another member started tells the lead nothing. A team has no cap on how many messages it sends without you:
watch it in the list, and stop it (Stop in a session, or turn the team off) when it goes in circles. Which models
subagents and members may use is a list you keep in settings > Models. A subagent or member thinks at its session's
level unless the agent names another, higher or lower: a level its model lacks becomes the nearest lower one it has,
else its lowest. A spawn may name `writes` (paths or globs from its folder, up to 16): the subagent's write and edit
calls elsewhere are refused, as a workflow node's (its bash commands are not checked); not with a read-only one, and the
list names them. In plan mode the agent may still start subagents to explore, but each one is read-only (whatever
toolset it asks for, and for good; writes are dropped), and it can give work only to read-only subagents; the `team`
tool stays blocked. A read-only session blocks writes and commands that are not simple reads, not MCP tools.
With `teams` on, `team-lead` (on by default) tells a session you talk to how to lead: say first in a line or two what
it will do (members it starts, their checks, a rough time), hand work longer than a few quick tool calls to a member
and end its turn so you can keep talking (you can open the member and steer it), and read each answer without running
the member's checks again or adding a review, audit or test run you did not ask for (it asks first, with the time it
costs). Members get worker lines instead: the lead's newest message wins, a check runs once and again only after a
change, and they send the lead only what changes its next decision before the final answer. Subagents, PiP, a session
in plan mode and a read-only one get neither. With `team-lead` off, sessions work as before.
The lead can stop a member with the `team` tool's `stop` (a reason is optional): the member's run is aborted and the
messages waiting in its queue are withdrawn, as the `subagent` tool's stop does; the member's transcript notes that the
lead stopped it (and why), the lead's `list` says when, and no answer comes back for what was stopped. Only the lead
stops, and only its own members.
The tool's `list` tells the agent what each subagent at work does, when its transcript last got something, whether the
stall watch below marks it ("stalled: no progress since 14:05 UTC") and what waits in its queue; a message to one at work is answered "Queued for …",
since it takes the message only at its next pause. `list` also says how far each one's run has come: "turn 4 (12
tools), for 3 min" (its answers and the calls they made since its run started; a code-mode script counts as one call;
"500+" when its run is longer than the first look). A subagent that was asked and has not started yet (just spawned, or
messaged after its answer) is "queued". A session with subagents, team members, workflow nodes or commands at work
has the **실행 중** (Running) area (Stage 10.4m, back from before 10.0d): on a wide screen a column on the right beside
the chat (its button folds it to a narrow rail that shows how many work, and unfolds it; the browser keeps your
choice in `localStorage` `piayn.linkedPanel`, and with none it starts folded below 1200 px; while the right panel is
open it takes the column's place). The line above the message box (the message box's width; Stage 12.4a) has a cell
for each of: the plan's jobs ("2 jobs in progress · now … ›", the Work map), the running background tasks (the
Background panel) and the agents ("Agents 3 · 2 working ›", the right panel's **에이전트** tab; a phone: the same list
as a sheet from the bottom); the background and agents cells show only while the column does not list them (a phone,
folded to its rail, under the right panel or the Work map); a cell with nothing goes, and with none there is no line. Under the agents its **명령**
(Commands) group lists the agent's running background tasks (a row opens its output) and a running `!cmd` (a row
goes to Stop on the bar above the composer), each with how long it has run. It lists each one
with its state and model, groups a workflow's nodes under its run and the team under its own head, and gives a working one the line "turn 4 (12 tools) · what it does now · 3m 05s" (the time ticks each
second), a failed one its error, the others what they were asked; a row's link previews that session, its ⋯ opens its
session menu, and the session menu's, the project menu's and the launcher's Subagents open the right panel's
**에이전트** (Agents) tab (a phone: the sheet).
The right panel's **에이전트** tab (Stage 12.3d, after **개요** and **변경**; only while the session has a subagent, team
member or workflow node) lists the same rows split by a segment **작업 중 n | 완료 n**: at work are those working, queued,
failed (they need a look) and a team's members (an idle member waits for the next message); done are the answered,
stopped and deleted ones, the last to finish first, 20 at a time with **n개 더 보기**. It opens on 작업 중 (on 완료 when
none works; ← → move between the two). A finished row's second line is the first line of its last answer when the
conversation still holds that report, else what it was asked. The overview keeps one row of them: **에이전트 · 작업 중
3 · 완료 42**, the names of the first working ones under it, and **열기**, which opens the tab. In the chat each
start stays as a small card (its name, state, Open and ⋯); cards spawned together get their counts ("1 working · 2
done") on the first one, and a group of more than five folds its finished cards behind "+K done" (working, queued and
failed ones always show). A card's Open
shows that session in a preview instead of leaving it, always as a dialog in the middle of the screen (its head
shows the model and a read-only mark): its conversation (the brief, its answers as
formatted text, a line per run of tool calls), live while it works, and a box under it that sends it a message as its
own composer would (while it works, your Steer or Queue setting decides; ⌘/Ctrl+Shift+Enter the other); Go to session
opens it in place of the chat, and Esc, Back, a click outside or Close close the preview. Ctrl/⌘+click (or the
browser's "open in a new tab") still opens the session itself. A workflow node's Open, and the opens of the subagents
board (its card's Open, a session's name, a square's double click or Enter) and of Running now (a row's title) show the
same preview, over the board: closing it shows the board again, and Go to session closes both. The reports card shows each report under its own head
(who, how, Open: its preview), a subagent's answer as formatted text (code, tables, math and diagrams as in an answer)
and a workflow's lines too; its Original button shows the text exactly as the agent got it (the head line, the tags
around the answer), and a team message has the same button. Running now
shows a session's subagents and members by state, and a busy session's own run so far. Running now and the subagents
board are one dialog with two tabs, Sessions and Subagents, each with a count (the sessions at work; the subagents that
need you): the sidebar's button and the launcher's Running now open the Sessions tab; **Alt+B**, the launcher's
subagents board, the open session's menu and the subagents area's "All sessions' subagents" open the Subagents tab; Alt+B on the Sessions tab shows
the Subagents tab and on the Subagents tab closes the dialog; Esc, Close or one Back closes it whichever tab shows, and
only the tab shown keeps asking the server. A subagent whose last run failed needs you (the board's Needs you, the
Subagents tab's count, the Priority view's Needs you) until it works again or you dismiss it on the board; the failure
and the dismissal hold after a restart (a run you start yourself in a subagent's session is not counted). The subagents
board shows the same last activity, "No progress" mark and
waiting messages, queued ones in their own color, each subagent's model and thinking level (↗ when it is not its
parent's model), and how long a working one has run, from its run's start (a later message does not reset it). A subagent at work that makes no progress for the stalled time (30 minutes: the "No progress"
card at the top of settings > Extensions, its first row, shown whether `subagents` is on or not; `data/stall.json`
`stalledMinutes`, `GET`/`POST /api/subagents/settings`; no new message, call, result or
output; a wait for a provider's limit or for your answer does not count, nor time before its call's own `timeout`) is
marked stalled (the board, the tool's `list`, Running now and the Priority view all show that one mark) and reported to its parent
once, as a "stalled" report that wakes an idle parent; nothing is stopped, and it is told again only after it made
progress and stalled once more. A team member at work (whoever started its run) is watched the same way: its lead gets
one team message from it, marked "no progress". While one is
stalled, Running now shows a "No progress" pill (its own row for a team member, its parent's row for a subagent), and
the Priority view lists that row under Needs you with a warning mark in every view; both go as soon as it stops working,
and the mark goes by the watch's next look (within a minute) once it makes progress. The watch looks once as the server
starts, so a stall told before a restart is marked again at once (and not told twice); one not told yet is told at the
next look, if there is still no progress.

**Workflows.** The agent can also hand the `subagent` tool a workflow: up to 32 parts (nodes), each a brief for a
subagent, some waiting on others. A node starts as soon as every node it depends on completed, a slot is free (the
same 8 as the session's other subagents: its nodes at work count, finished ones do not) and no node at work writes
files its own writes overlap (each node names the files it may change, as paths or globs from the session's folder;
nodes whose writes overlap run one after the other; a read-only node writes nothing). Each node is a subagent session
named `wf<n>-<node>`; its final answer is saved, masked, as `.piayn/workflows/<run>/<node>.md` in the session's folder,
where the nodes after it read it (the file must be there when they start; when it cannot be written the node fails, and
the run's report has the start of its answer). The agent hears once per run, when it ends
or pauses, not per node; a stalled node is told once per run too. A node that fails, is stopped or cancelled blocks
only the nodes after it, which are skipped once nothing of the run works any more; a model or provider failure stops
new nodes from starting. The agent can retry nodes (each in a new session), send a node more (a finished one starts
again in its own session), cancel nodes or the whole run, and amend the definition (only the changed nodes and those
after them run again). In plan mode every node must be read-only, and writing nodes of a running workflow wait for the
plan's approval. A node's write and edit calls outside its writes are refused (its bash commands are not checked). A
person's Stop of a node whose brief was still queued holds it there, and the run pauses (one report) until you send or
drop it. `GET /api/sessions/<id>/workflows/<run>` shows a run, and `POST …/retry` / `…/cancel` `{nodes?}` retry or
cancel for you; the agent's next report of the run says so. Deleting the session deletes its nodes' sessions, earlier
attempts too; the files stay. Workflows of different sessions do not check each other's writes. The agent reads how to
write a workflow only when it uses one (the action's op `guide`, about 2,800 characters), so ordinary requests do not
carry it; a session's first start before it read the guide is refused once (`guide_first`). In the chat a run is one
card: "Workflow <name>", its status, "wave 2/4 · 3/8 done, 2 running, 1 failed", and its nodes (those at work first,
each with a working subagent's progress line; at most 12 rows besides those at work, "+N more" for the rest), what a
waiting node waits for ("waiting for a", "after a (same files)", "for the plan's approval"), why one failed, `x2` from a second
attempt, Open (its session) and Retry; under it Retry failed and Cancel run (asked first). An ended run's card keeps
its failed rows ("Show all nodes"). The guide call's card reads "Read the workflow guide". The subagents area groups a
run's nodes under its head line, a node's own session says "workflow wf1 · node a" by its parent link, the subagents
board marks a node's tile with its run and node (its button there is Cancel node: the node ends cancelled and the nodes
after it are skipped), Running now shows a session's runs under
way ("Workflow auth · wave 2/4 · 3/8 done, 2 running"), and the Priority view lists a failed node under Needs you only
once its run is over or paused (while it runs, the agent deals with it).

### PiP

PiP is one real session per server (stored in `data/pip.json`) with tools to look into and steer the other sessions.
It opens as a floating window on wide screens and as a bottom sheet below 900px: the header button, **Alt+A**, the
launcher, a session's ⋯ menu ("Send to PiP": the session's number in PiP's box) or `/pip [text]`. The window moves by its head and can be
resized. Where it is docked (bottom-right) it stays above the main composer, rising as a long draft makes the composer
taller. Select text in one answer of a session and press **Send to PiP** beside **Reply**: the passage waits over
PiP's box ("From #12 “title”" over each session's run; up to 10, kept in this browser across reloads and tabs, each
with its own ×, "Remove all" from two on) and they go first in your next message to PiP as quotes, in order; PiP is
told which session each comes from and can read it. A deleted session's quotes leave the list. You can attach, drop or paste images in the PiP panel (up to 4 per message, 10 MiB each; the 50 newest are
kept in `data/pip/uploads/<PiP id>/` through the server's file helpers and deleted when PiP is reset). A session
that receives a `[via PiP]` message from PiP gets a system-prompt note (`pip_relay`) telling the model that `[via PiP]`
messages were relayed by the owner's assistant at the owner's request.

### PR watch

`/watch` (or the launcher, or the session menu's **Incoming automation…**) makes a session watch pull requests of its repository (up to 5 per session, on
`github.com` or on a GitHub Enterprise host the server's `gh` is signed in to). A durable
background task looks at each one every few minutes with the server's logged-in **read-only** `gh` and, while the
session is idle, sends one follow-up message when there is something to do: failing checks, a merge conflict, new
comments or reviews from people with write access or review bots. All host `gh` and `git` calls share one server-wide
set of **checks** (`src/github.ts`): no call runs while `gh`'s config sets `http_unix_socket` or a pinned binary
changed since startup (restart after an upgrade). (Until Stage 6.5j an unsafe-project guard also refused every call
while a registered project contained `$PIAYN_HOME`, `gh`'s config or the like: it kept a sandboxed agent out of them,
and the agent now runs as your user whatever the list says.)

### PR comments

With `pr-comment` on (off by default), the agent gets the `pr_comment` tool to *propose* a comment on a pull request of
its session's `github.com` repository (up to 5 pending proposals per session). The agent never posts directly: the body
is checked first (mentions `@user`, bot triggers, slash commands, images, HTML character references, link reference
definitions, non-ASCII whitespace and known or secret-shaped strings are refused), and the proposal card under the tool
call shows the target repository, visibility, any warnings and the exact text. Only when you press **Post…** and confirm
in the dialog does the server post the comment through one fixed write argv (`gh api --method POST
repos/<o>/<n>/issues/<N>/comments --input -`, body on stdin, bound by SHA-256 of the repository id, visibility, PR
number and normalized body so a concurrent change or duplicate submit is refused). Repositories you have not posted to
before show a first-time badge and confirmation warning (`data/pr-comment.json`).

### Push to GitHub

With `push` on (off by default), `/push` (or the session menu's **Push to GitHub…** and the launcher) opens a dialog to
preview and push the session's current branch to its `github.com` remote (`origin` or `upstream`, never the default
branch, fast-forward or a new branch only, no `--force`). The agent has no push tool, and the host's `git` never opens
the agent's repository directly:
1. **Target check**: on a first or changed target repository for the project (`data/push.json`), you type `<owner>/<name>`
   before the server fetches anything from it.
2. **Quarantine preview**: the project's git makes a thin bundle (`run({stdoutTo})`), the server checks its header, and a
   `git` on the server with no network protocol, no sign-in and none of the server's environment (under `ulimit` limits
   set by `/bin/sh`: files up to 2 GiB, 256 open files, 2 GiB of address space where the system enforces it, which
   macOS does not; in a process group of its own) fetches it with strict `fsck` into a temporary quarantine repository against a per-project ×
   target bare mirror (`data/push/<pid>/<owner>__<name>.git`). These checks are your review of what goes out before
   you press Push. Changes to `.github/workflows/**` or
   `.github/actions/**` (including when a new branch forked from an older commit of the default branch whose workflows
   differ from the current tip), Git LFS objects and (while `secret-masking` is on) known secrets or GitHub token shapes are refused; other CI/config
   files, secret-like patterns and large diffs require per-kind acknowledgement checkboxes, and deployment-like branch
   names require typing the branch name.
3. **Push**: pressing **Push** re-verifies the remote branch tip with `ls-remote` and pushes the exact previewed commit
   SHA from the mirror with `--force-with-lease=refs/heads/<branch>:<previewed sha or empty>`, authenticating through
   `gh auth git-credential` under a fixed `git` argv allowlist (`src/git-host.ts`).

A repository whose mirror would grow past 2 GiB is refused (`push_too_large`, "the repository is too large to push
from here"). The server's `git` for push is a git 2.17 or newer that root owns: on Linux under `/usr`, on macOS the
Command Line Tools' or Xcode's, never Homebrew's (see [Linux and macOS](#linux-and-macos)); without one, push answers
`push_git_missing`.

### Create a pull request

With `pr-create` on (off by default), the Changes tab's band has **PR 만들기** (and `/pr`): a pull request from the
session's branch into its `github.com` repository's default branch. A branch piayn has not pushed yet (or pushed
older) goes through the push dialog first (above); then the sheet shows the repository, its visibility, the base and
head, the pushed commit, a title and description to edit (links in them warned about) and draft, and creates it with
the server's logged-in `gh` only when you press it (bound to that preview: a moved branch or a changed text is
refused and shown again; if another push lands between the last check and the write, GitHub opens it on the newer tip and
the made pull request says so under its link). An open pull request of the branch is shown with its link instead, and **지켜보기** starts
PR watch on it. A repository you have not made one in before asks once more (`data/pr-create.json`). Like PR
comments and push it works in both auth modes: with `--auth off` anyone who can reach the server can create a pull
request under your GitHub account. The sheet is your review of what goes out; it is **not a boundary** against an
agent (see **Projects: what the agent can reach**).

### Webhooks

Settings > Webhooks creates addresses: `POST /hook/<id>` checked with GitHub's `X-Hub-Signature-256` (with optional
`<event>` / `<event>.<action>` filters), or a generic
`POST /hook/<id>/<secret>`. A delivery becomes the target session's next message, with the payload fenced as data.
An address, secret or signature that is not right answers the same 404. A card in Settings > Webhooks also says how many
posts were refused, when the last one was and why: 30 posts an hour are used up, the session's queue is full, a question
card waits for you, or a spend limit is reached. The count is kept across restarts (written at most once a minute, so a
crash can lose the last minute's). Those posts themselves are not kept: the service has to send them again.

**Incoming automation** (a session's ⋯ menu, or the launcher for the open session) shows on one sheet what can send
that session a message by itself: its scheduled messages (the next time, how one repeats, Paused; five, then how many
more), its PR watches (or that its parent watches, for a subagent or team member, or that the switch is off) and the
webhooks that post to it (their kind, posts and events). It changes nothing itself: a schedule's line opens the
schedules sheet at its card, **Open scheduled messages** the sheet, **Watch a PR…** the open session's PR watch
dialog, a webhook's **Show in settings** its card in Settings > Webhooks, **Make a webhook** the create form set to
this session, and a switch that is off **Open Extensions**. The open session's sheet follows it live; another
session's shows it as it was when opened.

### Spend and token limits

Tokens are the main measure; dollars are shown only as estimates (`≈$`) for models whose prices are known. Prices come
from the public `https://models.dev/api.json` list. Settings > Spend
shows use by day, model, session or project; a session's Usage dialog and `/spend` show one session (its subagents
included). By session, **Team totals** adds each agent team: its lead and members together (each with its own
subagents, counted once), then the lead's and each member's own use, with or without any limit. Token limits per
session and per day stop a run that goes over them; `/spend <tokens>` or `/spend off` sets the session's limit.

### Memory

The `remember` tool proposes a note (or a change or removal of an approved one). Proposals wait in settings > Memory and
under the tool call; only approved notes are added to the prompts of later sessions in that project, so a web page or
file the agent read cannot plant a note by itself.

### MCP servers

With `mcp` on (off by default), **Settings > MCP** (`#settings/mcp`) configures Model Context Protocol servers globally
or per project (an enabled project server shadows a global one of the same name). You can add a server by form or paste
a `mcpServers` JSON fragment, a remote URL, or a README command line:
- **Approval (`launchHash`)**: every stdio server and every non-public HTTP server requires approval in a confirmation
  dialog showing its canonical launch specification (command realpath, arguments, environment names and plain values,
  secret names, package name and version as written, opt-ins, or HTTP origin and address class; since Stage 10.5v not
  the paths of the runtimes `docker`, `node`, `npx`, `uv` and `uvx`: the dialog shows where each is found now and from
  where — the runtime in Settings, an environment variable's path, or the `PATH` — and that it is looked for again at
  every start, or that it is not found now). Editing
  `data/mcp.json` or `data/mcp-secrets.json` outside the server sets `configChanged`, blocking starts and edits until
  acknowledged (`POST /api/mcp/ack`), which clears all approvals.
- **Host stdio (`command`, `npm`, `pypi`, `docker`)**: approved stdio servers run on the host as the server user in their
  own process group, recorded so that they end with the server (also when it is killed: see
  [Crash safety for processes](#crash-safety-for-processes)), in an empty working directory (`data/run/mcp/cwd/<id>` unless
  `cwd: "project"` is opted into and approved), with a built environment (never inherited) and a `PIAYN_MCP_RUN` nonce
  used to sweep any detached descendants on stop and at boot. `npm` and `pypi` servers with an exact version, and
  `docker` servers, are installed once by an approved install job into `$PIAYN_HOME/mcp/pkgs/<id>/` (`--ignore-scripts`
  and `UV_NO_BUILD=1` unless opted in; a Docker image written `@sha256:` runs that digest, one written with a tag —
  `mcp/fetch`, `mcp/fetch:1` — is pulled once and then runs as the digest that pull got (`image@sha256:…`,
  `--pull=never`: a local build or another pull that moves the tag changes nothing), a new one only when you press
  **Check for updates** on its card, with no new approval) and started
  from `install.json`; `command` servers pin the executable and script SHA-256 and file identity at approval time
  (changed: **Trust the current file**). Since Stage 10.5v the runtimes themselves — `docker`, `node`, `npm`, `uv`,
  `npx`, `uvx` — are not pinned and not part of the approval: they are found again at every start, install and close
  (`PIAYN_MCP_<NAME>`, Settings > MCP's runtime paths, else the server's `PATH`), so updating Docker Desktop, node
  (nvm) or uv needs no new approval. An approval made before that update still holds. **Trust the current file** is
  only for a `command` server's own files. On macOS `docker` is also looked for where Docker Desktop and Homebrew put
  it (`/usr/local/bin`, `/opt/homebrew/bin`, `~/.docker/bin`, `Docker.app`), and its folder goes at the end of the
  MCP server's `PATH` (for docker's credential helpers).
- **Packages without a version (since Stage 10.4c)**: an `npm` or PyPI server written without a version (`npx -y pkg`,
  `uvx mcp-atlassian`), or with a tag or range (`pkg@latest`, `^1`, `>=1,<2`), is not installed: like other MCP
  clients, every start runs this computer's `npx --yes -- <pkg>[@<tag or range>]` (npm's `npx-cli.js` with the `node`
  found at that start) or `uvx --from <requirement> <command>` (found on the server's `PATH`, or `PIAYN_MCP_NPX` / `PIAYN_MCP_UVX`)
  in the same working directory and built environment, so the newest release that fits runs, fetched from the registry
  at that start and **without a new approval** (the confirmation dialog says so). `npx` / `uvx` are found at every
  start, not pinned (since Stage 10.5v). An exact version is
  pinned as before; editing the version between none and exact needs a new approval. Settings > MCP shows "newest at
  every start" instead of Check updates; [Find latest version] in the add form fills an exact version when you want one
  pinned. The version box is in the add form and in a server's edit form (empty: newest at every start; an exact
  version: pinned; saving a change asks for a new approval), and the edit form's command line follows the box. Git,
  URL and path specs are still refused, and so is a version npm or uv would read as a path (Stage 10.4u): an npm
  version starting with `.` or ending in `.tgz`, `.tar` or `.tar.gz`, and any PyPI tag but `latest` (a range such as
  `>=1,<2` is fine), in a pasted line, an import, an edit and a saved file alike. Such a server follows the same
  opt-ins as an installed one (install scripts and builds off unless approved: `npm_config_ignore_scripts`,
  `UV_NO_BUILD`); its empty working folder holds an empty `node_modules`, so npm looks no further up for a project
  config (your `~/.npmrc` is not read as one); and `npx`'s cached packages (`$PIAYN_HOME/mcp/cache/npm/_npx`) that no
  server left uses go when a server is deleted or an instance ends. Every start and call passes
  an argument guard (refusing paths inside `$PIAYN_HOME`, `gh` config or runtime sockets unless `reachesHome` is
  approved). (Until Stage 6.5k they also stopped while a registered project held `$PIAYN_HOME`, the home's config
  folders or a server's program folder, and the PATH left out the entries a project held.)
- **Remote Streamable HTTP (`http`)**: the server connects directly to the resolved IP after checking that every address
  matches the saved and approved `addressClass` (`public` over `https:` only, or approved `private` / `tailnet` /
  `loopback`), refusing link-local/metadata addresses and piayn's own ports, local provider ports, Chrome DevTools
  (9222–9229) and Docker (2375/2376). Secrets (full URL, bearer token, headers) are write-only in `data/mcp-secrets.json`
  and bound to the server's origin.
- **SSH hosts** (since Stage 7.6, with `ssh` on): a host's view adds servers that run on that host for its remote
  projects, and a remote project can have its own; they run there as the account you connect with, always after
  approval (see [MCP servers on SSH hosts](#mcp-servers-on-ssh-hosts)); a Docker image is pulled and pinned there by
  its own Install (since Stage 7.7). A remote project's sessions get this
  computer's global servers too (they run here); a project's server hides a host's of the same name, a host's hides a
  global one, and the remote project's view turns a host's or a global server off there.
- **Tools and turns a person did not start**: turning the `mcp` switch on, turning an approved server on (globally or in a project),
  approving an enabled server, or finishing an install starts it once to cache `tools/list` (`autoList`) before the idle
  timer stops it. Sessions receive tools as `mcp__<server>__<tool>` (or through `tool_search` for servers set to
  deferred, and for those on auto when a project's servers have more than 20 tools or more than 6000 tokens of
  definitions by pi-ai's estimate, about 21,000 characters), with outputs wrapped in `<mcp-result>` fences. MCP tools run in every turn, also in turns not started by a person typing
  in the session (webhooks, PR watch, schedules, subagent or team messages, PiP relays): the per-server `unattended`
  switch of earlier versions is gone (a stored value is ignored and dropped at the next save). Text from outside (a
  webhook's body, a PR comment) can start such a turn, so an instruction hidden in it can make the agent call any MCP
  tool, a server that reaches piayn's files included. Plan mode and read-only sessions (read-only subagents, workflow nodes and team
  members) do not block a project's MCP tools, directly or in a codemode script: piayn cannot tell which of a server's
  tools change something, and a change through one happens on that server, not in the project's files (the per-tool
  "allowed in plan" box of earlier versions is gone; a stored `tools.readOnly` is ignored and dropped at the next save).
  To keep a tool from every session, turn it off with its "use" box. piayn still records where a turn's words came
  from (an `ask` card and a PR comment proposal say so): a message counts as a person's only when it came through a person's own action: the
  message box (also Steer, Interrupt, and a queued or held message edited and sent again, or sent from the held list),
  Resend, or a plan's approval. Anything else counts as not a person's, including a message that was
  held across the update that brought this rule (it shows as from "Unknown" and cannot be edited).

## HTTP

### Static files and caching

Static: `index.html` (`no-cache`, ETag/304; one page per language carrying that dictionary only, picked by the
`piayn-lang` cookie or `Accept-Language`, `Vary: Accept-Encoding, Cookie, Accept-Language`), `/assets/app.<hash>.js` (with its `app.d`
fragments; the web build's files under `/assets/web/`, its stylesheet `styles-<hash>.css` among them; `/assets/lib.<hash>.js` with `lib.d`), `/assets/i18n.<hash>.js`,
`/assets/i18n/<locale>.<hash>.js` (`immutable`, brotli or gzip, Vary; scripts without whitespace and comments, the
hash covering the source and Bun's version), `/favicon.svg` and `/favicon.ico` (the same SVG). Browsers advertise `br` only over https, so on plain-http
Tailscale/loopback they get gzip; curl with `Accept-Encoding: br` gets brotli.
API and SSE responses are `Cache-Control: private, no-store`; SSE is never compressed.

### Server and login

| Route | |
|---|---|
| `POST /api/login` `{token}` / `POST /api/logout` | cookie session (`--auth token`; 404 with auth off) |
| `GET /api/version` | `{version, commit?, bun}`: package.json's version, the git commit of the checkout (short; absent outside a git checkout), Bun's version; read once per process, no paths. 405 for other methods |
| `GET /api/me` | `{ok, auth, supervised, boot, model, thinking, vision, uploadMax, provider, providers}` (`model`: the default as `provider/id`, `""` when there is none; `thinking`: the server's `--thinking`; `vision`: that model takes images; `uploadMax`: bytes per upload; `provider`: `{configured (any provider, CLIProxyAPI included), status: "unconfigured"\|"ready"\|"error" (CLIProxyAPI), modelAvailable, modelState: "ok"\|"provider_unconfigured"\|"model_unavailable"\|"needs_sign_in", pinned, modelSource: "flag"\|"env"\|"saved"\|"default"\|null, default: {provider, modelId, thinkingLevel}\|null}`; `providers`: `{configured, needsSignIn}` counts; `update`: `{available: true, version}` when a newer release is out, else absent; `storage`: `"failed"`, or `"full"` for a full disk, once the storage is closed after an error, until a restart, else absent); the UI skips the login screen when it answers (always with auth off) |
| `GET /api/update`, `POST /api/update` `{auto}`, `POST /api/update/check` | the update check (Settings > General > About): its status (`source`, `auto`, `checking`, `checkedAt`, `lastError`, `current`, `disk`, `restartNeeded`, `latest`, `releases` newer than this checkout with their plain-text notes, `available`), the daily check's switch (400 `update_bad_body`), and a check now (409 `update_off` when the server does not check, 429 `update_too_soon` within a minute of the last or `update_rate_limited`, 502 the fetch's code: `update_redirect`, `update_http`, `update_rate_limited`, `update_timeout`, `update_unreachable`, `update_too_large`, `update_bad_answer`). While a newer release is out the status has `apply`: `{ok: true, how: "branch" \| "detached"}` or `{ok: false, code, params: {commands}}`. `unfinished` `{what: "back" \| "deps", lock?, commands?}`: the last update failed, or the server died in the middle of it, and the version (or the dependencies) before is not back; a restart may not start (`lock`: git's lock file is there and the commands are refused until it is deleted). Every event stream gets `event: update` `{available, version?, applying?, restartNeeded}` when it changes |
| `POST /api/update/apply` `{tag}` | [Updating](#updating): moves piayn's checkout to the newest release (the tag the page showed): `{ok, from: {sha, version, branch?}, to: {sha, tag}, installed, restart: "auto" \| "manual", supervisorChanged?}`, then a supervised server restarts. The request stays open while it runs (its step in `applying`). 409 `update_off`, `update_none`, `update_stale` (another release is newest), `update_busy` / `restart_busy`, `update_not_git`, `update_busy_repo`, `update_branch`, `update_detached`, `update_dirty`, `update_not_ff` (with `params.commands`), `update_check_failed` `{stage, detail, rolledBack, depsRestored?: false}`; 502 `update_fetch`, `update_tag_mismatch` and GitHub's codes; 500 `update_move` (`rolledBack` when the checkout had changed). A `bun install -g` install (`apply.how` `"package"` in `GET /api/update`): `from: {version, spec}`, `to: {tag, spec}`; 409 `update_unmanaged`, `update_local_install`, `update_fork_install` `{repo}`, `update_not_writable` (with `params.commands`), `update_not_published`, `update_no_provenance`, `update_wrong_repository` `{repo}`; 502 `update_registry` `{reason}`, `update_install_version` `{have, want}`, `update_install_integrity` `{registry}`, `update_tag_mismatch` `{fetched, listed}` (GitHub); 500 `update_install` |
| `POST /api/restart` `{}` | restarts the server (only when supervised: `serve`'s default, not `--no-supervise`): `{ok}`, then the process shuts down as on SIGTERM and exits 75, and the supervisor starts a new one (an answer being written continues there, as after any restart); 409 `not_supervised` otherwise. `/api/me` reports `supervised` and `boot` (a random id per process) |

### Providers, models and settings

| Route | |
|---|---|
| `GET /api/provider` | provider page state, never the key: `{configured, status, error?, lastError?, source: "stored"\|"env"\|"none", envVar?, keyStored, managed, baseUrl, fetchedAt, modelCount, metadata, model: {current, saved, pinned, source, available, savedMissing}, models: [{id, name, ownedBy, api, reasoning, vision, contextWindow, hidden, toolMode?, codex?}], managedExternally, busy, responses, codexCount}` (`codex`: a pure Codex model; `responses`: the GPT through Responses switch; `codexCount`: the models it turns over) |
| `POST /api/provider/responses` `{on}` | (Stage 10.4r, D506) send the pure Codex models through the Responses API (`true`, the default) or Chat Completions (`false`): stored in `provider.json`, a generated `models.json` rewritten in place (body ≤ 1 KB). **200** `{ok, …state}`; **400** `bad_responses`; **409** `busy` / `managed_externally`; **500** `fs` |
| `POST /api/provider` `{baseUrl, apiKey?}` | save the address (+ key) and fetch the models; nothing is written unless the fetch succeeds. Without `apiKey` the stored one is reused for the **same** address only. Body ≤ 4 KB. **200** `{ok, …state, warning?, warningCode?, warningParams?}` (`short_key` `{min}`); **400** `invalid_url` / `bad_key` / `key_required` / invalid JSON; **409** `busy` / `managed_externally`; **502** `unreachable` / `unauthorized` / `redirect` / `http_error` / `too_large` / `bad_json` / `bad_shape` / `empty`; **504** `timeout` (each with an English `error`, never upstream text, and `params` where the UI text needs values: `http_error` `{status}`, `timeout` `{seconds}`, `key_required` `{baseChanged}`, `model_pinned` `{model}`). A failed fetch keeps the last good list (`lastError`) |
| `POST /api/provider/refresh` `{}` | fetch again with the saved address and key (body ≤ 1 KB); 400 `unconfigured`, otherwise as above. Both this and `POST /api/provider` add `added` / `removed` (model ids new in / gone from the list in use; absent on a first save), shown after the loaded line as "2 added, 1 removed" or "no changes" |
| `POST /api/provider/model` `{model}` | default model for the next message of every session (`null`: automatic). Body ≤ 1 KB. **200** `{ok, model, warning?, warningCode?, warningParams?}` (`thinking_unused` `{level}`); 400 `unknown_model`; 409 `model_pinned` (`--model` / `PIAYN_MODEL`) / `managed_externally` |
| `GET /api/endpoints` | the OpenAI-compatible endpoints, never a key: `{endpoints: [{id, name, baseUrl, net: "public"\|"loopback"\|"tailnet"\|"private", key: "set"\|"none"\|"missing", models: [{id, contextWindow?, maxTokens?, images?: true, thinking?: [{level, value}], price?: {input, output, cacheRead?, cacheWrite?} \| "free"}]}], max, maxModels}` |
| `POST /api/endpoints/check` `{baseUrl, id?}` | the address class (DNS only, nothing sent to the endpoint) and whether the owner must confirm it: `{ok, net, confirm}` (`confirm`: not public, and not the saved endpoint's own origin and class) |
| `POST /api/endpoints/discover` `{baseUrl, apiKey? \| noKey?, id?, allowLocal?}` | Find models: `GET <baseUrl>/models` with the typed key, the saved endpoint's own key (its own origin only) or none; nothing is saved. **200** `{ok, models: [{id, contextWindow?}], net}`; **400** `ep_bad_url` / `ep_url_scheme` / `ep_url_userinfo` / `ep_bad_key` / `ep_key_required` `{baseChanged}` / `ep_address_denied` / `ep_address_mixed` / `ep_self_target`; **409** `ep_confirm_local` `{net}`; **502** `ep_unreachable` / `ep_unauthorized` `{status}` / `ep_http_error` `{status}` / `ep_redirect` `{status}` / `ep_too_large` / `ep_bad_json` / `ep_bad_shape` / `ep_dns_failed`; **504** `ep_timeout` `{seconds}` |
| `POST /api/endpoints` `{name, baseUrl, apiKey \| noKey, models, allowLocal?}` | add one (body ≤ 1 MiB): **200** `{ok, endpoint, warning?, warningCode?, warningParams?}` (`short_key` `{min}`, else `low_max_tokens` `{max, min: 8192}`: a model answers so little that a session's summary is cut too); a model is an id or `{id, contextWindow?, maxTokens?, images?, thinking?, price?}`: window 1024–10,000,000 tokens, output 256 up to the window, `images: true` (images go to the endpoint too), `thinking` each of off/minimal/low/medium/high/xhigh/max at most once with the value sent as `reasoning_effort` (`[A-Za-z0-9._:-]`, 1–64; off may be `""`: nothing sent), `price` $ per million tokens 0–10,000 (input and output required) or `"free"` (no models.dev estimate); **400** `ep_bad_model_meta` `{model, field}`, `ep_invalid` (the provider could not be built: nothing saved); the codes above and `ep_bad_name` / `ep_bad_models` / `ep_no_models`, **409** `ep_too_many` `{max}`, **500** `fs` |
| `POST /api/endpoints/<id>` `{name?, baseUrl?, apiKey? \| noKey?, models?, allowLocal?}` | change one (a kept model keeps every field it leaves out; `null` takes one away); a new origin needs the key again; 404 `ep_not_found` |
| `POST /api/endpoints/<id>/delete` `{}` | remove one and its key: `{ok}`; 404 `ep_not_found` |
| `GET /api/providers` | `{providers: [{id, name, kind: "custom"\|"builtin"\|"endpoint", configured, source: "stored"\|"env"\|"ambient"\|null, sourceLabel (an env var NAME at most), authType, apiKeyLogin, oauth: {label, subscription}\|null, needsSignIn, modelCount, legacy, extra: "azure"\|"cloudflare"\|"bedrock"\|"vertex"\|null}], sweep: {at, running}, anyConfigured}`; CLIProxyAPI first. Starts a background sign-in check when the last one is over 10 minutes old |
| `POST /api/providers/check` `{}` | checks the stored subscription sign-ins now (20 s budget; `sweep.timedOut` when some are still running), then the same body |
| `POST /api/providers/:id/login` `{type: "api_key"\|"oauth"}` | starts a sign-in: **202** `{flowId}`; 404 `unknown_provider`; 400 `login_unsupported`; 409 `login_busy` (one at a time per server) |
| `GET /api/providers/login/:flowId?after=N` | long poll (≤ 25 s) for events after `seq` N: `{flowId, state: "running"\|"done"\|"failed", provider, type, seq, events, pending?, error?: {code, detail}, defaultSet?, default?, warnings?}`. Events: prompts `{kind: "prompt", promptId, type: "secret"\|"text"\|"select"\|"manual_code", message, placeholder?, options?, recommended?}` and notices `{kind: "event", type: "auth_url"\|"device_code"\|"info"\|"progress", …}` (URLs are https, or the loopback note, checked to hold no known secret; other text is display-masked; no answer is ever echoed). Failure codes: `login_cancelled`, `login_timeout`, `oauth_port_in_use`, `login_failed`, `bad_answer`, `bad_field`, `credentials_corrupt`, `credentials_fs`. 404 `flow_gone` |
| `POST /api/providers/login/:flowId/answer` `{promptId, value}` | answers the pending prompt (body ≤ 8 KB): `{ok}`; 404 `flow_gone` / `prompt_gone`; 400 `empty_answer` / `bad_answer` |
| `POST /api/providers/login/:flowId/cancel` `{}` | cancels it (frees its callback port): `{ok}`; 404 `flow_gone` |
| `POST /api/providers/:id/logout` `{}` | removes the stored credential: `{ok, warnings?: ["env_fallback"]}` (an environment key is used instead); 409 `env_managed` (environment / server credentials); 404 `not_stored` (also for `cliproxyapi`, which is set on its card) |
| `GET /api/models` | models of the configured providers: `{models: [{provider, providerName, id, name, reasoning, vision, contextWindow, thinkingLevels, needsSignIn, toolMode?, fast?}], default, pinned, thinkingDefault, codeMode, codeModePinned, autoTitles, favorites}` (`toolMode`: CLIProxyAPI's `code_mode` / `code_mode_only` hint; `codeMode`: the code mode setting in effect, `codeModePinned`: set by `--code-mode`; `autoTitles`: session titles written by the model; `favorites`: the starred models, `"provider/modelId"` keys) |
| `POST /api/settings/favorites` `{model, on}` or `{favorites}` | stars / unstars one model (`model`: `"provider/modelId"`, applied to the saved list) or replaces the list (at most 200 keys; body ≤ 64 KB): `{ok, favorites}`; 400 `bad_favorites`. Favorites come first, in a "Favorites" group, in every model menu |
| `POST /api/settings/titles` `{on}` | session titles written by the model (`true` / `false`; body ≤ 256 bytes): `{ok, autoTitles}`; 400 `bad_auto_titles`. Applies from the next session's first answer; a retitled session's open tabs get `event: title` `{id, title}` (masked) on every SSE stream |
| `POST /api/settings/codemode` `{mode}` | sets the code mode (`off`, `on`, `only`, `auto`; body ≤ 256 bytes): `{ok, codeMode}`; 400 `bad_code_mode`; 409 `code_mode_pinned` (`--code-mode`); 413 over the cap. Applies from each session's next message |
| `POST /api/models/default` `{provider, modelId, thinkingLevel?}` or `{model: null}` | sets (or clears) the default model: `{ok, default}`; 400 `unknown_model` / `bad_thinking`; 409 `provider_unconfigured` / `model_pinned` |
| `GET` / `POST /api/settings/subagent-models` `{model, on}` or `{subagentModels}` | the allowlist of models subagents (`subagent` spawn) and team members (`team` start) may use besides their session's model (`data/provider.json` `subagentModels`, up to 50 `provider/modelId` keys): `{ok?, subagentModels, max, pinned}` |

### Projects and folders

| Route | |
|---|---|
| `GET /api/projects` | `{projects: [{id, name, defaultName, path, display, color, colorAuto, createdAt, lastUsed, available, reason?, defaultModel, defaultModelState?, worktree: {env, set}}], colors, unreadable}`: the added projects in order (there is no default project; an empty list on a fresh home). `name` `""` = show `defaultName` (the folder name); `color` is the stored color or, with `colorAuto`, the automatic one (hash of the folder name, `h = h*31 + code unit` mod 8); `display` is `~/a/b` inside `$HOME`; `available: false` with `reason` (`project_missing`, `project_replaced`, ) when its folder cannot be used now. `?counts=1` adds `sessions: {active, archived}` per project (counts scan every conversation) |
| `POST /api/projects` `{path, name?, color?, holdsHome?}` | adds a folder (body ≤ 8 KB; `~` expanded, realpath'd): **201** the row; 400 `bad_path` / `path_not_absolute` / `not_directory` / `path_loop` / `bad_name` / `bad_color` / `project_in_piayn_home` (`$PIAYN_HOME`, its `data/` `logs/` `homes/` `mcp/` or inside them, Stage 6.5i); 403 `path_no_access` (not readable / searchable); 404 `path_missing`; any other folder, write access not required; 409 `project_exists` `{id}` / `project_holds_piayn_home` (a folder that holds those: send `holdsHome: true` to add it, logged with the peer) / `too_many_projects` `{max}` (200); 503 `projects_unreadable` |
| `GET /api/projects/:id/commands` | the project's prompt templates and skills (as `GET /api/sessions/:id/commands`, from the project root), for the `/` popup before a session exists; 404 `no_such_project`, 409 `project_unavailable` |
| `POST /api/projects/:id/rename` `{name}` | 0–80 characters after collapsing whitespace (`""` = the default name); body ≤ 4 KB; 200 the row; 400 `bad_name`; 404 `no_such_project` |
| `POST /api/projects/:id/recolor` `{color}` | one of `colors`, or `null` (automatic); body ≤ 1 KB; 200 the row; 400 `bad_color`; 404 |
| `POST /api/projects/:id/model` `{provider, modelId, thinkingLevel?}` or `{model: null}` | the project's default model (body ≤ 1 KB), checked like a session's own model; the level is clamped to the model and stored only when given (without one the default's level for that model applies). `null` clears it (the global default). 200 the row (`defaultModel`, `defaultModelState`: `ok` or the send gate's code; `model_unavailable` = no provider offers it now, its sessions then follow the global default); 400 `unknown_model` / `bad_thinking`; 404 `no_such_project`; 409 `model_pinned` / `provider_unconfigured` / `needs_sign_in`. Applies from the next message of every session of the project that follows the default |
| `GET /api/projects/:id/worktree` / `POST` | the project's worktree settings (Stage 10.3a, D484; settings > 프로젝트 > 워크트리). GET: `{settings, support: {ok: true} \| {ok: false, reason}, head?: {branch} \| {detached}, defaultBranch?, remotes, include, copyPreview}`; `settings` with every default filled: `{env: here \| worktree \| ask, base: {kind: head \| default} \| {kind: ref, ref: "refs/heads/<b>" \| "refs/remotes/<r>/<b>"}, fetch, carry, copy: {use: off \| auto \| custom, patterns}, setup: {command, timeoutS} \| null, branchPrefix}` (defaults: env `ask` where a worktree can be made, else `here` — Stage 12.4m, D638 —, `head`, false, true, `off`, null, `piayn/`); `support.reason` as `worktree_unavailable`'s; `include`: the project's top has a `.worktreeinclude`; `copyPreview` (Stage 10.4a, D490): what a new worktree's copy would take now under the project's rule (off or auto: auto's) — `{use: auto \| custom, count, bytes, more?, over?, files: [{path, size}]}` (the first 20 names; `more`: 1000 or more files, `over`: past 50 MB), `null` when it cannot tell in 5 s or the project cannot have a worktree; overlapping requests share one listing, kept 10 s. Local git only, never the network. POST (body ≤ 8 KB): the fields to change, `null` puts one back to its default: **200** `{settings}`; 400 `bad_worktree_settings {field}` (patterns: 20 of 200 characters at most, no control characters or `\`; the setup command 4000 characters at most, no known secret, `timeoutS` 10–3600; the prefix 40 characters at most, none in `piayn/` but `piayn/` itself); 404 `no_such_project`. Logged with the peer, the fields by name (the setup command by its length). Stored compact in `projects.json` (a field at its default is not stored; `env` is stored whenever it is given — a stored one is the owner's pick); the list rows carry `worktree: {env, set, chosen}` (`chosen`: env was picked; never picked: `ask` where the server last found a worktree can be made — `GET /api/projects` looks again after 30 s, 3 s at most a project —, else `here`) |
| `GET /api/projects/:id/branches?q=` | a new worktree's base picker: `{head?, local: [{name, ref, at?, subject?, current, elsewhere?}], remote: [{name, ref, at?, subject?}], more}`, newest first, `q` keeps the names holding it (any case); what git has locally, never a fetch; names display-masked (`masked: true`: it held a secret and cannot be picked); 404 `no_such_project`, 409 `project_unavailable` |
| `POST /api/projects/:id/remove` `{sessions?: "delete", expect?: {active, archived, trash?}}` | removes it from the list (the folder stays); its sessions in the trash are deleted for good first (Stage 13.1e: their worktrees and uploads go): `{ok: true, deleted: [session ids], left?}` (`left`, Stage 13.2a: how many of its deleted sessions may have left a worktree or uploads on the disk, when some: given up, the SSH host not connected, a project's folder, or used by another session); 400 `bad_remove_mode` (any other `sessions` value); 404 (also for `default`: there is no default project); 409 `project_in_use_unknown` when the sessions could not be counted (the count scans every conversation, deleted ones included, with no cap). Without `sessions`: 409 `project_in_use` `{active, archived}` while any non-deleted session (archived too) belongs to it. With `{sessions: "delete"}`: every session of the project (active and archived) is deleted first, like `POST /api/sessions/:id/delete` (open streams get `event: gone`); 409 `project_changed` `{active, archived, trash, left?}` (nothing deleted) when `expect` is not what the project has (`trash`, 0 when not given: its sessions in the trash, as `sessions.trash` of `GET /api/projects?counts=1`); 409 `project_busy` `{busy}` (nothing deleted) while any of them runs an answer or has queued messages; 500 `project_delete_failed` `{deleted, total}` when one cannot be deleted, or its worktree or files are still to be tried again (those already deleted stay deleted; the project and the rest stay; asked again, it goes on from there; after 4 such refusals in a row the project goes, what is left stays on disk and the log says so) |
| `GET /api/fs?path=&hidden=1` | the folder picker's listing (host-side; `path` defaults to `$HOME`): `{path (realpath), display, parent (null at /), home, writable, projectId?, dirs: [{name, path, link?, writable, projectId?}], truncated?}`; directories and links to directories only, dot folders only with `hidden=1`, natural order, ≤ 1000 entries and 2 s. Any readable folder can be listed and opened as a project; `writable` (the server user can write there) is a hint only. 403 `path_no_access`; 404 `path_missing` |
| `POST /api/fs/mkdir` `{path}` | creates one folder (non-recursive) in any existing folder the server user can write to; body ≤ 8 KB: **201** the listing of the new folder; 409 `path_exists`; 403 `path_no_access`; 404 `path_missing` (parent); 400 `bad_path` |

Project routes (`/api/projects*`, `/api/fs*`) are behind the same Host, peer, Origin, JSON content-type and auth checks;
their bodies are never logged; responses are display-masked. Every id in a path must be `default` or `p` + 10 of
`[a-z0-9]` (else 404); a wrong method on a known path answers 405.

### Extensions, memory, webhooks, spend, PiP and MCP

| Route | |
|---|---|
| `GET` / `POST /api/extensions` `{id, on}` | global extension switches (every switch of the table in [Agents, automation and extensions](#agents-automation-and-extensions)), saved in `data/extensions.json` and broadcast as `event: extensions` |
| `GET /api/memory?project=<id>` / `POST /api/memory` | project notes and proposals (`approve`, `reject`, `add`, `edit`, `delete`; `409 memory_changed` when the target note changed) |
| `GET` / `POST /api/webhooks`, `POST /api/webhooks/:id`, `DELETE /api/webhooks/:id`, `POST /hook/:id[/:secret]` | manage webhooks (Settings > Webhooks) and receive GitHub (`X-Hub-Signature-256`) or generic webhook deliveries (an address, secret or signature that is not right answers 404; a session that takes no message now 409, more than 30 posts an hour 429, a session that cannot be read now 503) |
| `GET /api/prices`, `POST /api/prices` `{on}`, `POST /api/prices/refresh` | `models.dev` estimated price table status, toggle and manual refresh (at most once a minute) |
| `GET` / `POST /api/spend` | server-wide token and estimated-cost ledger (by day, model, session and project) and the daily token limit (`{dailyLimit: tokens \| null}`); by session, a team member's row has `lead` and the answer has `teams` (each team's total, its lead's row first, then its members') |
| `GET /api/pip`, `POST /api/pip/open`, `POST /api/pip/limits` | PiP assistant session status, create/open (`{id}`), and reset PiP's turn/send limits |
| `GET` / `POST /api/mcp`, `POST /api/mcp/import`, `POST /api/mcp/latest`, `POST /api/mcp/runtimes`, `POST /api/mcp/ack` | list and create MCP servers, parse/apply pasted configs, check the latest `npm`/PyPI version before adding, set runtime paths, or acknowledge external config changes (clearing all approvals) |
| `POST` / `DELETE /api/mcp/:id`, `GET` / `POST /api/mcp/:id/approve` `{hash \| null}`, `POST /api/mcp/:id/enable` `{on}`, `POST /api/mcp/:id/project` `{projectId, on}` | edit or delete an MCP server, inspect or approve/revoke its `launchHash`, toggle it globally or per project (turning the switch on, enabling or approving an `ok` server, or turning a global server on in a project starts it once to list its tools) |
| `POST /api/mcp/:id/test`, `start`, `stop`, `restart`, `install`, `check`, `update` `{version}`, `reinstall`, `trust`, `tools`, `GET /api/mcp/:id/logs` | test, run or stop an MCP server instance, run its pinned package install, change its version (`""`, a tag or a range: run as written at every start, no install; exact: pinned and installed), re-pin a moved `command` binary or `npx` / `uvx`, filter its tools (`disabled`; an older client's `readOnly` is ignored), or read its masked stderr log |

### Sessions

| Route | |
|---|---|
| `GET /api/sessions/:id/model` | the session's next model: `{model: {provider, modelId}\|null, thinkingLevel, codeMode (the mode its next message runs with: off / on / only), modelSet (its own model), pinned, available, state, vision (it takes images), follows?}` (`follows`: `project` / `global`, whose default a session without its own model follows; absent with `modelSet` or under `--model`). Order: `--model` > the session's own model > its project's default > the global default |
| `GET` / `POST /api/sessions/:id/speed` `{speed}` | (Stage 10.4s, D505) the session's speed for a CLIProxyAPI model with `fast`: GET `{speed: "standard" \| "fast" \| "ultrafast"}`; POST (body ≤ 256 bytes) **200** `{ok, speed}` (`standard` clears it), **400** `bad_speed`, **404** for a session that is not there. Only that model's run requests send it |
| `POST /api/sessions/:id/model` `{provider, modelId, thinkingLevel?}` or `{follow: true}` | gives the session its own model (the level is clamped to the model) or makes it follow the default again; the same shape plus `ok`; 400 `unknown_model` / `bad_thinking`; 409 `model_pinned` / `provider_unconfigured` / `needs_sign_in`. A running answer switches at its next request |
| `GET /api/sessions` / `POST /api/sessions` `{projectId, worktree?, base?, fetch?, carry?, copy?, setup?, branch?, background?}` | list (the 200 most recent active sessions, up to 5000 conversations scanned; with `?project=<id>` the scan has no cap, so a project's older sessions are found; body `{sessions, more, now}` (`more`: the list stopped short, at 200 rows or the scan cap, so it may not hold every session even with fewer rows; `now`: the server's clock), rows `{id, title, createdAt, updatedAt, archived, projectId, worktree?: {branch}, busy?: true, endedAt?}`, title display-masked; `busy` while the session works (a live non-background task: its run, a manual compaction), `endedAt` when its last run ended (server clock, kept by the running process only, so a restart forgets it); sessions of the old default project carry the id of the project that took them over) / create a session in a project (`projectId` is required; body ≤ 2 KB): **201** `{id, projectId}`; 400 `project_required` (no body, `{}`, `""`, a non-string); 404 `no_such_project`; 409 `project_unavailable` `{reason}`. `worktree` left out: the project's choice (its worktree settings' `env`: a worktree only for `worktree`; the web UI always says). `worktree: true`: the session works in a git worktree of its own, `<project>/.piayn/worktrees/<id>`, made as the project's worktree settings say (`GET /api/projects/:id/worktree`), each of these over them: `base` (`"head"`, `"default"` (the remote's `HEAD` branch) or `{ref: "refs/heads/<b>" \| "refs/remotes/<r>/<b>"}`), `fetch`, `carry`, `copy`, `setup` (true / false; the setup command itself is only ever the project's) and `branch` (the new branch's name; else the project's prefix + the session's number, `piayn/<id>` by default). From the HEAD with carry on, the project's uncommitted changes and new (untracked, not ignored) files go along (new files ≤ 50 MB together); `/.piayn/` is added to `.git/info/exclude`. **201** `{id, projectId, worktree: {branch, base?}, fetched?: {failed: fetch_failed \| fetch_auth \| fetch_timeout}, copied?: {count, skipped, more?, failed?}, branchKept?: "rename_failed", setup?: {status, code}, skipped?: [paths of new files too big to copy]}` (`fetched`: made from what was fetched last; `branchKept`: the rename failed, the branch stays `piayn/<id>`; `setup`: the setup command's card's status and exit code); 400 `worktree_unavailable` `{reason: not_git \| not_toplevel \| not_main \| no_commits \| no_such_base}` (the project folder must be the top of a repository with a real `.git` folder and at least one commit; no session is created) / `bad_worktree` (not a boolean, or `{reason}`: `not_worktree` (these options without a worktree), `bad_base` / `bad_fetch` / `bad_carry` / `bad_copy` / `bad_setup`, `fetch_needs_remote` (a fetch asked for without a remote-tracking base), `carry_needs_head`, `no_setup` (setup asked for, none set)) / `bad_branch` (not a name git takes, or one in `piayn/`); 409 `branch_exists`; 500 `worktree_failed` (the session is deleted again, and the folder and the branch its make had made go). With `background: true` too (what the web UI sends): **201** `{id, projectId, worktreePending: true}` as soon as the repository is checked and the session exists; the worktree is made after (a message sent meanwhile waits for it, a delete too; the row and `/state` say `worktreePending: true` until then), and `event: worktree` on every stream says how it ended: `{id, branch, base?, fetched?, copied?, branchKept?, setup?, skipped?: count}` (as the answer above), or `{id, failed: {error, code, params?}}` (the session is deleted again, its streams end with `event: gone`); before that, each step as it starts: `{id, step: fetch \| add \| copy \| setup}` (`/state` `worktreeStep` the same while it is made). A session whose worktree was still being made when the server stopped is deleted at the next start, and what its make had made goes after (an SSH project's once its host is connected); a setup command a server stop cut short (the meta's `setupPending`) becomes a `killed` command item at the next start |
| `GET /api/sessions?archived=1&project=<id>` | archived sessions only (any other value or none: active only; deleted sessions are never listed); `project` limits the list to one project (404 `no_such_project` for an unknown id) |
| `GET /api/sessions/events` | SSE for a tab with no session open: only `event: sessions` (as on a session stream below: the current activity first, then each change), `event: providers`, `event: title` (the model wrote a session's title: `{id, title}`, as on a session stream), `event: worktree` (a new session's worktree made or not: see `POST /api/sessions`), `event: masking` `{on}` (the `secret-masking` switch changed; on a session stream too), `event: ping` (as on a session stream), `event: logout` |
| `GET /api/sessions/:id/events` | SSE: full UI state on every change (from pi-durable `viewState` + `pi.live`): `{busy, model, thinking, items, usage, compacting, compactionFailure?, instructions, live?}` (`live`: only while a run, a compaction or a provider backoff exists, `{now (server clock), startedAt? (when the run's task started), retry?: {at, attempt (the next one), what: generation\|compaction, error (masked, ≤ 200 characters)}}`; `compacting`: a compaction runs; `compactionFailure: {taskId, reason, error}`: the newest failed one, until one succeeds; `instructions`: the session has its own, never the text; a `reset` note item carries `handoff` when one was given, a `compaction` note item the `summary` the model now sees, masked, ≤ 8000 characters) (`model`: the last one used, `provider/id`; a `codemode` tool item also has `calls: [{id, name, target, status: pending\|running\|ok\|error\|cancelled, durationMs?, error?, output? (a running call's tail)}]` and `callsDropped?`: targets only, never full arguments), usage = `{input, output, cacheRead, cacheWrite, cost, context, contextWindow, compactAt, compactBackgroundAt}` (numbers only; `contextWindow`/`compactAt` are 0 for a model without a known window). Also `event: sessions` `{busy: [ids], ended: {id: endedAt}, now}` for **every** session: once when the stream opens (every working session, the 200 most recent `endedAt`), then whenever a session starts or finishes working (`ended`: only those that just finished) — the sidebar's row status, the tab title and the favicon. `event: ping` `{every: 15000}` as the stream opens and every 15 s after: a page that hears nothing on a stream for 2.5 periods opens it again |
| `GET /api/sessions/:id/state` | the same state once, plus `projectId`, `worktree?: {branch}` and, while its worktree is being made, `worktreeStep` (`fetch` / `add` / `copy` / `setup`) (also for a session outside the listed 200). `branch?` (and `detached: true` for a commit's first 7 characters): what the session's folder has checked out, read from its `.git` HEAD (a folder inside a repository has none); the SSE state carries it too, re-read at most every 2 s. Note items `worktree_created` / `worktree_created_skipped` / `worktree_removed` carry `params: {branch, count?}` |
| `POST /api/sessions/:id/fork` | `{entryId, worktree?, setup?}`: fork from one of the session's answers (one that called no tools): a new session of the same project whose history is this one's through that answer, titled "<title> (fork)"; the source stays as it is. Without `worktree` the fork works in the project folder; `worktree: true` gives it its own git worktree made from the source's folder (its worktree, else the root: its HEAD and changes), with the project's ignored-file copy, branch prefix and setup command (`setup: false` leaves the command out, `true` asks for it: 400 `bad_worktree {reason: no_setup}` when none is set; without a worktree `{reason: not_worktree}`). **201** `{id, projectId, forkedFrom: {sessionId, entryId}, worktree?, skipped?, setup?}`; 400 `bad_entry` / `not_forkable` / `bad_worktree` / `worktree_unavailable {reason}`; 404 `no_such_entry`; 409 `project_unavailable`; 500 `worktree_failed`. Rows and `/state` carry `forkedFrom` (`/state` also the source's `title` and `gone`) |
| `POST /api/sessions/:id/resend` | `{entryId, text?, model?, worktree?, setup?, requestId?}`: send one of the session's messages again in a new session that forks just before it (none of the history when it was the first; `forkedFrom.entryId` 0). `entryId`: a user message, or an answer (Retry on its model-error / cut-off note, which state items mark `retryable`: the user message before it). `text`: an edit (absent or unchanged: the stored message, attachments included); `model` `{provider, modelId, thinkingLevel?}`: the new session's own model (checked like `POST /model`; the level defaults to this session's). Everything is checked before the fork exists; the source stays as it is. `requestId` (1-100 chars): a repeated request finds its fork and sends nothing twice (**200**). Titled "<title> (edit)" / "(retry)". `worktree` and `setup` as for a fork. **201** `{id, projectId, forkedFrom, edited, model?, worktree?, skipped?, setup?, images: {sent, skipped}}`; 400 `bad_entry` / `not_resendable` / `bad_text` / `text_required` / `text_masked` / `bad_request_id` / `bad_worktree` / `worktree_unavailable` / `unknown_model` / `bad_thinking`; 404 `no_such_entry`; 409 the send gate's codes (`provider_unconfigured`, `model_unavailable`, `needs_sign_in`, `model_pinned`), `project_unavailable`; 413 `message_too_large` |
| `GET /api/sessions/:id/worktree` | what deleting the session would lose with its worktree (the delete confirmation): **200** `{branch, loss: {gone?, changes: {count, more?} \| null, env: {count, paths} \| null, nested: {count, changes, env, unknown, locked, made?}}}` — `changes`: the files `git status --porcelain` lists (`more`: the list was cut at 1 MiB, at least that many), `env`: the env files git ignores, also in ignored folders, not in `node_modules` (`paths`: the first three, relative, display-masked), `null`: not known (git failed, 8 s, over 1000 env files), `gone`: the folder is not there (nothing lost), `nested`: the worktrees inside it, added up (one that still has changes, ignored env files or a lock, or cannot be checked, when the trash ends keeps the folder), and apart from them `made` `{count, changes, env, unknown, locked}` when the session's own commands made some: those the end of the trash removes first, changes too. git runs on this computer (an SSH project's on its host) with no optional locks; nothing changes. 404 `no_worktree` (none of its own); 409 `project_unavailable` |
| `GET /api/cleanup?days=<0\|7\|30\|90>` / `POST /api/cleanup` | the archived sessions' cleanup. GET (default 30; 0: any age): the archived sessions (not deleted, not a subagent's, not PiP's) last used that many days ago or more, the oldest first, at most 500: **200** `{days, sessions: [{id, title, projectId, updatedAt, worktree?: {branch, bytes \| null, loss \| null}}], more, totals: {sessions, worktrees, changes, changesMore?, env, unknown, bytes, bytesUnknown}}` (`loss` as `GET /api/sessions/:id/worktree`; `bytes`: `du -sk` on this computer (an SSH project's on its host), 5 s; `null`: not known; at most 3 worktrees at once, none started after 15 s; `more`: older ones left out); 400 `bad_days`. POST `{ids: [1-500 session ids], mode: "worktrees" \| "sessions"}` (body ≤ 64 KB): each, in order, if it is still archived: its worktree removed as `DELETE /api/sessions/:id/worktree` does, or the session deleted as `POST /delete` does (its worktree too; uploads stay) — **200** `{done: [ids], stayed: [{id, why: gone \| not_archived \| no_worktree \| busy \| in_use \| project_unavailable \| failed}]}`; 400 `bad_cleanup` |
| `GET /api/cleanup/worktrees?project=<id>` | the same for deleting every session of a project (Stage 13.1e: those in the trash and the worktrees their commands made too; Stage 13.2a: and those of its deleted sessions whose cleanup did not finish), added up: **200** `{worktrees, changes, changesMore?, env, unknown, made?, nested?, offline?}` (`nested`: another worktree is inside one of them, or that is not known; `offline`: its SSH host is not connected; `made`: how many of the worktrees agents made, when some; `unknown`: worktrees not checked: a part not known, or not started within 6 s; at most 3 at once); 404 `no_such_project` |
| `GET /api/cleanup/tmp` / `POST /api/cleanup/tmp` | (Stage 12.1v) the sessions' temporary folders of every local project. GET: **200** `{ms, folders: [{projectId, id, state: live \| trash \| deleted, title?, busy?, bytes \| null, files \| null, modifiedAt \| null, partial?}], more}` (at most 500, the most recently changed first; each look at most 20,000 entries and 3 s, none started after 15 s: `null`). POST `{folders: [{projectId, id}] (1-500), live?: true}` (body ≤ 64 KB): each removed — a live session's only with `live` — **200** `{done: [{projectId, id}], stayed: [{projectId, id, why: live \| no_such_project \| failed}]}`; 400 `bad_cleanup` |
| `DELETE /api/sessions/:id/worktree` | remove the session's worktree: its folder goes (with any uncommitted changes in it), git prunes its record, the branch stays; commits made on a detached HEAD that no branch, remote or tag has get a branch `piayn/kept-<hash>` first, and so do the commits a bisect, rebase, merge, cherry-pick or revert stopped there still points to, on a branch too, with those it has not come to yet, and the uncommitted changes its `--autostash` put away (`git stash apply piayn/kept-<hash>` brings them back) (the worktrees inside it and the cleanup sheet's too; one that cannot be made keeps the folder); the session works in the project folder again and its transcript gets a note. **200** `{ok, branch, session}` (the list row); 404 `no_worktree`; 409 `session_busy` (it works or has queued messages: stop it first) / `subagents_in_worktree {count}` / `sessions_in_folder {count, title, project, archived, more}` (sessions opened in that folder as another project, idle ones too: delete them first; it names one, a subagent as the session it works for) / `sessions_unread` (could not check for them) / `trash_in_folder {count, title, project, more}` (Stage 13.3a: a session in the trash worked in that folder: restore it to keep its work, or delete it for good) / `project_unavailable`; 500 `worktree_remove_failed`. No body (413 over 1 KB). Deleting a session (also with its project) removes its worktree the same way (branch kept; a failure is only logged) |
| `GET /api/sessions/:id/branches` / `POST` `{name, create?}` | the branch picker: the session folder's local branches (its worktree, else the project root; piayn's own git). GET `{folder: worktree\|root, shared?, head?, branches: [{name, current, at?, subject?, elsewhere?: {where: root\|session\|other, sessionId?}, masked?}], more, changed}`: the current branch first, then newest commit first, at most 500; `elsewhere`: checked out in another worktree (not pickable); `shared`: other sessions working in the project root; `changed`: tracked files with uncommitted changes; names and subjects display-masked (`masked`: it held a secret). POST switches to the branch, or (`create: true`) to a new branch from HEAD (body ≤ 4 KB): **200** `{ok, changed, created, from, branch, notified}`; a transcript note with a model message goes to the session and, for the project root, to every other session working there (`notified`); every open stream re-reads its branch. 400 `bad_branch` (not a name `git check-ref-format --branch` takes, `-…`, `@{`) / `branch_unavailable {reason: not_git}` (the folder is not the top of a repository); 404 `no_such_branch`; 409 `session_busy` / `sessions_busy {busy, title, project, archived, more}` (another session in the folder works; it names one) / `subagents_busy {busy}` (only the session's own subagents do) / `sessions_in_folder {count, title, project, archived, more}` / `sessions_unread` (in a worktree: a session opened there as another project, as for its removal) / `uncommitted_changes {count}` (a switch, not a new branch) / `branch_exists` / `branch_in_use {where, sessionId?}` / `switch_failed` (git's words, masked) / `project_unavailable` |
| `POST /api/sessions/:id/messages` `{text, requestId?, whenBusy?, attachments?, about?}` | send (**404** if the session was deleted meanwhile; **409** for the session's own model, else the default: `provider_unconfigured` (no model, or its provider is not set up; `params: {model, provider}` when there is a model), `model_unavailable` (`params: {model, provider}`) when the registry does not offer it, `needs_sign_in` (`params: {provider}`); a session following the default is switched to it first). `attachments`: up to 10 `{name, display?}` of files uploaded to this session (`name` = the stored name; `text` may then be empty); each must still be a plain file there (else **400** `not_found`); the answer adds `images: {sent, skipped}` (images sent to the model / not sent). While the session works, `whenBusy` `"steer"` (the default) places it after the current tool round; `"followUp"` runs it after the answer, one per turn; `"interrupt"` stops the run, sends it first and keeps the queued messages behind it (the answer comes once it went; the queue cap does not apply; **409** `interrupt_not_sent` when it could not go, `queue_changing` when the queue kept changing) (anything else: 400). At most 10 queued messages per session (**409** `queue_full` `{max}`). Other error codes: **413** `message_too_large`, **400** `text_required` / `bad_json_body` / `input_unscannable`. The same `requestId` means the same message, including one that was withdrawn (use a new id per send). `about: {session: "<id>"}` (PiP's conversation only, **400** `about_not_pip` elsewhere; exactly that shape with a non-blank text, else **400** `bad_about`; **404** `no_such_session` when that session is gone or is PiP): the text quotes a passage of that session's answer, and PiP's model also gets, for this message only, a part saying it comes from session #id and its title (not shown in the transcript, left out of PiP's notes) |
| `DELETE /api/sessions/:id/queue/:sid` | withdraw one queued message by its submission id (the state's queued item `id`): `{withdrawn: 0\|1}`, 0 = already placed or withdrawn |
| `DELETE /api/sessions/:id/queue` | withdraw every queued message: `{withdrawn: n}`. Queued compaction/reset writes are never withdrawn. Both queue routes read no body (413 over 1 KB); the global Origin and JSON content-type checks apply |
| `POST /api/sessions/:id/uploads` `{name, data}` | upload one file (`data` = standard base64, ≤ 10 MiB decoded; JSON body ≤ 14 MiB): **201** `{name, display, path, size, mime, image}` (`path` is relative to the session's project: `.piayn/uploads/<id>/<name>`). Errors carry a `code`: 413 `too_large`, 400 `bad_data` / `secret` / `unscannable`, 409 `too_many` / `not_plain` / `exists` / `project_unavailable` `{reason}`, 429 `busy` |
| `GET /api/sessions/:id/uploads/:name[?from=<id>]` | a stored **image** (PNG/JPEG/GIF/WebP by magic number, checked on every request) with its sniffed content type; 404 for anything else (also text files and symlinks); 500 when it could not be read; 403 for a cross-site `Sec-Fetch-Site`. `from`: a session this one was forked from (a fork's inherited messages show the source's files; state attachments carry `owner`), else 404 |
| `POST /api/sessions/:id/abort` | stop; the queued messages are held (not in PiP's own session): `{ok, held}` (how many wait held now) |
| `POST /api/sessions/:id/held` `{action: "send"}` / `POST /api/sessions/:id/held/:key` `{mode: "send" \| "edit"}` / `DELETE /api/sessions/:id/held/:key` | what a Stop held (state `held: [{key, mode, text, from, editable}]`): send all in their order or one (`{sent}`; the model and send gates as a message's; **409** `held_queue_full` `{max}` when the queue would pass its cap, nothing sent), edit one of your own back (`{text, attachments}`; **409** `held_not_editable`, `held_text_masked`), drop one (`{dropped: true}`); **409** `held_gone`, **400** `bad_held_action` |
| `POST /api/sessions/:id/compact` `{instructions?}` | summarize the older part of the context now (pi-durable `Conversation.compact`; `instructions`: an optional focus for the summary, ≤ 8000 characters). The same model gate as `/messages` (**409** `provider_unconfigured` / `model_unavailable` / `needs_sign_in`); the session's next model is applied first. Waits up to 2.5 s: **200** `{ok, outcome: "done" \| "nothing" \| "failed" \| "aborted", error?}`, else **202** `{ok, outcome: "started", task}` (the state's `compacting` / `compactionFailure` follow it; a failure's `compactionFailure.taskId` is `task`). **409** `compacting` while one runs. Allowed while the session works (the summary is placed at the next boundary); Stop aborts it |
| `POST /api/sessions/:id/reset` `{handoff?}` | start a new context: the model no longer sees earlier messages (they stay stored, but the view shows the active context only); `handoff` (≤ 20000 characters) becomes the new context's first message and shows under the note. While the session works it is placed at the next boundary. `{ok: true}` |
| `GET` / `POST /api/sessions/:id/instructions` `{text}` | the session's instructions for the model, sent after piayn's own prompt sections in every request: GET `{text, masked}` (display-masked; `masked`: parts of the stored text are hidden, e.g. a URL password); POST stores `text` trimmed (≤ 8000 characters; `""` clears them; a known secret is stored as `[REDACTED]`) and answers `{ok, text}`; unchanged text, or GET's text sent back unchanged, writes nothing (hidden values are kept); an edit that keeps a hidden part is refused with **400** `instructions_masked` (retype or remove it). They apply from the next request, also mid-answer |
| `GET /api/sessions/:id/history?before=<entryId>&limit=N` | items older than the state's: those of the stored entries with an id below `before` (omitted: from the newest), including the messages before a compaction or a new context, oldest first, display-masked and clipped like the state; whole entries only, `limit` items at most (1–400, default 200). **200** `{items, hasMore}`; 400 `bad_before` / `bad_limit`. The state says `earlier: true` when there are any (the UI's "Load earlier messages") |
| `GET /api/sessions/:id/entry/:entryId` | the whole output of a tool result (a tool item whose output the state clipped carries `truncated: true` and its result's `resultEntryId`): **200** `{entryId, toolCallId, text, truncated}`, display-masked, at most 1 MiB (`truncated` past that); 404 for an id that is not one of this session's tool results |
| `GET /api/sessions/:id/search?q=<text>` | find in the session (Stage 2.5i): the query (1–200 characters once trimmed; white space runs as one space, case ignored) over the session's whole stored history (earlier history and messages before a compaction or a new context included): user messages, answers, thinking, tool calls' targets (path, command, pattern, …) and outputs, compaction summaries and handoff notes. Searched after display masking, so a secret is never found nor shown. **200** `{matches: [{entryId, type, n, snippet, from, len, at?, name?}], total}`: newest first, one per item, at most 100 (`total` counts all); `n` is the item's place among its entry's items, `from`/`len` the hit in the snippet. 400 `bad_find_query {max}`. The query is never logged |
| `GET /api/sessions/:id/export` | the whole transcript as a Markdown download (`text/markdown`, `content-disposition: attachment`): every message of the session's whole history (not only the 400 items the state carries, and including the messages before a compaction or a new context), tool calls folded into `<details>` with their command and result (long output keeps its start and end), notes, compaction summaries; the model's thinking and queued inputs are left out; display-masked. **403** when the browser says another site started the request (`Sec-Fetch-Site`) |
| `GET /api/sessions/:id/view?path=` | the file viewer: a file or folder of the session (a relative `path` from the session's folder, its worktree if it has one; `""` is that folder), confined to the project root by realpath (symlinks followed; no name-based rules) and read through the server's file helpers. `{kind, path, display, size, lang}` with `kind` one of `text` (`text`: at most 512 KiB, display-masked), `image` (by extension; load it from `/raw`), `dir` (`entries [{name, dir, link}]` dirs first, at most 1000, `truncated`, `parent` or null at the root), `binary`, `too_large`. `path` is absolute (send it back to open an entry), `display` relative. **400** `bad_path`, **403** `outside_project`, **404** `no_such_file` |
| `GET /api/sessions/:id/download?path=` | the viewer's Download (Stage 5.0p): a regular file's bytes as they are (never masked), streamed through the project's file reader, as `application/octet-stream` and `attachment` with `filename` (ASCII) and `filename*` (RFC 5987) of its masked name; `private, no-store`. `/view` says `download: true` for a file that can be. `?check=1`: the same checks and open, **204** without the bytes. Same path rules as `/view`. **404** `not_a_file` (a folder, a FIFO, a device), **413** `download_too_large` (over 512 MiB), **429** `download_busy` (two downloads of the project under way), **403** `file_no_access`, `outside_project` or a request another site starts. Logged: the byte count only. The export's `filename*` encodes `' ( ) *` too |
| `GET /api/sessions/:id/raw?path=` | an image of the session's files for the viewer and for image paths in answers (`![alt](shots/a.png)`, `<img>`): png/jpeg/gif/webp by their bytes (never SVG), at most 10 MiB, refused when it holds a known secret; same path rules as `/view`. **403** for a request another site starts (`Sec-Fetch-Site`), **404** otherwise |
| `GET /api/sessions/:id/image/<entryId>/<n>` | the `n`-th image a tool returned (a `read` of a png): the image parts of this session's stored tool result `entryId` (the tool card's `resultEntryId`; state tool items carry the count as `images`). png/jpeg/gif/webp by their bytes (never SVG, whatever type the part claims), at most 10 MiB, refused when it holds a known secret; `private, no-store`. **403** for a request another site starts (`Sec-Fetch-Site`), **404** for anything else (another session's entry, not a tool result, no such image), **500** when it could not be read, **405** for other methods |
| `GET /api/sessions/:id/files` | the session folder's files for `@` mentions in the composer (its worktree if it has one, else the project root): `git ls-files --cached --others --exclude-standard` (piayn's own git), or outside git a capped walk (hidden and dependency folders skipped). `{files, truncated, version, source}`; paths are relative, `.piayn/` and paths holding a known secret are left out; kept a few seconds per folder. `?since=<version>` answers `{same: true, version}` while unchanged; `?q=` keeps only the paths holding it (any case). **400** `bad_query` |
| `GET /api/sessions/:id/changes` | the Changes view: the session folder's uncommitted changes (its worktree if it has one) and the files the agent wrote or edited in the session (its write / edit calls and its codemode scripts' ones). piayn's own git (`status --porcelain -z`, `diff HEAD --numstat`, new files counted with `diff --no-index`). `{git, noCommits?, files: [{path, from?, status: M\|A\|D\|R\|??, added?, removed?, byPi, masked?}], more, piOnly: [{path, entryId, masked?}]}`: at most 500 files (`more`: the rest); `piOnly` is the agent's files with no uncommitted change (all of them outside git); paths relative, display-masked (`masked`: it held a secret, it cannot be asked for); `.piayn/` never listed |
| `GET /api/sessions/:id/changes/diff?path=` | one changed file's diff against the last commit (a new file: its whole content), `--no-ext-diff --no-textconv`, at most 300 KB: `{path, status, diff, truncated}`, display-masked. Only a path `git status` lists. **400** `bad_path`, **404** `no_such_change` |
| `POST /api/sessions/:id/changes/revert` | `{path}`: put one changed file back as the last commit has it (edits undone, a deleted file back; a new file deleted, through piayn's own git). Refused while the session works (**409** `session_busy`) or another session in the folder does (**409** `sessions_busy` `{busy, title, project, archived, more}`; only its own subagents: `subagents_busy` `{busy}`), in a worktree while a session opened in that folder as another project is there (**409** `sessions_in_folder` `{count, title, project, archived, more}`, `sessions_unread`), for a rename, a merge conflict or a nested repository (**409** `not_revertible` `{reason}`), a path git does not list (**404** `no_such_change`). A transcript note tells the agent (it sees it at its next request). `{ok, path, kind: restored\|deleted}` |
| `POST /api/sessions/:id/plan` | plan mode (the composer's Plan chip, the session ⋯ menu, `/plan`): `{on: true\|false}` → `{ok, on, changed, session (the list row), plan?: {on, at}}` (the same value again changes nothing). While it is on the model is told to explore and propose a plan, and every tool call that could change something is refused with a tool error (`write`, `edit`, and `bash` except simple read-only commands such as `ls`, `cat`, `grep`, `find`, `git status/log/diff/show` with no redirects, globs, variables or substitutions; a codemode script's calls get the same check; the project's MCP tools pass; the `subagent` tool passes, but every spawn is read-only and only read-only subagents get work; `team` is blocked). It is a planning aid, not a security boundary. `{approve: true, requestId?}` turns it off and sends "The plan is approved. Go ahead and carry it out; when you report, show its checklist with finished steps marked [x]." as the next message: **202** with the send's answer; 409 `plan_off` (not on), 409 `session_busy` (working), the send gate's refusals as `POST /messages`. `{approve: true, goal: "<command>"}` also sets the session's goal (as `POST /goal`) before the approval goes, so the work the plan starts is checked: the command's refusals are `/goal`'s (and 400 `goal_masked` when it holds `[REDACTED]`), and change nothing; the 202 has `goal`; a send that fails drops that goal again and puts back the one it replaced. `/state`, the SSE state and list rows carry `plan` (`{on, at}`; rows `plan: true`) while it is on. A fork starts with it off |
| `POST /api/sessions/:id/schedules` | a scheduled message (the header's clock chip, the session ⋯ menu, `/schedule`): `{when, text?, zone?}` → 201 `{ok, schedule, schedules}`. `when` starts with the time (`in 30m`, `tomorrow 9am`, `every weekday 8:00`, `every 30m between 9:00 and 17:00 on weekdays`, ...) followed by the message unless `text` is given; `zone` is an IANA time zone (default: the server's). 400 `bad_schedule`, `bad_zone`, `bad_when`, `when_too_often` `{min}`, `when_too_far`, `when_passed` `{at}`, `when_ambiguous`, `when_window_bad`, `when_window_same`, `when_window_days`, `when_window_clock`, `when_window_long`, `schedule_text_required`, `input_unscannable`; 413 `text_too_long` `{max: 4000}`; 409 `too_many_schedules` `{max: 50}`. Neither the text nor the time is logged. `compactBefore` (true or false, kept for a repeat only): it compacts before each sending after the first. Or the time as data instead of `when`: `{text, next?, every?, zone?}` (`next` a moment in ms for one that goes out once; `every` as below, `next` its first run for one every so many minutes without a window). `/state` and the SSE state carry `schedules` (`[{id, text, next, every?, zone, createdAt, runs, skipped?, skippedAt?, paused?, revision?, compactBefore?}]`, `every` `{minutes, window?: {from, to, days?}}` or `{at, days?}`, soonest first); a sent one is a user item with `scheduled: true`; one that could not be sent leaves a note (`schedule_queue_full`, `schedule_failed`); a repeat that skipped turns while its last message waited, `schedule_skipped` `{id, text, count}` (`schedule_skipped_held` when a Stop held it) |
| `DELETE /api/sessions/:id/schedules/<id>` | cancel a scheduled message → `{ok, schedules}`; 404 `no_such_schedule` |
| `PUT /api/sessions/:id/schedules/<id>` | edit a scheduled message in place: `{text?, when? \| next?, every?, zone?, revision?, compactBefore?}` → `{ok, schedule, schedules}` (`compactBefore`: a repeat compacts before each sending, as in the POST; `when` is a time alone here; `zone` applies only with a new time; runs, skips and a pause stay; `revision` counts the edits). 409 `schedule_changed` `{revision}` when `revision` is not the schedule's (edited meanwhile); 404 `no_such_schedule` (409 for a one-time message that was sent just now); the POST's 400 and 413 refusals. The message never goes out twice nor in its old words: the edit hands the schedule to a new task in one step |
| `POST /api/sessions/:id/schedules/<id>` | pause or resume a scheduled message: `{paused: true \| false}` → `{ok, schedule, changed, schedules}` (`paused` is when it was paused). Paused, it sends nothing (also past its time and across restarts). Resumed, a repeat goes on from its next run still to come; a one-time message whose time passed while paused goes out at once. 400 `bad_schedule`, 404 `no_such_schedule`. People only: PiP and agents do not pause or edit |
| `POST /api/sessions/:id/progress` | plan progress (Stage 5.2d, the header's work chip): `{clear: true}` → `{ok}` hides the session's checklist until the agent writes a new one; 400 `bad_progress` for any other body. `/state` and the SSE state carry `progress` (`{done, total, blocked?, now?, nowBlocked?, source: "answer", steps: [{text, state: open\|done\|blocked}]}`, at most 50 steps, names masked and cut) while there is a list; list rows carry `progress: {done, total, blocked?}`, the `sessions` event `progress: {id: [done, total, blocked] \| 0}` for the ones that changed, `GET /api/running` a session's `checklist: {done, total, blocked?, now?, nowBlocked?}`. A fork starts without one |
| `POST /api/sessions/:id/goal` | the "done when" goal (the header's work chip, the session ⋯ menu, `/until`, a plan's approval): `{command}` → `{ok, goal: {command, tries, max, at}, session}` (replaces any goal, its checks start at 0); `{clear: true}` → `{ok, changed, session}` (drops the goal and how the last one ended). 400 `bad_goal` (empty, not text), 413 `text_too_long` (over 2000 characters), 400 `input_unscannable`, 400 `goal_secret` (holds a known secret value). The command is never logged. `/state`, the SSE state and list rows carry `goal` (`{command, tries, max, at, checking?}`; rows `goal: true`), and once it is met or given up `/state` and the SSE state carry `goalEnd` (`{event: met\|gave_up, at, tries, max}`) until your next message, a new goal or a clear; the transcript shows goal notes (`goal_set`, `goal_failed` with the output folded, `goal_cut_off`, `goal_met`, `goal_gave_up`, `goal_dropped`). A Stop of a running session drops it. A fork starts without one |
| `GET /api/sessions/:id/commands` | the session's prompt templates and skills for the composer's `/` popup: `.pi/prompts/*.md`, `.pi/skills/…/SKILL.md` and `.agents/skills/…/SKILL.md` in the session folder and each folder above it up to the project root (a worktree session: up to its worktree's top, the root's folder standing in for a kind the worktree has none of), then `$PIAYN_HOME/prompts` and `$PIAYN_HOME/skills` (read on the host; files inside those folders only, 64 KB each; first of a name wins). `{commands: [{name, kind: template\|skill, description, argumentHint?, source: project\|global}]}` (a skill as `skill:<name>`; display-masked). Sending `/name args` or a text with `/skill:name` tokens (`POST /messages`) sends the expanded text: the template with `$1`/`$@`/`$ARGUMENTS` filled, or the skill's instructions in Pi's `<skill>` block then the text. A `/skill:name` at the start or after a space anywhere in the text counts (Stage 12.7b): each skill it names gets one block, in the order they first come, then the text without the skill tokens it starts with (one in the middle stays as typed; a template's text gets the blocks before it; a name no skill has stays text; 409 `skill_off` when one is off; 413 `message_too_large` past 265 536 characters in all); the item keeps `command {kind, name, typed, skills}`, and a resend sends it again with its command (an edited `/name …` is expanded again) |
| `POST /api/sessions/:id/rename` `{title}` | 1–80 characters after collapsing whitespace (else 400 `title_required` / `title_too_long` `{max}` / `title_unscannable`); stored display-masked; a renamed session keeps its title (the first message no longer sets it); does not change its position. `{ok, session}` (the list row) |
| `POST /api/sessions/:id/archive` `{archived}` | `true` hides it from the default list, `false` returns it (anything else: 400); does not stop a running session; a new message also un-archives it. `{ok, session}` |
| `POST /api/sessions/:id/delete` | stops a running session (queued messages withdrawn), then hides it for good: every route for it answers 404 and its open event streams end with `event: gone`. The transcript stays in `data/piayn.sqlite` (see PIAYN_HOME). `{ok: true}` |
| `GET /api/sessions/:id/tree?path=&all=1`, `GET /api/sessions/:id/tree/status` | the Files tile's directory listing (git-ignored entries hidden unless `all=1`) and git status marks (`M`/`A`/`R`/`U`, folder dots, deleted count) |
| `POST /api/sessions/:id/shell` `{command, context?, requestId?}`, `POST /api/sessions/:id/shell/stop`, `GET /api/sessions/:id/shell/:entryId` | run a user `!cmd` (`context: true`) or `!!cmd` (`context: false`) shell command in the session's folder (on this computer, an SSH project's on its host), stop a running one, or fetch its full output. `requestId` (1–100 characters, else **400** `bad_request_id`): the same id again runs nothing — **202** `{ok, repeat: true, run}` while that command runs, **200** `{ok, repeat: true}` once it ended (also after a restart) |
| `GET` / `POST /api/sessions/:id/spend` `{limit: tokens \| null}` | the session's token and estimated-cost breakdown (its subagents included) and its per-session token limit |
| `GET` / `POST /api/sessions/:id/team` | the session's team status (lead and members) and continuing after the 20-message personless relay cap |
| `GET` / `POST /api/sessions/:id/watch` `{pr?}`, `DELETE /api/sessions/:id/watch[/:watchId]` | list, start or stop PR watches on the session's repository (up to 5 per session) |
| `GET` / `POST /api/sessions/:id/pr` `{action: "preview", title?, body?, draft?} \| {action: "create", token, expect}` | (switch `pr-create`) the folder's branch and push record; preview a pull request of a pushed branch into the default branch (an open one is shown instead), or create it with the preview's token and 64-hex hash |
| `GET` / `POST /api/sessions/:id/pr-comment` `{action: "post", id, expect} \| {action: "reject", id}` | list the session's PR comment proposals, post an approved proposal (`expect` = the proposal's 64-hex SHA-256), or reject one |
| `GET` / `POST /api/sessions/:id/push` `{action: "preview" \| "push" \| "cancel", …}` | check whether push is enabled for the session, preview a branch push in a quarantine repository, push the previewed commit from the mirror, or cancel a preview |

rename / archive / delete are JSON POSTs under the same global rules as every state-changing request (Origin
required, `application/json`, else 403 / 415) and each caps its body at 4 KB (**413**); the delete body is ignored
(none or `{}`). All three answer 404 for an unknown or already deleted session.

### Not yet

**Not yet:** moving a session to another project (planned as `POST /api/sessions/:id/project {projectId}`; a session's
project is fixed at creation); per-project `.pi/settings.json` model defaults; favorite folders (the project list
serves that purpose).

## Tests

```bash
bun run test                    # the whole suite, the usual way: every tests/*.test.ts with --parallel (PIAYN_TEST_JOBS
                                # workers, default 8; slowest files first from tests/timings.json), then the
                                # *.serial.test.ts files (wall-clock guards) on their own; no provider network calls.
                                # Both halves run the bun that ran the script (${npm_execpath:-bun}), not the first
                                # bun on PATH, and the parallel half clears PIAYN_TEST_PORT (a pinned port is for
                                # serial runs only: qa.sh)
bun test                        # the same files in one process, one after another (slower; for a file or a filter:
                                # bun test tests/<file>.test.ts, -t '<name>')
bun test tests/unit-            # the unit-*.test.ts files (one area each; no model calls, pass offline):
                                # unit-home (home rules, flock, CLI/bind refusals, DNS timeout, --thinking, thinking guard),
                                # unit-tool-env (the commands' environment an allowlist, temp prefixes, no workspace
                                # folder), unit-fs-helper (FIFO, per-call timeout, restart backoff, size cap, readers,
                                # the helper pool), unit-fs-ops, unit-confine (root confinement: confined-env.ts
                                # confinePath and the SSH helper's port), unit-addresses (address classes of the server's egress), unit-mask
                                # (masking levels + look-alike fixtures, signed thinking), unit-token-scan,
                                # unit-mask-streams, unit-auth (bind/peer/Host/Origin checks), unit-ui-lib (lib.js under
                                # a fake DOM, i18n), unit-sessions (queue, rename/archive/delete, cut-off wording),
                                # unit-uploads (slug names, magic sniffing, exclusive create, secret refusal, routes),
                                # unit-provider, unit-workflow. No test reaches the internet. Server tests listen on
                                # PIAYN_TEST_PORT, else on a free loopback port picked at start (no fixed port;
                                # one taken by a parallel worker first is picked again).
                                # Provider page tests use a local fake CLIProxyAPI and a dummy key; with
                                # CLIPROXY_SAMPLES_DIR=<dir with models-plain.json + models-pi.json> the mapping also
                                # runs on lists saved from a real CLIProxyAPI
bun test tests/credentials.test.ts tests/registry.test.ts tests/login-flow.test.ts tests/server-providers-
                                # built-in providers: credential store, registry + masking hooks, sign-in flows with stub
                                # providers (PIAYN_STUB_PROVIDERS=1: stub-key, stub-oauth, stub-device, stub-port,
                                # stub-refresh-fail), then over HTTP: server-providers-signin (routes, flows, per-session
                                # models, the send gate, an expired sign-in), -pins (--model / --thinking), -settings
                                # (provider.json default model, code mode, favorites), -import (import-pi-auth)
bun test tests/codemode.test.ts # code mode with the stub model (STUB_CODE:<js> makes a codemode call): mode resolution, the
                                # tools offered per mode (configure only on a change; never while a script runs), inner
                                # calls in each session's project, secret refusal / masking of inner calls (and no
                                # secret in the SQLite file / WAL after a refused call, store() or text()), the inner-call
                                # cap, abort (bash killed, workers released), the worker cap, crash resume (finished calls
                                # not rerun; an unsafe one interrupted), timeout cap (no @options; timeout_ms cannot
                                # raise it) / cut output, the read/write lock, rows
bun test tests/ui-providers.test.ts  # settings (providers / models tabs) and model menu helpers of lib.js and their wiring
bun test tests/ui-projects.test.ts   # project UI helpers of lib.js (the color hash against the server's, groups and their
                                # order, the new-session target, breadcrumbs, recent folders, search by project) and the
                                # wiring of the view switch, chooser, chip, folder picker and settings > projects
                                # (a 401 or Back closes the picker, a project name can be reset, per-project lists
                                # while the active list is full)
bun test tests/projects.test.ts tests/server-projects-
                                # projects: path normalization, any folder (/, home, .ssh, nesting) but $PIAYN_HOME's own
                                # (refused; one holding it asked first, Stage 6.5i),
                                # projects.json (600, atomic, corrupt file kept), resolveFor, browse / mkdir; then over
                                # HTTP with PIAYN_STUB=1: server-projects-http (the routes and codes, pwd / HOME / umask
                                # of the tools on this computer, "~" that HOME, no confinement, uploads per project,
                                # remove rules, a deleted project folder, project_required, one helper pool for every
                                # project), -remove
                                # (delete with its sessions), -legacy (the old default project's sessions becoming a
                                # normal project: no projectId / "default", idempotent second start, none -> nothing,
                                # missing folder -> unavailable; the ~/.piayn layout, where a $HOME project lists .ssh),
                                # -legacy-edge (recorded cwd, corrupt projects.json, counts / remove / ?project= past
                                # 1000 conversations)
bun test tests/e2e.test.ts      # the browser end-to-end smoke: headless Chrome over CDP runs app.js against a stub server
                                # (first project from the folder picker, a session, a message and its stub answer, Esc and
                                # Back closing overlays, ko -> en in settings, then a copy of public/ with a fragment in
                                # app.d / lib.d / css.d (PIAYN_PUBLIC_DIR, tests only): boot runs after them, no console
                                # errors); about 6 s; skipped when no Chrome is found (CHROME_BIN=/path/to/chrome picks one)
bun test --parallel tests/e2e   # that file and the feature modules of tests/e2e.d/, spread over tests/e2e-1..3.test.ts
                                # (each on its own Chrome and stub servers, about 30 s side by side); one module:
                                # bun test tests/e2e -t '<module>:' (only the file that has it starts Chrome)
bun test tests/fragments.test.ts
                                # the fragment directories: served bytes (none -> the file as is; byte order; newline
                                # between parts), loadLib, and the guards (every page script parses, no top-level name
                                # declared twice across app.js / lib.js / their fragments, lib.d fragments are IIFEs)
bun test tests/hooks.test.ts    # the UI hooks: lib.js hookRegistry (by order, then registration), every App.on( one line
                                # at column 0 on a declared hook, one order per handler, and the handlers of "state",
                                # "sessionOpen" and "relocalize" still in the order the hub functions called them
scripts/qa.sh                   # everything against throwaway PIAYN_HOMEs and a server on PIAYN_QA_HOST:PIAYN_QA_PORT
                                # (default host: this machine's Tailscale IPv4 from `tailscale ip -4`, else 127.0.0.1; port PIAYN_QA_PORT/PIAYN_TEST_PORT or a free one, also used
                                # by the unit-*.test.ts files, one after another, in step 1), once per auth mode (QA_MODES, default "off token": the
                                # default no-login mode first, then --auth token): stub model for all HTTP tests
                                # (PIAYN_STUB=1, no model calls), then ONE short real-model turn in the first mode
                                # (QA_SKIP_REAL=1 skips it)
```

### Shared test helpers

Test files share `tests/helpers/` (checked by `tests/helpers.test.ts`): `env.ts` (`cleanEnv()` removes `PIAYN_*` but
`PIAYN_TEST_PORT`, and ambient provider credentials; `tmpHome(prefix)` a temp root
removed after the file; `TAG` for marker processes), `server.ts` (`startServer({ home, env, args, host, port, bin,
seedProject })` runs `bin/piayn.ts serve` with `PIAYN_STUB=1` on a free loopback port and picks another one when the
server exits 4 because the port was taken; a fixed `port` or `PIAYN_TEST_PORT` is never swapped; `freePort()`;
`piaynCli(args, env, cwd)` runs `bin/piayn.ts` to completion), `http.ts` (`client(base)`: JSON get / post with Origin and
every response body kept for leak checks; `waitReply`, `runTools` / `sh` / `tool`: poll a session's state every 20 ms
up to a cap), `legacy.ts` (`seedLegacy`: the old default project's sessions in a fresh home), and
`source.ts` (`appSource()`, `libSource()`, `cssSource()`, `htmlSource()`, `publicSource(name)`: the text the server
serves, fragments included; `loadLib()` runs `lib.js` and its `lib.d` fragments and returns `PiaynLib`, so no test
requires `public/lib.js` itself; `fnBody(src, name)` and `between(src, start, end)` cut a function or a span out of it for source checks;
`hookFns(src, hook)` lists the `App.on(hook, …)` handlers in the order they run, so a test checks a registration, not
the hub function's body; `missingFrom(got, want)` is the ordered-subsequence check for the append-only lists),
`runner.ts` (`testRunner(root)`, `testHostRunner(root)`: a project's shell and file helpers on this computer like the
server's, one per test file), `fakedom.ts`
(`FakeNode`, `FakeEl`, `fakeDoc`, `ser`: the tiny fake DOM lib.js renders into) and `browser.ts` (`findChrome()`,
`launchBrowser(chrome, args)`: headless Chrome with its own profile and DevTools port, a small CDP page client). Every test file builds its own temp
root, ports and projects, so a file passes when run alone.

The files above are a guide, not a register: a new `tests/<feature>.test.ts` is picked up by `bun run test` without being
listed anywhere. Lists that features append to (slash commands, settings tabs, shortcuts, request error codes, hook
handlers, `PiaynLib` exports) are pinned as ordered subsequences of their known entries (`missingFrom`), and
`tests/fixtures/lib-exports.txt` is a floor (no export removed or renamed), so a feature that adds an entry adds its own
test instead of editing a shared line.
