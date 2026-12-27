"""Saved fights: what serve.py keeps when a fight is played, and reads back.

A record comes from the page (src/record.js) and holds the board at the start, every choice and
every roll, so tools/fights.mjs can replay it on the code it was played on. Each is one file,
fights/<id>.json, in its version's own data folder.

Anyone can send one, because most browsers don't have the sync key, and anyone can read them. So:
- a record has to have the right shape, and its text can't hold links or control characters;
- it's at most MAX_BYTES, strangers' fights are counted per hour, and only the newest are kept;
- the page makes up a secret id for each fight and only its hash is shown, so nobody can change a
  fight they find in the list;
- names typed in the builder are left out by the page, and no address or browser is written down.
A record with "key": true came from a browser that has the sync key. Anything else could be made up.
"""
import datetime
import hashlib
import json
import math
import re
import threading
import time
from pathlib import Path

MAX_BYTES = 100_000
MAX_VALUES = 40_000
MAX_DEPTH = 14
MAX_LIST = 500
MAX_TEXT = 500
KEEP = 200            # strangers' fights kept in each version
KEEP_KEYED = 1000     # and fights sent with the key
PER_HOUR = 60         # new fights from strangers, over all versions
# The first logs, from before records, are Markdown that only browsers with the key could save.
# Ones from before this day stay on the server.
OLD_LOGS_FROM = "2026-12-27"

SECRET = re.compile(r"^[a-z0-9-]{16,60}$")
ID = re.compile(r"^[0-9a-f]{12}$")
OLD = re.compile(r"^(\d{4}-\d\d-\d\d)-[a-z0-9-]*\.md$")
NAME = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$")
CODE = re.compile(r"^([0-9a-f]{40})?$")
FIELD = re.compile(r"^[A-Za-z0-9_:.-]{1,60}$")
METHODS = {"act", "react", "opportunity", "setDrawOffer"}
FIELDS = {"format", "id", "who", "parts", "time", "result", "fighters", "log", "settings"}

_lock = threading.Lock()
_recent = []          # when strangers' new fights arrived, within the last hour
_summaries = {}       # path -> (mtime, summary)


