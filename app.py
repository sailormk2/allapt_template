import json
import os
import tempfile
from pathlib import Path
from flask import Flask, Response, jsonify, request
import requests

app = Flask(__name__)

# 미니앱 템플릿 버전 — manifest.json 의 version 과 같아야 한다(시험으로 강제).
# 인트로 로고 아래 아주 작은 "미니앱 v2.2.1" 표기는 이 값을 /api/load · /api/session 응답의
# templateVersion 으로 받아 app.js 가 그린다(manifest.json 이 런타임에 빠져도 보이도록).
TEMPLATE_VERSION = "2.2.1"

# 모두의 아파트 공개 API — 기본은 https://modooapt.kr/api 이고, 필요하면 ALLAPT_API_BASE 로 바꿀 수 있다.
BASE_URL = (os.environ.get("ALLAPT_API_BASE") or "https://modooapt.kr/api").rstrip("/")
ORIGIN = BASE_URL[:-4] if BASE_URL.endswith("/api") else BASE_URL
DATA_DIR = Path(os.environ.get("DATA_DIR") or ".")
SESSION_FILE = DATA_DIR / "session.json"
# 로고 이미지는 이 서비스 주소에서만 가져온다(임의 주소를 대신 받아 오지 않는다).
ALLOWED_LOGO_HOSTS = {
    "modooapt.kr",
    "www.modooapt.kr",
    "allapt.haruya.cloud",
}


def _safe_logo_target(logo_path: str) -> str:
    value = (logo_path or "").strip()
    if value.startswith("/"):
        return f"{ORIGIN}{value}"
    if value.startswith("https://"):
        from urllib.parse import urlparse

        host = (urlparse(value).hostname or "").lower()
        if host in ALLOWED_LOGO_HOSTS:
            return value
    return f"{ORIGIN}/api/apartments/default-logo"


def _read_session() -> dict:
    # session.json 이 깨졌거나 객체(dict)가 아니면(null·배열·문자열) 빈 세션으로 본다.
    try:
        if SESSION_FILE.exists():
            data = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _session_token(sess) -> str:
    token = sess.get("token") if isinstance(sess, dict) else ""
    return token.strip() if isinstance(token, str) else ""


def _clean_apt(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def _write_session(data: dict) -> bool:
    # 요청이 겹쳐도 같은 임시 파일을 덮어쓰지 않도록 요청마다 다른 임시 파일에 쓰고
    # 다 쓴 뒤 한 번에 바꿔치기한다(원자적 저장). 실패하면 False.
    if not isinstance(data, dict):
        return False
    tmp_path = ""
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix=".session.", suffix=".tmp", dir=str(DATA_DIR))
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
            fh.flush()
            os.fsync(fh.fileno())
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, SESSION_FILE)
        return True
    except Exception:
        try:
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)
        except OSError:
            pass
        return False


def _clear_session() -> None:
    try:
        if SESSION_FILE.exists():
            SESSION_FILE.unlink()
    except Exception:
        pass


def _read_state_apt() -> str:
    state_path = os.environ.get("STATE_FILE")
    if not state_path:
        return ""
    try:
        raw = json.loads(Path(state_path).read_text(encoding="utf-8"))
        val = raw.get("selected_apartment")
        return str(val).strip() if val else ""
    except Exception:
        return ""


def _proxy(method: str, path: str, params=None, json_body=None):
    sess = _read_session()
    token = _session_token(sess)
    if not token:
        return jsonify({"message": "로그인이 필요합니다.", "code": "NOT_LOGGED_IN"}), 401

    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {token}",
    }
    apt = (
        _clean_apt(request.headers.get("X-Apartment-Code"))
        or _clean_apt(request.args.get("apt"))
        or _clean_apt(sess.get("apartmentCode"))
        or _read_state_apt()
        or ""
    )
    if apt:
        headers["X-Apartment-Code"] = apt

    try:
        r = requests.request(
            method,
            BASE_URL + path,
            headers=headers,
            params=params or None,
            json=json_body,
            timeout=8,
        )
        try:
            payload = r.json()
        except Exception:
            payload = {"message": r.text[:300] or f"HTTP {r.status_code}"}
        if r.status_code == 401:
            _clear_session()
        return jsonify(payload), r.status_code
    except requests.RequestException as exc:
        return jsonify({"message": f"서버 연결 실패: {exc}"}), 502


