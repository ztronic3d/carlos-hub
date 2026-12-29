"""Room commands against a pretend Home Assistant. Run: python room_test.py"""
import http.server, json, tempfile, threading, time, unittest
from pathlib import Path

import room

APPS = ["Home", "Netflix", "YouTube", "YouTube TV", "Disney Plus", "Prime Video", "The Roku Channel", "Live\xa0TV", "HBO Max", "Pluto TV - Free Movies & Shows", "Xbox One", "Xbox One"]  # as on the real TV

GAMES = ["Grand Theft Auto V", "Minecraft", "Minecraft Dungeons", "Call of Duty\u00ae", "NBA 2K26", "Forza Horizon 5", "Forza Motorsport", "Pok\u00e9mon"]


def thing(entity_id, state, friendly, **more):
    return {"entity_id": entity_id, "state": state, "attributes": {"friendly_name": friendly, **more}}


class HomeAssistant(http.server.BaseHTTPRequestHandler):
    things, calls, broken = [], [], False

    def log_message(self, *_): pass

    def reply(self, code, body):
        self.send_response(code)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def do_GET(self):
        ok = self.headers["Authorization"] == "Bearer good"
        self.reply(200 if ok else 401, self.things if ok else {})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.calls.append((self.path.removeprefix("/api/services/"), body))
        if "browse_media" in self.path:
            folder = lambda t, k: {"title": t, "media_content_type": k, "media_content_id": t[:-1], "can_expand": True}
            items = {None: [{"title": "Home", "media_content_type": "app", "media_content_id": "Home", "can_expand": False}, folder("Apps", "app"), folder("Games", "game")],
                     "Game": [{"title": t, "media_content_type": "game", "media_content_id": f"id {t}", "can_expand": False} for t in GAMES],
                     "App": [{"title": "Netflix", "media_content_type": "app", "media_content_id": "id Netflix", "can_expand": False}]}
            self.calls.pop()
            return self.reply(200, {"changed_states": [], "service_response": {body["entity_id"]: {"children": items[body.get("media_content_id")]}}})
        action = self.path.removeprefix("/api/services/")
        if not self.broken and not self.stuck and action.split("/")[0] in ("switch", "light"):
            for thing in self.things:
                if thing["entity_id"] == body.get("entity_id"):
                    thing["state"] = action.rsplit("_", 1)[1]
        self.reply(500 if self.broken else 200, [])


