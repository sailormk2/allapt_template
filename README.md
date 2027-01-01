# 모두의 아파트 + AI — 정식 피클 미니앱 템플릿 (v2.2.1)

피클이 주인 동의를 받은 뒤 설치하는 **allapt 정식 미니앱 템플릿**입니다.
인트로 화면(로고 · "함께 사는 곳이 더 편리해지도록." · 선택 카드 3개: "피클로 간편 로그인(1회용 코드)" / "피클과 대화로 가입하세요" / "이미 계정이 있어요 — 이메일로 직접 로그인")으로 시작하고, 로그인하면 **상단 4탭 홈 · 게시판 · 내 이력 · 설정** 구조가 열립니다.

이 폴더가 템플릿 파일의 원본입니다.

| 파일 | 역할 |
| --- | --- |
| `manifest.json` | 앱 id·이름·버전(2.2.1)·상단 4탭·게시판 메뉴·API 경로·디자인 토큰 |
| `index.html` | 인트로(선택 카드 3개·회원가입 링크·「피클에게 말로 부탁하기」 링크), 본문, 상단 4탭, 게시판 팝업 메뉴, 상세 시트, 홈 아래 고정 「피클에게 말로 부탁하기」 버튼 |
| `styles.css` | 라이트·다크 색 토큰, 상단 탭, 홈 배경·통계 카드, 인라인 글 펼침, 피클로 간편 로그인 코드 상자, 「피클에게 말로 부탁하기」 버튼 |
| `app.js` | `api/...` 호출, 인트로→대시보드 전환과 2.5초 로그인 감시, 피클로 간편 로그인(1회용 코드 — 3초 폴링, 오래 걸리면 5초·429 면 retryAfterSeconds 만큼 쉬었다가), 홈 7일 막대, 글 인라인 펼침, 단지 로고·전환 칩, 화면 꺼짐 방지 |
| `app.py` | Flask 중계 — `DATA_DIR/session.json` 에 JWT·단지 코드를 서버 쪽으로 보관, `POST /api/session`(토큰 확인 후 세션 기록), 피클로 로그인 3경로 중계, `TEMPLATE_VERSION`(미니앱 버전) |
| `README.md` | 이 안내문 — 설치(`--received` 없이) · 세션 연동 · 버전 표기 (ZIP에도 포함) |
| `hero.png` · `logo.png` | 홈 상단 수채화 단지 배경 · 인트로/폴백 로고 |

---

## 1. 설치 — `--received` 없이 공식 ZIP으로 (`⋯ → 신뢰하기` 단계 없음)

**공식 zip을 받아 `--received` 옵션 없이 `mini-app create`로 생성해야 '⋯ → 신뢰하기' 단계 없이 바로 열립니다.**

1. 공식 ZIP(공개 정적 자산): `https://modooapt.kr/api/agent/miniapp-template.zip`
   (API로 받기: `GET https://modooapt.kr/api/agent/miniapp-template` — JSON의 `files`·`assets`·`integrity` SHA-256)
2. ZIP을 작업 폴더(예: `/workspace/work/allapt-miniapp/`)에 풉니다. `attachments/`·`downloads/` 아래에 푼 파일은 Pickle 앱이 "받은 파일"로 보므로 피합니다.
3. 받은 폴더에서 **`--received` 를 붙이지 않고** 만듭니다.

   ```sh
   mini-app create /workspace/work/allapt-miniapp/index.html
   ```

   - `--received` 를 붙이면 Pickle 앱이 '신뢰하기' 전까지 미니앱 백엔드(`app.py`)를 켜지 않아, 주인이 `⋯ → 신뢰하기`를 한 번 눌러야 화면이 데이터를 불러옵니다. 붙이지 않으면 그 단계 없이 바로 열립니다.
   - 이미 `--received` 로 만든 미니앱이 있다면 같은 방법으로 새로 만들어 주인에게 그 미니앱을 열도록 안내합니다(옛 미니앱은 지워도 됩니다).
   - 파일이 공식 ZIP과 같은지는 위 SHA-256 표(`docs/agent/MINIAPP_TEMPLATE.md`)로 확인합니다.