@app.get("/api/load")
def load():
    # 공개/보기 전용 링크에도 전달되므로 비밀값·개인정보를 절대 포함하지 않는다.
    return jsonify({"service": "모두의 아파트", "base": "https://modooapt.kr", "templateVersion": TEMPLATE_VERSION})


@app.get("/api/session")
def get_session():
    sess = _read_session()
    token = _session_token(sess)
    if not token:
        return jsonify({"loggedIn": False, "templateVersion": TEMPLATE_VERSION})

    headers = {"Accept": "application/json", "Authorization": f"Bearer {token}"}
    apt = _clean_apt(request.args.get("apt")) or _clean_apt(sess.get("apartmentCode"))
    if apt:
        headers["X-Apartment-Code"] = apt

    try:
        r = requests.get(BASE_URL + "/auth/me", headers=headers, timeout=8)
        if r.status_code == 401:
            _clear_session()
            return jsonify({"loggedIn": False, "templateVersion": TEMPLATE_VERSION})
        data = r.json()
        return jsonify(
            {
                "loggedIn": True,
                "templateVersion": TEMPLATE_VERSION,
                "user": data.get("user"),
                "currentApartmentCode": apt or (data.get("user") or {}).get("currentApartmentCode"),
            }
        )
    except requests.RequestException as exc:
        return jsonify({"loggedIn": True, "offline": True, "templateVersion": TEMPLATE_VERSION, "message": str(exc)})


@app.get("/api/apartments")
def apartments():
    # 가입 가능한 단지 목록 (공개)
    try:
        r = requests.get(BASE_URL + "/auth/apartments", headers={"Accept": "application/json"}, timeout=8)
        return jsonify(r.json()), r.status_code
    except requests.RequestException as exc:
        return jsonify({"message": f"단지 목록 연결 실패: {exc}"}), 502


@app.get("/api/apartments/search")
def apartments_search():
    district = (request.args.get("district") or "").strip()
    if not district:
        return jsonify({"message": "시군구 코드가 필요합니다."}), 400
    params = {"district": district, "page": request.args.get("page", "1")}
    try:
        r = requests.get(
            BASE_URL + "/apartments",
            params=params,
            headers={"Accept": "application/json"},
            timeout=10,
        )
        return jsonify(r.json()), r.status_code
    except requests.RequestException as exc:
        return jsonify({"message": f"단지 검색 실패: {exc}"}), 502


@app.post("/api/signup")
def signup():
    body = request.get_json(silent=True) or {}
    payload = {
        "email": (body.get("email") or "").strip(),
        "password": body.get("password") or "",
        "passwordConfirm": body.get("passwordConfirm") or body.get("password") or "",
        "name": (body.get("name") or "").strip(),
        "nickname": (body.get("nickname") or "").strip(),
        "phone": (body.get("phone") or "").strip(),
        "role": body.get("role") or "RESIDENT",
        "apartmentCode": (body.get("apartmentCode") or "").strip(),
        "apartmentName": (body.get("apartmentName") or "").strip(),
        "building": (body.get("building") or "").strip(),
        "unitNumber": (body.get("unitNumber") or "").strip(),
        "householdRole": body.get("householdRole") or "MEMBER",
        "agreedTerms": bool(body.get("agreedTerms")),
        "agreedPrivacy": bool(body.get("agreedPrivacy")),
        "agreedNotification": bool(body.get("agreedNotification")),
    }
    if not payload["email"] or not payload["password"] or not payload["name"]:
        return jsonify({"message": "이메일·비밀번호·이름을 입력해 주세요."}), 400
    if not payload["apartmentCode"] and not payload["apartmentName"]:
        return jsonify({"message": "단지를 선택하거나 이름을 입력해 주세요."}), 400
    if not payload["agreedTerms"] or not payload["agreedPrivacy"]:
        return jsonify({"message": "이용약관과 개인정보 수집·이용에 동의해 주세요."}), 400

    try:
        r = requests.post(
            BASE_URL + "/auth/register",
            json=payload,
            headers={"Accept": "application/json"},
            timeout=12,
        )
        data = r.json()
        if r.status_code not in (200, 201) or not data.get("token"):
            return jsonify(data), r.status_code
        user = data.get("user") or {}
        apt = user.get("currentApartmentCode") or user.get("apartmentCode") or payload["apartmentCode"]
        _write_session({"token": data["token"], "apartmentCode": apt})
        return jsonify(
            {
                "loggedIn": True,
                "user": user,
                "freeBoardBeforeApproval": data.get("freeBoardBeforeApproval"),
            }
        )
    except requests.RequestException as exc:
        return jsonify({"message": f"가입 연결 실패: {exc}"}), 502


