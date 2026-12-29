"""Zara's room, through Home Assistant: the TV, plugs and lights. No AI here, only fixed commands.

Home Assistant is only reachable on Zara's own devices (Tailscale), so this laptop talks to it directly.
Its address and token are the two lines of home-key.txt, which setup.ps1 -Room makes. They never leave this laptop.
The Echo uses this file too: jarvis-home copies it into Home Assistant and swaps call() for a direct one.
"""
import json, re, threading, time, unicodedata, urllib.error, urllib.request
from pathlib import Path

KEY = Path(__file__).resolve().parent / "home-key.txt"
XBOX_START = 20                          # seconds before its picture is there
GAME_WAIT = 90                           # the longest wait for the Xbox to wake before giving up on a game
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


def find_xbox(things):
    xbox = next((t for t in things if t["entity_id"].startswith("media_player.") and "xbox" in (t["entity_id"] + name(t)).lower()), None)
    if not xbox:
        raise Problem("I can't find your Xbox in Home Assistant.")
    if xbox["state"] in DEAD:
        raise Problem("Your Xbox isn't answering. It has to be on Sleep, not fully shut down.")
    return xbox


def xbox_on_tv(things):
    """Turn on the TV and the Xbox, and switch the TV to it. The switch waits for the Xbox, so Jarvis answers first."""
    xbox, tv = find_xbox(things), find_tv(things)
    starting = xbox["state"] in ("off", "standby")
    if starting:
        press(xbox, "turn_on")
    if tv["state"] in ("off", "standby"):
        press(tv, "turn_on")
        starting = True
    if starting:
        threading.Thread(target=xbox_input, args=(XBOX_START,), daemon=True).start()
    else:
        xbox_input()
    return starting


def xbox_input(wait=0):
    time.sleep(wait)
    try:
        tv = find_tv(call("states"))
        source = find_app(tv, "xbox")
        if source and tv["attributes"].get("source") != source:
            press(tv, "select_source", source=source)
    except Problem:
        if not wait:                         # later on, nobody is listening for an answer any more
            raise


NUMBERS = {w: str(n) for n, w in enumerate("one two three four five six seven eight nine ten".split(), 1)} | {r: str(n) for n, r in enumerate("ii iii iv v vi vii viii ix x".split(), 2)}


def plain(title):
    """"Grand Theft Auto V" and "grand theft auto five" become the same words."""
    flat = "".join(c for c in unicodedata.normalize("NFD", title.lower()) if not unicodedata.combining(c)).replace("'", "").replace("\u2019", "")
    return [NUMBERS.get(w, w) for w in re.findall(r"[a-z0-9]+", flat) if w not in ("the", "a", "of", "and")]


def installed(xbox, kinds=("game",)):
    """What is on the Xbox, by name. Looking doesn't turn it on."""
    def look(**where):
        found = call("services/media_player/browse_media?return_response", {"entity_id": xbox["entity_id"], **where})
        return (found["service_response"].get(xbox["entity_id"]) or {}).get("children") or []
    folders = {f["media_content_type"]: f for f in look() if f.get("can_expand")}
    return [g for k in kinds if k in folders for g in look(media_content_type=k, media_content_id=folders[k]["media_content_id"])]


def find_games(games, wanted):
    want, best = plain(wanted), []
    if not want:
        return []
    for g in games:
        has = plain(g["title"])
        # "GTA" is short for Grand Theft Auto, "COD" for Call of Duty
        first = [w[0] for w in re.findall(r"[a-z0-9]+", g["title"].lower())]
        short = ["".join(first), "".join(w if w.isdigit() else w[0] for w in has)]
        joined, said = "".join(has), "".join(want)
        rank = (0 if joined == said else 1 if joined.startswith(said) and len(said) > 2 else 2 if all(w in has or (len(w) > 1 and w[0].isdigit() and any(h.startswith(w) for h in has)) for w in want)  # "2K"
                else 3 if len(said) > 1 and any(s.startswith(said) for s in short) else None)
        if rank is not None:
            best.append((rank, g))
    top = min((r for r, _ in best), default=0)
    return list({g["title"]: g for r, g in best if r == top}.values())