---

## 2. 가입 직후 미니앱 세션 연동 — `POST /api/session`

미니앱 홈 화면은 `GET /api/miniapp/summary` 에 JWT가 필요하고, 템플릿은 인트로 화면에서 2.5초마다 `GET api/session` 을 확인합니다.
피클이 대신 가입해 받은 토큰을 `app.py` 의 세션 파일(`DATA_DIR/session.json`)에 기록해 두면, 인트로에 머무르지 않고 저절로 홈 화면으로 들어갑니다.

### 2-1. `POST /api/auth/register` 로 가입한 경우 (응답에 `token` 있음)

가입 응답의 `token`(JWT)을 **한 줄 명령**으로 미니앱 세션에 넘깁니다.

```sh
mini-app call <미니앱 id> POST api/session --data '{"token":"<가입 응답의 token>","apartmentCode":"<단지 코드>"}'
```

- `apartmentCode` 는 생략할 수 있습니다(생략하면 상류 `GET /api/auth/me` 의 `user.currentApartmentCode` / `user.apartmentCode` 를 씁니다). 다른 단지로 보여 주고 싶을 때만 적습니다.
- 응답: `200 {"ok": true, "loggedIn": true, "user": {...}, "apartmentCode": "..."}` — **토큰은 응답·로그에 실리지 않습니다.** (`Cache-Control: no-store`)
- `app.py` 는 토큰을 먼저 상류 `GET /api/auth/me` 로 확인한 뒤에만 `session.json` 에 원자적으로(임시 파일 → `os.replace`, 권한 `0600`) 씁니다.
  - 틀리거나 만료된 토큰: `401 {"ok": false, "code": "SESSION_TOKEN_INVALID"}` — 아무것도 쓰지 않습니다.
  - 상류 연결 실패: `502 SESSION_VERIFY_UNAVAILABLE`, 그 밖의 확인 실패: `SESSION_VERIFY_FAILED`, 저장 실패: `500 SESSION_WRITE_FAILED`.
  - 본문이 JSON 객체가 아니면 `400 INVALID_BODY`, 토큰이 없거나 4096자를 넘으면 `400 INVALID_TOKEN`.
- 기록 직후 미니앱이 열려 있으면 2.5초 안에 인트로가 사라지고 홈 화면이 뜹니다. 닫혀 있었다면 다음에 열 때 바로 홈으로 들어갑니다.
- 토큰을 채팅·화면·커밋·로그에 남기지 않습니다.

### 2-2. `POST /api/agent/signup` 으로 가입한 경우 (응답에 `token` 없음)

`/api/agent/signup` 응답에는 `loginEmail` · `initialPassword` · `pickleApprovalSecret` 만 있고 JWT는 없습니다. 다음 둘 중 하나로 로그인하면 세션은 그 경로가 직접 기록합니다.

- **이메일·비밀번호 로그인**: `mini-app call <미니앱 id> POST api/login --data '{"email":"<loginEmail>","password":"<initialPassword>"}'` → `api/login` 이 `session.json` 에 기록.
- **피클로 간편 로그인(1회용 코드)**: 주인이 인트로의 「피클로 간편 로그인」 카드를 누르면 5분 코드가 뜨고, 피클이 `pickleApprovalSecret`(`X-Pickle-Approval` 헤더)으로 `POST /api/auth/pickle-login/confirm` 승인 → 미니앱이 3초 폴링(오래 걸리면 5초, 429 면 retryAfterSeconds 만큼 쉬었다가)으로 감지해 `POST api/pickle-login/verify` → 세션 자동 기록.

### 2-3. 세션 파일

- 위치: `DATA_DIR/session.json` (`DATA_DIR` 환경 변수, 없으면 `app.py` 가 시작된 폴더). 모양: `{"token": "<JWT>", "apartmentCode": "<단지 코드>"}`
- 손으로 편집하지 말고 위 `POST /api/session` 을 씁니다. 파일이 깨졌거나 JSON 객체가 아니면(`null`·배열·문자열) 빈 세션으로 보고 로그인 화면을 보여 줍니다. `401` 을 받으면 세션을 지웁니다.
- 로그아웃: `POST api/logout` → 상류 로그아웃 후 세션 파일 삭제.

