"""Server for Cradle Duel: the same file runs locally and on the hosted site.

- Serves the app (index.html, styles.css, src/*.js) with caching turned off, so edits show
  up on a normal reload. Nothing else in the folder is served.
- Serves the other versions of the game the same way, each at /v/<name>/ with its own copy of
  every /api address below, and lists them at /versions (see versions.py).
- GET /api/version: a stamp that changes whenever the app's code changes, so an open tab can
  tell it needs a reload.
- The Claude sync, used while "Claude plays" is set:
    POST /api/state  the app saves the game state     GET /api/state  Claude's scripts read it
    POST /api/move   Claude's scripts send a move      GET /api/move   the app picks it up
- Claude through the API (claude_player.py): when the app says Claude plays via the API, the
  server asks the Claude API for Claude's moves itself.
    GET /api/claude         whether it can play, and what it's doing
    POST /api/claude/retry  think again about the current decision
- Fights (fights.py), kept so they can be read and replayed later:
    POST /api/fight        the app saves a fight. Works without the sync key, within limits
    GET /api/fights        the main game's address only: every saved fight, in every version
    GET /api/fights/<id>   one of them

Settings (all optional; the defaults suit running it locally):
  port         first argument, or PORT (default 8123)
  CRADLE_DATA  where .duel/ and fights/ live (default: next to this file); a version's are in
               versions/<name>/ under it
  CRADLE_VERSIONS  the folder of published versions (default: versions/ next to this file)
  sync key     CRADLE_SYNC_KEY, or the file <CRADLE_DATA>/sync.key. When set, the sync and
               Claude endpoints need it in an X-Sync-Key header, so the public site can't
               read or drive anyone's game. Saved fights are public, and hold no names.
  Claude API   ANTHROPIC_API_KEY, or the file <CRADLE_DATA>/anthropic.key; see
               claude_player.py for the model and effort settings.
"""
import hmac
import http.server
import json
import os
import re
import sys
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import fights
import versions
from claude_player import AutoPlayer

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("CRADLE_DATA") or ROOT)
VERSIONS = Path(os.environ.get("CRADLE_VERSIONS") or ROOT / "versions")
MAX_BODY = 2_000_000
STATIC = re.compile(r"^/(index\.html|styles\.css|src/[A-Za-z0-9_-]+\.js)?$")
VERSION = re.compile(r"^/v/([a-z0-9-]+)(/.*)?$")
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8"}


def sync_key():
    key = os.environ.get("CRADLE_SYNC_KEY", "").strip()
    if not key:
        try:
            key = (DATA / "sync.key").read_text(encoding="utf-8").strip()
        except OSError:
            key = ""
    return key


class Site:
    """One playable copy of the game: its files, its Claude sync and its saved fights."""

    def __init__(self, root, data, name=""):
        self.root = root
        self.name = name
        self.duel = data / ".duel"
        self.fights = data / "fights"
        # The keys are shared; the design docs Claude reads are this copy's own.
        self.player = AutoPlayer(DATA, self.write_move, docs=root)

    def write_move(self, body):
        write_atomic(self.duel / "move.json", body)

    def file(self, path):
        """The file behind an address, or None. Links out of the folder don't count."""
        f = (self.root / (path.lstrip("/") or "index.html")).resolve()
        return f if STATIC.match(path) and f.is_file() and self.root.resolve() in f.parents else None

    def page(self, f):
        page = f.read_text(encoding="utf-8")
        if not self.name:
            return versions.with_chip(page, code=versions.commit(self.root))
        return versions.with_chip(page, self.name, versions.about(self.root, self.name)["title"], versions.commit(self.root))

    def code_version(self):
        files = [self.root / "index.html", self.root / "styles.css", *sorted((self.root / "src").glob("*.js"))]
        return str(max((f.stat().st_mtime_ns for f in files if f.exists()), default=0))


MAIN = Site(ROOT, DATA)
SITES = {}
SITES_LOCK = threading.Lock()


def version_site(name):
    """The site for a published version, or None. Versions come and go without a restart."""
    root = versions.find(VERSIONS, name)
    with SITES_LOCK:
        if root is None:
            SITES.pop(name, None)
            return None
        if name not in SITES:
            SITES[name] = Site(root, DATA / "versions" / name, name)
        return SITES[name]


