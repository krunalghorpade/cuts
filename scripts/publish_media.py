"""Publish the checked-out commit's media and seal its R2 manifest."""
import concurrent.futures
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SERVICE = "https://kratex-cuts-assets.pages.dev"
LFS = re.compile(rb"version https://git-lfs.github.com/spec/v1\noid sha256:([0-9a-f]{64})\nsize ([0-9]+)\n?")
MIME = {".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".webp": "image/webp"}


def call(operation, body):
    request = urllib.request.Request(
        SERVICE + "/_publish/" + operation, data=json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + os.environ["CUTS_R2_PUBLISH_KEY"], "Content-Type": "application/json",
                 "User-Agent": "Cuts-Publisher/1.0 (+https://github.com/krunalghorpade/cuts)"}
    )
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=240) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            if exc.code not in (408, 429) and exc.code < 500:
                raise RuntimeError(f"{operation} returned HTTP {exc.code}: {exc.read(300).decode(errors='replace')}") from exc
            if attempt == 5:
                raise
        except (TimeoutError, urllib.error.URLError):
            if attempt == 5:
                raise
        time.sleep(min(30, 2 ** attempt))


def describe(path, oid, blob_size):
    if blob_size <= 1024:
        content = subprocess.check_output(["git", "cat-file", "blob", oid], cwd=ROOT)
        pointer = LFS.fullmatch(content)
        if pointer:
            return pointer[1].decode(), int(pointer[2]), True
        if content.startswith(b"version https://git-lfs.github.com/spec/v1"):
            raise ValueError(f"Invalid Git LFS pointer in {path}")
        return hashlib.sha256(content).hexdigest(), len(content), False
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest(), blob_size, False


def main():
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    original = json.loads((ROOT / "deployment/original-media.json").read_text())
    tracked = subprocess.check_output(["git", "ls-tree", "-r", "-l", "-z", commit, "--", "dist/art", "dist/models"], cwd=ROOT)
    files = {}
    uploads = []
    for row in tracked.decode().split("\0"):
        if not row:
            continue
        metadata, filename = row.split("\t", 1)
        mode, kind, oid, size = metadata.split()
        if kind != "blob" or mode not in ("100644", "100755"):
            raise ValueError(f"Unsupported media entry: {filename}")
        path = ROOT / filename
        key = path.relative_to(ROOT / "dist").as_posix()
        if key in ("art/.htaccess", "models/.htaccess"):
            continue
        if any(piece.startswith(".") for piece in key.split("/")) or path.is_symlink() or not path.is_file():
            raise ValueError(f"Unsupported media path: {key}")
        hash_value, size, lfs = describe(path, oid, int(size))
        if original.get(key) == hash_value:
            continue
        files[key] = hash_value
        mime = MIME.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        uploads.append(dict(commit=commit, path=key, hash=hash_value, size=size, lfs=lfs, type=mime))

    # Original files are outside the Git tree. List any deliberately removed
    # originals here, one dist-relative path per line.
    retired = ROOT / "deployment/removed-media.txt"
    if retired.exists():
        for key in retired.read_text().splitlines():
            if key.strip():
                if key not in original or (ROOT / "dist" / key).exists():
                    raise ValueError(f"Invalid removed original: {key}")
                files[key] = None

    def upload(asset):
        result = call("import", asset)
        if result.get("hash") != asset["hash"] or result.get("size") != asset["size"]:
            raise RuntimeError("Verification failed: " + asset["path"])
        return int(result["stored"])

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        uploaded = sum(pool.map(upload, uploads))
    result = call("release", {"commit": commit, "files": files})
    if result != {"ready": True, "commit": commit}:
        raise RuntimeError("Release verification failed")
    print(f"{commit}: {uploaded} new R2 objects, {len(uploads) - uploaded} reused, release ready.")


def verify_cpanel():
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    for attempt in range(50):
        result = call("live", {"commit": commit})
        if result.get("live") is True:
            print("cPanel and both R2 media routes are serving " + commit, flush=True)
            return
        if attempt % 4 == 0:
            print("Waiting for cPanel:", result, flush=True)
        latest = subprocess.check_output(["git", "ls-remote", "origin", "refs/heads/main"], cwd=ROOT, text=True).split()[0]
        if latest != commit:
            print("A newer main commit will deploy.")
            return
        time.sleep(15)
    raise RuntimeError("cPanel did not publish the ready release before the timeout")


if __name__ == "__main__":
    if sys.argv[1:] == ["--verify-cpanel"]:
        verify_cpanel()
    elif not sys.argv[1:]:
        main()
    else:
        sys.exit("Usage: publish_media.py [--verify-cpanel]")
