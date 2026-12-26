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
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
OUT = HERE / "dist" / "app"
SIZE, C = 640, 320          # every ring picture shares this square, with the core in its middle
R = 230                     # the unit all ring sizes come from, as in the hub
CORE = (960, 476)           # where the core sits on the 1920x1080 screen
MAX_PROJECTS = 12
BACK = np.array([2, 6, 12.0])
ICE, CYAN, DIM, RED = (217, 246, 255), (88, 207, 242), (43, 111, 142), (196, 32, 58)
BALL, SMALL = 380, 286      # ball frames, and the smaller ones for the short weave-in
TURN, WEAVE = 40, 20        # frame counts
FOLD = 5                    # the ball repeats five times around, so a fifth of a turn loops cleanly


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


def rgba_image(pic):
    return Image.fromarray((np.clip(pic, 0, [255, 255, 255, 1]) * [1, 1, 1, 255]).round().astype(np.uint8))


def bands(parts):
    pic = np.zeros((SIZE, SIZE, 4))
    for radius, start, length, width, color, strength in parts:
        pic = over(pic, strength * arc(R * radius, width, start, start + length, 5, 0.3), color)
    return pic


def ball_arcs():
    """Broken arcs lying on two shells: the hub's woven ball, repeated around its axis."""
    rng = np.random.default_rng(7)
    arcs = []
    for i in range(30):
        height = math.cos(rng.random() * math.pi) * 0.92
        a, length = rng.random() * math.tau, 0.35 + rng.random() * 1.9
        ax, ay, weight = rng.random() * math.tau, rng.random() * math.tau, rng.random()
        t = a + np.linspace(0, 1, 17) * length
        c = math.sqrt(1 - height ** 2)
        x, y, z = c * np.cos(t), np.full(17, height), c * np.sin(t)
        y, z = y * math.cos(ax) - z * math.sin(ax), y * math.sin(ax) + z * math.cos(ax)
        for k in range(FOLD):
            q = ay + k * math.tau / FOLD
            points = np.stack([x * math.cos(q) + z * math.sin(q), y, -x * math.sin(q) + z * math.cos(q)])
            arcs.append((points * (0.72 if i % 3 == 0 else 1), weight, rng.random()))
    return arcs


