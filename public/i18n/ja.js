// piayn UI dictionary: ja (Japanese).
// Same keys as ko.js (the source; its header documents the format: {name} placeholders, ICU-lite plurals
// {count, plural, one {# x} other {# xs}}, plain text only, SHORT keys). Keep every key and placeholder,
// in the same "// ---- <feature>" sections as ko.js (same order, same keys in each).
"use strict";
(function (root) {
  (root.PiaynLocales = root.PiaynLocales || {})["ja"] = {
    // ---- appearance
    // appearance (Stage 2.5u): settings > Appearance (text size, width, density)
    "settings.appearance": "表示",
    "appearance.font": "文字サイズ",
    "appearance.fontS": "小", // SHORT
    "appearance.fontM": "中", // SHORT
    "appearance.fontL": "大", // SHORT
    "appearance.width": "本文の幅",
    "appearance.widthNormal": "標準", // SHORT
    "appearance.widthWide": "広め", // SHORT
    "appearance.widthFull": "全幅", // SHORT
    "appearance.density": "密度",
    "appearance.densityComfortable": "ゆったり", // SHORT
    "appearance.densityCompact": "詰める", // SHORT

    // ---- attachments
    "att.label": "ファイルを添付",
    "att.title": "ファイルを添付 (貼り付け・ドラッグ&ドロップも可)",
    "att.titleNoVision": "ファイルを添付 (このモデルは画像を見られないため、パスのみ渡されます)",
    "att.reading": "準備中…",
    "att.uploading": "アップロード中 {percent}%",
    "att.retry": "再試行",
    "att.retryLabel": "再試行: {name}",
    "att.remove": "添付を外す (ファイルは作業フォルダに残ります)",
    "att.removeLabel": "添付を外す: {name}",
    "att.noProvider": "プロバイダーが設定されていないため添付できません",
    "att.sessionFailed": "セッションを作成できませんでした: {error}",
    "att.loginRequired": "ログインが必要です",
    "att.notSent": "{name} · 画像はモデルに渡されませんでした",
    "upload.err.too_large": "ファイルが大きすぎます (最大 10MB)",
    "upload.err.secret": "サーバーの秘密情報が含まれているため拒否されました",
    "upload.err.unscannable": "秘密情報の検査を完了できなかったため拒否されました",
    "upload.err.too_many": "このセッションの添付ファイルが多すぎます (最大 200 個)",
    "upload.err.too_many_attachments": "1 つのメッセージに添付できるのは最大 10 個です",
    "upload.err.busy": "アップロードが混み合っています。しばらくしてから再試行してください",
    "upload.err.not_found": "添付ファイルが見つかりません (削除または変更されました)",
    "upload.err.not_plain": "uploads フォルダが通常のフォルダではありません",
    "upload.err.bad_data": "ファイルを読み取れませんでした",
    "upload.err.bad_attachment": "添付情報が正しくありません",
    "upload.err.exists": "同じ名前のファイルが多すぎます",
    "upload.err.network": "ネットワークエラーでアップロードできませんでした",
    "upload.err.fs": "サーバーにファイルを保存できませんでした (サーバーログを確認してください)",
    "upload.failed": "アップロード失敗 ({detail})",
    "error.unknown": "不明なエラー",

    // ---- branches
    // branch picker (Stage 3.1e): the header's branch pill opens it; switches the session's folder or makes a branch
    "branch.menu": "ブランチを切り替え…",
    "branch.title": "ブランチ",
    "branch.placeholder": "絞り込み、または新しいブランチ名を入力",
    "branch.list": "ブランチ",
    "branch.current": "現在",
    "branch.create": "{from} からブランチ {name} を作成",
    "branch.inRoot": "プロジェクトフォルダでチェックアウト中",
    "branch.inSession": "セッション {id} の worktree で使用中",
    "branch.inSessionAny": "セッションの worktree で使用中",
    "branch.inOther": "別の worktree でチェックアウト中",
    "branch.masked": "非表示: 名前に秘密の値が含まれています",
    "branch.shared": "このセッションはプロジェクトフォルダで作業しています: 切り替えると他の {count} 個のセッションでも変わり、それらにも通知されます。",
    "branch.sharedNone": "このセッションはプロジェクトフォルダそのもので作業しています: 切り替えるとファイルが変わります。",
    "branch.ownWorktree": "このセッションには専用の worktree があります: このセッションだけが切り替わります。",
    "branch.sharedWorktree": "この worktree は他の {count} 個のセッション (所有セッションとサブエージェント) と共有しています: 切り替えるとそれらでも変わり、それらにも通知されます。",
    "branch.dirty": "未コミットの変更があるファイルが {count} 個あります: 切り替えるにはコミットするか元に戻してください (新しいブランチにはそのまま引き継がれます)。",
    "branch.loading": "ブランチを読み込み中…",
    "branch.empty": "一致するブランチはありません",
    "branch.more": "ほかに {count} 個: 入力して絞り込んでください",
    "branch.busy": "セッションが作業中です: 終わってから切り替えるか、停止してください。",
    "branch.switched": "{branch} に切り替えました",
    "branch.created": "{branch} を作成して切り替えました",
    "branch.failed": "切り替えられませんでした: {error}",
    "branch.loadFailed": "ブランチ一覧を読み込めませんでした: {error}",
    "branch.close": "閉じる",
    // Stage 3.2c: the current branch's upstream line, the /branch slash command
    "branch.trackEven": "{upstream} を追跡: 同じコミットです",
    "branch.trackAhead": "{upstream} を追跡: {ahead} 個先行",
    "branch.trackBehind": "{upstream} を追跡: {behind} 個遅れ",
    "branch.trackBoth": "{upstream} を追跡: {ahead} 個先行、{behind} 個遅れ",
    "branch.trackHint": "最後に fetch した時点のリモートの状態です (piayn は fetch しません)",
    "branch.cmdUsage": "/branch の後にはブランチ名か -c と新しい名前を書いてください",
    "branch.cmdUnavailable": "このセッションのフォルダーには切り替えられる git ブランチがありません",
    "branch.cmdSame": "すでに {branch} ブランチです",
    "branch.cmdNoSuch": "ブランチ {name} はありません。作るには /branch -c {name}",
    "cmd.branch": "ブランチピッカーを開くか、名前を書くとそのブランチに切り替えます (-c: 新規作成)",
    "cmd.branch.args": "[名前 | -c 新しい名前]",
    "note.branch_switched": "ブランチを {from} から {to} に切り替えました。",
    "note.branch_created": "{from} からブランチ {to} を作成して切り替えました。",
    "note.branch_switched_by": "セッション {session} がこのフォルダを {from} から {to} に切り替えました。",
    "err.branch_unavailable": "このセッションのフォルダは git リポジトリの最上位ではありません",
    "err.bad_branch": "有効なブランチ名ではありません",
    "err.no_such_branch": "そのブランチはもうありません",
    "err.branch_exists": "同じ名前のブランチがすでにあります",
    "err.branch_in_use": "そのブランチは別の worktree でチェックアウトされています",
    "err.uncommitted_changes": "未コミットの変更があるファイルが {count} 個あります: 先にコミットするか元に戻してください",
    "err.sessions_busy": "このフォルダで作業する別のセッションが作業中です ({busy} 個): 先に停止してください",

    // ---- changes
    // the Changes view (Stage 2.5a): GET /api/sessions/:id/changes*, POST /changes/revert
    "changes.open": "変更", // SHORT
    "changes.openCount": "{count, plural, other {変更: 変更されたファイル # 件}}",
    "changes.title": "変更",
    "changes.close": "閉じる", // SHORT
    "changes.refresh": "更新",
    "changes.back": "一覧に戻る",
    "changes.filter": "表示",
    "changes.all": "すべて", // SHORT
    "changes.piOnly": "π のみ", // SHORT
    "changes.piOnlyTitle": "このセッションでエージェントが書き込み・編集したファイルのみ",
    "changes.loading": "読み込み中…",
    "changes.failed": "変更を読み込めませんでした: {error}",
    "changes.count": "{count, plural, =0 {未コミットの変更はありません} other {未コミットの変更 # 件}}",
    "changes.countPi": "{count, plural, =0 {エージェントが編集したファイルはありません} other {エージェントが編集したファイル # 件}}",
    "changes.none": "未コミットの変更はありません",
    "changes.nonePi": "このセッションでエージェントが編集したファイルはありません",
    "changes.notGit": "git リポジトリではありません。エージェントが編集したファイルだけを表示します",
    "changes.noCommits": "まだコミットがありません。すべてのファイルが新規です",
    "changes.more": "{count, plural, other {ほかに # 件の変更ファイルは一覧にありません}}",
    "changes.byPi": "このセッションでエージェントが編集",
    "changes.noChange": "未コミットの変更なし",
    "changes.masked": "パスに隠された秘密の値が含まれるため、ここでは開けません",
    "changes.otherSession": "このセッションを開くとファイルを表示できます",
    "changes.status.M": "変更",
    "changes.status.A": "追加",
    "changes.status.D": "削除",
    "changes.status.R": "名前変更",
    "changes.status.new": "新規 (未追跡)",
    "changes.renamedFrom": "{path} から",
    "changes.diffFailed": "diff を読み込めませんでした: {error}",
    "changes.binary": "バイナリファイルのためテキスト diff はありません",
    "changes.noDiff": "テキストの変更はありません",
    "changes.truncated": "diff が長すぎるため先頭だけを表示しています",
    "changes.openFile": "ファイルを開く", // SHORT
    "changes.revert": "元に戻す", // SHORT
    "changes.revertTitle": "{path} を元に戻しますか?",
    "changes.revertBody": "未コミットの変更を取り消し、ファイルを最後のコミットの状態に戻します。",
    "changes.revertBodyNew": "最後のコミット以降に作られたファイルなので削除されます。",
    "changes.revertNote": "エージェントにはトランスクリプトのメモで伝えます。この操作は取り消せません。",
    "changes.revertYes": "元に戻す", // SHORT
    "changes.revertCancel": "キャンセル", // SHORT
    "changes.reverted": "{path} を元に戻しました",
    "changes.revertedDeleted": "{path} を元に戻しました。新しいファイルは削除しました",
    "changes.revertFailed": "元に戻せませんでした: {error}",
    "note.file_reverted": "{path} を最後のコミットの状態に戻しました。",
    "note.file_reverted_deleted": "{path} を元に戻しました。最後のコミット以降に作られたファイルなので削除しました。",
    "err.no_such_change": "そのファイルにはもう未コミットの変更がありません",
    "err.not_revertible": "このファイルはここでは元に戻せません ({reason})。git を使ってください",
    "err.git_failed": "git が失敗しました。もう一度試してください",
    "deny.renamed": "名前が変更されています",
    "deny.conflict": "マージの競合があります",
    "deny.folder": "入れ子のリポジトリです",

    // ---- chat
    // chat log
    "chat.thinking": "考え中…",
    "live.working": "作業中…",
    "live.retrying": "再試行中",
    "live.retryingCompaction": "要約を再試行中",
    "live.compacting": "コンテキストを要約中…",
    "live.retryIn": "· {seconds}秒後",
    "live.retryTitle": "{attempt}回目の試行、直前のエラー: {error}",
    "queue.metaSteer": "割り込み待ち",
    "queue.metaFollowUp": "キュー",
    "queue.metaOther": "待機中",
    "queue.withdraw": "送信を取り消す",
    "queue.alreadySent": "すでにエージェントに渡されたため取り消せません",
    "queue.withdrawFailed": "取り消しに失敗: {error}",
    "code.copy": "コピー", // SHORT
    "code.copyLabel": "コードをコピー",
    "code.copied": "コピー済み", // SHORT
    "menu.export": "Markdown で書き出す", // SHORT
    "export.failed": "書き出せませんでした: {error}",
    "answer.copy": "回答をコピー",
    "answer.speedTps": "{tps} tok/s",
    "answer.speedTtft": "初トークン {time}",
    "answer.speedTitleTps": "毎秒 {tps} トークン",
    "answer.speedTitleTtft": "最初のトークンまで {time}",
    "answer.speedTitleOutput": "{count, plural, other {出力 # トークン}}",
    "thinking.label": "思考", // SHORT
    "thinking.live": "思考中…", // SHORT
    "log.jumpLatest": "最新のメッセージへ移動",
    "log.jumpLatestShort": "最新へ", // SHORT
    "log.loadEarlier": "以前のメッセージを読み込む",
    "log.loadingEarlier": "読み込み中…",
    "log.loadEarlierFailed": "以前のメッセージを読み込めませんでした: {error}",
    "settings.thinking": "思考過程",
    "settings.thinkingHint": "モデルの思考過程を会話に表示するかどうかです。回答が始まると折りたたまれます。",
    "settings.thinkingShow": "表示", // SHORT
    "settings.thinkingHide": "非表示", // SHORT
    "code.copyFailed": "コピー失敗", // SHORT
    "code.fold": "折りたたむ", // SHORT
    "code.expand": "{count, plural, other {全#行を表示}}",
    "tool.verb.bash": "実行", // SHORT
    "tool.verb.read": "読み取り", // SHORT
    "tool.verb.write": "書き込み", // SHORT
    "tool.verb.edit": "編集", // SHORT
    "tool.verb.generic": "ツール", // SHORT
    "tool.badge.error": "失敗", // SHORT
    "tool.badge.interrupted": "中断", // SHORT
    "tool.badge.aborted": "停止", // SHORT
    "tool.newFile": "新しいファイルの内容",
    "tool.editN": "変更 {n}/{total}",
    "tool.running": "(実行中…)",
    "tool.noOutput": "(出力なし)",
    "tool.verb.codemode": "スクリプト", // SHORT
    "tool.calls": "{count, plural, other {ツール呼び出し # 件}}",
    "tool.callsLabel": "スクリプトが実行したツール呼び出し ({n})",
    "tool.callsDropped": "{count, plural, other {表示されていない呼び出し # 件}}",
    "tool.call.cancelled": "キャンセル", // SHORT
    "tool.call.running": "実行中", // SHORT
    "tool.call.pending": "待機中", // SHORT
    "tool.call.ok": "完了", // SHORT
    "tool.script": "スクリプト",
    "tool.output": "出力",
    "tool.showFull": "出力をすべて表示",
    "tool.showFullFailed": "出力全体を読み込めませんでした: {error}",
    "tool.fullCut": "(先頭の 1 MB のみ表示しています)",
    "tool.callCut": "(末尾の 2,000 文字のみ表示しています)",
    "tool.image": "画像 {n}",
    "tool.imageFailed": "画像 {n} を表示できません",
    "tool.images": "{count, plural, other {画像 # 枚}}", // SHORT
    "toolGroup.read": "{count, plural, other {ファイル # 件を読み取り}}",
    "toolGroup.edit": "{count, plural, other {ファイル # 件を編集}}",
    "toolGroup.write": "{count, plural, other {ファイル # 件を作成}}",
    "toolGroup.bash": "{count, plural, other {コマンド # 件を実行}}",
    "toolGroup.codemode": "{count, plural, other {スクリプト # 件を実行}}",
    "toolGroup.other": "{count, plural, other {{name} を # 回使用}}",
    "toolGroup.sep": "、",
    "toolGroup.failed": "{count} 件失敗", // SHORT
    "toolGroup.interrupted": "{count} 件中断", // SHORT
    "diff.label": "変更内容",
    "diff.more": "… {count, plural, other {あと#行}}",

    // ---- cliproxy
    // settings > providers: the CLIProxyAPI card
    "pv.lede": "CLIProxyAPI のアドレスと API キーを入力すると、使えるモデルをすべて読み込みます。",
    "pv.urlLabel": "CLIProxyAPI のアドレス",
    "pv.urlHint": "/v1 は省略できます",
    "pv.keyLabel": "API キー",
    "pv.keyPlaceholder": "API キー",
    "pv.keyPlaceholderStored": "保存済みのキーを使用中",
    "pv.keyHintEnv": "環境変数 {name} から読み込んでいます",
    "pv.keyHintStored": "キー保存済み · 変更するときだけ新しいキーを入力してください",
    "pv.keyHintNew": "CLIProxyAPI の API キー",
    "pv.load": "モデルを読み込む",
    "pv.reload": "再読み込み",
    "pv.loading": "読み込み中…",
    "pv.loadingMeta": "CLIProxyAPI からモデル一覧を取得中… (最大 15 秒)",
    "pv.start": "チャットを始める",
    "pv.modelTitle": "デフォルトモデル",
    "pv.modelHint": "次のメッセージからすべてのセッションに適用されます。",
    "pv.searchPlaceholder": "モデルを検索 (名前、ID、提供元)",
    "pv.searchLabel": "モデルを検索",
    "pv.help.summary": "キーはどこに保存されますか？",
    "pv.help.p1": "キーはこのサーバーの {path} ファイル (権限 600) にのみ保存され、ブラウザーに送り返されることはありません。モデル一覧の取得時とチャット時にのみ、入力した CLIProxyAPI のアドレスへ送信されます。リダイレクトには従いません。",
    "pv.help.p2": "--auth off (デフォルト) の場合、接続が許可された端末 (このコンピューター・Tailscale) から誰でもこの設定を変更できます。保存済みのキーを読み出すことはできず、アドレスを変更するにはキーを再入力する必要があります。",
    "pv.notFetched": "まだモデルを読み込んでいません",
    "pv.count": "{count, plural, other {#個のモデル}}",
    "pv.fetchedJustNow": "たった今読み込み",
    "pv.fetchedAgo": "{time}に読み込み",
    "pv.fetchedYesterday": "昨日 {time}に読み込み",
    "pv.usingLastGood": "前回成功した一覧を引き続き使用中",
    "pv.refreshDirty": "変更したアドレスやキーを使うには「モデルを読み込む」を押してください",
    "pv.refreshTitle": "保存済みのアドレスとキーで一覧を再取得します",
    "pv.configUnusable": "設定を使用できません: {error}",
    "pv.legacyExternal": "PIAYN_MODELS_JSON で指定した models.json を使用しているため、ここでは閲覧のみ可能です。",
    "pv.legacyHand": "現在は手書きの models.json を使用しています。ここで保存すると piayn が管理する設定に切り替わります (既存のファイルは .bak として残ります)。",
    "pv.legacyHandEnv": "現在は手書きの models.json を使用しています (キー: 環境変数 {name})。ここで保存すると piayn が管理する設定に切り替わります (既存のファイルは .bak として残ります)。",
    "pv.savedMissing": "保存したモデル {saved} が新しい一覧にないため、{current} を使用しています。",
    "pv.lockFlag": "--model フラグで {model} に固定されています。変更するにはフラグなしでサーバーを再起動してください",
    "pv.lockEnv": "環境変数 PIAYN_MODEL で {model} に固定されています。変更するには変数なしでサーバーを再起動してください",
    "pv.emptyList": "アドレスとキーを入力して「モデルを読み込む」を押すと、ここにモデルが表示されます。",
    "pv.noMatch": "「{query}」に一致するモデルはありません",
    "pv.loaded": "{count, plural, other {#個のモデルを読み込みました}}。デフォルトモデル: {model}",
    "pv.changes": "{added}個追加、{removed}個削除",
    "pv.noChanges": "変更なし",
    "pv.hiddenConfirm": "{model} はチャット用ではないモデル (画像・音声・動画) です。すべてのセッションで次のメッセージが失敗する可能性があります。デフォルトモデルにしますか？",
    "pv.hiddenTitle": "チャット用ではないモデル",
    "pv.hiddenYes": "デフォルトにする", // SHORT
    "pv.modelChanged": "デフォルトモデルを {model} に変更しました。次のメッセージから適用されます。",
    "pv.hiddenWarn": "チャット用ではないモデルのため、会話が失敗する可能性があります",
    "pv.tag.vision": "画像", // SHORT
    "pv.tag.reasoning": "推論", // SHORT
    "pv.tag.hidden": "非チャット", // SHORT
    "model.tag.codeMode": "コード", // SHORT
    "pv.group.other": "その他",
    "pv.group.hidden": "チャット用ではないモデル",
    "pv.group.hiddenFull": "チャット用ではないモデル (画像・音声・動画)",
    "pv.group.label": "{label} · {count, plural, other {#個}}",
    "pv.warn.short_key": "キーが {min} 文字より短いため、出力やログでマスクされません",
    "pv.warn.thinking_unused": "このモデルは推論設定 (--thinking {level}) を使用しません",
    "pv.err.invalid_url": "アドレスが正しくありません。http:// または https:// で始まるアドレスを入力してください",
    "pv.err.key_required": "API キーを入力してください",
    "pv.err.key_required_base": "アドレスを変更した場合は API キーを再入力する必要があります",
    "pv.err.bad_key": "API キーは空白を含まない英数字・記号で入力してください (最大 512 文字)",
    "pv.err.unreachable": "CLIProxyAPI に接続できませんでした。アドレスとサーバーが起動しているか確認してください",
    "pv.err.timeout": "{seconds} 秒以内に応答がなかったため中止しました",
    "pv.err.unauthorized": "API キーが拒否されました。キーを確認してください",
    "pv.err.redirect": "アドレスが別の場所にリダイレクトされます。最終的なアドレスを直接入力してください (キーはリダイレクト先に送信しません)",
    "pv.err.http_error": "CLIProxyAPI がエラーを返しました",
    "pv.err.http_error_status": "CLIProxyAPI がエラーを返しました (HTTP {status})",
    "pv.err.too_large": "モデル一覧の応答が大きすぎるため受け取りませんでした",
    "pv.err.bad_json": "応答が JSON ではありません。アドレスが CLIProxyAPI を指しているか確認してください",
    "pv.err.bad_shape": "モデル一覧の形式が不明です",
    "pv.err.empty": "モデルが1つもありません",
    "pv.err.busy": "すでに読み込み中です",
    "pv.err.unconfigured": "先にアドレスと API キーを保存してください",
    "pv.err.managed_externally": "PIAYN_MODELS_JSON で指定した models.json を使用しているため、ここでは変更できません",
    "pv.err.model_pinned": "--model / PIAYN_MODEL でモデルが固定されています",
    "pv.err.model_pinned_to": "--model / PIAYN_MODEL で {model} に固定されています",
    "pv.err.unknown_model": "一覧にないモデルです。一覧を再読み込みしてください",
    "pv.err.fs": "設定を保存できませんでした (サーバーログを確認してください)",
    "pv.err.network": "piayn サーバーに接続できませんでした",
    "pv.err.generic": "モデル一覧を読み込めませんでした ({code})",

    // ---- composer
    "composer.placeholder": "メッセージを入力",
    "composer.label": "メッセージ",
    "composer.attachments": "添付ファイル",
    "composer.hint": "Enter で送信 · Shift+Enter で改行",
    "composer.busySteer": "作業中 · 送信すると次のステップに反映されます",
    "composer.busyFollowUp": "作業中 · 送信すると完了後に実行されます",
    "composer.pasteHint": "貼り付けた長いテキストは [Pasted #…] の位置に全文が入って送信されます",
    "composer.pasteNotKept": "ブラウザーに空きがないため、貼り付けたテキストは再読み込みで消えます",
    "chat.showMore": "もっと見る",
    "chat.showLess": "折りたたむ",
    "send": "送信",
    "send.waitUpload": "アップロードが終わると送信できます",
    "send.fixFailed": "失敗した添付を外すか、再試行してください",
    "send.noProvider": "プロバイダーが設定されていないため送信できません",
    "send.kept": "{message} (入力内容はそのまま残っています)",
    "send.failed": "送信失敗: {error} (入力内容と添付ファイルはそのまま残っています)",
    "send.imagesSkipped": "このモデルは画像に対応していないため、ファイルパスのみ渡しました",
    "send.modelUnavailable": "選択したモデル ({model}) は CLIProxyAPI で提供されていません",
    "send.blockReason": "先にプロバイダーを設定してください",
    "send.err.message_too_large": "メッセージが長すぎます。分けて送信してください",
    "send.err.text_required": "送信する内容がありません",
    "send.err.bad_json_body": "サーバーがリクエストを読み取れませんでした",
    "send.err.input_unscannable": "メッセージが大きすぎて秘密情報をチェックできません。分けて送信してください",
    "send.err.queue_full": "キューがいっぱいです (最大 {max} 件)。待つか、いくつか取り消してください",

    // ---- empty
    // empty state
    "empty.title": "何をしましょうか？",
    "empty.noModel": "モデルが設定されていません",
    "empty.setupCta": "プロバイダーを設定",
    "chip.summarize": "このリポジトリの構成を要約して",
    "chip.fixTests": "失敗しているテストを見つけて直して",
    "chip.readmeInstall": "README にインストール手順を追加",
    "chip.reviewCommits": "最近のコミットの変更点をレビュー",

    // ---- extensions
    // Settings > Extensions (Stage 3.1a): on/off switches of optional features (GET / POST /api/extensions); a switch's
    // texts are ext.<id>.title / ext.<id>.desc
    "settings.extensions": "拡張機能", // SHORT
    "settings.extensions.lede": "オプション機能のオン・オフを切り替えます。変更は各セッションの次のメッセージから反映されます。",
    "ext.on": "オン", // SHORT
    "ext.off": "オフ", // SHORT
    "ext.stateOn": "オン",
    "ext.stateOff": "オフ",
    "ext.note.default": "デフォルト: {state}",
    "ext.note.changed": "変更済み (デフォルト: {state})",
    "ext.loading": "読み込み中…",
    "ext.loadFailed": "拡張機能を読み込めませんでした。",
    "ext.none": "切り替えられる拡張機能はありません。",
    "ext.saveFailed": "保存できませんでした。もう一度お試しください。",
    "ext.savedOn": "{name}: オン。各セッションの次のメッセージから反映されます。",
    "ext.savedOff": "{name}: オフ。各セッションの次のメッセージから反映されます。",
    "ext.context-files.title": "プロジェクトのコンテキストファイル (AGENTS.md / CLAUDE.md)",
    "ext.context-files.desc": "セッションのフォルダからプロジェクトのルートまでの AGENTS.md / CLAUDE.md をシステムプロンプトに加えます。",
    "err.unknown_extension": "その拡張機能はありません。",
    "err.bad_extension": "拡張機能の設定リクエストが正しくありません。",

    // ---- files
    // the Files tile (Stage 3.1d): tree, Go to file, Alt+E
    "files.open": "ファイル", // SHORT
    "files.title": "ファイル",
    "files.goTo": "ファイルへ移動",
    "files.showHidden": "隠し項目", // SHORT
    "files.fold": "すべてのフォルダを閉じる",
    "files.refresh": "再読み込み",
    "files.close": "閉じる", // SHORT
    "files.matches": "一致するファイル",
    "files.loading": "読み込み中…",
    "files.empty": "空のフォルダ",
    "files.more": "最初の {count} 件のみ表示しています",
    "files.failed": "フォルダを読めませんでした: {error}",
    "files.listing": "ファイル一覧を作成中…",
    "files.listFailed": "ファイル一覧を取得できませんでした",
    "files.found": "{count} 件一致",
    "files.noMatch": "一致するファイルはありません",
    "files.hidden": "隠し項目 {count} 件(「隠し項目」で表示)",
    "files.hiddenGit": "隠し・git 無視の項目 {count} 件(「隠し項目」で表示)",
    "files.dirChanged": "変更されたファイルがあります",
    "files.deleted": "削除されたファイル {count} 件",
    "files.deletedOpen": "「変更」で見る",
    "files.marksMore": "マークしていない変更 {count} 件",
    "keys.files": "ファイルツリーを開く・閉じる",
    "err.not_a_folder": "フォルダではありません",

    // ---- find
    // セッション内検索 (Stage 2.5i): #find, Ctrl+F / ⌘F, セッションメニュー, GET /api/sessions/:id/search
    "find.open": "セッション内を検索",
    "find.label": "このセッション内を検索",
    "find.placeholder": "メッセージ、コマンド、ファイルを検索…",
    "find.prev": "前の一致 (Enter)",
    "find.next": "次の一致 (Shift+Enter)",
    "find.close": "検索を閉じる (Esc)",
    "find.searching": "検索中…", // SHORT
    "find.none": "一致なし", // SHORT
    "find.count": "{index}/{total}", // SHORT
    "find.total": "{count, plural, other {#件}}", // SHORT
    "find.newest": "最新の {count} 件まで移動できます",
    "find.failed": "検索できませんでした: {error}",
    "find.badQuery": "検索語は 1〜{max} 文字で入力してください",
    "find.notShown": "読み込んだ履歴にありません", // SHORT
    "find.you": "あなた",
    "find.pi": "π",
    "find.thinking": "思考",
    "find.note": "お知らせ",
    "find.tool": "ツール",

    // ---- fork
    // フォーク（Stage 2.3e）：回答から分岐する新しいセッションと、その系譜
    "fork.action": "フォーク", // SHORT
    "fork.menu": "この回答からフォーク",
    "fork.here": "ここからフォーク",
    "fork.worktree": "専用の git ワークツリー",
    "fork.worktreeHint": "フォークはこのセッションのファイルの状態から始まる専用の git ワークツリーとブランチを持ちます",
    "fork.from": "「{title}」からフォーク",
    "fork.fromGone": "削除されたセッションからフォーク",
    "fork.rowTitle": "{title} からフォーク",
    "fork.failed": "フォークできませんでした：{error}",
    "fork.fallback": "{error}。ワークツリーなしでフォークしました。フォークはプロジェクトフォルダで作業します。",
    "err.not_forkable": "フォークできるのはツールを呼び出していない回答だけです",
    "err.no_such_entry": "このセッションにそのメッセージはありません",
    "err.bad_entry": "無効なメッセージ ID です",

    // ---- goals
    // 完了条件 (Stage 2.5j): POST /api/sessions/:id/goal, #goal-chip, /until, 完了条件のお知らせ
    "menu.goal": "完了条件…",
    "cmd.until": "bun test などのチェックコマンドが通るまで続けます (最大 5 回)",
    "cmd.until.args": "[コマンド]",
    "goal.chip": "完了条件: {command}", // SHORT
    "goal.chipTries": "完了条件 ({tries}/{max}): {command}", // SHORT
    "goal.chipChecking": "チェック中: {command}", // SHORT
    "goal.chipTitle": "完了条件 {command}: 回答のたびに実行し、失敗している間はエージェントが作業を続けます ({max} 回中 {tries} 回チェック済み)。クリックで変更・解除します。",
    "goal.title": "完了条件 — {title}",
    "goal.lead": "エージェントが回答するたびに、このコマンドをセッションのフォルダ (サンドボックス内) で実行します。終了コード 0 なら完了です。それ以外は出力の末尾がエージェントに渡され、作業を続けます。チェックは最大 5 回です。",
    "goal.leadDrop": "空にすると完了条件を解除します。停止しても解除されます。",
    "goal.leadStop": "停止すると完了条件は解除されます。",
    "goal.label": "チェックコマンド",
    "goal.placeholder": "bun test",
    "goal.save": "設定", // SHORT
    "goal.set": "{command} が通るまでエージェントが作業を続けます",
    "goal.dropped": "完了条件を解除しました",
    "err.bad_goal": "通るべきコマンドを入力してください (例: bun test)",
    "err.goal_secret": "コマンドに秘密の値が含まれています",
    "err.goal_masked": "コマンドに隠された部分 ([REDACTED]) が残っています。実際の値を入力し直すか、その部分を削除してから保存してください",
    "note.goal_set": "完了条件: {command} が通るまで続けます (最大 {max, plural, other {# 回}} チェック)。",
    "note.goal_dropped": "完了条件 {command} を解除しました。",
    "note.goal_met": "{command} が通りました ({max} 回中 {tries} 回目): 完了条件を満たしました。",
    "note.goal_gave_up": "{command} は {max, plural, other {# 回}}チェックしても失敗しました: チェックを止めました。",
    "note.goal_failed": "{command} が失敗しました (終了コード {code}、{max} 回中 {tries} 回目)。エージェントは作業を続けます。",
    "note.goal_cut_off": "サーバーの再起動で {command} のチェックが中断されました ({max} 回中 {tries} 回目)。次の回答の後にもう一度実行します。",
    "note.goal_output": "出力を表示", // SHORT

    // ---- language
    "lang.name": "日本語",
    "lang.label": "言語",

    // ---- launcher
    // the launcher (Stage 2.5u): Ctrl+K / ⌘K, #launcher
    "launcher.title": "セッション・プロジェクト・操作を検索",
    "launcher.button": "セッション・プロジェクト・操作を検索 ({keys})",
    "launcher.placeholder": "検索…",
    "launcher.results": "結果",
    "launcher.empty": "一致する項目はありません",
    "launcher.move": "移動", // SHORT
    "launcher.open": "開く", // SHORT
    "launcher.close": "閉じる", // SHORT
    "launcher.prefixes": "> 操作 · @ セッション · # プロジェクト",
    "launcher.kindSession": "セッション", // SHORT
    "launcher.kindProject": "プロジェクト", // SHORT
    "launcher.kindAction": "操作", // SHORT
    "launcher.settings": "設定: {tab}",
    "launcher.archived": "アーカイブ済み",

    // ---- linked-models
    // Settings > Models' card "Subagent and team member models" (Stage 3.4r): the models a subagent or a team member
    // may run on besides its session's own (public/app.d/subagent-models.js)
    "sml.title": "サブエージェント・メンバーのモデル",
    "sml.hint": "サブエージェントとチームメンバーは自分のセッションのモデルで動きます。ここで選んだモデルはエージェントが別に選んで使えます。他のモデルは料金が異なる場合があります。",
    "sml.none": "選択なし：サブエージェントとメンバーはセッションのモデルだけを使います。",
    "sml.some": "{count} 個のモデルを選べます：{names}",
    "sml.pinned": "サーバーが --model ですべてのセッションのモデルを固定しているため、このリストは現在使われません。",
    "sml.gone": "使用不可", // SHORT
    "sml.goneGroup": "モデル一覧にないモデル",
    "sml.failed": "リストを読み込めませんでした：{error}",
    "sml.saveFailed": "保存できませんでした：{error}",
    "sml.search": "モデルを検索",
    "sml.err.bad": "モデルリストが正しくありません。選べるのは 50 個までです。",

    // ---- login
    "login.tokenPlaceholder": "ログイントークン (piayn token)",
    "login.tokenLabel": "ログイントークン",
    "login.submit": "ログイン", // SHORT
    "login.failed": "ログインできませんでした",
    "login.invalidToken": "トークンが正しくありません",
    "login.tooMany": "試行回数が多すぎます。1分後にもう一度お試しください",

    // ---- mcp
    // Settings > Extensions switch (Stage 3.7b); Settings > MCP's texts come with Stage 3.7h
    "ext.mcp.title": "MCP サーバー",
    "ext.mcp.desc": "設定 > MCP で追加して承認した MCP サーバーのツールをセッションが使います。stdio サーバーはサンドボックスの外、このマシン上でユーザーの権限で動き、リモートサーバーにはこのサーバーが直接接続します。オフ: MCP サーバーは動かず、MCP ツールも提供されません(一覧は編集できます)。",

    // ---- memory
    // Settings > Memory (Stage 3.1b): a project's notes (GET / POST / DELETE /api/memory/<project>); the agent's
    // proposals wait for approval; the header's #mem-chip; the "memory" switch in Settings > Extensions
    "settings.memory": "メモリ", // SHORT
    "settings.memory.lede": "プロジェクトのセッションがシステムプロンプトで受け取るメモです。エージェントがメモを提案し、承認した提案だけがセッションに入ります。",
    "mem.project": "プロジェクト",
    "mem.projectPending": "{name}（{count} 件待ち）",
    "mem.off": "設定 > 拡張機能でメモリがオフです。エージェントはメモを提案できず、セッションもメモを受け取りません。メモは残っています。",
    "mem.loading": "読み込み中…",
    "mem.loadFailed": "メモを読み込めませんでした。",
    "mem.noProjects": "先にプロジェクトを追加してください。メモはプロジェクトに属します。",
    "mem.pending": "承認待ち（{count}）",
    "mem.pendingNone": "待っている提案はありません。",
    "mem.approved": "承認済みのメモ（{count}/{max}）",
    "mem.approvedNone": "承認済みのメモはまだありません。",
    "mem.byAgent": "エージェントの提案 · {when}",
    "mem.byUser": "自分で追加 · {when}",
    "mem.approve": "承認", // SHORT
    "mem.edit": "編集", // SHORT
    "mem.reject": "却下", // SHORT
    "mem.delete": "削除", // SHORT
    "mem.save": "保存", // SHORT
    "mem.cancel": "キャンセル", // SHORT
    "mem.editLabel": "メモの内容（Ctrl+Enter で保存、Esc でキャンセル）",
    "mem.deleteTitle": "このメモを削除しますか？",
    "mem.approved.done": "承認しました。このプロジェクトのセッションは次のメッセージから受け取ります。",
    "mem.rejected.done": "却下しました。",
    "mem.deleted.done": "削除しました。",
    "mem.saved": "保存しました。",
    "mem.added": "追加しました。このプロジェクトのセッションは次のメッセージから受け取ります。",
    "mem.saveFailed": "保存できませんでした。もう一度お試しください。",
    "mem.addLabel": "メモを追加",
    "mem.addPlaceholder": "例: テストは bun test で実行",
    "mem.addHint": "1〜2 文で書いてください。自分で追加したメモはすぐに承認されます。",
    "mem.add": "追加", // SHORT
    "mem.open": "メモリ",
    "mem.chip": "承認 {count}", // SHORT
    "mem.chipTitle": "メモリのメモ {count} 件が承認を待っています。クリックして確認。",
    "ext.memory.title": "メモリ（プロジェクトのメモ）",
    "ext.memory.desc": "エージェントがプロジェクトのメモを提案できます。設定 > メモリで承認したメモがプロジェクトのセッションのシステムプロンプトに入ります。",
    "err.bad_memory": "メモの内容を書いてください。",
    "err.memory_too_long": "メモは {max} 文字までです。",
    "err.no_such_memory": "そのメモはもうありません。",
    "err.too_many_memories": "承認済みのメモはプロジェクトごとに {max} 件までです。先に 1 件削除してください。",
    "err.too_many_proposals": "提案がすでに {max} 件待っています。",
    "err.memory_exists": "プロジェクトに同じメモがすでにあります。",
    // Stage 3.2f: changes proposed to notes in force (the tab), the part of the agent's remember card under the call
    "mem.change.update": "メモ [{id}] の新しい内容の提案",
    "mem.change.remove": "メモ [{id}] の削除の提案",
    "mem.change.removed": "削除しました。このプロジェクトのセッションはこのメモを受け取らなくなります。",
    "mem.call.add": "エージェントがこのプロジェクトの今後のセッション向けにこのメモを提案しています:",
    "mem.call.update": "エージェントがメモ [{id}] の新しい内容を提案しています(承認するまで今の内容が有効です):",
    "mem.call.remove": "エージェントがメモ [{id}] の削除を提案しています(承認するまで有効です):",
    "mem.call.approved": "承認しました。このプロジェクトの今後のセッションがこのメモを受け取ります。",
    "mem.call.edited": "編集して承認しました:",
    "mem.call.applied": "承認しました。メモは新しい内容になりました。",
    "mem.call.removed": "メモリから削除しました。",
    "mem.call.kept": "反映されていません。メモはそのままです。",
    "mem.call.replaced": "このメモへの新しい提案に置き換わりました。",
    "mem.call.gone": "却下されたか、メモリにもうありません。",
    "mem.call.badge.waiting": "承認待ち", // SHORT
    "mem.call.badge.approved": "承認済み", // SHORT
    "mem.call.badge.edited": "編集して承認", // SHORT
    "mem.call.badge.applied": "反映済み", // SHORT
    "mem.call.badge.removed": "削除済み", // SHORT
    "mem.call.badge.kept": "未反映", // SHORT
    "mem.call.badge.replaced": "置き換え済み", // SHORT
    "mem.call.badge.gone": "メモリになし", // SHORT
    "err.memory_changed": "このメモは確認後に変更されました。もう一度確認してください。",

    // ---- meter
    // usage meter (top bar)
    "meter.text": "入力 {input} · 出力 {output}",
    "meter.cache": "キャッシュ {tokens}",
    "meter.ctx": "コンテキスト {used} / {window} トークン ({pct}) · 最後の応答時点、以降のメッセージは推定",
    "meter.ctxUnknown": "コンテキスト 約 {used} トークン (モデルのコンテキストサイズは不明)",
    "meter.compact": "自動要約: {tokens} トークンから",
    "meter.detail": "入力 {input} · 出力 {output} · キャッシュ読み取り {cacheRead} · キャッシュ書き込み {cacheWrite}",
    "meter.cost": "推定コスト ≈{cost}（定価ベースの推定で、サブスクリプションの支払額ではありません）",
    "meter.unpriced": "単価不明の {tokens} トークンは推定に含まれていません",
    "meter.cacheHit": "キャッシュヒット {pct}（全入力トークン中のキャッシュ読み取り）",
    "meter.clickCompact": "クリックすると今すぐコンテキストを要約できます",

    // ---- model-picker
    // model picker (composer chip)
    "model.chip_title": "このセッションのモデル",
    "model.chip_label": "このセッションのモデル: {model}",
    "model.search": "モデルを検索",
    "model.follow_default": "デフォルトに従う ({model})",
    "model.following": "デフォルト",
    "model.follow_project": "プロジェクトのデフォルトに従う ({model})",
    "model.following_project": "プロジェクトのデフォルト",
    "model.set_default": "デフォルトにする",
    "model.default_saved": "デフォルトモデルを {model} に変更しました",
    "model.thinking": "推論",
    "model.empty": "設定済みのプロバイダーがありません",
    "model.no_match": "「{query}」に一致するモデルはありません",
    "model.pinned": "--model で {model} に固定されています",
    "model.manage": "プロバイダーを管理",
    "model.load_failed": "モデル一覧を読み込めませんでした: {error}",
    "model.change_failed": "モデルを変更できませんでした: {error}",
    "model.choose": "デフォルトモデルがありません。使うモデルを選んでください。",
    "model.choose_link": "モデルを選ぶ",
    "model.sign_in_link": "再サインイン",
    "model.list_label": "モデル",
    "model.favorites": "お気に入り",
    "model.star": "{model} をお気に入りに追加",
    "model.unstar": "{model} をお気に入りから外す",
    "model.favorite_failed": "お気に入りを保存できませんでした: {error}",

    // ---- notes
    // notes the server adds to the chat
    "note.model_error": "モデルエラー: {message}",
    "note.aborted": "停止しました",
    "note.resumed": "サーバーの再起動で回答が途切れました。回答を再度リクエストしました",
    "note.cut_off": "回答が途中で途切れました。再試行はしていません",
    "note.compaction": "以前のメッセージを要約しました",
    "note.reset": "新しいコンテキストで開始しました",
    "note.reset_handoff": "新しいコンテキストで開始しました。引き継ぎメモ:",
    "note.compaction_summary": "要約を表示",
    "stop": "停止",
    "stop.withQueue": "停止 (待機中のメッセージも取り消されます)",
    "stop.failed": "停止に失敗: {error}",
    "queue.groupLabel": "作業中に送信するとき",
    "queue.steer": "割り込み", // SHORT
    "queue.steerTitle": "現在の作業の途中 (次のツール実行の後) にすぐ渡します",
    "queue.followUp": "キュー", // SHORT
    "queue.followUpTitle": "現在の作業が終わった後、順番に実行します",
    "queue.cancelAll": "すべて取消", // SHORT
    "queue.count": "{count, plural, other {待機中 #件}}",
    "esc.hint": "もう一度 Esc を押すと停止",
    "esc.hintQueue": "{count, plural, other {もう一度 Esc を押すと停止 (待機中のメッセージ#件も取り消されます)}}",
    "setup.bar": "プロバイダーが設定されていないため、メッセージを送信できません。",
    "setup.link": "設定する", // SHORT

    // ---- pip
    // PiP (Stage 3.3h): すべてのセッションを見るアシスタント; 設定 > 拡張機能の "pip" スイッチ (パネル: Stage 3.3i)
    "ext.pip.title": "PiP アシスタント",
    "ext.pip.desc": "すべてのセッションを見るアシスタント（Pi in Pocket）です。セッションを読み、始め、メッセージを送り、見守り、止め、アーカイブし、実行が終わると報告します。オフにすると PiP は隠れ、メッセージを受け付けません。報告と予約は待ちます。",
    "err.pip_off": "PiP は設定 > 拡張機能でオフになっています",
    // パネル (Stage 3.3i): フローティングウィンドウ / ボトムシート, Alt+A, /pip, セッションの ⋯
    "pip.title": "PiP",
    "pip.open": "PiP を開く",
    "pip.close": "PiP を閉じる",
    "pip.working": "作業中",
    "pip.unread": "新しい回答",
    "pip.ask": "PiP に聞く…",
    "pip.send": "送信",
    "pip.stop": "PiP を止める",
    "pip.fresh": "新しく始める",
    "pip.freshTitle": "PiP を新しく始めますか？",
    "pip.freshBody": "PiP はこの会話を忘れます（メッセージは区切りの上に残ります）。見守りと予約は続きます。",
    "pip.cancel": "キャンセル",
    "pip.loading": "読み込み中…",
    "pip.welcome": "PiP はセッションを見守ります: 読む、新しく始める、メッセージを送る、見守って終わったら知らせる。ふつうの言葉で頼むか、セッションを #番号 で指してください。",
    "pip.suggest.status": "私のセッションは今何をしていますか？",
    "pip.suggest.start": "私のプロジェクトで失敗しているテストを直すセッションを始めて",
    "pip.suggest.follow": "作業中のセッションが終わったら教えて",
    "pip.steps": "{count} ステップ",
    "pip.stepsFailed": "{count} 件失敗",
    "pip.tool.sessions": "セッション一覧",
    "pip.tool.session_read": "セッションを読む",
    "pip.tool.session_start": "セッションを始める",
    "pip.tool.session_send": "メッセージを送る",
    "pip.tool.session_follow": "セッションを見守る",
    "pip.tool.session_stop": "セッションを止める",
    "pip.tool.session_archive": "セッションをアーカイブ",
    "pip.tool.session_schedule": "メッセージを予約",
    "pip.reports": "報告 · {count} セッション",
    "pip.status.answered": "回答済み",
    "pip.status.finished": "終了",
    "pip.status.stopped": "停止",
    "pip.status.failed": "失敗",
    "pip.status.gone": "削除済み",
    "pip.attachments": "添付 {count} 件",
    "pip.via": "PiP から",
    "pip.askAbout": "このセッションを PiP に聞く",
    "pip.full": "このタブで開いているパネルが多すぎます。どれかを閉じてからやり直してください",
    "pip.failed": "PiP: {error}",
    "pip.gone": "PiP は削除されました。もう一度開くと新しく作ります",
    "pip.notSent": "PiP に送れませんでした（パネルを見てください）",
    "pip.resize": "PiP ウィンドウのサイズと位置",
    "pip.resizeHelp": "端のドラッグか矢印キーでサイズ、ヘッダーのドラッグか Shift+矢印キーで位置を変えます。このつまみのダブルクリックで元のサイズ、Home キーで元のサイズと位置に戻ります",
    "pip.dock": "元の位置へ（右下）",
    "pip.model": "PiP のモデル: {model}",
    "pip.modelFollow": "デフォルトに従う ({model})",
    "pip.modelSearch": "モデルを検索",
    "pip.modelMenu": "PiP のモデルを選ぶ",
    "pip.compact": "PiP のコンテキストを要約",
    "pip.compactTitle": "PiP のコンテキストを要約しますか？",
    "pip.compactLead": "PiP の古いメッセージを PiP 自身が書くメモに置き換えます。セッションの発言はメモに入れません。最近のメッセージはそのまま残ります。",
    "pip.compactAutoFailed": "PiP のコンテキストを要約できませんでした: {error}",
    "pip.meter": "PiP のコンテキスト: {pct}",
    "pip.noFiles": "PiP にはファイルを送れません。セッションで添付してください",
    "cmd.pip": "PiP を開く、またはテキストを PiP に送る",
    "cmd.pip.args": "[テキスト]",
    "keys.pip": "PiP を開く・閉じる",

    // ---- plan
    // plan mode (Stage 2.5f): POST /api/sessions/:id/plan, #plan-bar, #plan-chip, /plan
    "menu.planOn": "プランモードをオン",
    "menu.planOff": "プランモードをオフ",
    "cmd.plan": "プランモード: 計画だけ立て、何も変更しません",
    "cmd.plan.args": "[on | off]",
    "cmd.planArgs": "/plan の後には on か off だけを指定できます",
    "plan.chip": "プラン", // SHORT
    "plan.chipTitle": "プランモード: エージェントは読んで計画を提案します。承認するまで何も変更しません",
    "plan.on": "プランモード: エージェントは読んで計画を提案します。承認するまで何も変わりません。",
    "plan.ready": "計画ができました。承認するとプランモードがオフになり、エージェントが計画を実行します。",
    "plan.turnOff": "オフにする", // SHORT
    "plan.keep": "計画を続ける", // SHORT
    "plan.approve": "計画を承認", // SHORT
    "plan.keepHint": "計画へのフィードバックを送ってください。プランモードはそのままです",
    "plan.turnedOn": "プランモードをオンにしました",
    "plan.turnedOff": "プランモードをオフにしました",
    "plan.failed": "プランモードを切り替えられませんでした: {error}",
    "plan.approveFailed": "計画を承認できませんでした: {error}",
    "err.plan_off": "プランモードはオンになっていません",
    "err.not_supervised": "サーバーが piayn serve --supervise で起動されていないため、ここからは再起動できません",

    // ---- pr-watch
    // PR watch (Stage 3.3j): the header's #prw-chip, its dialog, /watch, the session menu and the launcher, the card of a
    // watch's message, its notes and errors; the "pr-watch" switch in Settings > Extensions
    "prw.chip": "PR #{number}", // SHORT
    "prw.chipTitle": "PR 監視 · PR #{number}: {status} · {checks}",
    "prw.chipMore": "PR #{number} +{more}", // SHORT
    "prw.chipTitleMany": "PR 監視 · {count, plural, other {# 件の PR}}",
    "prw.title": "PR 監視", // SHORT
    "prw.menu": "PR を監視…",
    "prw.close": "閉じる", // SHORT
    "prw.off": "PR 監視はオフです。設定 > 拡張機能でオンにしてください。",
    "prw.openExtensions": "拡張機能を開く", // SHORT
    "prw.loading": "読み込み中…",
    "prw.loadFailed": "PR 監視を読み込めませんでした。",
    "prw.lede": "このセッションの GitHub プルリクエストを一度に {per} 件まで見守ります。監視中は、失敗したチェック、コンフリクト、新しいレビューコメントを、エージェントが待機中のときだけ伝えます(PR ごとにメッセージは最大 {max} 件)。",
    "prw.prLabel": "プルリクエスト",
    "prw.another": "別の PR を監視",
    "prw.sessionFull": "このセッションで監視できる PR は {max} 件までです。別の PR を監視するには 1 件止めてください。",
    "prw.prPlaceholder": "番号またはアドレス(空欄: このブランチの PR)",
    "prw.start": "監視", // SHORT
    "prw.stop": "監視を停止", // SHORT
    "prw.dismiss": "消去", // SHORT
    "prw.stopTitle": "PR #{number} の監視を止めますか?",
    "prw.stopBody": "エージェントには GitHub からこの PR の知らせが届かなくなります。",
    "prw.cancel": "キャンセル", // SHORT
    "prw.pr": "PR #{number} · {repo}",
    "prw.status.watching": "監視中",
    "prw.status.merged": "マージ済み: 監視は終わりました",
    "prw.status.closed": "クローズ: 監視は終わりました",
    "prw.status.gave-up": "終了: 送れるメッセージより伝えることが多すぎました",
    "prw.status.expired": "終了: 2 週間新しい知らせがありませんでした",
    "prw.status.failed": "終了: 失敗が続きました",
    "prw.checks.pending": "チェック実行中",
    "prw.checks.passed": "チェック成功",
    "prw.checks.failed": "チェック失敗",
    "prw.checks.none": "チェックなし",
    "prw.checks.unknown": "まだ見ていません",
    "prw.sent": "メッセージ {max} 件中 {sent} 件送信",
    "prw.branch": "ブランチ {branch}",
    "prw.byAgent": "エージェントが開始しました",
    "prw.unchecked": "リポジトリ所有者のコメントだけが対象です: このマシンの gh アカウントはベースリポジトリにプッシュできません。",
    "prw.ignored": "{count, plural, other {リポジトリに書き込めない人のコメント # 件を除きました}}",
    "prw.note": "最新: {note}",
    "prw.started": "PR #{number} を監視しています",
    "prw.stopped": "PR #{number} の監視を止めました",
    "prw.dismissed": "消去しました",
    "prw.none": "このセッションで監視している PR はありません。",
    "prw.notWatched": "PR #{number} はこのセッションで監視していません。",
    "prw.cmdUsage": "/watch には PR の番号かアドレス、stop [番号]、または list を指定します",
    "prw.openPr": "GitHub で開く",
    "prw.card": "PR 監視 · PR #{number}",
    "prw.cardFailed": "{count, plural, other {チェック # 件失敗}}",
    "prw.cardConflict": "コンフリクト", // SHORT
    "prw.cardRemarks": "{count, plural, other {コメント # 件}}",
    "prw.cardMore": "次のメッセージでさらに {count} 件",
    "prw.cardCut": "ここで省略しています。エージェントはメッセージ全体を受け取りました。",
    "cmd.watch": "このセッションの GitHub プルリクエストを監視します",
    "cmd.watch.args": "[番号 | アドレス | stop [番号] | list]",
    "ext.pr-watch.title": "PR 監視",
    "ext.pr-watch.desc": "セッションが、このマシンでサインイン済みの gh(読み取り専用)で自分の GitHub プルリクエストを見守ります。失敗したチェック、コンフリクト、レビューコメントをエージェントに伝えます。オフなら監視は待機し、GitHub には問い合わせません。",
    "note.prw_started": "GitHub の PR #{number} を監視しています。",
    "note.prw_merged": "PR #{number} はマージされました。監視は終わりました。",
    "note.prw_closed": "PR #{number} はクローズされました。監視は終わりました。",
    "note.prw_expired": "PR #{number}: 2 週間新しい知らせがありませんでした。監視は終わりました。",
    "note.prw_gave_up": "PR #{number}: 監視が送れる以上に伝えることがありました。終了しました。",
    "note.prw_failed": "PR #{number}: 監視が 1 時間失敗し続けました。終了しました。",
    "note.prw_stopped": "PR #{number} の監視を止めました。",
    "err.prw_off": "PR 監視はオフです。設定 > 拡張機能でオンにしてください。",
    "err.prw_subagent": "このセッションは別のセッションのために動いています(サブエージェントやチームメンバー)。そのセッションなら PR を監視できます。",
    "err.prw_bad_pr": "PR の番号、owner/name#12、host/owner/name#12、または PR のアドレスを指定してください。",
    "err.prw_not_session_repo": "その PR はこのセッションのリポジトリにありません。",
    "err.prw_no_remote": "このセッションのフォルダーに、github.com またはサーバーの gh がサインインしているホストの GitHub リモート(origin または upstream)がありません。",
    "err.prw_no_pr": "開いている PR が見つかりません。先に PR を開くか、番号を指定してください。",
    "err.prw_ambiguous": "このブランチには開いている PR が複数あります。番号を指定してください。",
    "err.prw_not_open": "その PR はもう開いていません(マージ済みまたはクローズ)。",
    "err.prw_no_access": "このマシンの gh アカウントはその PR のリポジトリにプッシュできないため、監視できません。",
    "err.prw_too_many": "サーバーが監視できる PR は最大 {max} 件です。",
    "err.prw_gh_missing": "サーバーに gh がインストールされていません。",
    "err.prw_gh_signed_out": "サーバープロセスの gh がサインアウトしています(gh auth login)。",
    "err.prw_gh_busy": "GitHub が混み合っているか、1 時間あたりの gh 呼び出し上限に達しました。後でもう一度お試しください。",
    "err.prw_gh_failed": "GitHub に問い合わせできませんでした。後でもう一度お試しください。",
    "err.prw_unavailable": "PR 監視はまだ準備できていません。少ししてからもう一度お試しください。",
    "err.gh_unsafe_project": "プロジェクト「{project}」のフォルダーにサーバーや gh が使うファイルが含まれているため、gh を実行しません。そのプロジェクトを一覧から外し(フォルダーは削除されません)、gh の config.yml、hosts.yml と gh 本体を確認してください。gh 自体のフォルダーを含むプロジェクトだった場合、サーバーを再起動するまで gh は実行されません。",
    "err.gh_unsafe_config": "gh の config.yml または hosts.yml に http_unix_socket が設定されている(または確認できない)ため、gh を実行しません。その設定を削除してください。",
    "err.gh_changed": "サーバーの起動後に gh 本体が変更されたため、gh を実行しません。確認してからサーバーを再起動してください。",
    "err.prw_host_signed_out": "サーバーの gh は {host} にサインインしていません。サーバーで gh auth login --hostname {host} を実行してから、もう一度お試しください。",
    "err.prw_session_full": "このセッションで監視できる PR は {max} 件までです。先に 1 件止めてください。",
    "err.prw_which": "このセッションは複数の PR ({numbers}) を監視しています。どれかを指定してください(例: /watch stop 12)。",

    // ---- project-errors
    // projects: request errors (server codes) and why a stored project cannot be used (deny.<reason>)
    "err.no_such_project": "プロジェクトが見つかりません",
    "err.project_exists": "このフォルダーはすでにプロジェクトです",
    "err.project_in_use": "セッションが残っているため削除できません (アクティブ {active}、アーカイブ {archived})",
    "err.project_in_use_unknown": "セッション数を確認できなかったため削除しませんでした",
    "err.project_unavailable": "プロジェクトフォルダーを使えません: {reason}",
    "err.project_required": "新しいセッションのプロジェクトを選んでください",
    "err.projects_unreadable": "プロジェクト一覧ファイルを読み込めません (サーバーログを確認してください)",
    "err.project_busy": "作業中のセッションがあるため削除できません ({busy} 件)。先に停止してください",
    "err.project_delete_failed": "すべてのセッションを削除できなかったため、プロジェクトは残しました ({total} 件中 {deleted} 件削除済み)",
    "err.bad_remove_mode": "削除リクエストが正しくありません",
    "err.project_changed": "確認中にセッション数が変わりました (アクティブ {active}、アーカイブ {archived})",
    "err.text_too_long": "長すぎます (最大 {max} 文字)",
    "err.bad_text": "テキストを読み取れません",
    "err.compacting": "すでに要約中です。終わってから再試行してください",
    "err.instructions_masked": "隠された部分 ([REDACTED]) が残っています。実際の値を入力し直すか、その部分を削除してから保存してください",
    "ctx.cancel": "キャンセル",
    "ctx.save": "保存",
    "ctx.count": "{count} / {max} 文字",
    "ctx.loadFailed": "読み込めませんでした: {error}",
    "ctx.instructionsTitle": "指示 — {title}",
    "ctx.instructionsLead": "このセッションのすべてのリクエストでモデルに送る指示です。piayn のプロンプトとプロジェクトの AGENTS.md の後に付きます。",
    "ctx.instructionsMasked": "一部の値は [REDACTED] として隠されています。変更せずに保存すれば元の値が保たれますが、編集するには隠された部分を実際の値で入力し直すか削除してください。",
    "ctx.instructionsNote": "次のリクエストから適用されます (回答中でも)。空にして保存すると消えます。既知のシークレット値は [REDACTED] として保存されます。",
    "ctx.instructionsLabel": "指示",
    "ctx.instructionsPlaceholder": "例: 日本語で答える。コードを変える前にテストを実行する。",
    "ctx.instructionsEdit": "このセッションの指示を編集",
    "ctx.instructionsSaved": "指示を保存しました ({title})",
    "ctx.instructionsCleared": "指示を消しました ({title})",
    "ctx.compactTitle": "コンテキストを要約 — {title}",
    "ctx.compactLead": "古いメッセージを要約に置き換えてコンテキストを小さくします。最近のメッセージはそのまま残ります。",
    "ctx.compactNote": "要約もモデルへのリクエストなので費用がかかります。回答中ならステップの合間に入ります。停止すると要約も取り消されます。",
    "ctx.compactLabel": "要約で残したい内容 (任意)",
    "ctx.compactPlaceholder": "例: パーサーのリファクタリング計画と残りの作業",
    "ctx.compactOk": "要約",
    "ctx.compacting": "要約しています…",
    "ctx.compacted": "コンテキストを要約しました",
    "ctx.nothing": "要約するものがありません。コンテキストは直近の範囲に収まっています",
    "ctx.compactAborted": "要約は取り消されました",
    "ctx.compactFailed": "要約できませんでした: {error}",
    "ctx.resetTitle": "新しいコンテキスト — {title}",
    "ctx.resetLead": "モデルはこれまでのメッセージを見なくなり、新しく始めます。同じセッション、同じプロジェクトです。",
    "ctx.resetWarn": "これまでのメッセージはこの画面からも消えます (データは保存されたままです)。",
    "ctx.resetNote": "引き継ぎメモを書くと新しいコンテキストの最初のメッセージになります。回答中ならステップの合間に適用されます。",
    "ctx.resetLabel": "引き継ぎメモ (任意)",
    "ctx.resetPlaceholder": "例: ここまでの作業と次にやること",
    "ctx.resetOk": "新しいコンテキストを開始",
    "ctx.resetDone": "新しいコンテキストで開始しました",
    "err.too_many_projects": "プロジェクトが多すぎます (最大 {max} 件)",
    "err.path_missing": "フォルダーがありません",
    "err.path_exists": "同じ名前のものがすでにあります",
    "err.path_not_absolute": "絶対パスを入力してください",
    "err.not_directory": "フォルダーではありません",
    "err.path_loop": "シンボリックリンクが循環しています",
    "err.path_no_access": "アクセス権がありません",
    "err.bad_name": "名前が正しくありません",
    "err.bad_color": "不明な色です",
    "err.bad_path": "パスが正しくありません",
    "err.bad_code_mode": "不明なコードモードです",
    "err.bad_favorites": "お気に入りモデルの指定が正しくありません",
    "err.code_mode_pinned": "コードモードはサーバーのオプション (--code-mode) で固定されています",
    "deny.project_missing": "フォルダーが見つかりません",
    "deny.project_replaced": "フォルダーが別の場所へのリンクに置き換えられました",
    "deny.project_removed": "プロジェクトは一覧から削除されました",

    // ---- projects
    // projects: sidebar views, the new-session target, the folder picker, settings > projects, color names
    "sidebar.view": "セッションの表示",
    "sidebar.recent": "最近",
    "sidebar.projects": "プロジェクト",
    "sidebar.archived": "アーカイブ",
    "project.newSession": "{name} で新しいセッション",
    "project.newSessionIn": "新しいセッション ({name})",
    "project.choose": "プロジェクトを選択",
    "project.add": "プロジェクトを追加…",
    "project.none": "プロジェクトなし",
    "project.addFirst": "先にプロジェクトを追加してください。作業するフォルダを選ぶと、そこで新しいセッションが始まります。",
    "project.noneUsable": "今使えるプロジェクトがありません（フォルダが見つからないか使えません）。作業するフォルダを選ぶと、そこで新しいセッションが始まります。",
    "project.collapse": "{name} を折りたたむ",
    "project.expand": "{name} を展開",
    "project.noSessions": "セッションなし",
    "project.loadingSessions": "セッションを読み込み中…",
    "project.sessionsFailed": "このプロジェクトのセッションを読み込めませんでした: {error}",
    "project.missing": "フォルダーが見つかりません",
    "project.unavailable": "このプロジェクトフォルダーは使えません: {reason}",
    "project.chip": "プロジェクト: {name}",
    "project.openFailed": "プロジェクトを開けませんでした: {error}",
    "project.loadFailed": "プロジェクト一覧を読み込めませんでした: {error}",
    "project.menuLabel": "プロジェクトメニュー",
    "project.menuFor": "プロジェクト {name} のメニュー",
    "project.openSettings": "プロジェクト設定",
    "project.model.label": "デフォルトモデル",
    "project.model.current": "デフォルトモデル: {model}",
    "project.model.global": "全体のデフォルト",
    "project.model.globalOption": "全体のデフォルトを使う ({model})",
    "project.model.unavailable": "{model}: 使用できないため全体のデフォルトを使います",
    "project.model.problem": "{model}: {problem}",
    "project.model.saved": "{name} のデフォルトモデル: {model}",
    "project.model.cleared": "{name} は全体のデフォルトモデルに従います",
    "project.model.hint": "このプロジェクトでデフォルトに従うセッションが使うモデルです。セッションごとに選んだモデルが優先されます。",
    "project.delete": "プロジェクトを削除",
    "project.deleteTitle": "プロジェクト {name} を削除しますか？",
    "project.deleteSessions": "このプロジェクトのセッション {total} 件 (アクティブ {active}、アーカイブ {archived}) も一緒に削除されます。削除したセッションは再び開けません。",
    "project.deleteNoSessions": "このプロジェクトにはセッションがありません。",
    "project.deleteKeeps": "プロジェクトのフォルダーとディスク上のファイルはそのまま残ります。",
    "project.deleteYes": "削除", // SHORT
    "project.deleteCancel": "キャンセル", // SHORT
    "project.deleted": "プロジェクト {name} を削除しました (セッション {count} 件)",
    "project.deleteFailed": "プロジェクトを削除できませんでした: {error}",
    "picker.title": "プロジェクトフォルダーを選択",
    "picker.places": "場所",
    "picker.home": "ホーム",
    "picker.computer": "コンピューター",
    "picker.projects": "プロジェクト",
    "picker.recent": "最近のフォルダー",
    "picker.up": "親フォルダー",
    "picker.path": "パス",
    "picker.typePath": "パスを入力",
    "picker.go": "移動",
    "picker.hidden": "隠しフォルダーを表示",
    "picker.newFolder": "新しいフォルダー",
    "picker.folderName": "フォルダー名",
    "picker.create": "作成",
    "picker.createIt": "{path} を作成",
    "picker.open": "開く",
    "picker.add": "追加",
    "picker.cancel": "キャンセル",
    "picker.empty": "サブフォルダーはありません",
    "picker.loading": "読み込み中…",
    "picker.truncated": "最初の {n} 件のみ表示しています",
    "picker.folders": "サブフォルダー",
    "picker.isProject": "すでにプロジェクトです: {name}",
    "picker.readOnly": "piayn は書き込めません。ツールは読み取りだけできます",
    "picker.hint": "クリックで選択、ダブルクリック (タッチではタップ) で開く。文字を入力するとそのフォルダーへ移動、Ctrl+Enter で「開く」、Alt+↑ で親フォルダー",
    "settings.projects": "プロジェクト",
    "settings.projects.lede": "各セッションはプロジェクトフォルダーの中だけで動きます。ツールはその外を見られません。",
    "settings.projects.add": "プロジェクトを追加",
    "settings.projects.list": "プロジェクト一覧",
    "settings.projects.rename": "名前を変更",
    "settings.projects.nameLabel": "プロジェクト名",
    "settings.projects.color": "色",
    "settings.projects.colorOf": "色: {color}",
    "settings.projects.sessions": "セッション {active} 件 · アーカイブ {archived} 件",
    "settings.projects.countsUnknown": "セッション数は不明",
    "settings.projects.available": "利用可能",
    "settings.projects.added": "プロジェクト {name} を追加しました",
    "settings.projects.saved": "保存しました",
    "color.auto": "自動",
    "color.blue": "青",
    "color.green": "緑",
    "color.magenta": "マゼンタ",
    "color.cyan": "シアン",
    "color.orange": "オレンジ",
    "color.red": "赤",
    "color.yellow": "黄",
    "color.gray": "グレー",
    "warn.short_key": "16文字未満のキーは出力やログでマスクされません",
    "warn.default_set": "デフォルトモデルを {model} に設定しました",
    "warn.env_fallback": "代わりに環境変数のキーが使われます",

    // ---- provider-errors
    // providers, sign-in and models: error codes of /api/providers*, /api/models*, /api/sessions/:id/model and sends
    "err.login_busy": "別のサインインが進行中です。完了するかキャンセルしてから再試行してください",
    "err.unknown_provider": "不明なプロバイダーです",
    "err.login_unsupported": "このプロバイダーはこの方法でのサインインに対応していません",
    "err.flow_gone": "このサインインは終了しました。最初からやり直してください",
    "err.prompt_gone": "この手順にはすでに回答済みです",
    "err.empty_answer": "値を入力してください",
    "err.bad_answer": "入力の形式が正しくありません（空白・制御文字は不可、長さ制限あり）",
    "err.bad_field": "入力した設定値が正しくありません",
    "err.login_failed": "サインインできませんでした",
    "err.login_cancelled": "サインインをキャンセルしました",
    "err.login_timeout": "時間切れでサインインが終了しました",
    "err.oauth_port_in_use": "サーバーのサインイン用コールバックポートが使用中です。ほかのサインインを閉じて再試行してください",
    "err.env_managed": "サーバーの環境変数またはローカル認証情報で設定されているため、ここではログアウトできません",
    "err.not_stored": "このプロバイダーの保存済みサインインはありません",
    "err.credentials_corrupt": "credentials.json を読み込めません（サーバーログを確認）",
    "err.credentials_fs": "認証情報を保存できませんでした（サーバーログを確認）",
    "err.unknown_model": "使用できないモデルです。一覧を再読み込みしてください",
    "err.provider_unconfigured": "このモデルのプロバイダーが設定されていません",
    "err.needs_sign_in": "サインインの有効期限が切れました。プロバイダーから再度サインインしてください",
    "err.model_pinned": "--model でモデルが固定されています",
    "err.bad_thinking": "対応していない推論レベルです",
    "err.model_unavailable": "選択したモデルは使用できません",
    "err.fs": "設定を保存できませんでした (サーバーログを確認してください)",

    // ---- providers
    // settings > providers: built-in providers, sign-in, the CLIProxyAPI card
    "prov.lede": "API キーを追加するかサブスクリプションでサインインすると、そのプロバイダーのモデルを使えます。CLIProxyAPI はアドレスを自分で指定するカスタムプロバイダーです。",
    "prov.search": "プロバイダーを検索",
    "prov.list_label": "プロバイダー一覧",
    "prov.check": "サインイン状態を確認",
    "prov.checking": "確認中…",
    "prov.checked": "サインイン状態を確認しました",
    "prov.check_timeout": "一部のプロバイダーはまだ確認中です",
    "prov.signed_in": "サインイン済み · {source}",
    "prov.configured": "設定済み",
    "prov.not_configured": "未設定",
    "prov.needs_sign_in": "再サインインが必要",
    "prov.expired_notice": "{name} のサインインの有効期限が切れ、更新できませんでした。再度サインインするまで、このプロバイダーのモデルは失敗します",
    "prov.expired_link": "プロバイダーを開く", // SHORT
    "prov.models_n": "{count, plural, other {モデル #件}}",
    "prov.api_key": "API キー",
    "prov.sign_in": "{label} でサインイン",
    "prov.logout": "ログアウト",
    "prov.logout_title": "{name} からログアウトしますか？",
    "prov.logout_confirm": "{name} に保存されたサインインを削除しますか？このプロバイダーのモデルを使うセッションは、再設定するまで送信できません。",
    "prov.logged_out": "{name} からログアウトしました",
    "prov.legacy": "旧方式",
    "prov.legacy_group": "旧方式のサインイン ({count})",
    "prov.source_stored": "保存済みキー",
    "prov.source_oauth": "サブスクリプション",
    "prov.source_env": "環境変数 {name}",
    "prov.source_ambient": "サーバーのローカル認証情報",
    "prov.env_hint": "サーバーの環境で設定されているため、ここではログアウトできません。サーバーで変数を削除してください",
    "prov.custom_cliproxy": "CLIProxyAPI (カスタム)",
    "prov.extra.azure": "キーの後に Azure のリソース名かベース URL を尋ねます",
    "prov.extra.cloudflare": "キーの後にアカウント ID (とゲートウェイ ID) を尋ねます",
    "prov.extra.bedrock": "Bearer トークン、AWS プロファイル、サーバーの認証情報チェーンから選びます",
    "prov.extra.vertex": "API キー、ADC、サービスアカウントのキーファイル (作業フォルダーの外) から選びます",
    "prov.no_match": "「{query}」に一致するプロバイダーはありません",
    "prov.load_failed": "プロバイダー一覧を読み込めませんでした: {error}",
    "prov.action_failed": "失敗しました: {error}",

    // ---- resend
    // 再送信 (Stage 2.3f): ユーザーのメッセージを新しいセッションで再送信（編集、別のモデル）、エラーから再試行
    "resend.edit": "編集して再送信",
    "resend.editTitle": "編集して再送信",
    "resend.editLead": "編集したメッセージは、元のメッセージの直前で分岐した新しいセッションに送られます。元のセッションはそのままです。",
    "resend.editSend": "新しいセッションで送信",
    "resend.action": "再送信", // SHORT
    "resend.menu": "このメッセージを新しいセッションで再送信",
    "resend.same": "{model} で再送信",
    "resend.sameRetry": "{model} で再試行",
    "resend.other": "別のモデル…",
    "resend.retry": "再試行", // SHORT
    "resend.retryMenu": "この回答の前のメッセージを新しいセッションで再送信",
    "resend.failed": "再送信できませんでした: {error}",
    "resend.fallback": "{error}。ワークツリーなしで再送信しました。新しいセッションはプロジェクトフォルダで作業します。",
    "resend.opened": "新しいセッションを開きました。元のセッションは変わりません。",
    "err.not_resendable": "再送信できるのは自分のメッセージだけです",
    "err.text_masked": "メッセージに伏せられた（[REDACTED]）部分が残っています。入力し直すか削除してください",
    "err.bad_request_id": "無効なリクエスト ID です",

    // ---- schedules
    // scheduled messages (Stage 2.5k): POST /api/sessions/:id/schedules, #sched-chip, /schedule, the list in #ctx-dialog
    "menu.schedules": "予約メッセージ…",
    "cmd.schedule": "メッセージを後で、または繰り返し送ります。例: in 30m check the build",
    "cmd.schedule.args": "[いつ メッセージ]",
    "sched.mark": "予約", // SHORT
    "sched.chip": "予約 {count}", // SHORT
    "sched.chipTitle": "予約メッセージが {count} 件待っています。クリックで表示・取り消し。",
    "sched.title": "予約メッセージ — {title}",
    "sched.lead": "指定した時刻に、このセッションの次のメッセージとして送ります (エージェントの作業中はキューに入ります)。ブラウザを閉じていても、サーバーが再起動しても送ります。",
    "sched.help": "時刻を先に英語で書きます: in 30m, 7:00, 7pm, tomorrow 9:00, fri 17:30, または every 2h, every day 8:00, every weekday 8:00, every mon,thu 9:00。時刻はあなたのタイムゾーンです。",
    "sched.none": "予約はありません。",
    "sched.label": "新規: 時刻、続けてメッセージ",
    "sched.placeholder": "in 30m check the build",
    "sched.add": "予約", // SHORT
    "sched.cancel": "削除", // SHORT
    "sched.cancelOne": "予約メッセージを取り消す: {text}",
    "sched.cancelled": "予約メッセージを取り消しました",
    "sched.added": "{next} に予約しました",
    "sched.addedRepeat": "{repeat} で予約しました。初回は {next}",
    "sched.whenOnce": "{next}",
    "sched.whenRepeat": "{repeat} · 次回 {next}",
    "sched.everyMinutes": "{count} 分ごと",
    "sched.everyHours": "{count} 時間ごと",
    "sched.everyDays": "{count} 日ごと",
    "sched.daily": "毎日 {at}",
    "sched.weekdays": "平日 {at}",
    "sched.weekends": "週末 {at}",
    "sched.days": "{days} {at}",
    "err.bad_schedule": "時刻、続けてメッセージを書いてください: in 30m check the build",
    "err.bad_zone": "ブラウザのタイムゾーンをサーバーが認識できません",
    "err.bad_when": "時刻を先に書いてください: in 30m, 7:00, tomorrow 9:00, fri 17:30, every 2h, every weekday 8:00",
    "err.when_too_often": "繰り返しは {min} 分より短くできません",
    "err.when_too_far": "予約できるのは 1 年先までです",
    "err.when_passed": "今日の {at} は過ぎています",
    "err.when_ambiguous": "間隔 (every 2 days) か時刻 (every day 8:00) のどちらかで繰り返してください",
    "err.schedule_text_required": "時刻の後にエージェントへのメッセージを書いてください",
    "err.too_many_schedules": "1 つのセッションの予約は最大 {max} 件です",
    "err.no_such_schedule": "その予約メッセージはありません (送信済みか取り消し済み)",
    "note.schedule_failed": "予約メッセージを送れませんでした。",
    "note.schedule_queue_full": "予約メッセージを送れませんでした: キューがいっぱいでした。",

    // ---- session-tree
    // the sidebar tree (Stage 3.6a): a lead's fold button (public/app.d/session-tree.js; {count}: the members it hides)
    "tree.collapse": "「{title}」のメンバーを折りたたむ",
    "tree.expand": "「{title}」のメンバー{count, plural, other {#人}}を展開",

    // ---- sessions
    // sidebar, session list
    "sidebar.label": "セッション",
    "sidebar.close": "サイドバーを閉じる",
    "session.new": "新しいセッション",
    "session.nameLabel": "セッション名",
    "search.placeholder": "セッションを検索",
    "sessions.label": "セッション一覧",
    "sessions.noMatch": "一致するセッションはありません",
    "sessions.noArchived": "アーカイブ済みのセッションはありません",
    "sessions.working": "作業中",
    "sessions.unread": "新しい回答",
    "group.today": "今日",
    "group.yesterday": "昨日",
    "group.week": "過去7日間",
    "group.older": "それ以前",
    "group.archived": "アーカイブ済み",
    "time.justNow": "たった今", // SHORT
    "time.yesterdayAt": "昨日 {time}",
    "menu.label": "セッションメニュー",
    "menu.rowLabel": "{title} のメニュー",
    "menu.rename": "名前を変更",
    "menu.archive": "アーカイブ", // SHORT
    "menu.unarchive": "復元", // SHORT
    "menu.delete": "削除", // SHORT
    "menu.instructions": "指示",
    "menu.compact": "コンテキストを要約",
    "menu.reset": "新しいコンテキスト",
    "session.checkFailed": "セッション #{id} の状態を確認できませんでした ({error})。再接続を試みます。",
    "archived.loadFailed": "アーカイブ済みのセッションを読み込めませんでした: {error}",
    "rename.failed": "名前を変更できませんでした: {error}",
    "rename.err.title_required": "名前を入力してください",
    "rename.err.title_too_long": "名前が長すぎます (最大 {max} 文字)",
    "rename.err.title_unscannable": "名前の秘密情報チェックを完了できませんでした",
    "archive.failed": "アーカイブできませんでした: {error}",
    "unarchive.failed": "復元できませんでした: {error}",
    "archive.done": "セッション「{title}」をアーカイブしました。",
    "archive.undo": "元に戻す", // SHORT
    "delete.title": "セッションを削除しますか？",
    "delete.confirm": "セッション「{title}」を削除しますか？一覧から消え、再び開くことはできません。(記録はサーバーのデータファイルに残ります)",
    "delete.confirmBusy": "セッション「{title}」を削除しますか？一覧から消え、再び開くことはできません。実行中の作業は停止されます。(記録はサーバーのデータファイルに残ります)",
    "delete.failed": "削除できませんでした: {error}",
    "session.deleted": "このセッションは削除されました。",

    // ---- settings
    // settings dialog (the gear in the sidebar footer)
    "settings.title": "設定",
    "settings.close": "設定を閉じる",
    "settings.tabs": "設定の項目",
    "settings.providers": "プロバイダー", // SHORT
    "settings.models": "モデル", // SHORT
    "settings.general": "一般", // SHORT
    "settings.models.lede": "新しいセッションと、デフォルトに従うセッションが使うモデルです。セッションごとに別のモデルを使うには、入力欄のモデルチップで選びます。",
    "settings.models.default": "デフォルトモデル",
    "settings.models.none": "デフォルトモデルが決まっていません",
    "settings.models.thinking": "デフォルトの推論レベル",
    "settings.models.thinkingHint": "推論に対応したモデルでのみ使われます",
    "settings.models.noThinking": "このモデルでは推論レベルを選べません",
    "settings.models.thinkingSaved": "デフォルトの推論レベルを{level}に変更しました",
    "settings.codeMode": "コードモード",
    "settings.codeMode.off": "オフ",
    "settings.codeMode.on": "オン (通常のツールと併用)",
    "settings.codeMode.only": "コードモードのみ",
    "settings.codeMode.auto": "モデルの指定に従う",
    "settings.codeMode.hint.off": "モデルは read、write、edit、bash を1つずつ呼び出します。",
    "settings.codeMode.hint.on": "モデルは、複数のツールを一度に呼び出す短い JavaScript スクリプトも書けます。ツールはこれまでどおりプロジェクトのサンドボックスで、同じ秘密値チェックを経て実行されます。",
    "settings.codeMode.hint.only": "モデルにはスクリプトツールだけが渡され、すべてのツール呼び出しがスクリプトを経由します。この方式向けに調整されたモデル (Codex 系) に最適です。このモードではモデルは画像ファイルを見られません。",
    "settings.codeMode.hint.auto": "モデルごとのヒントに従います: プロバイダーがコードモード専用と示したモデルは「コードモードのみ」、コードモードと示したモデルは「オン」、それ以外はオフ。CLIProxyAPI はすべてのモデルをコードモード専用と示します。",
    "settings.codeMode.modelHint": "このモデルのプロバイダーはコードモードのみを推奨しています",
    "settings.codeMode.modelHintOn": "このモデルのプロバイダーはコードモードを推奨しています",
    "settings.codeMode.saved": "コードモードを変更しました: {mode}",
    "settings.codeMode.error": "コードモードの設定を保存できませんでした",
    "settings.codeMode.pinned": "サーバーのオプション (--code-mode) で固定されています",
    "settings.codeMode.cacheNote": "変更は各セッションの次のメッセージから適用され、そのセッションのプロンプトキャッシュは最初からになります。",
    "settings.autoTitles": "セッションのタイトル",
    "settings.autoTitles.off": "最初のメッセージ",
    "settings.autoTitles.on": "モデルが付ける",
    "settings.autoTitles.hint": "「モデルが付ける」にすると、最初のメッセージが長いセッションでは、最初の回答のあとにそのセッションのモデルへ短いタイトル（3〜6語、メッセージの言語で）を一度だけ尋ねます。そのモデルへの小さなリクエストが一つ増えます。自分で付けたタイトルは置き換えません。",
    "settings.autoTitles.savedOn": "セッションのタイトルをモデルが付けるようにしました",
    "settings.autoTitles.savedOff": "セッションのタイトルは最初のメッセージから付けます",
    "settings.autoTitles.error": "セッションのタイトルの設定を保存できませんでした",
    "settings.general.lede": "言語、テーマ、表示、作業中の入力方法はこのブラウザーにだけ保存されます。",
    "settings.theme": "テーマ",
    "theme.light": "ライト", // SHORT
    "theme.dark": "ダーク", // SHORT
    "theme.system": "システム", // SHORT
    "settings.busyHint": "エージェントの作業中に Enter で送ったメッセージの渡し方です。入力欄の上の切り替えボタンと同じ設定です。",
    "settings.restart": "サーバーを再起動",
    "settings.restart.hint": "piayn サーバーのプロセスを再起動します。サーバーのファイルを更新したあとに使います。作成中の回答はいったん中断され、新しいプロセスで続きます。このページはサーバーが戻ると再読み込みされます。ほかのタブや端末で開いているページは手動で再読み込みしてください。",
    "settings.about": "このアプリについて",
    "about.version": "バージョン",
    "about.commit": "コミット",
    "about.bun": "Bun",
    "about.noCommit": "(git チェックアウトではありません)",
    "about.loadFailed": "バージョンを読み込めませんでした",
    "settings.restart.button": "再起動",
    "settings.restart.title": "サーバーを再起動しますか？",
    "settings.restart.confirm": "サーバーを再起動しますか？作成中の回答はいったん中断され、再起動後に続きます。",
    "settings.restart.waiting": "サーバーを再起動しています…",
    "settings.restart.timeout": "サーバーがまだ戻っていません。少ししてからページを再読み込みしてください。",
    "settings.restart.error": "再起動できませんでした: {error}",
    "pill.archived": "アーカイブ済", // SHORT
    "pill.instructions": "指示",
    "session.lastModel": "このセッションの最後のモデル: {model}",

    // ---- shell
    // "!cmd" from the composer (Stage 3.1c): the running bar, the composer hint, the command card, errors
    "shell.running": "実行中",
    "shell.runningLocal": "実行中（自分だけに表示）",
    "shell.stop": "停止", // SHORT
    "shell.stopTitle": "コマンドを停止",
    "shell.stopFailed": "コマンドを停止できませんでした: {error}",
    "shell.hintContext": "このセッションのフォルダで実行します。エージェントも出力を見ます（!! で始めるとエージェントに渡しません）",
    "shell.hintLocal": "このセッションのフォルダで実行します。出力は自分だけが見て、エージェントには渡しません",
    "shell.empty": "実行するコマンドを入力してください（例: !git status）",
    "shell.busy": "メッセージの送信が終わるまでお待ちください",
    "shell.runFailed": "コマンドを実行できませんでした: {error}",
    "shell.waitRunning": "コマンドを実行中です。終わるまで待つか、先に停止してください",
    "shell.exit": "終了コード {code}", // SHORT
    "shell.timeout": "タイムアウト", // SHORT
    "shell.stopped": "停止済み", // SHORT
    "shell.killed": "強制終了", // SHORT
    "shell.failed": "実行できず", // SHORT
    "shell.local": "エージェント対象外", // SHORT
    "shell.localTitle": "!! で実行: エージェントはこのコマンドと出力を見ません",
    "shell.noOutput": "（出力なし）",
    "shell.copy": "出力をコピー",
    "shell.truncated": "出力の末尾だけを残しました",
    "err.bad_shell": "実行するコマンドを入力してください（例: !git status）",
    "err.shell_secret": "コマンドに秘密の値が含まれています。環境変数かファイルで渡してください",
    "err.shell_running": "このセッションではすでにコマンドを実行中です。先に停止してください",
    // ---- shortcuts
    // keyboard shortcuts (Stage 2.5u): the ? list
    "keys.title": "キーボードショートカット",
    "keys.done": "閉じる", // SHORT
    "keys.general": "どこでも",
    "keys.sessions": "セッション",
    "keys.composer": "メッセージ欄",
    "keys.launcher": "セッション・プロジェクト・操作を検索",
    "keys.help": "この一覧",
    "keys.close": "開いているものを閉じる",
    "keys.jump": "サイドバーの N 番目のセッションへ",
    "keys.new": "新しいセッション",
    "keys.find": "セッション内を検索",
    "keys.send": "送信",
    "keys.newline": "改行",
    "keys.commands": "コマンド (欄の先頭で)",
    "keys.mention": "ファイルやフォルダーを参照",
    "keys.history": "空の欄で: 以前に送ったメッセージ",
    "keys.stop": "作業中のエージェントを止める",

    // ---- sign-in
    // sign-in card (inside a provider row)
    "flow.title": "{name} にサインイン",
    "flow.open_page": "サインインページを開く",
    "flow.device_code": "このコードを {uri} で入力してください",
    "flow.copy_code": "コードをコピー",
    "flow.paste_hint": "別の端末でサインインした場合は、最後のアドレスバーの URL (またはコード) をここに貼り付けてください",
    "flow.recommended": "リモート接続に推奨",
    "flow.submit": "送信",
    "flow.cancel": "キャンセル",
    "flow.close": "閉じる",
    "flow.retry": "やり直す",
    "flow.details": "詳細",
    "flow.done": "サインインしました",
    "flow.waiting": "待機中…",
    "flow.answered": "入力済み",
    "flow.secret_hint": "この値はサーバーにだけ保存され、再表示されません",

    // ---- spend
    // Spend (Stage 3.4g ledger; 3.4h adds the Settings > Spend tab, 3.4i the limits): the "spend" switch in Settings > Extensions
    "ext.spend.title": "Spend（トークン使用量）",
    "ext.spend.desc": "すべてのセッションが使ったトークンを日・モデル・セッション・プロジェクトごとに数え、モデルの価格がわかるものは定価での推定費用も示します（models.dev）。集計はこのサーバーの中だけで行います。オフにすると新しい使用量を数えず、価格の取得や付与もしません。再びオンにすると、その間の使用量をオンにした日に加えます。",
    "settings.spend": "Spend", // SHORT
    "settings.spend.lede": "セッションが使ったトークンを日・モデル・セッション・プロジェクトごとに示します。ドル額はモデルの価格がわかるものだけの定価による推定で、サブスクリプションで実際に払う額ではありません。",
    "cmd.spend": "このセッションのトークン使用量を表示、またはトークン上限を設定",
    "err.prices_off": "価格リストがオフか、このサーバーは価格を取得しません",
    "err.prices_busy": "価格リストは1分以内に更新されたばかりです。少し待ってからもう一度お試しください。",
    "err.prices_bad_body": "価格スイッチの要求を理解できませんでした",
    "cmd.spend.args": "[トークン数 | off]",
    "err.spend_session_limit": "このセッション（またはこのセッションが働くセッション）はトークン上限に達しました。⋯ > 使用量 か /spend 3m のように数を付けて上限を上げてください。",
    "err.spend_daily_limit": "今日のトークン上限に達しました。設定 > Spend で上げるか、深夜0時(サーバー時刻)までお待ちください。",
    "err.spend_bad_limit": "トークン上限は 1,000,000,000,000 以下の整数です(例: 2m、500k)",
    "err.spend_loading": "再起動の後、トークン上限をまだ読み込んでいます。少し待ってからもう一度送ってください。",
    "spend.menu": "使用量", // SHORT
    "spend.launcher": "このセッションの使用量",
    "spend.dialogTitle": "使用量", // SHORT
    "spend.close": "使用量を閉じる",
    "spend.loading": "使用量を読み込み中…",
    "spend.loadFailed": "使用量を読み込めませんでした。",
    "spend.off": "Spend はオフです。新しい使用量は数えません。数えたものはそのまま表示します。",
    "spend.offSession": "Spend はオフです。このセッションの新しい使用量は数えません。",
    "spend.openExtensions": "拡張機能を開く", // SHORT
    "spend.openTab": "すべての使用量", // SHORT
    "spend.range": "期間", // SHORT
    "spend.range.today": "今日", // SHORT
    "spend.range.week": "7日間", // SHORT
    "spend.range.month": "30日間", // SHORT
    "spend.range.all": "すべて", // SHORT
    "spend.by": "グループ", // SHORT
    "spend.by.model": "モデル", // SHORT
    "spend.by.session": "セッション", // SHORT
    "spend.by.project": "プロジェクト", // SHORT
    "spend.today": "今日（{date}）",
    "spend.dates": "{from} – {to}",
    "spend.allSince": "{date}以降",
    "spend.tokens": "トークン", // SHORT
    "spend.tokensFull": "{tokens} トークン",
    "spend.split": "入力 {input} · 出力 {output} · キャッシュ読取 {cacheRead} · キャッシュ書込 {cacheWrite}",
    "spend.estimate": "推定", // SHORT
    "spend.estimateHint": "各応答の時点の models.dev 定価で計算した推定です。サブスクリプションで実際に払う額ではありません。",
    "spend.unpriced": "+ 価格不明のトークン {tokens}（推定に含まない）",
    "spend.noEstimate": "推定なし：これらのモデルの価格は不明です。",
    "spend.partial": "価格不明のトークン {tokens} を含みません",
    "spend.before": "ほかに集計開始（{date}）より前に使ったトークン {tokens}",
    "spend.counting": "セッションの使用量をまだ読み込み中…",
    "spend.perDay": "日ごとのトークン",
    "spend.day": "{date}：トークン {tokens}",
    "spend.dayCost": "{date}：トークン {tokens} · {cost}",
    "spend.empty": "この期間の使用量はありません。",
    "spend.otherRows": "ほか {count} 件",
    "spend.unknownModel": "（不明なモデル）",
    "spend.noProject": "プロジェクトなし",
    "spend.removed": "削除済み", // SHORT
    "spend.deleted": "削除済み", // SHORT
    "spend.pip": "PiP", // SHORT
    "spend.team": "チーム", // SHORT
    "spend.notSession": "その他の会話",
    "spend.untitled": "無題のセッション",
    "spend.folded": "サブエージェント {count} 件を含む",
    "spend.openSession": "{title} を開く",
    "spend.priceFrom": "models.dev の {key} の価格で推定（一致: {how}）",
    "spend.priceCatalog": "プロバイダー自身のカタログ価格で推定",
    "spend.priceNone": "このモデルの価格が見つかりません。そのトークンは推定に含みません",
    "spend.priceUnlisted": "現在は使えないモデルです。推定は当時の価格です",
    "spend.sessionEmpty": "このセッションの使用量はまだありません。",
    "spend.ownAndSub": "このセッション {own} · サブエージェント {sub}",
    "spend.subagents": "サブエージェント", // SHORT
    "spend.moreChildren": "サブエージェントほか {count} 件",
    "spend.lifetime": "セッション開始からのすべてです（集計開始前の使用量を含む）。",
    "spend.saveFailed": "保存できませんでした。",
    "spend.prices.title": "推定価格",
    "spend.prices.lede": "このサーバーが1日に1回ほど models.dev から定価を取得します。数値だけを保持し、使用量は何も送りません。",
    "spend.prices.switchOff": "オフ", // SHORT
    "spend.prices.switchOn": "オン", // SHORT
    "spend.prices.refresh": "更新", // SHORT
    "spend.prices.updated": "更新: {when} · 価格のあるモデル {count} 件",
    "spend.prices.never": "まだ取得していません。",
    "spend.prices.failed": "前回の更新に失敗（{when}）：{reason}。以前のリストを引き続き使います。",
    "spend.prices.inactive": "Spend がオフの間は停止します。",
    "spend.prices.off": "オフ：新しい応答には推定が付きません。",
    "spend.prices.noFetch": "このサーバーは価格を取得しません（PIAYN_PRICES_URL）。",
    "spend.prices.refreshing": "更新中…",
    "spend.prices.matched": "CLIProxyAPI モデル {total} 件中 {priced} 件の価格が見つかりました",
    "spend.prices.unmatched": "価格のないモデル {count} 件",
    "spend.prices.savedOn": "推定価格をオンにしました。",
    "spend.prices.savedOff": "推定価格をオフにしました。",
    "spend.prices.refreshed": "更新しました：価格のあるモデル {count} 件",
    "spend.prices.refreshFailed": "更新できませんでした：{reason}。以前のリストを引き続き使います。",
    "spend.priceErr.redirect": "価格リストがリダイレクトを返しました",
    "spend.priceErr.http_error": "価格リストがエラーを返しました",
    "spend.priceErr.too_large": "価格リストが大きすぎます",
    "spend.priceErr.timeout": "価格リストが時間内に応答しませんでした",
    "spend.priceErr.unreachable": "価格リストに接続できません",
    "spend.priceErr.bad_json": "価格リストが JSON ではありません",
    "spend.priceErr.bad_shape": "価格リストが models.dev の形式ではありません",
    "spend.priceErr.bad_url": "価格リストのアドレスが許可されていません",
    "note.spend_session_stopped": "停止しました: このセッションはトークン上限に達しました({limit} 中 {used} トークン)。",
    "note.spend_daily_stopped": "停止しました: 今日のトークン上限に達しました({limit} 中 {used} トークン)。",
    "spend.chip": "{used} / {limit}",
    "spend.chipSession": "このセッションのトークン上限: {limit} 中 {used} トークン使用",
    "spend.chipParent": "このセッションが働くセッションのトークン上限: {limit} 中 {used} トークン使用",
    "spend.chipDaily": "今日のトークン上限(全セッション): {limit} 中 {used} トークン使用",
    "spend.chipOver": "上限に達しました。上げるまで新しいメッセージは拒否されます。",
    "spend.limit.title": "トークン上限",
    "spend.limit.lede": "このセッションが始まってから使ったトークン(サブエージェントを含む)。上限に達すると実行中の回答を止め、上げるまで新しいメッセージを拒否します。",
    "spend.limit.none": "このセッションに上限はありません。",
    "spend.limit.used": "{limit} 中 {used} トークン使用",
    "spend.limit.parent": "このセッションが働くセッションに上限があります: {limit} 中 {used} トークン使用。",
    "spend.limit.openParent": "そのセッションの使用量を開く",
    "spend.limit.daily": "今日の上限(全セッション): {limit} 中 {used} トークン使用。",
    "spend.limit.warn": "上限の80%以上を使いました。",
    "spend.limit.over": "上限に達しました。上げるまで新しいメッセージは拒否されます。",
    "spend.limit.field": "このセッションのトークン上限",
    "spend.limit.placeholder": "例: 2m、500k",
    "spend.limit.set": "設定", // SHORT
    "spend.limit.raise": "上げる", // SHORT
    "spend.limit.remove": "上限なし", // SHORT
    "spend.limit.bad": "トークン数を入力してください(例: 2m、500k)。",
    "spend.limit.saved": "トークン上限を {limit} トークンにしました。",
    "spend.limit.removed": "トークン上限をなくしました。",
    "spend.daily.title": "1日のトークン上限",
    "spend.daily.lede": "今日(サーバー時刻)全セッションが使ったトークン。上限に達すると実行中の回答を止め、深夜0時か上げるまで新しいメッセージを拒否します。",
    "spend.daily.none": "1日の上限はありません。",
    "spend.daily.used": "今日: {limit} 中 {used} トークン使用",
    "spend.daily.field": "1日のトークン上限",
    "spend.daily.saved": "1日の上限を {limit} トークンにしました。",
    "spend.daily.removed": "1日の上限をなくしました。",
    "spend.cacheReads": "上限でのキャッシュ読み取り",
    "spend.cacheReads.count": "数える", // SHORT
    "spend.cacheReads.exclude": "数えない", // SHORT
    "spend.cacheReads.hint": "キャッシュ読み取りを上限に数えるかどうか。上の合計には常に含まれます。",
    "spend.cacheReads.saved": "保存しました。",
    "spend.cmdUsage": "/spend で使用量を表示、/spend 2m でこのセッションのトークン上限を設定、/spend off でなくします。",

    // ---- subagents
    // Subagents (Stage 3.2h): a spawn's card and the reports card in the parent, the header pill, the list, a child's
    // parent line; the "subagents" switch in Settings > Extensions
    // Stage 3.4w: a delete confirmation's line (the open session's subagents are deleted with it)
    "sa.deleteChildren": "このセッションの{count, plural, other {サブエージェント # 件}}も一緒に削除されます。",
    "sa.card": "サブエージェント {name}",
    "sa.open": "開く",
    "sa.openTitle": "サブエージェントのセッションを開く",
    "sa.status.working": "作業中",
    "sa.status.idle": "待機",
    "sa.status.failed": "失敗",
    "sa.status.stopped": "停止済み",
    "sa.status.deleted": "削除済み",
    "sa.asked": "依頼: {text}",
    "sa.report": "{count, plural, other {サブエージェントの報告 # 件}}",
    "sa.reportStatus.answered": "回答",
    "sa.reportStatus.failed": "失敗",
    "sa.reportStatus.stopped": "停止",
    "sa.reportCut": "冒頭だけを表示しています。残りはサブエージェントのセッションにあります",
    "sa.chip": "{count, plural, other {サブエージェント # 件}}",
    "sa.chipWorking": "{count} 件中 {working} 件が作業中",
    "sa.chipTitle": "このセッションのサブエージェント",
    "sa.parent": "サブエージェント「{name}」· 親: {title}",
    "sa.parentGone": "サブエージェント「{name}」: これを始めたセッションは削除されました",
    "sa.list": "サブエージェント",
    "sa.listLabel": "このセッションのサブエージェント",
    "sa.close": "閉じる",
    "sa.none": "このセッションにサブエージェントはありません",
    "sa.menu": "サブエージェント",
    "sa.group": "サブエージェント",
    "err.subagents_in_worktree": "{count, plural, other {このセッションのサブエージェント・チームメンバー # 件}}がワークツリーで作業しています。先に削除してください",
    "ext.subagents.title": "サブエージェント",
    "ext.subagents.desc": "エージェントが subagent ツールで同じプロジェクトにバックグラウンドの補助セッションを始められます。回答はエージェントに戻ります。オフにするとツールが外れます（実行中のサブエージェントは報告を続けます）。",
    // Stage 3.4s: a child on another model than the session's (the chip's tooltip on its card and list row)
    "sa.modelTitle": "このセッションとは別のモデルで動きます: {model}",
    // Stage 3.4v: a read-only subagent's chip (its card, its list row, its own parent line)
    "sa.readOnly": "読み取り専用", // SHORT
    "sa.readOnlyTitle": "このサブエージェントは読み取りだけです: 書き込み・編集・その他のコマンドはブロックされ、解除できません",

    // ---- teams
    // Agent Teams (Stage 3.3g): a team member's start card, the linked-session pill and list, a member's line under the
    // header, a team message's card, the paused bar and Continue; the "teams" switch in Settings > Extensions
    // Stage 3.4w: the sidebar's team marks (a member's row, a lead's: the row link's tooltip), a lead's delete confirmation
    "team.rowMember": "チームメンバー「{name}」· リーダー: {lead}",
    "team.rowLead": "チームのリーダー · {count, plural, other {メンバー # 人}}",
    "team.deleteMembers": "リーダーのワークツリーで作業している{count, plural, other {チームメンバー # 人}}（{names}）も一緒に削除されます。",
    "team.deleteOthers": "{count, plural, other {チームメンバー # 人}}（{names}）は自分のセッションとして残りますが、リーダーがいなくなるためチームは終わります。",
    "team.card": "チームメンバー {name}",
    "team.openTitle": "チームメンバーのセッションを開く",
    "team.status.working": "作業中",
    "team.status.idle": "待機",
    "team.status.deleted": "削除済み",
    "team.chip": "{count, plural, other {チームメンバー # 人}}",
    "team.chipLinked": "{count, plural, other {リンクされたセッション # 件}}",
    "team.chipTitle": "このセッションのチームとサブエージェント",
    "team.list": "チーム",
    "team.listLinked": "リンクされたセッション",
    "team.listLabel": "このセッションにリンクされたセッション",
    "team.group": "チーム",
    "team.relay": "人なしのメッセージ {sent}/{max}",
    "team.parent": "チームメンバー「{name}」· リーダー: {title}",
    "team.parentGone": "チームメンバー「{name}」: チームのリーダーは削除されました",
    "team.peers": "ほかのメンバー",
    "team.more": "+{count}",
    "team.from": "{name} から",
    "team.fromLead": "リーダーから",
    "team.to": "宛先: {name}",
    "team.lead": "リーダー",
    "team.cut": "冒頭だけを表示しています。エクスポートにメッセージ全体があります",
    "team.paused": "チームが人なしで {max} 件のメッセージを送ったため一時停止しています。チームのいずれかのセッションに書き込むか、続行してください。",
    "team.resume": "続行",
    "team.resumeTitle": "チームが再びメッセージを送れるようにする",
    "team.resumed": "チームは再びメッセージを送れます",
    "team.resumeFailed": "チームを再開できませんでした",
    "ext.teams.title": "エージェントチーム",
    "ext.teams.desc": "エージェントが team ツールでチームメンバーを始められます。メンバーは同じプロジェクトの独立したセッションで、一覧に表示され、直接話しかけられます。リーダーとメンバーは互いにメッセージを送ります。自動では何も戻らず、人なしで 20 件送るとチームは一時停止します。オフにするとツールが外れます（チームのセッションは残ります）。",

    // ---- think-chip
    // the composer's thinking chip and its menu (Stage 3.6i)
    "tc.label": "推論レベル: {level}",
    "tc.menu": "推論レベル",

    // ---- thinking
    // /thinking's list (Stage 3.6h): what each level does, the list's head, the current level's mark
    "think.hint.off": "考えずにすぐ答えます",
    "think.hint.minimal": "ごく短く考えます",
    "think.hint.low": "軽く考えます",
    "think.hint.medium": "ほどほどに考えます",
    "think.hint.high": "深く考えます（遅くなります）",
    "think.hint.xhigh": "さらに深く考えます（さらに遅くなります）",
    "think.hint.max": "最も深く考えます（最も遅くなります）",
    "think.listHead": "推論レベル · {model}",
    "think.now": "現在",
    "think.pickModel": "推論に対応したモデルに切り替えるとレベルを選べます",
    "think.reasoningModels": "推論に対応したモデル",

    // ---- topbar
    // sidebar footer, top bar
    "status.idle": "待機中", // SHORT
    "status.working": "作業中", // SHORT
    "status.reconnecting": "再接続中…", // SHORT
    "status.compacting": "要約中…",
    "model.unset": "モデル未設定",
    "model.none": "なし",
    "settings.open": "設定",
    "logout": "ログアウト",
    "topbar.menu": "メニュー",

    // ---- viewer
    // ファイルビューア (Stage 2.4a)
    "viewer.open": "{path} を開く",
    "viewer.label": "ファイルビューア",
    "viewer.close": "閉じる", // SHORT
    "viewer.copyPath": "パスをコピー",
    "viewer.copied": "パスをコピーしました",
    "viewer.copyFailed": "コピーできませんでした",
    "viewer.up": "親フォルダ",
    "viewer.loading": "読み込み中…",
    "viewer.failed": "開けませんでした: {error}",
    "viewer.binary": "バイナリファイルのため表示できません ({size})",
    "viewer.tooLarge": "大きすぎて表示できません ({size})。必要な部分をエージェントに表示させてください",
    "viewer.emptyDir": "空のフォルダです",
    "viewer.emptyFile": "(空のファイル)",
    "viewer.items": "{count, plural, other {#件}}",
    "viewer.truncated": "{count, plural, other {最初の#件のみ表示}}",
    "viewer.maskedName": "名前に隠された秘密の値が含まれるため、ここでは開けません",
    "viewer.source": "ソース", // SHORT
    "viewer.rendered": "プレビュー", // SHORT
    "viewer.badImage": "表示できる画像 (png, jpeg, gif, webp) ではありません",
    "mention.label": "ファイルのメンション",
    "mention.loading": "ファイルを読み込み中…",
    "mention.none": "一致するファイルがありません",
    "mention.failed": "ファイル一覧を読み込めませんでした",
    "mention.truncated": "ファイルが多いため、一覧の一部だけを検索します",
    "cmd.label": "コマンド",
    "cmd.compact": "古いメッセージを要約してコンテキストを減らします",
    "cmd.compact.args": "[残す内容]",
    "cmd.reset": "新しいコンテキストで始めます。履歴は残ります",
    "cmd.reset.args": "[引き継ぎメモ]",
    "cmd.instructions": "このセッションの指示を表示・変更します",
    "cmd.model": "このセッションのモデルを切り替えます",
    "cmd.model.args": "[名前 | default]",
    "cmd.thinking": "思考レベルを変えます",
    "cmd.thinking.args": "[レベル]",
    "cmd.stop": "実行中の作業を止めます",
    "cmd.changes": "コミットされていない変更をファイルごとに確認します",
    "cmd.export": "会話を Markdown でダウンロードします",
    "cmd.help": "コマンドの一覧を表示します",
    "cmd.needSession": "/{name} はセッションを開いてから使えます",
    "cmd.failed": "/{name} に失敗しました: {error}",
    "cmd.noModel": "「{query}」に一致するモデルがありません",
    "cmd.modelSet": "モデル: {model}",
    "cmd.modelFollow": "デフォルトのモデルに従います",
    "cmd.modelPinned": "モデルが固定されているため変更できません",
    "cmd.noThinking": "{model} は思考レベルを選べません",
    "cmd.badLevel": "思考レベルは {levels} のいずれかです",
    "cmd.thinkingSet": "思考レベル: {level}",
    "cmd.notWorking": "止める作業はありません",
    "cmd.busy": "実行中の処理が終わってから /{name} をもう一度実行してください",
    "cmd.kindTemplate": "テンプレート",
    "cmd.kindSkill": "スキル",
    "cmd.skillArgs": "[やること]",
    "cmd.expandedTemplate": "テンプレート /{name}",
    "cmd.expandedSkill": "スキル {name}",
    "err.outside_project": "プロジェクト外のパスです",
    "err.no_such_file": "そのファイルやフォルダはありません",

    // ---- webhooks
    // Settings > Webhooks (Stage 3.2g): addresses other services post to, each post a message to one session
    // (GET / POST / DELETE /api/webhooks); the "webhooks" switch in Settings > Extensions
    "settings.webhooks": "Webhook", // SHORT
    "settings.webhooks.lede": "ほかのサービス(GitHub、デプロイ、監視)が送る先のアドレスです。届いた内容は指示と一緒に選んだセッションへのメッセージになり、データとして示されます。",
    "hook.off": "設定 > 拡張で Webhook がオフです。オンにするまで、どのアドレスも 404 を返します。Webhook は先に作っておけます。",
    "hook.addTitle": "新しい Webhook",
    "hook.name": "名前",
    "hook.namePlaceholder": "例: GitHub のプッシュ",
    "hook.target": "セッション",
    "hook.kind": "種類",
    "hook.kindGithub": "GitHub(署名付き)",
    "hook.kindGeneric": "汎用(アドレスにシークレット)",
    "hook.instructions": "指示",
    "hook.instructionsPlaceholder": "例: CI が失敗していたら原因を調べて教えて",
    "hook.addHint": "空なら、何が起きたかを一行で伝える標準の指示になります。このサーバー自身のアドレスにしか届きません(公開アドレスは作りません)。",
    "hook.add": "作成", // SHORT
    "hook.added": "作成しました。アドレスは今回だけ表示されます。",
    "hook.noSessions": "セッションがありません",
    "hook.none": "Webhook はまだありません。",
    "hook.loading": "読み込み中…",
    "hook.loadFailed": "Webhook を読み込めませんでした。",
    "hook.saveFailed": "保存できませんでした。もう一度お試しください。",
    "hook.session": "セッション: {title}",
    "hook.sessionGone": "セッションがなくなりました",
    "hook.posts": "{count} 件受信、最後 {when}",
    "hook.noPosts": "まだ受信なし",
    "hook.madeTitle": "今コピーしてください",
    "hook.madeHint": "再表示はされません。なくしたらシークレットを作り直してください。",
    "hook.url": "アドレス",
    "hook.secret": "シークレット",
    "hook.githubHint": "GitHub リポジトリの Settings > Webhooks > Add webhook で、Payload URL にアドレス、Secret にシークレットを入れてください。Content type は application/json がおすすめです。",
    "hook.copy": "コピー", // SHORT
    "hook.copied": "コピーしました。",
    "hook.copyFailed": "コピーできませんでした。ボックスから直接コピーしてください。",
    "hook.done": "完了", // SHORT
    "hook.rotate": "シークレット再作成", // SHORT
    "hook.rotateTitle": "シークレットを作り直しますか?",
    "hook.rotateBody": "{name}: 今のシークレット(と汎用 Webhook のアドレス)はすぐに使えなくなります。サービスに新しい値を入れてください。",
    "hook.rotated": "新しいシークレットを作りました。今回だけ表示されます。",
    "hook.delete": "削除", // SHORT
    "hook.deleteTitle": "この Webhook を削除しますか?",
    "hook.deleted": "削除しました。",
    "hook.cancel": "キャンセル", // SHORT
    // Stage 3.4x: a hook edited in its card (POST /api/webhooks/<id>)
    "hook.edit": "編集", // SHORT
    "hook.editTitle": "{name} を編集",
    "hook.editHint": "アドレスとシークレットは変わりません。変えるにはシークレットを再作成してください。",
    "hook.save": "保存", // SHORT
    "hook.saved": "保存しました。",
    "hook.chooseSession": "セッションを選んでください",
    // Stage 3.4y: a GitHub hook's event filter (events in a create and an edit) and its ignored count
    "hook.events": "イベント(GitHub)",
    "hook.eventsPlaceholder": "例: push, pull_request.opened, workflow_run.completed",
    "hook.eventsHint": "空なら GitHub が送るすべてのイベントを受け取ります。.action を付けるとその動作だけを受け取ります(pull_request.opened)。ほかのイベントには 200 を返し、セッションには送りません。GitHub 側でもイベントを選んでください。",
    "hook.eventsAll": "すべてのイベント",
    "hook.eventsOnly": "{list} のみ",
    "hook.ignored": "{count} 件無視",
    "ext.webhooks.title": "Webhook",
    "ext.webhooks.desc": "設定 > Webhook で作ったアドレスにほかのサービスが送った内容を、セッションへのメッセージにします。オフなら、どのアドレスも 404 を返します。",
    "err.bad_webhook": "Webhook の内容が正しくありません。",
    "err.bad_webhook_name": "Webhook の名前を入力してください({max} 文字まで)。",
    "err.webhook_too_long": "指示は {max} 文字までです。",
    "err.no_such_webhook": "その Webhook はもうありません。",
    "err.too_many_webhooks": "Webhook は {max} 個までです。先に一つ削除してください。",
    "err.webhook_no_session": "そのセッションはもうありません。",
    "err.bad_webhook_events": "イベントは push や issues.opened のような GitHub のイベント名で、{max} 個までです。ping だけではフィルターになりません(常に応答します)。汎用 Webhook には指定できません。",

    // ---- worktrees
    // per-session git worktrees (Stage 2.3b): the project menu's option, the header pill, Remove worktree, notes, errors
    "menu.removeWorktree": "ワークツリーを削除", // SHORT
    "worktree.option": "専用の git ワークツリー",
    "worktree.optionHint": "新しいセッションごとに専用の git ワークツリーとブランチを作り、複数のセッションが互いに上書きせず並行して作業できます",
    "worktree.pillTitle": "専用の git ワークツリーで作業中 · ブランチ {branch}",
    "worktree.branchTitle": "git ブランチ {branch}",
    "worktree.detachedTitle": "デタッチされた HEAD · コミット {sha}（ブランチなし）",
    "worktree.removeTitle": "ワークツリーを削除しますか？",
    "worktree.removeYes": "削除", // SHORT
    "worktree.removeConfirm": "「{title}」のワークツリーのフォルダと、その中のコミットしていない変更が消えます。ブランチ {branch} とそのコミットは残ります。",
    "worktree.removed": "ワークツリーを削除しました。ブランチ {branch} は残っています",
    "worktree.removeFailed": "ワークツリーを削除できませんでした: {error}",
    "worktree.fallback": "{error}。代わりにプロジェクトフォルダーで通常のセッションを開始しました。",
    "worktree.skipped": "{count, plural, other {新しいファイル # 件}}は大きすぎるため、ワークツリーにコピーしませんでした",
    "note.worktree_created": "ブランチ {branch} の専用 git ワークツリーで作業します。",
    "note.worktree_created_skipped": "ブランチ {branch} の専用 git ワークツリーで作業します。{count, plural, other {新しいファイル # 件}}は大きすぎるためコピーしませんでした。",
    "note.worktree_removed": "ワークツリーを削除しました。ブランチ {branch} は残り、セッションは再びプロジェクトフォルダで作業します。",
    "err.worktree_unavailable": "このプロジェクトにはワークツリーを作れません: {reason}",
    "err.worktree_failed": "ワークツリーを作成できませんでした",
    "err.worktree_remove_failed": "ワークツリーを削除できませんでした",
    "err.no_worktree": "このセッションにはワークツリーがありません",
    "err.session_busy": "セッションが作業中です。先に停止してください",
    "err.bad_worktree": "ワークツリーの指定が正しくありません",
    "deny.not_git": "git リポジトリではありません",
    "deny.not_toplevel": "git リポジトリの最上位フォルダではありません",
    "deny.not_main": ".git がフォルダではありません（別のリポジトリのワークツリーかサブモジュール）",
    "deny.no_commits": "リポジトリにまだコミットがありません",
  };
})(typeof window !== "undefined" ? window : globalThis);