def _bearer_token() -> str:
    raw = request.headers.get("Authorization") or ""
    if raw.lower().startswith("bearer "):
        return raw[7:].strip()
    return ""


def _save_session_token(token: str, apartment_code: str = ""):
    # 상류 GET /auth/me 로 토큰을 먼저 확인한 뒤에만 세션에 저장한다(틀린 토큰은 아무것도 쓰지 않는다).
    try:
        r = requests.get(
            BASE_URL + "/auth/me",
            headers={"Accept": "application/json", "Authorization": f"Bearer {token}"},
            timeout=8,
        )
    except requests.RequestException as exc:
        return 502, {"ok": False, "code": "SESSION_VERIFY_UNAVAILABLE", "message": f"서버 연결 실패: {exc}"}
    if r.status_code == 401:
        return 401, {"ok": False, "code": "SESSION_TOKEN_INVALID", "message": "토큰이 올바르지 않거나 만료됐어요. 다시 로그인해 주세요."}
    if r.status_code != 200:
        return (502 if r.status_code >= 500 else r.status_code), {
            "ok": False,
            "code": "SESSION_VERIFY_FAILED",
            "message": f"토큰을 확인하지 못했어요. (HTTP {r.status_code})",
        }
    try:
        data = r.json()
    except Exception:
        data = {}
    user = data.get("user") if isinstance(data, dict) and isinstance(data.get("user"), dict) else {}
    apt = (
        apartment_code
        or (user.get("currentApartmentCode") if isinstance(user.get("currentApartmentCode"), str) else "")
        or (user.get("apartmentCode") if isinstance(user.get("apartmentCode"), str) else "")
        or ""
    ).strip()
    if not _write_session({"token": token, "apartmentCode": apt}):
        return 500, {"ok": False, "code": "SESSION_WRITE_FAILED", "message": "세션 파일을 저장하지 못했어요."}
    return 200, {"ok": True, "loggedIn": True, "user": user, "apartmentCode": apt}


@app.post("/api/session")
def save_session():
    # 피클이 대신 가입(POST /api/auth/register)한 뒤 받은 토큰을 미니앱 세션(session.json)에 기록한다.
    # 페이지에는 토큰을 보내지 않고 피클이 `mini-app call <id> POST api/session --data ...` 로 부른다.
    # 응답·로그에 토큰을 싣지 않으며 Cache-Control: no-store 로 돌려준다.
    body = request.get_json(silent=True)
    if body is None:
        # 본문 없이 Authorization 헤더만으로도 부를 수 있다. 다만 비어 있지 않은 본문이 JSON 이 아니면 400.
        body = {} if not (request.get_data(as_text=True) or "").strip() else None
    if not isinstance(body, dict):
        return _pickle_login_reply({"ok": False, "code": "INVALID_BODY", "message": "JSON 본문이 필요합니다."}, 400)
    token = _clean_text(body.get("token")) or _bearer_token()
    if not token or len(token) > 4096:
        return _pickle_login_reply({"ok": False, "code": "INVALID_TOKEN", "message": "저장할 토큰이 필요합니다."}, 400)
    apartment_code = _clean_text(body.get("apartmentCode"))
    status, payload = _save_session_token(token, apartment_code)
    return _pickle_login_reply(payload, status)


@app.post("/api/login")
def login():
    body = request.get_json(silent=True) or {}
    email = (body.get("email") or "").strip()
    password = body.get("password") or ""
    if not email or not password:
        return jsonify({"message": "이메일과 비밀번호를 입력해 주세요."}), 400

    try:
        r = requests.post(
            BASE_URL + "/auth/login",
            json={"email": email, "password": password},
            headers={"Accept": "application/json"},
            timeout=8,
        )
        data = r.json()
        if r.status_code != 200 or not data.get("token"):
            return jsonify(data), r.status_code
        user = data.get("user") or {}
        apt = user.get("currentApartmentCode") or user.get("apartmentCode") or ""
        _write_session({"token": data["token"], "apartmentCode": apt})
        return jsonify({"loggedIn": True, "user": user})
    except requests.RequestException as exc:
        return jsonify({"message": f"로그인 연결 실패: {exc}"}), 502


def _pickle_login_reply(payload, status_code: int = 200):
    # 1회용 코드·토큰 응답은 브라우저·중간 캐시에 남지 않도록 no-store 로 돌려준다.
    resp = jsonify(payload)
    resp.status_code = status_code
    resp.headers["Cache-Control"] = "no-store"
    return resp


