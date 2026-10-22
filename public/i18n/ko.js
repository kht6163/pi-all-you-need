// piayn UI dictionary: ko (Korean), the SOURCE locale. Every other locale (en.js, ja.js, zh-CN.js) has exactly these
// keys; a key missing there falls back to this file, and a key missing here shows as the key itself.
//
// FORMAT (for translators)
// - One flat object of "namespace.name": "text" pairs in "// ---- <feature>" sections. Keep every key in its section;
//   translate only the values. Every locale has the same sections in the same order (by name) and, in each, the same
//   keys (keep ko's order within a section; the tests compare them as sets).
// - Placeholders: {name} is replaced at run time (numbers are formatted for the locale: 1234 -> "1,234"). Keep every
//   placeholder of the Korean value, with the same name; you may move it within the sentence. Unknown names stay as
//   written, so a typo shows up as a literal "{nmae}".
// - Plurals (ICU-lite, one level): {count, plural, one {# file} other {# files}}. "#" is the formatted count. The
//   categories are those of Intl.PluralRules for the locale (zero one two few many other, or =0 / =1 for an exact
//   number); "other" is required. Korean, Japanese and Chinese only need "other"; English needs "one" and "other".
// - Plain text only: values go into textContent / attribute values, never HTML. Use the typographic characters you
//   need directly (… ’ ·).
// - "lang.name" is the language's own name in its own script (shown in the language picker) — never translated.
// - Keys marked SHORT below are buttons, badges or status words that must fit narrow phone widths: keep them to about
//   12 characters (6 CJK characters). pv.help.p1 must keep its {path} placeholder (the code element goes there).
//
// ADDING KEYS (for developers)
// - A new feature adds its own "// ---- <feature>" section (a lowercase name: a-z, 0-9, "-") at its alphabetical place
//   (byte order), in all four files, with the same keys. Never append at the end of the file; add to another section
//   only when you change that feature. A key appears once per file.
// - Tests (tests/unit-ui-lib.test.ts) check that every locale has exactly these keys (as a set), the same sections with
//   the same keys in each, no key written twice in a file (a repeated key would parse; the later value would win), the
//   same placeholders per key, and that every key the UI names exists.
"use strict";
(function (root) {
  (root.PiaynLocales = root.PiaynLocales || {}).ko = {
    // ---- appearance
    // appearance (Stage 2.5u): settings > Appearance (text size, width, density)
    "settings.appearance": "화면",
    "appearance.font": "글자 크기",
    "appearance.fontS": "작게", // SHORT
    "appearance.fontM": "보통", // SHORT
    "appearance.fontL": "크게", // SHORT
    "appearance.width": "내용 폭",
    "appearance.widthNormal": "보통", // SHORT
    "appearance.widthWide": "넓게", // SHORT
    "appearance.widthFull": "화면 전체", // SHORT
    "appearance.density": "간격",
    "appearance.densityComfortable": "여유 있게", // SHORT
    "appearance.densityCompact": "촘촘하게", // SHORT

    // ---- attachments
    "att.label": "파일 첨부",
    "att.title": "파일 첨부 (붙여넣기·끌어다 놓기도 돼요)",
    "att.titleNoVision": "파일 첨부 (이 모델은 이미지를 볼 수 없어 경로만 전달돼요)",
    "att.reading": "준비 중…",
    "att.uploading": "업로드 중 {percent}%",
    "att.retry": "다시 시도",
    "att.retryLabel": "다시 시도: {name}",
    "att.remove": "첨부 빼기 (파일은 작업 폴더에 남아요)",
    "att.removeLabel": "첨부 빼기: {name}",
    "att.noProvider": "프로바이더가 설정되지 않아 첨부할 수 없어요",
    "att.sessionFailed": "세션을 만들지 못했어요: {error}",
    "att.loginRequired": "로그인이 필요해요",
    "att.notSent": "{name} · 이미지가 모델에 전달되지 않았어요",
    "upload.err.too_large": "파일이 너무 커요 (최대 10MB)",
    "upload.err.secret": "서버의 비밀 값이 들어 있어 거부됐어요",
    "upload.err.unscannable": "비밀 값 검사를 끝낼 수 없어 거부됐어요",
    "upload.err.too_many": "이 세션의 첨부 파일이 너무 많아요 (최대 200개)",
    "upload.err.too_many_attachments": "한 메시지에 최대 10개까지 첨부할 수 있어요",
    "upload.err.busy": "업로드가 몰려 있어요. 잠시 후 다시 시도하세요",
    "upload.err.not_found": "첨부 파일을 찾을 수 없어요 (삭제되었거나 바뀌었어요)",
    "upload.err.not_plain": "uploads 폴더가 일반 폴더가 아니에요",
    "upload.err.bad_data": "파일을 읽지 못했어요",
    "upload.err.bad_attachment": "첨부 정보가 올바르지 않아요",
    "upload.err.exists": "같은 이름의 파일이 너무 많아요",
    "upload.err.network": "네트워크 오류로 업로드하지 못했어요",
    "upload.err.fs": "서버에 파일을 저장하지 못했어요 (서버 로그 확인)",
    "upload.failed": "업로드 실패 ({detail})",
    "error.unknown": "알 수 없는 오류",

    // ---- branches
    // branch picker (Stage 3.1e): the header's branch pill opens it; switches the session's folder or makes a branch
    "branch.menu": "브랜치 전환…",
    "branch.title": "브랜치",
    "branch.placeholder": "거르거나 새 브랜치 이름 입력",
    "branch.list": "브랜치",
    "branch.current": "현재",
    "branch.create": "{from}에서 {name} 브랜치 만들기",
    "branch.inRoot": "프로젝트 폴더에서 체크아웃됨",
    "branch.inSession": "세션 {id}의 worktree에서 사용 중",
    "branch.inSessionAny": "어느 세션의 worktree에서 사용 중",
    "branch.inOther": "다른 worktree에서 체크아웃됨",
    "branch.masked": "숨김: 이름에 비밀 값이 있어요",
    "branch.shared": "이 세션은 프로젝트 폴더에서 작업해요: 전환하면 다른 세션 {count}개에도 바뀌고, 그 세션들에도 알려요.",
    "branch.sharedNone": "이 세션은 프로젝트 폴더 자체에서 작업해요: 전환하면 폴더의 파일이 바뀌어요.",
    "branch.ownWorktree": "이 세션은 자기 worktree가 있어요: 이 세션만 전환돼요.",
    "branch.sharedWorktree": "이 worktree는 다른 세션 {count}개(주인 세션과 하위 에이전트)와 함께 써요: 전환하면 그 세션들에도 바뀌고, 그 세션들에도 알려요.",
    "branch.dirty": "커밋하지 않은 변경이 있는 파일 {count}개: 전환하려면 커밋하거나 되돌리세요 (새 브랜치는 그대로 가져가요).",
    "branch.loading": "브랜치를 불러오는 중…",
    "branch.empty": "맞는 브랜치가 없어요",
    "branch.more": "{count}개 더 있어요: 입력해서 거르세요",
    "branch.busy": "세션이 작업 중이에요: 끝난 뒤에 전환하거나 중지하세요.",
    "branch.switched": "{branch}(으)로 전환했어요",
    "branch.created": "{branch}을(를) 만들고 전환했어요",
    "branch.failed": "전환하지 못했어요: {error}",
    "branch.loadFailed": "브랜치 목록을 불러오지 못했어요: {error}",
    "branch.close": "닫기",
    // Stage 3.2c: the current branch's upstream line, the /branch slash command
    "branch.trackEven": "{upstream} 추적: 같은 커밋이에요",
    "branch.trackAhead": "{upstream} 추적: {ahead}개 앞서 있어요",
    "branch.trackBehind": "{upstream} 추적: {behind}개 뒤처져 있어요",
    "branch.trackBoth": "{upstream} 추적: {ahead}개 앞서고 {behind}개 뒤처져 있어요",
    "branch.trackHint": "마지막으로 fetch한 원격 상태 기준이에요 (piayn은 fetch하지 않아요)",
    "branch.cmdUsage": "/branch 뒤에는 브랜치 이름이나 -c 새 이름을 쓰세요",
    "branch.cmdUnavailable": "이 세션의 폴더에는 전환할 git 브랜치가 없어요",
    "branch.cmdSame": "이미 {branch} 브랜치예요",
    "branch.cmdNoSuch": "{name} 브랜치가 없어요. 만들려면 /branch -c {name}",
    "cmd.branch": "브랜치 목록을 열거나, 이름을 쓰면 그 브랜치로 전환해요 (-c: 새로 만들기)",
    "cmd.branch.args": "[이름 | -c 새 이름]",
    "note.branch_switched": "브랜치를 {from}에서 {to}(으)로 전환했어요.",
    "note.branch_created": "{from}에서 {to} 브랜치를 만들고 전환했어요.",
    "note.branch_switched_by": "세션 {session}이(가) 이 폴더를 {from}에서 {to}(으)로 전환했어요.",
    "err.branch_unavailable": "이 세션의 폴더는 git 저장소의 최상위가 아니에요",
    "err.bad_branch": "올바른 브랜치 이름이 아니에요",
    "err.no_such_branch": "그 브랜치가 더 이상 없어요",
    "err.branch_exists": "같은 이름의 브랜치가 이미 있어요",
    "err.branch_in_use": "그 브랜치는 다른 worktree에서 체크아웃되어 있어요",
    "err.uncommitted_changes": "커밋하지 않은 변경이 있는 파일 {count}개: 먼저 커밋하거나 되돌리세요",
    "err.sessions_busy": "이 폴더에서 일하는 다른 세션이 작업 중이에요 ({busy}개): 먼저 중지하세요",

    // ---- changes
    // the Changes view (Stage 2.5a): GET /api/sessions/:id/changes*, POST /changes/revert
    "changes.open": "변경 사항", // SHORT
    "changes.openCount": "{count, plural, other {변경 사항: 바뀐 파일 #개}}",
    "changes.title": "변경 사항",
    "changes.close": "닫기", // SHORT
    "changes.refresh": "새로고침",
    "changes.back": "목록으로",
    "changes.filter": "보기",
    "changes.all": "전체", // SHORT
    "changes.piOnly": "π만", // SHORT
    "changes.piOnlyTitle": "이 세션에서 에이전트가 쓰거나 편집한 파일만",
    "changes.loading": "불러오는 중…",
    "changes.failed": "변경 사항을 불러오지 못했어요: {error}",
    "changes.count": "{count, plural, =0 {커밋하지 않은 변경이 없어요} other {커밋하지 않은 변경 #개}}",
    "changes.countPi": "{count, plural, =0 {에이전트가 편집한 파일이 없어요} other {에이전트가 편집한 파일 #개}}",
    "changes.none": "커밋하지 않은 변경이 없어요",
    "changes.nonePi": "이 세션에서 에이전트가 편집한 파일이 없어요",
    "changes.notGit": "git 저장소가 아니에요. 에이전트가 편집한 파일만 보여요",
    "changes.noCommits": "아직 커밋이 없어요. 모든 파일이 새 파일이에요",
    "changes.more": "{count, plural, other {바뀐 파일 #개는 목록에 없어요}}",
    "changes.byPi": "이 세션에서 에이전트가 편집함",
    "changes.noChange": "커밋하지 않은 변경 없음",
    "changes.masked": "경로에 숨긴 비밀 값이 있어서 여기서 열 수 없어요",
    "changes.otherSession": "이 세션을 열어야 파일을 볼 수 있어요",
    "changes.status.M": "수정됨",
    "changes.status.A": "추가됨",
    "changes.status.D": "삭제됨",
    "changes.status.R": "이름 바뀜",
    "changes.status.new": "새 파일(추적 안 됨)",
    "changes.renamedFrom": "{path}에서",
    "changes.diffFailed": "diff를 불러오지 못했어요: {error}",
    "changes.binary": "바이너리 파일이라 텍스트 diff가 없어요",
    "changes.noDiff": "텍스트 변경이 없어요",
    "changes.truncated": "diff가 너무 길어서 앞부분만 보여요",
    "changes.openFile": "파일 열기", // SHORT
    "changes.revert": "되돌리기", // SHORT
    "changes.revertTitle": "{path}를 되돌릴까요?",
    "changes.revertBody": "커밋하지 않은 변경을 취소해요. 파일이 마지막 커밋 상태로 돌아가요.",
    "changes.revertBodyNew": "마지막 커밋 뒤에 새로 생긴 파일이라 삭제돼요.",
    "changes.revertNote": "에이전트에게는 대화 기록의 메모로 알려요. 되돌린 뒤에는 취소할 수 없어요.",
    "changes.revertYes": "되돌리기", // SHORT
    "changes.revertCancel": "취소", // SHORT
    "changes.reverted": "{path}를 되돌렸어요",
    "changes.revertedDeleted": "{path}를 되돌렸어요. 새 파일은 삭제했어요",
    "changes.revertFailed": "되돌리지 못했어요: {error}",
    "note.file_reverted": "{path}를 마지막 커밋 상태로 되돌렸어요.",
    "note.file_reverted_deleted": "{path}를 되돌렸어요. 마지막 커밋 뒤에 새로 생긴 파일이라 삭제했어요.",
    "err.no_such_change": "그 파일에는 이제 커밋하지 않은 변경이 없어요",
    "err.not_revertible": "이 파일은 여기서 되돌릴 수 없어요({reason}). git을 쓰세요",
    "err.git_failed": "git이 실패했어요. 다시 시도하세요",
    "deny.renamed": "이름이 바뀐 파일이에요",
    "deny.conflict": "병합 충돌이 있어요",
    "deny.folder": "중첩된 저장소예요",

    // ---- chat
    // chat log
    "chat.thinking": "생각 중…",
    "live.working": "작업 중…",
    "live.retrying": "다시 시도하는 중",
    "live.retryingCompaction": "요약을 다시 시도하는 중",
    "live.compacting": "컨텍스트 요약 중…",
    "live.retryIn": "· {seconds}초 후",
    "live.retryTitle": "{attempt}번째 시도, 직전 오류: {error}",
    "queue.metaSteer": "끼어들기 대기",
    "queue.metaFollowUp": "대기열",
    "queue.metaOther": "대기",
    "queue.withdraw": "보내기 취소",
    "queue.alreadySent": "이미 에이전트에 전달된 메시지라 취소할 수 없어요",
    "queue.withdrawFailed": "취소 실패: {error}",
    "code.copy": "복사", // SHORT
    "code.copyLabel": "코드 복사",
    "code.copied": "복사됨", // SHORT
    "menu.export": "Markdown으로 내보내기", // SHORT
    "export.failed": "내보내지 못했어요: {error}",
    "answer.copy": "답변 복사",
    "answer.speedTps": "{tps} tok/s",
    "answer.speedTtft": "첫 토큰 {time}",
    "answer.speedTitleTps": "초당 {tps} 토큰",
    "answer.speedTitleTtft": "첫 토큰까지 {time}",
    "answer.speedTitleOutput": "{count, plural, other {출력 #토큰}}",
    "thinking.label": "생각", // SHORT
    "thinking.live": "생각하는 중…", // SHORT
    "log.jumpLatest": "최신 메시지로 이동",
    "log.jumpLatestShort": "최신으로", // SHORT
    "log.loadEarlier": "이전 메시지 불러오기",
    "log.loadingEarlier": "불러오는 중…",
    "log.loadEarlierFailed": "이전 메시지를 불러오지 못했어요: {error}",
    "settings.thinking": "생각 과정",
    "settings.thinkingHint": "모델의 생각 과정을 대화에 보일지 정해요. 답변이 시작되면 접혀요.",
    "settings.thinkingShow": "보이기", // SHORT
    "settings.thinkingHide": "숨기기", // SHORT
    "code.copyFailed": "복사 실패", // SHORT
    "code.fold": "접기", // SHORT
    "code.expand": "{count, plural, other {전체 #줄 보기}}",
    "tool.verb.bash": "실행", // SHORT
    "tool.verb.read": "읽기", // SHORT
    "tool.verb.write": "쓰기", // SHORT
    "tool.verb.edit": "수정", // SHORT
    "tool.verb.generic": "도구", // SHORT
    "tool.badge.error": "실패", // SHORT
    "tool.badge.interrupted": "중단됨", // SHORT
    "tool.badge.aborted": "정지됨", // SHORT
    "tool.newFile": "새 파일 내용",
    "tool.editN": "변경 {n}/{total}",
    "tool.running": "(실행 중…)",
    "tool.noOutput": "(출력 없음)",
    "tool.verb.codemode": "스크립트", // SHORT
    "tool.calls": "{count, plural, other {도구 호출 #개}}",
    "tool.callsLabel": "스크립트가 실행한 도구 호출 ({n})",
    "tool.callsDropped": "{count, plural, other {표시되지 않은 호출 #개}}",
    "tool.call.cancelled": "취소됨", // SHORT
    "tool.call.running": "실행 중", // SHORT
    "tool.call.pending": "대기 중", // SHORT
    "tool.call.ok": "완료", // SHORT
    "tool.script": "스크립트",
    "tool.output": "출력",
    "tool.showFull": "전체 출력 보기",
    "tool.showFullFailed": "전체 출력을 불러오지 못했어요: {error}",
    "tool.fullCut": "(앞부분 1 MB만 보여요)",
    "tool.callCut": "(마지막 2,000자만 보여요)",
    "tool.image": "이미지 {n}",
    "tool.imageFailed": "이미지 {n}: 보여 줄 수 없어요",
    "tool.images": "{count, plural, other {이미지 #개}}", // SHORT
    "toolGroup.read": "{count, plural, other {파일 #개 읽음}}",
    "toolGroup.edit": "{count, plural, other {파일 #개 수정}}",
    "toolGroup.write": "{count, plural, other {파일 #개 작성}}",
    "toolGroup.bash": "{count, plural, other {명령 #개 실행}}",
    "toolGroup.codemode": "{count, plural, other {스크립트 #개 실행}}",
    "toolGroup.other": "{count, plural, other {{name} #회 사용}}",
    "toolGroup.sep": ", ",
    "toolGroup.failed": "{count}개 실패", // SHORT
    "toolGroup.interrupted": "{count}개 중단됨", // SHORT
    "diff.label": "변경 내용",
    "diff.more": "… {count, plural, other {#줄 더}}",

    // ---- cliproxy
    // settings > providers: the CLIProxyAPI card
    "pv.lede": "CLIProxyAPI 주소와 API 키를 넣으면 쓸 수 있는 모델을 모두 불러와요.",
    "pv.urlLabel": "CLIProxyAPI 주소",
    "pv.urlHint": "/v1 없이 입력해도 돼요",
    "pv.keyLabel": "API 키",
    "pv.keyPlaceholder": "API 키",
    "pv.keyPlaceholderStored": "저장된 키 사용 중",
    "pv.keyHintEnv": "환경 변수 {name}에서 읽는 중이에요",
    "pv.keyHintStored": "키 저장됨 · 바꿀 때만 새 키를 입력하세요",
    "pv.keyHintNew": "CLIProxyAPI의 API 키",
    "pv.load": "모델 불러오기",
    "pv.reload": "다시 불러오기",
    "pv.loading": "불러오는 중…",
    "pv.loadingMeta": "CLIProxyAPI에서 모델 목록을 받는 중… (최대 15초)",
    "pv.start": "대화 시작하기",
    "pv.modelTitle": "기본 모델",
    "pv.modelHint": "다음 메시지부터 모든 세션에 적용돼요.",
    "pv.searchPlaceholder": "모델 검색 (이름, ID, 제공사)",
    "pv.searchLabel": "모델 검색",
    "pv.help.summary": "키는 어디에 저장되나요?",
    "pv.help.p1": "키는 이 서버의 {path} 파일(권한 600)에만 저장되고 브라우저로는 다시 보내지 않아요. 모델 목록을 받을 때와 대화할 때만 입력한 CLIProxyAPI 주소로 전송돼요. 리디렉션은 따라가지 않아요.",
    "pv.help.p2": "--auth off(기본)이면 접속이 허용된 기기(이 컴퓨터·Tailscale)에서 누구나 이 설정을 바꿀 수 있어요. 저장된 키를 읽어 갈 수는 없고, 주소를 바꾸려면 키를 다시 입력해야 해요.",
    "pv.notFetched": "아직 모델을 불러오지 않았어요",
    "pv.count": "{count, plural, other {모델 #개}}",
    "pv.fetchedJustNow": "방금 불러옴",
    "pv.fetchedAgo": "{time}에 불러옴",
    "pv.fetchedYesterday": "어제 {time}에 불러옴",
    "pv.usingLastGood": "마지막 성공 목록을 계속 쓰는 중",
    "pv.refreshDirty": "바뀐 주소나 키를 쓰려면 ‘모델 불러오기’를 누르세요",
    "pv.refreshTitle": "저장된 주소와 키로 목록을 다시 받아요",
    "pv.configUnusable": "설정을 쓸 수 없어요: {error}",
    "pv.legacyExternal": "PIAYN_MODELS_JSON으로 지정한 models.json을 쓰고 있어 여기서는 볼 수만 있어요.",
    "pv.legacyHand": "지금은 직접 작성한 models.json을 쓰고 있어요. 여기서 저장하면 piayn이 관리하는 설정으로 바뀌어요 (기존 파일은 .bak로 남아요).",
    "pv.legacyHandEnv": "지금은 직접 작성한 models.json을 쓰고 있어요 (키: 환경 변수 {name}). 여기서 저장하면 piayn이 관리하는 설정으로 바뀌어요 (기존 파일은 .bak로 남아요).",
    "pv.savedMissing": "저장한 모델 {saved}이(가) 새 목록에 없어 {current}을(를) 쓰고 있어요.",
    "pv.lockFlag": "--model 플래그로 {model}에 고정돼 있어요. 바꾸려면 플래그 없이 서버를 다시 시작하세요",
    "pv.lockEnv": "PIAYN_MODEL 환경 변수로 {model}에 고정돼 있어요. 바꾸려면 변수 없이 서버를 다시 시작하세요",
    "pv.emptyList": "주소와 키를 넣고 ‘모델 불러오기’를 누르면 여기에 모델이 나타나요.",
    "pv.noMatch": "‘{query}’와 일치하는 모델이 없어요",
    "pv.loaded": "{count, plural, other {모델 #개를 불러왔어요}}. 기본 모델: {model}",
    "pv.changes": "{added}개 추가, {removed}개 제거",
    "pv.noChanges": "바뀐 모델 없음",
    "pv.hiddenConfirm": "{model}은(는) 채팅용이 아닌 모델(이미지·음성·동영상)이에요. 모든 세션의 다음 메시지가 실패할 수 있어요. 기본 모델로 할까요?",
    "pv.hiddenTitle": "채팅용이 아닌 모델",
    "pv.hiddenYes": "기본 모델로 설정", // SHORT
    "pv.modelChanged": "기본 모델을 {model}(으)로 바꿨어요. 다음 메시지부터 적용돼요.",
    "pv.hiddenWarn": "채팅용이 아닌 모델이라 대화가 실패할 수 있어요",
    "pv.tag.vision": "이미지", // SHORT
    "pv.tag.reasoning": "추론", // SHORT
    "pv.tag.hidden": "비채팅", // SHORT
    "model.tag.codeMode": "코드", // SHORT
    "pv.group.other": "기타",
    "pv.group.hidden": "채팅용이 아닌 모델",
    "pv.group.hiddenFull": "채팅용이 아닌 모델 (이미지·음성·동영상)",
    "pv.group.label": "{label} · {count, plural, other {#개}}",
    "pv.warn.short_key": "키가 {min}자보다 짧아 출력·로그에서 가려지지 않아요",
    "pv.warn.thinking_unused": "이 모델은 추론 설정(--thinking {level})을 쓰지 않아요",
    "pv.err.invalid_url": "주소가 올바르지 않아요. http:// 또는 https://로 시작하는 주소를 입력하세요",
    "pv.err.key_required": "API 키를 입력하세요",
    "pv.err.key_required_base": "주소를 바꾸면 API 키를 다시 입력해야 해요",
    "pv.err.bad_key": "API 키는 공백 없는 영문·숫자·기호여야 해요 (최대 512자)",
    "pv.err.unreachable": "CLIProxyAPI에 연결하지 못했어요. 주소와 서버 실행 여부를 확인하세요",
    "pv.err.timeout": "{seconds}초 안에 응답이 없어 취소했어요",
    "pv.err.unauthorized": "API 키가 거부됐어요. 키를 확인하세요",
    "pv.err.redirect": "주소가 다른 곳으로 리디렉션돼요. 최종 주소를 직접 입력하세요 (키는 리디렉션으로 보내지 않아요)",
    "pv.err.http_error": "CLIProxyAPI가 오류를 돌려줬어요",
    "pv.err.http_error_status": "CLIProxyAPI가 오류를 돌려줬어요 (HTTP {status})",
    "pv.err.too_large": "모델 목록 응답이 너무 커서 받지 않았어요",
    "pv.err.bad_json": "응답이 JSON이 아니에요. 주소가 CLIProxyAPI를 가리키는지 확인하세요",
    "pv.err.bad_shape": "모델 목록 형식을 알 수 없어요",
    "pv.err.empty": "모델이 하나도 없어요",
    "pv.err.busy": "이미 불러오는 중이에요",
    "pv.err.unconfigured": "먼저 주소와 API 키를 저장하세요",
    "pv.err.managed_externally": "PIAYN_MODELS_JSON으로 지정한 models.json을 쓰고 있어 여기서 바꿀 수 없어요",
    "pv.err.model_pinned": "--model / PIAYN_MODEL로 모델이 고정돼 있어요",
    "pv.err.model_pinned_to": "--model / PIAYN_MODEL로 {model}에 고정돼 있어요",
    "pv.err.unknown_model": "목록에 없는 모델이에요. 목록을 다시 불러오세요",
    "pv.err.fs": "설정을 저장하지 못했어요 (서버 로그를 확인하세요)",
    "pv.err.network": "piayn 서버에 연결하지 못했어요",
    "pv.err.generic": "모델 목록을 불러오지 못했어요 ({code})",

    // ---- composer
    "composer.placeholder": "메시지를 입력하세요",
    "composer.label": "메시지",
    "composer.attachments": "첨부 파일",
    "composer.hint": "Enter 전송 · Shift+Enter 줄바꿈",
    "composer.busySteer": "작업 중 · 보내면 다음 단계에 반영돼요",
    "composer.busyFollowUp": "작업 중 · 보내면 끝난 뒤 실행돼요",
    "composer.pasteHint": "붙여 넣은 긴 글은 [Pasted #…] 자리에 원문 그대로 들어가 전송돼요",
    "composer.pasteNotKept": "이 브라우저에 공간이 없어 붙여 넣은 글은 새로고침하면 사라져요",
    "chat.showMore": "더 보기",
    "chat.showLess": "접기",
    "send": "전송",
    "send.waitUpload": "업로드가 끝나면 보낼 수 있어요",
    "send.fixFailed": "실패한 첨부를 빼거나 다시 시도하세요",
    "send.noProvider": "프로바이더가 설정되지 않아 보낼 수 없어요",
    "send.kept": "{message} (입력한 내용은 그대로 있어요)",
    "send.failed": "전송 실패: {error} (입력한 내용과 첨부 파일은 그대로 있어요)",
    "send.imagesSkipped": "이 모델은 이미지를 지원하지 않아 파일 경로만 전달했어요",
    "send.modelUnavailable": "선택한 모델({model})을 CLIProxyAPI가 제공하지 않아요",
    "send.blockReason": "프로바이더를 먼저 설정하세요",
    "send.err.message_too_large": "메시지가 너무 길어요. 나눠서 보내세요",
    "send.err.text_required": "보낼 내용이 없어요",
    "send.err.bad_json_body": "서버가 요청을 읽지 못했어요",
    "send.err.input_unscannable": "메시지가 너무 커서 비밀 값 검사를 끝낼 수 없어요. 나눠서 보내세요",
    "send.err.queue_full": "대기열이 가득 찼어요 (최대 {max}개). 기다리거나 일부를 취소하세요",

    // ---- empty
    // empty state
    "empty.title": "무엇을 할까?",
    "empty.noModel": "모델이 설정되지 않았어요",
    "empty.setupCta": "프로바이더 설정하기",
    "chip.summarize": "이 저장소 구조 요약해줘",
    "chip.fixTests": "실패하는 테스트 찾아서 고쳐줘",
    "chip.readmeInstall": "README에 설치 방법 추가",
    "chip.reviewCommits": "최근 커밋 변경점 리뷰",

    // ---- extensions
    // Settings > Extensions (Stage 3.1a): on/off switches of optional features (GET / POST /api/extensions); a switch's
    // texts are ext.<id>.title / ext.<id>.desc
    "settings.extensions": "확장", // SHORT
    "settings.extensions.lede": "선택 기능을 켜고 끕니다. 바꾼 내용은 각 세션의 다음 메시지부터 적용됩니다.",
    "ext.on": "켜기", // SHORT
    "ext.off": "끄기", // SHORT
    "ext.stateOn": "켬",
    "ext.stateOff": "끔",
    "ext.note.default": "기본값: {state}",
    "ext.note.changed": "변경됨 (기본값: {state})",
    "ext.loading": "불러오는 중…",
    "ext.loadFailed": "확장 목록을 불러오지 못했습니다.",
    "ext.none": "켜고 끌 수 있는 확장이 없습니다.",
    "ext.saveFailed": "저장하지 못했습니다. 다시 시도해 주세요.",
    "ext.savedOn": "{name}: 켬. 각 세션의 다음 메시지부터 적용됩니다.",
    "ext.savedOff": "{name}: 끔. 각 세션의 다음 메시지부터 적용됩니다.",
    "ext.context-files.title": "프로젝트 컨텍스트 파일 (AGENTS.md / CLAUDE.md)",
    "ext.context-files.desc": "세션 폴더에서 프로젝트 루트까지의 AGENTS.md / CLAUDE.md 파일을 시스템 프롬프트에 넣습니다.",
    "err.unknown_extension": "그런 확장이 없습니다.",
    "err.bad_extension": "확장 설정 요청이 올바르지 않습니다.",

    // ---- files
    // the Files tile (Stage 3.1d): tree, Go to file, Alt+E
    "files.open": "파일", // SHORT
    "files.title": "파일",
    "files.goTo": "파일로 이동",
    "files.showHidden": "숨김 표시", // SHORT
    "files.fold": "모든 폴더 접기",
    "files.refresh": "새로 고침",
    "files.close": "닫기", // SHORT
    "files.matches": "일치하는 파일",
    "files.loading": "불러오는 중…",
    "files.empty": "빈 폴더",
    "files.more": "처음 {count}개만 보여요",
    "files.failed": "폴더를 읽지 못했어요: {error}",
    "files.listing": "파일 목록을 만드는 중…",
    "files.listFailed": "파일 목록을 가져오지 못했어요",
    "files.found": "{count}개 일치",
    "files.noMatch": "일치하는 파일이 없어요",
    "files.hidden": "숨김 항목 {count}개 (숨김 표시로 보기)",
    "files.hiddenGit": "숨김·git 무시 항목 {count}개 (숨김 표시로 보기)",
    "files.dirChanged": "안에 바뀐 파일이 있어요",
    "files.deleted": "삭제된 파일 {count}개",
    "files.deletedOpen": "변경 사항에서 보기",
    "files.marksMore": "표시하지 못한 변경 {count}개",
    "keys.files": "파일 트리 열기·닫기",
    "err.not_a_folder": "폴더가 아니에요",

    // ---- find
    // 세션 내 찾기 (Stage 2.5i): #find, Ctrl+F / ⌘F, 세션 메뉴, GET /api/sessions/:id/search
    "find.open": "세션에서 찾기",
    "find.label": "이 세션에서 찾기",
    "find.placeholder": "메시지, 명령, 파일에서 찾기…",
    "find.prev": "이전 결과 (Enter)",
    "find.next": "다음 결과 (Shift+Enter)",
    "find.close": "찾기 닫기 (Esc)",
    "find.searching": "찾는 중…", // SHORT
    "find.none": "결과 없음", // SHORT
    "find.count": "{index}/{total}", // SHORT
    "find.total": "{count, plural, other {#개 찾음}}", // SHORT
    "find.newest": "최근 {count}개까지 이동할 수 있어요",
    "find.failed": "찾지 못했어요: {error}",
    "find.badQuery": "찾을 말을 1~{max}자로 입력해 주세요",
    "find.notShown": "불러온 기록에 없어요", // SHORT
    "find.you": "나",
    "find.pi": "π",
    "find.thinking": "생각",
    "find.note": "알림",
    "find.tool": "도구",

    // ---- fork
    // 포크(Stage 2.3e): 답변에서 갈라지는 새 세션, 계보 표시
    "fork.action": "포크", // SHORT
    "fork.menu": "이 답변에서 포크",
    "fork.here": "여기서 포크",
    "fork.worktree": "별도 git 워크트리",
    "fork.worktreeHint": "포크가 이 세션의 파일 상태에서 시작하는 자기만의 git 워크트리와 브랜치를 가져요",
    "fork.from": "“{title}”에서 포크함",
    "fork.fromGone": "삭제된 세션에서 포크함",
    "fork.rowTitle": "{title}에서 포크함",
    "fork.failed": "포크하지 못했어요: {error}",
    "fork.fallback": "{error}. 워크트리 없이 포크했어요. 포크는 프로젝트 폴더에서 작업해요.",
    "err.not_forkable": "도구를 호출하지 않은 답변에서만 포크할 수 있어요",
    "err.no_such_entry": "이 세션에 그 메시지가 없어요",
    "err.bad_entry": "잘못된 메시지 ID예요",

    // ---- goals
    // 완료 조건 (Stage 2.5j): POST /api/sessions/:id/goal, #goal-chip, /until, 완료 조건 알림
    "menu.goal": "완료 조건…",
    "cmd.until": "bun test 같은 검사 명령이 통과할 때까지 계속해요 (최대 5번 검사)",
    "cmd.until.args": "[명령]",
    "goal.chip": "완료 조건: {command}", // SHORT
    "goal.chipTries": "완료 조건 ({tries}/{max}): {command}", // SHORT
    "goal.chipChecking": "검사 중: {command}", // SHORT
    "goal.chipTitle": "완료 조건 {command}: 답할 때마다 실행하고, 실패하는 동안 에이전트가 계속 작업해요 ({max}번 중 {tries}번 검사함). 눌러서 바꾸거나 없애요.",
    "goal.title": "완료 조건 — {title}",
    "goal.lead": "에이전트가 답할 때마다 이 명령을 세션 폴더에서(샌드박스 안에서) 실행해요. 종료 코드가 0이면 끝이에요. 아니면 에이전트가 출력의 끝부분을 받아 계속 작업해요. 검사는 최대 5번이에요.",
    "goal.leadDrop": "비워 두면 완료 조건을 없애요. 중지해도 없어져요.",
    "goal.leadStop": "중지하면 완료 조건이 없어져요.",
    "goal.label": "검사 명령",
    "goal.placeholder": "bun test",
    "goal.save": "설정", // SHORT
    "goal.set": "완료 조건을 정했어요. 이 명령이 통과할 때까지 에이전트가 계속 작업해요: {command}",
    "goal.dropped": "완료 조건을 없앴어요",
    "err.bad_goal": "통과해야 할 명령을 입력해 주세요 (예: bun test)",
    "err.goal_secret": "명령에 비밀 값이 들어 있어요",
    "err.goal_masked": "명령에 가려진 부분([REDACTED])이 남아 있어요. 실제 값을 다시 입력하거나 그 부분을 지운 뒤 저장하세요",
    "note.goal_set": "완료 조건을 정했어요: {command} (통과할 때까지 계속, 최대 {max, plural, other {#번}} 검사).",
    "note.goal_dropped": "완료 조건을 없앴어요: {command}.",
    "note.goal_met": "{command} 통과 ({max}번 중 {tries}번째 검사): 완료 조건을 채웠어요.",
    "note.goal_gave_up": "{max, plural, other {#번}} 검사해도 실패해서 검사를 멈췄어요: {command}.",
    "note.goal_failed": "{command} 실패 (종료 코드 {code}, {max}번 중 {tries}번째 검사): 에이전트가 계속 작업해요.",
    "note.goal_cut_off": "서버 재시작으로 {command} 검사가 끊겼어요 ({max}번 중 {tries}번째). 다음 답 뒤에 다시 실행해요.",
    "note.goal_output": "출력 보기", // SHORT

    // ---- language
    "lang.name": "한국어",
    "lang.label": "언어",

    // ---- launcher
    // the launcher (Stage 2.5u): Ctrl+K / ⌘K, #launcher
    "launcher.title": "세션·프로젝트·동작 찾기",
    "launcher.button": "세션·프로젝트·동작 찾기 ({keys})",
    "launcher.placeholder": "무엇을 찾을까요?",
    "launcher.results": "결과",
    "launcher.empty": "맞는 항목이 없어요",
    "launcher.move": "이동", // SHORT
    "launcher.open": "열기", // SHORT
    "launcher.close": "닫기", // SHORT
    "launcher.prefixes": "> 동작 · @ 세션 · # 프로젝트",
    "launcher.kindSession": "세션", // SHORT
    "launcher.kindProject": "프로젝트", // SHORT
    "launcher.kindAction": "동작", // SHORT
    "launcher.settings": "설정: {tab}",
    "launcher.archived": "보관됨",

    // ---- linked-models
    // Settings > Models' card "Subagent and team member models" (Stage 3.4r): the models a subagent or a team member
    // may run on besides its session's own (public/app.d/subagent-models.js)
    "sml.title": "서브에이전트·팀원 모델",
    "sml.hint": "서브에이전트와 팀원은 자기 세션의 모델로 돌아요. 여기서 고른 모델은 에이전트가 따로 골라 쓸 수 있어요. 다른 모델은 비용이 다를 수 있어요.",
    "sml.none": "고른 모델이 없어요. 서브에이전트와 팀원은 세션의 모델만 써요.",
    "sml.some": "모델 {count}개를 고를 수 있어요: {names}",
    "sml.pinned": "서버가 --model로 모든 세션의 모델을 고정해서 이 목록은 지금 쓰이지 않아요.",
    "sml.gone": "지금 못 씀", // SHORT
    "sml.goneGroup": "모델 목록에 없는 모델",
    "sml.failed": "목록을 불러오지 못했어요: {error}",
    "sml.saveFailed": "저장하지 못했어요: {error}",
    "sml.search": "모델 검색",
    "sml.err.bad": "모델 목록이 올바르지 않아요. 50개까지 고를 수 있어요.",

    // ---- login
    "login.tokenPlaceholder": "로그인 토큰 (piayn token)",
    "login.tokenLabel": "로그인 토큰",
    "login.submit": "로그인", // SHORT
    "login.failed": "로그인하지 못했어요",
    "login.invalidToken": "토큰이 올바르지 않아요",
    "login.tooMany": "시도가 너무 많아요. 1분 뒤에 다시 시도하세요",

    // ---- mcp
    // Settings > Extensions switch (Stage 3.7b); Settings > MCP's texts come with Stage 3.7h
    "ext.mcp.title": "MCP 서버",
    "ext.mcp.desc": "설정 > MCP에서 추가하고 승인한 MCP 서버의 도구를 세션이 씁니다. stdio 서버는 샌드박스 밖 이 컴퓨터에서 사용자 권한으로 실행되고, 원격 서버에는 이 서버가 직접 연결합니다. 끄면 MCP 서버를 실행하지 않고 MCP 도구도 주지 않습니다(목록은 계속 고칠 수 있어요).",

    // ---- memory
    // Settings > Memory (Stage 3.1b): a project's notes (GET / POST / DELETE /api/memory/<project>); the agent's
    // proposals wait for approval; the header's #mem-chip; the "memory" switch in Settings > Extensions
    "settings.memory": "메모리", // SHORT
    "settings.memory.lede": "프로젝트의 세션이 시스템 프롬프트로 받는 메모예요. 에이전트가 메모를 제안하고, 승인한 제안만 세션에 들어가요.",
    "mem.project": "프로젝트",
    "mem.projectPending": "{name} ({count}개 대기)",
    "mem.off": "설정 > 확장에서 메모리가 꺼져 있어요. 에이전트가 메모를 제안할 수 없고 세션도 메모를 받지 않아요. 메모는 그대로 남아 있어요.",
    "mem.loading": "불러오는 중…",
    "mem.loadFailed": "메모를 불러오지 못했어요.",
    "mem.noProjects": "먼저 프로젝트를 추가하세요. 메모는 프로젝트에 속해요.",
    "mem.pending": "승인 대기 ({count})",
    "mem.pendingNone": "기다리는 제안이 없어요.",
    "mem.approved": "승인된 메모 ({count}/{max})",
    "mem.approvedNone": "아직 승인된 메모가 없어요.",
    "mem.byAgent": "에이전트 제안 · {when}",
    "mem.byUser": "직접 추가 · {when}",
    "mem.approve": "승인", // SHORT
    "mem.edit": "편집", // SHORT
    "mem.reject": "거절", // SHORT
    "mem.delete": "삭제", // SHORT
    "mem.save": "저장", // SHORT
    "mem.cancel": "취소", // SHORT
    "mem.editLabel": "메모 내용 (Ctrl+Enter 저장, Esc 취소)",
    "mem.deleteTitle": "이 메모를 삭제할까요?",
    "mem.approved.done": "승인했어요. 이 프로젝트의 세션은 다음 메시지부터 받아요.",
    "mem.rejected.done": "거절했어요.",
    "mem.deleted.done": "삭제했어요.",
    "mem.saved": "저장했어요.",
    "mem.added": "추가했어요. 이 프로젝트의 세션은 다음 메시지부터 받아요.",
    "mem.saveFailed": "저장하지 못했어요. 다시 시도하세요.",
    "mem.addLabel": "메모 추가",
    "mem.addPlaceholder": "예: 테스트는 bun test로 실행",
    "mem.addHint": "한두 문장으로 쓰세요. 직접 추가한 메모는 바로 승인돼요.",
    "mem.add": "추가", // SHORT
    "mem.open": "메모리",
    "mem.chip": "승인 {count}", // SHORT
    "mem.chipTitle": "메모리 메모 {count}개가 승인을 기다리고 있어요. 눌러서 확인하세요.",
    "ext.memory.title": "메모리 (프로젝트 메모)",
    "ext.memory.desc": "에이전트가 프로젝트 메모를 제안할 수 있어요. 설정 > 메모리에서 승인한 메모는 프로젝트 세션의 시스템 프롬프트에 들어가요.",
    "err.bad_memory": "메모 내용을 쓰세요.",
    "err.memory_too_long": "메모는 {max}자까지예요.",
    "err.no_such_memory": "그 메모는 이제 없어요.",
    "err.too_many_memories": "프로젝트에는 승인된 메모를 {max}개까지 둘 수 있어요. 먼저 하나를 삭제하세요.",
    "err.too_many_proposals": "제안 {max}개가 이미 기다리고 있어요.",
    "err.memory_exists": "프로젝트에 이미 같은 메모가 있어요.",
    // Stage 3.2f: changes proposed to notes in force (the tab), the part of the agent's remember card under the call
    "mem.change.update": "메모 [{id}]의 새 내용 제안",
    "mem.change.remove": "메모 [{id}] 삭제 제안",
    "mem.change.removed": "삭제했어요. 이 프로젝트의 세션은 이제 이 메모를 받지 않아요.",
    "mem.call.add": "에이전트가 이 프로젝트의 이후 세션을 위해 이 메모를 제안했어요:",
    "mem.call.update": "에이전트가 메모 [{id}]의 새 내용을 제안했어요 (승인할 때까지 기존 내용이 유지돼요):",
    "mem.call.remove": "에이전트가 메모 [{id}] 삭제를 제안했어요 (승인할 때까지 유지돼요):",
    "mem.call.approved": "승인했어요. 이 프로젝트의 이후 세션이 이 메모를 받아요.",
    "mem.call.edited": "수정해서 승인했어요:",
    "mem.call.applied": "승인했어요. 메모가 새 내용으로 바뀌었어요.",
    "mem.call.removed": "메모리에서 삭제했어요.",
    "mem.call.kept": "반영되지 않았어요. 메모는 그대로예요.",
    "mem.call.replaced": "이 메모에 대한 새 제안으로 바뀌었어요.",
    "mem.call.gone": "거절했거나 이제 메모리에 없어요.",
    "mem.call.badge.waiting": "대기 중", // SHORT
    "mem.call.badge.approved": "승인됨", // SHORT
    "mem.call.badge.edited": "수정 후 승인", // SHORT
    "mem.call.badge.applied": "반영됨", // SHORT
    "mem.call.badge.removed": "삭제됨", // SHORT
    "mem.call.badge.kept": "반영 안 됨", // SHORT
    "mem.call.badge.replaced": "새 제안으로 바뀜", // SHORT
    "mem.call.badge.gone": "메모리에 없음", // SHORT
    "err.memory_changed": "그 사이 메모가 바뀌었어요. 다시 확인하세요.",

    // ---- meter
    // usage meter (top bar)
    "meter.text": "입력 {input} · 출력 {output}",
    "meter.cache": "캐시 {tokens}",
    "meter.ctx": "컨텍스트 {used} / {window} 토큰 ({pct}) · 마지막 응답 기준, 이후 메시지는 추정",
    "meter.ctxUnknown": "컨텍스트 약 {used} 토큰 (모델 컨텍스트 크기를 모름)",
    "meter.compact": "자동 요약: {tokens} 토큰부터",
    "meter.detail": "입력 {input} · 출력 {output} · 캐시 읽기 {cacheRead} · 캐시 쓰기 {cacheWrite}",
    "meter.cost": "예상 비용 ≈{cost} (정가 기준 추정이라 구독 요금과 달라요)",
    "meter.unpriced": "단가를 모르는 {tokens} 토큰은 추정에 들어가지 않았어요",
    "meter.cacheHit": "캐시 적중 {pct} (전체 입력 토큰 중 캐시 읽기)",
    "meter.clickCompact": "클릭하면 컨텍스트를 지금 요약할 수 있어요",

    // ---- model-picker
    // model picker (composer chip)
    "model.chip_title": "이 세션의 모델",
    "model.chip_label": "이 세션의 모델: {model}",
    "model.search": "모델 검색",
    "model.follow_default": "기본값 따르기 ({model})",
    "model.following": "기본값", // SHORT
    "model.follow_project": "프로젝트 기본값 따르기 ({model})",
    "model.following_project": "프로젝트 기본값",
    "model.set_default": "기본 모델로 지정",
    "model.default_saved": "기본 모델을 {model}(으)로 바꿨어요",
    "model.thinking": "추론", // SHORT
    "model.empty": "설정된 프로바이더가 없어요",
    "model.no_match": "‘{query}’와 일치하는 모델이 없어요",
    "model.pinned": "--model로 {model}에 고정돼 있어요",
    "model.manage": "프로바이더 관리",
    "model.load_failed": "모델 목록을 불러오지 못했어요: {error}",
    "model.change_failed": "모델을 바꾸지 못했어요: {error}",
    "model.choose": "기본 모델이 없어요. 쓸 모델을 고르세요.",
    "model.choose_link": "모델 고르기", // SHORT
    "model.sign_in_link": "다시 로그인", // SHORT
    "model.list_label": "모델",
    "model.favorites": "즐겨찾기",
    "model.star": "{model}을(를) 즐겨찾기에 추가",
    "model.unstar": "{model}을(를) 즐겨찾기에서 빼기",
    "model.favorite_failed": "즐겨찾기를 저장하지 못했어요: {error}",

    // ---- notes
    // notes the server adds to the chat
    "note.model_error": "모델 오류: {message}",
    "note.aborted": "중지했어요",
    "note.resumed": "서버가 다시 시작되어 답변이 끊겼어요. 답변을 다시 요청했어요",
    "note.cut_off": "답변이 중간에 끊겼어요. 다시 시도하지 않았어요",
    "note.compaction": "이전 메시지를 요약했어요",
    "note.reset": "새 컨텍스트로 시작했어요",
    "note.reset_handoff": "새 컨텍스트로 시작했어요. 이어받은 메모:",
    "note.compaction_summary": "요약 보기",
    "stop": "정지",
    "stop.withQueue": "정지 (대기 중인 메시지도 취소돼요)",
    "stop.failed": "정지 실패: {error}",
    "queue.groupLabel": "작업 중에 보낼 때",
    "queue.steer": "끼어들기", // SHORT
    "queue.steerTitle": "지금 작업 중간(다음 도구 실행 뒤)에 바로 전달해요",
    "queue.followUp": "대기열", // SHORT
    "queue.followUpTitle": "지금 작업이 끝난 뒤 차례대로 실행해요",
    "queue.cancelAll": "모두 취소", // SHORT
    "queue.count": "{count, plural, other {대기 중 #개}}",
    "esc.hint": "Esc를 한 번 더 누르면 정지",
    "esc.hintQueue": "{count, plural, other {Esc를 한 번 더 누르면 정지 (대기 중인 메시지 #개도 취소돼요)}}",
    "setup.bar": "프로바이더가 설정되지 않아 메시지를 보낼 수 없어요.",
    "setup.link": "설정하기", // SHORT

    // ---- pip
    // PiP (Stage 3.3h): 모든 세션을 돌보는 비서; Settings > Extensions의 "pip" 스위치 (패널: Stage 3.3i)
    "ext.pip.title": "PiP 비서",
    "ext.pip.desc": "모든 세션을 돌보는 비서예요 (Pi in Pocket). 세션을 읽고, 시작하고, 메시지를 보내고, 지켜보고, 멈추고, 보관해 주고, 실행이 끝나면 알려 줘요. 끄면 PiP가 숨겨지고 메시지를 받지 않아요. 보고와 예약은 기다려요.",
    "err.pip_off": "PiP가 설정 > 확장에서 꺼져 있어요",
    // 패널 (Stage 3.3i): 떠 있는 창 / bottom sheet, Alt+A, /pip, 세션 ⋯
    "pip.title": "PiP",
    "pip.open": "PiP 열기",
    "pip.close": "PiP 닫기",
    "pip.working": "일하는 중",
    "pip.unread": "새 답",
    "pip.ask": "PiP에게 물어보세요…",
    "pip.send": "보내기",
    "pip.stop": "PiP 멈추기",
    "pip.fresh": "새로 시작",
    "pip.freshTitle": "PiP를 새로 시작할까요?",
    "pip.freshBody": "PiP가 이 대화를 잊어요 (메시지는 표시 위에 남아요). 지켜보기와 예약은 계속돼요.",
    "pip.cancel": "취소",
    "pip.loading": "불러오는 중…",
    "pip.welcome": "PiP가 세션들을 돌봐요: 세션을 읽고, 새로 시작하고, 메시지를 보내고, 지켜보다가 끝나면 알려 줘요. 평소 말로 부탁하거나 세션을 #번호로 불러 주세요.",
    "pip.suggest.status": "내 세션들은 지금 뭘 하고 있나요?",
    "pip.suggest.start": "내 프로젝트에서 실패하는 테스트를 고치는 세션을 시작해 주세요",
    "pip.suggest.follow": "일하는 세션들이 끝나면 알려 주세요",
    "pip.steps": "{count}단계",
    "pip.stepsFailed": "{count}개 실패",
    "pip.tool.sessions": "세션 목록",
    "pip.tool.session_read": "세션 읽기",
    "pip.tool.session_start": "세션 시작",
    "pip.tool.session_send": "메시지 보내기",
    "pip.tool.session_follow": "세션 지켜보기",
    "pip.tool.session_stop": "세션 멈추기",
    "pip.tool.session_archive": "세션 보관",
    "pip.tool.session_schedule": "메시지 예약",
    "pip.reports": "보고 · 세션 {count}개",
    "pip.status.answered": "답함",
    "pip.status.finished": "끝남",
    "pip.status.stopped": "멈춤",
    "pip.status.failed": "실패",
    "pip.status.gone": "삭제됨",
    "pip.attachments": "첨부 {count}개",
    "pip.via": "PiP가 보냄",
    "pip.askAbout": "이 세션을 PiP에게 묻기",
    "pip.full": "이 탭에 열린 패널이 너무 많아요. 하나를 닫고 다시 해 주세요",
    "pip.failed": "PiP: {error}",
    "pip.gone": "PiP가 삭제됐어요. 다시 열면 새로 만들어요",
    "pip.notSent": "PiP에게 보내지 못했어요 (패널을 보세요)",
    "pip.resize": "PiP 창 크기·자리",
    "pip.resizeHelp": "가장자리를 끌거나 화살표 키로 크기를, 머리를 끌거나 Shift+화살표로 자리를 바꿔요. 이 손잡이를 두 번 클릭하면 처음 크기로, Home 키는 처음 크기와 자리로 돌아가요",
    "pip.dock": "제자리로 (오른쪽 아래)",
    "pip.model": "PiP의 모델: {model}",
    "pip.modelFollow": "기본값 따르기 ({model})",
    "pip.modelSearch": "모델 찾기",
    "pip.modelMenu": "PiP의 모델 고르기",
    "pip.compact": "PiP 컨텍스트 요약",
    "pip.compactTitle": "PiP의 컨텍스트를 요약할까요?",
    "pip.compactLead": "PiP의 오래된 메시지를 PiP가 직접 쓴 메모로 바꿔요. 세션이 한 말은 메모에 넣지 않아요. 최근 메시지는 그대로 남아요.",
    "pip.compactAutoFailed": "PiP의 컨텍스트를 요약하지 못했어요: {error}",
    "pip.meter": "PiP 컨텍스트: {pct}",
    "pip.noFiles": "PiP에는 파일을 보낼 수 없어요. 세션에 첨부하세요",
    "cmd.pip": "PiP를 열거나, 글을 PiP에게 보내요",
    "cmd.pip.args": "[글]",
    "keys.pip": "PiP 열기·닫기",

    // ---- plan
    // plan mode (Stage 2.5f): POST /api/sessions/:id/plan, #plan-bar, #plan-chip, /plan
    "menu.planOn": "플랜 모드 켜기",
    "menu.planOff": "플랜 모드 끄기",
    "cmd.plan": "플랜 모드: 계획만 세우고 아무것도 바꾸지 않아요",
    "cmd.plan.args": "[on | off]",
    "cmd.planArgs": "/plan 뒤에는 on이나 off만 쓸 수 있어요",
    "plan.chip": "플랜", // SHORT
    "plan.chipTitle": "플랜 모드: 에이전트가 읽고 계획만 세워요. 승인하기 전에는 아무것도 바꾸지 않아요",
    "plan.on": "플랜 모드: 에이전트가 읽고 계획을 제안해요. 승인하기 전에는 아무것도 바뀌지 않아요.",
    "plan.ready": "계획이 준비됐어요. 승인하면 플랜 모드가 꺼지고 에이전트가 계획대로 진행해요.",
    "plan.turnOff": "끄기", // SHORT
    "plan.keep": "계속 계획하기", // SHORT
    "plan.approve": "계획 승인", // SHORT
    "plan.keepHint": "계획에 대한 의견을 보내 주세요. 플랜 모드는 그대로예요",
    "plan.turnedOn": "플랜 모드를 켰어요",
    "plan.turnedOff": "플랜 모드를 껐어요",
    "plan.failed": "플랜 모드를 바꾸지 못했어요: {error}",
    "plan.approveFailed": "계획을 승인하지 못했어요: {error}",
    "err.plan_off": "플랜 모드가 켜져 있지 않아요",
    "err.not_supervised": "서버가 piayn serve --supervise로 실행되지 않아 여기서 다시 시작할 수 없어요",

    // ---- pr-watch
    // PR watch (Stage 3.3j): the header's #prw-chip, its dialog, /watch, the session menu and the launcher, the card of a
    // watch's message, its notes and errors; the "pr-watch" switch in Settings > Extensions
    "prw.chip": "PR #{number}", // SHORT
    "prw.chipTitle": "PR 감시 · PR #{number}: {status} · {checks}",
    "prw.chipMore": "PR #{number} +{more}", // SHORT
    "prw.chipTitleMany": "PR 감시 · {count, plural, other {#개의 PR}}",
    "prw.title": "PR 감시", // SHORT
    "prw.menu": "PR 감시…",
    "prw.close": "닫기", // SHORT
    "prw.off": "PR 감시가 꺼져 있어요. 설정 > 확장 기능에서 켜 주세요.",
    "prw.openExtensions": "확장 기능 열기", // SHORT
    "prw.loading": "불러오는 중…",
    "prw.loadFailed": "PR 감시를 불러오지 못했어요.",
    "prw.lede": "이 세션의 GitHub 풀 리퀘스트를 한 번에 {per}개까지 지켜봐요. 감시하는 동안 실패한 체크, 충돌, 새 리뷰 댓글을 에이전트가 쉬고 있을 때만 알려 줘요(PR마다 메시지는 최대 {max}개).",
    "prw.prLabel": "풀 리퀘스트",
    "prw.another": "다른 PR 감시하기",
    "prw.sessionFull": "이 세션은 PR을 {max}개까지 감시할 수 있어요. 더 감시하려면 하나를 멈춰 주세요.",
    "prw.prPlaceholder": "번호나 주소(비우면 이 브랜치의 PR)",
    "prw.start": "감시", // SHORT
    "prw.stop": "감시 중지", // SHORT
    "prw.dismiss": "지우기", // SHORT
    "prw.stopTitle": "PR #{number} 감시를 멈출까요?",
    "prw.stopBody": "에이전트는 GitHub에서 이 PR 소식을 더는 듣지 않아요.",
    "prw.cancel": "취소", // SHORT
    "prw.pr": "PR #{number} · {repo}",
    "prw.status.watching": "감시 중",
    "prw.status.merged": "머지됨: 감시가 끝났어요",
    "prw.status.closed": "닫힘: 감시가 끝났어요",
    "prw.status.gave-up": "끝남: 보낼 수 있는 메시지보다 알릴 것이 많았어요",
    "prw.status.expired": "끝남: 2주 동안 새 소식이 없었어요",
    "prw.status.failed": "끝남: 계속 실패했어요",
    "prw.checks.pending": "체크 실행 중",
    "prw.checks.passed": "체크 통과",
    "prw.checks.failed": "체크 실패",
    "prw.checks.none": "체크 없음",
    "prw.checks.unknown": "아직 보지 않았어요",
    "prw.sent": "메시지 {max}개 중 {sent}개 보냄",
    "prw.branch": "브랜치 {branch}",
    "prw.byAgent": "에이전트가 시작했어요",
    "prw.unchecked": "저장소 소유자의 댓글만 반영해요: 이 컴퓨터의 gh 계정이 기준 저장소에 푸시할 수 없어요.",
    "prw.ignored": "{count, plural, other {저장소에 쓸 수 없는 사람의 댓글 #개는 뺐어요}}",
    "prw.note": "최근: {note}",
    "prw.started": "PR #{number} 감시를 시작했어요",
    "prw.stopped": "PR #{number} 감시를 멈췄어요",
    "prw.dismissed": "지웠어요",
    "prw.none": "이 세션에서 감시하는 PR이 없어요.",
    "prw.notWatched": "PR #{number}: 이 세션에서 감시하지 않는 PR이에요.",
    "prw.cmdUsage": "/watch 뒤에는 PR 번호나 주소, stop [번호], 또는 list를 써요",
    "prw.openPr": "GitHub에서 열기",
    "prw.card": "PR 감시 · PR #{number}",
    "prw.cardFailed": "{count, plural, other {체크 #개 실패}}",
    "prw.cardConflict": "충돌", // SHORT
    "prw.cardRemarks": "{count, plural, other {댓글 #개}}",
    "prw.cardMore": "다음 메시지에 {count}개 더 와요",
    "prw.cardCut": "여기서 잘렸어요. 에이전트는 메시지 전체를 받았어요.",
    "cmd.watch": "이 세션의 GitHub 풀 리퀘스트를 감시해요",
    "cmd.watch.args": "[번호 | 주소 | stop [번호] | list]",
    "ext.pr-watch.title": "PR 감시",
    "ext.pr-watch.desc": "세션이 이 컴퓨터에 로그인된 gh로(읽기 전용) 자기 GitHub 풀 리퀘스트를 지켜봐요. 실패한 체크, 충돌, 리뷰 댓글을 에이전트에게 알려 줘요. 꺼져 있으면 감시는 기다리고 GitHub에 묻지 않아요.",
    "note.prw_started": "GitHub의 PR #{number} 감시를 시작했어요.",
    "note.prw_merged": "PR #{number}: 머지됐어요. 감시가 끝났어요.",
    "note.prw_closed": "PR #{number}: 닫혔어요. 감시가 끝났어요.",
    "note.prw_expired": "PR #{number}: 2주 동안 새 소식이 없었어요. 감시가 끝났어요.",
    "note.prw_gave_up": "PR #{number}: 감시가 보낼 수 있는 것보다 알릴 것이 많았어요. 끝났어요.",
    "note.prw_failed": "PR #{number}: 감시가 한 시간 동안 계속 실패했어요. 끝났어요.",
    "note.prw_stopped": "PR #{number} 감시를 멈췄어요.",
    "err.prw_off": "PR 감시가 꺼져 있어요. 설정 > 확장 기능에서 켜 주세요.",
    "err.prw_subagent": "이 세션은 다른 세션을 위해 일해요(서브에이전트나 팀원). 그 세션이 PR을 감시할 수 있어요.",
    "err.prw_bad_pr": "PR 번호, owner/name#12, host/owner/name#12, 또는 PR 주소를 써 주세요.",
    "err.prw_not_session_repo": "그 PR은 이 세션의 저장소에 있지 않아요.",
    "err.prw_no_remote": "이 세션의 폴더에 github.com이나 서버의 gh가 로그인한 호스트의 GitHub 리모트(origin 또는 upstream)가 없어요.",
    "err.prw_no_pr": "열린 PR을 찾지 못했어요. 먼저 PR을 열거나 번호를 써 주세요.",
    "err.prw_ambiguous": "이 브랜치에 열린 PR이 둘 이상이에요. 번호를 써 주세요.",
    "err.prw_not_open": "그 PR은 이미 열려 있지 않아요(머지됐거나 닫혔어요).",
    "err.prw_no_access": "이 컴퓨터의 gh 계정이 그 PR의 저장소에 푸시할 수 없어서 감시할 수 없어요.",
    "err.prw_too_many": "서버는 PR을 최대 {max}개까지 감시해요.",
    "err.prw_gh_missing": "서버에 gh가 설치되어 있지 않아요.",
    "err.prw_gh_signed_out": "서버 프로세스의 gh가 로그아웃되어 있어요(gh auth login).",
    "err.prw_gh_busy": "GitHub가 바쁘거나 시간당 gh 호출 한도를 다 썼어요. 나중에 다시 해 주세요.",
    "err.prw_gh_failed": "GitHub에 물어보지 못했어요. 나중에 다시 해 주세요.",
    "err.prw_unavailable": "PR 감시가 아직 준비되지 않았어요. 잠시 뒤에 다시 해 주세요.",
    "err.gh_unsafe_project": "프로젝트 “{project}”의 폴더에 서버나 gh가 쓰는 파일이 들어 있어서 gh를 실행하지 않아요. 그 프로젝트를 목록에서 빼고(폴더는 지워지지 않아요) gh의 config.yml, hosts.yml과 gh 프로그램을 확인해 주세요. gh 자신의 폴더를 담은 프로젝트였다면 서버를 다시 시작할 때까지 gh를 실행하지 않아요.",
    "err.gh_unsafe_config": "gh의 config.yml이나 hosts.yml에 http_unix_socket이 있어서(또는 확인할 수 없어서) gh를 실행하지 않아요. 그 설정을 지워 주세요.",
    "err.gh_changed": "서버가 시작된 뒤 gh 프로그램이 바뀌어서 gh를 실행하지 않아요. 확인한 뒤 서버를 다시 시작해 주세요.",
    "err.prw_host_signed_out": "서버의 gh가 {host}에 로그인되어 있지 않아요. 서버에서 gh auth login --hostname {host} 명령을 실행한 뒤 다시 해 주세요.",
    "err.prw_session_full": "이 세션은 PR을 {max}개까지 감시할 수 있어요. 먼저 하나를 멈춰 주세요.",
    "err.prw_which": "이 세션은 PR 여러 개({numbers})를 감시 중이에요. 어느 것인지 말해 주세요(예: /watch stop 12).",

    // ---- project-errors
    // projects: request errors (server codes) and why a stored project cannot be used (deny.<reason>)
    "err.no_such_project": "프로젝트를 찾을 수 없어요",
    "err.project_exists": "이미 등록된 프로젝트예요",
    "err.project_in_use": "세션이 남아 있어 제거할 수 없어요 (활성 {active}, 보관 {archived})",
    "err.project_in_use_unknown": "세션 수를 확인할 수 없어 제거하지 않았어요",
    "err.project_unavailable": "프로젝트 폴더를 쓸 수 없어요: {reason}",
    "err.project_required": "세션을 만들 프로젝트를 고르세요",
    "err.projects_unreadable": "프로젝트 목록 파일을 읽을 수 없어요 (서버 로그 확인)",
    "err.project_busy": "작업 중인 세션이 있어 삭제할 수 없어요 ({busy}개). 먼저 중지하세요",
    "err.project_delete_failed": "세션을 모두 삭제하지 못해 프로젝트를 남겼어요 ({total}개 중 {deleted}개 삭제됨)",
    "err.bad_remove_mode": "잘못된 삭제 요청이에요",
    "err.project_changed": "확인하는 사이 세션 수가 바뀌었어요 (활성 {active}, 보관 {archived})",
    "err.text_too_long": "너무 길어요 (최대 {max}자)",
    "err.bad_text": "텍스트를 읽을 수 없어요",
    "err.compacting": "이미 요약 중이에요. 끝난 뒤 다시 시도하세요",
    "err.instructions_masked": "가려진 부분([REDACTED])이 남아 있어요. 실제 값을 다시 입력하거나 그 부분을 지운 뒤 저장하세요",
    "ctx.cancel": "취소",
    "ctx.save": "저장",
    "ctx.count": "{count} / {max}자",
    "ctx.loadFailed": "불러오지 못했어요: {error}",
    "ctx.instructionsTitle": "지시사항 — {title}",
    "ctx.instructionsLead": "이 세션의 모든 요청에서 모델에게 함께 보내는 지시사항이에요. piayn 기본 프롬프트와 프로젝트 AGENTS.md 뒤에 붙어요.",
    "ctx.instructionsMasked": "일부 값이 [REDACTED]로 가려져 있어요. 그대로 저장하면 원래 값이 유지되지만, 내용을 고치려면 가려진 부분을 실제 값으로 다시 입력하거나 지워야 해요.",
    "ctx.instructionsNote": "다음 요청부터 적용돼요(답변 중이어도). 비우고 저장하면 지워져요. 알려진 비밀 값은 [REDACTED]로 저장돼요.",
    "ctx.instructionsLabel": "지시사항",
    "ctx.instructionsPlaceholder": "예: 답변은 한국어로. 테스트를 먼저 돌려 보고 고칠 것.",
    "ctx.instructionsEdit": "이 세션의 지시사항 편집",
    "ctx.instructionsSaved": "지시사항을 저장했어요 ({title})",
    "ctx.instructionsCleared": "지시사항을 지웠어요 ({title})",
    "ctx.compactTitle": "컨텍스트 요약 — {title}",
    "ctx.compactLead": "오래된 메시지를 요약으로 바꿔 컨텍스트를 줄여요. 최근 메시지는 그대로 남아요.",
    "ctx.compactNote": "요약도 모델 요청이라 비용이 들어요. 답변 중이면 다음 단계 사이에 들어가요. 중지하면 요약도 취소돼요.",
    "ctx.compactLabel": "요약에서 챙길 내용 (선택)",
    "ctx.compactPlaceholder": "예: 파서 리팩터링 계획과 남은 할 일",
    "ctx.compactOk": "요약",
    "ctx.compacting": "요약하는 중이에요…",
    "ctx.compacted": "컨텍스트를 요약했어요",
    "ctx.nothing": "요약할 것이 없어요. 컨텍스트가 최근 범위 안에 들어가요",
    "ctx.compactAborted": "요약이 취소됐어요",
    "ctx.compactFailed": "요약하지 못했어요: {error}",
    "ctx.resetTitle": "새 컨텍스트 — {title}",
    "ctx.resetLead": "모델이 이전 메시지를 더 이상 보지 않고 새로 시작해요. 같은 세션, 같은 프로젝트예요.",
    "ctx.resetWarn": "이전 메시지는 이 화면에서도 사라져요(데이터는 저장된 채로 남아요).",
    "ctx.resetNote": "이어받을 메모를 적으면 새 컨텍스트의 첫 메시지가 돼요. 답변 중이면 다음 단계 사이에 적용돼요.",
    "ctx.resetLabel": "이어받을 메모 (선택)",
    "ctx.resetPlaceholder": "예: 지금까지 한 일과 다음 할 일",
    "ctx.resetOk": "새 컨텍스트 시작",
    "ctx.resetDone": "새 컨텍스트로 시작했어요",
    "err.too_many_projects": "프로젝트가 너무 많아요 (최대 {max}개)",
    "err.path_missing": "폴더가 없어요",
    "err.path_exists": "같은 이름이 이미 있어요",
    "err.path_not_absolute": "절대 경로를 입력하세요",
    "err.not_directory": "폴더가 아니에요",
    "err.path_loop": "심볼릭 링크가 순환해요",
    "err.path_no_access": "접근 권한이 없어요",
    "err.bad_name": "이름이 올바르지 않아요",
    "err.bad_color": "알 수 없는 색상이에요",
    "err.bad_path": "경로가 올바르지 않아요",
    "err.bad_code_mode": "알 수 없는 코드 모드예요",
    "err.bad_favorites": "즐겨찾기 모델 목록이 올바르지 않아요",
    "err.code_mode_pinned": "코드 모드는 서버 옵션(--code-mode)으로 고정돼 있어요",
    "deny.project_missing": "폴더를 찾을 수 없어요",
    "deny.project_replaced": "폴더가 다른 곳을 가리키는 링크로 바뀌었어요",
    "deny.project_removed": "프로젝트가 목록에서 제거됐어요",

    // ---- projects
    // projects: sidebar views, the new-session target, the folder picker, settings > projects, color names
    "sidebar.view": "세션 보기",
    "sidebar.recent": "최근",
    "sidebar.projects": "프로젝트",
    "sidebar.archived": "보관됨",
    "project.newSession": "{name}에서 새 세션",
    "project.newSessionIn": "새 세션 ({name})",
    "project.choose": "프로젝트 선택",
    "project.add": "프로젝트 추가…",
    "project.none": "프로젝트 없음",
    "project.addFirst": "프로젝트를 먼저 추가하세요. 작업할 폴더를 고르면 그 안에서 새 세션이 시작돼요.",
    "project.noneUsable": "지금 쓸 수 있는 프로젝트가 없어요(폴더가 없거나 쓸 수 없음). 작업할 폴더를 고르면 그 안에서 새 세션이 시작돼요.",
    "project.collapse": "{name} 접기",
    "project.expand": "{name} 펼치기",
    "project.noSessions": "세션 없음",
    "project.loadingSessions": "세션을 불러오는 중…",
    "project.sessionsFailed": "이 프로젝트의 세션을 불러오지 못했어요: {error}",
    "project.missing": "폴더를 찾을 수 없어요",
    "project.unavailable": "이 프로젝트 폴더를 쓸 수 없어요: {reason}",
    "project.chip": "프로젝트: {name}",
    "project.openFailed": "프로젝트를 열지 못했어요: {error}",
    "project.loadFailed": "프로젝트 목록을 불러오지 못했어요: {error}",
    "project.menuLabel": "프로젝트 메뉴",
    "project.menuFor": "{name} 프로젝트 메뉴",
    "project.openSettings": "프로젝트 설정",
    "project.model.label": "기본 모델",
    "project.model.current": "기본 모델: {model}",
    "project.model.global": "전역 기본값",
    "project.model.globalOption": "전역 기본값 사용 ({model})",
    "project.model.unavailable": "{model}: 사용할 수 없어 전역 기본값을 씁니다",
    "project.model.problem": "{model}: {problem}",
    "project.model.saved": "{name}의 기본 모델: {model}",
    "project.model.cleared": "{name}은(는) 전역 기본 모델을 따릅니다",
    "project.model.hint": "이 프로젝트에서 기본값을 따르는 세션이 쓰는 모델입니다. 세션마다 고른 모델이 우선합니다.",
    "project.delete": "프로젝트 삭제",
    "project.deleteTitle": "{name} 프로젝트를 삭제할까요?",
    "project.deleteSessions": "이 프로젝트의 세션 {total}개(활성 {active}, 보관 {archived})도 함께 삭제돼요. 삭제한 세션은 다시 열 수 없어요.",
    "project.deleteNoSessions": "이 프로젝트에는 세션이 없어요.",
    "project.deleteKeeps": "프로젝트 폴더와 디스크의 파일은 그대로 남아요.",
    "project.deleteYes": "삭제", // SHORT
    "project.deleteCancel": "취소", // SHORT
    "project.deleted": "{name} 프로젝트를 삭제했어요 (세션 {count}개)",
    "project.deleteFailed": "프로젝트를 삭제하지 못했어요: {error}",
    "picker.title": "프로젝트 폴더 선택",
    "picker.places": "위치",
    "picker.home": "홈",
    "picker.computer": "컴퓨터",
    "picker.projects": "프로젝트",
    "picker.recent": "최근 폴더",
    "picker.up": "상위 폴더",
    "picker.path": "경로",
    "picker.typePath": "경로 입력",
    "picker.go": "이동",
    "picker.hidden": "숨김 폴더 표시",
    "picker.newFolder": "새 폴더",
    "picker.folderName": "폴더 이름",
    "picker.create": "만들기",
    "picker.createIt": "{path} 만들기",
    "picker.open": "열기",
    "picker.add": "추가",
    "picker.cancel": "취소",
    "picker.empty": "하위 폴더가 없어요",
    "picker.loading": "불러오는 중…",
    "picker.truncated": "처음 {n}개만 표시해요",
    "picker.folders": "하위 폴더",
    "picker.isProject": "이미 프로젝트예요: {name}",
    "picker.readOnly": "piayn이 쓸 수 없는 폴더예요. 도구가 읽기만 할 수 있어요",
    "picker.hint": "클릭은 선택, 더블 클릭(터치는 탭)은 열기. 글자를 치면 그 폴더로 이동, Ctrl+Enter는 열기 버튼, Alt+↑는 상위 폴더",
    "settings.projects": "프로젝트",
    "settings.projects.lede": "세션은 프로젝트 폴더 안에서만 동작해요. 도구는 그 폴더 밖을 볼 수 없어요.",
    "settings.projects.add": "프로젝트 추가",
    "settings.projects.list": "프로젝트 목록",
    "settings.projects.rename": "이름 바꾸기",
    "settings.projects.nameLabel": "프로젝트 이름",
    "settings.projects.color": "색상",
    "settings.projects.colorOf": "색상: {color}",
    "settings.projects.sessions": "세션 {active}개 · 보관 {archived}개",
    "settings.projects.countsUnknown": "세션 수 확인 불가",
    "settings.projects.available": "사용 가능",
    "settings.projects.added": "{name} 프로젝트를 추가했어요",
    "settings.projects.saved": "저장했어요",
    "color.auto": "자동",
    "color.blue": "파랑",
    "color.green": "초록",
    "color.magenta": "자홍",
    "color.cyan": "청록",
    "color.orange": "주황",
    "color.red": "빨강",
    "color.yellow": "노랑",
    "color.gray": "회색",
    "warn.short_key": "키가 16자보다 짧아 출력·로그에서 가려지지 않아요",
    "warn.default_set": "기본 모델을 {model}(으)로 정했어요",
    "warn.env_fallback": "환경변수 키가 대신 쓰여요",

    // ---- provider-errors
    // providers, sign-in and models: error codes of /api/providers*, /api/models*, /api/sessions/:id/model and sends
    "err.login_busy": "다른 로그인이 진행 중이에요. 끝내거나 취소한 뒤 다시 시도하세요",
    "err.unknown_provider": "알 수 없는 프로바이더예요",
    "err.login_unsupported": "이 프로바이더는 이 방식의 로그인을 지원하지 않아요",
    "err.flow_gone": "로그인 세션이 끝났어요. 다시 시작하세요",
    "err.prompt_gone": "이미 답한 단계예요",
    "err.empty_answer": "값을 입력하세요",
    "err.bad_answer": "입력 형식이 올바르지 않아요 (공백·제어문자 불가, 길이 제한)",
    "err.bad_field": "입력한 설정값이 올바르지 않아요",
    "err.login_failed": "로그인하지 못했어요",
    "err.login_cancelled": "로그인을 취소했어요",
    "err.login_timeout": "시간이 지나 로그인이 끝났어요",
    "err.oauth_port_in_use": "서버의 로그인 콜백 포트가 사용 중이에요. 다른 로그인 창을 닫고 다시 시도하세요",
    "err.env_managed": "서버 환경변수/로컬 자격증명으로 설정돼 있어 여기서 로그아웃할 수 없어요",
    "err.not_stored": "저장된 로그인이 없어요",
    "err.credentials_corrupt": "credentials.json을 읽을 수 없어요 (서버 로그 확인)",
    "err.credentials_fs": "자격증명을 저장하지 못했어요 (서버 로그 확인)",
    "err.unknown_model": "사용할 수 없는 모델이에요. 목록을 새로고침하세요",
    "err.provider_unconfigured": "이 모델의 프로바이더가 설정되지 않았어요",
    "err.needs_sign_in": "로그인이 만료됐어요. 프로바이더에서 다시 로그인하세요",
    "err.model_pinned": "--model로 모델이 고정돼 있어요",
    "err.bad_thinking": "지원하지 않는 추론 단계예요",
    "err.model_unavailable": "선택한 모델을 쓸 수 없어요",
    "err.fs": "설정을 저장하지 못했어요 (서버 로그를 확인하세요)",

    // ---- providers
    // settings > providers: built-in providers, sign-in, the CLIProxyAPI card
    "prov.lede": "API 키를 넣거나 구독 계정으로 로그인하면 그 프로바이더의 모델을 쓸 수 있어요. CLIProxyAPI는 직접 주소를 넣는 사용자 지정 프로바이더예요.",
    "prov.search": "프로바이더 검색",
    "prov.list_label": "프로바이더 목록",
    "prov.check": "로그인 상태 확인",
    "prov.checking": "확인 중…", // SHORT
    "prov.checked": "로그인 상태를 확인했어요",
    "prov.check_timeout": "일부 프로바이더는 아직 확인 중이에요",
    "prov.signed_in": "로그인됨 · {source}",
    "prov.configured": "설정됨", // SHORT
    "prov.not_configured": "설정 안 됨", // SHORT
    "prov.needs_sign_in": "다시 로그인 필요", // SHORT
    "prov.expired_notice": "{name} 로그인이 만료됐고 갱신되지 않았어요. 다시 로그인할 때까지 이 프로바이더의 모델은 실패해요",
    "prov.expired_link": "프로바이더 열기", // SHORT
    "prov.models_n": "{count, plural, other {모델 #개}}",
    "prov.api_key": "API 키", // SHORT
    "prov.sign_in": "{label}(으)로 로그인",
    "prov.logout": "로그아웃", // SHORT
    "prov.logout_title": "{name}에서 로그아웃할까요?",
    "prov.logout_confirm": "{name}에 저장된 로그인을 지울까요? 이 프로바이더의 모델을 쓰는 세션은 다음 메시지부터 보낼 수 없어요.",
    "prov.logged_out": "{name}에서 로그아웃했어요",
    "prov.legacy": "이전 방식", // SHORT
    "prov.legacy_group": "이전 방식 로그인 ({count})",
    "prov.source_stored": "저장된 키",
    "prov.source_oauth": "구독 로그인",
    "prov.source_env": "환경변수 {name}",
    "prov.source_ambient": "서버 로컬 자격증명",
    "prov.env_hint": "서버 환경에서 설정돼 있어 여기서 로그아웃할 수 없어요. 서버에서 변수를 지우세요",
    "prov.custom_cliproxy": "CLIProxyAPI (사용자 지정)",
    "prov.extra.azure": "키 다음에 Azure 리소스 이름이나 기본 URL을 물어봐요",
    "prov.extra.cloudflare": "키 다음에 계정 ID(와 게이트웨이 ID)를 물어봐요",
    "prov.extra.bedrock": "Bearer 토큰, AWS 프로필, 서버의 기본 자격증명 중에서 골라요",
    "prov.extra.vertex": "API 키, ADC, 서비스 계정 키 파일(작업 폴더 밖) 중에서 골라요",
    "prov.no_match": "‘{query}’와 일치하는 프로바이더가 없어요",
    "prov.load_failed": "프로바이더 목록을 불러오지 못했어요: {error}",
    "prov.action_failed": "실패했어요: {error}",

    // ---- resend
    // 재전송 (Stage 2.3f): 사용자 메시지를 새 세션에서 다시 보내기 (편집, 다른 모델), 오류에서 다시 시도
    "resend.edit": "편집해서 다시 보내기",
    "resend.editTitle": "편집해서 다시 보내기",
    "resend.editLead": "편집한 메시지는 원래 메시지 바로 앞에서 갈라진 새 세션으로 가요. 원래 세션은 그대로예요.",
    "resend.editSend": "새 세션에서 보내기",
    "resend.action": "다시 보내기", // SHORT
    "resend.menu": "이 메시지를 새 세션에서 다시 보내기",
    "resend.same": "{model}(으)로 다시 보내기",
    "resend.sameRetry": "{model}(으)로 다시 시도",
    "resend.other": "다른 모델…",
    "resend.retry": "다시 시도", // SHORT
    "resend.retryMenu": "이 답변 앞의 메시지를 새 세션에서 다시 보내기",
    "resend.failed": "다시 보내지 못했어요: {error}",
    "resend.fallback": "{error}. 워크트리 없이 다시 보냈어요. 새 세션은 프로젝트 폴더에서 작업해요.",
    "resend.opened": "새 세션을 열었어요. 원래 세션은 그대로예요.",
    "err.not_resendable": "내가 보낸 메시지만 다시 보낼 수 있어요",
    "err.text_masked": "메시지에 가려진([REDACTED]) 부분이 남아 있어요. 다시 입력하거나 지워 주세요",
    "err.bad_request_id": "잘못된 요청 ID예요",

    // ---- schedules
    // scheduled messages (Stage 2.5k): POST /api/sessions/:id/schedules, #sched-chip, /schedule, the list in #ctx-dialog
    "menu.schedules": "예약 메시지…",
    "cmd.schedule": "메시지를 나중에 또는 반복해서 보내요. 예: in 30m check the build",
    "cmd.schedule.args": "[언제 메시지]",
    "sched.mark": "예약됨", // SHORT
    "sched.chip": "예약 {count}", // SHORT
    "sched.chipTitle": "예약 메시지 {count}개가 기다리고 있어요. 눌러서 보거나 취소하세요.",
    "sched.title": "예약 메시지 — {title}",
    "sched.lead": "정한 시각에 이 세션의 다음 메시지로 보내요(에이전트가 작업 중이면 대기열에 넣어요). 브라우저를 닫아도, 서버가 다시 시작돼도 보내요.",
    "sched.help": "시각을 먼저 영어로 쓰세요: in 30m, 7:00, 7pm, tomorrow 9:00, fri 17:30, 또는 every 2h, every day 8:00, every weekday 8:00, every mon,thu 9:00. 시각은 내 시간대 기준이에요.",
    "sched.none": "예약된 메시지가 없어요.",
    "sched.label": "새 예약: 시각, 그다음 메시지",
    "sched.placeholder": "in 30m check the build",
    "sched.add": "예약", // SHORT
    "sched.cancel": "삭제", // SHORT
    "sched.cancelOne": "예약 메시지 취소: {text}",
    "sched.cancelled": "예약 메시지를 취소했어요",
    "sched.added": "{next}에 보내도록 예약했어요",
    "sched.addedRepeat": "{repeat} 보내도록 예약했어요. 처음은 {next}",
    "sched.whenOnce": "{next}",
    "sched.whenRepeat": "{repeat} · 다음 {next}",
    "sched.everyMinutes": "{count}분마다",
    "sched.everyHours": "{count}시간마다",
    "sched.everyDays": "{count}일마다",
    "sched.daily": "매일 {at}",
    "sched.weekdays": "평일 {at}",
    "sched.weekends": "주말 {at}",
    "sched.days": "{days} {at}",
    "err.bad_schedule": "시각, 그다음 메시지를 쓰세요: in 30m check the build",
    "err.bad_zone": "서버가 브라우저의 시간대를 몰라요",
    "err.bad_when": "시각을 먼저 쓰세요: in 30m, 7:00, tomorrow 9:00, fri 17:30, every 2h, every weekday 8:00",
    "err.when_too_often": "반복은 {min}분보다 자주 할 수 없어요",
    "err.when_too_far": "1년 뒤까지만 예약할 수 있어요",
    "err.when_passed": "오늘 {at}은 이미 지났어요",
    "err.when_ambiguous": "간격(every 2 days)이나 시각(every day 8:00) 중 하나로만 반복하세요",
    "err.schedule_text_required": "시각 뒤에 에이전트에게 보낼 메시지를 쓰세요",
    "err.too_many_schedules": "세션 하나에 예약 메시지는 최대 {max}개예요",
    "err.no_such_schedule": "그 예약 메시지는 없어요(보냈거나 취소됨)",
    "note.schedule_failed": "예약 메시지를 보내지 못했어요.",
    "note.schedule_queue_full": "예약 메시지를 보내지 못했어요: 대기열이 가득 찼어요.",

    // ---- session-tree
    // the sidebar tree (Stage 3.6a): a lead's fold button (public/app.d/session-tree.js; {count}: the members it hides)
    "tree.collapse": "“{title}” 팀원 접기",
    "tree.expand": "“{title}” 팀원 {count, plural, other {#명}} 펼치기",

    // ---- sessions
    // sidebar, session list
    "sidebar.label": "세션",
    "sidebar.close": "사이드바 닫기",
    "session.new": "새 세션",
    "session.nameLabel": "세션 이름",
    "search.placeholder": "세션 검색",
    "sessions.label": "세션 목록",
    "sessions.noMatch": "일치하는 세션이 없어요",
    "sessions.noArchived": "보관된 세션이 없어요",
    "sessions.working": "작업 중",
    "sessions.unread": "새 답변",
    "group.today": "오늘",
    "group.yesterday": "어제",
    "group.week": "지난 7일",
    "group.older": "이전",
    "group.archived": "보관된 세션",
    "time.justNow": "방금", // SHORT
    "time.yesterdayAt": "어제 {time}",
    "menu.label": "세션 메뉴",
    "menu.rowLabel": "{title} 메뉴",
    "menu.rename": "이름 바꾸기",
    "menu.archive": "보관", // SHORT
    "menu.unarchive": "보관 해제", // SHORT
    "menu.delete": "삭제", // SHORT
    "menu.instructions": "지시사항",
    "menu.compact": "컨텍스트 요약",
    "menu.reset": "새 컨텍스트",
    "session.checkFailed": "세션 #{id} 상태를 확인하지 못했어요 ({error}). 다시 연결을 시도합니다.",
    "archived.loadFailed": "보관된 세션을 불러오지 못했어요: {error}",
    "rename.failed": "이름을 바꾸지 못했어요: {error}",
    "rename.err.title_required": "이름을 입력하세요",
    "rename.err.title_too_long": "이름이 너무 길어요 (최대 {max}자)",
    "rename.err.title_unscannable": "이름의 비밀 값 검사를 끝낼 수 없어요",
    "archive.failed": "보관하지 못했어요: {error}",
    "unarchive.failed": "보관을 해제하지 못했어요: {error}",
    "archive.done": "\"{title}\" 세션을 보관했어요.",
    "archive.undo": "실행 취소", // SHORT
    "delete.title": "세션을 삭제할까요?",
    "delete.confirm": "\"{title}\" 세션을 삭제할까요? 목록에서 사라지고 다시 열 수 없어요. (기록은 서버 데이터 파일에 남아요)",
    "delete.confirmBusy": "\"{title}\" 세션을 삭제할까요? 목록에서 사라지고 다시 열 수 없어요. 진행 중인 작업은 중지돼요. (기록은 서버 데이터 파일에 남아요)",
    "delete.failed": "삭제하지 못했어요: {error}",
    "session.deleted": "이 세션은 삭제되었어요.",

    // ---- settings
    // settings dialog (the gear in the sidebar footer)
    "settings.title": "설정",
    "settings.close": "설정 닫기",
    "settings.tabs": "설정 항목",
    "settings.providers": "프로바이더", // SHORT
    "settings.models": "모델", // SHORT
    "settings.general": "일반", // SHORT
    "settings.models.lede": "새 세션과 기본값을 따르는 세션이 쓰는 모델이에요. 세션마다 다른 모델은 입력창의 모델 칩에서 고를 수 있어요.",
    "settings.models.default": "기본 모델",
    "settings.models.none": "기본 모델이 정해지지 않았어요",
    "settings.models.thinking": "기본 추론 수준",
    "settings.models.thinkingHint": "추론을 지원하는 모델에서만 쓰여요",
    "settings.models.noThinking": "이 모델은 추론 수준을 고를 수 없어요",
    "settings.models.thinkingSaved": "기본 추론 수준을 {level}(으)로 바꿨어요",
    "settings.codeMode": "코드 모드",
    "settings.codeMode.off": "끄기",
    "settings.codeMode.on": "켜기 (기존 도구와 함께)",
    "settings.codeMode.only": "코드 모드만",
    "settings.codeMode.auto": "모델 설정 따르기",
    "settings.codeMode.hint.off": "모델이 read, write, edit, bash를 하나씩 호출해요.",
    "settings.codeMode.hint.on": "모델이 여러 도구를 한 번에 호출하는 짧은 JavaScript 스크립트도 쓸 수 있어요. 도구는 그대로 프로젝트 샌드박스에서 같은 비밀값 검사를 거쳐 실행돼요.",
    "settings.codeMode.hint.only": "모델에는 스크립트 도구만 주어지고 모든 도구 호출이 스크립트를 거쳐요. 이 방식에 맞춰진 모델(Codex 계열)에 가장 잘 맞아요. 이 모드에서는 모델이 이미지 파일을 볼 수 없어요.",
    "settings.codeMode.hint.auto": "모델별 힌트를 따라요: 제공자가 코드 모드 전용으로 표시한 모델은 \"코드 모드만\", 코드 모드로 표시한 모델은 \"켜기\", 나머지는 끄기. CLIProxyAPI는 모든 모델을 코드 모드 전용으로 표시해요.",
    "settings.codeMode.modelHint": "이 모델의 제공자는 코드 모드 전용을 권장해요",
    "settings.codeMode.modelHintOn": "이 모델의 제공자는 코드 모드를 권장해요",
    "settings.codeMode.saved": "코드 모드를 바꿨어요: {mode}",
    "settings.codeMode.error": "코드 모드 설정을 저장하지 못했어요",
    "settings.codeMode.pinned": "서버 옵션(--code-mode)으로 고정돼 있어요",
    "settings.codeMode.cacheNote": "변경은 각 세션의 다음 메시지부터 적용되고, 그 세션의 프롬프트 캐시가 새로 시작돼요.",
    "settings.autoTitles": "세션 제목",
    "settings.autoTitles.off": "첫 메시지",
    "settings.autoTitles.on": "모델이 짓기",
    "settings.autoTitles.hint": "‘모델이 짓기’를 켜면, 첫 메시지가 긴 세션은 첫 답변 뒤에 그 세션의 모델에게 짧은 제목(3–6 단어, 메시지의 언어로)을 한 번 물어봐요. 그 모델로 작은 요청이 하나 더 나가요. 직접 바꾼 제목은 바꾸지 않아요.",
    "settings.autoTitles.savedOn": "이제 모델이 세션 제목을 지어요",
    "settings.autoTitles.savedOff": "세션 제목은 첫 메시지로 정해요",
    "settings.autoTitles.error": "세션 제목 설정을 저장하지 못했어요",
    "settings.general.lede": "언어, 테마, 화면, 작업 중 입력 방식은 이 브라우저에만 저장돼요.",
    "settings.theme": "테마",
    "theme.light": "라이트", // SHORT
    "theme.dark": "다크", // SHORT
    "theme.system": "시스템", // SHORT
    "settings.busyHint": "에이전트가 일하는 동안 Enter로 보낸 메시지를 어떻게 전달할지 정해요. 입력창 위의 전환 버튼과 같은 설정이에요.",
    "settings.restart": "서버 다시 시작",
    "settings.restart.hint": "piayn 서버 프로세스를 다시 시작해요. 서버 파일을 고친 뒤에 쓰세요. 작성 중인 답변은 잠깐 끊겼다가 새 서버에서 이어지고, 이 화면은 서버가 돌아오면 다시 불러오고, 다른 탭이나 기기에서 열린 화면은 직접 새로 고치세요.",
    "settings.about": "정보",
    "about.version": "버전",
    "about.commit": "커밋",
    "about.bun": "Bun",
    "about.noCommit": "(git 체크아웃이 아님)",
    "about.loadFailed": "버전을 불러오지 못했어요",
    "settings.restart.button": "다시 시작",
    "settings.restart.title": "서버를 다시 시작할까요?",
    "settings.restart.confirm": "서버를 다시 시작할까요? 작성 중인 답변은 잠깐 끊겼다가 다시 시작한 뒤 이어져요.",
    "settings.restart.waiting": "서버를 다시 시작하는 중이에요…",
    "settings.restart.timeout": "서버가 아직 돌아오지 않았어요. 잠시 뒤에 페이지를 새로 고치세요.",
    "settings.restart.error": "다시 시작하지 못했어요: {error}",
    "pill.archived": "보관됨", // SHORT
    "pill.instructions": "지시사항",
    "session.lastModel": "이 세션의 마지막 모델: {model}",

    // ---- shell
    // "!cmd" from the composer (Stage 3.1c): the running bar, the composer hint, the command card, errors
    "shell.running": "실행 중",
    "shell.runningLocal": "실행 중 (나만 봄)",
    "shell.stop": "중지", // SHORT
    "shell.stopTitle": "명령 중지",
    "shell.stopFailed": "명령을 중지하지 못했어요: {error}",
    "shell.hintContext": "이 세션의 폴더에서 실행해요. 에이전트도 출력을 봐요 (!!로 시작하면 에이전트에게 보내지 않아요)",
    "shell.hintLocal": "이 세션의 폴더에서 실행해요. 출력은 나만 보고 에이전트는 보지 않아요",
    "shell.empty": "실행할 명령을 적어 주세요. 예: !git status",
    "shell.busy": "메시지가 전송될 때까지 기다려 주세요",
    "shell.runFailed": "명령을 실행하지 못했어요: {error}",
    "shell.waitRunning": "명령이 실행 중이에요. 끝날 때까지 기다리거나 먼저 중지해 주세요",
    "shell.exit": "종료 코드 {code}", // SHORT
    "shell.timeout": "시간 초과", // SHORT
    "shell.stopped": "중지됨", // SHORT
    "shell.killed": "강제 종료됨", // SHORT
    "shell.failed": "실행 못 함", // SHORT
    "shell.local": "에이전트 제외", // SHORT
    "shell.localTitle": "!!로 실행: 에이전트는 이 명령과 출력을 보지 않아요",
    "shell.noOutput": "(출력 없음)",
    "shell.copy": "출력 복사",
    "shell.truncated": "출력의 끝부분만 남겼어요",
    "err.bad_shell": "실행할 명령을 적어 주세요. 예: !git status",
    "err.shell_secret": "명령에 비밀 값이 들어 있어요. 환경 변수나 파일로 넘겨 주세요",
    "err.shell_running": "이 세션에서 이미 명령이 실행 중이에요. 먼저 중지해 주세요",
    // ---- shortcuts
    // keyboard shortcuts (Stage 2.5u): the ? list
    "keys.title": "키보드 단축키",
    "keys.done": "닫기", // SHORT
    "keys.general": "어디서나",
    "keys.sessions": "세션",
    "keys.composer": "메시지 입력창",
    "keys.launcher": "세션·프로젝트·동작 찾기",
    "keys.help": "이 목록",
    "keys.close": "열린 것 닫기",
    "keys.jump": "사이드바의 N번째 세션으로",
    "keys.new": "새 세션",
    "keys.find": "세션에서 찾기",
    "keys.send": "보내기",
    "keys.newline": "줄 바꾸기",
    "keys.commands": "명령 (입력창 맨 앞에서)",
    "keys.mention": "파일이나 폴더 언급",
    "keys.history": "빈 입력창에서: 전에 보낸 메시지",
    "keys.stop": "작업 중인 에이전트 멈추기",

    // ---- sign-in
    // sign-in card (inside a provider row)
    "flow.title": "{name} 로그인",
    "flow.open_page": "로그인 페이지 열기",
    "flow.device_code": "이 코드를 {uri}에 입력하세요",
    "flow.copy_code": "코드 복사", // SHORT
    "flow.paste_hint": "다른 기기에서 로그인했다면, 마지막 주소창의 URL(또는 코드)을 여기에 붙여넣으세요",
    "flow.recommended": "원격 접속에 권장",
    "flow.submit": "확인", // SHORT
    "flow.cancel": "취소", // SHORT
    "flow.close": "닫기", // SHORT
    "flow.retry": "다시 시작", // SHORT
    "flow.details": "자세히", // SHORT
    "flow.done": "로그인했어요",
    "flow.waiting": "기다리는 중…",
    "flow.answered": "입력함", // SHORT
    "flow.secret_hint": "이 값은 서버에만 저장되고 다시 표시되지 않아요",

    // ---- spend
    // Spend (Stage 3.4g ledger; 3.4h adds the Settings > Spend tab, 3.4i the limits): the "spend" switch in Settings > Extensions
    "ext.spend.title": "Spend (토큰 사용량)",
    "ext.spend.desc": "모든 세션이 쓴 토큰을 날짜·모델·세션·프로젝트별로 세고, 모델 가격을 아는 곳에서는 정가 기준 예상 비용도 보여 줘요(models.dev). 집계는 이 서버 안에서만 해요. 끄면 새 사용량을 세지 않고 가격도 받거나 붙이지 않아요. 다시 켜면 그사이 사용량을 켠 날에 더해요.",
    "settings.spend": "Spend", // SHORT
    "settings.spend.lede": "세션들이 쓴 토큰을 날짜·모델·세션·프로젝트별로 보여 줘요. 달러는 모델 가격을 아는 곳에서만 정가로 계산한 추정치예요. 구독으로 실제 내는 금액이 아니에요.",
    "cmd.spend": "이 세션의 토큰 사용량 보기, 또는 토큰 한도 정하기",
    "err.prices_off": "가격 목록이 꺼져 있거나 이 서버가 가격을 받지 않아요",
    "err.prices_busy": "가격 목록을 1분 안에 이미 새로 받았어요. 잠시 뒤에 다시 해 주세요.",
    "err.prices_bad_body": "가격 스위치 요청을 이해하지 못했어요",
    "cmd.spend.args": "[토큰 수 | off]",
    "err.spend_session_limit": "이 세션(또는 이 세션이 일하는 세션)이 토큰 한도에 닿았어요. ⋯ > 사용량에서, 또는 /spend 3m처럼 숫자를 붙여 한도를 올려 주세요.",
    "err.spend_daily_limit": "오늘의 토큰 한도에 닿았어요. 설정 > Spend에서 올리거나 자정(서버 시간)을 기다려 주세요.",
    "err.spend_bad_limit": "토큰 한도는 1,000,000,000,000 이하의 정수예요(예: 2m, 500k)",
    "err.spend_loading": "재시작 뒤 토큰 한도를 아직 읽는 중이에요. 잠시 뒤 다시 보내 주세요.",
    "spend.menu": "사용량", // SHORT
    "spend.launcher": "이 세션의 사용량",
    "spend.dialogTitle": "사용량", // SHORT
    "spend.close": "사용량 닫기",
    "spend.loading": "사용량을 불러오는 중이에요…",
    "spend.loadFailed": "사용량을 불러오지 못했어요.",
    "spend.off": "Spend가 꺼져 있어요. 새 사용량은 세지 않아요. 이미 센 것은 그대로 보여요.",
    "spend.offSession": "Spend가 꺼져 있어요. 이 세션의 새 사용량은 세지 않아요.",
    "spend.openExtensions": "확장 열기", // SHORT
    "spend.openTab": "전체 사용량", // SHORT
    "spend.range": "기간", // SHORT
    "spend.range.today": "오늘", // SHORT
    "spend.range.week": "7일", // SHORT
    "spend.range.month": "30일", // SHORT
    "spend.range.all": "전체", // SHORT
    "spend.by": "묶기", // SHORT
    "spend.by.model": "모델", // SHORT
    "spend.by.session": "세션", // SHORT
    "spend.by.project": "프로젝트", // SHORT
    "spend.today": "오늘 ({date})",
    "spend.dates": "{from} – {to}",
    "spend.allSince": "{date}부터",
    "spend.tokens": "토큰", // SHORT
    "spend.tokensFull": "{tokens} 토큰",
    "spend.split": "입력 {input} · 출력 {output} · 캐시 읽기 {cacheRead} · 캐시 쓰기 {cacheWrite}",
    "spend.estimate": "추정", // SHORT
    "spend.estimateHint": "각 응답이 왔을 때의 models.dev 정가로 계산한 추정치예요. 구독으로 실제 내는 금액이 아니에요.",
    "spend.unpriced": "+ 가격을 모르는 토큰 {tokens} (추정에 없음)",
    "spend.noEstimate": "추정 없음: 이 모델들의 가격을 몰라요.",
    "spend.partial": "가격을 모르는 토큰 {tokens}은 빠져 있어요",
    "spend.before": "그 밖에 집계를 시작하기 전({date})에 쓴 토큰 {tokens}",
    "spend.counting": "아직 세션 사용량을 읽는 중이에요…",
    "spend.perDay": "날짜별 토큰",
    "spend.day": "{date}: 토큰 {tokens}",
    "spend.dayCost": "{date}: 토큰 {tokens} · {cost}",
    "spend.empty": "이 기간에는 사용량이 없어요.",
    "spend.otherRows": "그 밖 {count}개",
    "spend.unknownModel": "(알 수 없는 모델)",
    "spend.noProject": "프로젝트 없음",
    "spend.removed": "삭제됨", // SHORT
    "spend.deleted": "삭제됨", // SHORT
    "spend.pip": "PiP", // SHORT
    "spend.team": "팀", // SHORT
    "spend.notSession": "그 밖의 대화",
    "spend.untitled": "제목 없는 세션",
    "spend.folded": "서브에이전트 {count}개 포함",
    "spend.openSession": "{title} 열기",
    "spend.priceFrom": "models.dev의 {key} 가격으로 추정했어요 (찾은 방법: {how})",
    "spend.priceCatalog": "프로바이더 카탈로그 가격으로 추정했어요",
    "spend.priceNone": "이 모델의 가격을 찾지 못했어요. 그 토큰은 추정에 없어요",
    "spend.priceUnlisted": "지금은 쓸 수 없는 모델이에요. 추정은 그때의 가격이에요",
    "spend.sessionEmpty": "이 세션은 아직 센 사용량이 없어요.",
    "spend.ownAndSub": "이 세션 {own} · 서브에이전트 {sub}",
    "spend.subagents": "서브에이전트", // SHORT
    "spend.moreChildren": "서브에이전트 {count}개 더",
    "spend.lifetime": "세션을 시작한 뒤 전부예요(집계를 시작하기 전 사용량 포함).",
    "spend.saveFailed": "저장하지 못했어요.",
    "spend.prices.title": "예상 가격",
    "spend.prices.lede": "이 서버가 하루에 한 번쯤 models.dev에서 정가를 받아요. 숫자만 남기고, 사용량은 아무것도 보내지 않아요.",
    "spend.prices.switchOff": "끄기", // SHORT
    "spend.prices.switchOn": "켜기", // SHORT
    "spend.prices.refresh": "새로 받기", // SHORT
    "spend.prices.updated": "받은 때: {when} · 가격 있는 모델 {count}개",
    "spend.prices.never": "아직 받지 않았어요.",
    "spend.prices.failed": "마지막 새로 받기 실패({when}): {reason}. 이전 목록을 계속 써요.",
    "spend.prices.inactive": "Spend가 꺼져 있는 동안 쉬어요.",
    "spend.prices.off": "꺼짐: 새 응답에는 추정이 붙지 않아요.",
    "spend.prices.noFetch": "이 서버는 가격을 받지 않아요(PIAYN_PRICES_URL).",
    "spend.prices.refreshing": "새로 받는 중이에요…",
    "spend.prices.matched": "CLIProxyAPI 모델 {total}개 중 {priced}개의 가격을 찾았어요",
    "spend.prices.unmatched": "가격 없는 모델 {count}개",
    "spend.prices.savedOn": "예상 가격을 켰어요.",
    "spend.prices.savedOff": "예상 가격을 껐어요.",
    "spend.prices.refreshed": "새로 받았어요: 가격 있는 모델 {count}개",
    "spend.prices.refreshFailed": "새로 받지 못했어요: {reason}. 이전 목록을 계속 써요.",
    "spend.priceErr.redirect": "가격 목록이 다른 곳으로 보냈어요",
    "spend.priceErr.http_error": "가격 목록이 오류로 답했어요",
    "spend.priceErr.too_large": "가격 목록이 너무 커요",
    "spend.priceErr.timeout": "가격 목록이 제때 답하지 않았어요",
    "spend.priceErr.unreachable": "가격 목록에 닿지 못했어요",
    "spend.priceErr.bad_json": "가격 목록이 JSON이 아니에요",
    "spend.priceErr.bad_shape": "가격 목록이 models.dev 모양이 아니에요",
    "spend.priceErr.bad_url": "가격 목록 주소가 허용되지 않아요",
    "note.spend_session_stopped": "멈췄어요: 이 세션이 토큰 한도에 닿았어요({limit} 중 {used} 토큰).",
    "note.spend_daily_stopped": "멈췄어요: 오늘의 토큰 한도에 닿았어요({limit} 중 {used} 토큰).",
    "spend.chip": "{used} / {limit}",
    "spend.chipSession": "이 세션의 토큰 한도: {limit} 중 {used} 토큰 사용",
    "spend.chipParent": "이 세션이 일하는 세션의 토큰 한도: {limit} 중 {used} 토큰 사용",
    "spend.chipDaily": "오늘의 토큰 한도(모든 세션): {limit} 중 {used} 토큰 사용",
    "spend.chipOver": "한도에 닿았어요. 한도를 올릴 때까지 새 메시지는 거절돼요.",
    "spend.limit.title": "토큰 한도",
    "spend.limit.lede": "이 세션이 시작한 뒤 쓴 토큰이에요(서브에이전트 포함). 한도에 닿으면 실행 중인 답을 멈추고, 한도를 올릴 때까지 새 메시지를 거절해요.",
    "spend.limit.none": "이 세션에는 한도가 없어요.",
    "spend.limit.used": "{limit} 중 {used} 토큰 사용",
    "spend.limit.parent": "이 세션이 일하는 세션에 한도가 있어요: {limit} 중 {used} 토큰 사용.",
    "spend.limit.openParent": "그 세션의 사용량 열기",
    "spend.limit.daily": "오늘의 한도(모든 세션): {limit} 중 {used} 토큰 사용.",
    "spend.limit.warn": "한도의 80%를 넘게 썼어요.",
    "spend.limit.over": "한도에 닿았어요. 한도를 올릴 때까지 새 메시지는 거절돼요.",
    "spend.limit.field": "이 세션의 토큰 한도",
    "spend.limit.placeholder": "예: 2m, 500k",
    "spend.limit.set": "정하기", // SHORT
    "spend.limit.raise": "올리기", // SHORT
    "spend.limit.remove": "한도 없음", // SHORT
    "spend.limit.bad": "토큰 수를 입력해 주세요(예: 2m, 500k).",
    "spend.limit.saved": "토큰 한도를 {limit} 토큰으로 정했어요.",
    "spend.limit.removed": "토큰 한도를 없앴어요.",
    "spend.daily.title": "하루 토큰 한도",
    "spend.daily.lede": "오늘(서버 시간) 모든 세션이 쓴 토큰이에요. 한도에 닿으면 실행 중인 답을 멈추고, 자정이 되거나 한도를 올릴 때까지 새 메시지를 거절해요.",
    "spend.daily.none": "하루 한도가 없어요.",
    "spend.daily.used": "오늘: {limit} 중 {used} 토큰 사용",
    "spend.daily.field": "하루 토큰 한도",
    "spend.daily.saved": "하루 한도를 {limit} 토큰으로 정했어요.",
    "spend.daily.removed": "하루 한도를 없앴어요.",
    "spend.cacheReads": "한도의 캐시 읽기",
    "spend.cacheReads.count": "셈", // SHORT
    "spend.cacheReads.exclude": "세지 않음", // SHORT
    "spend.cacheReads.hint": "캐시 읽기를 한도에 셀지 정해요. 위의 합계에는 늘 들어가요.",
    "spend.cacheReads.saved": "저장했어요.",
    "spend.cmdUsage": "/spend는 사용량을 보여 줘요. /spend 2m은 이 세션의 토큰 한도를 정하고, /spend off는 없애요.",

    // ---- subagents
    // Subagents (Stage 3.2h): a spawn's card and the reports card in the parent, the header pill, the list, a child's
    // parent line; the "subagents" switch in Settings > Extensions
    // Stage 3.4w: a delete confirmation's line (the open session's subagents are deleted with it)
    "sa.deleteChildren": "이 세션의 {count, plural, other {서브에이전트 #개}}도 함께 삭제돼요.",
    "sa.card": "서브에이전트 {name}",
    "sa.open": "열기",
    "sa.openTitle": "서브에이전트의 세션 열기",
    "sa.status.working": "작업 중",
    "sa.status.idle": "대기",
    "sa.status.failed": "실패",
    "sa.status.stopped": "중지됨",
    "sa.status.deleted": "삭제됨",
    "sa.asked": "요청: {text}",
    "sa.report": "{count, plural, other {서브에이전트 보고 #개}}",
    "sa.reportStatus.answered": "답함",
    "sa.reportStatus.failed": "실패",
    "sa.reportStatus.stopped": "중지됨",
    "sa.reportCut": "앞부분만 보여요. 나머지는 서브에이전트의 세션에 있어요",
    "sa.chip": "{count, plural, other {서브에이전트 #개}}",
    "sa.chipWorking": "{count}개 중 {working}개 작업 중",
    "sa.chipTitle": "이 세션의 서브에이전트",
    "sa.parent": "서브에이전트 “{name}” · 시작한 세션: {title}",
    "sa.parentGone": "서브에이전트 “{name}”: 이것을 시작한 세션은 삭제됐어요",
    "sa.list": "서브에이전트",
    "sa.listLabel": "이 세션의 서브에이전트",
    "sa.close": "닫기",
    "sa.none": "이 세션에는 서브에이전트가 없어요",
    "sa.menu": "서브에이전트",
    "sa.group": "서브에이전트",
    "err.subagents_in_worktree": "{count, plural, other {이 세션의 서브에이전트·팀원 #개가}} 워크트리에서 일하고 있어요. 먼저 삭제해 주세요",
    "ext.subagents.title": "서브에이전트",
    "ext.subagents.desc": "에이전트가 subagent 도구로 같은 프로젝트에 백그라운드 도우미 세션을 시작할 수 있어요. 답은 에이전트에게 돌아가요. 끄면 도구가 빠져요 (실행 중인 서브에이전트는 계속 보고해요).",
    // Stage 3.4s: a child on another model than the session's (the chip's tooltip on its card and list row)
    "sa.modelTitle": "이 세션과 다른 모델로 돌아요: {model}",
    // Stage 3.4v: a read-only subagent's chip (its card, its list row, its own parent line)
    "sa.readOnly": "읽기 전용", // SHORT
    "sa.readOnlyTitle": "이 서브에이전트는 읽기만 해요: 쓰기·편집·다른 명령은 막혀 있고 풀 수 없어요",

    // ---- teams
    // Agent Teams (Stage 3.3g): a team member's start card, the linked-session pill and list, a member's line under the
    // header, a team message's card, the paused bar and Continue; the "teams" switch in Settings > Extensions
    // Stage 3.4w: the sidebar's team marks (a member's row, a lead's: the row link's tooltip), a lead's delete confirmation
    "team.rowMember": "팀원 “{name}” · 리더: {lead}",
    "team.rowLead": "팀 리더 · {count, plural, other {팀원 #명}}",
    "team.deleteMembers": "리더의 워크트리에서 일하는 {count, plural, other {팀원 #명}}({names})도 함께 삭제돼요.",
    "team.deleteOthers": "{count, plural, other {팀원 #명}}({names})은 자기 세션으로 남지만, 리더가 없어 팀은 끝나요.",
    "team.card": "팀원 {name}",
    "team.openTitle": "팀원의 세션 열기",
    "team.status.working": "작업 중",
    "team.status.idle": "대기",
    "team.status.deleted": "삭제됨",
    "team.chip": "{count, plural, other {팀원 #명}}",
    "team.chipLinked": "{count, plural, other {연결된 세션 #개}}",
    "team.chipTitle": "이 세션의 팀과 서브에이전트",
    "team.list": "팀",
    "team.listLinked": "연결된 세션",
    "team.listLabel": "이 세션에 연결된 세션",
    "team.group": "팀",
    "team.relay": "사람 없이 보낸 메시지 {sent}/{max}",
    "team.parent": "팀원 “{name}” · 리더: {title}",
    "team.parentGone": "팀원 “{name}”: 팀의 리더가 삭제됐어요",
    "team.peers": "다른 팀원",
    "team.more": "+{count}",
    "team.from": "보낸 쪽: {name}",
    "team.fromLead": "보낸 쪽: 리더",
    "team.to": "받는 쪽: {name}",
    "team.lead": "리더",
    "team.cut": "앞부분만 보여요. 내보내기에 메시지 전체가 있어요",
    "team.paused": "팀이 사람 없이 메시지 {max}개를 보내서 멈췄어요. 팀의 아무 세션에나 쓰거나 계속을 눌러 주세요.",
    "team.resume": "계속",
    "team.resumeTitle": "팀이 다시 메시지를 보낼 수 있게 해요",
    "team.resumed": "팀이 다시 메시지를 보낼 수 있어요",
    "team.resumeFailed": "팀을 다시 시작하지 못했어요",
    "ext.teams.title": "에이전트 팀",
    "ext.teams.desc": "에이전트가 team 도구로 팀원을 시작할 수 있어요. 팀원은 같은 프로젝트의 별도 세션이라 목록에 보이고 직접 대화할 수 있어요. 리더와 팀원은 서로 메시지를 보내요. 아무것도 저절로 돌아오지 않고, 사람 없이 메시지 20개를 보내면 팀이 멈춰요. 끄면 도구가 빠져요 (팀의 세션은 남아요).",

    // ---- think-chip
    // the composer's thinking chip and its menu (Stage 3.6i)
    "tc.label": "추론 수준: {level}",
    "tc.menu": "추론 수준",

    // ---- thinking
    // /thinking's list (Stage 3.6h): what each level does, the list's head, the current level's mark
    "think.hint.off": "생각하지 않고 바로 답해요",
    "think.hint.minimal": "아주 짧게 생각해요",
    "think.hint.low": "가볍게 생각해요",
    "think.hint.medium": "적당히 생각해요",
    "think.hint.high": "깊게 생각해요 (느려요)",
    "think.hint.xhigh": "더 깊게 생각해요 (더 느려요)",
    "think.hint.max": "가장 깊게 생각해요 (가장 느려요)",
    "think.listHead": "추론 수준 · {model}",
    "think.now": "지금", // SHORT
    "think.pickModel": "추론을 지원하는 모델로 바꾸면 수준을 고를 수 있어요",
    "think.reasoningModels": "추론을 지원하는 모델",

    // ---- topbar
    // sidebar footer, top bar
    "status.idle": "대기", // SHORT
    "status.working": "작업 중", // SHORT
    "status.reconnecting": "재연결 중…", // SHORT
    "status.compacting": "요약 중…",
    "model.unset": "모델 미설정",
    "model.none": "없음",
    "settings.open": "설정",
    "logout": "로그아웃",
    "topbar.menu": "메뉴",

    // ---- viewer
    // 파일 보기 (Stage 2.4a): 경로를 눌러 파일·폴더·이미지 보기
    "viewer.open": "{path} 열기",
    "viewer.label": "파일 보기",
    "viewer.close": "닫기", // SHORT
    "viewer.copyPath": "경로 복사",
    "viewer.copied": "경로를 복사했어요",
    "viewer.copyFailed": "복사하지 못했어요",
    "viewer.up": "상위 폴더",
    "viewer.loading": "불러오는 중…",
    "viewer.failed": "열지 못했어요: {error}",
    "viewer.binary": "바이너리 파일이라 보여 줄 수 없어요 ({size})",
    "viewer.tooLarge": "파일이 너무 커서 보여 줄 수 없어요 ({size}). 필요한 부분을 에이전트에게 보여 달라고 하세요",
    "viewer.emptyDir": "빈 폴더예요",
    "viewer.emptyFile": "(빈 파일)",
    "viewer.items": "{count, plural, other {항목 #개}}",
    "viewer.truncated": "{count, plural, other {처음 #개만 보여요}}",
    "viewer.maskedName": "이름에 가려진 비밀 값이 있어 여기서 열 수 없어요",
    "viewer.source": "원문", // SHORT
    "viewer.rendered": "미리보기", // SHORT
    "viewer.badImage": "볼 수 있는 이미지(png, jpeg, gif, webp)가 아니에요",
    "mention.label": "파일 멘션",
    "mention.loading": "파일 목록을 불러오는 중…",
    "mention.none": "맞는 파일이 없어요",
    "mention.failed": "파일 목록을 불러오지 못했어요",
    "mention.truncated": "파일이 많아 목록 일부만 찾아요",
    "cmd.label": "명령",
    "cmd.compact": "오래된 메시지를 요약해 컨텍스트를 줄여요",
    "cmd.compact.args": "[남길 내용]",
    "cmd.reset": "새 컨텍스트로 시작해요. 기록은 남아요",
    "cmd.reset.args": "[인계 메모]",
    "cmd.instructions": "이 세션의 지침을 보거나 바꿔요",
    "cmd.model": "이 세션의 모델을 바꿔요",
    "cmd.model.args": "[이름 | default]",
    "cmd.thinking": "생각 수준을 바꿔요",
    "cmd.thinking.args": "[수준]",
    "cmd.stop": "지금 하는 작업을 멈춰요",
    "cmd.changes": "커밋 안 된 변경을 파일별로 봐요",
    "cmd.export": "대화를 Markdown 파일로 내려받아요",
    "cmd.help": "명령 목록을 보여요",
    "cmd.needSession": "/{name}은 세션을 연 뒤에 쓸 수 있어요",
    "cmd.failed": "/{name} 실패: {error}",
    "cmd.noModel": "“{query}”에 맞는 모델이 없어요",
    "cmd.modelSet": "모델: {model}",
    "cmd.modelFollow": "기본 모델을 따라요",
    "cmd.modelPinned": "모델이 고정되어 있어 바꿀 수 없어요",
    "cmd.noThinking": "{model}은 생각 수준을 고를 수 없어요",
    "cmd.badLevel": "생각 수준은 {levels} 중 하나예요",
    "cmd.thinkingSet": "생각 수준: {level}",
    "cmd.notWorking": "멈출 작업이 없어요",
    "cmd.busy": "진행 중인 요청이 끝난 뒤 /{name}을 다시 실행해 주세요",
    "cmd.kindTemplate": "템플릿",
    "cmd.kindSkill": "스킬",
    "cmd.skillArgs": "[할 일]",
    "cmd.expandedTemplate": "템플릿 /{name}",
    "cmd.expandedSkill": "스킬 {name}",
    "err.outside_project": "프로젝트 밖의 경로예요",
    "err.no_such_file": "그런 파일이나 폴더가 없어요",

    // ---- webhooks
    // Settings > Webhooks (Stage 3.2g): addresses other services post to, each post a message to one session
    // (GET / POST / DELETE /api/webhooks); the "webhooks" switch in Settings > Extensions
    "settings.webhooks": "웹훅", // SHORT
    "settings.webhooks.lede": "다른 서비스(GitHub, 배포, 모니터)가 보내는 주소예요. 받은 내용은 지시와 함께 고른 세션에 메시지로 들어가요. 받은 내용은 데이터로 표시돼요.",
    "hook.off": "설정 > 확장에서 웹훅이 꺼져 있어요. 켜기 전까지 모든 주소가 404로 답해요. 웹훅은 미리 만들어 둘 수 있어요.",
    "hook.addTitle": "새 웹훅",
    "hook.name": "이름",
    "hook.namePlaceholder": "예: GitHub 푸시",
    "hook.target": "보낼 세션",
    "hook.kind": "종류",
    "hook.kindGithub": "GitHub (서명)",
    "hook.kindGeneric": "일반 (주소에 비밀값)",
    "hook.instructions": "지시",
    "hook.instructionsPlaceholder": "예: 실패한 CI가 있으면 원인을 찾아서 알려 줘",
    "hook.addHint": "비워 두면 무슨 일인지 한 줄로 말하라는 기본 지시가 들어가요. 이 서버 자신의 주소로만 받아요(공개 주소는 만들지 않아요).",
    "hook.add": "만들기", // SHORT
    "hook.added": "만들었어요. 주소는 지금 한 번만 보여요.",
    "hook.noSessions": "세션이 없어요",
    "hook.none": "아직 웹훅이 없어요.",
    "hook.loading": "불러오는 중…",
    "hook.loadFailed": "웹훅을 불러오지 못했어요.",
    "hook.saveFailed": "저장하지 못했어요. 다시 시도하세요.",
    "hook.session": "세션: {title}",
    "hook.sessionGone": "세션이 없어졌어요",
    "hook.posts": "{count}번 받음, 마지막 {when}",
    "hook.noPosts": "아직 받은 적 없음",
    "hook.madeTitle": "지금 복사하세요",
    "hook.madeHint": "이 값은 다시 보여 주지 않아요. 잃어버리면 비밀값을 새로 만드세요.",
    "hook.url": "주소",
    "hook.secret": "비밀값",
    "hook.githubHint": "GitHub 저장소의 Settings > Webhooks > Add webhook에서 Payload URL에 주소를, Secret에 비밀값을 넣으세요. Content type은 application/json을 권해요.",
    "hook.copy": "복사", // SHORT
    "hook.copied": "복사했어요.",
    "hook.copyFailed": "복사하지 못했어요. 상자에서 직접 복사하세요.",
    "hook.done": "완료", // SHORT
    "hook.rotate": "비밀값 새로 만들기", // SHORT
    "hook.rotateTitle": "비밀값을 새로 만들까요?",
    "hook.rotateBody": "{name}: 지금 비밀값(과 일반 웹훅의 주소)은 바로 쓸 수 없게 돼요. 서비스에 새 값을 넣어야 해요.",
    "hook.rotated": "새 비밀값을 만들었어요. 지금 한 번만 보여요.",
    "hook.delete": "삭제", // SHORT
    "hook.deleteTitle": "이 웹훅을 삭제할까요?",
    "hook.deleted": "삭제했어요.",
    "hook.cancel": "취소", // SHORT
    // Stage 3.4x: a hook edited in its card (POST /api/webhooks/<id>)
    "hook.edit": "편집", // SHORT
    "hook.editTitle": "{name} 편집",
    "hook.editHint": "주소와 비밀값은 그대로예요. 바꾸려면 비밀값을 새로 만드세요.",
    "hook.save": "저장", // SHORT
    "hook.saved": "저장했어요.",
    "hook.chooseSession": "세션을 고르세요",
    // Stage 3.4y: a GitHub hook's event filter (events in a create and an edit) and its ignored count
    "hook.events": "이벤트 (GitHub)",
    "hook.eventsPlaceholder": "예: push, pull_request.opened, workflow_run.completed",
    "hook.eventsHint": "비워 두면 GitHub이 보내는 모든 이벤트를 받아요. .action을 붙이면 그 동작만 받아요(pull_request.opened). 다른 이벤트는 200으로 답하고 세션에 보내지 않아요. GitHub에서도 이벤트를 고르세요.",
    "hook.eventsAll": "모든 이벤트",
    "hook.eventsOnly": "{list}만",
    "hook.ignored": "{count}개 무시",
    "ext.webhooks.title": "웹훅",
    "ext.webhooks.desc": "설정 > 웹훅에서 만든 주소로 다른 서비스가 보낸 내용을 세션에 메시지로 넣어요. 꺼져 있으면 모든 주소가 404로 답해요.",
    "err.bad_webhook": "웹훅 내용이 올바르지 않아요.",
    "err.bad_webhook_name": "웹훅 이름을 쓰세요({max}자까지).",
    "err.webhook_too_long": "지시는 {max}자까지예요.",
    "err.no_such_webhook": "그 웹훅은 이제 없어요.",
    "err.too_many_webhooks": "웹훅은 {max}개까지 만들 수 있어요. 먼저 하나를 삭제하세요.",
    "err.webhook_no_session": "그 세션은 이제 없어요.",
    "err.bad_webhook_events": "이벤트는 push나 issues.opened 같은 GitHub 이벤트 이름이에요. {max}개까지 쓸 수 있고, ping만으로는 필터가 되지 않아요(늘 답해요). 일반 웹훅에는 쓸 수 없어요.",

    // ---- worktrees
    // per-session git worktrees (Stage 2.3b): the project menu's option, the header pill, Remove worktree, notes, errors
    "menu.removeWorktree": "워크트리 제거", // SHORT
    "worktree.option": "전용 git 워크트리",
    "worktree.optionHint": "새 세션마다 전용 git 워크트리와 브랜치를 만들어, 여러 세션이 서로 덮어쓰지 않고 함께 작업해요",
    "worktree.pillTitle": "전용 git 워크트리에서 작업 중 · 브랜치 {branch}",
    "worktree.branchTitle": "git 브랜치 {branch}",
    "worktree.detachedTitle": "분리된 HEAD · 커밋 {sha} (브랜치 없음)",
    "worktree.removeTitle": "워크트리를 제거할까요?",
    "worktree.removeYes": "제거", // SHORT
    "worktree.removeConfirm": "“{title}”의 워크트리 폴더와 그 안의 커밋하지 않은 변경이 지워져요. 브랜치 {branch}와 커밋은 남아요.",
    "worktree.removed": "워크트리를 제거했어요. 브랜치 {branch}는 남아 있어요",
    "worktree.removeFailed": "워크트리를 제거하지 못했어요: {error}",
    "worktree.fallback": "{error}. 대신 프로젝트 폴더에서 일반 세션으로 시작했어요.",
    "worktree.skipped": "{count, plural, other {새 파일 #개}}는 너무 커서 워크트리에 복사하지 않았어요",
    "note.worktree_created": "브랜치 {branch}의 전용 git 워크트리에서 작업해요.",
    "note.worktree_created_skipped": "브랜치 {branch}의 전용 git 워크트리에서 작업해요. {count, plural, other {새 파일 #개}}는 너무 커서 복사하지 않았어요.",
    "note.worktree_removed": "워크트리를 제거했어요. 브랜치 {branch}는 남고, 세션은 다시 프로젝트 폴더에서 작업해요.",
    "err.worktree_unavailable": "이 프로젝트에는 워크트리를 만들 수 없어요: {reason}",
    "err.worktree_failed": "워크트리를 만들지 못했어요",
    "err.worktree_remove_failed": "워크트리를 제거하지 못했어요",
    "err.no_worktree": "이 세션에는 워크트리가 없어요",
    "err.session_busy": "세션이 작업 중이에요. 먼저 멈추세요",
    "err.bad_worktree": "워크트리 옵션이 올바르지 않아요",
    "deny.not_git": "git 저장소가 아니에요",
    "deny.not_toplevel": "git 저장소의 최상위 폴더가 아니에요",
    "deny.not_main": ".git이 폴더가 아니에요(다른 저장소의 워크트리나 서브모듈)",
    "deny.no_commits": "저장소에 커밋이 아직 없어요",
  };
})(typeof window !== "undefined" ? window : globalThis);
