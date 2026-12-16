"""Build the static website (default) or explicitly package the Bilibili Toy."""
from argparse import ArgumentParser, ArgumentTypeError
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
DIST = ROOT / "dist"
LINK = re.compile(r"""(?<=['"])\./([a-z-]+\.(?:js|css|woff2|txt))(?=['"])""")
HASHED_ASSET = re.compile(r"[a-z-]+\.[0-9a-f]{12}\.(?:js|css|woff2|txt)")
TOY_SDK = '  <script async src="https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js"></script>'
DOCUMENTS = {
    "project-guide.txt": ROOT / "docs" / "user-guide.md",
    "project-file-guide.txt": ROOT / "docs" / "project-file-spec.md",
}


def proxy_url(value):
    """Accept a public base URL, never an embedded credential."""
    if not value:
        return ""
    try:
        url = urlsplit(value)
        local = url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1"}
        if (not url.hostname or url.username is not None or url.password is not None
                or url.port == 0 or not (url.scheme == "https" or local)
                or any(c in value for c in "?#\\") or any(ord(c) < 33 or c.isspace() for c in value)):
            raise ValueError()
    except ValueError:
        raise ArgumentTypeError("AI proxy must be an HTTPS base URL (or HTTP loopback), without credentials, query or fragment") from None
    return value.rstrip("/")


def add_build_arguments(parser):
    parser.add_argument("--target", choices=("web", "toy"), default="web",
                        help="Build the website (default) or explicitly opt in to Toy")
    parser.add_argument("--ai-proxy-url", type=proxy_url,
                        default=os.environ.get("TURN_A_STORY_AI_PROXY_URL", ""),
                        help="Optional public AI service base URL; no service is configured by default")


def bundle_assets(target="web", ai_proxy_url=""):
    if target not in {"web", "toy"}:
        raise ValueError("Unknown build target")
    ai_proxy_url = proxy_url(ai_proxy_url)
    files = {}
    names = {}

    def asset(name):
        if name not in names:
            path = Path(name)
            if name == "deployment.js" and ai_proxy_url:
                data = ("export const sharedAIUrl = " + json.dumps(ai_proxy_url) + ";\n").encode("utf-8")
            elif path.suffix in {".html", ".js", ".css"}:
                source = "platform-toy.js" if name == "platform.js" and target == "toy" else name
                text = (SITE / source).read_text(encoding="utf-8")
                if name == "index.html":
                    text = text.replace("  <!-- build:toy-sdk -->\n", TOY_SDK + "\n" if target == "toy" else "")
                data = LINK.sub(lambda match: "./" + asset(match[1]), text).encode("utf-8")
            else:
                data = DOCUMENTS.get(name, SITE / name).read_bytes()
            output = name if name == "index.html" else f"{path.stem}.{sha256(data).hexdigest()[:12]}{path.suffix}"
            names[name] = output
            files[output] = data
        return names[name]

    asset("index.html")
    files["LICENSE.txt"] = (ROOT / "LICENSE").read_bytes()
    return files


def write_static_bundle(destination, files):
    destination.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        if name != "index.html":
            (destination / name).write_bytes(data)
    entry = destination / "index.html.tmp"
    entry.write_bytes(files["index.html"])
    entry.replace(destination / "index.html")
    # A build without a proxy must not retain a previous build's hashed configuration.
    for path in destination.iterdir():
        if path.name not in files and HASHED_ASSET.fullmatch(path.name) and path.is_file():
            path.unlink()


def cover():
    from PIL import Image

    with Image.open(ROOT / "art" / "toy-cover.png") as artwork:
        if artwork.width * 3 != artwork.height * 4:
            raise ValueError("Toy cover artwork must have a 4:3 aspect ratio")
        artwork.convert("RGB").resize((1200, 900), Image.Resampling.LANCZOS).save(DIST / "cover.png")


def main():
    parser = ArgumentParser(description=__doc__)
    add_build_arguments(parser)
    args = parser.parse_args()
    files = bundle_assets(args.target, args.ai_proxy_url)
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as output:
        for archive_name, data in sorted(files.items()):
            output.writestr(archive_name, data)
    DIST.mkdir(exist_ok=True)
    if args.target == "toy":
        if len(files["index.html"]) >= 1_000_000:
            raise ValueError("index.html exceeds the 1 MB budget")
        if buffer.tell() > 50_000_000:
            raise ValueError("ZIP exceeds the 50 MB budget")
        try:
            cover()
        except ModuleNotFoundError as error:
            if error.name == "PIL":
                parser.exit(1, "Toy cover generation requires Pillow: python -m pip install Pillow\n")
            raise
        (DIST / "turn-a-story.zip").write_bytes(buffer.getvalue())
        print(f"Toy: dist/turn-a-story.zip ({buffer.tell():,} bytes, {len(files)} files), dist/cover.png (1200x900)")
    else:
        write_static_bundle(DIST / "web", files)
        (DIST / "turn-a-story-web.zip").write_bytes(buffer.getvalue())
        print(f"Web: dist/web/ and dist/turn-a-story-web.zip ({buffer.tell():,} bytes, {len(files)} files)")


if __name__ == "__main__":
    main()