def _clean_text(value) -> str:
    return value.strip() if isinstance(value, str) else ""


@app.post("/api/pickle-login/request")
def pickle_login_request():
    # 1회용 코드 발급 — 코드 원문은 응답에 한 번만 싣고 서버·세션 파일·로그에 저장하지 않는다.
    body = request.get_json(silent=True) or {}
    label = _clean_text(body.get("label"))[:60] or "피클 미니앱"
    try:
        r = requests.post(
            BASE_URL + "/auth/pickle-login/request",
            json={"label": label},
            headers={"Accept": "application/json"},
            timeout=8,
        )
        try:
            data = r.json()
        except Exception:
            data = {"message": r.text[:300] or f"HTTP {r.status_code}"}
    except requests.RequestException as exc:
        return _pickle_login_reply(
            {"ok": False, "code": "PICKLE_LOGIN_UNAVAILABLE", "message": f"서버 연결 실패: {exc}"}, 502
        )
    return _pickle_login_reply(data if isinstance(data, dict) else {"message": "로그인 코드를 받지 못했습니다."}, r.status_code)


@app.get("/api/pickle-login/status")
def pickle_login_status():
    # 승인 대기 상태 확인(폴링) — 계정·코드 정보는 싣지 않고 그대로 중계한다.
    request_id = _clean_text(request.args.get("requestId"))
    if not request_id:
        return _pickle_login_reply(
            {"ok": False, "code": "INVALID_QUERY", "message": "requestId 가 필요합니다."}, 400
        )
    try:
        r = requests.get(
            BASE_URL + "/auth/pickle-login/status",
            params={"requestId": request_id},
            headers={"Accept": "application/json"},
            timeout=8,
        )
        try:
            data = r.json()
        except Exception:
            data = {"message": r.text[:300] or f"HTTP {r.status_code}"}
    except requests.RequestException as exc:
        return _pickle_login_reply(
            {"ok": False, "code": "PICKLE_LOGIN_UNAVAILABLE", "message": f"서버 연결 실패: {exc}"}, 502
        )
    return _pickle_login_reply(data if isinstance(data, dict) else {"message": "상태를 확인하지 못했습니다."}, r.status_code)


@app.post("/api/pickle-login/verify")
def pickle_login_verify():
    # 승인된 1회용 코드를 1번만 검증한다 — 성공하면 JWT 를 서버 쪽 session.json 에만 저장하고
    # 브라우저에는 로그인 결과(loggedIn·user)만 돌려준다(토큰·코드를 응답·로그에 남기지 않는다).
    body = request.get_json(silent=True) or {}
    code = _clean_text(body.get("code"))
    request_id = _clean_text(body.get("requestId"))
    if not code:
        return _pickle_login_reply(
            {"ok": False, "code": "INVALID_CODE", "message": "화면에 뜬 1회용 코드를 확인해 주세요."}, 400
        )
    upstream_body = {"code": code}
    if request_id:
        upstream_body["requestId"] = request_id
    try:
        r = requests.post(
            BASE_URL + "/auth/pickle-login/verify",
            json=upstream_body,
            headers={"Accept": "application/json"},
            timeout=8,
        )
        try:
            data = r.json()
        except Exception:
            data = {"message": r.text[:300] or f"HTTP {r.status_code}"}
    except requests.RequestException as exc:
        return _pickle_login_reply(
            {"ok": False, "code": "PICKLE_LOGIN_UNAVAILABLE", "message": f"서버 연결 실패: {exc}"}, 502
        )
    if not isinstance(data, dict):
        data = {"message": "로그인하지 못했습니다."}
    if r.status_code != 200 or not data.get("token"):
        # 실패 응답은 그대로 넘기되 token 이 실려 있으면 뺀다.
        safe = {key: value for key, value in data.items() if key != "token"}
        return _pickle_login_reply(safe, r.status_code)
    user = data.get("user") or {}
    apt = str(
        user.get("currentApartmentCode")
        or user.get("apartmentCode")
        or request.headers.get("X-Apartment-Code")
        or body.get("apartmentCode")
        or ""
    ).strip()
    _write_session({"token": data["token"], "apartmentCode": apt})
    return _pickle_login_reply({"loggedIn": True, "user": user}, 200)


