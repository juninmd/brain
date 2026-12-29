"""Monta o GIF do README com os quadros gravados pelo tour.mjs (cursor, legenda e tempo).

Uso: uv run --with pillow python scripts/demo/readme/build_gif.py <pasta> <saida.gif>
Precisa de ffmpeg e gera um GIF em laço.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

BACKGROUND = "#0b0b0d"
ARROW = [(0, 0), (0, 17), (4, 13), (7, 20), (10, 19), (7, 12), (13, 12)]


def draw_cursor(image: Image.Image, x: float, y: float, click: bool) -> None:
    size = 4
    layer = Image.new("RGBA", (60 * size, 60 * size))
    pen = ImageDraw.Draw(layer)
    center = 30 * size
    if click:
        radius = 16 * size
        box = (center - radius, center - radius, center + radius, center + radius)
        pen.ellipse(box, fill=(179, 162, 240, 110), outline=(179, 162, 240, 255), width=2 * size)
    arrow = [(center + px * size, center + py * size) for px, py in ARROW]
    pen.polygon(arrow, fill="white", outline="black", width=size)
    layer = layer.resize((60, 60), Image.Resampling.LANCZOS)
    image.paste(layer, (round(x) - 30, round(y) - 30), layer)


def compose(folder: Path, frame: dict[str, Any], caption: Image.Image, height: int) -> Image.Image:
    shot = Image.open(folder / frame["file"]).convert("RGB")
    width, bar = caption.size
    canvas = Image.new("RGB", (width, height + bar), BACKGROUND)
    canvas.paste(caption, (0, 0))
    if frame.get("phone"):
        canvas.paste(shot, ((width - shot.width) // 2, bar + (height - shot.height) // 2))
        return canvas
    draw_cursor(shot, frame["x"], frame["y"], bool(frame.get("click")))
    canvas.paste(shot, (0, bar))
    return canvas


def main() -> None:
    folder, target = Path(sys.argv[1]), Path(sys.argv[2])
    timeline = json.loads((folder / "timeline.json").read_text())
    captions = [
        Image.open(folder / f"caption-{i}.png").convert("RGB")
        for i in range(len(timeline["scenes"]))
    ]
    listing = ["ffconcat version 1.0"]
    for i, frame in enumerate(timeline["frames"]):
        name = f"out-{i:04}.png"
        image = compose(folder, frame, captions[frame["scene"]], timeline["height"])
        image.save(folder / name, compress_level=1)
        listing += [f"file {name}", f"duration {frame['ms'] / 1000}"]
    listing.append(listing[-2])  # o concat ignora a duração do último arquivo
    (folder / "list.txt").write_text("\n".join(listing))
    graph = (
        "split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];"
        "[b][p]paletteuse=dither=none:diff_mode=rectangle"
    )
    command = ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-i", str(folder / "list.txt")]
    command += ["-fps_mode", "passthrough", "-filter_complex", graph, "-loop", "0", str(target)]
    subprocess.run(command, check=True)  # noqa: S603
    seconds = sum(f["ms"] for f in timeline["frames"]) / 1000
    print(f"{target}: {seconds:.0f} s, {target.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
