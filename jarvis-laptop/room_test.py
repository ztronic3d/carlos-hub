"""Room commands against a pretend Home Assistant. Run: python room_test.py"""
import http.server, json, tempfile, threading, time, unittest
from pathlib import Path

import room

APPS = ["Home", "Netflix", "YouTube", "YouTube TV", "Disney Plus", "Prime Video", "The Roku Channel", "Live\xa0TV", "HBO Max", "Pluto TV - Free Movies & Shows", "Xbox One", "Xbox One"]  # as on the real TV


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
        self.reply(500 if self.broken else 200, [])


class Room(unittest.TestCase):
    def setUp(self):
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), HomeAssistant)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.folder = tempfile.TemporaryDirectory()
        room.KEY = Path(self.folder.name) / "home-key.txt"
        self.key("good")
        HomeAssistant.calls, HomeAssistant.broken = [], False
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
