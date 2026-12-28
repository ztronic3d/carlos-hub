"""Opens apps on this laptop. Only the ones on Zara's list: what was said is looked up there and never run."""
import json, re, subprocess, sys

# What Zara says = the app's name in the Start menu. Add your own lines.
APPS = {
}

NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
START_MENU = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-StartApps | Select-Object Name, AppID)"


def flat(text):
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def spoken(text):
    """"Spotify app on my laptop" and "spotify" are the same request."""
    return re.sub(r"\s+app$", "", re.sub(r"\s+on (?:my|the|this) (?:laptop|computer)$", "", text.strip().lower()))


def on_list(wanted, names):
    return next((n for n in names if flat(n) == flat(spoken(wanted))), None)


def installed():
    done = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", START_MENU],
                          capture_output=True, timeout=30, creationflags=NO_WINDOW, check=True)
    return json.loads(done.stdout.decode("utf-8-sig") or "[]")


def pick(menu, title):
    """The Start menu's entry for an app. A longer name also counts: "Fusion" finds "Fusion 360", never its uninstaller."""
    want = flat(title)
    fits = [a for a in menu if flat(a["Name"]).startswith(want) and "uninstall" not in a["Name"].lower()]
    return min(fits, key=lambda a: len(a["Name"]), default=None)


def launch(app):
    subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + app["AppID"]])


def open_app(said):
    """Open one app from the list and give back what to say."""
    app = pick(installed(), APPS[said])
    if not app:
        return f"I can't find {APPS[said]} on this laptop. It has to be in your Start menu."
    launch(app)
    return f"Opening {APPS[said]}."
