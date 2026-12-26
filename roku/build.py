#!/usr/bin/env python3
"""Draws the artwork and packs the Roku app into dist/jarvis-roku.zip.

  python3 build.py                 sample data, for trying it on a TV
  python3 build.py --sample FILE   the same, with your own sample
  python3 build.py --live          real data. Makes private/tv-key.txt the first time and prints
                                   the key's SHA-256 for the hub. The zip then holds the key:
                                   never share it or put it in the repo.
"""
import argparse, hashlib, json, math, re, secrets, shutil, zipfile
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / "dist" / "app"
SIZE, C = 760, 380
MAX_PROJECTS = 12
GROUND = np.array([7, 13, 24.0])


def arc(radius, width, start, end, glow=0.0, strength=0.0):
    """Alpha of an arc drawn from its exact distance, so it needs no blur. Angles clockwise from the top."""
    y, x = np.mgrid[0:SIZE, 0:SIZE] + 0.5
    dx, dy = x - C, y - C
    middle, half = (start + end) / 2, (end - start) / 2
    angle = np.degrees(np.arctan2(dx, -dy))
    off = (angle - middle + 180) % 360 - 180
    near = np.radians(middle + np.clip(off, -half, half))
    inside = np.abs(off) <= half
    r = np.hypot(dx, dy)
    # Square ends: past an end, only distance along the arc counts for the solid part.
    past = r * np.radians(np.maximum(np.abs(off) - half, 0))
    solid = np.clip(width / 2 - np.abs(r - radius) + 0.5, 0, 1) * np.where(inside, 1, np.clip(1 - past, 0, 1))
    if not glow:
        return solid
    distance = np.hypot(dx - radius * np.sin(near), dy + radius * np.cos(near))
    halo = strength * np.exp(-((np.maximum(distance - width / 2, 0) / glow) ** 1.3))
    return np.maximum(solid, halo)


def save_alpha(alpha, path, box=None, color=(255, 255, 255)):
    """White (tinted by the app) with this alpha, cropped to what is visible."""
    a = (np.clip(alpha, 0, 1) * 255).round().astype(np.uint8)
    x0, y0, x1, y1 = box or Image.fromarray(np.where(a > 2, a, 0).astype(np.uint8)).getbbox()
    a = a[y0:y1, x0:x1]
    rgba = np.empty(a.shape + (4,), np.uint8)
    rgba[..., :3], rgba[..., 3] = color, a
    Image.fromarray(rgba).save(path)
    return [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]


def over(base, alpha, color):
    """Paint a color over an RGBA float picture."""
    a = np.clip(alpha, 0, 1)[..., None]
    out = a + base[..., 3:] * (1 - a)
    rgb = (np.array(color) * a + base[..., :3] * base[..., 3:] * (1 - a)) / np.maximum(out, 1e-6)
    return np.concatenate([rgb, out], axis=2)


def core():
    y, x = np.mgrid[0:SIZE, 0:SIZE] + 0.5
    r = np.hypot(x - C, y - C)
    pic = np.zeros((SIZE, SIZE, 4))
    pic = over(pic, 0.62 * np.clip(1 - (r / 178) ** 2, 0, 1), (28, 112, 150))
    pic = over(pic, 0.3 * arc(150, 1.6, 0, 360), (98, 224, 255))
    return pic


def turning_ring():
    """The hub's inner ring: crimson and dim blue. The app turns it only while an AI is working."""
    pic = np.zeros((SIZE, SIZE, 4))
    for a in (0, 120, 240):
        pic = over(pic, arc(172, 7, a + 8, a + 78, 9, 0.35), (196, 32, 58))
        pic = over(pic, arc(172, 7, a + 84, a + 112), (62, 134, 168))
    return pic


def rgba_image(pic):
    return Image.fromarray((np.clip(pic, 0, [255, 255, 255, 1]) * [1, 1, 1, 255]).round().astype(np.uint8))


def ground(width, height, cx, cy, reach):
    y, x = np.mgrid[0:height, 0:width]
    d = np.clip(np.hypot(x - cx, y - cy) / reach, 0, 1)[..., None]
    rgb = GROUND + (np.array([15, 44, 68.0]) - GROUND) * (1 - d) ** 1.6
    # A little crimson in the far corner, like the hub.
    corner = np.clip(1 - np.hypot((x - width) / (0.42 * width), y / (0.6 * height)), 0, 1)[..., None]
    rgb += np.array([58, 4, 14.0]) * corner ** 1.5
    rgb += np.random.default_rng(1).random((height, width, 1)) - 0.5   # hides banding on big TVs
    return rgb


