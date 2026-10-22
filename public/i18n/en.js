// piayn UI dictionary: en. English.
// Same keys as ko.js (the source; its header documents the format: {name} placeholders, ICU-lite plurals
// {count, plural, one {# x} other {# xs}}, plain text only, SHORT keys). Keep every key and placeholder,
// in the same "// ---- <feature>" sections as ko.js (same order, same keys in each).
"use strict";
(function (root) {
  (root.PiaynLocales = root.PiaynLocales || {})["en"] = {
    // ---- appearance
    // appearance (Stage 2.5u): settings > Appearance (text size, width, density)
    "settings.appearance": "Appearance",
    "appearance.font": "Text size",
    "appearance.fontS": "Small", // SHORT
    "appearance.fontM": "Medium", // SHORT
    "appearance.fontL": "Large", // SHORT
    "appearance.width": "Content width",
    "appearance.widthNormal": "Normal", // SHORT
    "appearance.widthWide": "Wide", // SHORT
    "appearance.widthFull": "Full", // SHORT
    "appearance.density": "Density",
    "appearance.densityComfortable": "Comfortable", // SHORT
    "appearance.densityCompact": "Compact", // SHORT

    // ---- attachments
    "att.label": "Attach files",
    "att.title": "Attach files (pasting and drag-and-drop work too)",
    "att.titleNoVision": "Attach files (this model cannot see images; only their paths are sent)",
    "att.reading": "Preparing…",
    "att.uploading": "Uploading {percent}%",
    "att.retry": "Retry",
    "att.retryLabel": "Retry: {name}",
    "att.remove": "Remove attachment (the file stays in the project folder)",
    "att.removeLabel": "Remove attachment: {name}",
    "att.noProvider": "No provider is set up, so files cannot be attached",
    "att.sessionFailed": "Could not create a session: {error}",
    "att.loginRequired": "Sign-in required",
    "att.notSent": "{name} · the image was not sent to the model",
    "upload.err.too_large": "The file is too large (max 10 MB)",
    "upload.err.secret": "Refused: it contains a server secret",
    "upload.err.unscannable": "Refused: the secret scan could not finish",
    "upload.err.too_many": "This session has too many attachments (max 200)",
    "upload.err.too_many_attachments": "At most 10 attachments per message",
    "upload.err.busy": "Too many uploads at once. Try again shortly",
    "upload.err.not_found": "Attachment not found (deleted or changed)",
    "upload.err.not_plain": "The uploads folder is not a regular folder",
    "upload.err.bad_data": "Could not read the file",
    "upload.err.bad_attachment": "The attachment data is not valid",
    "upload.err.exists": "Too many files with the same name",
    "upload.err.network": "Upload failed: network error",
    "upload.err.fs": "Could not save the file on the server (see the server log)",
    "upload.failed": "Upload failed ({detail})",
    "error.unknown": "unknown error",

    // ---- branches
    // branch picker (Stage 3.1e): the header's branch pill opens it; switches the session's folder or makes a branch
    "branch.menu": "Switch branch…",
    "branch.title": "Branches",
    "branch.placeholder": "Filter, or type a new branch name",
    "branch.list": "Branches",
    "branch.current": "current",
    "branch.create": "Make branch {name} from {from}",
    "branch.inRoot": "checked out in the project folder",
    "branch.inSession": "in session {id}'s worktree",
    "branch.inSessionAny": "in a session's worktree",
    "branch.inOther": "checked out in another worktree",
    "branch.masked": "hidden: the name holds a secret",
    "branch.shared": "This session works in the project folder: switching changes it for {count} other session(s) too, and they are told.",
    "branch.sharedNone": "This session works in the project folder itself: switching changes its files.",
    "branch.ownWorktree": "This session has its own worktree: only it switches.",
    "branch.sharedWorktree": "This worktree is shared with {count} other session(s) (its owner and subagents): switching changes it for them too, and they are told.",
    "branch.dirty": "{count} file(s) have uncommitted changes: commit or undo them to switch (a new branch keeps them).",
    "branch.loading": "Loading branches…",
    "branch.empty": "No branch matches",
    "branch.more": "{count} more not shown: type to filter",
    "branch.busy": "The session is working: switch once it is done, or stop it.",
    "branch.switched": "Switched to {branch}",
    "branch.created": "Made {branch} and switched to it",
    "branch.failed": "Couldn't switch: {error}",
    "branch.loadFailed": "Couldn't list the branches: {error}",
    "branch.close": "Close",
    // Stage 3.2c: the current branch's upstream line, the /branch slash command
    "branch.trackEven": "Tracks {upstream}: up to date",
    "branch.trackAhead": "Tracks {upstream}: {ahead} ahead",
    "branch.trackBehind": "Tracks {upstream}: {behind} behind",
    "branch.trackBoth": "Tracks {upstream}: {ahead} ahead, {behind} behind",
    "branch.trackHint": "As of the last fetch (piayn never fetches)",
    "branch.cmdUsage": "After /branch, write a branch name or -c and a new name",
    "branch.cmdUnavailable": "This session's folder has no git branch to switch",
    "branch.cmdSame": "Already on {branch}",
    "branch.cmdNoSuch": "There is no branch {name}. To make it: /branch -c {name}",
    "cmd.branch": "Open the branch picker, or switch to the branch named (-c: make it)",
    "cmd.branch.args": "[name | -c new-name]",
    "note.branch_switched": "Switched the branch from {from} to {to}.",
    "note.branch_created": "Made the branch {to} from {from} and switched to it.",
    "note.branch_switched_by": "Session {session} switched this folder from {from} to {to}.",
    "err.branch_unavailable": "This session's folder is not the top of a git repository",
    "err.bad_branch": "That is not a valid branch name",
    "err.no_such_branch": "That branch doesn't exist anymore",
    "err.branch_exists": "A branch with that name already exists",
    "err.branch_in_use": "That branch is checked out in another worktree",
    "err.uncommitted_changes": "{count} file(s) have uncommitted changes: commit or undo them first",
    "err.sessions_busy": "Another session working in this folder is busy ({busy}): stop it first",

    // ---- changes
    // the Changes view (Stage 2.5a): GET /api/sessions/:id/changes*, POST /changes/revert
    "changes.open": "Changes", // SHORT
    "changes.openCount": "{count, plural, one {Changes: # changed file} other {Changes: # changed files}}",
    "changes.title": "Changes",
    "changes.close": "Close", // SHORT
    "changes.refresh": "Refresh",
    "changes.back": "Back to the list",
    "changes.filter": "Show",
    "changes.all": "All", // SHORT
    "changes.piOnly": "π only", // SHORT
    "changes.piOnlyTitle": "Only the files the agent wrote or edited in this session",
    "changes.loading": "Loading…",
    "changes.failed": "Couldn't load the changes: {error}",
    "changes.count": "{count, plural, =0 {No uncommitted changes} one {# uncommitted change} other {# uncommitted changes}}",
    "changes.countPi": "{count, plural, =0 {No files edited by the agent} one {# file edited by the agent} other {# files edited by the agent}}",
    "changes.none": "No uncommitted changes",
    "changes.nonePi": "The agent has not edited any file in this session",
    "changes.notGit": "Not a git repository: only the files the agent edited are listed",
    "changes.noCommits": "No commit yet: every file is new",
    "changes.more": "{count, plural, one {# more changed file is not listed} other {# more changed files are not listed}}",
    "changes.byPi": "Edited by the agent in this session",
    "changes.noChange": "no uncommitted change",
    "changes.masked": "Its path holds a hidden secret value, so it cannot be opened here",
    "changes.otherSession": "Open this session to view the file",
    "changes.status.M": "Modified",
    "changes.status.A": "Added",
    "changes.status.D": "Deleted",
    "changes.status.R": "Renamed",
    "changes.status.new": "New (untracked)",
    "changes.renamedFrom": "from {path}",
    "changes.diffFailed": "Couldn't load the diff: {error}",
    "changes.binary": "Binary file: no text diff",
    "changes.noDiff": "No text changes",
    "changes.truncated": "The diff is too long: only its start is shown",
    "changes.openFile": "Open file", // SHORT
    "changes.revert": "Revert", // SHORT
    "changes.revertTitle": "Revert {path}?",
    "changes.revertBody": "Its uncommitted changes are undone: the file goes back to how the last commit has it.",
    "changes.revertBodyNew": "It is new since the last commit: the file is deleted.",
    "changes.revertNote": "The agent is told with a note in the transcript. This can't be undone.",
    "changes.revertYes": "Revert", // SHORT
    "changes.revertCancel": "Cancel", // SHORT
    "changes.reverted": "Reverted {path}",
    "changes.revertedDeleted": "Reverted {path}: the new file was deleted",
    "changes.revertFailed": "Couldn't revert it: {error}",
    "note.file_reverted": "Reverted {path} to the last commit.",
    "note.file_reverted_deleted": "Reverted {path}: it was new since the last commit and is deleted.",
    "err.no_such_change": "That file has no uncommitted changes anymore",
    "err.not_revertible": "This file can't be reverted here ({reason}): use git",
    "err.git_failed": "git failed. Try again",
    "deny.renamed": "it was renamed",
    "deny.conflict": "it has a merge conflict",
    "deny.folder": "it is a nested repository",

    // ---- chat
    // chat log
    "chat.thinking": "Thinking…",
    "live.working": "Working…",
    "live.retrying": "Retrying",
    "live.retryingCompaction": "Retrying the summary",
    "live.compacting": "Compacting context…",
    "live.retryIn": "in {seconds}s",
    "live.retryTitle": "Attempt {attempt}, after: {error}",
    "queue.metaSteer": "Waiting to steer",
    "queue.metaFollowUp": "Queued",
    "queue.metaOther": "Waiting",
    "queue.withdraw": "Cancel sending",
    "queue.alreadySent": "Already delivered to the agent, so it cannot be canceled",
    "queue.withdrawFailed": "Could not cancel: {error}",
    "code.copy": "Copy", // SHORT
    "code.copyLabel": "Copy code",
    "code.copied": "Copied", // SHORT
    "menu.export": "Export Markdown", // SHORT
    "export.failed": "Could not export: {error}",
    "answer.copy": "Copy answer",
    "answer.speedTps": "{tps} tok/s",
    "answer.speedTtft": "TTFT {time}",
    "answer.speedTitleTps": "{tps} tokens/s",
    "answer.speedTitleTtft": "first token after {time}",
    "answer.speedTitleOutput": "{count, plural, one {# output token} other {# output tokens}}",
    "thinking.label": "Thinking", // SHORT
    "thinking.live": "Thinking…", // SHORT
    "log.jumpLatest": "Jump to the latest message",
    "log.jumpLatestShort": "Latest", // SHORT
    "log.loadEarlier": "Load earlier messages",
    "log.loadingEarlier": "Loading…",
    "log.loadEarlierFailed": "Could not load earlier messages: {error}",
    "settings.thinking": "Thinking",
    "settings.thinkingHint": "Whether the model's reasoning shows in the conversation. It is folded once the answer starts.",
    "settings.thinkingShow": "Show", // SHORT
    "settings.thinkingHide": "Hide", // SHORT
    "code.copyFailed": "Copy failed", // SHORT
    "code.fold": "Collapse", // SHORT
    "code.expand": "{count, plural, one {Show all # line} other {Show all # lines}}",
    "tool.verb.bash": "Run", // SHORT
    "tool.verb.read": "Read", // SHORT
    "tool.verb.write": "Write", // SHORT
    "tool.verb.edit": "Edit", // SHORT
    "tool.verb.generic": "Tool", // SHORT
    "tool.badge.error": "Failed", // SHORT
    "tool.badge.interrupted": "Interrupted", // SHORT
    "tool.badge.aborted": "Stopped", // SHORT
    "tool.newFile": "New file content",
    "tool.editN": "Change {n}/{total}",
    "tool.running": "(running…)",
    "tool.noOutput": "(no output)",
    "tool.verb.codemode": "Script", // SHORT
    "tool.calls": "{count, plural, one {# tool call} other {# tool calls}}",
    "tool.callsLabel": "Tool calls made by the script ({n})",
    "tool.callsDropped": "{count, plural, one {# more call not shown} other {# more calls not shown}}",
    "tool.call.cancelled": "Cancelled", // SHORT
    "tool.call.running": "Running", // SHORT
    "tool.call.pending": "Waiting", // SHORT
    "tool.call.ok": "Done", // SHORT
    "tool.script": "Script",
    "tool.output": "Output",
    "tool.showFull": "Show full output",
    "tool.showFullFailed": "Could not load the full output: {error}",
    "tool.fullCut": "(only the first 1 MB is shown)",
    "tool.callCut": "(only the last 2,000 characters are shown)",
    "tool.image": "Image {n}",
    "tool.imageFailed": "Image {n} could not be shown",
    "tool.images": "{count, plural, one {# image} other {# images}}", // SHORT
    "toolGroup.read": "{count, plural, one {read # file} other {read # files}}",
    "toolGroup.edit": "{count, plural, one {edited # file} other {edited # files}}",
    "toolGroup.write": "{count, plural, one {wrote # file} other {wrote # files}}",
    "toolGroup.bash": "{count, plural, one {ran # command} other {ran # commands}}",
    "toolGroup.codemode": "{count, plural, one {ran # script} other {ran # scripts}}",
    "toolGroup.other": "{count, plural, one {used {name}} other {used {name} # times}}",
    "toolGroup.sep": ", ",
    "toolGroup.failed": "{count} failed", // SHORT
    "toolGroup.interrupted": "{count} interrupted", // SHORT
    "diff.label": "Changes",
    "diff.more": "… {count, plural, one {# more line} other {# more lines}}",

    // ---- cliproxy
    // settings > providers: the CLIProxyAPI card
    "pv.lede": "Enter the CLIProxyAPI address and API key to load every model you can use.",
    "pv.urlLabel": "CLIProxyAPI address",
    "pv.urlHint": "You can leave out /v1",
    "pv.keyLabel": "API key",
    "pv.keyPlaceholder": "API key",
    "pv.keyPlaceholderStored": "Using the stored key",
    "pv.keyHintEnv": "Read from the environment variable {name}",
    "pv.keyHintStored": "Key stored · enter a new key only to change it",
    "pv.keyHintNew": "The API key of CLIProxyAPI",
    "pv.load": "Load models",
    "pv.reload": "Reload",
    "pv.loading": "Loading…",
    "pv.loadingMeta": "Fetching the model list from CLIProxyAPI… (up to 15 s)",
    "pv.start": "Start chatting",
    "pv.modelTitle": "Default model",
    "pv.modelHint": "Applies to every session from the next message.",
    "pv.searchPlaceholder": "Search models (name, ID, provider)",
    "pv.searchLabel": "Search models",
    "pv.help.summary": "Where is the key stored?",
    "pv.help.p1": "The key is stored only in this server's {path} file (mode 600) and is never sent back to the browser. It goes only to the CLIProxyAPI address you entered, when the model list is fetched and when you chat. Redirects are not followed.",
    "pv.help.p2": "With --auth off (the default), anyone on an allowed device (this computer, Tailscale) can change this setting. Nobody can read the stored key back, and changing the address requires entering the key again.",
    "pv.notFetched": "No models loaded yet",
    "pv.count": "{count, plural, one {# model} other {# models}}",
    "pv.fetchedJustNow": "loaded just now",
    "pv.fetchedAgo": "loaded {time}",
    "pv.fetchedYesterday": "loaded yesterday at {time}",
    "pv.usingLastGood": "still using the last good list",
    "pv.refreshDirty": "To use the changed address or key, press ‘Load models’",
    "pv.refreshTitle": "Fetch the list again with the stored address and key",
    "pv.configUnusable": "The settings cannot be used: {error}",
    "pv.legacyExternal": "models.json is set by PIAYN_MODELS_JSON, so it can only be viewed here.",
    "pv.legacyHand": "A hand-written models.json is in use. Saving here switches to settings managed by piayn (the old file is kept as .bak).",
    "pv.legacyHandEnv": "A hand-written models.json is in use (key: environment variable {name}). Saving here switches to settings managed by piayn (the old file is kept as .bak).",
    "pv.savedMissing": "The saved model {saved} is not in the new list, so {current} is used.",
    "pv.lockFlag": "Pinned to {model} by the --model flag. To change it, restart the server without the flag",
    "pv.lockEnv": "Pinned to {model} by the PIAYN_MODEL environment variable. To change it, restart the server without the variable",
    "pv.emptyList": "Enter the address and key and press ‘Load models’; the models appear here.",
    "pv.noMatch": "No models match ‘{query}’",
    "pv.loaded": "{count, plural, one {Loaded # model} other {Loaded # models}}. Default model: {model}",
    "pv.changes": "{added} added, {removed} removed",
    "pv.noChanges": "no changes",
    "pv.hiddenConfirm": "{model} is not a chat model (image, voice or video). The next message of every session may fail. Make it the default model?",
    "pv.hiddenTitle": "Not a chat model",
    "pv.hiddenYes": "Make default", // SHORT
    "pv.modelChanged": "The default model is now {model}. It applies from the next message.",
    "pv.hiddenWarn": "not a chat model, so chats may fail",
    "pv.tag.vision": "Images", // SHORT
    "pv.tag.reasoning": "Reasoning", // SHORT
    "pv.tag.hidden": "Non-chat", // SHORT
    "model.tag.codeMode": "code", // SHORT
    "pv.group.other": "Other",
    "pv.group.hidden": "Non-chat models",
    "pv.group.hiddenFull": "Non-chat models (image, voice, video)",
    "pv.group.label": "{label} · {count, plural, one {# model} other {# models}}",
    "pv.warn.short_key": "The key is shorter than {min} characters, so it is not masked in output and logs",
    "pv.warn.thinking_unused": "This model does not use the reasoning setting (--thinking {level})",
    "pv.err.invalid_url": "The address is not valid. Enter an address starting with http:// or https://",
    "pv.err.key_required": "Enter the API key",
    "pv.err.key_required_base": "A changed address needs the API key again",
    "pv.err.bad_key": "The API key must be letters, digits and symbols without spaces (at most 512 characters)",
    "pv.err.unreachable": "Could not connect to CLIProxyAPI. Check the address and that the server is running",
    "pv.err.timeout": "No response within {seconds} s, canceled",
    "pv.err.unauthorized": "The API key was rejected. Check the key",
    "pv.err.redirect": "The address redirects elsewhere. Enter the final address directly (the key is never sent to a redirect)",
    "pv.err.http_error": "CLIProxyAPI returned an error",
    "pv.err.http_error_status": "CLIProxyAPI returned an error (HTTP {status})",
    "pv.err.too_large": "The model list response is too large and was not accepted",
    "pv.err.bad_json": "The response is not JSON. Check that the address points to CLIProxyAPI",
    "pv.err.bad_shape": "Unknown model list format",
    "pv.err.empty": "The list has no models",
    "pv.err.busy": "Already loading",
    "pv.err.unconfigured": "Save an address and an API key first",
    "pv.err.managed_externally": "models.json is set by PIAYN_MODELS_JSON and cannot be changed here",
    "pv.err.model_pinned": "The model is pinned by --model / PIAYN_MODEL",
    "pv.err.model_pinned_to": "The model is pinned to {model} by --model / PIAYN_MODEL",
    "pv.err.unknown_model": "This model is not in the list. Load the list again",
    "pv.err.fs": "Could not save the settings (see the server log)",
    "pv.err.network": "Could not connect to the piayn server",
    "pv.err.generic": "Could not load the model list ({code})",

    // ---- composer
    "composer.placeholder": "Type a message",
    "composer.label": "Message",
    "composer.attachments": "Attachments",
    "composer.hint": "Enter to send · Shift+Enter for a new line",
    "composer.busySteer": "Working · a message now goes into the next step",
    "composer.busyFollowUp": "Working · a message now runs when this one ends",
    "composer.pasteHint": "Pasted text goes out in full where its [Pasted #…] placeholder is",
    "composer.pasteNotKept": "This browser has no room to keep the pasted text after a reload",
    "chat.showMore": "Show more",
    "chat.showLess": "Show less",
    "send": "Send",
    "send.waitUpload": "You can send once the uploads finish",
    "send.fixFailed": "Remove or retry the failed attachments",
    "send.noProvider": "No provider is set up, so messages cannot be sent",
    "send.kept": "{message} (what you typed is kept)",
    "send.failed": "Sending failed: {error} (your text and attachments are kept)",
    "send.imagesSkipped": "This model does not take images, so only the file paths were sent",
    "send.modelUnavailable": "CLIProxyAPI does not offer the selected model ({model})",
    "send.blockReason": "Set up a provider first",
    "send.err.message_too_large": "The message is too long; send it in parts",
    "send.err.text_required": "There is nothing to send",
    "send.err.bad_json_body": "The server could not read the request",
    "send.err.input_unscannable": "The message is too large to check for secrets; send it in parts",
    "send.err.queue_full": "The queue is full (max {max}); wait or withdraw some",

    // ---- empty
    // empty state
    "empty.title": "What shall we do?",
    "empty.noModel": "No model is set up",
    "empty.setupCta": "Set up a provider",
    "chip.summarize": "Summarize the structure of this repository",
    "chip.fixTests": "Find the failing tests and fix them",
    "chip.readmeInstall": "Add installation steps to the README",
    "chip.reviewCommits": "Review the changes in the recent commits",

    // ---- extensions
    // Settings > Extensions (Stage 3.1a): on/off switches of optional features (GET / POST /api/extensions); a switch's
    // texts are ext.<id>.title / ext.<id>.desc
    "settings.extensions": "Extensions", // SHORT
    "settings.extensions.lede": "Turn optional features on or off. A change applies from each session's next message.",
    "ext.on": "On", // SHORT
    "ext.off": "Off", // SHORT
    "ext.stateOn": "on",
    "ext.stateOff": "off",
    "ext.note.default": "Default: {state}",
    "ext.note.changed": "Changed (default: {state})",
    "ext.loading": "Loading…",
    "ext.loadFailed": "Could not load the extensions.",
    "ext.none": "No extensions to turn on or off.",
    "ext.saveFailed": "Could not save. Please try again.",
    "ext.savedOn": "{name}: on. Applies from each session's next message.",
    "ext.savedOff": "{name}: off. Applies from each session's next message.",
    "ext.context-files.title": "Project context files (AGENTS.md / CLAUDE.md)",
    "ext.context-files.desc": "Adds the AGENTS.md / CLAUDE.md files from the session's folder up to the project root to the system prompt.",
    "err.unknown_extension": "There is no such extension.",
    "err.bad_extension": "The extension request was not valid.",

    // ---- files
    // the Files tile (Stage 3.1d): tree, Go to file, Alt+E
    "files.open": "Files", // SHORT
    "files.title": "Files",
    "files.goTo": "Go to file",
    "files.showHidden": "Hidden", // SHORT
    "files.fold": "Fold every folder",
    "files.refresh": "Refresh",
    "files.close": "Close", // SHORT
    "files.matches": "Matching files",
    "files.loading": "Loading…",
    "files.empty": "Empty folder",
    "files.more": "Only the first {count} are listed",
    "files.failed": "Could not read the folder: {error}",
    "files.listing": "Listing the files…",
    "files.listFailed": "Could not get the file list",
    "files.found": "{count, plural, one {# match} other {# matches}}",
    "files.noMatch": "No matching files",
    "files.hidden": "{count, plural, one {# hidden entry} other {# hidden entries}} (turn on Hidden to see)",
    "files.hiddenGit": "{count, plural, one {# hidden or git-ignored entry} other {# hidden or git-ignored entries}} (turn on Hidden to see)",
    "files.dirChanged": "Holds changed files",
    "files.deleted": "{count, plural, one {# deleted file} other {# deleted files}}",
    "files.deletedOpen": "See them in Changes",
    "files.marksMore": "{count, plural, one {# more change not marked} other {# more changes not marked}}",
    "keys.files": "Open or close the file tree",
    "err.not_a_folder": "Not a folder",

    // ---- find
    // find in session (Stage 2.5i): #find, Ctrl+F / ⌘F, the session menu, GET /api/sessions/:id/search
    "find.open": "Find in session",
    "find.label": "Find in this session",
    "find.placeholder": "Find in messages, commands, files…",
    "find.prev": "Older match (Enter)",
    "find.next": "Newer match (Shift+Enter)",
    "find.close": "Close find (Esc)",
    "find.searching": "Searching…", // SHORT
    "find.none": "No matches", // SHORT
    "find.count": "{index} of {total}", // SHORT
    "find.total": "{count, plural, one {# match} other {# matches}}", // SHORT
    "find.newest": "The newest {count} can be stepped through",
    "find.failed": "Couldn't search: {error}",
    "find.badQuery": "Type 1 to {max} characters to find",
    "find.notShown": "Not in the loaded history", // SHORT
    "find.you": "You",
    "find.pi": "π",
    "find.thinking": "Thinking",
    "find.note": "Note",
    "find.tool": "Tool",

    // ---- fork
    // fork (Stage 2.3e): a new session that branches off at an answer, and its lineage
    "fork.action": "Fork", // SHORT
    "fork.menu": "Fork from this answer",
    "fork.here": "Fork from here",
    "fork.worktree": "Own git worktree",
    "fork.worktreeHint": "The fork gets a git worktree and branch of its own, starting from this session's files",
    "fork.from": "Forked from “{title}”",
    "fork.fromGone": "Forked from a deleted session",
    "fork.rowTitle": "Forked from {title}",
    "fork.failed": "Could not fork: {error}",
    "fork.fallback": "{error}. Forked without a worktree; the fork works in the project folder.",
    "err.not_forkable": "Only an answer that called no tools can be forked",
    "err.no_such_entry": "This session has no such message",
    "err.bad_entry": "Invalid message id",

    // ---- goals
    // "done when" goals (Stage 2.5j): POST /api/sessions/:id/goal, #goal-chip, /until, the goal notes
    "menu.goal": "Done when…",
    "cmd.until": "Keep going until a check command passes, such as bun test (5 checks at most)",
    "cmd.until.args": "[command]",
    "goal.chip": "Until: {command}", // SHORT
    "goal.chipTries": "Until ({tries}/{max}): {command}", // SHORT
    "goal.chipChecking": "Checking: {command}", // SHORT
    "goal.chipTitle": "Done when {command} passes: it runs after each answer, and while it fails the agent keeps going ({tries} of {max} checks used). Click to change or drop it.",
    "goal.title": "Done when — {title}",
    "goal.lead": "After each of the agent's answers, this command runs in the session's folder (in the sandbox). Exit code 0: done. Otherwise the agent gets the end of its output and keeps going, 5 checks at most.",
    "goal.leadDrop": "Leave it empty to drop the goal. Stop drops it too.",
    "goal.leadStop": "Stop drops the goal.",
    "goal.label": "Check command",
    "goal.placeholder": "bun test",
    "goal.save": "Set goal", // SHORT
    "goal.set": "The agent keeps going until {command} passes",
    "goal.dropped": "Goal dropped",
    "err.bad_goal": "Say which command has to pass, such as bun test",
    "err.goal_secret": "The command holds a secret value",
    "err.goal_masked": "Hidden parts ([REDACTED]) are still in the command; type the real values again or remove them, then save",
    "note.goal_set": "Goal: keep going until {command} passes ({max, plural, one {# check} other {# checks}} at most).",
    "note.goal_dropped": "Dropped the goal {command}.",
    "note.goal_met": "{command} passes (check {tries} of {max}): the goal is met.",
    "note.goal_gave_up": "{command} still fails after {max, plural, one {# check} other {# checks}}: stopped checking.",
    "note.goal_failed": "{command} failed (exit code {code}, check {tries} of {max}); the agent keeps going.",
    "note.goal_cut_off": "{command} was cut off by a server restart (check {tries} of {max}); it runs again after the next answer.",
    "note.goal_output": "Show the output", // SHORT

    // ---- language
    "lang.name": "English",
    "lang.label": "Language",

    // ---- launcher
    // the launcher (Stage 2.5u): Ctrl+K / ⌘K, #launcher
    "launcher.title": "Search sessions, projects and actions",
    "launcher.button": "Search sessions, projects and actions ({keys})",
    "launcher.placeholder": "Type to search…",
    "launcher.results": "Results",
    "launcher.empty": "Nothing matches",
    "launcher.move": "move", // SHORT
    "launcher.open": "open", // SHORT
    "launcher.close": "close", // SHORT
    "launcher.prefixes": "> actions · @ sessions · # projects",
    "launcher.kindSession": "Session", // SHORT
    "launcher.kindProject": "Project", // SHORT
    "launcher.kindAction": "Action", // SHORT
    "launcher.settings": "Settings: {tab}",
    "launcher.archived": "Archived",

    // ---- linked-models
    // Settings > Models' card "Subagent and team member models" (Stage 3.4r): the models a subagent or a team member
    // may run on besides its session's own (public/app.d/subagent-models.js)
    "sml.title": "Subagent and team member models",
    "sml.hint": "Subagents and team members run on their session's model. The agent may also pick one of the models chosen here. Other models may cost differently.",
    "sml.none": "None chosen: subagents and team members use their session's model only.",
    "sml.some": "{count, plural, one {# model can be picked: {names}} other {# models can be picked: {names}}}",
    "sml.pinned": "The server pins every session's model with --model, so this list is not used now.",
    "sml.gone": "Unavailable", // SHORT
    "sml.goneGroup": "Not in the model list",
    "sml.failed": "Could not load the list: {error}",
    "sml.saveFailed": "Could not save: {error}",
    "sml.search": "Search models",
    "sml.err.bad": "The model list is not valid. Up to 50 models can be chosen.",

    // ---- login
    "login.tokenPlaceholder": "Login token (piayn token)",
    "login.tokenLabel": "Login token",
    "login.submit": "Sign in", // SHORT
    "login.failed": "Could not sign in",
    "login.invalidToken": "The token is not valid",
    "login.tooMany": "Too many attempts. Try again in a minute",

    // ---- mcp
    // Settings > Extensions switch (Stage 3.7b); Settings > MCP's texts come with Stage 3.7h
    "ext.mcp.title": "MCP servers",
    "ext.mcp.desc": "Sessions can use the tools of MCP servers you add and approve in Settings > MCP: stdio servers run on this machine outside the sandbox with your user's rights; remote servers are reached from this server. Off: no MCP server runs and no MCP tool is offered; the list can still be edited.",

    // ---- memory
    // Settings > Memory (Stage 3.1b): a project's notes (GET / POST / DELETE /api/memory/<project>); the agent's
    // proposals wait for approval; the header's #mem-chip; the "memory" switch in Settings > Extensions
    "settings.memory": "Memory", // SHORT
    "settings.memory.lede": "Notes about a project that its sessions get in their system prompt. The agent proposes notes; a proposal reaches the sessions only once you approve it.",
    "mem.project": "Project",
    "mem.projectPending": "{name} ({count} waiting)",
    "mem.off": "Memory is turned off in Settings > Extensions: the agent cannot propose notes and sessions do not get them. The notes are kept.",
    "mem.loading": "Loading…",
    "mem.loadFailed": "Could not load the notes.",
    "mem.noProjects": "Add a project first: notes belong to a project.",
    "mem.pending": "Waiting for approval ({count})",
    "mem.pendingNone": "No proposals wait.",
    "mem.approved": "Approved notes ({count} of {max})",
    "mem.approvedNone": "No approved notes yet.",
    "mem.byAgent": "Proposed by the agent · {when}",
    "mem.byUser": "Added by you · {when}",
    "mem.approve": "Approve", // SHORT
    "mem.edit": "Edit", // SHORT
    "mem.reject": "Reject", // SHORT
    "mem.delete": "Delete", // SHORT
    "mem.save": "Save", // SHORT
    "mem.cancel": "Cancel", // SHORT
    "mem.editLabel": "Note text (Ctrl+Enter saves, Esc cancels)",
    "mem.deleteTitle": "Delete this note?",
    "mem.approved.done": "Approved. Sessions of this project get it from their next message.",
    "mem.rejected.done": "Rejected.",
    "mem.deleted.done": "Deleted.",
    "mem.saved": "Saved.",
    "mem.added": "Added. Sessions of this project get it from their next message.",
    "mem.saveFailed": "Could not save. Please try again.",
    "mem.addLabel": "Add a note",
    "mem.addPlaceholder": "For example: run the tests with bun test",
    "mem.addHint": "One or two sentences. Your own notes are approved at once.",
    "mem.add": "Add", // SHORT
    "mem.open": "Memory",
    "mem.chip": "{count} to approve", // SHORT
    "mem.chipTitle": "{count, plural, one {# memory note waits} other {# memory notes wait}} for your approval. Click to review.",
    "ext.memory.title": "Memory (project notes)",
    "ext.memory.desc": "The agent can propose notes about the project; the ones you approve in Settings > Memory are added to the system prompt of the project's sessions.",
    "err.bad_memory": "Write the note's text.",
    "err.memory_too_long": "A note is {max} characters at most.",
    "err.no_such_memory": "That note no longer exists.",
    "err.too_many_memories": "A project keeps {max} approved notes at most. Delete one first.",
    "err.too_many_proposals": "{max} proposals are already waiting.",
    "err.memory_exists": "The project has this note already.",
    // Stage 3.2f: changes proposed to notes in force (the tab), the part of the agent's remember card under the call
    "mem.change.update": "New text proposed for note [{id}]",
    "mem.change.remove": "Forgetting note [{id}] proposed",
    "mem.change.removed": "Removed. Sessions of this project no longer get it.",
    "mem.call.add": "The agent proposes this note for the project's later sessions:",
    "mem.call.update": "The agent proposes new text for note [{id}] (the old text stays in force until you approve):",
    "mem.call.remove": "The agent proposes forgetting note [{id}] (it stays in force until you approve):",
    "mem.call.approved": "Approved: later sessions of this project get this note.",
    "mem.call.edited": "Approved with your edits:",
    "mem.call.applied": "Approved: the note has the new text.",
    "mem.call.removed": "Removed from memory.",
    "mem.call.kept": "Not applied: the note stays as it is.",
    "mem.call.replaced": "A newer proposal for this note took its place.",
    "mem.call.gone": "Rejected, or no longer in memory.",
    "mem.call.badge.waiting": "Waiting", // SHORT
    "mem.call.badge.approved": "Approved", // SHORT
    "mem.call.badge.edited": "Approved, edited", // SHORT
    "mem.call.badge.applied": "Applied", // SHORT
    "mem.call.badge.removed": "Removed", // SHORT
    "mem.call.badge.kept": "Not applied", // SHORT
    "mem.call.badge.replaced": "Replaced", // SHORT
    "mem.call.badge.gone": "Not in memory", // SHORT
    "err.memory_changed": "This note changed since you looked. Check it again.",

    // ---- meter
    // usage meter (top bar)
    "meter.text": "In {input} · Out {output}",
    "meter.cache": "Cache {tokens}",
    "meter.ctx": "Context {used} / {window} tokens ({pct}) · as of the last response; later messages are estimated",
    "meter.ctxUnknown": "Context about {used} tokens (the model's context size is unknown)",
    "meter.compact": "Auto-summary from {tokens} tokens",
    "meter.detail": "Input {input} · Output {output} · Cache read {cacheRead} · Cache write {cacheWrite}",
    "meter.cost": "Estimated cost ≈{cost} at list prices (not what a subscription pays)",
    "meter.unpriced": "{tokens} tokens at an unknown price are not in the estimate",
    "meter.cacheHit": "Cache hit {pct} (cache reads / all input tokens)",
    "meter.clickCompact": "Click to compact the context now",

    // ---- model-picker
    // model picker (composer chip)
    "model.chip_title": "This session's model",
    "model.chip_label": "This session's model: {model}",
    "model.search": "Search models",
    "model.follow_default": "Follow default ({model})",
    "model.following": "Default",
    "model.follow_project": "Follow project default ({model})",
    "model.following_project": "Project default",
    "model.set_default": "Make default",
    "model.default_saved": "Default model changed to {model}",
    "model.thinking": "Thinking",
    "model.empty": "No provider is set up",
    "model.no_match": "No model matches “{query}”",
    "model.pinned": "Pinned to {model} with --model",
    "model.manage": "Manage providers",
    "model.load_failed": "Could not load the models: {error}",
    "model.change_failed": "Could not change the model: {error}",
    "model.choose": "No default model. Choose a model to use.",
    "model.choose_link": "Choose model",
    "model.sign_in_link": "Sign in",
    "model.list_label": "Models",
    "model.favorites": "Favorites",
    "model.star": "Add {model} to favorites",
    "model.unstar": "Remove {model} from favorites",
    "model.favorite_failed": "Could not save the favorite: {error}",

    // ---- notes
    // notes the server adds to the chat
    "note.model_error": "Model error: {message}",
    "note.aborted": "Stopped.",
    "note.resumed": "Answer was cut off by a server restart; it was requested again.",
    "note.cut_off": "Answer was cut off; it was not retried.",
    "note.compaction": "Older messages were summarized.",
    "note.reset": "Started a fresh context.",
    "note.reset_handoff": "Started a fresh context. Handoff note:",
    "note.compaction_summary": "Show the summary",
    "stop": "Stop",
    "stop.withQueue": "Stop (queued messages are canceled too)",
    "stop.failed": "Could not stop: {error}",
    "queue.groupLabel": "When sending while it works",
    "queue.steer": "Steer", // SHORT
    "queue.steerTitle": "Delivered right away, in the middle of the current task (after the next tool run)",
    "queue.followUp": "Queue", // SHORT
    "queue.followUpTitle": "Runs in order after the current task ends",
    "queue.cancelAll": "Cancel all", // SHORT
    "queue.count": "{count, plural, one {# queued} other {# queued}}",
    "esc.hint": "Press Esc again to stop",
    "esc.hintQueue": "{count, plural, one {Press Esc again to stop (the queued message is canceled too)} other {Press Esc again to stop (the # queued messages are canceled too)}}",
    "setup.bar": "No provider is set up, so messages cannot be sent.",
    "setup.link": "Set up", // SHORT

    // ---- pip
    // PiP (Stage 3.3h): the owner's assistant over every session; the "pip" switch in Settings > Extensions (the panel: Stage 3.3i)
    "ext.pip.title": "PiP assistant",
    "ext.pip.desc": "An assistant over every session (Pi in Pocket): it reads, starts, messages, follows, stops and archives sessions for you, and reports back when runs end. Off: PiP is hidden and takes no message; its reports and schedules wait.",
    "err.pip_off": "PiP is turned off in Settings > Extensions",
    // the panel (Stage 3.3i): a floating window / bottom sheet, Alt+A, /pip, a session's ⋯
    "pip.title": "PiP",
    "pip.open": "Open PiP",
    "pip.close": "Close PiP",
    "pip.working": "working",
    "pip.unread": "new answer",
    "pip.ask": "Ask PiP…",
    "pip.send": "Send",
    "pip.stop": "Stop PiP",
    "pip.fresh": "Start fresh",
    "pip.freshTitle": "Start PiP fresh?",
    "pip.freshBody": "PiP forgets this conversation (the messages stay above a mark). Its follows and schedules go on.",
    "pip.cancel": "Cancel",
    "pip.loading": "Loading…",
    "pip.welcome": "PiP looks after your sessions: it can read them, start new ones, send them messages, follow them and tell you when they finish. Ask it in plain words, or name a session by its #number.",
    "pip.suggest.status": "What are my sessions doing?",
    "pip.suggest.start": "Start a session in my project to fix the failing tests",
    "pip.suggest.follow": "Tell me when the working sessions finish",
    "pip.steps": "{count, plural, one {# step} other {# steps}}",
    "pip.stepsFailed": "{count} failed",
    "pip.tool.sessions": "session list",
    "pip.tool.session_read": "read a session",
    "pip.tool.session_start": "start a session",
    "pip.tool.session_send": "send a message",
    "pip.tool.session_follow": "follow a session",
    "pip.tool.session_stop": "stop a session",
    "pip.tool.session_archive": "archive a session",
    "pip.tool.session_schedule": "schedule a message",
    "pip.reports": "Report · {count, plural, one {# session} other {# sessions}}",
    "pip.status.answered": "answered",
    "pip.status.finished": "finished",
    "pip.status.stopped": "stopped",
    "pip.status.failed": "failed",
    "pip.status.gone": "deleted",
    "pip.attachments": "{count, plural, one {# attachment} other {# attachments}}",
    "pip.via": "via PiP",
    "pip.askAbout": "Ask PiP about this",
    "pip.full": "Too many live panels in this tab; close one and try again",
    "pip.failed": "PiP: {error}",
    "pip.gone": "PiP was deleted; open it again to start a new one",
    "pip.notSent": "Not sent to PiP (see the panel)",
    "pip.resize": "PiP window size and place",
    "pip.resizeHelp": "Drag an edge or use the arrow keys to resize; drag the header or use Shift+arrows to move. Double-click this grip for the default size; Home also puts it back in place",
    "pip.dock": "Put back (bottom right)",
    "pip.model": "PiP's model: {model}",
    "pip.modelFollow": "Follow the default ({model})",
    "pip.modelSearch": "Search models",
    "pip.modelMenu": "Choose PiP's model",
    "pip.compact": "Compact PiP's context",
    "pip.compactTitle": "Compact PiP's context?",
    "pip.compactLead": "PiP's older messages become notes PiP writes itself; what sessions said is left out of them. Recent messages stay as they are.",
    "pip.compactAutoFailed": "PiP's context was not compacted: {error}",
    "pip.meter": "PiP's context: {pct}",
    "pip.noFiles": "PiP takes no files: attach them in a session",
    "cmd.pip": "Open PiP, or send it the text",
    "cmd.pip.args": "[text]",
    "keys.pip": "Open or close PiP",

    // ---- plan
    // plan mode (Stage 2.5f): POST /api/sessions/:id/plan, #plan-bar, #plan-chip, /plan
    "menu.planOn": "Turn plan mode on",
    "menu.planOff": "Turn plan mode off",
    "cmd.plan": "Plan mode: plan first, change nothing",
    "cmd.plan.args": "[on | off]",
    "cmd.planArgs": "/plan takes only on or off",
    "plan.chip": "Plan", // SHORT
    "plan.chipTitle": "Plan mode: the agent reads and proposes a plan; nothing changes until you approve it",
    "plan.on": "Plan mode: the agent reads and proposes a plan; nothing changes until you approve it.",
    "plan.ready": "The plan is ready. Approving turns plan mode off and the agent carries the plan out.",
    "plan.turnOff": "Turn off", // SHORT
    "plan.keep": "Keep planning", // SHORT
    "plan.approve": "Approve plan", // SHORT
    "plan.keepHint": "Send your feedback on the plan; plan mode stays on",
    "plan.turnedOn": "Plan mode is on",
    "plan.turnedOff": "Plan mode is off",
    "plan.failed": "Couldn't change plan mode: {error}",
    "plan.approveFailed": "Couldn't approve the plan: {error}",
    "err.plan_off": "Plan mode is not on",
    "err.not_supervised": "The server was not started with piayn serve --supervise, so it can't restart from here",

    // ---- pr-watch
    // PR watch (Stage 3.3j): the header's #prw-chip, its dialog, /watch, the session menu and the launcher, the card of a
    // watch's message, its notes and errors; the "pr-watch" switch in Settings > Extensions
    "prw.chip": "PR #{number}", // SHORT
    "prw.chipTitle": "PR watch · PR #{number}: {status} · {checks}",
    "prw.chipMore": "PR #{number} +{more}", // SHORT
    "prw.chipTitleMany": "PR watch · {count, plural, one {# PR} other {# PRs}}",
    "prw.title": "PR watch", // SHORT
    "prw.menu": "Watch a PR…",
    "prw.close": "Close", // SHORT
    "prw.off": "PR watch is off. Turn it on in Settings > Extensions.",
    "prw.openExtensions": "Open Extensions", // SHORT
    "prw.loading": "Loading…",
    "prw.loadFailed": "Could not load the PR watch.",
    "prw.lede": "Watch this session's pull requests on GitHub, up to {per} at once. While a watch runs, the agent hears about failed checks, conflicts and new review comments, only while it is idle (at most {max} messages per PR).",
    "prw.prLabel": "Pull request",
    "prw.another": "Watch another PR",
    "prw.sessionFull": "This session watches {max} PRs at most. Stop one to watch another.",
    "prw.prPlaceholder": "Number or address (empty: this branch's PR)",
    "prw.start": "Watch", // SHORT
    "prw.stop": "Stop watching", // SHORT
    "prw.dismiss": "Dismiss", // SHORT
    "prw.stopTitle": "Stop watching PR #{number}?",
    "prw.stopBody": "The agent hears nothing more about it from GitHub.",
    "prw.cancel": "Cancel", // SHORT
    "prw.pr": "PR #{number} · {repo}",
    "prw.status.watching": "Watching",
    "prw.status.merged": "Merged: the watch ended",
    "prw.status.closed": "Closed: the watch ended",
    "prw.status.gave-up": "Ended: more to tell than its messages",
    "prw.status.expired": "Ended: nothing new for two weeks",
    "prw.status.failed": "Ended: it kept failing",
    "prw.checks.pending": "Checks running",
    "prw.checks.passed": "Checks passed",
    "prw.checks.failed": "Checks failed",
    "prw.checks.none": "No checks",
    "prw.checks.unknown": "Not looked at yet",
    "prw.sent": "{sent} of {max} messages sent",
    "prw.branch": "Branch {branch}",
    "prw.byAgent": "Started by the agent",
    "prw.unchecked": "Only the repository owner's comments count: this machine's gh account cannot push to the base repository.",
    "prw.ignored": "{count, plural, one {# comment} other {# comments}} from people who cannot write to the repository left out",
    "prw.note": "Last: {note}",
    "prw.started": "Watching PR #{number}",
    "prw.stopped": "Stopped watching PR #{number}",
    "prw.dismissed": "Cleared",
    "prw.none": "No PR is watched in this session.",
    "prw.notWatched": "PR #{number} is not watched in this session.",
    "prw.cmdUsage": "/watch takes a PR's number or address, stop [number], or list",
    "prw.openPr": "Open on GitHub",
    "prw.card": "PR watch · PR #{number}",
    "prw.cardFailed": "{count, plural, one {# check failed} other {# checks failed}}",
    "prw.cardConflict": "Conflict", // SHORT
    "prw.cardRemarks": "{count, plural, one {# comment} other {# comments}}",
    "prw.cardMore": "{count} more come in the next message",
    "prw.cardCut": "Cut here: the agent got the whole message.",
    "cmd.watch": "Watch this session's pull requests on GitHub",
    "cmd.watch.args": "[number | address | stop [number] | list]",
    "ext.pr-watch.title": "PR watch",
    "ext.pr-watch.desc": "Sessions can watch their pull requests on GitHub with this machine's signed-in gh (read-only). The agent hears about failed checks, conflicts and review comments. Off: watches wait and GitHub is not asked.",
    "note.prw_started": "Watching PR #{number} on GitHub.",
    "note.prw_merged": "PR #{number} was merged. The watch ended.",
    "note.prw_closed": "PR #{number} was closed. The watch ended.",
    "note.prw_expired": "PR #{number}: nothing new for two weeks. The watch ended.",
    "note.prw_gave_up": "PR #{number}: more to tell than the watch may send. It ended.",
    "note.prw_failed": "PR #{number}: the watch kept failing for an hour. It ended.",
    "note.prw_stopped": "Stopped watching PR #{number}.",
    "err.prw_off": "PR watch is off. Turn it on in Settings > Extensions.",
    "err.prw_subagent": "This session works for another session (a subagent or a team member). That session can watch the PR.",
    "err.prw_bad_pr": "Give the PR's number, owner/name#12, host/owner/name#12, or its address.",
    "err.prw_not_session_repo": "That PR is not in this session's repository.",
    "err.prw_no_remote": "This session's folder has no GitHub remote (origin or upstream) on github.com or on a host the server's gh is signed in to.",
    "err.prw_no_pr": "No open PR found. Open one first, or give its number.",
    "err.prw_ambiguous": "This branch has more than one open PR. Give its number.",
    "err.prw_not_open": "That PR is not open any more (merged or closed).",
    "err.prw_no_access": "This machine's gh account can't push to that PR's repositories, so it can't be watched.",
    "err.prw_too_many": "The server watches {max} PRs at most.",
    "err.prw_gh_missing": "gh is not installed for the server.",
    "err.prw_gh_signed_out": "gh is signed out for the server process (gh auth login).",
    "err.prw_gh_busy": "GitHub is busy, or the hourly gh call budget is used up. Try again later.",
    "err.prw_gh_failed": "GitHub could not be asked. Try again later.",
    "err.prw_unavailable": "PR watch is not ready yet. Try again in a moment.",
    "err.gh_unsafe_project": "gh is not run while the folder of project “{project}” holds files the server or gh depends on. Remove that project from the list (its folder is not deleted), then check gh's config.yml, hosts.yml and the gh program. If the project held gh's own folder, gh stays off until the server restarts.",
    "err.gh_unsafe_config": "gh is not run because gh's config.yml or hosts.yml sets http_unix_socket (or cannot be checked). Remove that setting.",
    "err.gh_changed": "gh is not run because the gh program changed after the server started. Check it, then restart the server.",
    "err.prw_host_signed_out": "The server's gh is not signed in to {host}. Run gh auth login --hostname {host} on the server, then try again.",
    "err.prw_session_full": "This session watches {max} PRs at most. Stop one first.",
    "err.prw_which": "This session watches several PRs ({numbers}). Say which one, e.g. /watch stop 12.",

    // ---- project-errors
    // projects: request errors (server codes) and why a stored project cannot be used (deny.<reason>)
    "err.no_such_project": "Project not found",
    "err.project_exists": "That folder is already a project",
    "err.project_in_use": "Can't remove: it still has sessions ({active} active, {archived} archived)",
    "err.project_in_use_unknown": "Couldn't count its sessions, so it was not removed",
    "err.project_unavailable": "The project folder can't be used: {reason}",
    "err.project_required": "Choose a project for the new session",
    "err.projects_unreadable": "The project list file can't be read (see the server log)",
    "err.project_busy": "Can't delete: sessions are still working ({busy}). Stop them first",
    "err.project_delete_failed": "Not every session could be deleted ({deleted} of {total} deleted); the project was kept",
    "err.bad_remove_mode": "Invalid delete request",
    "err.project_changed": "Its sessions changed while you were confirming ({active} active, {archived} archived)",
    "err.text_too_long": "Too long (at most {max} characters)",
    "err.bad_text": "The text could not be read",
    "err.compacting": "A compaction is already running; try again when it is done",
    "err.instructions_masked": "Hidden parts ([REDACTED]) are still in the text; type the real values again or remove them, then save",
    "ctx.cancel": "Cancel",
    "ctx.save": "Save",
    "ctx.count": "{count} / {max} characters",
    "ctx.loadFailed": "Could not load: {error}",
    "ctx.instructionsTitle": "Instructions — {title}",
    "ctx.instructionsLead": "Sent to the model with every request of this session, after piayn's own prompt and the project's AGENTS.md.",
    "ctx.instructionsMasked": "Some values are hidden as [REDACTED]. Saving without changes keeps them; to edit the text, type those values again or remove them.",
    "ctx.instructionsNote": "They apply from the next request, also mid-answer. Save an empty field to clear them. Known secret values are stored as [REDACTED].",
    "ctx.instructionsLabel": "Instructions",
    "ctx.instructionsPlaceholder": "e.g. Answer in English. Run the tests before changing code.",
    "ctx.instructionsEdit": "Edit this session's instructions",
    "ctx.instructionsSaved": "Instructions saved ({title})",
    "ctx.instructionsCleared": "Instructions cleared ({title})",
    "ctx.compactTitle": "Compact context — {title}",
    "ctx.compactLead": "Replaces older messages with a summary to make the context smaller. Recent messages stay as they are.",
    "ctx.compactNote": "The summary is a model request and costs like one. While an answer runs it is placed between its steps. Stop cancels it too.",
    "ctx.compactLabel": "What the summary should keep (optional)",
    "ctx.compactPlaceholder": "e.g. the parser refactoring plan and what is left to do",
    "ctx.compactOk": "Compact",
    "ctx.compacting": "Compacting…",
    "ctx.compacted": "Context compacted",
    "ctx.nothing": "Nothing to compact: the context fits in the recent window",
    "ctx.compactAborted": "Compaction cancelled",
    "ctx.compactFailed": "Could not compact: {error}",
    "ctx.resetTitle": "New context — {title}",
    "ctx.resetLead": "The model no longer sees the earlier messages and starts fresh. Same session, same project.",
    "ctx.resetWarn": "The earlier messages also leave this view (they stay stored).",
    "ctx.resetNote": "A handoff note becomes the first message of the new context. While an answer runs it applies between its steps.",
    "ctx.resetLabel": "Handoff note (optional)",
    "ctx.resetPlaceholder": "e.g. what was done so far and what to do next",
    "ctx.resetOk": "Start new context",
    "ctx.resetDone": "Started a fresh context",
    "err.too_many_projects": "Too many projects (max {max})",
    "err.path_missing": "That folder doesn't exist",
    "err.path_exists": "Something with that name already exists",
    "err.path_not_absolute": "Enter an absolute path",
    "err.not_directory": "That's not a folder",
    "err.path_loop": "Symbolic link loop",
    "err.path_no_access": "Permission denied",
    "err.bad_name": "The name isn't valid",
    "err.bad_color": "Unknown color",
    "err.bad_path": "The path isn't valid",
    "err.bad_code_mode": "Unknown code mode",
    "err.bad_favorites": "Invalid favorite models",
    "err.code_mode_pinned": "The code mode is set by the server (--code-mode)",
    "deny.project_missing": "Folder not found",
    "deny.project_replaced": "The folder was replaced by a link to somewhere else",
    "deny.project_removed": "The project was removed from the list",

    // ---- projects
    // projects: sidebar views, the new-session target, the folder picker, settings > projects, color names
    "sidebar.view": "Session view",
    "sidebar.recent": "Recent",
    "sidebar.projects": "Projects",
    "sidebar.archived": "Archived",
    "project.newSession": "New session in {name}",
    "project.newSessionIn": "New session ({name})",
    "project.choose": "Choose project",
    "project.add": "Add project…",
    "project.none": "No project",
    "project.addFirst": "Add a project first. Pick the folder to work in and a new session starts there.",
    "project.noneUsable": "No project can be used right now (its folder is missing or not usable). Pick a folder to work in and a new session starts there.",
    "project.collapse": "Collapse {name}",
    "project.expand": "Expand {name}",
    "project.noSessions": "No sessions",
    "project.loadingSessions": "Loading sessions…",
    "project.sessionsFailed": "Couldn't load this project's sessions: {error}",
    "project.missing": "Folder not found",
    "project.unavailable": "This project folder can't be used: {reason}",
    "project.chip": "Project: {name}",
    "project.openFailed": "Couldn't open the project: {error}",
    "project.loadFailed": "Couldn't load the projects: {error}",
    "project.menuLabel": "Project menu",
    "project.menuFor": "Menu for project {name}",
    "project.openSettings": "Project settings",
    "project.model.label": "Default model",
    "project.model.current": "Default model: {model}",
    "project.model.global": "Global default",
    "project.model.globalOption": "Use the global default ({model})",
    "project.model.unavailable": "{model}: not available, the global default is used",
    "project.model.problem": "{model}: {problem}",
    "project.model.saved": "Default model of {name}: {model}",
    "project.model.cleared": "{name} follows the global default model",
    "project.model.hint": "The model this project's sessions use while they follow the default. A model picked for one session comes first.",
    "project.delete": "Delete project",
    "project.deleteTitle": "Delete project {name}?",
    "project.deleteSessions": "Its {total, plural, one {# session} other {# sessions}} ({active} active, {archived} archived) will be deleted too. Deleted sessions can't be opened again.",
    "project.deleteNoSessions": "This project has no sessions.",
    "project.deleteKeeps": "The project folder and its files on disk are kept.",
    "project.deleteYes": "Delete", // SHORT
    "project.deleteCancel": "Cancel", // SHORT
    "project.deleted": "Deleted project {name} ({count, plural, one {# session} other {# sessions}})",
    "project.deleteFailed": "Couldn't delete the project: {error}",
    "picker.title": "Choose a project folder",
    "picker.places": "Places",
    "picker.home": "Home",
    "picker.computer": "Computer",
    "picker.projects": "Projects",
    "picker.recent": "Recent folders",
    "picker.up": "Parent folder",
    "picker.path": "Path",
    "picker.typePath": "Type a path",
    "picker.go": "Go",
    "picker.hidden": "Show hidden folders",
    "picker.newFolder": "New folder",
    "picker.folderName": "Folder name",
    "picker.create": "Create",
    "picker.createIt": "Create {path}",
    "picker.open": "Open",
    "picker.add": "Add",
    "picker.cancel": "Cancel",
    "picker.empty": "No subfolders",
    "picker.loading": "Loading…",
    "picker.truncated": "Showing the first {n}",
    "picker.folders": "Subfolders",
    "picker.isProject": "Already a project: {name}",
    "picker.readOnly": "Read-only for piayn: tools can read but not change files here",
    "picker.hint": "Click selects; double-click (tap on touch) opens. Type letters to jump to a folder; Ctrl+Enter: Open; Alt+↑: parent folder",
    "settings.projects": "Projects",
    "settings.projects.lede": "Each session works inside its project folder; tools can't see outside it.",
    "settings.projects.add": "Add project",
    "settings.projects.list": "Project list",
    "settings.projects.rename": "Rename",
    "settings.projects.nameLabel": "Project name",
    "settings.projects.color": "Color",
    "settings.projects.colorOf": "Color: {color}",
    "settings.projects.sessions": "{active} active · {archived} archived",
    "settings.projects.countsUnknown": "Session count unknown",
    "settings.projects.available": "Available",
    "settings.projects.added": "Added the project {name}",
    "settings.projects.saved": "Saved",
    "color.auto": "Automatic",
    "color.blue": "Blue",
    "color.green": "Green",
    "color.magenta": "Magenta",
    "color.cyan": "Cyan",
    "color.orange": "Orange",
    "color.red": "Red",
    "color.yellow": "Yellow",
    "color.gray": "Gray",
    "warn.short_key": "Key shorter than 16 characters is not masked in output or logs",
    "warn.default_set": "Default model set to {model}",
    "warn.env_fallback": "The environment variable key is used instead",

    // ---- provider-errors
    // providers, sign-in and models: error codes of /api/providers*, /api/models*, /api/sessions/:id/model and sends
    "err.login_busy": "Another sign-in is in progress. Finish or cancel it first",
    "err.unknown_provider": "Unknown provider",
    "err.login_unsupported": "This provider does not support that sign-in method",
    "err.flow_gone": "This sign-in has ended. Start again",
    "err.prompt_gone": "That step was already answered",
    "err.empty_answer": "Enter a value",
    "err.bad_answer": "The value is not valid (no spaces or control characters; too long)",
    "err.bad_field": "A setting you entered is not valid",
    "err.login_failed": "Sign-in failed",
    "err.login_cancelled": "Sign-in cancelled",
    "err.login_timeout": "Sign-in timed out",
    "err.oauth_port_in_use": "The server's sign-in callback port is in use. Close other sign-ins and retry",
    "err.env_managed": "Set by a server environment variable or local credentials; cannot log out here",
    "err.not_stored": "Nothing is stored for this provider",
    "err.credentials_corrupt": "credentials.json cannot be read (see server log)",
    "err.credentials_fs": "Could not save credentials (see server log)",
    "err.unknown_model": "That model is not available. Reload the list",
    "err.provider_unconfigured": "This model's provider is not set up",
    "err.needs_sign_in": "Sign-in expired. Sign in again under Providers",
    "err.model_pinned": "The model is pinned with --model",
    "err.bad_thinking": "Unsupported thinking level",
    "err.model_unavailable": "The selected model is not available",
    "err.fs": "Could not save the settings (see the server log)",

    // ---- providers
    // settings > providers: built-in providers, sign-in, the CLIProxyAPI card
    "prov.lede": "Add an API key or sign in with a subscription to use a provider's models. CLIProxyAPI is the custom provider you point at an address yourself.",
    "prov.search": "Search providers",
    "prov.list_label": "Providers",
    "prov.check": "Check sign-ins",
    "prov.checking": "Checking…",
    "prov.checked": "Sign-ins checked",
    "prov.check_timeout": "Some providers are still being checked",
    "prov.signed_in": "Signed in · {source}",
    "prov.configured": "Set up",
    "prov.not_configured": "Not configured",
    "prov.needs_sign_in": "Needs sign-in",
    "prov.expired_notice": "The sign-in to {name} expired and could not be renewed. Its models fail until you sign in again",
    "prov.expired_link": "Open Providers", // SHORT
    "prov.models_n": "{count, plural, one {# model} other {# models}}",
    "prov.api_key": "API key",
    "prov.sign_in": "Sign in with {label}",
    "prov.logout": "Log out",
    "prov.logout_title": "Log out of {name}?",
    "prov.logout_confirm": "Remove the sign-in stored for {name}? Sessions using this provider's models cannot send until it is set up again.",
    "prov.logged_out": "Logged out of {name}",
    "prov.legacy": "Legacy",
    "prov.legacy_group": "Legacy sign-ins ({count})",
    "prov.source_stored": "stored key",
    "prov.source_oauth": "subscription",
    "prov.source_env": "env var {name}",
    "prov.source_ambient": "server local credentials",
    "prov.env_hint": "Set in the server's environment, so it cannot be logged out here. Unset the variable on the server",
    "prov.custom_cliproxy": "CLIProxyAPI (custom)",
    "prov.extra.azure": "Asks for the Azure resource name or base URL after the key",
    "prov.extra.cloudflare": "Asks for the account ID (and gateway ID) after the key",
    "prov.extra.bedrock": "Choose a bearer token, an AWS profile or the server's credential chain",
    "prov.extra.vertex": "Choose an API key, ADC or a service-account key file (outside the project folder)",
    "prov.no_match": "No provider matches “{query}”",
    "prov.load_failed": "Could not load the providers: {error}",
    "prov.action_failed": "Failed: {error}",

    // ---- resend
    // resend (Stage 2.3f): a user message sent again in a new session, edited or to another model; Retry on errors
    "resend.edit": "Edit and send again",
    "resend.editTitle": "Edit and send again",
    "resend.editLead": "The edited message goes to a new session that forks just before the original. The original stays as it is.",
    "resend.editSend": "Send in a new session",
    "resend.action": "Resend", // SHORT
    "resend.menu": "Send this message again in a new session",
    "resend.same": "Resend with {model}",
    "resend.sameRetry": "Retry with {model}",
    "resend.other": "Another model…",
    "resend.retry": "Retry", // SHORT
    "resend.retryMenu": "Send the message before this answer again in a new session",
    "resend.failed": "Could not send it again: {error}",
    "resend.fallback": "{error}. Sent again without a worktree; the new session works in the project folder.",
    "resend.opened": "Opened the new session. The original is unchanged.",
    "err.not_resendable": "Only one of your messages can be sent again",
    "err.text_masked": "The message keeps hidden ([REDACTED]) parts: retype or remove them",
    "err.bad_request_id": "Invalid request id",

    // ---- schedules
    // scheduled messages (Stage 2.5k): POST /api/sessions/:id/schedules, #sched-chip, /schedule, the list in #ctx-dialog
    "menu.schedules": "Scheduled messages…",
    "cmd.schedule": "Send a message later or on repeat, such as in 30m check the build",
    "cmd.schedule.args": "[when message]",
    "sched.mark": "Scheduled", // SHORT
    "sched.chip": "{count} scheduled", // SHORT
    "sched.chipTitle": "{count, plural, one {# scheduled message waits} other {# scheduled messages wait}}. Click to see or cancel them.",
    "sched.title": "Scheduled messages — {title}",
    "sched.lead": "At its time, the message goes to this session as your next message (queued while the agent works), also with the browser closed and after a server restart.",
    "sched.help": "Say when first: in 30m, 7:00, 7pm, tomorrow 9:00, fri 17:30, or every 2h, every day 8:00, every weekday 8:00, every mon,thu 9:00. Times are in your time zone.",
    "sched.none": "Nothing is scheduled.",
    "sched.label": "New: when, then the message",
    "sched.placeholder": "in 30m check the build",
    "sched.add": "Schedule", // SHORT
    "sched.cancel": "Delete", // SHORT
    "sched.cancelOne": "Cancel the scheduled message: {text}",
    "sched.cancelled": "Scheduled message cancelled",
    "sched.added": "Scheduled for {next}",
    "sched.addedRepeat": "Scheduled {repeat}; first on {next}",
    "sched.whenOnce": "{next}",
    "sched.whenRepeat": "{repeat} · next {next}",
    "sched.everyMinutes": "every {count, plural, one {# minute} other {# minutes}}",
    "sched.everyHours": "every {count, plural, one {# hour} other {# hours}}",
    "sched.everyDays": "every {count, plural, one {# day} other {# days}}",
    "sched.daily": "every day at {at}",
    "sched.weekdays": "weekdays at {at}",
    "sched.weekends": "weekends at {at}",
    "sched.days": "{days} at {at}",
    "err.bad_schedule": "Say when, then the message: in 30m check the build",
    "err.bad_zone": "Your browser's time zone is not known to the server",
    "err.bad_when": "Say when first: in 30m, 7:00, tomorrow 9:00, fri 17:30, every 2h, every weekday 8:00",
    "err.when_too_often": "A schedule can repeat at most every {min} minutes",
    "err.when_too_far": "A message can be scheduled up to a year ahead",
    "err.when_passed": "{at} today has passed",
    "err.when_ambiguous": "Repeat after a time (every 2 days) or at a clock time (every day 8:00), not both",
    "err.schedule_text_required": "Say what the agent should get, after when",
    "err.too_many_schedules": "A session can have {max} scheduled messages at most",
    "err.no_such_schedule": "That scheduled message is gone (sent or cancelled)",
    "note.schedule_failed": "A scheduled message could not be sent.",
    "note.schedule_queue_full": "A scheduled message could not be sent: the queue was full.",

    // ---- session-tree
    // the sidebar tree (Stage 3.6a): a lead's fold button (public/app.d/session-tree.js; {count}: the members it hides)
    "tree.collapse": "Collapse the members of “{title}”",
    "tree.expand": "Expand {count, plural, one {# member} other {# members}} of “{title}”",

    // ---- sessions
    // sidebar, session list
    "sidebar.label": "Sessions",
    "sidebar.close": "Close sidebar",
    "session.new": "New session",
    "session.nameLabel": "Session name",
    "search.placeholder": "Search sessions",
    "sessions.label": "Session list",
    "sessions.noMatch": "No matching sessions",
    "sessions.noArchived": "No archived sessions",
    "sessions.working": "Working",
    "sessions.unread": "New answer",
    "group.today": "Today",
    "group.yesterday": "Yesterday",
    "group.week": "Previous 7 days",
    "group.older": "Older",
    "group.archived": "Archived sessions",
    "time.justNow": "Just now", // SHORT
    "time.yesterdayAt": "Yesterday {time}",
    "menu.label": "Session menu",
    "menu.rowLabel": "{title} menu",
    "menu.rename": "Rename",
    "menu.archive": "Archive", // SHORT
    "menu.unarchive": "Unarchive", // SHORT
    "menu.delete": "Delete", // SHORT
    "menu.instructions": "Instructions",
    "menu.compact": "Compact context",
    "menu.reset": "New context",
    "session.checkFailed": "Could not check session #{id} ({error}). Trying to reconnect.",
    "archived.loadFailed": "Could not load archived sessions: {error}",
    "rename.failed": "Could not rename: {error}",
    "rename.err.title_required": "Enter a name",
    "rename.err.title_too_long": "The name is too long (max {max} characters)",
    "rename.err.title_unscannable": "The name could not be checked for secrets",
    "archive.failed": "Could not archive: {error}",
    "unarchive.failed": "Could not unarchive: {error}",
    "archive.done": "Archived \"{title}\".",
    "archive.undo": "Undo", // SHORT
    "delete.title": "Delete the session?",
    "delete.confirm": "Delete the session \"{title}\"? It disappears from the list and cannot be opened again. (The record stays in the server's data file.)",
    "delete.confirmBusy": "Delete the session \"{title}\"? It disappears from the list and cannot be opened again. The running task will be stopped. (The record stays in the server's data file.)",
    "delete.failed": "Could not delete: {error}",
    "session.deleted": "This session was deleted.",

    // ---- settings
    // settings dialog (the gear in the sidebar footer)
    "settings.title": "Settings",
    "settings.close": "Close settings",
    "settings.tabs": "Settings sections",
    "settings.providers": "Providers", // SHORT
    "settings.models": "Models", // SHORT
    "settings.general": "General", // SHORT
    "settings.models.lede": "The model new sessions and sessions following the default use. Pick a different model for one session with the model chip in the composer.",
    "settings.models.default": "Default model",
    "settings.models.none": "No default model chosen",
    "settings.models.thinking": "Default thinking level",
    "settings.models.thinkingHint": "Used only by models that support thinking",
    "settings.models.noThinking": "This model has no thinking levels to choose from",
    "settings.models.thinkingSaved": "Default thinking level set to {level}",
    "settings.codeMode": "Code mode",
    "settings.codeMode.off": "Off",
    "settings.codeMode.on": "On (alongside the tools)",
    "settings.codeMode.only": "Only code mode",
    "settings.codeMode.auto": "Follow the model",
    "settings.codeMode.hint.off": "The model calls read, write, edit and bash one at a time.",
    "settings.codeMode.hint.on": "The model may also write a short JavaScript script that calls several tools in one step. Tools still run in the project sandbox with the same secret checks.",
    "settings.codeMode.hint.only": "The model gets only the script tool; every tool call goes through a script. Works best with models tuned for it (Codex-style). The model can't look at image files in this mode.",
    "settings.codeMode.hint.auto": "Uses each model's own hint: \"only\" when its provider marks it code-mode-only, \"on\" when it marks it code-mode, otherwise off. CLIProxyAPI marks every model code-mode-only.",
    "settings.codeMode.modelHint": "This model's provider suggests code mode only",
    "settings.codeMode.modelHintOn": "This model's provider suggests code mode",
    "settings.codeMode.saved": "Code mode set to {mode}",
    "settings.codeMode.error": "Couldn't save the code mode setting",
    "settings.codeMode.pinned": "Set by the server (--code-mode)",
    "settings.codeMode.cacheNote": "Changing it applies from each session's next message and restarts the provider's prompt cache for that session.",
    "settings.autoTitles": "Session titles",
    "settings.autoTitles.off": "First message",
    "settings.autoTitles.on": "Written by the model",
    "settings.autoTitles.hint": "With “Written by the model”, a session whose first message is long gets a short title (3–6 words, in the message's language) from its own model, asked once after the first answer. That's one small extra request to that model. A title you set yourself is never replaced.",
    "settings.autoTitles.savedOn": "The model now writes session titles",
    "settings.autoTitles.savedOff": "Sessions are titled by their first message",
    "settings.autoTitles.error": "Couldn't save the session title setting",
    "settings.general.lede": "Language, theme, appearance and the busy-input mode are saved in this browser only.",
    "settings.theme": "Theme",
    "theme.light": "Light", // SHORT
    "theme.dark": "Dark", // SHORT
    "theme.system": "System", // SHORT
    "settings.busyHint": "How a message sent with Enter while the agent works is delivered. Same setting as the toggle above the composer.",
    "settings.restart": "Restart server",
    "settings.restart.hint": "Restarts the piayn server process, for example after its files were updated. An answer being written is interrupted and continues in the new process; this page reloads once it is back; reload other open pages and devices by hand.",
    "settings.about": "About",
    "about.version": "Version",
    "about.commit": "Commit",
    "about.bun": "Bun",
    "about.noCommit": "(not a git checkout)",
    "about.loadFailed": "Could not load the version",
    "settings.restart.button": "Restart", // SHORT
    "settings.restart.title": "Restart the server?",
    "settings.restart.confirm": "Restart the server? Answers being written are interrupted and continue after the restart.",
    "settings.restart.waiting": "Restarting the server…",
    "settings.restart.timeout": "The server is not back yet. Reload the page in a moment.",
    "settings.restart.error": "Couldn't restart: {error}",
    "pill.archived": "Archived", // SHORT
    "pill.instructions": "Instructions",
    "session.lastModel": "Last model of this session: {model}",

    // ---- shell
    // "!cmd" from the composer (Stage 3.1c): the running bar, the composer hint, the command card, errors
    "shell.running": "Running",
    "shell.runningLocal": "Running (only you see it)",
    "shell.stop": "Stop", // SHORT
    "shell.stopTitle": "Stop the command",
    "shell.stopFailed": "Could not stop the command: {error}",
    "shell.hintContext": "Runs in this session's folder; the agent sees the output (start with !! to keep it out)",
    "shell.hintLocal": "Runs in this session's folder; only you see the output, not the agent",
    "shell.empty": "Say which command to run, such as !git status",
    "shell.busy": "Wait until the message is sent",
    "shell.runFailed": "Could not run the command: {error}",
    "shell.waitRunning": "A command is running: wait for it or stop it first",
    "shell.exit": "exit {code}", // SHORT
    "shell.timeout": "timed out", // SHORT
    "shell.stopped": "stopped", // SHORT
    "shell.killed": "killed", // SHORT
    "shell.failed": "could not run", // SHORT
    "shell.local": "not for the agent", // SHORT
    "shell.localTitle": "Run with !!: the agent does not see this command or its output",
    "shell.noOutput": "(no output)",
    "shell.copy": "Copy the output",
    "shell.truncated": "Only the end of the output was kept",
    "err.bad_shell": "Say which command to run, such as !git status",
    "err.shell_secret": "The command holds a secret value: put it in an environment variable or a file instead",
    "err.shell_running": "A command already runs in this session: stop it first",
    // ---- shortcuts
    // keyboard shortcuts (Stage 2.5u): the ? list
    "keys.title": "Keyboard shortcuts",
    "keys.done": "Close", // SHORT
    "keys.general": "Anywhere",
    "keys.sessions": "Sessions",
    "keys.composer": "Message box",
    "keys.launcher": "Search sessions, projects and actions",
    "keys.help": "This list",
    "keys.close": "Close what is open",
    "keys.jump": "Go to the Nth session in the sidebar",
    "keys.new": "New session",
    "keys.find": "Find in session",
    "keys.send": "Send",
    "keys.newline": "New line",
    "keys.commands": "Commands (at the start of the box)",
    "keys.mention": "Mention a file or folder",
    "keys.history": "In an empty box: what you sent before",
    "keys.stop": "Stop the agent while it works",

    // ---- sign-in
    // sign-in card (inside a provider row)
    "flow.title": "Sign in to {name}",
    "flow.open_page": "Open the sign-in page",
    "flow.device_code": "Enter this code at {uri}",
    "flow.copy_code": "Copy code",
    "flow.paste_hint": "Signed in on another device? Paste the final address-bar URL (or the code) here",
    "flow.recommended": "Recommended when remote",
    "flow.submit": "Submit",
    "flow.cancel": "Cancel",
    "flow.close": "Close",
    "flow.retry": "Start again",
    "flow.details": "Details",
    "flow.done": "Signed in",
    "flow.waiting": "Waiting…",
    "flow.answered": "Answered",
    "flow.secret_hint": "Stored only on the server and never shown again",

    // ---- spend
    // Spend (Stage 3.4g ledger; 3.4h adds the Settings > Spend tab, 3.4i the limits): the "spend" switch in Settings > Extensions
    "ext.spend.title": "Spend (token usage)",
    "ext.spend.desc": "Counts the tokens every session uses per day, model, session and project, with an estimated cost at list prices where the model's price is known (models.dev). Counting stays on this server. Off: nothing new is counted and no prices are fetched or attached; turning it on again counts the usage in between on that day.",
    "settings.spend": "Spend", // SHORT
    "settings.spend.lede": "Tokens your sessions used, by day, model, session and project. Dollar amounts are estimates at list prices, shown only where the model's price is known; a subscription does not pay them.",
    "cmd.spend": "Show this session's token usage, or set its token limit",
    "err.prices_off": "The price list is off, or this server does not fetch prices",
    "err.prices_busy": "The price list was refreshed less than a minute ago. Try again shortly.",
    "err.prices_bad_body": "The price switch was not understood",
    "cmd.spend.args": "[tokens | off]",
    "err.spend_session_limit": "This session, or the session it works for, reached its token limit. Raise it in ⋯ > Usage or with /spend and a number (for example /spend 3m).",
    "err.spend_daily_limit": "Today's token limit is reached. Raise it in Settings > Spend; it starts again at midnight (server time).",
    "err.spend_bad_limit": "A token limit is a whole number of tokens up to 1,000,000,000,000 (for example 2m or 500k)",
    "err.spend_loading": "Token limits are still being read after a restart. Try again in a moment.",
    "spend.menu": "Usage", // SHORT
    "spend.launcher": "This session's usage",
    "spend.dialogTitle": "Usage", // SHORT
    "spend.close": "Close usage",
    "spend.loading": "Loading usage…",
    "spend.loadFailed": "Could not load the usage.",
    "spend.off": "Spend is off: nothing new is counted. What was counted before still shows.",
    "spend.offSession": "Spend is off: this session's new usage is not counted.",
    "spend.openExtensions": "Open Extensions", // SHORT
    "spend.openTab": "All usage", // SHORT
    "spend.range": "Range", // SHORT
    "spend.range.today": "Today", // SHORT
    "spend.range.week": "7 days", // SHORT
    "spend.range.month": "30 days", // SHORT
    "spend.range.all": "All", // SHORT
    "spend.by": "Group by", // SHORT
    "spend.by.model": "Model", // SHORT
    "spend.by.session": "Session", // SHORT
    "spend.by.project": "Project", // SHORT
    "spend.today": "Today ({date})",
    "spend.dates": "{from} – {to}",
    "spend.allSince": "Since {date}",
    "spend.tokens": "tokens", // SHORT
    "spend.tokensFull": "{tokens} tokens",
    "spend.split": "In {input} · Out {output} · Cache read {cacheRead} · Cache write {cacheWrite}",
    "spend.estimate": "estimate", // SHORT
    "spend.estimateHint": "Estimated at list prices from models.dev, at the price in effect when each response came. Not what a subscription pays.",
    "spend.unpriced": "+ {tokens} tokens at an unknown price (not in the estimate)",
    "spend.noEstimate": "No estimate: the price of these models is unknown.",
    "spend.partial": "Leaves out {tokens} tokens at an unknown price",
    "spend.before": "Plus {tokens} tokens used before counting started ({date})",
    "spend.counting": "Still reading the sessions' usage…",
    "spend.perDay": "Tokens per day",
    "spend.day": "{date}: {tokens} tokens",
    "spend.dayCost": "{date}: {tokens} tokens · {cost}",
    "spend.empty": "No usage in this range.",
    "spend.otherRows": "{count, plural, one {# more} other {# more}}",
    "spend.unknownModel": "(unknown model)",
    "spend.noProject": "No project",
    "spend.removed": "removed", // SHORT
    "spend.deleted": "deleted", // SHORT
    "spend.pip": "PiP", // SHORT
    "spend.team": "team", // SHORT
    "spend.notSession": "Other conversations",
    "spend.untitled": "Untitled session",
    "spend.folded": "{count, plural, one {# subagent in it} other {# subagents in it}}",
    "spend.openSession": "Open {title}",
    "spend.priceFrom": "Estimated with the models.dev price of {key} (matched: {how})",
    "spend.priceCatalog": "Estimated with the provider's own catalog price",
    "spend.priceNone": "No price found for this model: its tokens are not in the estimate",
    "spend.priceUnlisted": "The model is not available now; its estimate uses the price at the time",
    "spend.sessionEmpty": "No usage counted for this session yet.",
    "spend.ownAndSub": "This session {own} · its subagents {sub}",
    "spend.subagents": "Subagents", // SHORT
    "spend.moreChildren": "{count, plural, one {# more subagent} other {# more subagents}}",
    "spend.lifetime": "Since the session began (usage from before counting started included).",
    "spend.saveFailed": "Could not save.",
    "spend.prices.title": "Estimated prices",
    "spend.prices.lede": "List prices from models.dev, fetched by this server about once a day. Only numbers are kept; nothing about your usage is sent.",
    "spend.prices.switchOff": "Off", // SHORT
    "spend.prices.switchOn": "On", // SHORT
    "spend.prices.refresh": "Refresh", // SHORT
    "spend.prices.updated": "Updated: {when} · {count, plural, one {# priced model} other {# priced models}}",
    "spend.prices.never": "Not fetched yet.",
    "spend.prices.failed": "Last refresh failed ({when}): {reason}. The previous list stays in use.",
    "spend.prices.inactive": "Paused while Spend is off.",
    "spend.prices.off": "Off: new responses get no estimate.",
    "spend.prices.noFetch": "This server does not fetch prices (PIAYN_PRICES_URL).",
    "spend.prices.refreshing": "Refreshing…",
    "spend.prices.matched": "Prices found for {priced} of {total} CLIProxyAPI models",
    "spend.prices.unmatched": "{count, plural, one {# model without a price} other {# models without a price}}",
    "spend.prices.savedOn": "Estimated prices are on.",
    "spend.prices.savedOff": "Estimated prices are off.",
    "spend.prices.refreshed": "Refreshed: {count, plural, one {# priced model} other {# priced models}}",
    "spend.prices.refreshFailed": "Could not refresh: {reason}. The previous list stays in use.",
    "spend.priceErr.redirect": "the price list answered with a redirect",
    "spend.priceErr.http_error": "the price list answered with an error",
    "spend.priceErr.too_large": "the price list is too large",
    "spend.priceErr.timeout": "the price list did not answer in time",
    "spend.priceErr.unreachable": "cannot reach the price list",
    "spend.priceErr.bad_json": "the price list is not JSON",
    "spend.priceErr.bad_shape": "the price list does not look like models.dev's",
    "spend.priceErr.bad_url": "the price list's address is not allowed",
    // Stage 3.4i: token limits (a session's and the daily one): the stop notes, the header chip, the dialog's and the tab's fields
    "note.spend_session_stopped": "Stopped: this session reached its token limit ({used} of {limit} tokens).",
    "note.spend_daily_stopped": "Stopped: today's token limit was reached ({used} of {limit} tokens).",
    "spend.chip": "{used} / {limit}",
    "spend.chipSession": "This session's token limit: {used} of {limit} tokens used",
    "spend.chipParent": "The token limit of the session this one works for: {used} of {limit} tokens used",
    "spend.chipDaily": "Today's token limit (all sessions): {used} of {limit} tokens used",
    "spend.chipOver": "Reached: new messages are refused until the limit is raised.",
    "spend.limit.title": "Token limit",
    "spend.limit.lede": "This session's tokens since it began, its subagents' included. Reaching the limit stops the running answer and refuses new messages until you raise it.",
    "spend.limit.none": "No limit for this session.",
    "spend.limit.used": "{used} of {limit} tokens used",
    "spend.limit.parent": "The session this one works for has a limit: {used} of {limit} tokens used.",
    "spend.limit.openParent": "Open that session's usage",
    "spend.limit.daily": "Today's limit (all sessions): {used} of {limit} tokens used.",
    "spend.limit.warn": "Over 80% of the limit is used.",
    "spend.limit.over": "Limit reached: new messages are refused until you raise it.",
    "spend.limit.field": "Token limit for this session",
    "spend.limit.placeholder": "e.g. 2m or 500k",
    "spend.limit.set": "Set", // SHORT
    "spend.limit.raise": "Raise", // SHORT
    "spend.limit.remove": "No limit", // SHORT
    "spend.limit.bad": "Type a number of tokens, for example 2m or 500k.",
    "spend.limit.saved": "Token limit set: {limit, plural, one {# token} other {# tokens}}.",
    "spend.limit.removed": "Token limit removed.",
    "spend.daily.title": "Daily token limit",
    "spend.daily.lede": "Today's tokens across every session (server time). Reaching the limit stops running answers and refuses new messages until midnight or until you raise it.",
    "spend.daily.none": "No daily limit.",
    "spend.daily.used": "Today: {used} of {limit} tokens used",
    "spend.daily.field": "Daily token limit",
    "spend.daily.saved": "Daily limit set: {limit, plural, one {# token} other {# tokens}}.",
    "spend.daily.removed": "Daily limit removed.",
    "spend.cacheReads": "Cache reads in limits",
    "spend.cacheReads.count": "Count", // SHORT
    "spend.cacheReads.exclude": "Don't count", // SHORT
    "spend.cacheReads.hint": "Whether cache reads count toward the limits. The totals above always include them.",
    "spend.cacheReads.saved": "Saved.",
    "spend.cmdUsage": "/spend shows the usage; /spend 2m sets this session's token limit; /spend off removes it.",

    // ---- subagents
    // Subagents (Stage 3.2h): a spawn's card and the reports card in the parent, the header pill, the list, a child's
    // parent line; the "subagents" switch in Settings > Extensions
    // Stage 3.4w: a delete confirmation's line (the open session's subagents are deleted with it)
    "sa.deleteChildren": "{count, plural, one {# subagent} other {# subagents}} of this session will be deleted too.",
    "sa.card": "Subagent {name}",
    "sa.open": "Open",
    "sa.openTitle": "Open the subagent's session",
    "sa.status.working": "Working",
    "sa.status.idle": "Idle",
    "sa.status.failed": "Failed",
    "sa.status.stopped": "Stopped",
    "sa.status.deleted": "Deleted",
    "sa.asked": "Asked: {text}",
    "sa.report": "{count, plural, one {# subagent report} other {# subagent reports}}",
    "sa.reportStatus.answered": "answered",
    "sa.reportStatus.failed": "failed",
    "sa.reportStatus.stopped": "stopped",
    "sa.reportCut": "Only the start is shown; the subagents' sessions have the rest",
    "sa.chip": "{count, plural, one {# subagent} other {# subagents}}",
    "sa.chipWorking": "{working} of {count} working",
    "sa.chipTitle": "This session's subagents",
    "sa.parent": "Subagent “{name}” of {title}",
    "sa.parentGone": "Subagent “{name}”; the session that started it was deleted",
    "sa.list": "Subagents",
    "sa.listLabel": "This session's subagents",
    "sa.close": "Close",
    "sa.none": "This session has no subagents",
    "sa.menu": "Subagents",
    "sa.group": "Subagents",
    "err.subagents_in_worktree": "{count, plural, one {# subagent or team member of this session works} other {# subagents or team members of this session work}} in its worktree: delete them first",
    "ext.subagents.title": "Subagents",
    "ext.subagents.desc": "The agent can start background helper sessions in the same project with the subagent tool; their answers come back to it. Off: the tool is taken away (running subagents still report).",
    // Stage 3.4s: a child on another model than the session's (the chip's tooltip on its card and list row)
    "sa.modelTitle": "Runs on another model than this session: {model}",
    // Stage 3.4v: a read-only subagent's chip (its card, its list row, its own parent line)
    "sa.readOnly": "Read-only", // SHORT
    "sa.readOnlyTitle": "This subagent only reads: writing, editing and other commands are blocked, for good",

    // ---- teams
    // Agent Teams (Stage 3.3g): a team member's start card, the linked-session pill and list, a member's line under the
    // header, a team message's card, the paused bar and Continue; the "teams" switch in Settings > Extensions
    // Stage 3.4w: the sidebar's team marks (a member's row, a lead's: the row link's tooltip), a lead's delete confirmation
    "team.rowMember": "Team member “{name}” of {lead}",
    "team.rowLead": "Team lead: {count, plural, one {# member} other {# members}}",
    "team.deleteMembers": "{count, plural, one {# team member} other {# team members}} working in its worktree ({names}) will be deleted too.",
    "team.deleteOthers": "{count, plural, one {# team member stays} other {# team members stay}} in the list ({names}), but the team ends without its lead.",
    "team.card": "Team member {name}",
    "team.openTitle": "Open the team member's session",
    "team.status.working": "Working",
    "team.status.idle": "Idle",
    "team.status.deleted": "Deleted",
    "team.chip": "{count, plural, one {# team member} other {# team members}}",
    "team.chipLinked": "{count, plural, one {# linked session} other {# linked sessions}}",
    "team.chipTitle": "This session's team and subagents",
    "team.list": "Team",
    "team.listLinked": "Linked sessions",
    "team.listLabel": "This session's linked sessions",
    "team.group": "Team",
    "team.relay": "{sent} of {max} messages without you",
    "team.parent": "Team member “{name}” of {title}",
    "team.parentGone": "Team member “{name}”; the team's lead was deleted",
    "team.peers": "The other members",
    "team.more": "+{count}",
    "team.from": "From {name}",
    "team.fromLead": "From the lead",
    "team.to": "to {name}",
    "team.lead": "the lead",
    "team.cut": "Only the start is shown; Export has the whole message",
    "team.paused": "The team sent {max} messages without you and is paused. Write in any of its sessions, or continue.",
    "team.resume": "Continue",
    "team.resumeTitle": "Let the team send messages again",
    "team.resumed": "The team can send messages again",
    "team.resumeFailed": "Could not resume the team",
    "ext.teams.title": "Agent teams",
    "ext.teams.desc": "The agent can start team members with the team tool: sessions of their own in the same project that you see in the list and can talk to; the lead and the members message each other. Nothing comes back by itself, and 20 messages without you pause the team. Off: the tool is taken away (the team's sessions stay).",

    // ---- think-chip
    // the composer's thinking chip and its menu (Stage 3.6i)
    "tc.label": "Thinking level: {level}",
    "tc.menu": "Thinking level",

    // ---- thinking
    // /thinking's list (Stage 3.6h): what each level does, the list's head, the current level's mark
    "think.hint.off": "Answers right away, no thinking",
    "think.hint.minimal": "Thinks very briefly",
    "think.hint.low": "Thinks lightly",
    "think.hint.medium": "Thinks moderately",
    "think.hint.high": "Thinks deeply (slower)",
    "think.hint.xhigh": "Thinks more deeply (slower still)",
    "think.hint.max": "Thinks the deepest (slowest)",
    "think.listHead": "Thinking level · {model}",
    "think.now": "Now",
    "think.pickModel": "Switch to a model with thinking levels to choose one",
    "think.reasoningModels": "Models with thinking levels",

    // ---- topbar
    // sidebar footer, top bar
    "status.idle": "Idle", // SHORT
    "status.working": "Working", // SHORT
    "status.reconnecting": "Reconnecting…", // SHORT
    "status.compacting": "Compacting…",
    "model.unset": "No model set",
    "model.none": "none",
    "settings.open": "Settings",
    "logout": "Sign out",
    "topbar.menu": "Menu",

    // ---- viewer
    // file viewer (Stage 2.4a): a path opens the file, folder or image
    "viewer.open": "Open {path}",
    "viewer.label": "File viewer",
    "viewer.close": "Close", // SHORT
    "viewer.copyPath": "Copy path",
    "viewer.copied": "Path copied",
    "viewer.copyFailed": "Couldn't copy",
    "viewer.up": "Parent folder",
    "viewer.loading": "Loading…",
    "viewer.failed": "Couldn't open it: {error}",
    "viewer.binary": "Binary file, not shown ({size})",
    "viewer.tooLarge": "Too large to show ({size}). Ask the agent to show the part you need",
    "viewer.emptyDir": "Empty folder",
    "viewer.emptyFile": "(empty file)",
    "viewer.items": "{count, plural, one {# item} other {# items}}",
    "viewer.truncated": "{count, plural, one {Only the first # is shown} other {Only the first # are shown}}",
    "viewer.maskedName": "Its name holds a hidden secret value, so it cannot be opened here",
    "viewer.source": "Source", // SHORT
    "viewer.rendered": "Preview", // SHORT
    "viewer.badImage": "Not a viewable image (png, jpeg, gif, webp)",
    "mention.label": "File mentions",
    "mention.loading": "Loading files…",
    "mention.none": "No matching files",
    "mention.failed": "Couldn't load the file list",
    "mention.truncated": "Too many files: only part of the list is searched",
    "cmd.label": "Commands",
    "cmd.compact": "Summarize older messages to free up context",
    "cmd.compact.args": "[what to keep]",
    "cmd.reset": "Start a new context; the history stays",
    "cmd.reset.args": "[handoff note]",
    "cmd.instructions": "See or set this session's instructions",
    "cmd.model": "Switch this session's model",
    "cmd.model.args": "[name | default]",
    "cmd.thinking": "Set the thinking level",
    "cmd.thinking.args": "[level]",
    "cmd.stop": "Stop the current run",
    "cmd.changes": "Review uncommitted changes, file by file",
    "cmd.export": "Download this conversation as Markdown",
    "cmd.help": "List the commands",
    "cmd.needSession": "/{name} needs an open session",
    "cmd.failed": "/{name} failed: {error}",
    "cmd.noModel": "No model matches “{query}”",
    "cmd.modelSet": "Model: {model}",
    "cmd.modelFollow": "Following the default model",
    "cmd.modelPinned": "The model is pinned and cannot be changed",
    "cmd.noThinking": "{model} has no thinking levels to choose",
    "cmd.badLevel": "The thinking level is one of {levels}",
    "cmd.thinkingSet": "Thinking: {level}",
    "cmd.notWorking": "Nothing is running",
    "cmd.busy": "Wait until the request in progress finishes, then try /{name} again",
    "cmd.kindTemplate": "template",
    "cmd.kindSkill": "skill",
    "cmd.skillArgs": "[what to do]",
    "cmd.expandedTemplate": "Template /{name}",
    "cmd.expandedSkill": "Skill {name}",
    "err.outside_project": "This path is outside the project",
    "err.no_such_file": "No such file or folder",

    // ---- webhooks
    // Settings > Webhooks (Stage 3.2g): addresses other services post to, each post a message to one session
    // (GET / POST / DELETE /api/webhooks); the "webhooks" switch in Settings > Extensions
    "settings.webhooks": "Webhooks", // SHORT
    "settings.webhooks.lede": "Addresses other services (GitHub, a deploy, a monitor) post to. Each post becomes a message to the session you choose, with your instructions; what came is marked as data.",
    "hook.off": "Webhooks are off in Settings > Extensions: every address answers 404 until you turn them on. You can make webhooks meanwhile.",
    "hook.addTitle": "New webhook",
    "hook.name": "Name",
    "hook.namePlaceholder": "e.g. GitHub pushes",
    "hook.target": "Session",
    "hook.kind": "Kind",
    "hook.kindGithub": "GitHub (signed)",
    "hook.kindGeneric": "Generic (secret in the address)",
    "hook.instructions": "Instructions",
    "hook.instructionsPlaceholder": "e.g. If a CI run failed, find out why and tell me",
    "hook.addHint": "Empty: the agent says in a line what happened. Posts reach only this server's own address (no public address is made).",
    "hook.add": "Create", // SHORT
    "hook.added": "Created. The address shows only this once.",
    "hook.noSessions": "No sessions",
    "hook.none": "No webhooks yet.",
    "hook.loading": "Loading…",
    "hook.loadFailed": "Could not load the webhooks.",
    "hook.saveFailed": "Could not save. Try again.",
    "hook.session": "Session: {title}",
    "hook.sessionGone": "Its session is gone",
    "hook.posts": "{count, plural, one {# post} other {# posts}}, last {when}",
    "hook.noPosts": "No posts yet",
    "hook.madeTitle": "Copy this now",
    "hook.madeHint": "It is not shown again. If you lose it, rotate the secret.",
    "hook.url": "Address",
    "hook.secret": "Secret",
    "hook.githubHint": "In the GitHub repository's Settings > Webhooks > Add webhook, put the address in Payload URL and the secret in Secret. Content type application/json is best.",
    "hook.copy": "Copy", // SHORT
    "hook.copied": "Copied.",
    "hook.copyFailed": "Could not copy. Copy it from the box.",
    "hook.done": "Done", // SHORT
    "hook.rotate": "Rotate secret", // SHORT
    "hook.rotateTitle": "Rotate the secret?",
    "hook.rotateBody": "{name}: the current secret (and a generic webhook's address) stops working at once. The service needs the new one.",
    "hook.rotated": "New secret made. It shows only this once.",
    "hook.delete": "Delete", // SHORT
    "hook.deleteTitle": "Delete this webhook?",
    "hook.deleted": "Deleted.",
    "hook.cancel": "Cancel", // SHORT
    // Stage 3.4x: a hook edited in its card (POST /api/webhooks/<id>)
    "hook.edit": "Edit", // SHORT
    "hook.editTitle": "Edit {name}",
    "hook.editHint": "The address and the secret stay the same. To change them, rotate the secret.",
    "hook.save": "Save", // SHORT
    "hook.saved": "Saved.",
    "hook.chooseSession": "Choose a session",
    // Stage 3.4y: a GitHub hook's event filter (events in a create and an edit) and its ignored count
    "hook.events": "Events (GitHub)",
    "hook.eventsPlaceholder": "e.g. push, pull_request.opened, workflow_run.completed",
    "hook.eventsHint": "Empty: every event GitHub sends. Add .action to take only that action (pull_request.opened). Other events are answered 200 and not sent. Choose the events in GitHub too.",
    "hook.eventsAll": "all events",
    "hook.eventsOnly": "only {list}",
    "hook.ignored": "{count, plural, one {# ignored} other {# ignored}}",
    "ext.webhooks.title": "Webhooks",
    "ext.webhooks.desc": "Posts from other services to the addresses made in Settings > Webhooks become messages to a session. Off: every address answers 404.",
    "err.bad_webhook": "The webhook is not valid.",
    "err.bad_webhook_name": "Give the webhook a name (up to {max} characters).",
    "err.webhook_too_long": "Instructions are {max} characters at most.",
    "err.no_such_webhook": "That webhook is gone.",
    "err.too_many_webhooks": "You can have {max} webhooks at most. Delete one first.",
    "err.webhook_no_session": "That session is gone.",
    "err.bad_webhook_events": "Events are GitHub event names such as push or issues.opened, {max} at most; ping alone is not a filter (it is always answered). A generic webhook takes none.",

    // ---- worktrees
    // per-session git worktrees (Stage 2.3b): the project menu's option, the header pill, Remove worktree, notes, errors
    "menu.removeWorktree": "Remove worktree", // SHORT
    "worktree.option": "Own git worktree",
    "worktree.optionHint": "New sessions get a git worktree and branch of their own, so several can work in parallel without overwriting each other",
    "worktree.pillTitle": "Works in its own git worktree · branch {branch}",
    "worktree.branchTitle": "Git branch {branch}",
    "worktree.detachedTitle": "Detached HEAD · commit {sha} (no branch)",
    "worktree.removeTitle": "Remove the worktree?",
    "worktree.removeYes": "Remove", // SHORT
    "worktree.removeConfirm": "The worktree folder of “{title}” is deleted, with any uncommitted changes in it. The branch {branch} and its commits stay.",
    "worktree.removed": "Worktree removed; the branch {branch} stays",
    "worktree.removeFailed": "Could not remove the worktree: {error}",
    "worktree.fallback": "{error}. Started a normal session in the project folder instead.",
    "worktree.skipped": "{count, plural, one {# new file was} other {# new files were}} too big to copy into the worktree",
    "note.worktree_created": "Working in its own git worktree on branch {branch}.",
    "note.worktree_created_skipped": "Working in its own git worktree on branch {branch}. {count, plural, one {# new file was} other {# new files were}} too big to copy.",
    "note.worktree_removed": "Removed the worktree; the branch {branch} stays, and the session works in the project folder again.",
    "err.worktree_unavailable": "This project can't have a worktree: {reason}",
    "err.worktree_failed": "Could not make the worktree",
    "err.worktree_remove_failed": "Could not remove the worktree",
    "err.no_worktree": "This session has no worktree",
    "err.session_busy": "The session is working: stop it first",
    "err.bad_worktree": "Invalid worktree option",
    "deny.not_git": "Not a git repository",
    "deny.not_toplevel": "Not the top folder of its git repository",
    "deny.not_main": "Its .git is not a folder (a worktree or submodule of another repository)",
    "deny.no_commits": "The repository has no commits yet",
  };
})(typeof window !== "undefined" ? window : globalThis);
