"""Servidor HTTP/HTTPS local da aplicação NEXO (Desktop + PWA Mobile)."""

from __future__ import annotations

import mimetypes
import os
import ssl
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from backend import api, db

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
MAX_API_BODY_BYTES = 10 * 1024 * 1024

mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/manifest+json; charset=utf-8", ".webmanifest")


class NexoHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    db_path: Path = db.DEFAULT_DB_PATH
    remote_mode: bool = False
    server_ssl: bool = False

    def log_message(self, format: str, *args: object) -> None:
        sys.stdout.write(f"[HTTP] {self.address_string()} - {format % args}\n")

    def _is_https_request(self) -> bool:
        proto = (self.headers.get("X-Forwarded-Proto") or "").strip().lower()
        return self.server_ssl or proto == "https"

    def _send_response_bytes(self, status: int, headers: dict[str, str], body: bytes) -> None:
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _handle_api(self, method: str) -> None:
        raw_len = self.headers.get("Content-Length", "0") or "0"
        try:
            length = int(raw_len)
        except ValueError:
            self._send_response_bytes(400, {"Content-Type": "application/json"}, b'{"error":"Invalid Content-Length"}')
            return
        if length < 0:
            self._send_response_bytes(400, {"Content-Type": "application/json"}, b'{"error":"Invalid Content-Length"}')
            return
        if length > MAX_API_BODY_BYTES:
            self._send_response_bytes(413, {"Content-Type": "application/json"}, b'{"error":"Payload too large"}')
            return
        body = self.rfile.read(length) if length > 0 else b""
        hdrs = {k: v for k, v in self.headers.items()}
        client_ip = self.client_address[0] if self.client_address else "127.0.0.1"
        status, headers, resp_bytes = api.dispatch(
            method,
            self.path,
            body,
            self.db_path,
            headers=hdrs,
            remote_mode=self.remote_mode,
            is_https=self._is_https_request(),
            client_ip=client_ip,
        )
        self._send_response_bytes(status, headers, resp_bytes)

    def _serve_static(self) -> None:
        parsed_path = urlparse(self.path).path
        rel = parsed_path.lstrip("/") or "index.html"
        target = (STATIC_DIR / rel).resolve()

        # Impede path traversal fora de static/
        static_root = STATIC_DIR.resolve()
        if not target.is_relative_to(static_root) or not target.is_file():
            target = STATIC_DIR / "index.html"

        if target.name == "manifest.json":
            mime = "application/manifest+json; charset=utf-8"
        else:
            mime, _ = mimetypes.guess_type(str(target))
            if not mime:
                mime = "application/octet-stream"
            if mime.startswith("text/") and "charset" not in mime:
                mime = f"{mime}; charset=utf-8"

        extra_headers: dict[str, str] = {"Content-Type": mime, "Cache-Control": "no-cache"}
        if target.name == "sw.js":
            extra_headers["Service-Worker-Allowed"] = "/"

        data = target.read_bytes()
        self._send_response_bytes(int(HTTPStatus.OK), extra_headers, data)

    def do_GET(self) -> None:
        if self.path.startswith("/api/"):
            self._handle_api("GET")
        else:
            self._serve_static()

    def do_HEAD(self) -> None:
        if self.path.startswith("/api/"):
            self._handle_api("GET")
        else:
            self._serve_static()

    def do_POST(self) -> None:
        if self.path.startswith("/api/"):
            self._handle_api("POST")
        else:
            self._send_response_bytes(405, {"Content-Type": "application/json"}, b'{"error":"Method not allowed"}')

    def do_PUT(self) -> None:
        if self.path.startswith("/api/"):
            self._handle_api("PUT")
        else:
            self._send_response_bytes(405, {"Content-Type": "application/json"}, b'{"error":"Method not allowed"}')

    def do_PATCH(self) -> None:
        if self.path.startswith("/api/"):
            self._handle_api("PATCH")
        else:
            self._send_response_bytes(405, {"Content-Type": "application/json"}, b'{"error":"Method not allowed"}')

    def do_DELETE(self) -> None:
        if self.path.startswith("/api/"):
            self._handle_api("DELETE")
        else:
            self._send_response_bytes(405, {"Content-Type": "application/json"}, b'{"error":"Method not allowed"}')


def main() -> None:
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8080"))
    remote_mode = (host not in ("127.0.0.1", "localhost")) or (os.environ.get("REQUIRE_AUTH") == "1")
    cert_file = os.environ.get("SSL_CERTFILE", "").strip()
    key_file = os.environ.get("SSL_KEYFILE", "").strip()

    NexoHandler.remote_mode = remote_mode
    db.init_db(db.DEFAULT_DB_PATH, seed_demo=True)

    try:
        server = ThreadingHTTPServer((host, port), NexoHandler)
    except OSError as exc:
        print(f"Erro ao iniciar servidor em {host}:{port}: {exc}")
        print("Dica: defina outra porta com $env:PORT=8085; python app.py")
        sys.exit(1)

    scheme = "http"
    if cert_file and key_file:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(certfile=cert_file, keyfile=key_file)
        server.socket = ctx.wrap_socket(server.socket, server_side=True)
        NexoHandler.server_ssl = True
        scheme = "https"

    print("============================================================")
    print("  NEXO — Seu trabalho, mais conectado (Desktop + PWA Mobile)")
    print(f"  Endereço:            {scheme}://{host}:{port}")
    print(f"  Banco de dados:      {db.DEFAULT_DB_PATH}")
    print(f"  Autenticação obrig.: {'SIM (modo remoto/protegido)' if remote_mode else 'Opcional (modo local)'}")
    print("  Pressione Ctrl+C para encerrar.")
    print("============================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando servidor...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
