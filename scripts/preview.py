"""Serve local files and follow the site's Apache redirects for missing R2 media."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shlex
from urllib.parse import urlsplit

DIST = Path(__file__).resolve().parents[1] / "dist"


def media_redirects():
    redirects = {}
    for directory in ("art", "models"):
        rule = (DIST / directory / ".htaccess").read_text()
        directive, status, prefix, target = shlex.split(rule, comments=True)
        if directive == "Redirect" and status == "302" and prefix == f"/{directory}/":
            redirects[prefix] = target
    return redirects


class Preview(SimpleHTTPRequestHandler):
    redirects = media_redirects()

    def send_head(self):
        url = urlsplit(self.path)
        for prefix, origin in self.redirects.items():
            if url.path.startswith(prefix) and not Path(self.translate_path(url.path)).is_file():
                location = origin + url.path[len(prefix):]
                if url.query:
                    location += "?" + url.query
                self.send_response(302)
                self.send_header("Location", location)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
        return super().send_head()


if __name__ == "__main__":
    with ThreadingHTTPServer(("", 4173), partial(Preview, directory=str(DIST))) as httpd:
        print("Serving the Cuts preview at http://localhost:4173/", flush=True)
        httpd.serve_forever()
