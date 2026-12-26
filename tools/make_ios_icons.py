"""Generate the iPhone app icon from the web app's icon.

  python3 tools/make_ios_icons.py ios/DATUM/Assets.xcassets/AppIcon.appiconset

iOS wants one opaque, square, full-bleed 1024 px image (it rounds the corners itself), while
icons/icon-512.png has its own rounded corners on a transparent background. The mark is simple
geometry, so it is measured from icon-512.png (colours and the ring's radii, across the middle
row) and redrawn sharp at 1024 px rather than upscaled.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SIZE, SS = 1024, 4  # drawn at 4x, then reduced, for smooth edges


def measure(path):
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    cy, cx = h // 2, w // 2
    row = [im.getpixel((x, cy)) for x in range(w)]
    paper = im.getpixel((w // 2, h // 12))[:3]
    centre = im.getpixel((cx, cy))[:3]
    # Walk out from the centre: the red dot, then the dark ring, then paper.
    x = cx
    while x < w and row[x][:3] == centre:
        x += 1
    inner = x - cx
    ring = row[x + 4][:3]
    while x < w and sum(abs(a - b) for a, b in zip(row[x][:3], paper)) > 30:
        x += 1
    outer = x - cx
    return paper, ring, centre, inner / w, outer / w


def main(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    paper, ring, red, r_in, r_out = measure(ROOT / "icons" / "icon-512.png")
    big = SIZE * SS
    im = Image.new("RGB", (big, big), paper)
    d = ImageDraw.Draw(im)
    c = big / 2
    for r, col in ((r_out, ring), (r_in, red)):
        d.ellipse([c - r * big, c - r * big, c + r * big, c + r * big], fill=col)
    im = im.resize((SIZE, SIZE), Image.LANCZOS)
    im.save(out / "icon-1024.png", optimize=True)
    contents = {
        "images": [{"filename": "icon-1024.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}],
        "info": {"author": "xcode", "version": 1},
    }
    (out / "Contents.json").write_text(json.dumps(contents, indent=2) + "\n", encoding="utf-8")
    print(f"paper {paper} ring {ring} dot {red} radii {r_in:.3f}/{r_out:.3f} -> {out / 'icon-1024.png'}")


if __name__ == "__main__":
    main(sys.argv[1])
