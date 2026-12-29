"""Presses keys and scrolls on this laptop for a few fixed commands. Nothing said is ever run as a program."""
import ctypes, sys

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
