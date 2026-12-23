<div align="center">

# Pi All You Need

**한 사람을 위한 셀프 호스팅 웹 코딩 에이전트: 죽어도 이어지는 세션, 어떤 폴더든 프로젝트로, 눈앞에 보이는 모든 도구 호출.**

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

<img src="assets/screenshots/hero.png" alt="데스크톱 브라우저에서 연 piayn: 사이드바에 demo-app 프로젝트의 세션 목록이 있고, 맨 위의 실행 중인 팀 리더 아래에 팀원들이 들여쓰기되어 있어요. 열린 세션에는 에이전트가 src/routes/todos.ts를 고친 편집이 빨강/초록 diff로 펼쳐져 있고, 이어서 테스트 수정과 bun test 실행, 답이 보여요" width="900">

<sub>일하는 중인 세션: diff가 바로 보이는 실시간 도구 카드, 사이드바의 세션 트리, 헤더의 토큰·컨텍스트 미터.</sub>

</div>

piayn(Pi All You Need)은 **Bun**과
[@earendil-works/pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable) 위에서 도는 작은 웹 코딩
하네스예요. 컴퓨터나 휴대폰 브라우저에서 열고 프로젝트 폴더를 고른 다음, 그 폴더에서 파일을 읽고 쓰고 고치고 명령을 실행하는
에이전트와 대화하면 돼요. 도구 호출은 하나하나 실시간으로 카드가 되어 나타나요. 세션은 SQLite에 저장되기 때문에 크래시나
`kill -9`가 나도 살아남아서 멈춘 자리부터 이어 가요.

## 기능

- **죽어도 이어지는 세션.** 대화, 도구 호출, 대기 중인 메시지가 SQLite에 저장돼요. 재시작한 뒤에도, `kill -9`로
  죽었더라도 세션은 멈춘 자리에서 다시 이어져요.
- **실시간 도구 카드.** `read` / `write` / `edit` / `bash` 호출이 실행되는 동안 그대로 흘러 들어와요. 편집은 줄 단위
  diff로, 코드는 문법 강조로 보여 주고, **변경 사항** 화면에서는 파일 하나만 골라 되돌릴 수 있어요.
