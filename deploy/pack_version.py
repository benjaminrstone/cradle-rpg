"""Pack a version branch for the server: check it, then collect only the files a version may have.

The branch's files are treated as data. Nothing in them is run, links are refused, and anything
not listed here (serve.py, claude_player.py, workflows, tools) stays behind.

Usage: python3 deploy/pack_version.py BRANCH FOLDER OUT [--commit SHA] [--updated TIME] [--main FOLDER]
Writes OUT/version.tar.gz and prints "name=..." and "action=publish|retire" for the workflow.
Without FOLDER's files to pack (a deleted branch), pass "-" as FOLDER to get action=retire.
"""
import argparse
import io
import json
import re
import sys
import tarfile
from pathlib import Path

DOCS = ["seed.md", "battlefield.md", "stats.md", "techniques.md", "paths.md", "traits.md"]
NAME = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$")
SCRIPT = re.compile(r"^[A-Za-z0-9_-]+\.js$")
MAX_BYTES = 5_000_000


def stop(why):
    sys.exit(f"::error::{why}")


def read_about(folder):
    try:
        about = json.loads((folder / "version.json").read_text(encoding="utf-8"))
    except OSError:
        stop('The branch needs a version.json: {"title": "Short name", "summary": "One line on what it changes."}')
    except ValueError as e:
        stop(f"version.json isn't valid JSON: {e}")
    if not isinstance(about, dict):
        stop("version.json should be an object with a title and a summary.")
    return about


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("branch")
    ap.add_argument("folder")
    ap.add_argument("out", type=Path)
    ap.add_argument("--commit", default="")
    ap.add_argument("--updated", default="")
    ap.add_argument("--main", type=Path)
    a = ap.parse_args()

    name = a.branch.removeprefix("v/")
    if a.branch == name or not NAME.match(name):
        stop(f'"{a.branch}" can\'t be a version. Use v/ and then up to 30 lower-case letters, digits and hyphens.')
    print(f"name={name}")
    if a.folder == "-":
        print("action=retire")
        return
    folder = Path(a.folder)
    about = read_about(folder)
    if about.get("retired") is True:
        print("action=retire")
        return

    title, summary = (" ".join(str(about.get(k) or "").split()) for k in ("title", "summary"))
    if not title or len(title) > 30:
        stop("version.json needs a title of up to 30 characters.")
    if not summary or len(summary) > 200:
        stop("version.json needs a summary of up to 200 characters.")
    if a.main and (a.main / "version.json").exists() and read_about(a.main) == about:
        stop("version.json is still the one from main. Say what this version changes.")

    src = sorted((folder / "src").glob("*"))
    for f in src:
        if not SCRIPT.match(f.name):
            stop(f"src/{f.name} wouldn't be served. Only .js files directly in src/ are.")
    files = [folder / "index.html", folder / "styles.css", *src, *(folder / d for d in DOCS if (folder / d).exists())]
    for f in files:
        if any(p.is_symlink() for p in (f, f.parent)) or not f.is_file():
            stop(f"{f.relative_to(folder)} is missing or isn't a plain file.")
    if sum(f.stat().st_size for f in files) > MAX_BYTES:
        stop("The version is too big (over 5 MB).")
    for f in files:
        if f.suffix in (".js", ".html") and re.search(r"""["'`]/(api|src)/""", f.read_text(encoding="utf-8")):
            stop(f"{f.relative_to(folder)} uses an address starting /api/ or /src/, which is the main game's. Drop the first slash.")

    a.out.mkdir(parents=True, exist_ok=True)
    about = {"title": title, "summary": summary, "updated": a.updated, "commit": a.commit}
    with tarfile.open(a.out / "version.tar.gz", "w:gz") as tar:
        for f in files:
            tar.add(f, arcname=str(f.relative_to(folder)), recursive=False)
        body = json.dumps(about, ensure_ascii=False).encode()
        info = tarfile.TarInfo("version.json")
        info.size = len(body)
        tar.addfile(info, io.BytesIO(body))
    print("action=publish")


if __name__ == "__main__":
    main()