# ---------- checking ----------
def is_number(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and abs(x) < 1e9


def is_text(x, most=MAX_TEXT):
    return isinstance(x, str) and len(x) <= most and "://" not in x and x.isprintable()


def plain(value):
    """Whether this is ordinary data: sensible field names, short text, finite numbers."""
    left = MAX_VALUES
    todo = [(value, 0)]
    while todo:
        v, depth = todo.pop()
        left -= 1
        if left < 0 or depth > MAX_DEPTH:
            return False
        if isinstance(v, dict):
            if not all(FIELD.match(k) and not k.startswith("__") for k in v):
                return False
            todo += [(x, depth + 1) for x in v.values()]
        elif isinstance(v, list):
            todo += [(x, depth + 1) for x in v]
        elif not (v is None or isinstance(v, bool) or is_number(v) or is_text(v)):
            return False
    return True


def is_choice(c, who):
    return (isinstance(c, list) and 5 <= len(c) <= 7 and is_number(c[0]) and c[1] in (0, 1)
            and isinstance(c[2], int) and 0 <= c[2] < len(who) and isinstance(c[3], str) and c[3] in METHODS
            and all(x is None or isinstance(x, bool) or is_number(x) or is_text(x, 60) for x in c[4:]))


def is_part(p, who):
    return (isinstance(p, dict) and set(p) <= {"code", "from", "rolls", "choices", "at"}
            and isinstance(p.get("code"), str) and bool(CODE.match(p["code"])) and isinstance(p.get("from"), dict)
            and isinstance(p.get("rolls"), list) and all(is_number(r) and 0 <= r < 1 for r in p["rolls"])
            and isinstance(p.get("choices"), list) and all(is_choice(c, who) for c in p["choices"]))


def is_record(r):
    if not (isinstance(r, dict) and r.get("format") == 2 and set(r) <= FIELDS and plain(r)):
        return False
    who, parts, fighters, result = r.get("who"), r.get("parts"), r.get("fighters"), r.get("result")
    return (isinstance(r.get("id"), str) and bool(SECRET.match(r["id"]))
            and isinstance(who, list) and len(who) <= 20 and all(is_text(w, 80) for w in who)
            and isinstance(fighters, list) and len(fighters) == 2
            and all(isinstance(f, dict) and is_text(f.get("name"), 60) and is_text(f.get("path"), 60) for f in fighters)
            and is_number(r.get("time")) and (result is None or isinstance(result, dict))
            and isinstance(parts, list) and all(is_part(p, who) for p in parts)
            and ("log" not in r or (isinstance(r["log"], list) and all(is_text(x) for x in r["log"])))
            and bool(r.get("log") or choices(r)))


def choices(record):
    return sum(len(p["choices"]) for p in record.get("parts", []))


# ---------- saving ----------
def save(record, folder, version, keyed):
    """Keep a fight, or the longer record of one that was sent before. Returns the HTTP status."""
    if keyed and isinstance(record, dict) and "gameId" in record:
        record = from_old_page(record)
    if not is_record(record):
        return 400
    record = dict(record)
    shown = hashlib.sha256(record.pop("id").encode()).hexdigest()[:12]
    path = folder / f"{shown}.json"
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    with _lock:
        before = load(path)
        if before is None:
            if not keyed:
                hour_ago = time.monotonic() - 3600
                _recent[:] = [t for t in _recent if t > hour_ago]
                if len(_recent) >= PER_HOUR:
                    return 429
                _recent.append(time.monotonic())
        elif before.get("result") or choices(before) > choices(record):
            return 204  # what's here is already as complete
        out = {"id": shown, "version": version, "first": (before or {}).get("first", now), "saved": now,
               "key": keyed or bool((before or {}).get("key")), **record}
        folder.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        tmp.replace(path)
        if before is None:
            prune(folder)
    return 204


def from_old_page(sent):
    """A version that hasn't picked up src/record.js still sends a finished fight's log."""
    try:
        fighters = [{k: str(f.get(k)) for k in ("name", "path", "health", "spirit", "madra")} for f in sent["fighters"]]
        return {"format": 2, "id": f"from-an-old-page-{str(sent['gameId']).lower()}", "who": [], "parts": [],
                "time": sent.get("time"), "result": {"text": str(sent.get("result"))}, "fighters": fighters,
                "log": [str(line) for line in sent["log"]]}
    except (KeyError, TypeError, AttributeError):
        return None


def prune(folder):
    kept = {True: 0, False: 0}
    for s in sorted((summary(f) for f in folder.glob("*.json")), key=lambda s: s["saved"], reverse=True):
        kept[s["key"]] += 1
        if kept[s["key"]] > (KEEP_KEYED if s["key"] else KEEP):
            path = folder / f'{s["id"]}.json'
            path.unlink(missing_ok=True)
            _summaries.pop(path, None)


# ---------- reading ----------
def load(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def summary(path):
    """What the list says about a fight."""
    stamp = path.stat().st_mtime_ns
    if _summaries.get(path, (None,))[0] != stamp:
        r = load(path) or {}
        _summaries[path] = (stamp, {
            "id": path.stem, "version": r.get("version", ""), "first": r.get("first", ""), "saved": r.get("saved", ""),
            "key": bool(r.get("key")), "fighters": r.get("fighters", []), "result": r.get("result"), "time": r.get("time"),
            "who": r.get("who", []), "settings": r.get("settings", ""), "choices": choices(r), "code": r["parts"][-1]["code"] if r.get("parts") else "",
            "kind": "replay" if r.get("parts") else "log",
        })
    return _summaries[path][1]


def old_id(path):
    return hashlib.sha256(f"old:{path.parent.parent.name}:{path.name}".encode()).hexdigest()[:12]


def old_logs(folder):
    for f in sorted(folder.glob("*.md")):
        m = OLD.match(f.name)
        if m and m[1] >= OLD_LOGS_FROM:
            yield f


def folders(data):
    """Each version's saved fights, retired versions' too: (version, folder)."""
    yield "", data / "fights"
    if (data / "versions").is_dir():
        for d in sorted((data / "versions").iterdir()):
            if NAME.match(d.name):
                yield d.name, d / "fights"


def listing(data):
    """Every saved fight, the newest first."""
    out = []
    for version, folder in folders(data):
        for f in folder.glob("*.json"):
            try:
                out.append(summary(f))
            except OSError:
                pass  # just pruned
        for f in old_logs(folder):
            when = datetime.datetime.fromtimestamp(f.stat().st_mtime, datetime.timezone.utc)
            out.append({"id": old_id(f), "version": version, "saved": when.isoformat(timespec="seconds").replace("+00:00", "Z"),
                        "key": True, "kind": "old log", "title": f.stem})
    return sorted(out, key=lambda s: s["saved"], reverse=True)[:MAX_LIST]


def read(data, wanted):
    """One fight as JSON, or None."""
    if not ID.match(wanted):
        return None
    for version, folder in folders(data):
        path = folder / f"{wanted}.json"
        if path.is_file():
            return path.read_bytes()
        for f in old_logs(folder):
            if old_id(f) == wanted:
                return json.dumps({"id": wanted, "version": version, "key": True, "kind": "old log", "title": f.stem,
                                   "text": f.read_text(encoding="utf-8")}).encode()
    return None
