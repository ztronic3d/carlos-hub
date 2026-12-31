"""Presses keys and scrolls on this laptop for a few fixed commands. Nothing said is ever run as a program."""
import base64, ctypes, io, sys

WIN, CTRL, ALT, SHIFT, TAB, ESC, D, M, T, W, C, V, F4, F5, UP, DOWN = 0x5B, 0x11, 0x12, 0x10, 0x09, 0x1B, 0x44, 0x4D, 0x54, 0x57, 0x43, 0x56, 0x73, 0x74, 0x26, 0x28
MUTE, VOLUME_DOWN, VOLUME_UP, NEXT, PREVIOUS, PLAY, SNAPSHOT = 0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB3, 0x2C
KEYUP, UNICODE, WHEEL = 0x0002, 0x0004, 0x0800
KEYS = {
    "minimize_all": [(WIN, D)], "minimize": [(WIN, DOWN), (WIN, DOWN)], "maximize": [(WIN, UP)],
    "close_tab": [(CTRL, W)], "close_window": [(ALT, F4)], "new_tab": [(CTRL, T)], "switch_window": [(ALT, TAB)],
    "volume_up": [(VOLUME_UP,)] * 5, "volume_down": [(VOLUME_DOWN,)] * 5, "mute": [(MUTE,)],
    "play_pause": [(PLAY,)], "next_track": [(NEXT,)], "previous_track": [(PREVIOUS,)],
    "screenshot": [(WIN, SNAPSHOT)], "refresh": [(F5,)], "copy": [(CTRL, C)], "paste": [(CTRL, V)],
}


def chord(user32, keys):
    for key in keys:
        user32.keybd_event(key, 0, 0, 0)
    for key in reversed(keys):
        user32.keybd_event(key, 0, KEYUP, 0)


def type_text(user32, text):
    """Type the words where the cursor is. Never presses Enter, so nothing gets sent."""
    units = " ".join(text.split()).encode("utf-16-le")
    for i in range(0, len(units), 2):
        unit = int.from_bytes(units[i:i + 2], "little")
        user32.keybd_event(0, unit, UNICODE, 0)
        user32.keybd_event(0, unit, UNICODE | KEYUP, 0)


def do(command, user32=None):
    """Do it. False if this laptop doesn't know how."""
    if user32 is None:
        if sys.platform != "win32":
            return False
        user32 = ctypes.windll.user32
    what = command.get("do")
    if what == "type":
        type_text(user32, command.get("text", ""))
    elif what in ("scroll_down", "scroll_up"):
        user32.mouse_event(WHEEL, 0, 0, -720 if what == "scroll_down" else 720, 0)
    elif what == "lock":
        user32.LockWorkStation()
    elif what in KEYS:
        for keys in KEYS[what]:
            chord(user32, keys)
    else:
        return False
    return True


# ---------- the talk key: hold Ctrl+Alt+J ----------
def talk_key_held(user32=None):
    if user32 is None:
        if sys.platform != "win32":
            return False
        user32 = ctypes.windll.user32
    return all(user32.GetAsyncKeyState(key) & 0x8000 for key in (CTRL, ALT, ord("J")))


# The screen the pointer is on, with a ring around the pointer, made small. Taken with Pillow, inside Jarvis.
def monitor_at_pointer(user32):
    """The pointer, and the edges of the screen it is on."""
    class Point(ctypes.Structure):
        _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]
    class Rect(ctypes.Structure):
        _fields_ = [(n, ctypes.c_long) for n in ("left", "top", "right", "bottom")]
    class Info(ctypes.Structure):
        _fields_ = [("size", ctypes.c_ulong), ("screen", Rect), ("work", Rect), ("flags", ctypes.c_ulong)]
    user32.SetProcessDPIAware()                  # so a zoomed screen is measured in real pixels
    at, info = Point(), Info()
    info.size = ctypes.sizeof(Info)
    user32.GetCursorPos(ctypes.byref(at))
    user32.MonitorFromPoint.restype = ctypes.c_void_p
    user32.GetMonitorInfoW(ctypes.c_void_p(user32.MonitorFromPoint(at, 2)), ctypes.byref(info))
    r = info.screen
    return (at.x, at.y), (r.left, r.top, r.right, r.bottom)


def picture_of(image, pointer):
    """Ring the pointer, shrink, and give back the JPEG as base64."""
    from PIL import ImageDraw
    image = image.convert("RGB")
    x, y = pointer
    ImageDraw.Draw(image).ellipse((x - 28, y - 28, x + 28, y + 28), outline=(255, 69, 0), width=5)
    image.thumbnail((1600, 1600))
    out = io.BytesIO()
    image.save(out, "JPEG", quality=70)
    return base64.b64encode(out.getvalue()).decode()


def screen_picture():
    """A JPEG of the screen as base64, or None. It goes to Jarvis with the question and is not kept anywhere."""
    if sys.platform != "win32":
        return None
    from PIL import ImageGrab
    (x, y), box = monitor_at_pointer(ctypes.windll.user32)
    text = picture_of(ImageGrab.grab(bbox=box, all_screens=True), (x - box[0], y - box[1]))
    return text if len(text) < 1_400_000 else None
