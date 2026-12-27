"""Zara's room, through Home Assistant: the TV, plugs and lights. No AI here, only fixed commands.

Home Assistant is only reachable on Zara's own devices (Tailscale), so this laptop talks to it directly.
Its address and token are the two lines of home-key.txt, which setup.ps1 -Room makes. They never leave this laptop.
The Echo uses this file too: jarvis-home copies it into Home Assistant and swaps call() for a direct one.
"""
import json, re, urllib.error, urllib.request
from pathlib import Path

KEY = Path(__file__).resolve().parent / "home-key.txt"
STEPS = 3                                # one press of volume is hard to hear
DEAD = ("unavailable", "unknown")
DONE = {"pause": "Paused.", "play": "Playing.", "mute": "I pressed mute on the TV.", "unmute": "I pressed mute on the TV.",
        "up": "Turned it up.", "down": "Turned it down.", "home": "Home screen.", "back": "Back."}


class Problem(Exception):
    """Something to tell Zara, in plain words."""


def call(path, body=None):
    if not KEY.exists():
        raise Problem("Your room isn't connected on this laptop yet.")
    address, token = KEY.read_text().split()
    req = urllib.request.Request(f"{address}/api/{path}", None if body is None else json.dumps(body).encode(),
                                 {"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise Problem("Home Assistant refused my key. Run the room setup again.") from e
        raise Problem("Home Assistant couldn't do that. The device may be off.") from e
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise Problem("I can't reach Home Assistant. Check that Tailscale is on here and the HP is on.") from e


def press(entity, service, **more):
    call(f"services/{entity['entity_id'].split('.')[0]}/{service}", {"entity_id": entity["entity_id"], **more})


def name(entity):
    return entity["attributes"].get("friendly_name") or entity["entity_id"]


def words(text):
    text = re.sub(r"\blights?\b|\blamps?\b", "lamp", text.lower().replace("+", " plus"))
    return re.findall(r"[a-z0-9]+", re.sub(r"\b(the|my)\b", "", text))


def find_tv(things):
    players = [t for t in things if t["entity_id"].startswith("media_player.")]
    tvs = [t for t in players if t["attributes"].get("device_class") == "tv"] or [t for t in players if "tv" in words(name(t))]
    if not tvs:
        raise Problem("I can't find your TV in Home Assistant.")
    if tvs[0]["state"] in DEAD:
        raise Problem("Your TV isn't answering. It may be unplugged or off the Wi-Fi.")
    return tvs[0]


def find(things, wanted):
    """The switch or light Zara means. None if there isn't one."""
    if wanted == "tv":
        return find_tv(things)
    want = words(wanted)
    fits = [t for t in things if t["entity_id"].split(".")[0] in ("switch", "light") and want and set(want) <= set(words(name(t)))]
    if not fits:
        return None
    # a plug also brings extras like "Lamp Child lock", so the shortest name is the plug itself
    least = min(len(words(name(t))) for t in fits)
    fits = [t for t in fits if len(words(name(t))) == least]
    if len({tuple(words(name(t))) for t in fits}) > 1:
        raise Problem(f"Which one: {', or '.join(name(t) for t in fits)}? Say the whole command with its name.")
    if fits[0]["state"] in DEAD:
        raise Problem(f"{name(fits[0])} isn't answering. Check that it's plugged in.")
    return fits[0]


def find_app(tv, wanted):
    apps, want = tv["attributes"].get("source_list") or [], "".join(words(wanted))
    flat = {app: "".join(words(app)) for app in apps}
    return (next((a for a in apps if flat[a] == want), None)
            or next((a for a in apps if len(want) > 2 and flat[a].startswith(want)), None)
            or next((a for a in apps if want and set(words(wanted)) <= set(words(a))), None))


def open_app(tv, app):
    if tv["state"] in ("standby", "off"):
        press(tv, "turn_on")
    press(tv, "select_source", source=app)
    return f"Opening {app} on the TV."


def switch(things, on, wanted):
    try:
        thing = find(things, wanted)
        if thing:
            press(thing, "turn_on" if on else "turn_off")
            return f"{'TV' if wanted == 'tv' else name(thing)} {'on' if on else 'off'}."
        app = None
        if on:                               # "turn on Netflix"
            try:
                tv = find_tv(things)
                app = find_app(tv, wanted)
            except Problem:
                pass
        return open_app(tv, app) if app else f"I don't have {wanted} in Home Assistant."
    except Problem as e:                     # one failing must not stop the others
        return str(e)


def status(thing, wanted):
    if wanted != "tv":
        return f"{name(thing)} is {thing['state']}."
    now, app = thing["state"], thing["attributes"].get("app_name") or thing["attributes"].get("source")
    if now in ("standby", "off"):
        return "The TV is off."
    if now in ("idle", "home"):              # idle is Roku's screensaver
        return "The TV is on, but nothing is playing."
    title = thing["attributes"].get("media_title")
    return f"The TV is on{f', showing {title}' if title else ''}{f' in {app}' if app and title else f', on {app}' if app else ''}{', paused' if now == 'paused' else ''}."


def do(command):
    """Do one room command from Jarvis's brain and give back what to say."""
    what, wanted, things = command["do"], command["what"], call("states")
    if what in ("on", "off"):
        return " ".join(dict.fromkeys(switch(things, what == "on", w) for w in wanted))
    if what == "status":
        thing = find(things, wanted[0])
        return status(thing, wanted[0]) if thing else f"I don't have {wanted[0]} in Home Assistant."
    tv = find_tv(things)
    if what == "app":
        app = find_app(tv, wanted[0])
        return open_app(tv, app) if app else f"I can't find {wanted[0]} in the TV's apps. I can open apps, but I can't pick a show."
    if tv["state"] in ("standby", "off"):
        return "The TV is off."
    if what in ("up", "down"):
        for _ in range(command.get("steps") or STEPS):
            press(tv, f"volume_{what}")
    elif what in ("mute", "unmute"):         # a Roku TV only has one mute button, and never says if it is muted
        press(tv, "volume_mute", is_volume_muted=what == "mute")
    elif what == "home":
        press(tv, "select_source", source="Home")
    elif what == "back":
        call("services/remote/send_command", {"entity_id": tv["entity_id"].replace("media_player.", "remote."), "command": "back"})
    elif what in ("pause", "play"):
        if what == "pause" and tv["state"] in ("idle", "home"):
            return "Nothing is playing on the TV."
        press(tv, f"media_{what}")
    else:
        raise Problem("Jarvis needs an update here for that.")
    return DONE[what]
