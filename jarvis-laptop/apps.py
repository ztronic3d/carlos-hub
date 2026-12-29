"""Opens apps on this laptop: anything in its Start menu, and nothing else. What was said is only compared with the names there, never run."""
import ctypes, difflib, json, os, re, subprocess, sys, time, webbrowser
from pathlib import Path

NICKNAMES = {"vs code": "visual studio code", "files": "file explorer"}
EXTRAS = {"uninstall", "uninstaller", "help", "readme", "documentation", "manual", "website"}     # an app's leftovers in the Start menu
NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
START_MENU = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-StartApps | Select-Object Name, AppID)"


def words(text):
    return re.findall(r"[a-z0-9]+", text.lower().replace("+", " plus "))


def spoken(text):
    """"Spotify app on my laptop" and "spotify" are the same request."""
    text = re.sub(r"\s+app$", "", re.sub(r"\s+on (?:my|the|this) (?:laptop|computer)$", "", text.strip().lower()))
    return NICKNAMES.get(text, text)


def same(wanted, names):
    return next((n for n in names if words(n) == words(spoken(wanted))), None)


def installed():
    done = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", START_MENU],
                          capture_output=True, timeout=30, creationflags=NO_WINDOW, check=True)
    return json.loads(done.stdout.decode("utf-8-sig") or "[]")


def find(menu, wanted):
    """The apps it could be, and if Jarvis is sure enough to open one without asking."""
    want = words(spoken(wanted))
    said, by_name = "".join(want), {}
    if not said:
        return [], False
    for app in menu:
        if not set(words(app["Name"])) & EXTRAS - set(want):
            by_name.setdefault("".join(words(app["Name"])), app)
    if said in by_name:
        return [by_name[said]], True
    part = [a for n, a in by_name.items() if set(want) <= set(words(a["Name"])) or (len(said) > 3 and n.startswith(said))]
    if part:
        return part, len(part) == 1
    # speech gets names slightly wrong: "bamboo studio" is Bambu Studio
    close = difflib.get_close_matches(said, [n for n in by_name if n], n=3, cutoff=0.65)
    sure = bool(close) and difflib.SequenceMatcher(None, said, close[0]).ratio() >= 0.85
    return [by_name[n] for n in (close[:1] if sure else close)], sure


def launch(app):
    subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + app["AppID"]])


def open_app(wanted):
    """Open one app and give back what to say."""
    found, sure = find(installed(), wanted)
    if not found:
        return f"I can't find {spoken(wanted)} on this laptop."
    if not sure:
        names = [a["Name"] for a in found[:4]]
        return f"Did you mean {', or '.join(names)}? Say open and its whole name."
    launch(found[0])
    return f"Opening {found[0]['Name']}."


MODELS = {".stl", ".3mf", ".obj"}
SKIP = {"appdata", "node_modules", "program files", "windows", "$recycle.bin"}


def model_files(home, seconds=20):
    """Every 3D model in Zara's own folders, newest first."""
    found, end = [], time.monotonic() + seconds
    for folder, inside, files in os.walk(home):
        inside[:] = [d for d in inside if d.lower() not in SKIP and not d.startswith(".")]
        found += [Path(folder) / f for f in files if Path(f).suffix.lower() in MODELS]
        if time.monotonic() > end:
            break
    return sorted(found, key=lambda f: f.stat().st_mtime if f.exists() else 0, reverse=True)


def find_models(files, wanted, home):
    """The files it could be. A file's own name counts first, then the folders it is in."""
    want = words(re.sub(r"\b(?:file|model|stl|3mf|obj|the|my)\b", " ", wanted.lower()))
    if not want:
        return []
    named = lambda f: "".join(words(f.stem))
    exact = [f for f in files if named(f) == "".join(want)]
    in_name = [f for f in files if all(w in named(f) for w in want)]
    in_path = [f for f in files if all(w in "".join(words(str(f.relative_to(home).with_suffix("")))) for w in want)]
    found = exact or in_name or in_path
    if not found:
        close = difflib.get_close_matches("".join(want), [named(f) for f in files], n=3, cutoff=0.7)
        found = [f for f in files if named(f) in close]
    one_each = {}
    for f in found:                          # the same name twice: the newest one
        one_each.setdefault(f.name.lower(), f)
    return list(one_each.values())


def closest(files, wanted):
    """Names to offer when nothing fits: the ones sharing the most words with what was heard, even misheard a little."""
    want = [w for w in words(wanted) if len(w) > 3]
    def score(f):
        have = words(f.stem) + words(f.parent.name)
        return sum(max((difflib.SequenceMatcher(None, w, h).ratio() for h in have if len(h) > 2), default=0) >= 0.75 for w in want)
    ranked = sorted(((score(f), f.stem) for f in files), key=lambda x: -x[0])     # newest first among equals
    return list(dict.fromkeys(name for points, name in ranked if points))[:3]


def cura_program():
    for root in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData"):
        base = Path(os.environ.get(root) or "nowhere")
        for folder in sorted(base.glob("*Cura*"), reverse=True) + sorted((base / "Programs").glob("*Cura*"), reverse=True):
            for name in ("UltiMaker-Cura.exe", "Ultimaker-Cura.exe", "Cura.exe"):
                if (folder / name).exists():
                    return folder / name
    return None


def open_in_cura(wanted, home=None):
    """Open one model in Cura and give back what to say. It never slices or prints."""
    home = home or Path.home()
    found = find_models(model_files(home), wanted, home)
    if not found:
        near = closest(model_files(home), wanted)
        if near:
            return f"I can't find {wanted}. The closest are {', and '.join(near)}. Say open, one of those names, in Cura."
        return f"I can't find a 3D model called {wanted} on this laptop."
    if len(found) > 1:
        return f"I found {len(found)}. The newest are {', and '.join(f.stem for f in found[:3])}. Which one? Say open, its whole name, in Cura."
    program = cura_program()
    if not program:
        return "I found it, but I can't find Cura on this laptop."
    subprocess.Popen([str(program), str(found[0])])
    return f"Opening {found[0].stem} in Cura. Printing is up to you."


HUB_TITLE = "Zara's Hub"             # what the browser calls the window when the hub is the tab in front
NOT_PAGES = {"next", "back", "up", "down", "top", "bottom", "reload"}


def hub_window(user32):
    found = []

    def look(window, _):
        title = ctypes.create_unicode_buffer(200)
        user32.GetWindowTextW(window, title, 200)
        if user32.IsWindowVisible(window) and title.value.startswith(HUB_TITLE):
            found.append(window)
        return True
    kind = getattr(ctypes, "WINFUNCTYPE", ctypes.CFUNCTYPE)(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    user32.EnumWindows(kind(look), 0)
    return found[0] if found else None


def show_hub(url, page, user32=None, browse=None):
    """Put the hub on the screen, so Zara sees it change. It only follows a command while it can be seen. False if there is nothing to show."""
    if user32 is None and sys.platform == "win32":
        user32 = ctypes.windll.user32
    window = hub_window(user32) if user32 else None
    if window:
        if user32.IsIconic(window):
            user32.ShowWindow(window, 9)          # un-minimize
        user32.keybd_event(0x12, 0, 0, 0)         # a tap of Alt, or Windows won't let another program come forward
        user32.keybd_event(0x12, 0, 2, 0)
        user32.SetForegroundWindow(window)
        return True
    if page in NOT_PAGES:
        return False
    (browse or webbrowser.open)(f"{url}/#{page}")
    return True
