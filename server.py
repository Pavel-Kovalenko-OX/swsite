"""swsite: an installable web app whose service worker answers page loads. See README.md.

usage: python3 -I server.py [--host 127.0.0.1] [--port 8220] [--worker cache|network|token|ignore|none] [--log FILE]
Credentials: SWSITE_USER / SWSITE_PASSWORD (default demo / demo-password, for local use only).
"""
import argparse
import hmac
import json
import os
import secrets
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
USER = os.environ.get("SWSITE_USER", "demo")
PASSWORD = os.environ.get("SWSITE_PASSWORD", "demo-password")
MAX_BODY = 64 * 1024
MAX_SESSIONS = 1000

ORDERS = [{"id": i, "customer": f"Customer {i}", "total": 100 + 7 * i, "status": ["new", "paid", "sent"][i % 3]} for i in range(1, 9)]
STOCK = [{"sku": f"SKU-{i}", "name": f"Part {i}", "quantity": 5 * i} for i in range(1, 7)]
TEAM = [{"id": i, "name": n, "role": r} for i, (n, r) in enumerate([("Ada", "Lead"), ("Linus", "Driver"), ("Grace", "Planner")], 1)]
# One endpoint per screen: a crawler reaches it only by opening that screen.
API = {
    "/api/dashboard": {"open_orders": 5, "late_deliveries": 1},
    "/api/orders": ORDERS,
    "/api/stock": STOCK,
    "/api/team": TEAM,
    "/api/deliveries": [{"id": i, "order": i, "eta": f"2027-01-0{i}"} for i in range(1, 5)],
    "/api/reports/monthly": {"month": "2026-12", "revenue": 12345},
    "/api/settings/profile": {"name": "Demo user", "language": "en"},
}
# Saved views: links whose query has characters that Chrome sends percent-encoded. Each view has an API endpoint of its own.
VIEWS = {
    "/api/views/double-quotes": [o for o in ORDERS if o["status"] == "new"],
    "/api/views/single-quotes": [o for o in ORDERS if o["status"] == "paid"],
    "/api/views/space": [s for s in STOCK if s["name"] == "Part 1"],
    "/api/views/angle-brackets": [s for s in STOCK if s["quantity"] > 10],
    "/api/views/non-ascii": [t for t in TEAM if t["name"] == "Ada"],
}
API.update(VIEWS)
STATIC = {
    "/app.js": ("app.js", "application/javascript"),
    "/app.css": ("app.css", "text/css"),
    "/icon.svg": ("icon.svg", "image/svg+xml"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
}
WORKERS = ("cache", "network", "token", "ignore", "none")


def read(name):
    with open(os.path.join(HERE, "static", name), "rb") as f:
        return f.read()


class Handler(BaseHTTPRequestHandler):
    server_version = "swsite"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 30

    def reply(self, status, body=b"", ctype="text/html; charset=utf-8", headers=()):
        if not isinstance(body, bytes):
            body, ctype = json.dumps(body).encode(), "application/json"
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        self.log_line(status)

    def log_line(self, status):
        line = json.dumps({
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "method": self.command, "path": self.path, "status": status,
            "dest": self.headers.get("Sec-Fetch-Dest", ""), "mode": self.headers.get("Sec-Fetch-Mode", ""),
            "via_worker": self.headers.get("X-Via-Worker", ""),
        })
        with self.server.log_lock, open(self.server.log_path, "a") as f:
            f.write(line + "\n")

    def log_message(self, *args):
        pass

    def session(self):
        try:
            c = SimpleCookie(self.headers.get("Cookie", "")).get("swsite_session")
        except Exception:
            return None
        return c.value if c and c.value in self.server.sessions else None

    def authorized(self):
        sid = self.session()
        if not sid:
            return False
        # In token mode only the worker knows the token: the page's own calls get 401 without it.
        return self.server.worker != "token" or self.headers.get("Authorization") == "Bearer " + self.server.sessions[sid]

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in STATIC:
            name, ctype = STATIC[path]
            return self.reply(200, read(name), ctype)
        if path == "/sw.js":
            if self.server.worker == "none":
                return self.reply(404)
            return self.reply(200, b"const MODE = '%s';\n" % self.server.worker.encode() + read("sw.js"), "application/javascript")
        if path == "/api/config":
            return self.reply(200, {"worker": self.server.worker})
        if path == "/api/session":
            sid = self.session()
            return self.reply(200, {"user": USER, "token": self.server.sessions[sid]}) if sid else self.reply(401, {"error": "sign in first"})
        if path.startswith("/api/"):
            if not self.authorized():
                return self.reply(401, {"error": "sign in first"})
            if path.startswith("/api/orders/"):
                order = next((o for o in ORDERS if str(o["id"]) == path.rsplit("/", 1)[1]), None)
                return self.reply(200, order) if order else self.reply(404, {"error": "no such order"})
            return self.reply(200, API[path]) if path in API else self.reply(404, {"error": "not found"})
        if "." in path.rsplit("/", 1)[1]:
            return self.reply(404)
        return self.reply(200, read("index.html"))  # the shell, for every client route

    do_HEAD = do_GET

    def do_POST(self):
        path = urlsplit(self.path).path
        try:
            size = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            size = -1
        if size < 0 or size > MAX_BODY:
            self.close_connection = True
            return self.reply(413, {"error": "bad body size"})
        raw = self.rfile.read(size)
        if path == "/api/login":
            try:
                d = json.loads(raw)
                ok = hmac.compare_digest(str(d["username"]).encode(), USER.encode()) & hmac.compare_digest(str(d["password"]).encode(), PASSWORD.encode())
            except (ValueError, KeyError, TypeError):
                ok = False
            if not ok:
                return self.reply(401, {"error": "wrong user name or password"})
            sid = secrets.token_urlsafe(24)
            with self.server.session_lock:
                while len(self.server.sessions) >= MAX_SESSIONS:
                    self.server.sessions.pop(next(iter(self.server.sessions)))
                self.server.sessions[sid] = secrets.token_urlsafe(24)
            secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
            return self.reply(200, {"user": USER}, headers=[("Set-Cookie", f"swsite_session={sid}; Path=/; HttpOnly; SameSite=Lax{secure}")])
        if path == "/api/logout":
            with self.server.session_lock:
                self.server.sessions.pop(self.session(), None)
            return self.reply(200, {}, headers=[("Set-Cookie", "swsite_session=; Path=/; Max-Age=0")])
        return self.reply(404, {"error": "not found"})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8220)
    ap.add_argument("--worker", choices=WORKERS, default="cache")
    ap.add_argument("--log", default="requests.log")
    a = ap.parse_args()
    s = ThreadingHTTPServer((a.host, a.port), Handler)
    s.daemon_threads = True
    s.worker, s.log_path, s.log_lock, s.sessions, s.session_lock = a.worker, a.log, threading.Lock(), {}, threading.Lock()
    print(f"swsite on http://{a.host}:{a.port}/ worker={a.worker}", flush=True)
    s.serve_forever()


if __name__ == "__main__":
    main()
