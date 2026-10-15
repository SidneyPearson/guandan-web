"""生成本地桌面图标（仅维护时使用 Pillow，游戏运行零依赖）。"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent / "mobile" / "icons"
SCALE = 3
image = Image.new("RGB", (512 * SCALE, 512 * SCALE), "#155d4c")
draw = ImageDraw.Draw(image)
draw.ellipse(tuple(v * SCALE for v in (60, 60, 452, 452)), outline="#5f8660", width=4 * SCALE)


def card(bounds, color, angle):
    layer = Image.new("RGBA", image.size)
    pen = ImageDraw.Draw(layer)
    pen.rounded_rectangle(tuple(v * SCALE for v in bounds), radius=20 * SCALE, fill=color)
    center = ((bounds[0] + bounds[2]) * SCALE / 2, (bounds[1] + bounds[3]) * SCALE / 2)
    image.paste(layer.rotate(angle, resample=Image.Resampling.BICUBIC, center=center), (0, 0),
                layer.rotate(angle, resample=Image.Resampling.BICUBIC, center=center))


card((138, 133, 306, 375), "#eac56e", 12)
card((211, 133, 379, 375), "#fff7df", -10)
heart = Image.new("RGBA", image.size)
pen = ImageDraw.Draw(heart)
for bounds in [(236, 202, 294, 260), (294, 202, 352, 260)]:
    pen.ellipse(tuple(v * SCALE for v in bounds), fill="#b84035")
pen.polygon([(x * SCALE, y * SCALE) for x, y in [(237, 239), (351, 239), (294, 300)]], fill="#b84035")
image.paste(heart, (0, 0), heart)
for size, filename in [(192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png")]:
    image.resize((size, size), Image.Resampling.LANCZOS).save(ROOT / filename, optimize=True)
