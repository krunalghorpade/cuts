"""Publish a verified static release from the Cuts cPanel Git checkout."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
STATE = Path.home() / ".local" / "state" / "cuts-release"
DOCROOT = ROOT / "dist"
RELEASES = DOCROOT / ".cuts-published"
ENDPOINT = "https://kratex-cuts-assets.pages.dev"
GIT = "/usr/local/cpanel/3rdparty/bin/git" if Path("/usr/local/cpanel/3rdparty/bin/git").is_file() else "git"
BEGIN = "# BEGIN cuts.kratex.in managed release"
END = "# END cuts.kratex.in managed release"
SHA = re.compile(r"^[0-9a-f]{40}$")


def git(*args):
    return subprocess.check_output(
        [GIT, *args], cwd=str(ROOT), env=dict(os.environ, GIT_LFS_SKIP_SMUDGE="1", GIT_TERMINAL_PROMPT="0")
    ).decode().strip()


def ready(commit):
    if not SHA.fullmatch(commit):
        raise ValueError("Invalid Git revision")
    try:
        request = Request(ENDPOINT + "/_ready/" + commit, headers={"User-Agent": "Cuts-cPanel/1.0 (+https://cuts.kratex.in)"})
        with urlopen(request, timeout=20) as response:
            data = json.load(response)
    except HTTPError as err:
        if err.code == 404:
            return False
        raise
    return data == {"commit": commit, "ready": True}


def write_atomic(path, data, mode=0o644):
    with tempfile.NamedTemporaryFile(dir=str(path.parent), delete=False) as temp:
        try:
            temp.write(data.encode())
            temp.flush()
            os.fsync(temp.fileno())
            os.chmod(temp.name, mode)
            os.replace(temp.name, str(path))
        finally:
            if os.path.exists(temp.name):
                os.unlink(temp.name)


def write_release(commit, directory):
    args = [GIT, "archive", "--format=tar", commit, "--", "dist", ":(exclude)dist/art", ":(exclude)dist/models"]
    with subprocess.Popen(args, cwd=str(ROOT), stdout=subprocess.PIPE) as archiver:
        with tarfile.open(fileobj=archiver.stdout, mode="r|") as archive:
            for item in archive:
                if item.isdir() or item.name == "pax_global_header":
                    continue
                path = Path(item.name)
                if not item.isfile() or path.parts[0] != "dist" or ".." in path.parts:
                    raise ValueError("Unsupported release entry: " + item.name)
                target = directory.joinpath(*path.parts[1:])
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(item) as source, target.open("wb") as dest:
                    shutil.copyfileobj(source, dest)
                target.chmod(0o644)
        if archiver.wait():
            raise RuntimeError("Git archive failed")
    if not (directory / "index.html").is_file():
        raise RuntimeError("The release has no homepage")
    (directory / "cuts-release.json").write_text(json.dumps({"commit": commit}) + "\n")
    (directory / "cuts-release.json").chmod(0o644)
    for entry in directory.rglob("*"):
        if entry.is_dir():
            entry.chmod(0o755)
    directory.chmod(0o755)


def route_block(commit):
    site = ".cuts-published/" + commit
    return "\n".join([
        BEGIN,
        "RewriteEngine On",
        "RewriteRule ^(art|models)/(.+)$ " + ENDPOINT + "/releases/" + commit + "/$1/$2 [R=302,L]",
        "RewriteRule ^\\.well-known/cuts-release\\.json$ " + site + "/cuts-release.json [END]",
        "RewriteRule ^$ " + site + "/index.html [END]",
        "RewriteCond %{REQUEST_URI} !^/\\.",
        "RewriteCond %{DOCUMENT_ROOT}/" + site + "/$1 -f",
        "RewriteRule ^(.+)$ " + site + "/$1 [END]",
        "RewriteCond %{REQUEST_URI} !^/\\.",
        "RewriteRule ^(.+\\.(?:html|css|m?js|json|ttf|woff2?|svg))$ " + site + "/$1 [END,NC]",
        END, ""
    ])


def deploy():
    commit = git("rev-parse", "HEAD")
    if not ready(commit):
        raise RuntimeError("R2 has not verified " + commit)
    RELEASES.mkdir(exist_ok=True)
    target = RELEASES / commit
    if not target.exists():
        temp = Path(tempfile.mkdtemp(prefix=".stage-", dir=str(RELEASES)))
        try:
            write_release(commit, temp)
            os.rename(str(temp), str(target))
        finally:
            if temp.exists():
                shutil.rmtree(str(temp))
    htaccess = DOCROOT / ".htaccess"
    current = htaccess.read_text() if htaccess.exists() else ""
    if current.count(BEGIN) != current.count(END) or current.count(BEGIN) > 1:
        raise RuntimeError("The managed Apache block cannot be safely replaced")
    rest = re.sub(re.escape(BEGIN) + r".*?" + re.escape(END) + r"\n?", "", current, flags=re.S)
    write_atomic(htaccess, route_block(commit) + rest, htaccess.stat().st_mode & 0o777 if htaccess.exists() else 0o644)
    write_atomic(STATE / "deployed", commit + "\n", 0o600)
    # Restore the repository-level staging location used by the initial bootstrap.
    provisional = "ab9147830edfa6e701425df5a3fdb9b4ebdb0fac"
    parent_control = ROOT / ".htaccess"
    if parent_control.is_file():
        contents = parent_control.read_text()
        if contents.startswith(route_block(provisional)):
            write_atomic(parent_control, contents[len(route_block(provisional)):], parent_control.stat().st_mode & 0o777)
    previous_stage = ROOT / ".cuts-published" / provisional
    marker = previous_stage / "cuts-release.json"
    if marker.is_file() and json.loads(marker.read_text()) == {"commit": provisional}:
        shutil.rmtree(str(previous_stage))
    print("Published " + commit, flush=True)

    previous = sorted((d for d in RELEASES.iterdir() if d != target and SHA.fullmatch(d.name) and d.is_dir()),
                      key=lambda d: d.stat().st_mtime, reverse=True)
    for old in previous[2:]:
        shutil.rmtree(str(old))


def sync():
    remote = git("ls-remote", "--exit-code", "origin", "refs/heads/main").split()[0]
    marker = STATE / "deployed"
    if marker.exists() and marker.read_text().strip() == remote:
        return
    if not ready(remote):
        return
    if git("symbolic-ref", "--short", "HEAD") != "main":
        raise RuntimeError("Expected the cPanel checkout on main")
    git("fetch", "--no-tags", "origin", "refs/heads/main")
    if git("rev-parse", "FETCH_HEAD") != remote:
        return
    git("merge", "--ff-only", remote)
    if git("rev-parse", "HEAD") != remote:
        raise RuntimeError("Hosting checkout differs from the ready revision")

    # Use the same publisher as cPanel's Deploy HEAD Commit action, including
    # any changes to that publisher in the new commit.
    subprocess.run([sys.executable, str(ROOT / "scripts/cpanel_release.py"), "deploy"], check=True)


def main():
    mode = sys.argv[1] if len(sys.argv) == 2 else ""
    if mode not in ("sync", "deploy"):
        raise SystemExit("Usage: cpanel_release.py sync|deploy")
    STATE.mkdir(parents=True, exist_ok=True)
    with (STATE / (mode + ".lock")).open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        (sync if mode == "sync" else deploy)()


if __name__ == "__main__":
    main()