- **내 컴퓨터의 프로젝트.** piayn 자신의 상태 폴더만 빼고 호스트의 어떤 폴더든 프로젝트가 될 수 있어요. 세션의 도구는 그 폴더에서 시작해 이 컴퓨터에서
  piayn을 실행한 사용자로 돌아요. 그 사용자의 홈 폴더, 로그인 정보, 네트워크를 그대로 써요(샌드박스는 없어요: [보안](#보안)을
  읽어 주세요). 세션마다 자기 git worktree를 줄 수도 있고, 브랜치 선택기로 브랜치를 바꿀 수 있어요.
- **다양한 프로바이더.** pi-ai에 내장된 프로바이더 약 40개(Anthropic, OpenAI, Google, xAI, OpenRouter, Groq, Mistral,
  DeepSeek, GitHub Copilot, Amazon Bedrock 등)를 API 키나 구독 로그인(Claude Pro/Max, ChatGPT, GitHub Copilot,
  SuperGrok)으로 추가할 수 있어요. **CLIProxyAPI**도 지원해요: piayn이 거기서 제공하는 모델을 모두 불러와요.
- **모델 선택기.** 세션마다 모델과 추론 수준을 고르고, 프로젝트 단위나 전체의 기본값을 정하고, 자주 쓰는 모델은 별표로 즐겨찾기에 추가할 수 있어요.
  선택 기능인 **코드 모드**를 켜면 모델이 짧은 스크립트 하나로 여러 도구를 한 번에 호출할 수 있어요.
- **서브에이전트와 팀.** 에이전트가 백그라운드 보조 세션을 띄우거나, 이름 붙은 팀원 세션들로 이뤄진 팀을 이끌 수 있어요.
  사이드바에는 팀원이 리더 아래에 들여쓰기되어 보여요(팀은 선택 기능이고 기본값은 꺼짐이에요).
- **PiP.** 떠 있는 비서 창(휴대폰에서는 바텀 시트)이 다른 세션들을 들여다보고 조종할 수 있고, 이미지 첨부도 지원해요.
- **자동화와 GitHub.** 예약 메시지와 반복 메시지, 완료 조건(`/until bun test`), 들어온 POST를 메시지로 바꾸는 웹훅,
  읽기 전용 `gh`로 세션의 GitHub 풀 리퀘스트를 따라가는 **PR 감시**, 에이전트가 제안한 댓글의 바이트를 내가 확인 창에서
  승인해 게시하는 **PR 댓글**, 그리고 커밋·변경 통계·경고를 대화상자에서 미리 보고 서버 미러에서 올리는 **GitHub Push**가
  있어요(웹훅, PR 감시, PR 댓글, Push는 선택 기능이고 기본값은 꺼짐이에요).
- **MCP 서버.** **설정 > MCP**에서 실행 명세를 직접 확인·승인해 호스트에서 돌리는 stdio MCP 서버(명령, 또는 버전을 고정해
  설치하는 `npm` / PyPI / Docker 패키지)와 원격 Streamable HTTP MCP 서버를 전역이나 프로젝트별로 연결할 수 있어요(선택 기능이고
  기본값은 꺼짐이에요).
- **사용량과 한도(설정 > Spend).** 일별·모델별·세션별·프로젝트별 토큰 사용량과, 가격을 아는 모델이면 예상 비용을 보여 줘요. 세션별·일별
  토큰 한도도 걸 수 있어요.
- **작업 공간 도구.** **파일** 타일, **세션에서 찾기**, 세션·프로젝트·동작 찾기(Ctrl+K / ⌘K), 슬래시 명령, `!cmd` 셸 명령, 파일 첨부와 이미지
  붙여넣기, 그리고 내가 승인하는 프로젝트 메모리가 있어요.
- **네 가지 언어.** UI는 한국어, 영어, 일본어, 중국어 간체로 쓸 수 있고, 라이트·다크·시스템 테마를 지원해요.
- **휴대폰에서도.** 서랍(drawer)이 있는 휴대폰 레이아웃, safe-area 여백, 홈 화면에 추가할 수 있는 웹 앱 매니페스트를 갖췄어요.
- **원하면 비밀 값 마스킹.** 기본은 꺼져 있어요. **설정 > 확장**에서 켜면 알려진 키(piayn의 키, Pi의 `~/.pi/agent` 파일에 든
  키, gh 토큰)와 로그인 토큰을 저장하거나 보여 주거나 모델에 보내기 전에 가리고, 그런 값이 든 도구 호출·커밋·푸시를 거절해요.

## 스크린샷

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/team.png" width="100%" alt="리더 세션이 팀원 두 명(docs-writer, release-check)과 서브에이전트 하나(changelog-scan)를 시작한 화면. 팀원들의 답이 카드로 돌아와 있고, 오른쪽 '실행 중' 칸에는 아직 일하는 서브에이전트와 끝난 팀원들이 상태와 함께 보여요. 사이드바에서는 팀원이 리더 아래에 들여쓰기되어 있어요"></td>
    <td width="50%"><img src="assets/screenshots/pip.png" width="100%" alt="세션 오른쪽에 떠 있는 PiP 비서 창이 '다들 무슨 작업 중이야?'라는 질문에 말한 세션으로 가는 링크를 붙여 답하고 있어요"></td>
  </tr>
  <tr>
    <td valign="top"><b>에이전트 팀과 서브에이전트</b>: 리더가 팀원과 서브에이전트를 시작해요. 하나하나가 직접 열어 볼 수 있는 진짜 세션이고, '실행 중' 칸에서 누가 아직 일하는지 보이며, 사이드바에서는 리더 아래에 모여 있어요.</td>
    <td valign="top"><b>PiP 비서 창</b>: 지금 보는 세션을 떠나지 않고 모든 세션에 대해 물어볼 수 있어요. 답에 있는 링크를 누르면 그 세션이 열려요.</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/changes.png" width="100%" alt="오른쪽 변경 탭에 src/routes/todos.ts의 커밋되지 않은 diff와 파일 열기, 되돌리기 버튼, 아래에 커밋 버튼이 보여요"></td>
    <td width="50%"><img src="assets/screenshots/files.png" width="100%" alt="오른쪽에 붙은 파일 타일: 세션 옆에 demo-app 트리가 있고 src/routes/todos.ts와 tests/todos.test.ts에 M 표시가 붙어 있어요"></td>
  </tr>
  <tr>
    <td valign="top"><b>변경 사항</b>: 에이전트가 건드린, 아직 커밋되지 않은 파일을 모두 diff와 함께 보여 주고, <b>파일 열기</b>, <b>되돌리기</b>, <b>커밋</b>을 할 수 있어요.</td>
    <td valign="top"><b>파일 타일</b>(Alt+E): 대화 옆에서 프로젝트를 둘러볼 수 있고, 바뀐 파일에는 git 표시가 붙어요.</td>
  </tr>
</table>

<table>
  <tr>
    <td width="62%"><img src="assets/screenshots/providers-light.png" width="100%" alt="라이트 테마의 설정 > 프로바이더: 모델 5개로 설정된 CLIProxyAPI(사용자 지정)와 OpenAI 호환 엔드포인트 아래에 API 키 버튼이 있는 내장 프로바이더들과 Anthropic의 Claude Pro/Max 로그인 버튼이 보여요"></td>
    <td width="38%"><img src="assets/screenshots/mobile.png" width="100%" alt="390 px 휴대폰 스크린샷 두 장: 도구 줄과 코드 블록이 있는 세션의 완료된 답변, 그리고 세션 트리가 있는 사이드바 서랍"></td>
  </tr>
  <tr>
    <td valign="top"><b>설정 &gt; 프로바이더</b>(라이트 테마): API 키, 구독 로그인, 사용자 지정 프로바이더로 추가한 CLIProxyAPI, 그리고 OpenAI 호환 엔드포인트.</td>
    <td valign="top"><b>휴대폰에서</b>: 같은 앱을 390 px로 연 모습이에요. 세션 목록은 서랍에 들어가 있어요.</td>
  </tr>
</table>

## 요구 사항

- **Linux** 또는 **macOS**(Apple silicon, Intel). 두 곳에서 기능이 같아요. Windows는 서버가 될 수 없고, 원격 프로젝트의
  SSH 호스트로만 쓸 수 있어요.
- **[Bun](https://bun.sh) 1.4.3** 이상. `/usr/local/bin/bun`처럼 bun 하나를 쓰세요: 서버는 자기를 띄운 Bun으로 helper를
  돌리고, 서비스는 그 Bun을 기록해요. piayn에는 네이티브 모듈이 없어요: SQLite는 Bun의 `node:sqlite`를 써요.
- `/bin/bash`, `ps`(Linux는 procps 패키지), **git**(worktree, 브랜치, **변경 사항** 화면). macOS에서는 Xcode Command Line
  Tools를 설치하세요(`xcode-select --install`): push는 root가 가진 Apple의 git(Command Line Tools나 Xcode의 것)만 쓰고
  Homebrew의 git은 쓰지 않아요. macOS에서 프로젝트의 명령은 셸의 `PATH`가 아니라 Homebrew의 `/opt/homebrew/bin`과
  `/etc/paths`의 폴더를 받아요(가이드의 [Linux and macOS(영어)](GUIDE.md#linux-and-macos)).
- 선택: piayn을 서비스로 돌리려면 systemd(Linux)나 Mac 화면 로그인(launchd), 다른 기기에서 piayn에 접속하려면
  [Tailscale](https://tailscale.com), PR 감시·PR 댓글·Push에는 로그인된 GitHub CLI `gh`, 디자인 모드의 검사에는 데스크톱
  Chromium 계열 브라우저(Chrome, Edge, Arc 등 128 이상), 브라우저 end-to-end 테스트에는 Chrome이나 Chromium이 필요해요.

## 빠르게 시작하기

```bash
bun install -g pi-all-you-need # or from GitHub: bun install -g github:kht6163/pi-all-you-need
piayn serve --host 127.0.0.1 --port 8788      # or --host <your Tailscale IP> (tailscale ip -4)
```

`bun install -g`는 piayn을 Bun 전역 패키지로 설치하고 `piayn` 명령을 `~/.bun/bin`에 둬요(그 폴더가 `PATH`에 없으면 bun이
알려 주는 줄을 더하세요). npm 패키지와 GitHub 주소는 같은 piayn이에요. GitHub 주소만 쓰면 `main` 브랜치를 받는데, 최신 릴리스보다
앞서 있을 수 있어요. 릴리스를 받으려면 `#v<버전>`을 붙이세요([릴리스 목록](https://github.com/kht6163/pi-all-you-need/releases)). piayn 코드를 고치려면 대신 clone하세요([개발](#개발)).

1. **열기.** `http://127.0.0.1:8788/`을 열어요. 기본값으로는 로그인이 없어요(`--auth off`). loopback과 Tailscale 주소만
   접속할 수 있어요. 다른 기기가 이 포트에 닿게 하기 전에 [보안](#보안)을 꼭 읽어 주세요.
2. **프로바이더 추가.** 처음 실행하면 UI가 **설정 > 프로바이더**를 열어요. 프로바이더를 고르고 **API 키**를 눌러 키를
   붙여 넣거나, **…(으)로 로그인**을 눌러 구독으로 로그인해요. CLIProxyAPI라면 카드에 주소와 키를 넣고 **모델 불러오기**를
   눌러요. 처음 추가한 프로바이더가 기본 모델이 돼요.
3. **프로젝트 추가.** **새 세션**을 누르면 폴더 선택기가 열려요. 저장소 같은 폴더를 고르면 거기서 세션이 시작돼요. 세션의
   도구는 그 폴더에서 시작하지만, 컴퓨터의 다른 곳에도 닿을 수 있어요([보안](#보안) 참고).
4. **대화.** 입력창의 모델 칩으로 모델을 고르고, `/`를 입력하면 명령 목록이 보여요. 실행을 멈추려면 **Esc**를 두 번 눌러요.

`serve`는 감독(supervise) 모드로 돌아요: 작은 감독 프로세스가 서버를 자식으로 띄우고, 크래시 뒤에 다시 띄우고, 설정 >
일반에 **서버 다시 시작** 버튼을 줘요(업데이트 뒤에 쓰세요). Ctrl+C는 둘 다 멈춰요. 이 버튼은 시작할 때의
환경을 그대로 써요: `.env`나 `serve` 옵션을 바꿨다면 Ctrl+C로 멈추고 다시 실행하세요. 서버를 프로세스 하나로 돌리려면
`--no-supervise`를 붙이세요.

`piayn --help`는 모든 명령과 옵션을 보여 주고(`piayn help serve`는 명령 하나만), `piayn --version`은 버전, 설치 방식
(`npm`, `github <커밋>`, 또는 체크아웃의 git 커밋), Bun 버전을 출력해요.

계속 돌게 하려면(로그인할 때 시작, linger를 켜면 부팅할 때도. 크래시 뒤 재시작, piayn이 띄운 프로세스는 piayn과 함께
종료) Linux에서는 systemd 사용자 서비스로, macOS에서는 launchd 에이전트로 설치하세요. 명령 하나가 unit(macOS는
`~/Library/LaunchAgents/local.piayn.plist`, 로그는 `$PIAYN_HOME/logs/service.log`)을 쓰고, 시스템이 읽어 시작하게 한 뒤,
주소가 답할 때까지 기다려요:

```bash
piayn service install --host <your Tailscale IP> --port 8788   # stop a server you started by hand first
piayn service status                                           # also: start, stop, restart, logs -f, uninstall
```

자세한 내용과 되돌리는 법은 가이드의
[Running as a systemd user service(영어)](GUIDE.md#running-as-a-systemd-user-service)와
[Running as a launchd agent (macOS)(영어)](GUIDE.md#running-as-a-launchd-agent-macos)에 있어요. 서비스로 돌든 아니든 서버가
띄운 것(명령, 백그라운드 작업, MCP 서버, SSH 연결)은 서버가 죽거나 kill되어도 서버와 함께 끝나고, 남은 것은 다음 시작이
정리해요.

**업데이트.** 새 릴리스가 나오면 설정 > 일반 > 정보에 그 버전과 노트가 보이고, **업데이트** 버튼이 설치하고 다시 시작해 줘요 —
`bun install -g`(npm·GitHub)로 설치했어도 git 체크아웃과 같아요([Updating(영어)](GUIDE.md#updating)). 손으로 하려면 같은
방법으로 새 릴리스를 설치하고 다시 시작하세요(설정 > 일반 > 서버 다시 시작, 또는 `piayn service restart`; 서비스 unit은 그대로):

```bash
bun install -g pi-all-you-need@latest     # or: bun install -g github:kht6163/pi-all-you-need#v<version>
```

`bun update -g` 대신 이 명령을 쓰세요. **지우기:** `piayn service uninstall`(서비스를 설치했다면) 뒤 `bun remove -g pi-all-you-need`.
`~/.piayn`의 piayn 상태는 직접 지울 때까지 남아요.

## 설정

`serve`의 주요 옵션이에요. 플래그나 환경 변수로 줄 수 있고, 둘 다 있으면 플래그가 이겨요. 단, `--allowed-host`는
`PIAYN_ALLOWED_HOSTS`와 합쳐져요.

| 플래그 | 환경 변수 | 정하는 것 |
|---|---|---|
| `--home DIR` | `PIAYN_HOME` | piayn이 모든 상태를 두는 곳(기본값 `~/.piayn`). 명령 뒤에 줘요 |
| `--host ADDR` / `--port N` | `PIAYN_HOST` / `PIAYN_PORT` | 바인드 주소(loopback 또는 Tailscale, `--auth token`이면 `PIAYN_ALLOW_HOST=<ip>`도)와 포트(기본값 `127.0.0.1:8788`) |
| `--auth off\|token` | `PIAYN_AUTH` | `off`: 로그인 없이 주소로 접근 제한, `token`: `piayn token`으로 만든 로그인 토큰 |
| `--model PROVIDER/ID` | `PIAYN_MODEL` | 모든 세션에 모델 하나를 고정 |
| `--thinking LEVEL` | `PIAYN_THINKING` | 기본 추론 수준(`off` … `max`) |
| `--code-mode MODE` | `PIAYN_CODE_MODE` | 이 프로세스의 코드 모드: `off`, `on`, `only`, `auto` |
| `--allowed-host LIST` | `PIAYN_ALLOWED_HOSTS` | 추가로 허용할 Host 이름(예: MagicDNS 이름). 플래그와 환경 변수가 합쳐져요 |
| `--supervise` | | 요청이 있을 때(**설정 > 일반**)나 크래시 뒤에 재시작 |

piayn의 상태는 세션, 프로바이더 로그인, 설정, 로그까지 모두 홈 폴더 아래에 있어요. 그 안의 파일 목록은
[가이드(영어)](GUIDE.md#piayn_home-all-runtime-state)에, 모든 옵션은 가이드의 [Quick start(영어)](GUIDE.md#quick-start)에
있어요.

## 보안

piayn은 내 컴퓨터에서 파일을 읽고 바꾸고 명령을 실행할 수 있는 에이전트를 돌려요. 그러니 누가 여기에 접속할 수 있는지 꼭
확인하세요.

- 기본값인 `--auth off`에서는 서버가 loopback과 Tailscale 주소의 연결만 받아요. 다른 주소에는 바인드하지 않아요.
- **샌드박스는 없어요.** 에이전트의 도구는 이 컴퓨터에서 piayn을 실행한 사용자로 돌고, 그 사용자의 홈 폴더, 파일, 로그인 정보,
  네트워크를 그대로 써요. 에이전트는 그 사용자가 할 수 있는 것은 무엇이든 읽고 바꿀 수 있고(다른 프로젝트, `~/.ssh`,
  프로바이더 키와 로그인 정보가 든 piayn 자신의 `$PIAYN_HOME/data/`도), 어디로든 보낼 수 있고, piayn 자신의 API도 부를 수
  있어요. 그래서 확장을 켜거나 MCP 서버를 승인하거나 push를 확정할 수도 있어요. 확인 창은 내가 흐름을 보게 해 줄 뿐, 나쁜
  지시(웹 페이지, 파일, MCP 서버의 답)를 따르는 에이전트를 막는 벽이 아니에요. 에이전트가 읽은 내용은 키까지 그대로 모델·대화
  기록·로그로 가요. 비밀 값 마스킹(설정 > 확장, 기본 꺼짐)을 켜면 알려진 키의 정확히 그 값만 숨겨요. 에이전트가 내 파일에 닿지 않게 하려면 piayn을 따로 만든 사용자로 실행하세요.

> **WARNING:** piayn에 접속이 허용된 상대라면 누구든(`--auth off`에서는 허용된 loopback / Tailscale 상대 전부, 로그인 없이)
> 그 에이전트를 부릴 수 있고, 그러니 이 컴퓨터에서 서버 사용자로 명령을 실행할 수 있어요. 그 사용자가 읽을 수 있는 모든 폴더를
> 둘러보고 **호스트의 어떤 폴더든 프로젝트로 열 수도 있어요**(piayn 자신의 상태 폴더만 빼고). 나 말고 다른 누군가가 이 포트에 닿을 수 있다면 반드시
> `--auth token`을 쓰세요.

> **WARNING:** 에이전트가 써 둔 것은 나중에 내 권한으로 실행될 수 있어요: git hook(`.git/hooks/*`), git이 실행하는
> `.git/config` 항목(`core.fsmonitor`, `core.pager`, `core.hooksPath`, `core.sshCommand`, alias, filter), direnv의
> `.envrc`, 에디터의 task/launch 파일, `Makefile`과 `package.json` 스크립트 같은 것들이요. 에이전트가 작업한 프로젝트에서
> git이나 다른 도구를 실행하기 전에 `git config --local -l`과 `.git/hooks`를 확인하거나, git을
> `git -c core.fsmonitor=false -c core.hooksPath=/dev/null ...`처럼 실행하세요.

로그인을 요구하려면:

```bash
piayn token                                          # prints a new login token once
piayn serve --auth token --host <your Tailscale IP>  # paste the token in the UI
```

요청 검사, 마스킹, 에이전트가 닿는 범위, 업로드까지 포함한 전체 보안 모델은
[가이드(영어)](GUIDE.md#security-model)에 있어요.

## 문서

[GUIDE.md](GUIDE.md)가 전체 레퍼런스예요(영어).

- [Quick start와 모든 옵션](GUIDE.md#quick-start): 도움말, 종료 코드, 모델, 추론 수준, 코드 모드, 감독(supervise), systemd·launchd 서비스, Linux와 macOS
- [프로바이더와 모델](GUIDE.md#providers-and-models): API 키, 구독 로그인, CLIProxyAPI, Pi에서 가져오기
- [PIAYN_HOME](GUIDE.md#piayn_home-all-runtime-state): piayn이 쓰는 모든 파일
- [보안 모델](GUIDE.md#security-model): 인증 모드, 요청 검사, 마스킹, 에이전트가 닿는 범위
- [웹 UI](GUIDE.md#web-ui): 설정, 프로젝트, 세션, 단축키, 첨부, 언어
- [에이전트, 자동화, 확장](GUIDE.md#agents-automation-and-extensions): 서브에이전트, 팀, PiP, PR 감시, PR 댓글, Push, 웹훅, 사용량, MCP 서버
- [HTTP API](GUIDE.md#http): `GET /api/version`을 포함한 모든 경로
- [테스트](GUIDE.md#tests)

## 개발

UI는 `web/`에 있는 React와 TypeScript이고, 서버가 시작할 때 Bun으로 묶어요: 따로 빌드하는 단계도, CDN도 없어요.
서버는 Bun이 바로 실행하는 TypeScript예요(`bin/piayn.ts`, `src/`). 고치려면 git clone에서 돌리세요:

```bash
git clone https://github.com/kht6163/pi-all-you-need.git
cd pi-all-you-need
bun install --frozen-lockfile
bun link                                   # the `piayn` command runs this checkout
piayn serve --host 127.0.0.1 --port 8788   # without bun link: bun bin/piayn.ts serve …
```

`bun link`와 `bun install -g pi-all-you-need`은 같은 자리(전역 패키지 `pi-all-you-need`)를 써요: 마지막에 실행한 것이 `piayn` 명령이 돼요.
`git pull && bun install --frozen-lockfile` 뒤에는 설정 > 일반 > 서버 다시 시작(또는 `piayn service restart`)으로 전부 다시
시작해요. 깨끗한 `main`이면 **업데이트** 버튼이 fast-forward를 대신 해 줘요.

```bash
bun run test                        # the whole suite in parallel (PIAYN_TEST_JOBS workers, default 8); no provider calls
bun test tests/<file>.test.ts       # one file; add -t '<name>' for one test
bun test --parallel tests/e2e       # browser end-to-end tests with headless Chrome, four files side by side (skipped without Chrome; CHROME_BIN=…)
bun test tests/e2e -t '<module>:'   # one browser module of tests/e2e.d/
```

테스트는 스텁 모델과 임시 홈 폴더를 쓰기 때문에 키도 네트워크도 필요 없어요. 파일마다 무엇을 다루는지는 가이드의
[Tests(영어)](GUIDE.md#tests)를 보세요.

## 라이선스

MIT — [LICENSE](LICENSE)를 보세요. 제3자 코드와 자산의 고지는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 있어요.
