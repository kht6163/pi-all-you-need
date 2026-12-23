<div align="center">

# Pi All You Need

**ひとりのための、セルフホスト型 Web コーディングエージェント。消えないセッション、どのフォルダーでもプロジェクトに、すべてのツール呼び出しが見える画面。**

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

<img src="assets/screenshots/hero.png" alt="デスクトップブラウザで動く piayn。サイドバーには demo-app プロジェクトのセッションが並び、いちばん上の実行中のチームリーダーの下にメンバーがぶら下がっている。開いているセッションでは、エージェントによる src/routes/todos.ts の編集が赤と緑の差分として展開され、その後にテストの編集、bun test の実行、回答が続いている" width="900">

<sub>作業中のセッション: インライン差分つきのライブなツールカード、サイドバーのセッションツリー、ヘッダーのトークン・コンテキストメーター。</sub>

</div>

piayn (Pi All You Need) は、**Bun** と [@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable) の上で動く小さな Web コーディングハーネスです。パソコンやスマートフォンのブラウザで開き、プロジェクトのフォルダーを選んで、そこでファイルを読み・書き・編集し、コマンドを実行するエージェントと会話します。ツール呼び出しはひとつずつカードとしてリアルタイムに表示されます。セッションは SQLite に保存されるので、クラッシュしても `kill -9` しても失われず、止まったところから再開します。

## 特長