def ball(arcs, turn, grown, size):
    big = size * 3
    scale = R * 0.63 * big / BALL
    lines = Image.new("RGBA", (big, big), (*CYAN, 0))
    pen = ImageDraw.Draw(lines)
    tilt, jobs = 0.38, []
    for points, weight, late in arcs:
        done = min(max((grown * 1.9 - late * 0.9) / 1.0, 0), 1)
        count = int(round(16 * (1 - (1 - done) ** 3))) + 1
        if count < 2:
            continue
        x = points[0] * math.cos(turn) + points[2] * math.sin(turn)
        z = -points[0] * math.sin(turn) + points[2] * math.cos(turn)
        y, z = points[1] * math.cos(tilt) - z * math.sin(tilt), points[1] * math.sin(tilt) + z * math.cos(tilt)
        k = 2.9 / (2.9 - z) * scale
        jobs.append((z[8], weight, count, big / 2 + x * k, big / 2 + y * k, z))
    for depth, weight, count, x, y, z in sorted(jobs, key=lambda j: j[0]):
        near = (depth + 1) / 2
        strong = weight > 0.86
        width = (2.6 if strong else 1.5 if weight > 0.5 else 1.0) * big / BALL
        color = (*(ICE if strong else CYAN), int(255 * (0.16 + 0.84 * near * near)))
        pen.line(list(zip(x[:count], y[:count])), fill=color, width=max(1, round(width)), joint="curve")
        if weight > 0.45 and z[count - 1] > -0.2:
            s = 1.5 * (0.5 + near) * big / BALL
            px, py = x[count - 1], y[count - 1]
            pen.rectangle([px - s, py - s, px + s, py + s], fill=(*ICE, int(255 * (0.3 + 0.7 * near))))
    lines = lines.resize((size, size), Image.BOX)
    quarter = lines.resize((size // 4, size // 4), Image.BOX).filter(ImageFilter.GaussianBlur(1.6)).resize((size, size), Image.BICUBIC)
    y, x = np.mgrid[0:size, 0:size] + 0.5
    r = np.hypot(x - size / 2, y - size / 2) / (R * 0.69 * size / BALL)
    pic = np.zeros((size, size, 4))
    pic = over(pic, 0.55 * grown * np.clip(1 - r ** 2, 0, 1), (20, 110, 150))
    pic = over(pic, 1.3 * np.asarray(quarter, float)[..., 3] / 255, CYAN)
    top = np.asarray(lines, float)
    pic = over(pic, top[..., 3] / 255, top[..., :3])
    # A calm spot in the middle so the number stays readable.
    pic = over(pic, 0.8 * grown * np.exp(-(r / 0.56) ** 4), (4, 30, 46))
    return rgba_image(pic)


def small_png(picture, path):
    picture.quantize(96, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(path)


def ground(width, height, cx, cy, reach):
    y, x = np.mgrid[0:height, 0:width]
    d = np.hypot(x - cx, y - cy) / reach
    glow = np.interp(d, [0, 0.35, 1], [1, 0.42, 0])[..., None]
    rgb = BACK + (np.array([9, 46, 68.0]) - BACK) * glow
    rng = np.random.default_rng(4)
    for px, py, near in rng.random((60, 3)):                      # dust in the light
        size = 1.2 + near ** 2 * 9
        x0, y0 = int(px * width), int(py * height)
        ys, xs = slice(max(y0 - 32, 0), y0 + 32), slice(max(x0 - 32, 0), x0 + 32)
        spot = np.exp(-((x[ys, xs] - x0) ** 2 + (y[ys, xs] - y0) ** 2) / size ** 2)[..., None]
        rgb[ys, xs] += spot * (0.42 - 0.3 * near) * np.array(CYAN)
    return rgb + rng.random((height, width, 1)) - 0.5             # hides banding on big TVs


def paste(rgb, picture, cx, cy, size):
    art = np.asarray(picture.resize((size, size), Image.LANCZOS), float)
    y, x = cy - size // 2, cx - size // 2
    a = art[..., 3:] / 255
    rgb[y:y + size, x:x + size] = art[..., :3] * a + rgb[y:y + size, x:x + size] * (1 - a)


def as_image(rgb):
    return Image.fromarray(np.clip(rgb, 0, 255).round().astype(np.uint8))


def projector():
    """The light under the core that seems to hold it up."""
    w, h, k = 640, 330, 3
    beam = Image.new("L", (w, h), 0)
    cx, top, base = w / 2, 0, 258
    y, x = np.mgrid[0:h, 0:w] + 0.5
    half = np.interp(y, [top, base], [R * 1.15, R * 0.42])
    alpha = np.where(y < base, 0.13 * y / base, 0) * np.clip((half - np.abs(x - cx)) / 5, 0, 1)
    pic = over(np.zeros((h, w, 4)), alpha, CYAN)
    for reach, width, color, strength in ((1.2, 1.4, DIM, 0.6), (0.8, 1.4, DIM, 0.9), (0.52, 1.4, CYAN, 0.7), (0.42, 3, ICE, 0.95)):
        line = Image.new("L", (w * k, h * k), 0)
        rx, ry = R * reach * k, R * reach * 0.13 * k
        ImageDraw.Draw(line).ellipse([cx * k - rx, base * k - ry, cx * k + rx, base * k + ry], outline=255, width=round(width * k))
        line = line.resize((w, h), Image.BOX)
        if color == ICE:
            soft = line.filter(ImageFilter.GaussianBlur(7))
            pic = over(pic, np.asarray(soft, float) / 255 * 1.6, CYAN)
        pic = over(pic, np.asarray(line, float) / 255 * strength, color)
    return rgba_image(pic)


def draw_art(images):
    ring = images / "ring"
    ring.mkdir(parents=True)
    boxes = {}
    for i in range(60):
        big = i % 5 == 0
        half = 0.42 if big else 0.26
        a = arc(R * (0.93 if big else 0.915), R * (0.06 if big else 0.03), i * 6 - half, i * 6 + half)
        boxes[f"minute-{i}"] = save_alpha(a, ring / f"minute-{i}.png")
    for n in range(1, MAX_PROJECTS + 1):
        half = 180 / n - (0 if n == 1 else 2)
        for i in range(n):
            mid = i * 360 / n
            for kind, a in (("dim", np.maximum(arc(R * 1.06, 3, mid - half, mid + half), 0.55 * arc(R * 1.19, 1.3, mid - half, mid + half))),
                            ("lit", np.maximum(arc(R * 1.06, 10, mid - half, mid + half, 13, 0.42), 0.4 * arc(R * 1.19, 1.3, mid - half, mid + half))),
                            ("work", arc(R * 1.01, 4, mid - half, mid + half, 7, 0.4))):
                boxes[f"{kind}-{n}-{i}"] = save_alpha(a, ring / f"{kind}-{n}-{i}.png")
    (images / "art.json").write_text(json.dumps(boxes))

    # Uneven bands. The app turns them, in opposite directions, only while an AI is working.
    rgba_image(bands([(.76, 0, 70, 4, CYAN, .7), (.76, 95, 48, 1.4, CYAN, .8), (.76, 170, 120, 1.4, DIM, 1),
                      (.845, 60, 24, 3.5, RED, 1), (.845, 240, 24, 3.5, RED, 1)])).save(images / "bands-a.png")
    rgba_image(bands([(.80, 20, 150, 1.4, CYAN, .5), (.80, 200, 34, 6, DIM, 1), (.80, 250, 60, 1.4, ICE, .6)])).save(images / "bands-b.png")

    arcs = ball_arcs()
    step = math.tau / FOLD / TURN
    for i in range(TURN):
        small_png(ball(arcs, i * step, 1, BALL), images / f"ball-{i}.png")
    for i in range(WEAVE):
        small_png(ball(arcs, (i - WEAVE) * step, (i + 1) / (WEAVE + 1), SMALL), images / f"weave-{i}.png")

    projector().save(images / "projector.png")
    y, x = np.mgrid[0:20, 0:20] + 0.5
    save_alpha(np.clip(9.5 - np.hypot(x - 10, y - 10), 0, 1), images / "dot.png", (0, 0, 20, 20))
    fade = np.tile(np.linspace(0.20, 0.05, 420), (8, 1))
    save_alpha(fade, images / "panel.png", (0, 0, 420, 8), (40, 150, 195))
    # Thin lines from the panels: the top two reach the ring, the low two reach the projector light.
    for name, size, points in (("top", (240, 70), [(0, 0), (80, 0), (218, 56)]), ("short", (240, 70), [(0, 0), (80, 0)]),
                               ("low", (240, 240), [(0, 0), (24, 0), (205, 222)])):
        line = Image.new("L", (size[0] * 3, size[1] * 3), 0)
        ImageDraw.Draw(line).line([((px + 4) * 3, (py + 4) * 3) for px, py in points], fill=255, width=6, joint="curve")
        a = np.asarray(line.resize(size, Image.BOX), float) / 255
        save_alpha(a, images / f"line-left-{name}.png", (0, 0, *size))
        save_alpha(a[:, ::-1], images / f"line-right-{name}.png", (0, 0, *size))

    as_image(ground(1920, 1080, *CORE, 1150)).save(images / "ground.jpg", quality=92, subsampling=0)
    parts = [Image.open(images / "bands-a.png"), Image.open(images / "bands-b.png")]
    centre = ball(arcs, 0, 1, BALL)
    splash = as_image(ground(1920, 1080, *CORE, 1150))
    splash.save(images / "splash_fhd.jpg", quality=88)
    splash.resize((1280, 720), Image.LANCZOS).save(images / "splash_hd.jpg", quality=88)
    splash.resize((720, 480), Image.LANCZOS).save(images / "splash_sd.jpg", quality=88)

    icon = ground(1080, 810, 540, 405, 640)
    for part in parts:
        paste(icon, part, 540, 405, 806)
    paste(icon, centre, 540, 405, int(BALL * 806 / SIZE))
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
    # Drawing takes about half a minute, so keep the result until this file changes.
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
