// piayn UI dictionary: zh-CN (Simplified Chinese).
// Same keys as ko.js (the source; its header documents the format: {name} placeholders, ICU-lite plurals
// {count, plural, other {# x}} (Chinese only needs "other"), plain text only, SHORT keys). Keep every key and placeholder,
// in the same "// ---- <feature>" sections as ko.js (same order, same keys in each).
// Terms: "token" (LLM unit) is kept in English on purpose, as Chinese LLM tools commonly do; "image" is always 图片.
"use strict";
(function (root) {
  (root.PiaynLocales = root.PiaynLocales || {})["zh-CN"] = {
    // ---- appearance
    // appearance (Stage 2.5u): settings > Appearance (text size, width, density)
    "settings.appearance": "外观",
    "appearance.font": "文字大小",
    "appearance.fontS": "小", // SHORT
    "appearance.fontM": "中", // SHORT
    "appearance.fontL": "大", // SHORT
    "appearance.width": "内容宽度",
    "appearance.widthNormal": "标准", // SHORT
    "appearance.widthWide": "较宽", // SHORT
    "appearance.widthFull": "全宽", // SHORT
    "appearance.density": "密度",
    "appearance.densityComfortable": "宽松", // SHORT
    "appearance.densityCompact": "紧凑", // SHORT

    // ---- attachments
    "att.label": "附加文件",
    "att.title": "附加文件（也可粘贴或拖放）",
    "att.titleNoVision": "附加文件（此模型无法查看图片，只会发送路径）",
    "att.reading": "准备中…",
    "att.uploading": "上传中 {percent}%",
    "att.retry": "重试",
    "att.retryLabel": "重试：{name}",
    "att.remove": "移除附件（文件仍保留在工作目录中）",
    "att.removeLabel": "移除附件：{name}",
    "att.noProvider": "尚未设置提供商，无法添加附件",
    "att.sessionFailed": "无法创建会话：{error}",
    "att.loginRequired": "需要登录",
    "att.notSent": "{name} · 图片未发送给模型",
    "upload.err.too_large": "文件过大（最大 10MB）",
    "upload.err.secret": "包含服务器密钥，已被拒绝",
    "upload.err.unscannable": "无法完成密钥扫描，已被拒绝",
    "upload.err.too_many": "此会话的附件过多（最多 200 个）",
    "upload.err.too_many_attachments": "每条消息最多可附加 10 个文件",
    "upload.err.busy": "上传请求过多，请稍后再试",
    "upload.err.not_found": "找不到附件（已被删除或更改）",
    "upload.err.not_plain": "uploads 文件夹不是普通文件夹",
    "upload.err.bad_data": "无法读取文件",
    "upload.err.bad_attachment": "附件信息无效",
    "upload.err.exists": "同名文件过多",
    "upload.err.network": "网络错误，上传失败",
    "upload.err.fs": "无法在服务器上保存文件（请查看服务器日志）",
    "upload.failed": "上传失败（{detail}）",
    "error.unknown": "未知错误",

    // ---- branches
    // branch picker (Stage 3.1e): the header's branch pill opens it; switches the session's folder or makes a branch
    "branch.menu": "切换分支…",
    "branch.title": "分支",
    "branch.placeholder": "筛选，或输入新分支名",
    "branch.list": "分支",
    "branch.current": "当前",
    "branch.create": "从 {from} 创建分支 {name}",
    "branch.inRoot": "已在项目文件夹中检出",
    "branch.inSession": "在会话 {id} 的 worktree 中使用",
    "branch.inSessionAny": "在某个会话的 worktree 中使用",
    "branch.inOther": "已在另一个 worktree 中检出",
    "branch.masked": "已隐藏：名称中含有密钥",
    "branch.shared": "此会话在项目文件夹中工作：切换会同时改变其他 {count} 个会话的文件夹，并通知它们。",
    "branch.sharedNone": "此会话直接在项目文件夹中工作：切换会改变其中的文件。",
    "branch.ownWorktree": "此会话有自己的 worktree：只有它会切换。",
    "branch.sharedWorktree": "此 worktree 与其他 {count} 个会话（其所属会话和子代理）共用：切换会同时改变它们的文件夹，并通知它们。",
    "branch.dirty": "有 {count} 个文件有未提交的更改：请先提交或撤销再切换（新分支会保留它们）。",
    "branch.loading": "正在加载分支…",
    "branch.empty": "没有匹配的分支",
    "branch.more": "还有 {count} 个未显示：输入以筛选",
    "branch.busy": "会话正在工作：请等它完成后再切换，或先停止它。",
    "branch.switched": "已切换到 {branch}",
    "branch.created": "已创建 {branch} 并切换过去",
    "branch.failed": "无法切换：{error}",
    "branch.loadFailed": "无法列出分支：{error}",
    "branch.close": "关闭",
    // Stage 3.2c: the current branch's upstream line, the /branch slash command
    "branch.trackEven": "跟踪 {upstream}：已同步",
    "branch.trackAhead": "跟踪 {upstream}：领先 {ahead} 个提交",
    "branch.trackBehind": "跟踪 {upstream}：落后 {behind} 个提交",
    "branch.trackBoth": "跟踪 {upstream}：领先 {ahead} 个，落后 {behind} 个提交",
    "branch.trackHint": "基于上次 fetch 的远程状态（piayn 不会 fetch）",
    "branch.cmdUsage": "/branch 后面请写分支名，或 -c 加新名称",
    "branch.cmdUnavailable": "此会话的文件夹没有可切换的 git 分支",
    "branch.cmdSame": "已经在 {branch} 分支上",
    "branch.cmdNoSuch": "没有分支 {name}。要创建请用 /branch -c {name}",
    "cmd.branch": "打开分支选择器，或写名称切换到该分支（-c：新建）",
    "cmd.branch.args": "[名称 | -c 新名称]",
    "note.branch_switched": "已将分支从 {from} 切换到 {to}。",
    "note.branch_created": "已从 {from} 创建分支 {to} 并切换过去。",
    "note.branch_switched_by": "会话 {session} 将此文件夹从 {from} 切换到了 {to}。",
    "err.branch_unavailable": "此会话的文件夹不是 git 仓库的顶层",
    "err.bad_branch": "不是有效的分支名",
    "err.no_such_branch": "该分支已不存在",
    "err.branch_exists": "已有同名分支",
    "err.branch_in_use": "该分支已在另一个 worktree 中检出",
    "err.uncommitted_changes": "有 {count} 个文件有未提交的更改：请先提交或撤销",
    "err.sessions_busy": "在此文件夹中工作的另一个会话正在工作（{busy} 个）：请先停止它",

    // ---- changes
    // the Changes view (Stage 2.5a): GET /api/sessions/:id/changes*, POST /changes/revert
    "changes.open": "更改", // SHORT
    "changes.openCount": "{count, plural, other {更改: # 个已更改的文件}}",
    "changes.title": "更改",
    "changes.close": "关闭", // SHORT
    "changes.refresh": "刷新",
    "changes.back": "返回列表",
    "changes.filter": "显示",
    "changes.all": "全部", // SHORT
    "changes.piOnly": "仅 π", // SHORT
    "changes.piOnlyTitle": "仅显示本会话中代理写入或编辑的文件",
    "changes.loading": "正在加载…",
    "changes.failed": "无法加载更改: {error}",
    "changes.count": "{count, plural, =0 {没有未提交的更改} other {# 处未提交的更改}}",
    "changes.countPi": "{count, plural, =0 {代理没有编辑文件} other {代理编辑的 # 个文件}}",
    "changes.none": "没有未提交的更改",
    "changes.nonePi": "代理在本会话中没有编辑任何文件",
    "changes.notGit": "不是 git 仓库: 只列出代理编辑的文件",
    "changes.noCommits": "还没有提交: 所有文件都是新的",
    "changes.more": "{count, plural, other {另有 # 个已更改的文件未列出}}",
    "changes.byPi": "本会话中由代理编辑",
    "changes.noChange": "没有未提交的更改",
    "changes.masked": "路径中含有隐藏的密钥值，无法在此打开",
    "changes.otherSession": "打开此会话后才能查看该文件",
    "changes.status.M": "已修改",
    "changes.status.A": "已添加",
    "changes.status.D": "已删除",
    "changes.status.R": "已重命名",
    "changes.status.new": "新文件 (未跟踪)",
    "changes.renamedFrom": "来自 {path}",
    "changes.diffFailed": "无法加载 diff: {error}",
    "changes.binary": "二进制文件: 没有文本 diff",
    "changes.noDiff": "没有文本更改",
    "changes.truncated": "diff 太长: 只显示开头部分",
    "changes.openFile": "打开文件", // SHORT
    "changes.revert": "还原", // SHORT
    "changes.revertTitle": "还原 {path}?",
    "changes.revertBody": "将撤销未提交的更改: 文件恢复为最后一次提交时的状态。",
    "changes.revertBodyNew": "这是最后一次提交之后新建的文件: 文件将被删除。",
    "changes.revertNote": "会在对话记录中用备注告知代理。此操作无法撤销。",
    "changes.revertYes": "还原", // SHORT
    "changes.revertCancel": "取消", // SHORT
    "changes.reverted": "已还原 {path}",
    "changes.revertedDeleted": "已还原 {path}: 新文件已删除",
    "changes.revertFailed": "无法还原: {error}",
    "note.file_reverted": "已将 {path} 还原为最后一次提交时的状态。",
    "note.file_reverted_deleted": "已还原 {path}: 它是最后一次提交之后新建的，已删除。",
    "err.no_such_change": "该文件已没有未提交的更改",
    "err.not_revertible": "此文件无法在此还原 ({reason}): 请使用 git",
    "err.git_failed": "git 失败，请重试",
    "deny.renamed": "文件已重命名",
    "deny.conflict": "存在合并冲突",
    "deny.folder": "这是嵌套的仓库",

    // ---- chat
    // chat log
    "chat.thinking": "思考中…",
    "live.working": "工作中…",
    "live.retrying": "正在重试",
    "live.retryingCompaction": "正在重试总结",
    "live.compacting": "正在压缩上下文…",
    "live.retryIn": "· {seconds} 秒后",
    "live.retryTitle": "第 {attempt} 次尝试，上次错误：{error}",
    "queue.metaSteer": "等待插入",
    "queue.metaFollowUp": "排队中",
    "queue.metaOther": "等待中",
    "queue.withdraw": "撤回发送",
    "queue.alreadySent": "消息已发送给智能体，无法撤回",
    "queue.withdrawFailed": "撤回失败：{error}",
    "code.copy": "复制", // SHORT
    "code.copyLabel": "复制代码",
    "code.copied": "已复制", // SHORT
    "menu.export": "导出为 Markdown", // SHORT
    "export.failed": "无法导出：{error}",
    "answer.copy": "复制回答",
    "answer.speedTps": "{tps} tok/s",
    "answer.speedTtft": "首 token {time}",
    "answer.speedTitleTps": "每秒 {tps} 个 token",
    "answer.speedTitleTtft": "首个 token 用时 {time}",
    "answer.speedTitleOutput": "{count, plural, other {输出 # 个 token}}",
    "thinking.label": "思考", // SHORT
    "thinking.live": "思考中…", // SHORT
    "log.jumpLatest": "跳到最新消息",
    "log.jumpLatestShort": "最新", // SHORT
    "log.loadEarlier": "加载更早的消息",
    "log.loadingEarlier": "加载中…",
    "log.loadEarlierFailed": "无法加载更早的消息：{error}",
    "settings.thinking": "思考过程",
    "settings.thinkingHint": "是否在对话中显示模型的思考过程。回答开始后会折叠。",
    "settings.thinkingShow": "显示", // SHORT
    "settings.thinkingHide": "隐藏", // SHORT
    "code.copyFailed": "复制失败", // SHORT
    "code.fold": "折叠", // SHORT
    "code.expand": "{count, plural, other {显示全部 # 行}}",
    "tool.verb.bash": "执行", // SHORT
    "tool.verb.read": "读取", // SHORT
    "tool.verb.write": "写入", // SHORT
    "tool.verb.edit": "修改", // SHORT
    "tool.verb.generic": "工具", // SHORT
    "tool.badge.error": "失败", // SHORT
    "tool.badge.interrupted": "已中断", // SHORT
    "tool.badge.aborted": "已停止", // SHORT
    "tool.newFile": "新文件内容",
    "tool.editN": "改动 {n}/{total}",
    "tool.running": "（执行中…）",
    "tool.noOutput": "（无输出）",
    "tool.verb.codemode": "脚本", // SHORT
    "tool.calls": "{count, plural, other {# 次工具调用}}",
    "tool.callsLabel": "脚本发起的工具调用 ({n})",
    "tool.callsDropped": "{count, plural, other {另有 # 次调用未显示}}",
    "tool.call.cancelled": "已取消", // SHORT
    "tool.call.running": "运行中", // SHORT
    "tool.call.pending": "等待中", // SHORT
    "tool.call.ok": "完成", // SHORT
    "tool.script": "脚本",
    "tool.output": "输出",
    "tool.showFull": "显示完整输出",
    "tool.showFullFailed": "无法加载完整输出：{error}",
    "tool.fullCut": "（仅显示前 1 MB）",
    "tool.callCut": "（仅显示最后 2,000 个字符）",
    "tool.image": "图片 {n}",
    "tool.imageFailed": "无法显示图片 {n}",
    "tool.images": "{count, plural, other {# 张图片}}", // SHORT
    "toolGroup.read": "{count, plural, other {读取 # 个文件}}",
    "toolGroup.edit": "{count, plural, other {编辑 # 个文件}}",
    "toolGroup.write": "{count, plural, other {写入 # 个文件}}",
    "toolGroup.bash": "{count, plural, other {运行 # 条命令}}",
    "toolGroup.codemode": "{count, plural, other {运行 # 个脚本}}",
    "toolGroup.other": "{count, plural, other {使用 {name} # 次}}",
    "toolGroup.sep": "，",
    "toolGroup.failed": "{count} 个失败", // SHORT
    "toolGroup.interrupted": "{count} 个已中断", // SHORT
    "diff.label": "改动内容",
    "diff.more": "… {count, plural, other {还有 # 行}}",

    // ---- cliproxy
    // settings > providers: the CLIProxyAPI card
    "pv.lede": "填写 CLIProxyAPI 地址和 API 密钥后，即可加载所有可用模型。",
    "pv.urlLabel": "CLIProxyAPI 地址",
    "pv.urlHint": "可以不带 /v1",
    "pv.keyLabel": "API 密钥",
    "pv.keyPlaceholder": "API 密钥",
    "pv.keyPlaceholderStored": "正在使用已保存的密钥",
    "pv.keyHintEnv": "正在从环境变量 {name} 读取",
    "pv.keyHintStored": "密钥已保存 · 仅在更换时输入新密钥",
    "pv.keyHintNew": "CLIProxyAPI 的 API 密钥",
    "pv.load": "加载模型",
    "pv.reload": "重新加载",
    "pv.loading": "加载中…",
    "pv.loadingMeta": "正在从 CLIProxyAPI 获取模型列表…（最长 15 秒）",
    "pv.start": "开始对话",
    "pv.modelTitle": "默认模型",
    "pv.modelHint": "从下一条消息起应用于所有会话。",
    "pv.searchPlaceholder": "搜索模型（名称、ID、提供商）",
    "pv.searchLabel": "搜索模型",
    "pv.help.summary": "密钥保存在哪里？",
    "pv.help.p1": "密钥只保存在此服务器的 {path} 文件中（权限 600），不会再发送回浏览器。仅在获取模型列表和对话时发送到你填写的 CLIProxyAPI 地址，且不会跟随重定向。",
    "pv.help.p2": "使用 --auth off（默认）时，任何允许访问的设备（本机、Tailscale）上的人都能更改此设置。但无法读取已保存的密钥，更改地址时也必须重新输入密钥。",
    "pv.notFetched": "尚未加载模型",
    "pv.count": "{count, plural, other {# 个模型}}",
    "pv.fetchedJustNow": "刚刚加载",
    "pv.fetchedAgo": "{time} 加载",
    "pv.fetchedYesterday": "昨天 {time} 加载",
    "pv.usingLastGood": "仍在使用上次成功加载的列表",
    "pv.refreshDirty": "要使用更改后的地址或密钥，请点击“加载模型”",
    "pv.refreshTitle": "用已保存的地址和密钥重新获取列表",
    "pv.configUnusable": "设置无法使用：{error}",
    "pv.legacyExternal": "正在使用 PIAYN_MODELS_JSON 指定的 models.json，此处只能查看。",
    "pv.legacyHand": "当前使用的是手动编写的 models.json。在此保存后将改为由 piayn 管理的设置（原文件保留为 .bak）。",
    "pv.legacyHandEnv": "当前使用的是手动编写的 models.json（密钥：环境变量 {name}）。在此保存后将改为由 piayn 管理的设置（原文件保留为 .bak）。",
    "pv.savedMissing": "已保存的模型 {saved} 不在新列表中，正在使用 {current}。",
    "pv.lockFlag": "已通过 --model 参数固定为 {model}。如需更改，请去掉该参数后重启服务器",
    "pv.lockEnv": "已通过环境变量 PIAYN_MODEL 固定为 {model}。如需更改，请去掉该变量后重启服务器",
    "pv.emptyList": "填写地址和密钥后点击“加载模型”，模型会显示在这里。",
    "pv.noMatch": "没有与“{query}”匹配的模型",
    "pv.loaded": "{count, plural, other {已加载 # 个模型}}。默认模型：{model}",
    "pv.changes": "新增 {added} 个，移除 {removed} 个",
    "pv.noChanges": "没有变化",
    "pv.hiddenConfirm": "{model} 不是聊天模型（图片、语音或视频），所有会话的下一条消息都可能失败。仍要设为默认模型吗？",
    "pv.hiddenTitle": "不是聊天模型",
    "pv.hiddenYes": "设为默认", // SHORT
    "pv.modelChanged": "默认模型已更改为 {model}，从下一条消息起生效。",
    "pv.hiddenWarn": "非聊天模型，对话可能失败",
    "pv.tag.vision": "图片", // SHORT
    "pv.tag.reasoning": "推理", // SHORT
    "pv.tag.hidden": "非聊天", // SHORT
    "model.tag.codeMode": "代码", // SHORT
    "pv.group.other": "其他",
    "pv.group.hidden": "非聊天模型",
    "pv.group.hiddenFull": "非聊天模型（图片、语音、视频）",
    "pv.group.label": "{label} · {count, plural, other {# 个}}",
    "pv.warn.short_key": "密钥短于 {min} 个字符，不会在输出和日志中被遮盖",
    "pv.warn.thinking_unused": "此模型不使用推理设置（--thinking {level}）",
    "pv.err.invalid_url": "地址无效，请输入以 http:// 或 https:// 开头的地址",
    "pv.err.key_required": "请输入 API 密钥",
    "pv.err.key_required_base": "更改地址后需要重新输入 API 密钥",
    "pv.err.bad_key": "API 密钥必须由不含空格的字母、数字和符号组成（最多 512 个字符）",
    "pv.err.unreachable": "无法连接到 CLIProxyAPI，请检查地址以及服务器是否在运行",
    "pv.err.timeout": "{seconds} 秒内无响应，已取消",
    "pv.err.unauthorized": "API 密钥被拒绝，请检查密钥",
    "pv.err.redirect": "该地址会重定向到其他位置，请直接输入最终地址（密钥不会发送到重定向目标）",
    "pv.err.http_error": "CLIProxyAPI 返回了错误",
    "pv.err.http_error_status": "CLIProxyAPI 返回了错误（HTTP {status}）",
    "pv.err.too_large": "模型列表响应过大，未予接收",
    "pv.err.bad_json": "响应不是 JSON，请确认地址指向 CLIProxyAPI",
    "pv.err.bad_shape": "无法识别的模型列表格式",
    "pv.err.empty": "没有任何模型",
    "pv.err.busy": "正在加载中",
    "pv.err.unconfigured": "请先保存地址和 API 密钥",
    "pv.err.managed_externally": "正在使用 PIAYN_MODELS_JSON 指定的 models.json，无法在此更改",
    "pv.err.model_pinned": "模型已通过 --model / PIAYN_MODEL 固定",
    "pv.err.model_pinned_to": "模型已通过 --model / PIAYN_MODEL 固定为 {model}",
    "pv.err.unknown_model": "该模型不在列表中，请重新加载列表",
    "pv.err.fs": "无法保存设置（请查看服务器日志）",
    "pv.err.network": "无法连接到 piayn 服务器",
    "pv.err.generic": "无法加载模型列表（{code}）",

    // ---- composer
    "composer.placeholder": "输入消息",
    "composer.label": "消息",
    "composer.attachments": "附件",
    "composer.hint": "Enter 发送 · Shift+Enter 换行",
    "composer.busySteer": "运行中 · 发送后将在下一步生效",
    "composer.busyFollowUp": "运行中 · 发送后将在完成后执行",
    "composer.pasteHint": "粘贴的长文本会以全文替换 [Pasted #…] 占位符后发送",
    "composer.pasteNotKept": "浏览器空间不足，粘贴的文本在刷新后会丢失",
    "chat.showMore": "展开",
    "chat.showLess": "收起",
    "send": "发送",
    "send.waitUpload": "上传完成后才能发送",
    "send.fixFailed": "请移除或重试失败的附件",
    "send.noProvider": "尚未设置提供商，无法发送",
    "send.kept": "{message}（已输入的内容会保留）",
    "send.failed": "发送失败：{error}（已输入的内容和附件会保留）",
    "send.imagesSkipped": "此模型不支持图片，只发送了文件路径",
    "send.modelUnavailable": "CLIProxyAPI 不提供所选模型（{model}）",
    "send.blockReason": "请先设置提供商",
    "send.err.message_too_large": "消息过长，请分段发送",
    "send.err.text_required": "没有可发送的内容",
    "send.err.bad_json_body": "服务器无法读取请求",
    "send.err.input_unscannable": "消息过大，无法完成密钥检查，请分段发送",
    "send.err.queue_full": "队列已满（最多 {max} 条），请等待或撤回部分消息",

    // ---- empty
    // empty state
    "empty.title": "要做点什么？",
    "empty.noModel": "尚未设置模型",
    "empty.setupCta": "设置提供商",
    "chip.summarize": "总结一下这个仓库的结构",
    "chip.fixTests": "找出失败的测试并修复",
    "chip.readmeInstall": "在 README 中添加安装说明",
    "chip.reviewCommits": "审查最近提交的改动",

    // ---- extensions
    // Settings > Extensions (Stage 3.1a): on/off switches of optional features (GET / POST /api/extensions); a switch's
    // texts are ext.<id>.title / ext.<id>.desc
    "settings.extensions": "扩展", // SHORT
    "settings.extensions.lede": "开启或关闭可选功能。更改从每个会话的下一条消息起生效。",
    "ext.on": "开启", // SHORT
    "ext.off": "关闭", // SHORT
    "ext.stateOn": "开启",
    "ext.stateOff": "关闭",
    "ext.note.default": "默认：{state}",
    "ext.note.changed": "已更改（默认：{state}）",
    "ext.loading": "正在加载…",
    "ext.loadFailed": "无法加载扩展列表。",
    "ext.none": "没有可开关的扩展。",
    "ext.saveFailed": "无法保存，请重试。",
    "ext.savedOn": "{name}：已开启。从每个会话的下一条消息起生效。",
    "ext.savedOff": "{name}：已关闭。从每个会话的下一条消息起生效。",
    "ext.context-files.title": "项目上下文文件（AGENTS.md / CLAUDE.md）",
    "ext.context-files.desc": "将会话文件夹到项目根目录之间的 AGENTS.md / CLAUDE.md 文件加入系统提示词。",
    "err.unknown_extension": "没有这个扩展。",
    "err.bad_extension": "扩展设置请求无效。",

    // ---- files
    // the Files tile (Stage 3.1d): tree, Go to file, Alt+E
    "files.open": "文件", // SHORT
    "files.title": "文件",
    "files.goTo": "转到文件",
    "files.showHidden": "隐藏项", // SHORT
    "files.fold": "折叠所有文件夹",
    "files.refresh": "刷新",
    "files.close": "关闭", // SHORT
    "files.matches": "匹配的文件",
    "files.loading": "正在加载…",
    "files.empty": "空文件夹",
    "files.more": "仅列出前 {count} 项",
    "files.failed": "无法读取文件夹:{error}",
    "files.listing": "正在列出文件…",
    "files.listFailed": "无法获取文件列表",
    "files.found": "{count} 个匹配",
    "files.noMatch": "没有匹配的文件",
    "files.hidden": "{count} 个隐藏项(打开“隐藏项”查看)",
    "files.hiddenGit": "{count} 个隐藏或被 git 忽略的项(打开“隐藏项”查看)",
    "files.dirChanged": "包含已更改的文件",
    "files.deleted": "{count} 个已删除的文件",
    "files.deletedOpen": "在“更改”中查看",
    "files.marksMore": "另有 {count} 个更改未标记",
    "keys.files": "打开或关闭文件树",
    "err.not_a_folder": "不是文件夹",

    // ---- find
    // 会话内查找 (Stage 2.5i): #find, Ctrl+F / ⌘F, 会话菜单, GET /api/sessions/:id/search
    "find.open": "在会话中查找",
    "find.label": "在此会话中查找",
    "find.placeholder": "在消息、命令、文件中查找…",
    "find.prev": "上一个匹配 (Enter)",
    "find.next": "下一个匹配 (Shift+Enter)",
    "find.close": "关闭查找 (Esc)",
    "find.searching": "正在查找…", // SHORT
    "find.none": "无匹配", // SHORT
    "find.count": "{index}/{total}", // SHORT
    "find.total": "{count, plural, other {# 个匹配}}", // SHORT
    "find.newest": "可在最新的 {count} 个之间跳转",
    "find.failed": "无法查找：{error}",
    "find.badQuery": "请输入 1 到 {max} 个字符进行查找",
    "find.notShown": "不在已加载的历史中", // SHORT
    "find.you": "你",
    "find.pi": "π",
    "find.thinking": "思考",
    "find.note": "提示",
    "find.tool": "工具",

    // ---- fork
    // 分叉（Stage 2.3e）：从某条回答分出的新会话及其来源
    "fork.action": "分叉", // SHORT
    "fork.menu": "从这条回答分叉",
    "fork.here": "从这里分叉",
    "fork.worktree": "独立的 git 工作树",
    "fork.worktreeHint": "分叉会获得自己的 git 工作树和分支，从此会话的文件状态开始",
    "fork.from": "分叉自“{title}”",
    "fork.fromGone": "分叉自已删除的会话",
    "fork.rowTitle": "分叉自 {title}",
    "fork.failed": "无法分叉：{error}",
    "fork.fallback": "{error}。已在没有工作树的情况下分叉；分叉在项目文件夹中工作。",
    "err.not_forkable": "只能从未调用工具的回答分叉",
    "err.no_such_entry": "此会话中没有该消息",
    "err.bad_entry": "无效的消息 ID",

    // ---- goals
    // 完成条件 (Stage 2.5j): POST /api/sessions/:id/goal, #goal-chip, /until, 完成条件提示
    "menu.goal": "完成条件…",
    "cmd.until": "持续工作，直到检查命令（如 bun test）通过（最多检查 5 次）",
    "cmd.until.args": "[命令]",
    "goal.chip": "完成条件：{command}", // SHORT
    "goal.chipTries": "完成条件（{tries}/{max}）：{command}", // SHORT
    "goal.chipChecking": "正在检查：{command}", // SHORT
    "goal.chipTitle": "完成条件 {command}：每次回答后运行，失败时智能体继续工作（已检查 {tries}/{max} 次）。点击可修改或取消。",
    "goal.title": "完成条件 — {title}",
    "goal.lead": "智能体每次回答后，都会在会话的文件夹（沙箱内）运行此命令。退出码为 0 即完成；否则智能体会收到输出的末尾并继续工作，最多检查 5 次。",
    "goal.leadDrop": "留空即可取消完成条件。停止也会取消。",
    "goal.leadStop": "停止会取消完成条件。",
    "goal.label": "检查命令",
    "goal.placeholder": "bun test",
    "goal.save": "设置", // SHORT
    "goal.set": "智能体会持续工作，直到 {command} 通过",
    "goal.dropped": "已取消完成条件",
    "err.bad_goal": "请输入需要通过的命令，例如 bun test",
    "err.goal_secret": "命令中包含机密值",
    "err.goal_masked": "命令中仍有被隐藏的部分（[REDACTED]）；请重新输入实际值或删除这些部分后再保存",
    "note.goal_set": "完成条件：持续工作，直到 {command} 通过（最多检查 {max, plural, other {# 次}}）。",
    "note.goal_dropped": "已取消完成条件 {command}。",
    "note.goal_met": "{command} 已通过（第 {tries}/{max} 次检查）：完成条件已满足。",
    "note.goal_gave_up": "{command} 检查 {max, plural, other {# 次}}后仍然失败：已停止检查。",
    "note.goal_failed": "{command} 失败（退出码 {code}，第 {tries}/{max} 次检查）；智能体继续工作。",
    "note.goal_cut_off": "{command} 的检查被服务器重启中断（第 {tries}/{max} 次）；下次回答后会再次运行。",
    "note.goal_output": "查看输出", // SHORT

    // ---- language
    "lang.name": "简体中文",
    "lang.label": "语言",

    // ---- launcher
    // the launcher (Stage 2.5u): Ctrl+K / ⌘K, #launcher
    "launcher.title": "搜索会话、项目和操作",
    "launcher.button": "搜索会话、项目和操作 ({keys})",
    "launcher.placeholder": "输入以搜索…",
    "launcher.results": "结果",
    "launcher.empty": "没有匹配项",
    "launcher.move": "移动", // SHORT
    "launcher.open": "打开", // SHORT
    "launcher.close": "关闭", // SHORT
    "launcher.prefixes": "> 操作 · @ 会话 · # 项目",
    "launcher.kindSession": "会话", // SHORT
    "launcher.kindProject": "项目", // SHORT
    "launcher.kindAction": "操作", // SHORT
    "launcher.settings": "设置：{tab}",
    "launcher.archived": "已归档",

    // ---- linked-models
    // Settings > Models' card "Subagent and team member models" (Stage 3.4r): the models a subagent or a team member
    // may run on besides its session's own (public/app.d/subagent-models.js)
    "sml.title": "子代理与团队成员模型",
    "sml.hint": "子代理和团队成员使用其会话的模型。代理还可以选用这里选中的模型。其他模型的费用可能不同。",
    "sml.none": "未选择：子代理和团队成员只使用会话的模型。",
    "sml.some": "可选用 {count} 个模型：{names}",
    "sml.pinned": "服务器用 --model 固定了所有会话的模型，因此此列表目前不会使用。",
    "sml.gone": "不可用", // SHORT
    "sml.goneGroup": "不在模型列表中",
    "sml.failed": "无法加载列表：{error}",
    "sml.saveFailed": "无法保存：{error}",
    "sml.search": "搜索模型",
    "sml.err.bad": "模型列表无效。最多可选 50 个。",

    // ---- login
    "login.tokenPlaceholder": "登录令牌 (piayn token)",
    "login.tokenLabel": "登录令牌",
    "login.submit": "登录", // SHORT
    "login.failed": "登录失败",
    "login.invalidToken": "令牌无效",
    "login.tooMany": "尝试次数过多，请 1 分钟后再试",

    // ---- mcp
    // Settings > Extensions switch (Stage 3.7b); Settings > MCP's texts come with Stage 3.7h
    "ext.mcp.title": "MCP 服务器",
    "ext.mcp.desc": "会话可以使用你在 设置 > MCP 中添加并批准的 MCP 服务器的工具:stdio 服务器在沙箱外、以你的用户权限在这台机器上运行;远程服务器由本服务器直接连接。关闭:不运行任何 MCP 服务器,也不提供 MCP 工具(列表仍可编辑)。",

    // ---- memory
    // Settings > Memory (Stage 3.1b): a project's notes (GET / POST / DELETE /api/memory/<project>); the agent's
    // proposals wait for approval; the header's #mem-chip; the "memory" switch in Settings > Extensions
    "settings.memory": "记忆", // SHORT
    "settings.memory.lede": "项目的会话会在系统提示中收到的笔记。代理提出笔记，只有你批准的提议才会进入会话。",
    "mem.project": "项目",
    "mem.projectPending": "{name}（{count} 条待批准）",
    "mem.off": "记忆已在 设置 > 扩展 中关闭：代理不能提议笔记，会话也不会收到笔记。笔记会保留。",
    "mem.loading": "正在加载…",
    "mem.loadFailed": "无法加载笔记。",
    "mem.noProjects": "请先添加项目：笔记属于项目。",
    "mem.pending": "等待批准（{count}）",
    "mem.pendingNone": "没有等待中的提议。",
    "mem.approved": "已批准的笔记（{count}/{max}）",
    "mem.approvedNone": "还没有已批准的笔记。",
    "mem.byAgent": "代理提议 · {when}",
    "mem.byUser": "你添加的 · {when}",
    "mem.approve": "批准", // SHORT
    "mem.edit": "编辑", // SHORT
    "mem.reject": "拒绝", // SHORT
    "mem.delete": "删除", // SHORT
    "mem.save": "保存", // SHORT
    "mem.cancel": "取消", // SHORT
    "mem.editLabel": "笔记内容（Ctrl+Enter 保存，Esc 取消）",
    "mem.deleteTitle": "删除这条笔记？",
    "mem.approved.done": "已批准。此项目的会话从下一条消息起会收到它。",
    "mem.rejected.done": "已拒绝。",
    "mem.deleted.done": "已删除。",
    "mem.saved": "已保存。",
    "mem.added": "已添加。此项目的会话从下一条消息起会收到它。",
    "mem.saveFailed": "无法保存，请重试。",
    "mem.addLabel": "添加笔记",
    "mem.addPlaceholder": "例如：用 bun test 运行测试",
    "mem.addHint": "一两句话。你自己添加的笔记会立即批准。",
    "mem.add": "添加", // SHORT
    "mem.open": "记忆",
    "mem.chip": "待批 {count}", // SHORT
    "mem.chipTitle": "有 {count} 条记忆笔记等待你的批准。点击查看。",
    "ext.memory.title": "记忆（项目笔记）",
    "ext.memory.desc": "代理可以提议项目笔记；你在 设置 > 记忆 中批准的笔记会加入该项目会话的系统提示。",
    "err.bad_memory": "请填写笔记内容。",
    "err.memory_too_long": "笔记最多 {max} 个字符。",
    "err.no_such_memory": "该笔记已不存在。",
    "err.too_many_memories": "每个项目最多保留 {max} 条已批准的笔记。请先删除一条。",
    "err.too_many_proposals": "已有 {max} 条提议在等待。",
    "err.memory_exists": "项目中已有这条笔记。",
    // Stage 3.2f: changes proposed to notes in force (the tab), the part of the agent's remember card under the call
    "mem.change.update": "笔记 [{id}] 的新内容提议",
    "mem.change.remove": "删除笔记 [{id}] 的提议",
    "mem.change.removed": "已删除。此项目的会话不再获得这条笔记。",
    "mem.call.add": "代理为此项目之后的会话提议了这条笔记：",
    "mem.call.update": "代理提议更新笔记 [{id}] 的内容（批准前旧内容仍然有效）：",
    "mem.call.remove": "代理提议删除笔记 [{id}]（批准前仍然有效）：",
    "mem.call.approved": "已批准：此项目之后的会话会获得这条笔记。",
    "mem.call.edited": "已按你的修改批准：",
    "mem.call.applied": "已批准：笔记已更新为新内容。",
    "mem.call.removed": "已从记忆中删除。",
    "mem.call.kept": "未应用：笔记保持不变。",
    "mem.call.replaced": "此笔记有了更新的提议，已取代这一项。",
    "mem.call.gone": "已拒绝，或已不在记忆中。",
    "mem.call.badge.waiting": "待批准", // SHORT
    "mem.call.badge.approved": "已批准", // SHORT
    "mem.call.badge.edited": "修改后批准", // SHORT
    "mem.call.badge.applied": "已应用", // SHORT
    "mem.call.badge.removed": "已删除", // SHORT
    "mem.call.badge.kept": "未应用", // SHORT
    "mem.call.badge.replaced": "已被取代", // SHORT
    "mem.call.badge.gone": "不在记忆中", // SHORT
    "err.memory_changed": "这条笔记在你查看后已更改。请重新检查。",

    // ---- meter
    // usage meter (top bar)
    "meter.text": "输入 {input} · 输出 {output}",
    "meter.cache": "缓存 {tokens}",
    "meter.ctx": "上下文 {used} / {window} token（{pct}）· 以最后一次响应为准，之后的消息为估算",
    "meter.ctxUnknown": "上下文约 {used} token（模型上下文大小未知）",
    "meter.compact": "自动摘要：从 {tokens} token 起",
    "meter.detail": "输入 {input} · 输出 {output} · 缓存读取 {cacheRead} · 缓存写入 {cacheWrite}",
    "meter.cost": "估算费用 ≈{cost}（按标价估算，并非订阅实际支付）",
    "meter.unpriced": "{tokens} 个单价未知的 token 未计入估算",
    "meter.cacheHit": "缓存命中 {pct}（缓存读取 / 全部输入 token）",
    "meter.clickCompact": "点击可立即压缩上下文",

    // ---- model-picker
    // model picker (composer chip)
    "model.chip_title": "此会话的模型",
    "model.chip_label": "此会话的模型：{model}",
    "model.search": "搜索模型",
    "model.follow_default": "跟随默认 ({model})",
    "model.following": "默认",
    "model.follow_project": "跟随项目默认 ({model})",
    "model.following_project": "项目默认",
    "model.set_default": "设为默认",
    "model.default_saved": "默认模型已改为 {model}",
    "model.thinking": "推理",
    "model.empty": "尚未设置任何提供商",
    "model.no_match": "没有与“{query}”匹配的模型",
    "model.pinned": "已通过 --model 固定为 {model}",
    "model.manage": "管理提供商",
    "model.load_failed": "无法加载模型列表：{error}",
    "model.change_failed": "无法更改模型：{error}",
    "model.choose": "没有默认模型。请选择要使用的模型。",
    "model.choose_link": "选择模型",
    "model.sign_in_link": "重新登录",
    "model.list_label": "模型",
    "model.favorites": "收藏",
    "model.star": "将 {model} 加入收藏",
    "model.unstar": "将 {model} 移出收藏",
    "model.favorite_failed": "无法保存收藏：{error}",

    // ---- notes
    // notes the server adds to the chat
    "note.model_error": "模型错误：{message}",
    "note.aborted": "已停止",
    "note.resumed": "服务器重启导致回答中断，已重新请求回答",
    "note.cut_off": "回答中断，未重试",
    "note.compaction": "较早的消息已被总结",
    "note.reset": "已开始新的上下文",
    "note.reset_handoff": "已开始新的上下文。交接说明：",
    "note.compaction_summary": "查看总结",
    "stop": "停止",
    "stop.withQueue": "停止（排队中的消息也会取消）",
    "stop.failed": "停止失败：{error}",
    "queue.groupLabel": "运行中发送时",
    "queue.steer": "插入", // SHORT
    "queue.steerTitle": "立即在当前任务中途（下一次工具执行后）送达",
    "queue.followUp": "排队", // SHORT
    "queue.followUpTitle": "在当前任务结束后依次执行",
    "queue.cancelAll": "全部取消", // SHORT
    "queue.count": "{count, plural, other {# 条排队中}}",
    "esc.hint": "再按一次 Esc 停止",
    "esc.hintQueue": "{count, plural, other {再按一次 Esc 停止（排队中的 # 条消息也会取消）}}",
    "setup.bar": "尚未设置提供商，无法发送消息。",
    "setup.link": "去设置", // SHORT

    // ---- pip
    // PiP (Stage 3.3h)：照看所有会话的助手；设置 > 扩展中的 "pip" 开关（面板：Stage 3.3i）
    "ext.pip.title": "PiP 助手",
    "ext.pip.desc": "照看所有会话的助手（Pi in Pocket）：替你读取、启动、发消息、跟进、停止和归档会话，并在运行结束时汇报。关闭后 PiP 会隐藏且不接收消息；它的汇报和定时消息会等待。",
    "err.pip_off": "PiP 已在设置 > 扩展中关闭",
    // 面板 (Stage 3.3i)：浮动窗口 / 底部面板，Alt+A，/pip，会话的 ⋯
    "pip.title": "PiP",
    "pip.open": "打开 PiP",
    "pip.close": "关闭 PiP",
    "pip.working": "工作中",
    "pip.unread": "新回答",
    "pip.ask": "问问 PiP…",
    "pip.send": "发送",
    "pip.stop": "停止 PiP",
    "pip.fresh": "重新开始",
    "pip.freshTitle": "让 PiP 重新开始？",
    "pip.freshBody": "PiP 会忘记这段对话（消息保留在分隔线上方）。它的跟进和定时消息会继续。",
    "pip.cancel": "取消",
    "pip.loading": "正在加载…",
    "pip.welcome": "PiP 照看你的会话：读取、启动新会话、发送消息、跟进并在完成时告诉你。用平常的话让它做事，或用 #编号 指明会话。",
    "pip.suggest.status": "我的会话现在在做什么？",
    "pip.suggest.start": "在我的项目里启动一个会话来修复失败的测试",
    "pip.suggest.follow": "工作中的会话完成时告诉我",
    "pip.steps": "{count} 步",
    "pip.stepsFailed": "{count} 个失败",
    "pip.tool.sessions": "会话列表",
    "pip.tool.session_read": "读取会话",
    "pip.tool.session_start": "启动会话",
    "pip.tool.session_send": "发送消息",
    "pip.tool.session_follow": "跟进会话",
    "pip.tool.session_stop": "停止会话",
    "pip.tool.session_archive": "归档会话",
    "pip.tool.session_schedule": "定时消息",
    "pip.reports": "汇报 · {count} 个会话",
    "pip.status.answered": "已回答",
    "pip.status.finished": "已完成",
    "pip.status.stopped": "已停止",
    "pip.status.failed": "失败",
    "pip.status.gone": "已删除",
    "pip.attachments": "{count} 个附件",
    "pip.via": "来自 PiP",
    "pip.askAbout": "向 PiP 询问此会话",
    "pip.full": "此标签页打开的面板太多；请关闭一个后重试",
    "pip.failed": "PiP：{error}",
    "pip.gone": "PiP 已被删除；再次打开会新建一个",
    "pip.notSent": "未能发送给 PiP（见面板）",
    "pip.resize": "PiP 窗口大小和位置",
    "pip.resizeHelp": "拖动边缘或用方向键调整大小，拖动标题栏或用 Shift+方向键移动。双击此手柄恢复默认大小，按 Home 恢复默认大小和位置",
    "pip.dock": "放回原位（右下角）",
    "pip.model": "PiP 的模型：{model}",
    "pip.modelFollow": "跟随默认 ({model})",
    "pip.modelSearch": "搜索模型",
    "pip.modelMenu": "选择 PiP 的模型",
    "pip.compact": "压缩 PiP 的上下文",
    "pip.compactTitle": "压缩 PiP 的上下文？",
    "pip.compactLead": "PiP 较早的消息会变成 PiP 自己写的笔记；会话说过的内容不会写进笔记。最近的消息保持不变。",
    "pip.compactAutoFailed": "未能压缩 PiP 的上下文：{error}",
    "pip.meter": "PiP 上下文：{pct}",
    "pip.noFiles": "PiP 不接收文件，请在会话中附加",
    "cmd.pip": "打开 PiP，或把文字发给 PiP",
    "cmd.pip.args": "[文字]",
    "keys.pip": "打开或关闭 PiP",

    // ---- plan
    // plan mode (Stage 2.5f): POST /api/sessions/:id/plan, #plan-bar, #plan-chip, /plan
    "menu.planOn": "开启计划模式",
    "menu.planOff": "关闭计划模式",
    "cmd.plan": "计划模式：先制定计划，不做任何更改",
    "cmd.plan.args": "[on | off]",
    "cmd.planArgs": "/plan 后面只能写 on 或 off",
    "plan.chip": "计划", // SHORT
    "plan.chipTitle": "计划模式：智能体只阅读并提出计划；批准之前不会更改任何内容",
    "plan.on": "计划模式：智能体阅读并提出计划；批准之前不会更改任何内容。",
    "plan.ready": "计划已就绪。批准后计划模式会关闭，智能体将按计划执行。",
    "plan.turnOff": "关闭", // SHORT
    "plan.keep": "继续计划", // SHORT
    "plan.approve": "批准计划", // SHORT
    "plan.keepHint": "请发送你对计划的意见；计划模式保持开启",
    "plan.turnedOn": "计划模式已开启",
    "plan.turnedOff": "计划模式已关闭",
    "plan.failed": "无法切换计划模式：{error}",
    "plan.approveFailed": "无法批准计划：{error}",
    "err.plan_off": "计划模式未开启",
    "err.not_supervised": "服务器不是通过 piayn serve --supervise 启动的，无法在此重启",

    // ---- pr-watch
    // PR watch (Stage 3.3j): the header's #prw-chip, its dialog, /watch, the session menu and the launcher, the card of a
    // watch's message, its notes and errors; the "pr-watch" switch in Settings > Extensions
    "prw.chip": "PR #{number}", // SHORT
    "prw.chipTitle": "PR 监视 · PR #{number}:{status} · {checks}",
    "prw.chipMore": "PR #{number} +{more}", // SHORT
    "prw.chipTitleMany": "PR 监视 · {count, plural, other {# 个 PR}}",
    "prw.title": "PR 监视", // SHORT
    "prw.menu": "监视 PR…",
    "prw.close": "关闭", // SHORT
    "prw.off": "PR 监视已关闭。请在设置 > 扩展中打开。",
    "prw.openExtensions": "打开扩展", // SHORT
    "prw.loading": "正在加载…",
    "prw.loadFailed": "无法加载 PR 监视。",
    "prw.lede": "监视此会话在 GitHub 上的拉取请求,一次最多 {per} 个。监视期间,只在智能体空闲时告诉它失败的检查、合并冲突和新的评审评论(每个 PR 最多 {max} 条消息)。",
    "prw.prLabel": "拉取请求",
    "prw.another": "监视另一个 PR",
    "prw.sessionFull": "此会话最多监视 {max} 个 PR。要监视其他 PR,请先停止一个。",
    "prw.prPlaceholder": "编号或地址(留空:此分支的 PR)",
    "prw.start": "监视", // SHORT
    "prw.stop": "停止监视", // SHORT
    "prw.dismiss": "清除", // SHORT
    "prw.stopTitle": "停止监视 PR #{number}?",
    "prw.stopBody": "智能体将不再从 GitHub 收到有关它的消息。",
    "prw.cancel": "取消", // SHORT
    "prw.pr": "PR #{number} · {repo}",
    "prw.status.watching": "监视中",
    "prw.status.merged": "已合并:监视已结束",
    "prw.status.closed": "已关闭:监视已结束",
    "prw.status.gave-up": "已结束:要说的比可发送的消息多",
    "prw.status.expired": "已结束:两周没有新动态",
    "prw.status.failed": "已结束:一直失败",
    "prw.checks.pending": "检查运行中",
    "prw.checks.passed": "检查通过",
    "prw.checks.failed": "检查失败",
    "prw.checks.none": "没有检查",
    "prw.checks.unknown": "尚未查看",
    "prw.sent": "已发送 {sent}/{max} 条消息",
    "prw.branch": "分支 {branch}",
    "prw.byAgent": "由智能体开始",
    "prw.unchecked": "只计入仓库所有者的评论:本机的 gh 账号无法推送到基础仓库。",
    "prw.ignored": "{count, plural, other {已略去 # 条无法写入仓库的人的评论}}",
    "prw.note": "最近:{note}",
    "prw.started": "正在监视 PR #{number}",
    "prw.stopped": "已停止监视 PR #{number}",
    "prw.dismissed": "已清除",
    "prw.none": "此会话没有监视的 PR。",
    "prw.notWatched": "此会话没有监视 PR #{number}。",
    "prw.cmdUsage": "/watch 后面写 PR 编号或地址、stop [编号] 或 list",
    "prw.openPr": "在 GitHub 上打开",
    "prw.card": "PR 监视 · PR #{number}",
    "prw.cardFailed": "{count, plural, other {# 项检查失败}}",
    "prw.cardConflict": "冲突", // SHORT
    "prw.cardRemarks": "{count, plural, other {# 条评论}}",
    "prw.cardMore": "下一条消息还有 {count} 条",
    "prw.cardCut": "在此截断:智能体收到了完整的消息。",
    "cmd.watch": "监视此会话在 GitHub 上的拉取请求",
    "cmd.watch.args": "[编号 | 地址 | stop [编号] | list]",
    "ext.pr-watch.title": "PR 监视",
    "ext.pr-watch.desc": "会话可以用本机已登录的 gh(只读)监视自己在 GitHub 上的拉取请求,并告诉智能体失败的检查、冲突和评审评论。关闭时监视会等待,不会询问 GitHub。",
    "note.prw_started": "正在监视 GitHub 上的 PR #{number}。",
    "note.prw_merged": "PR #{number} 已合并。监视已结束。",
    "note.prw_closed": "PR #{number} 已关闭。监视已结束。",
    "note.prw_expired": "PR #{number}:两周没有新动态。监视已结束。",
    "note.prw_gave_up": "PR #{number}:要说的比监视可发送的多。已结束。",
    "note.prw_failed": "PR #{number}:监视连续失败了一小时。已结束。",
    "note.prw_stopped": "已停止监视 PR #{number}。",
    "err.prw_off": "PR 监视已关闭。请在设置 > 扩展中打开。",
    "err.prw_subagent": "此会话在为另一个会话工作(子代理或团队成员)。那个会话可以监视 PR。",
    "err.prw_bad_pr": "请给出 PR 编号、owner/name#12、host/owner/name#12 或 PR 地址。",
    "err.prw_not_session_repo": "该 PR 不在此会话的仓库中。",
    "err.prw_no_remote": "此会话的文件夹没有位于 github.com 或服务器 gh 已登录的主机上的 GitHub 远程(origin 或 upstream)。",
    "err.prw_no_pr": "没有找到打开的 PR。请先打开一个,或给出编号。",
    "err.prw_ambiguous": "此分支有多个打开的 PR。请给出编号。",
    "err.prw_not_open": "该 PR 已不再打开(已合并或已关闭)。",
    "err.prw_no_access": "本机的 gh 账号无法推送到该 PR 的仓库,因此不能监视。",
    "err.prw_too_many": "服务器最多监视 {max} 个 PR。",
    "err.prw_gh_missing": "服务器上没有安装 gh。",
    "err.prw_gh_signed_out": "服务器进程的 gh 未登录(gh auth login)。",
    "err.prw_gh_busy": "GitHub 繁忙,或每小时的 gh 调用额度已用完。请稍后再试。",
    "err.prw_gh_failed": "无法询问 GitHub。请稍后再试。",
    "err.prw_unavailable": "PR 监视尚未就绪。请稍后再试。",
    "err.gh_unsafe_project": "项目“{project}”的文件夹包含服务器或 gh 使用的文件,因此不会运行 gh。请将该项目从列表中移除(文件夹不会被删除),然后检查 gh 的 config.yml、hosts.yml 和 gh 程序。如果该项目包含 gh 自身所在的文件夹,在服务器重启之前不会运行 gh。",
    "err.gh_unsafe_config": "gh 的 config.yml 或 hosts.yml 设置了 http_unix_socket(或无法检查),因此不会运行 gh。请删除该设置。",
    "err.gh_changed": "服务器启动后 gh 程序发生了变化,因此不会运行 gh。请检查后重启服务器。",
    "err.prw_host_signed_out": "服务器的 gh 未登录 {host}。请在服务器上运行 gh auth login --hostname {host},然后重试。",
    "err.prw_session_full": "此会话最多监视 {max} 个 PR。请先停止一个。",
    "err.prw_which": "此会话在监视多个 PR({numbers})。请指明是哪一个,例如 /watch stop 12。",

    // ---- project-errors
    // projects: request errors (server codes) and why a stored project cannot be used (deny.<reason>)
    "err.no_such_project": "找不到项目",
    "err.project_exists": "该文件夹已是项目",
    "err.project_in_use": "仍有会话，无法移除（活动 {active}，归档 {archived}）",
    "err.project_in_use_unknown": "无法统计其会话，因此未移除",
    "err.project_unavailable": "无法使用项目文件夹：{reason}",
    "err.project_required": "请为新会话选择一个项目",
    "err.projects_unreadable": "无法读取项目列表文件（请查看服务器日志）",
    "err.project_busy": "有会话仍在运行，无法删除（{busy} 个）。请先停止",
    "err.project_delete_failed": "未能删除全部会话，项目已保留（已删除 {deleted}/{total} 个）",
    "err.bad_remove_mode": "删除请求无效",
    "err.project_changed": "确认期间会话数量已变化（活动 {active}，归档 {archived}）",
    "err.text_too_long": "太长了（最多 {max} 个字符）",
    "err.bad_text": "无法读取该文本",
    "err.compacting": "已经在压缩中，请完成后再试",
    "err.instructions_masked": "文本中仍有被隐藏的部分（[REDACTED]）；请重新输入实际值或删除这些部分后再保存",
    "ctx.cancel": "取消",
    "ctx.save": "保存",
    "ctx.count": "{count} / {max} 个字符",
    "ctx.loadFailed": "无法加载：{error}",
    "ctx.instructionsTitle": "指令 — {title}",
    "ctx.instructionsLead": "在此会话的每次请求中一并发送给模型，位于 piayn 自身提示和项目 AGENTS.md 之后。",
    "ctx.instructionsMasked": "部分值以 [REDACTED] 隐藏。不做修改直接保存会保留原值；若要编辑，请重新输入这些值或将其删除。",
    "ctx.instructionsNote": "从下一次请求起生效（回答进行中也一样）。清空后保存即可删除。已知的密钥值会以 [REDACTED] 保存。",
    "ctx.instructionsLabel": "指令",
    "ctx.instructionsPlaceholder": "例如：用中文回答。修改代码前先运行测试。",
    "ctx.instructionsEdit": "编辑此会话的指令",
    "ctx.instructionsSaved": "已保存指令（{title}）",
    "ctx.instructionsCleared": "已清除指令（{title}）",
    "ctx.compactTitle": "压缩上下文 — {title}",
    "ctx.compactLead": "把较早的消息替换为摘要，以缩小上下文。最近的消息保持不变。",
    "ctx.compactNote": "摘要也是一次模型请求，同样产生费用。回答进行中时会在步骤之间进行。停止也会取消摘要。",
    "ctx.compactLabel": "摘要中需要保留的内容（可选）",
    "ctx.compactPlaceholder": "例如：解析器重构计划和剩余工作",
    "ctx.compactOk": "压缩",
    "ctx.compacting": "正在压缩…",
    "ctx.compacted": "已压缩上下文",
    "ctx.nothing": "没有可压缩的内容：上下文在最近范围之内",
    "ctx.compactAborted": "压缩已取消",
    "ctx.compactFailed": "无法压缩：{error}",
    "ctx.resetTitle": "新上下文 — {title}",
    "ctx.resetLead": "模型将不再看到之前的消息，重新开始。仍是同一会话、同一项目。",
    "ctx.resetWarn": "之前的消息也会从此视图中消失（数据仍会保存）。",
    "ctx.resetNote": "填写交接说明后，它会成为新上下文的第一条消息。回答进行中时会在步骤之间生效。",
    "ctx.resetLabel": "交接说明（可选）",
    "ctx.resetPlaceholder": "例如：目前完成的工作和接下来要做的事",
    "ctx.resetOk": "开始新上下文",
    "ctx.resetDone": "已开始新的上下文",
    "err.too_many_projects": "项目过多（最多 {max} 个）",
    "err.path_missing": "文件夹不存在",
    "err.path_exists": "已存在同名项",
    "err.path_not_absolute": "请输入绝对路径",
    "err.not_directory": "这不是文件夹",
    "err.path_loop": "符号链接循环",
    "err.path_no_access": "没有访问权限",
    "err.bad_name": "名称无效",
    "err.bad_color": "未知颜色",
    "err.bad_path": "路径无效",
    "err.bad_code_mode": "未知的代码模式",
    "err.bad_favorites": "收藏的模型无效",
    "err.code_mode_pinned": "代码模式已由服务器选项 (--code-mode) 固定",
    "deny.project_missing": "找不到文件夹",
    "deny.project_replaced": "文件夹已被替换为指向别处的链接",
    "deny.project_removed": "项目已从列表中移除",

    // ---- projects
    // projects: sidebar views, the new-session target, the folder picker, settings > projects, color names
    "sidebar.view": "会话视图",
    "sidebar.recent": "最近",
    "sidebar.projects": "项目",
    "sidebar.archived": "已归档",
    "project.newSession": "在 {name} 中新建会话",
    "project.newSessionIn": "新建会话（{name}）",
    "project.choose": "选择项目",
    "project.add": "添加项目…",
    "project.none": "无项目",
    "project.addFirst": "请先添加项目。选择要工作的文件夹，新会话会在其中开始。",
    "project.noneUsable": "目前没有可用的项目（文件夹不存在或无法使用）。选择要工作的文件夹，新会话会在其中开始。",
    "project.collapse": "折叠 {name}",
    "project.expand": "展开 {name}",
    "project.noSessions": "暂无会话",
    "project.loadingSessions": "正在加载会话…",
    "project.sessionsFailed": "无法加载此项目的会话：{error}",
    "project.missing": "找不到文件夹",
    "project.unavailable": "无法使用此项目文件夹：{reason}",
    "project.chip": "项目：{name}",
    "project.openFailed": "无法打开项目：{error}",
    "project.loadFailed": "无法加载项目列表：{error}",
    "project.menuLabel": "项目菜单",
    "project.menuFor": "项目 {name} 的菜单",
    "project.openSettings": "项目设置",
    "project.model.label": "默认模型",
    "project.model.current": "默认模型：{model}",
    "project.model.global": "全局默认",
    "project.model.globalOption": "使用全局默认 ({model})",
    "project.model.unavailable": "{model}：不可用，使用全局默认",
    "project.model.problem": "{model}：{problem}",
    "project.model.saved": "{name} 的默认模型：{model}",
    "project.model.cleared": "{name} 跟随全局默认模型",
    "project.model.hint": "此项目中跟随默认的会话所用的模型。为单个会话选择的模型优先。",
    "project.delete": "删除项目",
    "project.deleteTitle": "要删除项目 {name} 吗？",
    "project.deleteSessions": "该项目的 {total} 个会话（活动 {active}，归档 {archived}）也会一并删除。删除的会话无法再打开。",
    "project.deleteNoSessions": "该项目没有会话。",
    "project.deleteKeeps": "项目文件夹和磁盘上的文件会保留。",
    "project.deleteYes": "删除", // SHORT
    "project.deleteCancel": "取消", // SHORT
    "project.deleted": "已删除项目 {name}（{count} 个会话）",
    "project.deleteFailed": "无法删除项目：{error}",
    "picker.title": "选择项目文件夹",
    "picker.places": "位置",
    "picker.home": "主目录",
    "picker.computer": "计算机",
    "picker.projects": "项目",
    "picker.recent": "最近的文件夹",
    "picker.up": "上级文件夹",
    "picker.path": "路径",
    "picker.typePath": "输入路径",
    "picker.go": "前往",
    "picker.hidden": "显示隐藏文件夹",
    "picker.newFolder": "新建文件夹",
    "picker.folderName": "文件夹名称",
    "picker.create": "创建",
    "picker.createIt": "创建 {path}",
    "picker.open": "打开",
    "picker.add": "添加",
    "picker.cancel": "取消",
    "picker.empty": "没有子文件夹",
    "picker.loading": "正在加载…",
    "picker.truncated": "仅显示前 {n} 个",
    "picker.folders": "子文件夹",
    "picker.isProject": "已是项目：{name}",
    "picker.readOnly": "piayn 无法写入此文件夹，工具只能读取",
    "picker.hint": "单击选择，双击（触屏为轻点）进入。输入字母跳到对应文件夹，Ctrl+Enter 为“打开”，Alt+↑ 为上级文件夹",
    "settings.projects": "项目",
    "settings.projects.lede": "每个会话只在其项目文件夹内工作，工具无法访问文件夹之外的内容。",
    "settings.projects.add": "添加项目",
    "settings.projects.list": "项目列表",
    "settings.projects.rename": "重命名",
    "settings.projects.nameLabel": "项目名称",
    "settings.projects.color": "颜色",
    "settings.projects.colorOf": "颜色：{color}",
    "settings.projects.sessions": "会话 {active} 个 · 已归档 {archived} 个",
    "settings.projects.countsUnknown": "会话数未知",
    "settings.projects.available": "可用",
    "settings.projects.added": "已添加项目 {name}",
    "settings.projects.saved": "已保存",
    "color.auto": "自动",
    "color.blue": "蓝色",
    "color.green": "绿色",
    "color.magenta": "品红",
    "color.cyan": "青色",
    "color.orange": "橙色",
    "color.red": "红色",
    "color.yellow": "黄色",
    "color.gray": "灰色",
    "warn.short_key": "短于 16 个字符的密钥不会在输出和日志中被遮盖",
    "warn.default_set": "已将默认模型设为 {model}",
    "warn.env_fallback": "改用环境变量中的密钥",

    // ---- provider-errors
    // providers, sign-in and models: error codes of /api/providers*, /api/models*, /api/sessions/:id/model and sends
    "err.login_busy": "另一个登录正在进行中。请先完成或取消它",
    "err.unknown_provider": "未知的提供商",
    "err.login_unsupported": "此提供商不支持这种登录方式",
    "err.flow_gone": "此登录已结束。请重新开始",
    "err.prompt_gone": "该步骤已回答过",
    "err.empty_answer": "请输入一个值",
    "err.bad_answer": "输入格式不正确（不能包含空格或控制字符，且有长度限制）",
    "err.bad_field": "输入的设置值不正确",
    "err.login_failed": "登录失败",
    "err.login_cancelled": "已取消登录",
    "err.login_timeout": "登录超时",
    "err.oauth_port_in_use": "服务器的登录回调端口被占用。请关闭其他登录后重试",
    "err.env_managed": "由服务器环境变量或本地凭据设置，无法在此退出登录",
    "err.not_stored": "此提供商没有已保存的登录",
    "err.credentials_corrupt": "无法读取 credentials.json（请查看服务器日志）",
    "err.credentials_fs": "无法保存凭据（请查看服务器日志）",
    "err.unknown_model": "该模型不可用。请重新加载列表",
    "err.provider_unconfigured": "该模型的提供商尚未设置",
    "err.needs_sign_in": "登录已过期。请在“提供商”中重新登录",
    "err.model_pinned": "模型已通过 --model 固定",
    "err.bad_thinking": "不支持的推理级别",
    "err.model_unavailable": "所选模型不可用",
    "err.fs": "无法保存设置（请查看服务器日志）",

    // ---- providers
    // settings > providers: built-in providers, sign-in, the CLIProxyAPI card
    "prov.lede": "添加 API 密钥或用订阅账号登录后即可使用该提供商的模型。CLIProxyAPI 是由你自己填写地址的自定义提供商。",
    "prov.search": "搜索提供商",
    "prov.list_label": "提供商列表",
    "prov.check": "检查登录状态",
    "prov.checking": "检查中…",
    "prov.checked": "已检查登录状态",
    "prov.check_timeout": "部分提供商仍在检查中",
    "prov.signed_in": "已登录 · {source}",
    "prov.configured": "已设置",
    "prov.not_configured": "未设置",
    "prov.needs_sign_in": "需要重新登录",
    "prov.expired_notice": "{name} 的登录已过期且无法续期。重新登录之前，该提供商的模型都会失败",
    "prov.expired_link": "打开提供商", // SHORT
    "prov.models_n": "{count, plural, other {# 个模型}}",
    "prov.api_key": "API 密钥",
    "prov.sign_in": "使用 {label} 登录",
    "prov.logout": "退出登录",
    "prov.logout_title": "要退出 {name} 的登录吗？",
    "prov.logout_confirm": "要删除 {name} 已保存的登录吗？使用该提供商模型的会话在重新设置前将无法发送。",
    "prov.logged_out": "已退出 {name}",
    "prov.legacy": "旧方式",
    "prov.legacy_group": "旧方式登录 ({count})",
    "prov.source_stored": "已保存的密钥",
    "prov.source_oauth": "订阅登录",
    "prov.source_env": "环境变量 {name}",
    "prov.source_ambient": "服务器本地凭据",
    "prov.env_hint": "由服务器环境设置，无法在此退出登录。请在服务器上删除该变量",
    "prov.custom_cliproxy": "CLIProxyAPI（自定义）",
    "prov.extra.azure": "输入密钥后会询问 Azure 资源名称或基础 URL",
    "prov.extra.cloudflare": "输入密钥后会询问账户 ID（以及网关 ID）",
    "prov.extra.bedrock": "可选择 Bearer 令牌、AWS 配置文件或服务器的凭据链",
    "prov.extra.vertex": "可选择 API 密钥、ADC 或服务账号密钥文件（须在工作目录之外）",
    "prov.no_match": "没有与“{query}”匹配的提供商",
    "prov.load_failed": "无法加载提供商列表：{error}",
    "prov.action_failed": "失败：{error}",

    // ---- resend
    // 重新发送 (Stage 2.3f)：在新会话中重新发送用户消息（编辑、换模型），从错误处重试
    "resend.edit": "编辑并重新发送",
    "resend.editTitle": "编辑并重新发送",
    "resend.editLead": "编辑后的消息会发送到一个在原消息之前分叉的新会话。原会话保持不变。",
    "resend.editSend": "在新会话中发送",
    "resend.action": "重新发送", // SHORT
    "resend.menu": "在新会话中重新发送此消息",
    "resend.same": "用 {model} 重新发送",
    "resend.sameRetry": "用 {model} 重试",
    "resend.other": "其他模型…",
    "resend.retry": "重试", // SHORT
    "resend.retryMenu": "在新会话中重新发送此回答之前的消息",
    "resend.failed": "无法重新发送：{error}",
    "resend.fallback": "{error}。已在没有工作树的情况下重新发送；新会话在项目文件夹中工作。",
    "resend.opened": "已打开新会话。原会话保持不变。",
    "err.not_resendable": "只能重新发送你自己的消息",
    "err.text_masked": "消息中仍有隐藏的（[REDACTED]）部分：请重新输入或删除",
    "err.bad_request_id": "无效的请求 ID",

    // ---- schedules
    // scheduled messages (Stage 2.5k): POST /api/sessions/:id/schedules, #sched-chip, /schedule, the list in #ctx-dialog
    "menu.schedules": "定时消息…",
    "cmd.schedule": "稍后或定期发送消息，例如 in 30m check the build",
    "cmd.schedule.args": "[时间 消息]",
    "sched.mark": "定时", // SHORT
    "sched.chip": "定时 {count}", // SHORT
    "sched.chipTitle": "有 {count} 条定时消息在等待。点击查看或取消。",
    "sched.title": "定时消息 — {title}",
    "sched.lead": "到时间后，消息会作为此会话的下一条消息发送（代理工作时进入队列）。即使关闭浏览器或服务器重启也会发送。",
    "sched.help": "先用英文写时间：in 30m, 7:00, 7pm, tomorrow 9:00, fri 17:30，或 every 2h, every day 8:00, every weekday 8:00, every mon,thu 9:00。时间按你的时区计算。",
    "sched.none": "没有定时消息。",
    "sched.label": "新建：时间，然后是消息",
    "sched.placeholder": "in 30m check the build",
    "sched.add": "定时", // SHORT
    "sched.cancel": "删除", // SHORT
    "sched.cancelOne": "取消定时消息：{text}",
    "sched.cancelled": "已取消定时消息",
    "sched.added": "已定时于 {next}",
    "sched.addedRepeat": "已定时：{repeat}；首次 {next}",
    "sched.whenOnce": "{next}",
    "sched.whenRepeat": "{repeat} · 下次 {next}",
    "sched.everyMinutes": "每 {count} 分钟",
    "sched.everyHours": "每 {count} 小时",
    "sched.everyDays": "每 {count} 天",
    "sched.daily": "每天 {at}",
    "sched.weekdays": "工作日 {at}",
    "sched.weekends": "周末 {at}",
    "sched.days": "{days} {at}",
    "err.bad_schedule": "先写时间，再写消息：in 30m check the build",
    "err.bad_zone": "服务器不认识浏览器的时区",
    "err.bad_when": "先写时间：in 30m, 7:00, tomorrow 9:00, fri 17:30, every 2h, every weekday 8:00",
    "err.when_too_often": "重复间隔不能短于 {min} 分钟",
    "err.when_too_far": "最多只能提前一年定时",
    "err.when_passed": "今天的 {at} 已经过了",
    "err.when_ambiguous": "请按间隔（every 2 days）或按时刻（every day 8:00）重复，不能同时使用",
    "err.schedule_text_required": "请在时间后写上要发给代理的消息",
    "err.too_many_schedules": "每个会话最多 {max} 条定时消息",
    "err.no_such_schedule": "该定时消息已不存在（已发送或已取消）",
    "note.schedule_failed": "定时消息未能发送。",
    "note.schedule_queue_full": "定时消息未能发送：队列已满。",

    // ---- session-tree
    // the sidebar tree (Stage 3.6a): a lead's fold button (public/app.d/session-tree.js; {count}: the members it hides)
    "tree.collapse": "折叠“{title}”的成员",
    "tree.expand": "展开“{title}”的{count, plural, other {# 名成员}}",

    // ---- sessions
    // sidebar, session list
    "sidebar.label": "会话",
    "sidebar.close": "关闭侧边栏",
    "session.new": "新建会话",
    "session.nameLabel": "会话名称",
    "search.placeholder": "搜索会话",
    "sessions.label": "会话列表",
    "sessions.noMatch": "没有匹配的会话",
    "sessions.noArchived": "没有已归档的会话",
    "sessions.working": "工作中",
    "sessions.unread": "新回答",
    "group.today": "今天",
    "group.yesterday": "昨天",
    "group.week": "过去 7 天",
    "group.older": "更早",
    "group.archived": "已归档会话",
    "time.justNow": "刚刚", // SHORT
    "time.yesterdayAt": "昨天 {time}",
    "menu.label": "会话菜单",
    "menu.rowLabel": "{title} 菜单",
    "menu.rename": "重命名",
    "menu.archive": "归档", // SHORT
    "menu.unarchive": "取消归档", // SHORT
    "menu.delete": "删除", // SHORT
    "menu.instructions": "指令",
    "menu.compact": "压缩上下文",
    "menu.reset": "新上下文",
    "session.checkFailed": "无法检查会话 #{id} 的状态（{error}），正在尝试重新连接。",
    "archived.loadFailed": "无法加载已归档会话：{error}",
    "rename.failed": "重命名失败：{error}",
    "rename.err.title_required": "请输入名称",
    "rename.err.title_too_long": "名称过长（最多 {max} 个字符）",
    "rename.err.title_unscannable": "无法完成名称的密钥检查",
    "archive.failed": "归档失败：{error}",
    "unarchive.failed": "取消归档失败：{error}",
    "archive.done": "已归档会话“{title}”。",
    "archive.undo": "撤销", // SHORT
    "delete.title": "要删除会话吗？",
    "delete.confirm": "要删除会话“{title}”吗？它将从列表中消失且无法再次打开。（记录仍保留在服务器数据文件中）",
    "delete.confirmBusy": "要删除会话“{title}”吗？它将从列表中消失且无法再次打开，正在进行的任务也会停止。（记录仍保留在服务器数据文件中）",
    "delete.failed": "删除失败：{error}",
    "session.deleted": "此会话已被删除。",

    // ---- settings
    // settings dialog (the gear in the sidebar footer)
    "settings.title": "设置",
    "settings.close": "关闭设置",
    "settings.tabs": "设置分类",
    "settings.providers": "提供商", // SHORT
    "settings.models": "模型", // SHORT
    "settings.general": "通用", // SHORT
    "settings.models.lede": "新会话以及跟随默认值的会话所用的模型。要为某个会话单独选模型，请使用输入框中的模型标签。",
    "settings.models.default": "默认模型",
    "settings.models.none": "尚未选择默认模型",
    "settings.models.thinking": "默认推理级别",
    "settings.models.thinkingHint": "仅对支持推理的模型生效",
    "settings.models.noThinking": "此模型没有可选的推理级别",
    "settings.models.thinkingSaved": "已将默认推理级别改为{level}",
    "settings.codeMode": "代码模式",
    "settings.codeMode.off": "关闭",
    "settings.codeMode.on": "开启 (与原有工具并用)",
    "settings.codeMode.only": "仅代码模式",
    "settings.codeMode.auto": "跟随模型设置",
    "settings.codeMode.hint.off": "模型逐个调用 read、write、edit 和 bash。",
    "settings.codeMode.hint.on": "模型还可以编写一段简短的 JavaScript 脚本，一步调用多个工具。工具仍在项目沙箱中运行，并经过同样的密钥检查。",
    "settings.codeMode.hint.only": "模型只获得脚本工具，所有工具调用都经由脚本。最适合为此调优的模型 (Codex 系列)。此模式下模型无法查看图片文件。",
    "settings.codeMode.hint.auto": "按各模型自身的提示：提供方标记为仅代码模式的模型使用“仅代码模式”，标记为代码模式的模型使用“开启”，其余关闭。CLIProxyAPI 将所有模型标记为仅代码模式。",
    "settings.codeMode.modelHint": "此模型的提供方建议仅使用代码模式",
    "settings.codeMode.modelHintOn": "此模型的提供方建议使用代码模式",
    "settings.codeMode.saved": "已更改代码模式：{mode}",
    "settings.codeMode.error": "无法保存代码模式设置",
    "settings.codeMode.pinned": "已由服务器选项 (--code-mode) 固定",
    "settings.codeMode.cacheNote": "更改从各会话的下一条消息起生效，并会让该会话的提示缓存重新开始。",
    "settings.autoTitles": "会话标题",
    "settings.autoTitles.off": "第一条消息",
    "settings.autoTitles.on": "由模型生成",
    "settings.autoTitles.hint": "选择“由模型生成”后，第一条消息较长的会话会在第一次回答后向该会话的模型请求一次简短标题（3–6 个词，使用消息的语言）。这会向该模型多发一个小请求。你自己设置的标题不会被替换。",
    "settings.autoTitles.savedOn": "现在由模型生成会话标题",
    "settings.autoTitles.savedOff": "会话标题取自第一条消息",
    "settings.autoTitles.error": "无法保存会话标题设置",
    "settings.general.lede": "语言、主题、外观和工作中的输入方式只保存在此浏览器中。",
    "settings.theme": "主题",
    "theme.light": "浅色", // SHORT
    "theme.dark": "深色", // SHORT
    "theme.system": "跟随系统", // SHORT
    "settings.busyHint": "代理工作时按 Enter 发送的消息如何送达。与输入框上方的切换按钮是同一项设置。",
    "settings.restart": "重启服务器",
    "settings.restart.hint": "重启 piayn 服务器进程，例如在更新其文件之后。正在生成的回答会短暂中断，并在新进程中继续；服务器恢复后，本页面会重新加载；其他标签页或设备上打开的页面请手动刷新。",
    "settings.about": "关于",
    "about.version": "版本",
    "about.commit": "提交",
    "about.bun": "Bun",
    "about.noCommit": "（不是 git 检出）",
    "about.loadFailed": "无法加载版本信息",
    "settings.restart.button": "重启",
    "settings.restart.title": "要重启服务器吗？",
    "settings.restart.confirm": "要重启服务器吗？正在生成的回答会短暂中断，并在重启后继续。",
    "settings.restart.waiting": "正在重启服务器…",
    "settings.restart.timeout": "服务器尚未恢复。请稍后刷新页面。",
    "settings.restart.error": "无法重启：{error}",
    "pill.archived": "已归档", // SHORT
    "pill.instructions": "指令",
    "session.lastModel": "此会话最后使用的模型：{model}",

    // ---- shell
    // "!cmd" from the composer (Stage 3.1c): the running bar, the composer hint, the command card, errors
    "shell.running": "正在运行",
    "shell.runningLocal": "正在运行（仅你可见）",
    "shell.stop": "停止", // SHORT
    "shell.stopTitle": "停止命令",
    "shell.stopFailed": "无法停止命令：{error}",
    "shell.hintContext": "在此会话的文件夹中运行；智能体也会看到输出（以 !! 开头则不发给智能体）",
    "shell.hintLocal": "在此会话的文件夹中运行；输出仅你可见，智能体看不到",
    "shell.empty": "请写出要运行的命令，例如 !git status",
    "shell.busy": "请等消息发送完成",
    "shell.runFailed": "无法运行命令：{error}",
    "shell.waitRunning": "有命令正在运行：请等它结束或先停止它",
    "shell.exit": "退出码 {code}", // SHORT
    "shell.timeout": "已超时", // SHORT
    "shell.stopped": "已停止", // SHORT
    "shell.killed": "已被终止", // SHORT
    "shell.failed": "无法运行", // SHORT
    "shell.local": "不发给智能体", // SHORT
    "shell.localTitle": "用 !! 运行：智能体看不到此命令及其输出",
    "shell.noOutput": "（无输出）",
    "shell.copy": "复制输出",
    "shell.truncated": "只保留了输出的末尾部分",
    "err.bad_shell": "请写出要运行的命令，例如 !git status",
    "err.shell_secret": "命令中含有密钥值：请改用环境变量或文件传入",
    "err.shell_running": "此会话中已有命令在运行：请先停止它",
    // ---- shortcuts
    // keyboard shortcuts (Stage 2.5u): the ? list
    "keys.title": "键盘快捷键",
    "keys.done": "关闭", // SHORT
    "keys.general": "任意位置",
    "keys.sessions": "会话",
    "keys.composer": "消息框",
    "keys.launcher": "搜索会话、项目和操作",
    "keys.help": "此列表",
    "keys.close": "关闭当前打开的内容",
    "keys.jump": "转到侧边栏中的第 N 个会话",
    "keys.new": "新建会话",
    "keys.find": "在会话中查找",
    "keys.send": "发送",
    "keys.newline": "换行",
    "keys.commands": "命令（在输入框开头）",
    "keys.mention": "提及文件或文件夹",
    "keys.history": "在空输入框中：之前发送的消息",
    "keys.stop": "停止正在工作的代理",

    // ---- sign-in
    // sign-in card (inside a provider row)
    "flow.title": "登录 {name}",
    "flow.open_page": "打开登录页面",
    "flow.device_code": "请在 {uri} 输入此代码",
    "flow.copy_code": "复制代码",
    "flow.paste_hint": "如果在其他设备上登录，请把最后地址栏中的 URL（或代码）粘贴到这里",
    "flow.recommended": "远程访问时推荐",
    "flow.submit": "提交",
    "flow.cancel": "取消",
    "flow.close": "关闭",
    "flow.retry": "重新开始",
    "flow.details": "详情",
    "flow.done": "已登录",
    "flow.waiting": "等待中…",
    "flow.answered": "已填写",
    "flow.secret_hint": "此值仅保存在服务器上，不会再次显示",

    // ---- spend
    // Spend (Stage 3.4g ledger; 3.4h adds the Settings > Spend tab, 3.4i the limits): the "spend" switch in Settings > Extensions
    "ext.spend.title": "Spend（token 用量）",
    "ext.spend.desc": "按日期、模型、会话和项目统计每个会话使用的 token；已知模型价格时还显示按标价估算的费用（models.dev）。统计只在本服务器内进行。关闭后不再统计新用量，也不获取或附加价格；重新开启时，期间的用量计入开启当天。",
    "settings.spend": "Spend", // SHORT
    "settings.spend.lede": "按日期、模型、会话和项目显示各会话使用的 token。美元金额仅在已知模型价格时按标价估算，并非订阅实际支付的金额。",
    "cmd.spend": "查看此会话的 token 用量，或设置其 token 上限",
    "err.prices_off": "价格列表已关闭，或此服务器不获取价格",
    "err.prices_busy": "价格列表在一分钟内刚刷新过，请稍后再试。",
    "err.prices_bad_body": "无法识别价格开关请求",
    "cmd.spend.args": "[token 数 | off]",
    "err.spend_session_limit": "此会话（或它所服务的会话）已达到 token 上限。请在 ⋯ > 用量 中或用 /spend 加数字（例如 /spend 3m）提高上限。",
    "err.spend_daily_limit": "今天的 token 上限已用完。请在 设置 > Spend 中提高，或等到午夜（服务器时间）重新开始。",
    "err.spend_bad_limit": "token 上限须为不超过 1,000,000,000,000 的整数（例如 2m 或 500k）",
    "err.spend_loading": "重启后仍在读取 token 上限。请稍后再发送。",
    "spend.menu": "用量", // SHORT
    "spend.launcher": "此会话的用量",
    "spend.dialogTitle": "用量", // SHORT
    "spend.close": "关闭用量",
    "spend.loading": "正在加载用量…",
    "spend.loadFailed": "无法加载用量。",
    "spend.off": "Spend 已关闭：不再统计新用量，之前统计的仍会显示。",
    "spend.offSession": "Spend 已关闭：此会话的新用量不会被统计。",
    "spend.openExtensions": "打开扩展", // SHORT
    "spend.openTab": "全部用量", // SHORT
    "spend.range": "范围", // SHORT
    "spend.range.today": "今天", // SHORT
    "spend.range.week": "7 天", // SHORT
    "spend.range.month": "30 天", // SHORT
    "spend.range.all": "全部", // SHORT
    "spend.by": "分组", // SHORT
    "spend.by.model": "模型", // SHORT
    "spend.by.session": "会话", // SHORT
    "spend.by.project": "项目", // SHORT
    "spend.today": "今天（{date}）",
    "spend.dates": "{from} – {to}",
    "spend.allSince": "自 {date} 起",
    "spend.tokens": "token", // SHORT
    "spend.tokensFull": "{tokens} token",
    "spend.split": "输入 {input} · 输出 {output} · 缓存读取 {cacheRead} · 缓存写入 {cacheWrite}",
    "spend.estimate": "估算", // SHORT
    "spend.estimateHint": "按每次响应时 models.dev 的标价估算，并非订阅实际支付的金额。",
    "spend.unpriced": "+ 价格未知的 token {tokens}（不计入估算）",
    "spend.noEstimate": "无估算：这些模型的价格未知。",
    "spend.partial": "未计入价格未知的 {tokens} token",
    "spend.before": "另有统计开始（{date}）前使用的 {tokens} token",
    "spend.counting": "仍在读取各会话的用量…",
    "spend.perDay": "每日 token",
    "spend.day": "{date}：{tokens} token",
    "spend.dayCost": "{date}：{tokens} token · {cost}",
    "spend.empty": "此范围内没有用量。",
    "spend.otherRows": "其他 {count} 项",
    "spend.unknownModel": "（未知模型）",
    "spend.noProject": "无项目",
    "spend.removed": "已移除", // SHORT
    "spend.deleted": "已删除", // SHORT
    "spend.pip": "PiP", // SHORT
    "spend.team": "团队", // SHORT
    "spend.notSession": "其他对话",
    "spend.untitled": "无标题会话",
    "spend.folded": "含 {count} 个子代理",
    "spend.openSession": "打开 {title}",
    "spend.priceFrom": "按 models.dev 的 {key} 价格估算（匹配方式：{how}）",
    "spend.priceCatalog": "按服务商自身目录价格估算",
    "spend.priceNone": "未找到此模型的价格：其 token 不计入估算",
    "spend.priceUnlisted": "该模型当前不可用；估算使用当时的价格",
    "spend.sessionEmpty": "此会话尚无统计的用量。",
    "spend.ownAndSub": "此会话 {own} · 其子代理 {sub}",
    "spend.subagents": "子代理", // SHORT
    "spend.moreChildren": "另有 {count} 个子代理",
    "spend.lifetime": "自会话开始以来的全部用量（含统计开始前的用量）。",
    "spend.saveFailed": "无法保存。",
    "spend.prices.title": "估算价格",
    "spend.prices.lede": "此服务器大约每天从 models.dev 获取一次标价。只保留数字，不发送任何用量信息。",
    "spend.prices.switchOff": "关", // SHORT
    "spend.prices.switchOn": "开", // SHORT
    "spend.prices.refresh": "刷新", // SHORT
    "spend.prices.updated": "更新：{when} · {count} 个有价格的模型",
    "spend.prices.never": "尚未获取。",
    "spend.prices.failed": "上次刷新失败（{when}）：{reason}。继续使用之前的列表。",
    "spend.prices.inactive": "Spend 关闭期间暂停。",
    "spend.prices.off": "已关闭：新响应不附加估算。",
    "spend.prices.noFetch": "此服务器不获取价格（PIAYN_PRICES_URL）。",
    "spend.prices.refreshing": "正在刷新…",
    "spend.prices.matched": "已为 {total} 个 CLIProxyAPI 模型中的 {priced} 个找到价格",
    "spend.prices.unmatched": "{count} 个无价格的模型",
    "spend.prices.savedOn": "已开启估算价格。",
    "spend.prices.savedOff": "已关闭估算价格。",
    "spend.prices.refreshed": "已刷新：{count} 个有价格的模型",
    "spend.prices.refreshFailed": "无法刷新：{reason}。继续使用之前的列表。",
    "spend.priceErr.redirect": "价格列表返回了重定向",
    "spend.priceErr.http_error": "价格列表返回了错误",
    "spend.priceErr.too_large": "价格列表过大",
    "spend.priceErr.timeout": "价格列表未及时响应",
    "spend.priceErr.unreachable": "无法访问价格列表",
    "spend.priceErr.bad_json": "价格列表不是 JSON",
    "spend.priceErr.bad_shape": "价格列表不像 models.dev 的格式",
    "spend.priceErr.bad_url": "价格列表地址不被允许",
    "note.spend_session_stopped": "已停止：此会话达到了 token 上限（{used} / {limit} token）。",
    "note.spend_daily_stopped": "已停止：今天的 token 上限已用完（{used} / {limit} token）。",
    "spend.chip": "{used} / {limit}",
    "spend.chipSession": "此会话的 token 上限：已用 {used} / {limit} token",
    "spend.chipParent": "此会话所服务的会话的 token 上限：已用 {used} / {limit} token",
    "spend.chipDaily": "今天的 token 上限（所有会话）：已用 {used} / {limit} token",
    "spend.chipOver": "已达上限：提高上限前新消息会被拒绝。",
    "spend.limit.title": "Token 上限",
    "spend.limit.lede": "此会话开始以来使用的 token（含子代理）。达到上限时会停止正在进行的回答，并在提高上限前拒绝新消息。",
    "spend.limit.none": "此会话没有上限。",
    "spend.limit.used": "已用 {used} / {limit} token",
    "spend.limit.parent": "此会话所服务的会话有上限：已用 {used} / {limit} token。",
    "spend.limit.openParent": "打开该会话的用量",
    "spend.limit.daily": "今天的上限（所有会话）：已用 {used} / {limit} token。",
    "spend.limit.warn": "已用超过上限的 80%。",
    "spend.limit.over": "已达上限：提高上限前新消息会被拒绝。",
    "spend.limit.field": "此会话的 token 上限",
    "spend.limit.placeholder": "例如 2m 或 500k",
    "spend.limit.set": "设置", // SHORT
    "spend.limit.raise": "提高", // SHORT
    "spend.limit.remove": "不设上限", // SHORT
    "spend.limit.bad": "请输入 token 数，例如 2m 或 500k。",
    "spend.limit.saved": "Token 上限已设为 {limit} token。",
    "spend.limit.removed": "已取消 token 上限。",
    "spend.daily.title": "每日 token 上限",
    "spend.daily.lede": "今天（服务器时间）所有会话使用的 token。达到上限时会停止正在进行的回答，并在午夜或提高上限前拒绝新消息。",
    "spend.daily.none": "没有每日上限。",
    "spend.daily.used": "今天：已用 {used} / {limit} token",
    "spend.daily.field": "每日 token 上限",
    "spend.daily.saved": "每日上限已设为 {limit} token。",
    "spend.daily.removed": "已取消每日上限。",
    "spend.cacheReads": "上限中的缓存读取",
    "spend.cacheReads.count": "计入", // SHORT
    "spend.cacheReads.exclude": "不计入", // SHORT
    "spend.cacheReads.hint": "缓存读取是否计入上限。上面的合计始终包含它们。",
    "spend.cacheReads.saved": "已保存。",
    "spend.cmdUsage": "/spend 显示用量；/spend 2m 设置此会话的 token 上限；/spend off 取消。",

    // ---- subagents
    // Subagents (Stage 3.2h): a spawn's card and the reports card in the parent, the header pill, the list, a child's
    // parent line; the "subagents" switch in Settings > Extensions
    // Stage 3.4w: a delete confirmation's line (the open session's subagents are deleted with it)
    "sa.deleteChildren": "此会话的{count, plural, other {# 个子代理}}也会一并删除。",
    "sa.card": "子代理 {name}",
    "sa.open": "打开",
    "sa.openTitle": "打开子代理的会话",
    "sa.status.working": "工作中",
    "sa.status.idle": "空闲",
    "sa.status.failed": "失败",
    "sa.status.stopped": "已停止",
    "sa.status.deleted": "已删除",
    "sa.asked": "请求：{text}",
    "sa.report": "{count, plural, other {# 个子代理报告}}",
    "sa.reportStatus.answered": "已回答",
    "sa.reportStatus.failed": "失败",
    "sa.reportStatus.stopped": "已停止",
    "sa.reportCut": "只显示开头；其余内容在子代理的会话中",
    "sa.chip": "{count, plural, other {# 个子代理}}",
    "sa.chipWorking": "{count} 个中 {working} 个工作中",
    "sa.chipTitle": "此会话的子代理",
    "sa.parent": "子代理“{name}” · 来自 {title}",
    "sa.parentGone": "子代理“{name}”：启动它的会话已删除",
    "sa.list": "子代理",
    "sa.listLabel": "此会话的子代理",
    "sa.close": "关闭",
    "sa.none": "此会话没有子代理",
    "sa.menu": "子代理",
    "sa.group": "子代理",
    "err.subagents_in_worktree": "{count, plural, other {此会话的 # 个子代理或团队成员}}正在其工作树中工作：请先删除它们",
    "ext.subagents.title": "子代理",
    "ext.subagents.desc": "代理可以用 subagent 工具在同一项目中启动后台辅助会话；它们的回答会返回给代理。关闭后工具会被移除（正在运行的子代理仍会报告）。",
    // Stage 3.4s: a child on another model than the session's (the chip's tooltip on its card and list row)
    "sa.modelTitle": "使用与此会话不同的模型运行：{model}",
    // Stage 3.4v: a read-only subagent's chip (its card, its list row, its own parent line)
    "sa.readOnly": "只读", // SHORT
    "sa.readOnlyTitle": "此子代理只能读取：写入、编辑和其他命令都被阻止，且无法解除",

    // ---- teams
    // Agent Teams (Stage 3.3g): a team member's start card, the linked-session pill and list, a member's line under the
    // header, a team message's card, the paused bar and Continue; the "teams" switch in Settings > Extensions
    // Stage 3.4w: the sidebar's team marks (a member's row, a lead's: the row link's tooltip), a lead's delete confirmation
    "team.rowMember": "团队成员“{name}” · 负责人：{lead}",
    "team.rowLead": "团队负责人 · {count, plural, other {# 名成员}}",
    "team.deleteMembers": "在负责人工作树中工作的{count, plural, other {# 名团队成员}}（{names}）也会一并删除。",
    "team.deleteOthers": "{count, plural, other {# 名团队成员}}（{names}）会作为独立会话保留，但没有负责人后团队就结束了。",
    "team.card": "团队成员 {name}",
    "team.openTitle": "打开团队成员的会话",
    "team.status.working": "工作中",
    "team.status.idle": "空闲",
    "team.status.deleted": "已删除",
    "team.chip": "{count, plural, other {# 名团队成员}}",
    "team.chipLinked": "{count, plural, other {# 个关联会话}}",
    "team.chipTitle": "此会话的团队和子代理",
    "team.list": "团队",
    "team.listLinked": "关联会话",
    "team.listLabel": "此会话的关联会话",
    "team.group": "团队",
    "team.relay": "无人参与的消息 {sent}/{max}",
    "team.parent": "团队成员“{name}” · 负责人：{title}",
    "team.parentGone": "团队成员“{name}”：团队负责人已删除",
    "team.peers": "其他成员",
    "team.more": "+{count}",
    "team.from": "来自 {name}",
    "team.fromLead": "来自负责人",
    "team.to": "发给 {name}",
    "team.lead": "负责人",
    "team.cut": "只显示开头；导出中有完整消息",
    "team.paused": "团队在无人参与的情况下发送了 {max} 条消息，已暂停。请在团队的任一会话中写入，或继续。",
    "team.resume": "继续",
    "team.resumeTitle": "让团队重新可以发送消息",
    "team.resumed": "团队可以再次发送消息",
    "team.resumeFailed": "无法恢复团队",
    "ext.teams.title": "代理团队",
    "ext.teams.desc": "代理可以用 team 工具启动团队成员：同一项目中的独立会话，会显示在列表中，你也可以直接与其对话；负责人和成员相互发送消息。不会自动返回任何内容，无人参与发送 20 条消息后团队会暂停。关闭后工具会被移除（团队的会话保留）。",

    // ---- think-chip
    // the composer's thinking chip and its menu (Stage 3.6i)
    "tc.label": "推理级别：{level}",
    "tc.menu": "推理级别",

    // ---- thinking
    // /thinking's list (Stage 3.6h): what each level does, the list's head, the current level's mark
    "think.hint.off": "不思考，直接回答",
    "think.hint.minimal": "非常简短地思考",
    "think.hint.low": "轻度思考",
    "think.hint.medium": "适度思考",
    "think.hint.high": "深入思考（较慢）",
    "think.hint.xhigh": "更深入地思考（更慢）",
    "think.hint.max": "最深入地思考（最慢）",
    "think.listHead": "推理级别 · {model}",
    "think.now": "当前",
    "think.pickModel": "切换到支持推理的模型即可选择级别",
    "think.reasoningModels": "支持推理的模型",

    // ---- topbar
    // sidebar footer, top bar
    "status.idle": "空闲", // SHORT
    "status.working": "运行中", // SHORT
    "status.reconnecting": "重新连接中…", // SHORT
    "status.compacting": "压缩中…",
    "model.unset": "未设置模型",
    "model.none": "无",
    "settings.open": "设置",
    "logout": "退出登录",
    "topbar.menu": "菜单",

    // ---- viewer
    // 文件查看器 (Stage 2.4a)
    "viewer.open": "打开 {path}",
    "viewer.label": "文件查看器",
    "viewer.close": "关闭", // SHORT
    "viewer.copyPath": "复制路径",
    "viewer.copied": "已复制路径",
    "viewer.copyFailed": "无法复制",
    "viewer.up": "上级文件夹",
    "viewer.loading": "加载中…",
    "viewer.failed": "无法打开：{error}",
    "viewer.binary": "二进制文件，不显示 ({size})",
    "viewer.tooLarge": "文件太大，无法显示 ({size})。请让代理显示你需要的部分",
    "viewer.emptyDir": "空文件夹",
    "viewer.emptyFile": "(空文件)",
    "viewer.items": "{count, plural, other {# 项}}",
    "viewer.truncated": "{count, plural, other {仅显示前 # 项}}",
    "viewer.maskedName": "名称中含有已隐藏的密钥值，无法在此打开",
    "viewer.source": "源码", // SHORT
    "viewer.rendered": "预览", // SHORT
    "viewer.badImage": "不是可查看的图片 (png, jpeg, gif, webp)",
    "mention.label": "提及文件",
    "mention.loading": "正在加载文件…",
    "mention.none": "没有匹配的文件",
    "mention.failed": "无法加载文件列表",
    "mention.truncated": "文件太多：只搜索了部分列表",
    "cmd.label": "命令",
    "cmd.compact": "总结较早的消息以缩小上下文",
    "cmd.compact.args": "[要保留的内容]",
    "cmd.reset": "开始新的上下文，历史记录保留",
    "cmd.reset.args": "[交接说明]",
    "cmd.instructions": "查看或设置此会话的指令",
    "cmd.model": "切换此会话的模型",
    "cmd.model.args": "[名称 | default]",
    "cmd.thinking": "设置思考级别",
    "cmd.thinking.args": "[级别]",
    "cmd.stop": "停止当前运行",
    "cmd.changes": "逐个文件查看未提交的更改",
    "cmd.export": "将对话下载为 Markdown",
    "cmd.help": "列出命令",
    "cmd.needSession": "/{name} 需要先打开一个会话",
    "cmd.failed": "/{name} 失败：{error}",
    "cmd.noModel": "没有匹配“{query}”的模型",
    "cmd.modelSet": "模型：{model}",
    "cmd.modelFollow": "跟随默认模型",
    "cmd.modelPinned": "模型已固定，无法更改",
    "cmd.noThinking": "{model} 没有可选的思考级别",
    "cmd.badLevel": "思考级别可以是 {levels}",
    "cmd.thinkingSet": "思考级别：{level}",
    "cmd.notWorking": "没有正在运行的任务",
    "cmd.busy": "请等当前请求完成后再运行 /{name}",
    "cmd.kindTemplate": "模板",
    "cmd.kindSkill": "技能",
    "cmd.skillArgs": "[要做什么]",
    "cmd.expandedTemplate": "模板 /{name}",
    "cmd.expandedSkill": "技能 {name}",
    "err.outside_project": "此路径在项目之外",
    "err.no_such_file": "没有这个文件或文件夹",

    // ---- webhooks
    // Settings > Webhooks (Stage 3.2g): addresses other services post to, each post a message to one session
    // (GET / POST / DELETE /api/webhooks); the "webhooks" switch in Settings > Extensions
    "settings.webhooks": "Webhook", // SHORT
    "settings.webhooks.lede": "其他服务(GitHub、部署、监控)发送请求的地址。每次收到的内容会连同你的指示作为消息发到所选会话,并标记为数据。",
    "hook.off": "设置 > 扩展中 Webhook 已关闭:开启前所有地址都返回 404。你可以先创建 Webhook。",
    "hook.addTitle": "新建 Webhook",
    "hook.name": "名称",
    "hook.namePlaceholder": "例如:GitHub 推送",
    "hook.target": "会话",
    "hook.kind": "类型",
    "hook.kindGithub": "GitHub(签名)",
    "hook.kindGeneric": "通用(地址中含密钥)",
    "hook.instructions": "指示",
    "hook.instructionsPlaceholder": "例如:如果 CI 失败,找出原因并告诉我",
    "hook.addHint": "留空时,代理会用一行说明发生了什么。只能通过本服务器自己的地址接收(不会创建公开地址)。",
    "hook.add": "创建", // SHORT
    "hook.added": "已创建。地址只显示这一次。",
    "hook.noSessions": "没有会话",
    "hook.none": "还没有 Webhook。",
    "hook.loading": "正在加载…",
    "hook.loadFailed": "无法加载 Webhook。",
    "hook.saveFailed": "无法保存,请重试。",
    "hook.session": "会话:{title}",
    "hook.sessionGone": "其会话已不存在",
    "hook.posts": "已收到 {count} 次,最近 {when}",
    "hook.noPosts": "尚未收到",
    "hook.madeTitle": "请立即复制",
    "hook.madeHint": "之后不会再显示。如果丢失,请重新生成密钥。",
    "hook.url": "地址",
    "hook.secret": "密钥",
    "hook.githubHint": "在 GitHub 仓库的 Settings > Webhooks > Add webhook 中,把地址填入 Payload URL,把密钥填入 Secret。Content type 建议选 application/json。",
    "hook.copy": "复制", // SHORT
    "hook.copied": "已复制。",
    "hook.copyFailed": "无法复制,请从文本框中复制。",
    "hook.done": "完成", // SHORT
    "hook.rotate": "重新生成密钥", // SHORT
    "hook.rotateTitle": "重新生成密钥?",
    "hook.rotateBody": "{name}:当前密钥(以及通用 Webhook 的地址)将立即失效。需要在服务中填入新值。",
    "hook.rotated": "已生成新密钥。只显示这一次。",
    "hook.delete": "删除", // SHORT
    "hook.deleteTitle": "删除这个 Webhook?",
    "hook.deleted": "已删除。",
    "hook.cancel": "取消", // SHORT
    // Stage 3.4x: a hook edited in its card (POST /api/webhooks/<id>)
    "hook.edit": "编辑", // SHORT
    "hook.editTitle": "编辑 {name}",
    "hook.editHint": "地址和密钥保持不变。要更换它们,请重新生成密钥。",
    "hook.save": "保存", // SHORT
    "hook.saved": "已保存。",
    "hook.chooseSession": "选择一个会话",
    // Stage 3.4y: a GitHub hook's event filter (events in a create and an edit) and its ignored count
    "hook.events": "事件(GitHub)",
    "hook.eventsPlaceholder": "例如:push, pull_request.opened, workflow_run.completed",
    "hook.eventsHint": "留空则接收 GitHub 发送的所有事件。加上 .action 只接收该动作(pull_request.opened)。其他事件返回 200,不发到会话。也请在 GitHub 中选择事件。",
    "hook.eventsAll": "所有事件",
    "hook.eventsOnly": "仅 {list}",
    "hook.ignored": "已忽略 {count} 次",
    "ext.webhooks.title": "Webhook",
    "ext.webhooks.desc": "其他服务发到设置 > Webhook 中所建地址的内容,会作为消息发到会话。关闭时所有地址都返回 404。",
    "err.bad_webhook": "Webhook 内容无效。",
    "err.bad_webhook_name": "请为 Webhook 命名(最多 {max} 个字符)。",
    "err.webhook_too_long": "指示最多 {max} 个字符。",
    "err.no_such_webhook": "该 Webhook 已不存在。",
    "err.too_many_webhooks": "最多只能有 {max} 个 Webhook,请先删除一个。",
    "err.webhook_no_session": "该会话已不存在。",
    "err.bad_webhook_events": "事件是 GitHub 事件名,如 push 或 issues.opened,最多 {max} 个;只写 ping 不构成筛选(ping 总会被应答)。通用 Webhook 不能设置事件。",

    // ---- worktrees
    // per-session git worktrees (Stage 2.3b): the project menu's option, the header pill, Remove worktree, notes, errors
    "menu.removeWorktree": "移除工作树", // SHORT
    "worktree.option": "独立 git 工作树",
    "worktree.optionHint": "新会话各自拥有独立的 git 工作树和分支，多个会话可以并行工作而不互相覆盖",
    "worktree.pillTitle": "在独立 git 工作树中工作 · 分支 {branch}",
    "worktree.branchTitle": "git 分支 {branch}",
    "worktree.detachedTitle": "分离的 HEAD · 提交 {sha}（无分支）",
    "worktree.removeTitle": "移除工作树？",
    "worktree.removeYes": "移除", // SHORT
    "worktree.removeConfirm": "将删除“{title}”的工作树文件夹及其中未提交的更改。分支 {branch} 及其提交会保留。",
    "worktree.removed": "已移除工作树，分支 {branch} 保留",
    "worktree.removeFailed": "无法移除工作树：{error}",
    "worktree.fallback": "{error}。已改为在项目文件夹中启动普通会话。",
    "worktree.skipped": "{count, plural, other {# 个新文件}}太大，未复制到工作树",
    "note.worktree_created": "在分支 {branch} 的独立 git 工作树中工作。",
    "note.worktree_created_skipped": "在分支 {branch} 的独立 git 工作树中工作。{count, plural, other {# 个新文件}}太大，未复制。",
    "note.worktree_removed": "已移除工作树，分支 {branch} 保留，会话重新在项目文件夹中工作。",
    "err.worktree_unavailable": "此项目无法创建工作树：{reason}",
    "err.worktree_failed": "无法创建工作树",
    "err.worktree_remove_failed": "无法移除工作树",
    "err.no_worktree": "此会话没有工作树",
    "err.session_busy": "会话正在工作，请先停止",
    "err.bad_worktree": "工作树选项无效",
    "deny.not_git": "不是 git 仓库",
    "deny.not_toplevel": "不是 git 仓库的顶层文件夹",
    "deny.not_main": ".git 不是文件夹（其他仓库的工作树或子模块）",
    "deny.no_commits": "仓库还没有提交",
  };
})(typeof window !== "undefined" ? window : globalThis);
