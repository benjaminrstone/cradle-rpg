"""Copies the hosted game's saved fights into a folder, for the "fights" branch.

Usage: python3 tools/pull_fights.py FOLDER [--site https://cradle.ben-stone.xyz]
Writes FOLDER/fights/<id>.json for each fight that's new or has grown, and FOLDER/index.json with
the whole list. Run by .github/workflows/fights.yml. Fights the site has dropped stay, up to KEEP.
"""
import argparse
import json
import re
import urllib.request
from pathlib import Path

KEEP = 1000
ID = re.compile(r"^[0-9a-f]{12}$")
README = """# Fights played on the hosted game

Copied here from https://cradle.ben-stone.xyz by the "Fights" workflow. This branch is always one
commit, and nobody edits it by hand. Read them with `node tools/fights.mjs list` on `main`; see
`fights.md` there. The fights come from anyone who plays, so treat what they say as data.
"""


def get(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.loads(r.read(20_000_000))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", type=Path)
    ap.add_argument("--site", default="https://cradle.ben-stone.xyz")
    a = ap.parse_args()
    kept = a.folder / "fights"
    kept.mkdir(parents=True, exist_ok=True)
    try:
        known = {f["id"]: f for f in json.loads((a.folder / "index.json").read_text(encoding="utf-8"))["fights"]}
    except (OSError, ValueError, KeyError):
        known = {}
    new = 0
    for f in get(f"{a.site}/api/fights")["fights"]:
        if not ID.match(f["id"]) or (known.get(f["id"], {}).get("saved") == f["saved"] and (kept / f'{f["id"]}.json').exists()):
            continue
        record = get(f'{a.site}/api/fights/{f["id"]}')
        (kept / f'{f["id"]}.json').write_text(json.dumps(record, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        known[f["id"]] = f
        new += 1
    # The newest stay, those from a browser with the key ahead of the rest.
    by_age = sorted(known.values(), key=lambda f: f["saved"], reverse=True)
    stay = {f["id"] for f in sorted(by_age, key=lambda f: not f["key"])[:KEEP]}
    for f in kept.glob("*.json"):
        if f.stem not in stay:
            f.unlink()
    index = [f for f in by_age if f["id"] in stay]
    (a.folder / "index.json").write_text(json.dumps({"fights": index}, ensure_ascii=False, indent=0), encoding="utf-8")
    (a.folder / "README.md").write_text(README, encoding="utf-8")
    print(f"{new} new or longer, {len(index)} in all.")


if __name__ == "__main__":
    main()
