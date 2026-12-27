"""Tests for hosting several versions side by side: the server, the packing and the publish script.

Run: python3 tests/versions.py        (about 10 seconds; needs bash, curl and tar)
It works in a temporary folder with its own server, and never touches the hosted site.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
KEY = "test-key"


class Versions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            cls.port = s.getsockname()[1]
        (cls.tmp / "data").mkdir()
        (cls.tmp / "data" / "sync.key").write_text(KEY)
        env = {**os.environ, "CRADLE_DATA": str(cls.tmp / "data"), "CRADLE_VERSIONS": str(cls.tmp / "versions")}
        env.pop("CRADLE_SYNC_KEY", None)
        cls.server = subprocess.Popen([sys.executable, str(REPO / "serve.py"), str(cls.port)], env=env,
                                      stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/").close()
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("the server didn't start")

    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait()
        shutil.rmtree(cls.tmp)

    def tearDown(self):
        shutil.rmtree(self.tmp / "versions", ignore_errors=True)

    # ---------- helpers ----------
    def get(self, path, body=None, key=KEY):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=body)
        if key:
            req.add_header("X-Sync-Key", key)
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()

    def branch(self, title="A title", summary="What it changes.", **extra):
        """A checkout of a version branch: this repo's app with its own version.json."""
        d = Path(tempfile.mkdtemp(dir=self.tmp))
        for f in ("index.html", "styles.css", "stats.md", "serve.py"):
            shutil.copy(REPO / f, d)
        shutil.copytree(REPO / "src", d / "src")
        (d / "version.json").write_text(json.dumps({"title": title, "summary": summary, **extra}))
        return d

    def pack(self, name, folder, *more):
        out = Path(tempfile.mkdtemp(dir=self.tmp))
        r = subprocess.run([sys.executable, "-I", str(REPO / "deploy" / "pack_version.py"), name, str(folder), str(out), *more],
                           capture_output=True, text=True)
        return r, out / "version.tar.gz"

    def server_script(self, *args):
        env = {**os.environ, "CRADLE_ROOT": str(self.tmp), "CRADLE_PORT": str(self.port), "CRADLE_TRIES": "2"}
        return subprocess.run(["bash", str(REPO / "deploy" / "publish_version.sh"), *map(str, args)],
                              capture_output=True, text=True, env=env)

    def publish(self, name, folder, updated="2026-01-01T00:00:00Z"):
        r, tar = self.pack(f"v/{name}", folder, "--updated", updated)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("action=publish", r.stdout)
        r = self.server_script("publish", name, tar)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def refused(self, name, folder, why, *more):
        r, tar = self.pack(name, folder, *more)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn(why, r.stderr)
        self.assertFalse(tar.exists())

    # ---------- two at once ----------
    def test_versions_are_separate(self):
        a, b = self.branch("First <one>", "Does A."), self.branch("Second", "Does B.")
        (a / "src" / "format.js").write_text("// a\n" + (a / "src" / "format.js").read_text())
        self.publish("one", a, "2026-01-01T00:00:00Z")
        self.publish("two", b, "2026-01-02T00:00:00Z")
        self.assertTrue(self.get("/v/one/src/format.js")[1].startswith("// a"))
        for path in ("/v/two/src/format.js", "/src/format.js"):
            self.assertEqual(self.get(path)[1], (REPO / "src" / "format.js").read_text())
        self.assertIn('data-name="one" data-title="First &lt;one&gt;"', self.get("/v/one/")[1])
        self.assertIn('data-name="" data-title="Main game"', self.get("/")[1])
        listing = self.get("/versions")[1]
        self.assertIn("First &lt;one&gt;", listing)
        self.assertLess(listing.index("Main game"), listing.index("Second"))
        self.assertLess(listing.index("Second"), listing.index("First"))

    def test_claude_sync_is_separate(self):
        self.publish("one", self.branch())
        self.publish("two", self.branch())
        for path, game in (("", "m"), ("/v/one", "a"), ("/v/two", "b")):
            self.assertEqual(self.get(f"{path}/api/state", json.dumps({"gameId": game}).encode())[0], 204)
        for path, game in (("", "m"), ("/v/one", "a"), ("/v/two", "b")):
            self.assertEqual(json.loads(self.get(f"{path}/api/state")[1])["gameId"], game)
            self.assertEqual(self.get(f"{path}/api/state", key="")[0], 401)
        fight = json.dumps({"gameId": "zz", "result": "Win", "time": 1, "fighters": [{"name": "A"}, {"name": "B"}], "log": ["t=1 Hit."]}).encode()
        self.assertEqual(self.get("/v/one/api/fight", fight)[0], 204)
        self.assertEqual(len(list((self.tmp / "data" / "versions" / "one" / "fights").glob("*.json"))), 1)
        self.assertFalse((self.tmp / "data" / "fights").exists())

    def test_claude_reads_the_versions_own_docs(self):
        sys.path.insert(0, str(REPO))
        from claude_player import AutoPlayer, system_blocks
        d = self.branch()
        (d / "stats.md").write_text("only in this version")
        self.assertIn("only in this version", system_blocks(d)[1]["text"])
        self.assertNotIn("only in this version", system_blocks()[1]["text"])
        self.assertEqual(AutoPlayer(self.tmp, None, docs=d).docs, d)

    # ---------- updating, failing, retiring ----------
    def test_update_changes_only_its_own_stamp(self):
        d = self.branch()
        self.publish("one", d)
        self.publish("two", self.branch())
        before = [self.get(f"{p}/api/version")[1] for p in ("", "/v/one", "/v/two")]
        (d / "styles.css").write_text("/* new */")
        self.publish("one", d)
        after = [self.get(f"{p}/api/version")[1] for p in ("", "/v/one", "/v/two")]
        self.assertEqual([x == y for x, y in zip(before, after)], [True, False, True])

    def test_failed_release_puts_the_old_one_back(self):
        self.publish("one", self.branch("Good"))
        self.publish("two", self.branch("Bystander"))
        d = self.branch("Bad")
        _, tar = self.pack("v/one", d)
        broken = self.tmp / "broken.tar.gz"
        with tarfile.open(tar) as t, tarfile.open(broken, "w:gz") as out:
            for m in t.getmembers():
                if m.name != "styles.css":
                    out.addfile(m, t.extractfile(m))
        r = self.server_script("publish", "one", broken)
        self.assertEqual(r.returncode, 1)
        self.assertIn('data-title="Good"', self.get("/v/one/")[1])
        # A version that never worked leaves nothing behind.
        self.assertEqual(self.server_script("publish", "three", broken).returncode, 1)
        self.assertEqual(self.get("/v/three/")[0], 404)
        self.assertEqual(self.get("/v/two/")[0], 200)
        self.assertEqual(self.get("/")[0], 200)
        self.assertEqual(sorted(p.name for p in (self.tmp / "versions").iterdir()), ["one", "two"])

    def test_interrupted_publish_recovers(self):
        self.publish("one", self.branch("Good"))
        v = self.tmp / "versions"
        (v / "one").rename(v / ".old-one")
        self.assertEqual(self.get("/v/one/")[0], 404)
        junk = self.tmp / "junk.tar.gz"
        junk.write_text("not a tarball")
        self.assertNotEqual(self.server_script("publish", "one", junk).returncode, 0)
        self.assertIn("Good", self.get("/v/one/")[1])

    def test_retire(self):
        self.publish("one", self.branch())
        r, _ = self.pack("v/one", self.branch(retired=True))
        self.assertIn("action=retire", r.stdout)
        r, _ = self.pack("v/one", "-")
        self.assertIn("action=retire", r.stdout)
        self.assertEqual(self.server_script("retire", "one").returncode, 0)
        code, page = self.get("/v/one/")
        self.assertEqual(code, 404)
        self.assertIn("/versions", page)
        self.assertNotIn("/v/one", self.get("/versions")[1])
        self.assertEqual(self.server_script("retire", "one").returncode, 0)
        for bad in ("..", "", "a/b", "../data", "-x", "A"):
            self.assertNotEqual(self.server_script("retire", bad).returncode, 0)
        self.assertTrue((self.tmp / "data" / "sync.key").exists())

    # ---------- what a branch may hold ----------
    def test_only_the_game_is_packed(self):
        _, tar = self.pack("v/one", self.branch())
        with tarfile.open(tar) as t:
            names = t.getnames()
        self.assertIn("src/main.js", names)
        self.assertIn("stats.md", names)
        self.assertNotIn("serve.py", names)

    def test_bad_branches_are_refused(self):
        for name in ("one", "v/", "v/Up", "v/a_b", "v/../x", "v/" + "a" * 31, "v/a\nname=b"):
            self.refused(name, self.branch(), "can't be a version")
        self.refused("v/one", self.branch(title=""), "needs a title")
        self.refused("v/one", self.branch(summary="x" * 201), "needs a summary")
        d = self.branch()
        self.refused("v/one", d, "still the one from main", "--main", str(d))
        (d / "version.json").unlink()
        self.refused("v/one", d, "needs a version.json")
        d = self.branch()
        (d / "styles.css").unlink()
        self.refused("v/one", d, "is missing")
        d = self.branch()
        (d / "src" / "x.js").write_text("fetch('/api/state')")
        self.refused("v/one", d, "is the main game's")

    def test_links_out_are_refused(self):
        d = self.branch()
        (d / "src" / "x.js").symlink_to(self.tmp / "data" / "sync.key")
        self.refused("v/one", d, "isn't a plain file")
        # The server's own checks hold too, whatever reaches it.
        self.publish("one", self.branch())
        (self.tmp / "versions" / "one" / "src" / "x.js").symlink_to(self.tmp / "data" / "sync.key")
        self.assertEqual(self.get("/v/one/src/x.js")[0], 404)
        evil = self.tmp / "evil.tar.gz"
        with tarfile.open(evil, "w:gz") as t:
            t.add(self.tmp / "versions" / "one" / "src" / "x.js", arcname="src/x.js")
        self.assertIn("plain file", self.server_script("publish", "one", evil).stdout)

    def test_nothing_else_is_served(self):
        self.publish("one", self.branch())
        for path in ("/serve.py", "/v/one/version.json", "/v/one/stats.md", "/v/one/../two/", "/v/one/src/%2e%2e/version.json",
                     "/v/nope/", "/v/nope/api/version", "/v/.old-one/", "/versions.py", "/deploy/pack_version.py", "/v/one/versions"):
            self.assertEqual(self.get(path)[0], 404, path)
        self.assertEqual(self.get("/v/one")[0], 200)  # redirected to the slash


if __name__ == "__main__":
    unittest.main()