---

## 3. 비통화 시 「피클에게 말로 부탁하기」 버튼

통화 중이 아닐 때 화면에서 바로 말로 부탁할 수 있도록 두 곳에 `prompt:` 링크를 두었습니다.

- **홈 화면 아래 고정 버튼** `#talk-pickle-fab` — 로그인 뒤 화면 어디서나 보입니다. 통화 중에는 통화 카드가 하단을 덮어 자연스럽게 가려집니다.
- **인트로 링크** `#intro-talk-pickle` — 로그인 전에도 같은 부탁을 할 수 있습니다.

둘 다 `href="prompt:모두의 아파트 미니앱에서 하고 싶은 일을 피클에게 말로 부탁하고 싶어"` 로, 누르면 Pickle 앱이 이 문장을 주인 메시지로 보여 주는 시트를 엽니다(주인이 보내면 피클에게 전달).

---

## 4. 화면 위쪽 작은 버전 표기 — `미니앱 v2.2.1`

인트로 화면 위쪽 **'모두의 아파트 + AI' 로고의 `+AI` 글자 바로 아래**에 아주 작은 글씨(`11px`, 연한 보조색)로 `미니앱 v2.2.1` 이 보입니다.

- 자리: 버전 표기의 오른쪽 끝(`0`)을 `logo.png` 의 `+AI` 에서 `I` 글자 오른쪽 끝(x 865/900 = 96.11%)에 맞추고, `+AI` 알약 아래 끝(y 198/300 = 66%) 바로 아래(top 71%)에 얹습니다. 로고 그림과 버전 표기를 한 상자(`.intro-logo-wrap`)로 묶고 상자 비율(%)로 놓기 때문에 화면 너비(320·390·600px 등)가 달라도 같은 자리입니다.
- 다크 모드(`prefers-color-scheme: dark`): `logo.png` 의 짙은 초록 `모두의아파트` 글자가 어두운 배경에 묻히지 않도록 로고 뒤에 밝은 둥근 카드(`.intro-logo-wrap::before`)를 깝니다. 로고 색과 `+AI` 알약의 브랜드감은 그대로이고, 라이트 모드에는 카드가 보이지 않습니다.
- 값의 원본은 `app.py` 의 **`TEMPLATE_VERSION`** 하나입니다. `GET api/load` · `GET api/session` 응답의 `templateVersion` 으로 전해지고, `app.js` 가 인트로의 `#template-version` 에 `미니앱 v<버전>` 을 그립니다.
- 런타임에 `manifest.json` 을 읽지 않습니다 — `mini-app create` 로 올릴 때 `manifest.json` 이 빠져도 버전이 보입니다.
- 버전을 올릴 때는 `app.py` 의 `TEMPLATE_VERSION` · `manifest.json` 의 `version` · 서버 `server/lib/picklePrivilege.ts` 의 `MINIAPP_TEMPLATE_VERSION` 을 함께 올립니다. 셋이 다르면 시험(`docs/codex/miniapp_template_version_badge.test.ts`)이 즉시 잡습니다.
- 공식 ZIP(`https://modooapt.kr/api/agent/miniapp-template.zip`)은 이 `README.md` 를 포함한 8개 파일입니다.

---

## 5. 개발자 참고

- 템플릿 원본: 이 폴더 `docs/agent/miniapp-template/` (`manifest.json` · `index.html` · `styles.css` · `app.js` · `app.py` · `README.md` · `hero.png` · `logo.png`)
- 서버 코드: `server/lib/picklePrivilege.ts` (템플릿을 읽어 `GET /api/agent/miniapp-template` JSON·ZIP·런처·`docs/agent/MINIAPP_TEMPLATE.md` 로 내려줌) · `server/routes/pickle.ts`
- `app.py` 문법 확인: `python3 -m py_compile docs/agent/miniapp-template/app.py`
- 템플릿 시험: `npx tsx --test docs/codex/miniapp_template_*.test.ts docs/codex/pickle_privilege_miniapp_mcp.test.ts`
