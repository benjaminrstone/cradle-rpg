"""The other playable versions of the game, served beside the main one at /v/<name>/.

Each version is a folder of plain files (index.html, styles.css, src/*.js, the design docs and
version.json) in the versions folder. deploy/publish_version.sh puts them there; this server only
reads them, so nothing in a version runs on the server. version.json holds the version's title and
one line on what it changes, both written on the version's own branch.

- /versions lists them all.
- version-chip.js goes into every page served, the main game's too. It shows which version is
  being played and, on a version, gives it its own saves in the browser.
"""
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NAME = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$")
COMMIT = re.compile(r"^[0-9a-f]{40}$")
HEAD = re.compile(r"<head[^>]*>", re.I)
MAIN_TITLE = "Main game"
MAIN_SUMMARY = "Ideas land here once they have proved themselves in a version."


def find(folder, name):
    """The folder of a published version, or None."""
    root = folder / name
    return root if NAME.match(name) and (root / "index.html").is_file() else None


def about(root, name):
    """What a version says about itself. A missing or broken version.json still leaves it playable."""
    try:
        data = json.loads((root / "version.json").read_text(encoding="utf-8"))
        data = data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        data = {}
    return {
        "name": name,
        "title": str(data.get("title") or name),
        "summary": str(data.get("summary") or ""),
        "updated": str(data.get("updated") or ""),
    }


def published(folder):
    """Every published version, the most recently updated first."""
    names = sorted(p.name for p in folder.iterdir()) if folder.is_dir() else []
    found = [about(folder / n, n) for n in names if find(folder, n)]
    return sorted(found, key=lambda v: v["updated"], reverse=True)


def commit(root):
    """The commit a copy of the game was built from, or "" (a copy that wasn't deployed). The
    deploy of the main game writes release.json; a version's is in its version.json."""
    for f in ("release.json", "version.json"):
        try:
            code = json.loads((root / f).read_text(encoding="utf-8"))["commit"]
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if isinstance(code, str) and COMMIT.match(code):
            return code
    return ""


def with_chip(page, name="", title=MAIN_TITLE, code=""):
    """The game's page with the chip script first, before any of the game's own scripts. The
    commit goes with it, so a fight's record can say which code it was played on."""
    tag = (f'<script src="/version-chip.js" data-name="{html.escape(name)}" data-title="{html.escape(title)}"'
           f' data-code="{html.escape(code)}"></script>')
    m = HEAD.search(page)
    at = m.end() if m else 0
    return page[:at] + tag + page[at:]


def shell(title, body):
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <style>
    body {{ margin: 0 auto; max-width: 640px; padding: 20px 16px 40px; background: #0f1115; color: #e6e8ec;
      font: 16px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }}
    h1 {{ font-size: 22px; margin: 0 0 6px; }}
    p {{ margin: 0; }}
    .muted {{ color: #8b93a3; font-size: 14px; }}
    a.version {{ display: block; margin-top: 12px; padding: 14px 16px; background: #171a21; border: 1px solid #2a2f3a;
      border-radius: 10px; color: inherit; text-decoration: none; }}
    a.version:hover, a.version:focus {{ border-color: #6b7385; }}
    a.version b {{ display: block; font-size: 17px; margin-bottom: 2px; }}
    a.version .muted {{ margin-top: 6px; }}
    a.main {{ border-color: #4fc3c8; }}
  </style>
</head>
<body>
{body}
</body>
</html>
"""


def list_page(folder):
    cards = [f'<a class="version main" href="/"><b>{MAIN_TITLE}</b><p>{MAIN_SUMMARY}</p></a>']
    for v in published(folder):
        when = f'<p class="muted">Updated {html.escape(v["updated"][:10])}</p>' if v["updated"] else ""
        cards.append(f'<a class="version" href="/v/{v["name"]}/"><b>{html.escape(v["title"])}</b>'
                     f'<p>{html.escape(v["summary"])}</p>{when}</a>')
    if len(cards) == 1:
        cards.append('<p class="muted" style="margin-top: 16px">No other versions right now.</p>')
    intro = '<h1>Cradle Duel versions</h1>\n<p class="muted">Each one keeps its own fights, builds and Paths.</p>'
    return shell("Cradle Duel versions", intro + "\n" + "\n".join(cards))


def missing_page():
    return shell("Version not found", '<h1>This version isn\'t here any more</h1>\n'
                 '<p class="muted">It was retired, or the address is wrong.</p>\n'
                 f'<a class="version main" href="/"><b>{MAIN_TITLE}</b></a>\n'
                 '<a class="version" href="/versions"><b>All versions</b></a>')
