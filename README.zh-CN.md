<div align="center">

# Pi All You Need

**为个人打造的自托管 Web 编程代理：会话持久保存，任何文件夹都能作为项目，每一次工具调用都清晰可见。**

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

<img src="assets/screenshots/hero.png" alt="桌面浏览器中的 piayn：侧边栏列出 demo-app 项目的会话，最上方是运行中的团队负责人，其成员嵌套显示在其下；打开的会话中，代理对 src/routes/todos.ts 的编辑展开为红绿 diff，随后是一次测试修改、一次 bun test 运行和回答" width="900">

<sub>工作中的会话：带内联 diff 的实时工具卡片、侧边栏中的会话树，以及顶栏中的 token 与上下文用量条。</sub>

</div>

piayn（Pi All You Need）是一个小巧的 Web 编程工具，运行在 **Bun** 和 [@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable) 之上。你可以在电脑或手机的浏览器中打开它，选择一个项目文件夹，然后与代理对话；代理会在该文件夹中读取、写入、编辑文件并运行命令。每次工具调用都会以卡片形式实时显示。会话保存在 SQLite 中，因此即使进程崩溃或被 `kill -9`，也能从中断处继续。

## 功能

- **持久会话。** 对话、工具调用和排队中的消息都保存在 SQLite 中。重启之后（即使是 `kill -9`），会话也会从停下的地方继续。
- **实时工具卡片。** `read` / `write` / `edit` / `bash` 调用在运行时实时显示，并带有编辑的逐行 diff、语法高亮，以及一个**更改**视图，可以单独还原某个文件。
- **你电脑上的项目。** 除 piayn 自己的状态文件夹外，任何主机文件夹都可以作为项目。每个会话的工具从该文件夹开始，以运行 piayn 的用户身份在这台电脑上运行，直接使用该用户的 home 文件夹、登录信息和网络（没有沙箱：请阅读[安全](#安全)一节）。会话还可以拥有自己的 git 工作树，并通过分支选择器切换分支。
- **多种提供商。** 内置约 40 个 pi-ai 提供商（Anthropic、OpenAI、Google、xAI、OpenRouter、Groq、Mistral、DeepSeek、GitHub Copilot、Amazon Bedrock 等），可通过 API 密钥或订阅登录（Claude Pro/Max、ChatGPT、GitHub Copilot、SuperGrok）添加。同时支持 **CLIProxyAPI**：piayn 会获取它提供的全部模型。
- **模型选择器。** 可为每个会话选择模型和推理级别，为单个项目或全局设置默认值，并收藏常用模型。可选的**代码模式**让模型编写一段简短脚本，在一步之内调用多个工具。
- **子代理与团队。** 代理可以启动后台辅助会话，也可以带领一个由具名成员会话组成的团队。侧边栏会把成员嵌套显示在负责人之下（团队功能为可选项，默认关闭）。
- **PiP。** 一个浮动的助手窗口（在手机上是底部面板），可以查看并引导你的其他会话，并支持粘贴或附上图片。
- **自动化与 GitHub。** 定时与重复消息、“完成条件”目标（`/until bun test`）、把收到的 POST 请求转为消息的 Webhook、用只读 `gh` 跟踪会话 GitHub Pull Request 的 **PR 监视**、由代理提议并在确认对话框中核对字节后经你批准发布的 **PR 评论**，以及在对话框中预览提交、diff 统计与警告后从服务器镜像推送的 **GitHub Push**（Webhook、PR 监视、PR 评论和 Push 均为可选项，默认关闭）。
- **MCP 服务器。** 可在**设置 > MCP** 中核对并批准启动规格后在主机上运行 stdio MCP 服务器（命令，或固定版本安装的 `npm` / PyPI / Docker 包），以及连接远程 Streamable HTTP MCP 服务器，支持全局或按项目启用（可选项，默认关闭）。
- **用量与限额（设置 > Spend）。** 按日期、模型、会话和项目统计 token 用量，在已知价格时显示估算费用，并可设置每个会话和每天的 token 上限。
- **工作区工具。** 文件面板、会话内查找、“搜索会话、项目和操作”面板（Ctrl+K / ⌘K）、斜杠命令、`!cmd` shell 命令、文件附件与图片粘贴，以及需经你批准的项目记忆。
- **四种语言。** 界面支持韩语、英语、日语和简体中文，并提供浅色、深色和跟随系统三种主题。
- **支持手机。** 带抽屉的手机布局、安全区域内边距，以及 Web 应用清单，可添加到主屏幕。
- **可选的密钥遮盖。** 默认关闭。在**设置 > 扩展**中开启后，已知密钥（piayn 自己的、Pi 的 `~/.pi/agent` 文件中的、gh 的令牌）和登录令牌在存储、显示或发送给模型之前会被遮盖，包含它们的工具调用、提交和推送会被拒绝。

## 截图

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/team.png" width="100%" alt="一个负责人会话启动了两名团队成员（docs-writer、release-check）和一个子代理（changelog-scan）；成员的回答以卡片形式返回，右侧的“Running”栏列出仍在工作的子代理和已完成的成员及其状态；侧边栏把成员嵌套在负责人之下"></td>
    <td width="50%"><img src="assets/screenshots/pip.png" width="100%" alt="浮在会话右侧的 PiP 助手窗口，正在回答“大家都在做什么？”，并附有指向所提到会话的链接"></td>
  </tr>
  <tr>
    <td valign="top"><b>代理团队与子代理</b>：负责人启动成员和子代理，每一个都是可以打开的真实会话；“Running”栏显示谁仍在工作，侧边栏把它们嵌套在负责人之下。</td>
    <td valign="top"><b>PiP 助手窗口</b>：无需离开当前会话即可询问所有会话的情况；其中的链接会打开对应会话。</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/changes.png" width="100%" alt="右侧的“更改”标签页显示 src/routes/todos.ts 未提交的 diff、“打开文件”和“还原”按钮，底部是“提交”"></td>
    <td width="50%"><img src="assets/screenshots/files.png" width="100%" alt="停靠在右侧的文件面板：demo-app 的目录树中 src/routes/todos.ts 和 tests/todos.test.ts 标记为 M，旁边是会话"></td>
  </tr>
  <tr>
    <td valign="top"><b>更改</b>：代理改动过的每个未提交文件，附带 diff、<b>打开文件</b>、<b>还原</b>和<b>提交</b>。</td>
    <td valign="top"><b>文件面板</b>（Alt+E）：在对话旁浏览项目，已修改的文件带有 git 标记。</td>
  </tr>
</table>

<table>
  <tr>
    <td width="62%"><img src="assets/screenshots/providers-light.png" width="100%" alt="浅色主题下的“设置 > 提供商”：已配置 5 个模型的 CLIProxyAPI（自定义）和 OpenAI 兼容端点，下面是带“API 密钥”按钮的内置提供商，以及 Anthropic 的“使用 Claude Pro/Max 登录”"></td>
    <td width="38%"><img src="assets/screenshots/mobile.png" width="100%" alt="两张 390 px 宽的手机截图：一个会话已完成的回答，含工具行和代码块；以及显示会话树的侧边栏抽屉"></td>
  </tr>
  <tr>
    <td valign="top"><b>设置 &gt; 提供商</b>（浅色主题）：API 密钥、订阅登录、作为自定义提供商的 CLIProxyAPI，以及 OpenAI 兼容端点。</td>
    <td valign="top"><b>在手机上</b>：同一个应用在 390 px 宽度下的样子，会话列表收在抽屉里。</td>
  </tr>
</table>

## 环境要求

- **Linux** 或 **macOS**（Apple silicon、Intel），两者功能相同。Windows 不能作为服务器，只能作为远程项目的 SSH 主机。
- **[Bun](https://bun.sh) 1.4.3** 或更高版本，只用一个 Bun（例如 `/usr/local/bin/bun`）：服务器用启动它的 Bun 运行辅助进程，服务也会记录这个 Bun。piayn 没有原生模块：SQLite 使用的是 Bun 的 `node:sqlite`。
- `/bin/bash`、`ps`（Linux 上为 procps 软件包）和 **git**，用于工作树、分支和“更改”视图。在 macOS 上请安装 Xcode Command Line Tools（`xcode-select --install`）：Push 只使用 root 拥有的 Apple git（Command Line Tools 或 Xcode 的），不使用 Homebrew 的 git。在 macOS 上，项目的命令得到的不是你的 shell 的 `PATH`，而是 Homebrew 的 `/opt/homebrew/bin` 和 `/etc/paths` 中的文件夹（见指南中的 [Linux and macOS](GUIDE.md#linux-and-macos)（英文））。
- 可选：systemd（Linux）或在 Mac 屏幕上登录（launchd），用于把 piayn 作为服务运行；[Tailscale](https://tailscale.com)，用于从你的其他设备访问 piayn；已登录的 GitHub CLI `gh`，用于 PR 监视、PR 评论和 Push；桌面版 Chromium 系浏览器（Chrome、Edge、Arc 等 128 或更高版本），用于设计模式的检查；Chrome 或 Chromium，用于浏览器端到端测试。

## 快速开始

```bash
bun install -g pi-all-you-need # or from GitHub: bun install -g github:kht6163/pi-all-you-need
piayn serve --host 127.0.0.1 --port 8788      # or --host <your Tailscale IP> (tailscale ip -4)
```

`bun install -g` 会把 piayn 安装为 Bun 的全局包，并把 `piayn` 命令放在 `~/.bun/bin`（如果该文件夹不在 `PATH` 中，请添加 bun 提示的那一行）。npm 包和 GitHub 地址得到的是同一个 piayn；只写 GitHub 地址时取的是 `main` 分支，它可能领先于最新发布；要安装某个发布版本，请加上 `#v<版本>`（见[发布列表](https://github.com/kht6163/pi-all-you-need/releases)）。若要修改 piayn 本身的代码，请改为 clone（见[开发](#开发)）。

1. **打开** `http://127.0.0.1:8788/`。默认不需要登录（`--auth off`），只有回环地址和 Tailscale 地址可以连接。在让其他设备访问该端口之前，请先阅读[安全](#安全)一节。
2. **添加提供商。** 首次运行时，界面会打开**设置 > 提供商**。选择一个提供商，点击 **API 密钥** 粘贴密钥，或点击**使用 … 登录**来使用订阅。对于 CLIProxyAPI，在它的卡片上填写地址和密钥，然后点击**加载模型**。你添加的第一个提供商会成为默认模型。
3. **添加项目。** 点击**新建会话**，会打开文件夹选择器。选择一个文件夹（例如你的代码仓库），会话就会在其中开始。会话的工具从这个文件夹开始，但也能访问电脑上的其他地方（见[安全](#安全)）。
4. **开始对话。** 用输入框中的模型标签选择模型，输入 `/` 查看可用命令，连按两次 **Esc** 停止运行。

`serve` 以监管（supervise）方式运行：一个小的监管进程把服务器作为子进程启动，崩溃后重新启动它，并在 设置 > 通用 中提供**重启服务器**按钮（更新后使用）。Ctrl+C 会同时停止两者。这个按钮沿用启动时的环境：如果改了 `.env` 或 `serve` 选项，请用 Ctrl+C 停止后重新运行。若要在单个进程中运行服务器，请加上 `--no-supervise`。

`piayn --help` 会列出所有命令和选项（`piayn help serve` 只显示一个命令），`piayn --version` 会输出版本号、安装方式（`npm`、`github <提交>`，或检出目录的 git 提交）和 Bun 的版本。

若要让它一直运行（登录时启动，开启 linger 后开机即启动；崩溃后重启；piayn 启动的进程随 piayn 一起结束），请在 Linux 上将它安装为 systemd 用户服务，在 macOS 上安装为 launchd 代理。一条命令即可写入 unit（macOS 上为 `~/Library/LaunchAgents/local.piayn.plist`，日志在 `$PIAYN_HOME/logs/service.log`），让系统加载并启动它，并等待地址响应：

```bash
piayn service install --host <your Tailscale IP> --port 8788   # stop a server you started by hand first
piayn service status                                           # also: start, stop, restart, logs -f, uninstall
```

详细说明和撤销方法见指南中的 [Running as a systemd user service](GUIDE.md#running-as-a-systemd-user-service) 和 [Running as a launchd agent (macOS)](GUIDE.md#running-as-a-launchd-agent-macos)（英文）。无论是否作为服务运行，服务器启动的东西（命令、后台任务、MCP 服务器、SSH 连接）都会随服务器一起结束，即使服务器崩溃或被 kill 也是如此；剩下的由下一次启动清理。

**更新。** 有新发布时，设置 > 通用 > 关于 会显示它的版本和说明，**更新**按钮会安装并重启——用 `bun install -g`（npm 或 GitHub）安装的也和 git 检出一样（[Updating](GUIDE.md#updating)（英文））。手动更新时，用同样的方式安装新发布并重启（设置 > 通用 > 重启服务器，或 `piayn service restart`；服务的 unit 保持不变）：

```bash
bun install -g pi-all-you-need@latest     # or: bun install -g github:kht6163/pi-all-you-need#v<version>
```

请用这些命令，而不是 `bun update -g`。**卸载：** `piayn service uninstall`（如果安装了服务），然后 `bun remove -g pi-all-you-need`；`~/.piayn` 中的 piayn 状态会保留，直到你自己删除。

## 配置

`serve` 的主要选项，可以用命令行参数或环境变量设置（参数优先于环境变量；`--allowed-host` 例外，它与 `PIAYN_ALLOWED_HOSTS` 合并）：

| 参数 | 环境变量 | 作用 |
|---|---|---|
| `--home DIR` | `PIAYN_HOME` | piayn 保存全部状态的位置（默认 `~/.piayn`）；须写在子命令之后 |
| `--host ADDR` / `--port N` | `PIAYN_HOST` / `PIAYN_PORT` | 绑定地址（回环或 Tailscale；使用 `--auth token` 时也可用 `PIAYN_ALLOW_HOST=<ip>`）和端口（默认 `127.0.0.1:8788`） |
| `--auth off\|token` | `PIAYN_AUTH` | `off`：无需登录，按地址控制访问；`token`：使用 `piayn token` 生成的登录令牌 |
| `--model PROVIDER/ID` | `PIAYN_MODEL` | 为所有会话固定使用同一个模型 |
| `--thinking LEVEL` | `PIAYN_THINKING` | 默认推理级别（`off` … `max`） |
| `--code-mode MODE` | `PIAYN_CODE_MODE` | 本进程的代码模式：`off`、`on`、`only` 或 `auto` |
| `--allowed-host LIST` | `PIAYN_ALLOWED_HOSTS` | 额外允许的 Host 名，例如你的 MagicDNS 名称（参数与环境变量合并） |
| `--supervise` | | 按请求（设置 > 通用）或崩溃后自动重启 |

piayn 的所有状态都保存在 home 文件夹下：会话、提供商登录信息、设置和日志。[指南](GUIDE.md#piayn_home-all-runtime-state)（英文）列出了其中的每个文件，指南中的[快速开始](GUIDE.md#quick-start)（英文）涵盖了所有选项。

## 安全

piayn 运行的代理可以在你的机器上读取、修改和执行内容，因此请确认谁能访问它。

- 在默认的 `--auth off` 下，服务器只接受来自回环地址和 Tailscale 地址的连接，并拒绝绑定其他任何地址。
- **没有沙箱。** 代理的工具以运行 piayn 的用户身份在这台电脑上运行，直接使用该用户的 home 文件夹、文件、登录信息和网络。该用户能做的事，代理都能做：读取和修改任何文件（其他项目、`~/.ssh`，以及存有提供商密钥和登录信息的 piayn 自己的 `$PIAYN_HOME/data/`），把它们发往任何地方，并调用 piayn 自己的 API，因此它也能开启扩展、批准 MCP 服务器或确认推送。确认对话框让你了解正在发生什么，但并不能阻止听从恶意指令（网页、文件、MCP 服务器的回答）的代理。代理读到的内容（包括密钥）会原样进入模型、会话记录和日志；可选的密钥遮盖（设置 > 扩展，默认关闭）也只隐藏已知密钥的确切值。如果不想让代理接触你自己的文件，请用单独的用户运行 piayn。

> **警告：** 任何被允许访问 piayn 的对端（在 `--auth off` 下：所有被允许的回环 / Tailscale 对端，且无需登录）都能使用这个代理，也就能以服务器用户的身份在这台电脑上运行命令。它还能浏览该用户可读的每个文件夹，并把**任何主机文件夹作为项目打开**（piayn 自己的状态文件夹除外）。只要除你之外还有人能访问该端口，就请使用 `--auth token`。

> **警告：** 代理写下的东西之后可能会以你的身份运行：git 钩子（`.git/hooks/*`）、git 会执行的 `.git/config` 条目（`core.fsmonitor`、`core.pager`、`core.hooksPath`、`core.sshCommand`、别名、过滤器）、配合 direnv 的 `.envrc`、编辑器的任务/启动配置文件、`Makefile` 和 `package.json` 脚本。在代理工作过的项目中运行 git 或其他工具之前，请检查 `git config --local -l` 和 `.git/hooks`，或以 `git -c core.fsmonitor=false -c core.hooksPath=/dev/null ...` 的方式运行 git。

如需启用登录：

```bash
piayn token                                          # prints a new login token once
piayn serve --auth token --host <your Tailscale IP>  # paste the token in the UI
```

完整的安全模型（请求检查、遮盖、代理能访问的范围、上传）见[指南](GUIDE.md#security-model)（英文）。

## 文档

[GUIDE.md](GUIDE.md) 是完整的参考文档（英文）：

- [快速开始与全部选项](GUIDE.md#quick-start)：帮助、退出码、模型、推理级别、代码模式、进程监管、systemd 和 launchd 服务、Linux 与 macOS
- [提供商与模型](GUIDE.md#providers-and-models)：API 密钥、订阅登录、CLIProxyAPI、从 Pi 导入
- [PIAYN_HOME](GUIDE.md#piayn_home-all-runtime-state)：piayn 写入的每个文件
- [安全模型](GUIDE.md#security-model)：认证模式、请求检查、遮盖、代理能访问的范围
- [Web 界面](GUIDE.md#web-ui)：设置、项目、会话、快捷键、附件、语言
- [代理、自动化与扩展](GUIDE.md#agents-automation-and-extensions)：子代理、团队、PiP、PR 监视、PR 评论、Push、Webhook、用量（Spend）、MCP 服务器
- [HTTP API](GUIDE.md#http)：所有路由，包括 `GET /api/version`
- [测试](GUIDE.md#tests)

## 开发

界面是 `web/` 中的 React 和 TypeScript，由服务器在启动时用 Bun 打包，没有单独的构建步骤，也没有 CDN。服务器是由 Bun 直接运行的 TypeScript（`bin/piayn.ts`、`src/`）。开发时请从 git clone 运行：

```bash
git clone https://github.com/kht6163/pi-all-you-need.git
cd pi-all-you-need
bun install --frozen-lockfile
bun link                                   # the `piayn` command runs this checkout
piayn serve --host 127.0.0.1 --port 8788   # without bun link: bun bin/piayn.ts serve …
```

`bun link` 和 `bun install -g pi-all-you-need` 使用同一个位置（全局包 `pi-all-you-need`）：最后运行的那个就是 `piayn` 命令。执行 `git pull && bun install --frozen-lockfile` 之后，用 设置 > 通用 > 重启服务器（或 `piayn service restart`）即可全部重启；在没有改动的 `main` 上，**更新**按钮会替你完成快进。

```bash
bun run test                        # the whole suite in parallel (PIAYN_TEST_JOBS workers, default 8); no provider calls
bun test tests/<file>.test.ts       # one file; add -t '<name>' for one test
bun test --parallel tests/e2e       # browser end-to-end tests with headless Chrome, four files side by side (skipped without Chrome; CHROME_BIN=…)
bun test tests/e2e -t '<module>:'   # one browser module of tests/e2e.d/
```

测试使用桩模型和临时 home 目录，因此不需要任何密钥，也不需要网络。各测试文件覆盖的内容见指南中的[测试](GUIDE.md#tests)（英文）一节。

## 许可证

MIT — 参见 [LICENSE](LICENSE)。第三方代码和素材的声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