- **消えないセッション。** 会話、ツール呼び出し、キューに入ったメッセージは SQLite に保存されます。再起動のあとでも、たとえ `kill -9` されても、セッションは止まったところから再開します。
- **ライブなツールカード。** `read` / `write` / `edit` / `bash` の呼び出しは実行と同時に流れてきます。編集には行単位の差分がつき、シンタックスハイライトもあり、「変更」ビューではファイル単位で元に戻せます。
- **あなたのコンピューター上のプロジェクト。** piayn 自身の状態フォルダーを除き、ホストのどのフォルダーでもプロジェクトにできます。各セッションのツールはそのフォルダーから始まり、このコンピューター上で piayn を実行しているユーザーとして、そのホームフォルダー、サインイン情報、ネットワークをそのまま使って動きます (サンドボックスはありません。[セキュリティ](#セキュリティ) を読んでください)。セッションごとに専用の git worktree を持たせることもでき、ブランチピッカーでブランチを切り替えられます。
- **多数のプロバイダー。** pi-ai に組み込まれた約 40 のプロバイダー (Anthropic、OpenAI、Google、xAI、OpenRouter、Groq、Mistral、DeepSeek、GitHub Copilot、Amazon Bedrock など) を、API キーまたはサブスクリプションのサインイン (Claude Pro/Max、ChatGPT、GitHub Copilot、SuperGrok) で追加できます。**CLIProxyAPI** にも対応しており、piayn はそこで提供されているすべてのモデルを取得します。
- **モデルピッカー。** セッションごとにモデルと推論レベルを選び、プロジェクト単位または全体のデフォルトを設定し、よく使うモデルを星でお気に入りに追加できます。オプションの **コードモード** を使うと、モデルは短いスクリプトをひとつ書き、1 ステップで複数のツールを呼び出せます。
- **サブエージェントとチーム。** エージェントはバックグラウンドで補助セッションを起動したり、名前つきのメンバーセッションからなるチームを率いたりできます。サイドバーではメンバーがリーダーの下に入れ子で表示されます (チームはオプションで、デフォルトではオフです)。
- **PiP。** ほかのセッションをのぞき込み、操作もできる、浮かぶアシスタントウィンドウです (スマートフォンではボトムシート、画像の添付にも対応)。
- **自動化と GitHub。** 予約・繰り返しメッセージ、完了条件 (`/until bun test`)、受け取った POST をメッセージに変える webhook、読み取り専用の `gh` でセッションの GitHub プルリクエストを追う **PR 監視**、エージェントが提案したコメントのバイト列を確認ダイアログで承認して投稿する **PR コメント**、そしてコミット・差分統計・警告をダイアログでプレビューしてサーバー側のミラーから送る **GitHub Push** (webhook、PR 監視、PR コメント、Push はオプションで、デフォルトではオフです)。
- **MCP サーバー。** **設定 > MCP** で起動仕様を確認・承認してホスト上で動かす stdio MCP サーバー (コマンド、またはバージョンを固定してインストールする `npm` / PyPI / Docker パッケージ) と、リモートの Streamable HTTP MCP サーバーを全体またはプロジェクト単位で接続できます (オプションで、デフォルトではオフです)。
- **使用量 (Spend) と上限。** 日・モデル・セッション・プロジェクトごとのトークン使用量、価格がわかる場合は推定コスト、そしてセッション単位および 1 日単位のトークン上限 (設定 > Spend)。
- **ワークスペースツール。** 「ファイル」タイル、セッション内検索、「セッション・プロジェクト・操作を検索」 (Ctrl+K / ⌘K)、スラッシュコマンド、`!cmd` によるシェルコマンド、ファイル添付と画像の貼り付け、そしてあなたが承認するメモリ (プロジェクトのメモ)。
- **4 言語対応。** UI は韓国語・英語・日本語・簡体字中国語に対応し、ライト・ダーク・システムのテーマを選べます。
- **スマートフォンでも使える。** ドロワーつきのスマートフォン向けレイアウト、セーフエリアの余白、そしてホーム画面に追加できる Web アプリマニフェストを備えています。
- **必要ならシークレットのマスキング。** 既定ではオフです。**設定 > 拡張**でオンにすると、既知のキー (piayn 自身のもの、Pi の `~/.pi/agent` ファイルにあるもの、gh のトークン) とログイントークンが保存・表示・モデルへの送信の前にマスクされ、それを含むツール呼び出し・コミット・プッシュは拒否されます。

## スクリーンショット

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/team.png" width="100%" alt="2 人のチームメンバー (docs-writer、release-check) と 1 つのサブエージェント (changelog-scan) を起動したリーダーセッション。メンバーの回答がカードとして戻り、右の「Running」列にはまだ作業中のサブエージェントと完了したメンバーが状態つきで並ぶ。サイドバーではメンバーがリーダーの下に入れ子になっている"></td>
    <td width="50%"><img src="assets/screenshots/pip.png" width="100%" alt="セッションの右側に浮かぶ PiP アシスタントウィンドウが「What is everyone working on?」に答え、話題にしたセッションへのリンクを示している"></td>
  </tr>
  <tr>
    <td valign="top"><b>エージェントチームとサブエージェント</b>: リーダーがメンバーやサブエージェントを起動します。どれも開いて見られる本物のセッションで、「Running」列で誰がまだ作業中かがわかり、サイドバーではリーダーの下に入れ子で並びます。</td>
    <td valign="top"><b>PiP アシスタントウィンドウ</b>: 今いるセッションを離れずに、すべてのセッションについて質問できます。回答中のリンクからそのセッションを開けます。</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/changes.png" width="100%" alt="src/routes/todos.ts の未コミットの差分を、ファイルを開く・元に戻すボタンと、下部のコミットとともに表示する右側の「変更」タブ"></td>
    <td width="50%"><img src="assets/screenshots/files.png" width="100%" alt="右側にドッキングされた「ファイル」タイル。demo-app のツリーで src/routes/todos.ts と tests/todos.test.ts に M の印がつき、セッションの隣に表示されている"></td>
  </tr>
  <tr>
    <td valign="top"><b>変更</b>: エージェントが触れた未コミットのファイルすべてを、差分、「ファイルを開く」、「元に戻す」、「コミット」とともに表示します。</td>
    <td valign="top"><b>「ファイル」タイル</b> (Alt+E): 会話の横でプロジェクトを閲覧でき、変更されたファイルには git の印がつきます。</td>
  </tr>
</table>

<table>
  <tr>
    <td width="62%"><img src="assets/screenshots/providers-light.png" width="100%" alt="ライトテーマの 設定 > プロバイダー。5 つのモデルで設定済みの CLIProxyAPI (custom) と OpenAI 互換エンドポイントに続き、API キーボタンのある組み込みプロバイダーと、Anthropic の Claude Pro/Max でサインインが並んでいる"></td>
    <td width="38%"><img src="assets/screenshots/mobile.png" width="100%" alt="390 px 幅のスマートフォンのスクリーンショット 2 枚。ツールの行とコードブロックを含む、セッションの完了した回答と、セッションツリーを表示したサイドバーのドロワー"></td>
  </tr>
  <tr>
    <td valign="top"><b>設定 &gt; プロバイダー</b> (ライトテーマ): API キー、サブスクリプションのサインイン、カスタムプロバイダーとしての CLIProxyAPI、そして OpenAI 互換エンドポイント。</td>
    <td valign="top"><b>スマートフォンで</b>: 同じアプリを 390 px 幅で表示し、セッション一覧はドロワーに収まります。</td>
  </tr>
</table>

## 動作要件

- **Linux** または **macOS** (Apple silicon、Intel)。どちらでも機能は同じです。Windows はサーバーにはなれず、リモートプロジェクトの SSH ホストとしてだけ使えます。
- **[Bun](https://bun.sh) 1.4.3** 以降。`/usr/local/bin/bun` のように Bun はひとつにしてください: サーバーは自分を起動した Bun でヘルパーを動かし、サービスはその Bun を記録します。piayn はネイティブモジュールを使いません。SQLite は Bun の `node:sqlite` です。
- `/bin/bash`、`ps` (Linux では procps パッケージ)、**git** (worktree、ブランチ、「変更」ビューに使います)。macOS では Xcode Command Line Tools をインストールしてください (`xcode-select --install`): push は root が所有する Apple の git (Command Line Tools か Xcode のもの) だけを使い、Homebrew の git は使いません。macOS ではプロジェクトのコマンドはシェルの `PATH` ではなく、Homebrew の `/opt/homebrew/bin` と `/etc/paths` のフォルダーを受け取ります (ガイドの [Linux and macOS (英語)](GUIDE.md#linux-and-macos))。
- オプション: piayn をサービスとして動かすための systemd (Linux) または Mac の画面でのログイン (launchd)、ほかの端末から piayn に接続するための [Tailscale](https://tailscale.com)、PR 監視・PR コメント・Push 用の GitHub CLI `gh` (サインイン済み)、デザインモードのチェック用のデスクトップの Chromium 系ブラウザー (Chrome、Edge、Arc など 128 以降)、ブラウザの E2E テスト用の Chrome または Chromium。

## クイックスタート

```bash
bun install -g pi-all-you-need # or from GitHub: bun install -g github:kht6163/pi-all-you-need
piayn serve --host 127.0.0.1 --port 8788      # or --host <your Tailscale IP> (tailscale ip -4)
```

`bun install -g` は piayn を Bun のグローバルパッケージとしてインストールし、`piayn` コマンドを `~/.bun/bin` に置きます (そのフォルダーが `PATH` になければ、bun が表示する行を追加してください)。npm パッケージと GitHub のアドレスは同じ piayn です。GitHub のアドレスだけだと `main` ブランチを取り、最新リリースより先に進んでいることがあります。リリースを入れるには `#v<バージョン>` を付けてください ([リリース一覧](https://github.com/kht6163/pi-all-you-need/releases))。piayn 自体のコードを触る場合は、代わりに clone してください ([開発](#開発))。

1. **開く:** `http://127.0.0.1:8788/` を開きます。デフォルトではログインはありません (`--auth off`)。接続できるのはループバックと Tailscale のアドレスだけです。ほかの端末からポートに届くようにする前に、[セキュリティ](#セキュリティ) を読んでください。
2. **プロバイダーを追加する:** 初回起動時、UI は **設定 > プロバイダー** を開きます。プロバイダーを選び、**API キー** を押してキーを貼り付けるか、**… でサインイン** を押してサブスクリプションを使います。CLIProxyAPI の場合は、そのカードにアドレスとキーを入力して **モデルを読み込む** を押します。最初に追加したプロバイダーがデフォルトのモデルになります。
3. **プロジェクトを追加する:** **新しいセッション** を押すとフォルダーピッカーが開きます。リポジトリなどのフォルダーを選ぶと、そこでセッションが始まります。そのツールはそのフォルダーから始まりますが、コンピューターのほかの場所にも届きます ([セキュリティ](#セキュリティ) を参照)。
4. **会話する:** 入力欄のモデルチップでモデルを選び、`/` を入力するとコマンド一覧が出ます。実行を止めるには **Esc** を 2 回押します。

`serve` は監視 (supervise) 付きで動きます: 小さな監視プロセスがサーバーを子プロセスとして起動し、クラッシュ後に起動し直し、設定 > 一般に **サーバーを再起動** ボタンを出します (アップデートのあとに使います)。Ctrl+C で両方が止まります。このボタンは起動時の環境をそのまま使います: `.env` や `serve` のオプションを変えた場合は、Ctrl+C で止めてもう一度実行してください。サーバーをひとつのプロセスで動かすには `--no-supervise` を付けます。

`piayn --help` はすべてのコマンドとオプションを一覧表示し (`piayn help serve` はひとつのコマンドだけを表示)、`piayn --version` はバージョン、インストールの方法 (`npm`、`github <コミット>`、またはチェックアウトの git コミット)、Bun のバージョンを表示します。

動かし続けるには (ログイン時に開始、linger を有効にすれば起動時にも。クラッシュ後に再起動、piayn が起動したプロセスは piayn といっしょに終了)、Linux では systemd のユーザーサービス、macOS では launchd のエージェントとしてインストールします。コマンドひとつで unit (macOS では `~/Library/LaunchAgents/local.piayn.plist`、ログは `$PIAYN_HOME/logs/service.log`) を書き、システムに読み込ませて起動し、アドレスが応答するまで待ちます:

```bash
piayn service install --host <your Tailscale IP> --port 8788   # stop a server you started by hand first
piayn service status                                           # also: start, stop, restart, logs -f, uninstall
```

詳しい内容と元に戻す方法は、ガイドの [Running as a systemd user service (英語)](GUIDE.md#running-as-a-systemd-user-service) と [Running as a launchd agent (macOS) (英語)](GUIDE.md#running-as-a-launchd-agent-macos) にあります。サービスかどうかにかかわらず、サーバーが起動したもの (コマンド、バックグラウンドタスク、MCP サーバー、SSH 接続) は、サーバーがクラッシュしたり kill されたりしてもサーバーといっしょに終了し、残ったものは次の起動が片付けます。

**アップデート:** 新しいリリースが出ると、設定 > 一般 > このアプリについて にそのバージョンとノートが表示され、**アップデート** ボタンがインストールして再起動します。`bun install -g` (npm・GitHub) でインストールした場合も git チェックアウトと同じです ([Updating (英語)](GUIDE.md#updating))。手動で行う場合は、同じ方法で新しいリリースをインストールして再起動します (設定 > 一般 > サーバーを再起動、または `piayn service restart`。サービスの unit はそのまま):

```bash
bun install -g pi-all-you-need@latest     # or: bun install -g github:kht6163/pi-all-you-need#v<version>
```

`bun update -g` ではなくこのコマンドを使ってください。**アンインストール:** `piayn service uninstall` (サービスをインストールした場合) のあと `bun remove -g pi-all-you-need`。`~/.piayn` にある piayn の状態は、自分で消すまで残ります。

## 設定

`serve` の主なオプションです。フラグでも環境変数でも指定できます (両方あればフラグが優先されます。ただし `--allowed-host` は `PIAYN_ALLOWED_HOSTS` とまとめて使われます)。

| フラグ | 環境変数 | 設定する内容 |
|---|---|---|
| `--home DIR` | `PIAYN_HOME` | piayn がすべての状態を保存する場所 (デフォルト `~/.piayn`)。コマンドのあとに指定します |
| `--host ADDR` / `--port N` | `PIAYN_HOST` / `PIAYN_PORT` | 待ち受けアドレス (ループバックまたは Tailscale、`--auth token` なら `PIAYN_ALLOW_HOST=<ip>` も) とポート (デフォルト `127.0.0.1:8788`) |
| `--auth off\|token` | `PIAYN_AUTH` | `off`: ログインなし、アドレスによるアクセス制御。`token`: `piayn token` で作ったログイントークン |
| `--model PROVIDER/ID` | `PIAYN_MODEL` | すべてのセッションをひとつのモデルに固定します |
| `--thinking LEVEL` | `PIAYN_THINKING` | デフォルトの推論レベル (`off` … `max`) |
| `--code-mode MODE` | `PIAYN_CODE_MODE` | このプロセスでの `off`、`on`、`only`、`auto` |
| `--allowed-host LIST` | `PIAYN_ALLOWED_HOSTS` | 追加で許可する Host 名 (例: MagicDNS の名前)。フラグと環境変数はまとめて使われます |
| `--supervise` | | 要求に応じて (設定 > 一般) またはクラッシュ後に再起動します |

piayn の状態はすべてホームフォルダーの下にあります: セッション、プロバイダーのサインイン情報、設定、ログ。[ガイド (英語)](GUIDE.md#piayn_home-all-runtime-state) にその中のファイルがすべて載っており、ガイドの [Quick start (英語)](GUIDE.md#quick-start) ですべてのオプションを説明しています。

## セキュリティ

piayn はあなたのマシン上で読み取り・変更・実行ができるエージェントを動かします。誰が接続できるかを必ず確認してください。

- デフォルトの `--auth off` では、サーバーはループバックと Tailscale のアドレスからの接続だけを受け付けます。それ以外のアドレスで待ち受けることは拒否します。
- **サンドボックスはありません。** エージェントのツールは、このコンピューター上で piayn を実行しているユーザーとして、そのユーザーのホームフォルダー、ファイル、サインイン情報、ネットワークをそのまま使って動きます。エージェントはそのユーザーにできることは何でも読み書きでき (ほかのプロジェクト、`~/.ssh`、プロバイダーのキーとサインイン情報が入った piayn 自身の `$PIAYN_HOME/data/` も)、どこへでも送れ、piayn 自身の API も呼べます。つまり拡張をオンにしたり、MCP サーバーを承認したり、push を確定したりもできます。確認ダイアログはあなたが流れを追えるようにするもので、悪い指示 (Web ページ、ファイル、MCP サーバーの応答) に従うエージェントを止める壁ではありません。エージェントが読んだ内容は、キーも含めてそのままモデル・会話の記録・ログに渡ります。シークレットのマスキング (設定 > 拡張、既定はオフ) をオンにしても、隠れるのは既知のキーの値そのものだけです。エージェントをあなた自身のファイルから遠ざけるには、piayn を別のユーザーで実行してください。

> **WARNING:** piayn に接続を許可されたピア (`--auth off` では、許可されたすべてのループバック / Tailscale のピアがログインなしで) はそのエージェントを動かせるので、このコンピューター上でサーバーのユーザーとしてコマンドを実行できます。そのユーザーが読めるすべてのフォルダーを閲覧し、**ホストのどのフォルダーでもプロジェクトとして開けます** (piayn 自身の状態フォルダーを除く)。あなた以外の誰かがポートに届く可能性があるなら、必ず `--auth token` を使ってください。

> **WARNING:** エージェントが書いたものは、あとであなたの権限で実行されることがあります: git フック (`.git/hooks/*`)、git が実行する `.git/config` の項目 (`core.fsmonitor`、`core.pager`、`core.hooksPath`、`core.sshCommand`、エイリアス、フィルター)、direnv を使う場合の `.envrc`、エディターのタスク / 起動設定ファイル、`Makefile` や `package.json` のスクリプトなどです。エージェントが作業したプロジェクトで git やほかのツールを実行する前に、`git config --local -l` と `.git/hooks` を確認するか、git を `git -c core.fsmonitor=false -c core.hooksPath=/dev/null ...` のように実行してください。

ログインを必須にするには:

```bash
piayn token                                          # prints a new login token once
piayn serve --auth token --host <your Tailscale IP>  # paste the token in the UI
```

セキュリティモデルの全体 (リクエストの検査、マスキング、エージェントが届く範囲、アップロード) は [ガイド (英語)](GUIDE.md#security-model) にあります。

## ドキュメント

[GUIDE.md](GUIDE.md) が完全なリファレンスです (英語):

- [クイックスタートとすべてのオプション](GUIDE.md#quick-start): ヘルプ、終了コード、モデル、推論レベル、コードモード、監視 (supervise)、systemd・launchd サービス、Linux と macOS
- [プロバイダーとモデル](GUIDE.md#providers-and-models): API キー、サブスクリプションのサインイン、CLIProxyAPI、Pi からのインポート
- [PIAYN_HOME](GUIDE.md#piayn_home-all-runtime-state): piayn が書き込むすべてのファイル
- [セキュリティモデル](GUIDE.md#security-model): 認証モード、リクエストの検査、マスキング、エージェントが届く範囲
- [Web UI](GUIDE.md#web-ui): 設定、プロジェクト、セッション、ショートカット、添付ファイル、言語
- [エージェント、自動化、拡張機能](GUIDE.md#agents-automation-and-extensions): サブエージェント、チーム、PiP、PR 監視、PR コメント、Push、webhook、使用量 (Spend)、MCP サーバー
- [HTTP API](GUIDE.md#http): `GET /api/version` を含むすべてのルート
- [テスト](GUIDE.md#tests)

## 開発

UI は `web/` にある React と TypeScript で、サーバーが起動時に Bun でバンドルします。別のビルド手順も CDN もありません。サーバーは Bun が直接実行する TypeScript です (`bin/piayn.ts`、`src/`)。開発するには git clone から動かします:

```bash
git clone https://github.com/kht6163/pi-all-you-need.git
cd pi-all-you-need
bun install --frozen-lockfile
bun link                                   # the `piayn` command runs this checkout
piayn serve --host 127.0.0.1 --port 8788   # without bun link: bun bin/piayn.ts serve …
```

`bun link` と `bun install -g pi-all-you-need` は同じ場所 (グローバルパッケージ `pi-all-you-need`) を使います: 最後に実行したほうが `piayn` コマンドになります。`git pull && bun install --frozen-lockfile` のあとは、設定 > 一般 > サーバーを再起動 (または `piayn service restart`) ですべてを再起動できます。変更のない `main` では **アップデート** ボタンが fast-forward を代わりに行います。

```bash
bun run test                        # the whole suite in parallel (PIAYN_TEST_JOBS workers, default 8); no provider calls
bun test tests/<file>.test.ts       # one file; add -t '<name>' for one test
bun test --parallel tests/e2e       # browser end-to-end tests with headless Chrome, four files side by side (skipped without Chrome; CHROME_BIN=…)
bun test tests/e2e -t '<module>:'   # one browser module of tests/e2e.d/
```

テストはスタブのモデルと一時的なホームフォルダーを使うので、キーもネットワークも不要です。各テストファイルが何を扱うかは、ガイドの [テスト (英語)](GUIDE.md#tests) を参照してください。

## ライセンス

MIT — [LICENSE](LICENSE) を参照してください。サードパーティのコードと素材の表示は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