def play_game(things, wanted):
    xbox = find_xbox(things)
    found = find_games(installed(xbox), wanted) or find_games(installed(xbox, ("app",)), wanted)
    if not found:
        return f"I can't find {wanted} on your Xbox. It has to be installed there."
    if len(found) > 1:
        return f"Which one: {', or '.join(g['title'] for g in found[:4])}? Say let's play and its whole name."
    starting = xbox_on_tv(things)
    if xbox["state"] in ("off", "standby"):
        threading.Thread(target=start_when_awake, args=(found[0],), daemon=True).start()
    else:
        start(xbox, found[0])
    return f"Starting {found[0]['title']}.{' Give the Xbox a minute to wake up.' if starting else ''}"


def start(xbox, game):
    press(xbox, "play_media", media_content_type=game["media_content_type"], media_content_id=game["media_content_id"])


def start_when_awake(game):
    for _ in range(GAME_WAIT // 5):
        time.sleep(5)
        try:
            xbox = find_xbox(call("states"))
            if xbox["state"] not in ("off", "standby"):
                time.sleep(5)                # it answers a little before it can open anything
                return start(xbox, game)
        except Problem:                      # it can drop out while it wakes, and nobody is listening for an answer any more
            pass


def find(things, wanted):
    """The switch or light Zara means. None if there isn't one."""
    if wanted == "tv":
        return find_tv(things)
    if "xbox" in wanted:
        return find_xbox(things)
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
        if on and thing and "xbox" in wanted:
            xbox_on_tv(things)
            return "Xbox on."
        if thing:
            press(thing, "turn_on" if on else "turn_off")
            if thing["entity_id"].split(".")[0] in ("switch", "light") and not became(thing, "on" if on else "off"):
                return f"I told {name(thing)} to turn {'on' if on else 'off'}, but it hasn't. Check it."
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


def became(thing, state, tries=6):
    """Did the plug or light really change? Looks for a few seconds, so Jarvis doesn't say so when it didn't."""
    for _ in range(tries):
        now = next((t["state"] for t in call("states") if t["entity_id"] == thing["entity_id"]), None)
        if now == state:
            return True
        time.sleep(0.5)
    return False


def scene(things, command):
    """Several things at once, like "goodnight". What is already right is left alone, and one failing doesn't stop the others."""
    said, wrong = {"off": [], "on": []}, []
    for way in ("off", "on"):
        for wanted in command.get(way) or []:
            try:
                thing = find(things, wanted)
                if not thing:
                    raise Problem(f"I don't have {wanted} in Home Assistant.")
                if wanted == "tv" and way == "off" and thing["state"] in ("standby", "off"):
                    continue
                press(thing, f"turn_{way}")
                said[way].append("TV" if wanted == "tv" else wanted)
            except Problem as e:
                if wanted != "tv" or way != "off":   # a TV that doesn't answer is as good as off
                    wrong.append(str(e))
    done = [f"{' and '.join(names)} {way}" for way, names in said.items() if names]
    line = ", ".join(done)
    return " ".join(filter(None, [command.get("say"), line and line[0].upper() + line[1:] + ".", *dict.fromkeys(wrong)]))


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
    what, wanted = command["do"], command["what"]
    if what == "all":                        # several commands said in one breath
        answers = []
        for one in command["each"]:
            try:
                answers.append(do(one))
            except Problem as e:
                answers.append(str(e))
        return " ".join(answers)
    things = call("states")
    if what in ("on", "off"):
        return " ".join(dict.fromkeys(switch(things, what == "on", w) for w in wanted))
    if what == "scene":
        return scene(things, command)
    if what == "status":
        thing = find(things, wanted[0])
        return status(thing, wanted[0]) if thing else f"I don't have {wanted[0]} in Home Assistant."
    if what == "show":                       # Home Assistant can't open Edge, but Edge comes back on Jarvis's page
        return f"{'Give the Xbox twenty seconds, then open' if xbox_on_tv(things) else 'Open'} Edge, and I'll be there."
    if what == "game":
        return play_game(things, wanted[0])
    if what == "games":                      # nothing turns on for this
        games = sorted({g["title"] for g in installed(find_xbox(things))})
        return f"You have {len(games)} {'game' if len(games) == 1 else 'games'} installed: {', '.join(games[:8])}{', and more' if len(games) > 8 else ''}." if games else "I can't see any games on your Xbox."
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
