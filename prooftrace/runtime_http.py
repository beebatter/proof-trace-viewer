"""Small same-origin HTTP surface shared by the viewer and embedding applications."""
from __future__ import annotations

import re
import traceback
from urllib.parse import parse_qsl, urlsplit

from .protocol import encode, parse_json, require
from .runtime import Busy, RUN, Unavailable
from .server import MAX_WAIT_MS, PrefixConflict, PrefixPending

PREFIX = "/api/prooftrace/v1"
RESOURCE = re.compile(rf"/runs/({RUN.pattern})(/events|/cancel)?")


def _origin(handler):
    headers = handler.headers
    host = headers.get("Host")
    port = handler.server.server_port
    return (len(headers.get_all("Host", ())) == 1 and host in (f"127.0.0.1:{port}", f"localhost:{port}")
            and headers.get_all("Origin", ["http://" + host]) == ["http://" + host]
            and headers.get("Sec-Fetch-Site") in (None, "same-origin", "none"))


def _read(handler):
    headers = handler.headers
    require("Transfer-Encoding" not in headers and len(headers.get_all("Content-Length", [])) == 1
            and re.fullmatch("[0-9]{1,4}", headers["Content-Length"])
            and headers.get_content_type() == "application/json", "bad request")
    size = int(headers["Content-Length"])
    require(0 < size <= 1024, "bad request size")
    handler.connection.settimeout(4)
    data = handler.rfile.read(size)
    require(len(data) == size, "short request")
    body = parse_json(data.decode("utf-8"))
    require(type(body) is dict, "expected object")
    return body


def _page(query, tape):
    pairs = parse_qsl(query, keep_blank_values=True, strict_parsing=True, max_num_fields=3)
    q = dict(pairs)
    require(len(q) == len(pairs) and not q.keys() - {"from", "wait_ms", "prefix"}, "bad fields")
    cursor, wait = q.get("from", "0"), q.get("wait_ms", "0")
    require(re.fullmatch("[0-9]{1,16}", cursor) and re.fullmatch("[0-9]{1,4}", wait)
            and int(wait) <= MAX_WAIT_MS, "bad cursor")
    prefix = q.get("prefix")
    data, token = tape.read_page(int(cursor), int(wait), prefix)
    return data, token, prefix


def dispatch(handler, runtime):
    """Handle only our prefix. Return True when the request was consumed."""
    request = urlsplit(handler.path)
    if not (request.path == PREFIX or request.path.startswith(PREFIX+"/")):
        return False
    path = request.path[len(PREFIX):]
    match = RESOURCE.fullmatch(path)
    key, suffix = match.groups() if match else (None, None)

    def send(code, body, *, token=None, resume=None):
        mime = "application/x-ndjson" if token else "application/json"
        content = body if token else (encode(body)+"\n").encode()
        handler.send_response(code)
        handler.send_header("Content-Type", mime+"; charset=utf-8")
        handler.send_header("Content-Length", str(len(content)))
        handler.send_header("Cache-Control", "no-store")
        handler.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        handler.send_header("X-Content-Type-Options", "nosniff")
        handler.send_header("Cross-Origin-Resource-Policy", "same-origin")
        if token:
            handler.send_header("X-Proof-Trace", key)
            handler.send_header("X-Proof-Prefix", token)
            if resume:
                handler.send_header("X-Proof-Resume", resume)
        handler.end_headers()
        if handler.command != "HEAD":
            handler.wfile.write(content)
        return True

    try:
        if runtime is None:
            return send(404, {"error":"disabled"})
        if not _origin(handler) or request.netloc or request.scheme:
            return send(403, {"error":"origin"})
        if suffix != "/events" and request.query:
            return send(400, {"error":"unexpected_query"})
        if handler.command in ("GET", "HEAD"):
            if path == "":
                return send(200, runtime.capabilities())
            if path == "/runs":
                return send(200, {"runs":runtime.recent()})
            if key and suffix is None:
                return send(200, runtime.info(key))
            if key and suffix == "/events":
                with runtime.reader(key) as tape:
                    page, token, resume = _page(request.query, tape)
                return send(200, page, token=token, resume=resume)
        elif handler.command == "POST":
            handler.close_connection = True
            if handler.headers.get_all("X-ProofTrace-Token", ()) != [runtime.token]:
                return send(403, {"error":"token"})
            if path == "/runs":
                data = _read(handler)
                require(set(data) == {"engine","problem","input_sha256"}, "invalid keys")
                return send(202, runtime.start(**data))
            if key and suffix == "/cancel":
                require(not _read(handler), "unexpected arguments")
                runtime.cancel(key)
                return send(202, {"id":key, "requested":True})
        return send(404, {"error":"not_found"})
    except Busy:
        return send(409, {"error":"busy"})
    except (PrefixConflict, Unavailable):
        return send(409, {"error":"changed_or_incomplete"})
    except PrefixPending:
        return send(425, {"error":"prefix_pending"})
    except KeyError:
        return send(404, {"error":"not_found"})
    except (ValueError, TypeError, UnicodeError, TimeoutError, OverflowError):
        return send(400, {"error":"invalid_request"})
    except (BrokenPipeError, ConnectionResetError):
        return True
    except Exception:
        traceback.print_exc()
        return send(500, {"error":"local_failure"})