class Room(unittest.TestCase):
    def setUp(self):
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), HomeAssistant)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.folder = tempfile.TemporaryDirectory()
        room.KEY = Path(self.folder.name) / "home-key.txt"
        self.key("good")
        HomeAssistant.calls, HomeAssistant.broken, HomeAssistant.stuck = [], False, False
        self.tv("playing")

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.folder.cleanup()

    def key(self, token):
        room.KEY.write_text(f"http://127.0.0.1:{self.server.server_port}\n{token}\n")

    def tv(self, state):
        HomeAssistant.things = [
            thing("media_player.xbox", "off", "Xbox"),
            thing("media_player.outside_outside_tv_quail", state, "Outside tv quail", device_class="tv", source_list=APPS, app_name="Netflix"),
            thing("remote.outside_outside_tv_quail", "on", "Outside tv quail"),
            thing("switch.lamp", "off", "Lamp"), thing("switch.lamp_child_lock", "off", "Lamp Child lock"),
            thing("switch.desk_plug", "on", "Desk plug"), thing("switch.bed_plug", "unavailable", "Bed plug"),
            thing("lock.front", "locked", "Front door"), thing("cover.garage", "closed", "Garage"),
        ]

    def did(self, what, *wanted, **more):
        HomeAssistant.calls.clear()
        said = room.do({"do": what, "what": list(wanted or ["tv"]), **more})
        return said, [(path, body["entity_id"].split(".")[1], body.get("source") or body.get("command")) for path, body in HomeAssistant.calls]

    def test_tv(self):
        tv = "outside_outside_tv_quail"
        self.assertEqual(self.did("pause"), ("Paused.", [("media_player/media_pause", tv, None)]))
        self.assertEqual(len(self.did("up")[1]), room.STEPS)
        self.assertEqual(self.did("down", steps=5)[1], [("media_player/volume_down", tv, None)] * 5)
        self.assertEqual(self.did("off"), ("TV off.", [("media_player/turn_off", tv, None)]))
        self.assertEqual(self.did("back")[1], [("remote/send_command", tv, "back")])
        self.assertEqual(self.did("app", "disney+")[1], [("media_player/select_source", tv, "Disney Plus")])
        self.assertEqual(self.did("app", "youtube")[1][0][2], "YouTube")
        for said, app in (("pluto", APPS[9]), ("max", "HBO Max"), ("the roku channel", "The Roku Channel"), ("live tv", "Live\xa0TV"), ("xbox", "Xbox One")):
            self.assertEqual(self.did("app", said)[1][0][2], app)
        self.assertEqual(self.did("on", "netflix")[0], "Opening Netflix on the TV.")
        self.assertEqual(self.did("app", "stranger things")[1], [])
        self.assertEqual(self.did("status")[0], "The TV is on, on Netflix.")

    def test_tv_off(self):
        self.tv("standby")
        self.assertEqual(self.did("pause"), ("The TV is off.", []))
        self.assertEqual([c[0] for c in self.did("app", "netflix")[1]], ["media_player/turn_on", "media_player/select_source"])
        self.tv("idle")
        self.assertEqual(self.did("pause"), ("Nothing is playing on the TV.", []))
        self.tv("unavailable")
        with self.assertRaisesRegex(room.Problem, "isn't answering"):
            self.did("pause")

    def test_show_yourself(self):
        room.XBOX_START, tv = 0.3, "outside_outside_tv_quail"
        on, tv_on, switch = ("media_player/turn_on", "xbox", None), ("media_player/turn_on", tv, None), ("media_player/select_source", tv, "Xbox One")

        def later():
            time.sleep(0.8)
            return [(path, body["entity_id"].split(".")[1], body.get("source")) for path, body in HomeAssistant.calls]
        said, calls = self.did("show")
        self.assertEqual((said, calls), ("Give the Xbox twenty seconds, then open Edge, and I'll be there.", [on]))
        self.assertEqual(later(), [on, switch])
        self.tv("standby")
        self.assertEqual(self.did("on", "xbox"), ("Xbox on.", [on, tv_on]))
        self.assertEqual(later(), [on, tv_on, switch])
        self.tv("playing")
        HomeAssistant.things[0]["state"] = "idle"
        self.assertEqual(self.did("show"), ("Open Edge, and I'll be there.", [switch]))
        HomeAssistant.things[1]["attributes"]["source"] = "Xbox One"
        self.assertEqual(self.did("show")[1], [])
        self.assertEqual(self.did("off", "xbox"), ("Xbox off.", [("media_player/turn_off", "xbox", None)]))
        HomeAssistant.things[0]["state"] = "unavailable"
        with self.assertRaisesRegex(room.Problem, "Sleep"):
            self.did("show")

    def test_goodnight(self):
        scene = {"off": ["tv", "bed lights"], "on": ["fan"], "say": "Goodnight, Zara."}
        plugs = [thing("switch.bed_lights_socket", "on", "bed lights Socket"), thing("switch.fan_socket", "off", "Fan")]
        HomeAssistant.things += plugs
        off = [("switch/turn_off", "bed_lights_socket", None), ("switch/turn_on", "fan_socket", None)]
        self.assertEqual(self.did("scene", **scene), ("Goodnight, Zara. TV and bed lights off, fan on.", [("media_player/turn_off", "outside_outside_tv_quail", None), *off]))
        for state in ("standby", "off", "unavailable"):
            self.tv(state)
            HomeAssistant.things += plugs
            self.assertEqual(self.did("scene", **scene), ("Goodnight, Zara. Bed lights off, fan on.", off), state)
        plugs[0]["state"] = "unavailable"
        self.assertEqual(self.did("scene", **scene), ("Goodnight, Zara. Fan on. bed lights Socket isn't answering. Check that it's plugged in.", off[1:]))

    def test_games(self):
        for said, title in {"gta": GAMES[0], "GTA five": GAMES[0], "grand theft auto": GAMES[0], "grand theft auto 5": GAMES[0], "minecraft": GAMES[1], "dungeons": GAMES[2],
                            "cod": GAMES[3], "call of duty": GAMES[3], "2k": GAMES[4], "forza five": GAMES[5], "pokemon": GAMES[7]}.items():
            self.assertEqual([g["title"] for g in room.find_games([{"title": t} for t in GAMES], said)], [title], said)
        self.assertEqual(self.did("games"), ("You have 8 games installed: " + ", ".join(sorted(GAMES)) + ".", []))
        self.assertIn("can't find halo", self.did("game", "halo")[0])
        self.assertEqual(self.did("game", "forza"), ("Which one: Forza Horizon 5, or Forza Motorsport? Say let's play and its whole name.", []))
        HomeAssistant.things[0]["state"] = "idle"
        HomeAssistant.things[1]["attributes"]["source"] = "Xbox One"
        self.assertEqual(self.did("game", "gta"), ("Starting Grand Theft Auto V.", [("media_player/play_media", "xbox", None)]))
        self.assertEqual(HomeAssistant.calls[0][1]["media_content_id"], "id Grand Theft Auto V")
        self.assertEqual(self.did("game", "netflix")[0], "Starting Netflix.")

    def test_game_waits_for_the_xbox(self):
        sleep, room.time.sleep = room.time.sleep, lambda s: sleep(s / 100)
        try:
            said, calls = self.did("game", "minecraft")
            self.assertEqual(said, "Starting Minecraft. Give the Xbox a minute to wake up.")
            self.assertNotIn("media_player/play_media", [c[0] for c in calls])
            sleep(.12)
            HomeAssistant.things[0]["state"] = "on"
            sleep(.4)
            self.assertEqual([c[1]["media_content_id"] for c in HomeAssistant.calls if c[0] == "media_player/play_media"], ["id Minecraft"])
        finally:
            room.time.sleep = sleep

    def test_a_plug_that_does_not_move_is_reported(self):
        HomeAssistant.stuck, sleep, room.time.sleep = True, room.time.sleep, lambda s: None
        try:
            HomeAssistant.things = [{"entity_id": "switch.lamp", "state": "off", "attributes": {"friendly_name": "Lamp"}}]
            self.assertIn("hasn't", self.did("on", "lamp")[0])
        finally:
            room.time.sleep = sleep

    def test_plugs(self):
        self.assertEqual(self.did("on", "light"), ("Lamp on.", [("switch/turn_on", "lamp", None)]))
        said, calls = self.did("off", "bed plug", "lamp", "tv")
        self.assertEqual(said, "Bed plug isn't answering. Check that it's plugged in. Lamp off. TV off.")
        self.assertEqual(len(calls), 2)
        self.assertIn("Which one", self.did("on", "plug")[0])
        self.assertEqual(self.did("status", "desk plug")[0], "Desk plug is on.")

    def test_never_touches_doors(self):
        for other in ("front door", "garage", "heater", "the"):
            for what in ("on", "off"):
                self.assertEqual(self.did(what, other)[1], [])

    def test_problems_are_plain(self):
        HomeAssistant.broken = True
        with self.assertRaisesRegex(room.Problem, "couldn't do that"):
            self.did("pause")
        self.key("bad")
        with self.assertRaisesRegex(room.Problem, "refused my key"):
            self.did("pause")
        room.KEY.write_text("http://127.0.0.1:9\ngood\n")
        with self.assertRaisesRegex(room.Problem, "Tailscale"):
            self.did("pause")
        room.KEY.unlink()
        with self.assertRaisesRegex(room.Problem, "isn't connected"):
            self.did("pause")


if __name__ == "__main__":
    unittest.main()
