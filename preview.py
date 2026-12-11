"""Serve a fresh bundle for each local preview navigation."""

from argparse import ArgumentParser
from collections import deque
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import socket
from threading import Lock
from urllib.parse import urlsplit

from build import SITE, bundle_assets


class PreviewServer(ThreadingHTTPServer):
    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class PreviewHandler(SimpleHTTPRequestHandler):
    bundles = deque(maxlen=3)
    bundle_lock = Lock()

    def send_head(self):
        name = urlsplit(self.path).path.lstrip("/")
        with self.bundle_lock:
            if name in {"", "index.html", "preview"}:
                bundle = bundle_assets()
                previous = self.bundles[0] if self.bundles else {}
                if previous.keys() != bundle.keys() or previous.get("index.html") != bundle["index.html"]:
                    self.bundles.appendleft(bundle)
                name = "index.html"
            data = next((bundle[name] for bundle in self.bundles if name in bundle), None)
        if data is not None:
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(name))
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            return BytesIO(data)

        del self.headers["If-Modified-Since"]
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8010)
    args = parser.parse_args()
    handler = partial(PreviewHandler, directory=str(SITE))
    with PreviewServer(("127.0.0.1", args.port), handler) as server:
        print(f"Preview at http://127.0.0.1:{server.server_port}/preview", flush=True)
        server.serve_forever()