def paste_core(rgb, pic, cx, cy, size):
    art = np.asarray(rgba_image(pic).resize((size, size), Image.LANCZOS), float)
    y, x = cy - size // 2, cx - size // 2
    a = art[..., 3:] / 255
    rgb[y:y + size, x:x + size] = art[..., :3] * a + rgb[y:y + size, x:x + size] * (1 - a)


def as_image(rgb):
    return Image.fromarray(np.clip(rgb, 0, 255).round().astype(np.uint8))


def draw_art(images):
    ring = images / "ring"
    ring.mkdir(parents=True)
    boxes = {}
    for i in range(60):
        big = i % 5 == 0
        a = arc(203, 20 if big else 11, i * 6 - (0.55 if big else 0.32), i * 6 + (0.55 if big else 0.32))
        boxes[f"minute-{i}"] = save_alpha(a, ring / f"minute-{i}.png")
    for n in range(1, MAX_PROJECTS + 1):
        half = 180 / n - (0 if n == 1 else 2.2)
        for i in range(n):
            mid = i * 360 / n
            for kind, a in (("dim", arc(270, 6, mid - half, mid + half)),
                            ("lit", arc(270, 16, mid - half, mid + half, 20, 0.5)),
                            ("work", arc(243, 7, mid - half, mid + half, 11, 0.5))):
                boxes[f"{kind}-{n}-{i}"] = save_alpha(a, ring / f"{kind}-{n}-{i}.png")
    (images / "art.json").write_text(json.dumps(boxes))

    y, x = np.mgrid[0:20, 0:20] + 0.5
    save_alpha(np.clip(9.5 - np.hypot(x - 10, y - 10), 0, 1), images / "dot.png", (0, 0, 20, 20))

    rgba_image(core()).save(images / "core.png")
    rgba_image(turning_ring()).save(images / "spin.png")
    as_image(ground(1920, 1080, 520, 556, 1250)).save(images / "ground.jpg", quality=92, subsampling=0)

    splash = ground(1920, 1080, 960, 540, 1100)
    for part in (core(), turning_ring()):
        paste_core(splash, part, 960, 540, 760)
    splash = as_image(splash)
    splash.save(images / "splash_fhd.jpg", quality=90)
    splash.resize((1280, 720), Image.LANCZOS).save(images / "splash_hd.jpg", quality=90)
    splash.resize((720, 480), Image.LANCZOS).save(images / "splash_sd.jpg", quality=90)

    icon = ground(1080, 810, 540, 405, 640)
    for part in (core(), turning_ring()):
        paste_core(icon, part, 540, 405, 806)
    icon = as_image(icon)
    icon.resize((540, 405), Image.LANCZOS).save(images / "icon_fhd.png")
    icon.resize((290, 218), Image.LANCZOS).save(images / "icon_hd.png")


def live_config():
    site = (HERE.parent / "config.js").read_text()
    url = re.search(r'supabaseUrl:\s*"([^"]+)"', site)[1]
    key = re.search(r'supabaseKey:\s*"([^"]+)"', site)[1]
    if not key.startswith("sb_publishable_"):
        raise SystemExit("config.js does not hold a publishable key. Stopping.")
    path = HERE / "private" / "tv-key.txt"
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        path.write_text(secrets.token_urlsafe(32))
    device = path.read_text().strip()
    print("Key hash for the hub (safe to share):", hashlib.sha256(device.encode()).hexdigest())
    return {"mode": "live", "url": url + "/rest/v1/rpc/tv_feed", "apiKey": key, "deviceKey": device}


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--live", action="store_true")
    ask.add_argument("--sample", type=Path, default=HERE / "sample.json")
    options = ask.parse_args()

    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(HERE / "app", OUT)
    # Drawing takes about 15 seconds, so keep the result until this file changes.
    art = HERE / "dist" / ("art-" + hashlib.sha256(Path(__file__).read_bytes()).hexdigest()[:12])
    if not (art / "done").exists():
        shutil.rmtree(art, ignore_errors=True)
        draw_art(art / "images")
        (art / "done").touch()
    shutil.copytree(art / "images", OUT / "images")
    data = OUT / "data"
    data.mkdir()
    if options.live:
        config = live_config()
    else:
        config = {"mode": "sample"}
        (data / "sample.json").write_text(options.sample.read_text())
    (data / "config.json").write_text(json.dumps(config))

    target = HERE / "dist" / ("jarvis-roku-live.zip" if options.live else "jarvis-roku.zip")
    target.unlink(missing_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(OUT.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(OUT).as_posix())
    print(f"{target} ({target.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
