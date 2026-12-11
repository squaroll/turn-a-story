"""Bundle the static app with content-hashed assets and draw its Toy cover."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
DIST = ROOT / "dist"
LINK = re.compile(r"""(?<=['"])\./([a-z-]+\.(?:js|css|woff2|txt))(?=['"])""")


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
                data = (SITE / name).read_bytes()
            output = name if name == "index.html" else f"{path.stem}.{sha256(data).hexdigest()[:12]}{path.suffix}"
            names[name] = output
            files[output] = data
        return names[name]

    asset("index.html")
    return files


def cover():
    from PIL import Image, ImageDraw, ImageFont

    scale = 2
    width, height = 1200 * scale, 900 * scale
    image = Image.new("RGB", (width, height), "#f8f6ee")
    draw = ImageDraw.Draw(image)
    font_path = next((path for path in (
        Path("C:/Windows/Fonts/msyhbd.ttc"),
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"),
        Path("/System/Library/Fonts/PingFang.ttc"),
    ) if path.exists()), None)
    if font_path:
        first_line = ImageFont.truetype(str(font_path), 98 * scale)
        second_line = ImageFont.truetype(str(font_path), 124 * scale)
        draw.text((90 * scale, 331 * scale), "随机故事", font=first_line, fill="#24392f", anchor="lt")
        draw.text((90 * scale, 451 * scale), "大转盘", font=second_line, fill="#24392f", anchor="lt")
    else:
        heading = ImageFont.load_default(size=64 * scale)
        draw.text((90 * scale, 382 * scale), "Random Story\nWheel", font=heading, fill="#24392f")

    x, y, radius = (value * scale for value in (854, 446, 238))
    box = (x - radius, y - radius, x + radius, y + radius)
    colors = ("#f6cdbf", "#f6e0a3", "#cde5a8", "#aee5d9", "#bed9f6", "#e3c9ee")
    for index, color in enumerate(colors):
        draw.pieslice(box, -90 + 60 * index, -30 + 60 * index, fill=color)
    hub = 36 * scale
    draw.ellipse((x - hub, y - hub, x + hub, y + hub), fill="#fffdfa")
    draw.polygon(((x - 19 * scale, y - radius - 7 * scale),
                  (x + 19 * scale, y - radius - 7 * scale),
                  (x, y - radius + 35 * scale)), fill="#254e3d")
    draw.rectangle((0, 0, width - 1, height - 1), outline="black", width=12 * scale)
    image.resize((1200, 900), Image.Resampling.LANCZOS).save(DIST / "cover.png")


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
