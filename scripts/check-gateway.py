"""Smoke-check the real static gateway and its same-origin API upstream."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url")
    parser.add_argument("--host", default="localhost")
    parser.add_argument("--wasm-path", required=True)
    args = parser.parse_args()
    opener = build_opener(ProxyHandler({}), NoRedirect())

    def request(path: str, *, data: bytes | None = None, **headers: str):
        req = Request(
            args.base_url.rstrip("/") + path, data=data, headers={"Host": args.host, **headers}
        )
        try:
            response = opener.open(req, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read()

    for path in ("/", "/index.html", "/workspace/example/item/example/metadata"):
        status, headers, body = request(path, Accept="text/html")
        assert status == 200, (path, status)
        assert headers["Cache-Control"] == "no-cache"
        assert headers["X-Frame-Options"] == "DENY"
        assert headers["X-Content-Type-Options"] == "nosniff"
        html = body.decode()
        assert "Quirebase research library" in html
        policy = headers["Content-Security-Policy"]
        assert "frame-ancestors 'none'" in policy
        for attributes, script in re.findall(r"<script\b([^>]*)>(.*?)</script>", html, re.DOTALL):
            if "src=" not in attributes:
                digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
                assert f"'sha256-{digest}'" in policy

    for path in ("/_app/immutable/missing.js", "/missing.wasm"):
        status, headers, _body = request(path, Accept="text/html")
        assert status == 404, (path, status)
        assert "immutable" not in headers.get("Cache-Control", "")

    status, headers, body = request(args.wasm_path, Range="bytes=0-3")
    assert status == 206
    assert headers["Content-Type"] == "application/wasm"
    assert headers["Cache-Control"] == "public, max-age=31536000, immutable"
    assert body == b"\x00asm"

    for path, expected_status, expected_code in (
        ("/api/v1/account", 401, "authentication_required"),
        ("/api/missing", 404, "not_found"),
    ):
        status, headers, body = request(path, Accept="text/html")
        assert status == expected_status, (path, status, body[:300])
        assert headers["Content-Type"].startswith("application/json")
        assert json.loads(body)["code"] == expected_code

    status, headers, body = request("/api/v1/session")
    assert status == 200
    assert json.loads(body)["authenticated"] is False
    assert headers["Cache-Control"] == "private, no-store"
    assert "Content-Security-Policy" not in headers

    status, _headers, body = request("/healthz")
    assert status == 200
    assert json.loads(body)["status"] == "ok"
    status, _headers, body = request("/openapi.json")
    assert status == 200
    assert "paths" in json.loads(body)
    status, headers, _body = request("/docs", Accept="text/html")
    assert status == 200
    assert "cdn.jsdelivr.net" in headers["Content-Security-Policy"]
    assert "wasm-unsafe-eval" not in headers["Content-Security-Policy"]
    status, headers, body = request(
        "/mcp/",
        data=b'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}',
        **{"Content-Type": "application/json", "Accept": "application/json, text/event-stream"},
    )
    assert status == 401, (status, body[:300])
    assert "WWW-Authenticate" in headers
    status, headers, _body = request("/mcp", **{"X-Forwarded-Proto": "https"})
    assert status == 307
    assert headers["Location"] == f"https://{args.host}/mcp/"
    print("Gateway HTML, CSP, cache, WASM Range, API, docs and MCP checks passed")


if __name__ == "__main__":
    main()