@app.post("/api/logout")
def logout():
    sess = _read_session()
    token = _session_token(sess)
    if token:
        try:
            requests.post(
                BASE_URL + "/auth/logout",
                headers={"Authorization": f"Bearer {token}"},
                timeout=4,
            )
        except Exception:
            pass
    _clear_session()
    return jsonify({"ok": True})


@app.post("/api/apartment")
def set_apartment():
    body = request.get_json(silent=True) or {}
    code = _clean_apt(body.get("apartmentCode")) if isinstance(body, dict) else ""
    sess = _read_session()
    if not _session_token(sess):
        return jsonify({"message": "로그인이 필요합니다."}), 401
    sess["apartmentCode"] = code
    _write_session(sess)
    return jsonify({"ok": True, "apartmentCode": code})


@app.get("/api/summary")
def summary():
    return _proxy("GET", "/miniapp/summary")


@app.get("/api/dashboard")
def dashboard():
    return _proxy("GET", "/dashboard/summary")


@app.get("/api/unread")
def unread():
    return _proxy("GET", "/community/unread-count")


@app.get("/api/community")
def community():
    params = {
        "category": request.args.get("category", ""),
        "keyword": request.args.get("keyword", ""),
        "limit": request.args.get("limit", "20"),
    }
    return _proxy("GET", "/community/posts", params=params)


@app.get("/api/board/<slug>")
def board(slug):
    params = {
        "keyword": request.args.get("keyword", ""),
        "limit": request.args.get("limit", "20"),
    }
    return _proxy("GET", f"/boards/{slug}", params=params)


@app.get("/api/post/<post_id>")
def post_get(post_id):
    return _proxy("GET", f"/community/posts/{post_id}")


@app.post("/api/post/<post_id>/reaction")
def post_reaction(post_id):
    return _proxy("POST", f"/community/posts/{post_id}/reaction", json_body=request.get_json(silent=True) or {})


@app.get("/api/votes")
def votes():
    return _proxy("GET", "/votes")


@app.get("/api/documents")
def documents():
    params = {
        "box": request.args.get("box", ""),
        "query": request.args.get("query", ""),
    }
    return _proxy("GET", "/documents", params=params)


@app.post("/api/documents/ask")
def documents_ask():
    body = request.get_json(silent=True) or {}
    question = (body.get("question") or "").strip()
    if len(question) < 2:
        return jsonify({"message": "질문을 2자 이상 입력해 주세요."}), 400
    return _proxy("POST", "/documents/ask", json_body={"question": question})


@app.get("/api/history")
def history():
    params = {
        "kind": request.args.get("kind", ""),
        "limit": request.args.get("limit", "40"),
    }
    return _proxy("GET", "/history", params=params)


@app.get("/api/me")
def me():
    return _proxy("GET", "/auth/me")


@app.get("/api/apt-logo")
def apt_logo():
    sess = _read_session()
    token = _session_token(sess)
    apt = (
        _clean_apt(request.headers.get("X-Apartment-Code"))
        or _clean_apt(request.args.get("apt"))
        or _clean_apt(sess.get("apartmentCode"))
        or _read_state_apt()
        or ""
    )

    origin = ORIGIN
    passed_path = (request.args.get("path") or "").strip()
    logo_path = passed_path or "/api/apartments/default-logo"

    if not passed_path and apt:
        headers = {"Accept": "application/json", "X-Apartment-Code": apt}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            r = requests.get(f"{BASE_URL}/apartments/{apt}/profile", headers=headers, timeout=6)
            if r.ok:
                prof = r.json()
                eff = prof.get("effectiveLogoUrl") or prof.get("logoUrl")
                if eff:
                    logo_path = eff
        except Exception:
            pass

    target = _safe_logo_target(logo_path)
    try:
        img = requests.get(target, headers={"Authorization": f"Bearer {token}"} if token else {}, timeout=8)
        if img.ok and img.content:
            ct = img.headers.get("Content-Type", "image/png").split(";")[0]
            return Response(img.content, status=200, mimetype=ct, headers={"Cache-Control": "public, max-age=3600"})
    except Exception:
        pass

    try:
        dimg = requests.get(f"{origin}/api/apartments/default-logo", timeout=6)
        if dimg.ok and dimg.content:
            ct = dimg.headers.get("Content-Type", "image/png").split(";")[0]
            return Response(dimg.content, status=200, mimetype=ct, headers={"Cache-Control": "public, max-age=600"})
    except Exception:
        pass

    fallback = Path(__file__).parent / "logo.png"
    if fallback.exists():
        return Response(fallback.read_bytes(), status=200, mimetype="image/png")
    return Response(b"", status=404)
