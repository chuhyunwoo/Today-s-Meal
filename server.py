import gzip
import io
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen


HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8080"))
ROOT = Path(__file__).resolve().parent
USER_AGENT = "AI-SmartMeal/1.0 (local restaurant search)"
OVERPASS_ENDPOINTS = (
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
)
OVERPASS_CACHE_TTL = 300
OVERPASS_CACHE_LIMIT = 8
NOMINATIM_LOCK = threading.Lock()
LAST_NOMINATIM_REQUEST = 0.0
OVERPASS_CACHE = {}
OVERPASS_CACHE_LOCK = threading.Lock()
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/mobile-preview.html": ("mobile-preview.html", "text/html; charset=utf-8"),
    "/ranking.html": ("ranking.html", "text/html; charset=utf-8"),
    "/diary.html": ("diary.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/ranking.js": ("ranking.js", "text/javascript; charset=utf-8"),
    "/diary.js": ("diary.js", "text/javascript; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/assets/food/warm-soup.jpg": ("assets/food/warm-soup.jpg", "image/jpeg"),
    "/assets/food/fresh-salad.jpg": ("assets/food/fresh-salad.jpg", "image/jpeg"),
    "/assets/food/balanced-meal.jpg": ("assets/food/balanced-meal.jpg", "image/jpeg"),
    "/assets/brand/meal-icon.png": ("assets/brand/meal-icon.png", "image/png"),
}


def json_bytes(data):
    return json.dumps(data, ensure_ascii=False).encode("utf-8")


def read_json_response(request, timeout=15):
    with urlopen(request, timeout=timeout) as response:
        body = response.read(8 * 1024 * 1024 + 1)
        if len(body) > 8 * 1024 * 1024:
            raise ValueError("검색 결과가 너무 커요.")
        if response.headers.get("Content-Encoding", "").lower() == "gzip":
            try:
                with gzip.GzipFile(fileobj=io.BytesIO(body)) as compressed:
                    body = compressed.read(8 * 1024 * 1024 + 1)
            except (OSError, EOFError) as error:
                raise ValueError("압축된 검색 결과 형식이 올바르지 않아요.") from error
            if len(body) > 8 * 1024 * 1024:
                raise ValueError("검색 결과가 너무 커요.")
        return json.loads(body.decode("utf-8"))


def nominatim_request(url):
    global LAST_NOMINATIM_REQUEST
    with NOMINATIM_LOCK:
        delay = 1.0 - (time.monotonic() - LAST_NOMINATIM_REQUEST)
        if delay > 0:
            time.sleep(delay)
        LAST_NOMINATIM_REQUEST = time.monotonic()
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    return read_json_response(request)


class AppHandler(BaseHTTPRequestHandler):
    server_version = "AI-SmartMeal/1.0"

    def log_message(self, format_string, *args):
        print("%s - %s" % (self.address_string(), format_string % args))

    def send_json(self, status, data):
        body = json_bytes(data)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)
        if parsed.path == "/healthz":
            self.send_json(200, {"status": "ok"})
            return
        if parsed.path == "/api/naver/local":
            self.search_naver(params)
            return
        if parsed.path == "/api/geocode/search":
            self.search_location(params)
            return
        if parsed.path == "/api/geocode/reverse":
            self.reverse_location(params)
            return
        if parsed.path in STATIC_FILES:
            self.serve_static(parsed.path)
            return
        self.send_json(404, {"error": "요청한 주소를 찾을 수 없어요."})

    def do_POST(self):
        if urlparse(self.path).path != "/api/overpass":
            self.send_json(404, {"error": "요청한 주소를 찾을 수 없어요."})
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "요청 형식이 올바르지 않아요."})
            return
        if content_length < 1 or content_length > 20000:
            self.send_json(400, {"error": "주변 검색 요청 크기가 올바르지 않아요."})
            return

        payload = parse_qs(self.rfile.read(content_length).decode("utf-8", "replace"))
        query = payload.get("data", [""])[0].strip()
        if not query or len(query) > 10000:
            self.send_json(400, {"error": "주변 검색 요청이 비어 있거나 너무 길어요."})
            return
        self.search_overpass(query)

    def serve_static(self, route):
        filename, content_type = STATIC_FILES[route]
        try:
            body = (ROOT / filename).read_bytes()
        except OSError:
            self.send_json(500, {"error": "앱 파일을 읽지 못했어요."})
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def search_naver(self, params):
        client_id = os.environ.get("NAVER_CLIENT_ID", "").strip()
        client_secret = os.environ.get("NAVER_CLIENT_SECRET", "").strip()
        query = params.get("query", [""])[0].strip()
        if not query or len(query) > 100:
            self.send_json(400, {"error": "검색어를 1~100자로 입력해 주세요."})
            return
        if not client_id or not client_secret:
            self.send_json(200, {"configured": False, "items": []})
            return

        url = "https://openapi.naver.com/v1/search/local.json?" + urlencode(
            {"query": query, "display": "5", "start": "1", "sort": "random"}
        )
        request = Request(
            url,
            headers={
                "X-Naver-Client-Id": client_id,
                "X-Naver-Client-Secret": client_secret,
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
        )
        try:
            result = read_json_response(request, timeout=10)
        except HTTPError as error:
            messages = {
                401: "네이버 API 키 인증에 실패했어요. 환경 변수에 등록한 키를 확인해 주세요.",
                403: "네이버 API 사용 권한을 확인해 주세요.",
                429: "네이버 검색 요청 한도에 도달했어요. 잠시 후 다시 시도해 주세요.",
            }
            self.send_json(502 if error.code != 429 else 429, {
                "error": messages.get(error.code, "네이버 검색 서비스가 응답하지 않아요.")
            })
            return
        except (URLError, TimeoutError):
            self.send_json(504, {"error": "네이버 검색 응답 시간이 초과됐어요. 다시 시도해 주세요."})
            return
        except (ValueError, json.JSONDecodeError):
            self.send_json(502, {"error": "네이버 검색 결과 형식이 올바르지 않아요."})
            return

        if not isinstance(result, dict) or not isinstance(result.get("items"), list):
            self.send_json(502, {"error": "네이버 검색 결과 형식이 올바르지 않아요."})
            return
        items = []
        for item in result["items"][:5]:
            if not isinstance(item, dict):
                continue
            items.append({
                "name": str(item.get("title", "")).replace("<b>", "").replace("</b>", ""),
                "category": str(item.get("category", "")),
                "address": str(item.get("address", "")),
                "roadAddress": str(item.get("roadAddress", "")),
            })
        self.send_json(200, {"configured": True, "items": items})

    def search_location(self, params):
        query = params.get("query", [""])[0].strip()
        if len(query) < 2 or len(query) > 100:
            self.send_json(400, {"error": "검색할 지역명을 2~100자로 입력해 주세요."})
            return
        url = "https://nominatim.openstreetmap.org/search?" + urlencode({
            "q": query,
            "format": "jsonv2",
            "limit": "5",
            "accept-language": "ko",
        })
        try:
            result = nominatim_request(url)
        except HTTPError as error:
            self.send_json(502, {"error": "지역 검색 서비스가 HTTP %s 응답을 보냈어요." % error.code})
            return
        except (URLError, TimeoutError):
            self.send_json(504, {"error": "지역 검색 응답 시간이 초과됐어요. 잠시 후 다시 시도해 주세요."})
            return
        except (ValueError, json.JSONDecodeError):
            self.send_json(502, {"error": "지역 검색 결과를 읽을 수 없어요."})
            return
        if not isinstance(result, list):
            self.send_json(502, {"error": "지역 검색 결과 형식이 올바르지 않아요."})
            return
        self.send_json(200, result)

    def reverse_location(self, params):
        try:
            latitude = float(params.get("lat", [""])[0])
            longitude = float(params.get("lon", [""])[0])
        except ValueError:
            self.send_json(400, {"error": "현재 위치 좌표가 올바르지 않아요."})
            return
        if not -90 <= latitude <= 90 or not -180 <= longitude <= 180:
            self.send_json(400, {"error": "현재 위치 좌표가 올바르지 않아요."})
            return
        url = "https://nominatim.openstreetmap.org/reverse?" + urlencode({
            "lat": str(latitude),
            "lon": str(longitude),
            "format": "jsonv2",
            "zoom": "18",
            "accept-language": "ko",
        })
        try:
            result = nominatim_request(url)
        except HTTPError as error:
            self.send_json(502, {"error": "현재 위치의 동네 정보가 HTTP %s 응답으로 거절됐어요." % error.code})
            return
        except (URLError, TimeoutError):
            self.send_json(504, {"error": "현재 위치의 동네 정보 응답 시간이 초과됐어요."})
            return
        except (ValueError, json.JSONDecodeError):
            self.send_json(502, {"error": "현재 위치의 동네 정보를 읽을 수 없어요."})
            return
        if not isinstance(result, dict):
            self.send_json(502, {"error": "현재 위치의 동네 정보 형식이 올바르지 않아요."})
            return
        self.send_json(200, result)

    def search_overpass(self, query):
        now = time.monotonic()
        with OVERPASS_CACHE_LOCK:
            cached = OVERPASS_CACHE.get(query)
            if cached:
                created_at, result = cached
                if now - created_at < OVERPASS_CACHE_TTL:
                    self.send_json(200, result)
                    return
                OVERPASS_CACHE.pop(query, None)

        body = urlencode({"data": query}).encode("utf-8")
        last_error = None
        for index, endpoint in enumerate(OVERPASS_ENDPOINTS):
            request = Request(
                endpoint,
                data=body,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json",
                    "Accept-Encoding": "gzip",
                    "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
                },
            )
            try:
                timeout = 15 if index == 0 else 8
                result = read_json_response(request, timeout=timeout)
                if not isinstance(result, dict) or not isinstance(result.get("elements"), list):
                    raise ValueError("주변 검색 결과 형식이 올바르지 않아요.")
                with OVERPASS_CACHE_LOCK:
                    if len(OVERPASS_CACHE) >= OVERPASS_CACHE_LIMIT:
                        oldest_query = min(
                            OVERPASS_CACHE,
                            key=lambda cached_query: OVERPASS_CACHE[cached_query][0],
                        )
                        OVERPASS_CACHE.pop(oldest_query, None)
                    OVERPASS_CACHE[query] = (time.monotonic(), result)
                self.send_json(200, result)
                return
            except HTTPError as error:
                if error.code == 400:
                    self.send_json(400, {"error": "주변 검색 요청이 잘못됐어요."})
                    return
                last_error = "HTTP %s" % error.code
            except (URLError, TimeoutError):
                last_error = "응답 시간 초과"
            except (ValueError, json.JSONDecodeError):
                last_error = "잘못된 응답"

        self.send_json(503, {
            "error": "주변 음식점 검색 서버가 응답하지 않아요(%s). 검색 반경을 줄이거나 잠시 후 다시 시도해 주세요."
            % (last_error or "연결 실패")
        })


if __name__ == "__main__":
    if not 1 <= PORT <= 65535:
        raise SystemExit("PORT는 1~65535 사이여야 합니다.")
    server = ThreadingHTTPServer((HOST, PORT), AppHandler)
    print("오늘의 한 끼 서버 실행 중: http://%s:%s" % (HOST, PORT), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
