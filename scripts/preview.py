"""Serve local changes and load missing media from the current public R2 release."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

DIST = Path(__file__).resolve().parents[1] / "dist"
R2 = "https://kratex-cuts-assets.pages.dev/releases/"
ORIGINAL = "b177888d75a1ba8eae56bd9e7f04c7eddef281e5"


def published_revision():
    request = Request("https://cuts.kratex.in/.well-known/cuts-release.json",
                      headers={"User-Agent": "Cuts-Preview/1.0 (+https://cuts.kratex.in)"})
    try:
        with urlopen(request, timeout=4) as response:
            revision = json.load(response)["commit"]
        if re.fullmatch("[0-9a-f]{40}", revision):
            return revision
    except (OSError, KeyError, TypeError, ValueError):
        pass
    return ORIGINAL


class Preview(SimpleHTTPRequestHandler):
    revision = ORIGINAL

    def send_head(self):
        url = urlsplit(self.path)
        if url.path.startswith(("/art/", "/models/")):
            file = Path(self.translate_path(url.path))
            available = file.is_file()
            if available and file.stat().st_size <= 1024:
                with file.open("rb") as stream:
                    available = not stream.readline(70).startswith(b"version https://git-lfs.github.com/spec/v1")
            if not available:
                location = R2 + self.revision + url.path
                if url.query:
                    location += "?" + url.query
                self.send_response(302)
                self.send_header("Location", location)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
        return super().send_head()


if __name__ == "__main__":
    Preview.revision = published_revision()
    with ThreadingHTTPServer(("", 4173), partial(Preview, directory=str(DIST))) as httpd:
        print("Serving the Cuts preview at http://localhost:4173/", flush=True)
        httpd.serve_forever()
