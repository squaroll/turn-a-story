"""Bundle the static app with content-hashed assets and export its Toy cover."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
DIST = ROOT / "dist"
LINK = re.compile(r"""(?<=['"])\./([a-z-]+\.(?:js|css|woff2|txt))(?=['"])""")
DOCUMENTS = {
    "project-guide.txt": ROOT / "docs" / "user-guide.md",
    "project-file-guide.txt": ROOT / "docs" / "project-file-spec.md",
}


def bundle_assets():
    files = {}
    names = {}

    def asset(name):
        if name not in names:
            path = Path(name)
            if path.suffix in {".html", ".js", ".css"}:
                text = (SITE / name).read_text(encoding="utf-8")
                data = LINK.sub(lambda match: "./" + asset(match[1]), text).encode("utf-8")
            else:
                data = DOCUMENTS.get(name, SITE / name).read_bytes()
            output = name if name == "index.html" else f"{path.stem}.{sha256(data).hexdigest()[:12]}{path.suffix}"
            names[name] = output
            files[output] = data
        return names[name]

    asset("index.html")
    return files


def cover():
    from PIL import Image

    with Image.open(ROOT / "art" / "toy-cover.png") as artwork:
        if artwork.width * 3 != artwork.height * 4:
            raise ValueError("Toy cover artwork must have a 4:3 aspect ratio")
        artwork.convert("RGB").resize((1200, 900), Image.Resampling.LANCZOS).save(DIST / "cover.png")


if __name__ == "__main__":
    files = bundle_assets()
    if len(files["index.html"]) >= 1_000_000:
        raise ValueError("index.html exceeds the 1 MB budget")
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as output:
        for archive_name, data in sorted(files.items()):
            output.writestr(archive_name, data)
    if buffer.tell() > 50_000_000:
        raise ValueError("ZIP exceeds the 50 MB budget")
    DIST.mkdir(exist_ok=True)
    (DIST / "turn-a-story.zip").write_bytes(buffer.getvalue())
    cover()
    print(f"Built {len(files)} static files ({buffer.tell():,} bytes) and a 1200x900 cover.")
