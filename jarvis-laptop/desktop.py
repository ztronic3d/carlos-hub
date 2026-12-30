"""Presses keys and scrolls on this laptop for a few fixed commands. Nothing said is ever run as a program."""
import ctypes, subprocess, sys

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


# The screen the pointer is on, with a ring around the pointer, made small. Windows' own tools; nothing to install.
SHOT = """
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type 'using System.Runtime.InteropServices; public class Dpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][Dpi]::SetProcessDPIAware()
$at=[System.Windows.Forms.Cursor]::Position
$b=[System.Windows.Forms.Screen]::FromPoint($at).Bounds
$full=New-Object System.Drawing.Bitmap $b.Width,$b.Height
$g=[System.Drawing.Graphics]::FromImage($full)
$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size)
$pen=New-Object System.Drawing.Pen ([System.Drawing.Color]::OrangeRed),5
$g.DrawEllipse($pen,$at.X-$b.X-28,$at.Y-$b.Y-28,56,56)
$w=[Math]::Min(1600,$b.Width); $h=[int]($b.Height*$w/$b.Width)
$small=New-Object System.Drawing.Bitmap $full,$w,$h
$codec=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}
$how=New-Object System.Drawing.Imaging.EncoderParameters 1
$how.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality),70L
$mem=New-Object System.IO.MemoryStream
$small.Save($mem,$codec,$how)
[Console]::Out.Write([Convert]::ToBase64String($mem.ToArray()))
"""


def screen_picture():
    """A JPEG of the screen as base64, or None. It goes to Jarvis with the question and is not kept anywhere."""
    if sys.platform != "win32":
        return None
    done = subprocess.run(["powershell", "-NoProfile", "-Command", SHOT], capture_output=True, timeout=20, creationflags=0x08000000)
    text = done.stdout.decode("ascii", "ignore").strip()
    return text if 1000 < len(text) < 1_400_000 else None
