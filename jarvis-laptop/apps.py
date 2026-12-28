"""Opens apps on this laptop: anything in its Start menu, and nothing else. What was said is only compared with the names there, never run."""
import difflib, json, re, subprocess, sys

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
