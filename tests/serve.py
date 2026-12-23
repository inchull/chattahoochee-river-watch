"""Local server for tests: serves the repo root; any path under /__h/ is the same file with
tests/harness/freeze.js injected at the top of <head> (frozen clock + fixture network).
    /usr/bin/python3 -I tests/serve.py [port]"""
import sys, pathlib, functools, http.server
ROOT = pathlib.Path(__file__).resolve().parent.parent
http.server.ThreadingHTTPServer.request_queue_size = 128  # Chrome opens many connections at once
INJECT = b'<head>\n<script src="/tests/harness/freeze.js"></script>'
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-store"); super().end_headers()
    def do_GET(self):
        p = self.path.split("?")[0]
        if p.startswith("/__h/"):
            rel = p[5:]
            f = ROOT / rel
            if f.is_dir() or rel.endswith("/") or rel == "": f = f / "index.html"
            if not f.exists(): return self.send_error(404)
            body = f.read_bytes()
            if f.suffix == ".html": body = body.replace(b"<head>", INJECT, 1)
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(str(f)))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers(); self.wfile.write(body); return
        return super().do_GET()
if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(H, directory=str(ROOT))).serve_forever()
