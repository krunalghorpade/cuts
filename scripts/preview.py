"""Serve local files and follow the site's Apache redirects for missing R2 media."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

DIST = Path(__file__).resolve().parents[1] / "dist"


class Preview(SimpleHTTPRequestHandler):
    # Missing media follow the same release that the public site currently serves.
    redirects = {prefix: "https://cuts.kratex.in" + prefix for prefix in ("/art/", "/models/")}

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