def write_atomic(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(body)
    os.replace(tmp, path)


class Handler(http.server.BaseHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_empty(self, code):
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_body(self, body, kind, code=200):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, body):
        self.send_body(body, "application/json")

    def send_page(self, page, code=200):
        self.send_body(page.encode(), TYPES[".html"], code)

    def route(self):
        """Which site this request is for, and the address within it. (None, "") once answered."""
        path = urlparse(self.path).path
        m = VERSION.match(path)
        if not m:
            return MAIN, path
        site = version_site(m[1])
        if site is None:
            self.send_page(versions.missing_page(), 404)
            return None, ""
        if not m[2]:
            # The page's own addresses are relative, so it needs the slash.
            self.send_response(302)
            self.send_header("Location", f"/v/{m[1]}/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None, ""
        return site, m[2]

    def authorized(self):
        key = sync_key()
        return not key or hmac.compare_digest(self.headers.get("X-Sync-Key", ""), key)

    def do_GET(self):
        site, path = self.route()
        if site is None:
            return
        if path == "/api/version":
            self.send_json(json.dumps({"version": site.code_version()}).encode())
            return
        if path == "/api/claude":
            if not self.authorized():
                self.send_empty(401)
                return
            game = parse_qs(urlparse(self.path).query).get("game", [None])[0]
            self.send_json(json.dumps(site.player.status(game)).encode())
            return
        if path in ("/api/state", "/api/move"):
            if not self.authorized():
                self.send_empty(401)
                return
            f = site.duel / ("state.json" if path == "/api/state" else "move.json")
            if not f.exists():
                self.send_empty(204)
                return
            self.send_json(f.read_bytes())
            return
        if site is MAIN and path in ("/versions", "/versions/"):
            self.send_page(versions.list_page(VERSIONS))
            return
        if site is MAIN and path == "/version-chip.js":
            self.send_body((ROOT / "version-chip.js").read_bytes(), TYPES[".js"])
            return
        if site is MAIN and path == "/api/fights":
            self.send_json(json.dumps({"fights": fights.listing(DATA)}).encode())
            return
        if site is MAIN and path.startswith("/api/fights/"):
            body = fights.read(DATA, path.removeprefix("/api/fights/"))
            if body is None:
                self.send_empty(404)
            else:
                self.send_json(body)
            return
        f = site.file(path)
        if f is None:
            self.send_empty(404)
        elif f.suffix == ".html":
            self.send_page(site.page(f))
        else:
            self.send_body(f.read_bytes(), TYPES[f.suffix])

    do_HEAD = do_GET

    def do_POST(self):
        site, path = self.route()
        if site is None:
            return
        if path not in ("/api/state", "/api/move", "/api/fight", "/api/claude/retry"):
            self.send_empty(404)
            return
        if path == "/api/fight":
            self.save_fight(site)
            return
        if not self.authorized():
            self.send_empty(401)
            return
        if path == "/api/claude/retry":
            site.player.retry()
            self.send_empty(204)
            return
        body, data = self.read_json(MAX_BODY)
        if body is None:
            return
        write_atomic(site.duel / ("state.json" if path == "/api/state" else "move.json"), body)
        if path == "/api/state":
            site.player.on_state(data)
        self.send_empty(204)

    def read_json(self, most):
        """The request's body, raw and parsed. (None, None) once refused."""
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            length = 0
        if 0 < length <= most:
            body = self.rfile.read(length)
            try:
                return body, json.loads(body)
            except (ValueError, RecursionError):
                pass
        self.close_connection = True  # what's left of the body isn't read
        self.send_empty(400)
        return None, None

    def save_fight(self, site):
        # Anyone can save a fight, since most browsers don't have the key. With the key it's
        # marked as such, and isn't held to the limits on strangers' fights.
        keyed = bool(sync_key()) and self.authorized()
        _, data = self.read_json(fights.MAX_BYTES)
        if data is None:
            return
        self.send_empty(fights.save(data, site.fights, site.name, keyed))

    def log_message(self, fmt, *args):
        # Keep the console quiet about the app's frequent sync calls.
        if "/api/" in (self.path or ""):
            return
        super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8123))
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
