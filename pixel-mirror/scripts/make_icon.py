"""Generate the Pixel Mirror app icon. Requires Pillow for asset regeneration."""

from pathlib import Path
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parents[1] / "src-tauri" / "icons"
HERE.mkdir(parents=True, exist_ok=True)

size = 512
image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((18, 18, 494, 494), radius=112, fill="#171824")
draw.rounded_rectangle((32, 32, 480, 480), radius=101, outline="#45465b", width=3)
draw.rounded_rectangle((157, 65, 355, 447), radius=39, fill="#090a10", outline="#c8c5ff", width=17)
draw.rounded_rectangle((173, 81, 339, 431), radius=27, fill="#6861bb")
draw.ellipse((244, 92, 268, 116), fill="#151323")
draw.rounded_rectangle((226, 414, 286, 421), radius=3, fill="#e4e0ff")
draw.arc((81, 143, 424, 381), 290, 70, fill="#dedaff", width=12)
draw.arc((100, 162, 405, 362), 285, 75, fill="#8e86e2", width=7)
image.save(HERE / "icon.png")
image.save(HERE / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
