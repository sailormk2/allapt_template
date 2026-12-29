# allapt-template

**모두의 아파트 + AI** 미니앱 설치 템플릿입니다 — 현재 **v2.2.0**.
Pickle 앱이 외부 파일로 미니앱을 만들 때 이 파일들을 그대로 받아 쓰고, 처음 실행할 때 상단 `⋯` 메뉴의 **신뢰하기**를 한 번 누르면 됩니다.

- 서비스: https://modooapt.kr
- 받기 페이지(런처): https://modooapt.kr/miniapp
- 템플릿 ZIP: https://modooapt.kr/api/agent/miniapp-template.zip
- 템플릿 버전: **v2.2.0** (2026-12-29 동기화 · 「피클로 간편 로그인(5분 1회용 코드)」 포함)

이 저장소에는 계정 정보·비밀번호·세션·API 키 같은 개인 정보가 들어 있지 않습니다. 로그인과 단지 데이터는 설치한 사람이 각자 자기 계정으로 로그인한 뒤에만 불러옵니다.

## 피클로 간편 로그인 (5분 1회용 코드) — 먼저 이것부터

v2.2.0의 인트로 화면에는 **「피클로 간편 로그인(1회용 코드)」** 선택 카드가 가장 먼저 있습니다. **안전한 금고·화면 잠금·비밀번호 없이도** 로그인할 수 있습니다.

1. 인트로 화면에서 **「피클로 간편 로그인(1회용 코드)」** 카드를 누릅니다.
2. 화면에 5분짜리 1회용 코드(`XXXX-XXXX`)와 남은 시간, 「코드 복사」 버튼이 뜹니다.
3. 사용자가 그 코드를 자기 피클에게 말하면, 피클이 `GET /api/auth/pickle-login/pending` → `POST /api/auth/pickle-login/confirm { requestId, code }` 로 승인합니다.
4. 미니앱은 3초마다 상태를 확인하다가 승인(`APPROVED`)을 감지하면 저절로 `/api/pickle-login/verify` 로 로그인해 대시보드로 넘어갑니다.

- 코드는 5분 뒤 만료되고 한 번만 쓸 수 있습니다.
- 코드와 JWT는 페이지 메모리와 `app.py` 서버 쪽 `session.json`에만 두며, `localStorage`·`api/load`·로그에 남기지 않습니다.
- 기존 「피클과 대화로 가입하세요」 · 「이미 계정이 있어요 — 이메일로 직접 로그인」 카드와 회원가입 링크(https://modooapt.kr/register)도 그대로 있습니다.

## 어르신·금고 없는 폰 설치 실패 시 복구 3줄

1. **미니앱이 계속 「이메일·비밀번호」만 물으면 → 구버전(v2.0.0) 설치본입니다.** `GET https://modooapt.kr/api/agent/miniapp-template` 의 버전을 확인하고, `2.2.0` 미만이면 이 저장소의 최신 v2.2.0 템플릿으로 다시 설치하세요.
2. **폰에 화면 잠금(지문·패턴·PIN)이 없어 금고를 만들 수 없어도 → 금고를 만들지 말고 「피클로 간편 로그인(1회용 코드)」로 로그인하세요.** 임의의 비밀번호로 가입했다가 잊어버려도 1회용 코드로 바로 들어갈 수 있습니다.
3. **비밀번호를 잊어 로그인할 수 없으면 → 최고관리자에게 비밀번호 초기화(`POST /api/admin/users/:id/reset-password`)를 요청하거나, 내 페이지에서 피클 ID를 연결해 1회용 코드로 로그인하세요.**

## 파일과 SHA-256

| 파일 | 크기(B) | SHA-256 |
| --- | ---: | --- |
| `manifest.json` | 6217 | `7b2febbf6d54503248752d585193ad02653513f4a8b5ffc6583f109c992621c7` |
| `index.html` | 16197 | `69ab26326b8b77b4305e8c5ada2a34ec9cb1ee6bd913e71942fcd9a31aede820` |
| `styles.css` | 28334 | `c83f153f5e63fbf80b1405e66250f855adf2d7fdadc70bbf4ebb6d886aa43e36` |
| `app.js` | 41071 | `5d5ed579c12881f514fcff0e9b1e425cd609026f6c69fd7af3b02143db98921a` |
| `app.py` | 18147 | `f58ef2c3432abbd26f1c29ecf471381ec011f927fa44b3ba6991cac5e8b1192c` |
| `hero.png` | 1301363 | `5a22c41ea4f64c281a19d746d1dec78c349eb3cf6002df2537e6b05da03b7c0f` |
| `logo.png` | 109022 | `9fc9fb8e690ace5c449a0ea1e205726cb47397457800e4065446c76e6fb27579` |

받은 파일이 위와 같은지 직접 대조해 보세요:

```sh
sha256sum manifest.json index.html styles.css app.js app.py hero.png logo.png
```

(ZIP으로 받았으면 압축을 푼 폴더에서 위 명령을 돌리면 됩니다.)
