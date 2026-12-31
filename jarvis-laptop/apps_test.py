"""Opening apps, against a pretend Start menu. Run: python apps_test.py"""
import unittest

import pytest
import apps

MENU = [{"Name": n, "AppID": f"id-{n}"} for n in (
    "Spotify", "Google Chrome", "Chrome Remote Desktop", "Uninstall Paint Studio", "Paint Studio 360", "Paint Studio 360 Help",
    "Bambu Studio", "Notepad", "Notepad++", "Word", "WordPad", "Visual Studio Code", "Calculator", "計算")]


class Apps(unittest.TestCase):
    def setUp(self):
        self.opened, self.real = [], (apps.installed, apps.launch)
        apps.installed, apps.launch = lambda: MENU, lambda app: self.opened.append(app["Name"])

    def tearDown(self):
        apps.installed, apps.launch = self.real

    def test_opens_what_was_meant(self):
        for said, name in {"spotify": "Spotify", "Spotify app on my laptop": "Spotify", "paint studio": "Paint Studio 360", "bamboo studio": "Bambu Studio",
                           "notepad": "Notepad", "notepad plus plus": "Notepad++", "word": "Word", "vs code": "Visual Studio Code", "google chrome": "Google Chrome"}.items():
            self.opened.clear()
            self.assertEqual(apps.open_app(said), f"Opening {name}.", said)
            self.assertEqual(self.opened, [name], said)

    def test_asks_when_not_sure(self):
        self.assertEqual(apps.open_app("chrome"), "Did you mean Google Chrome, or Chrome Remote Desktop? Say open and its whole name.")
        self.assertIn("Did you mean Calculator", apps.open_app("calculate it"))
        self.assertEqual(self.opened, [])

    def test_opens_nothing_else(self):
        for said in ("minecraft", "c:\\windows\\system32", "& shutdown", "...", "the pod bay doors"):
            self.assertIn("can't find", apps.open_app(said), said)
        self.assertEqual(self.opened, [])

    def test_pages_by_name(self):
        self.assertEqual(apps.same("YouTube on my laptop", ["hub", "youtube"]), "youtube")
        self.assertIsNone(apps.same("you", ["hub", "youtube"]))


if __name__ == "__main__":
    unittest.main()


def test_models_are_found_by_name_or_folder(tmp_path):
    for path in ("Documents/Suit/helmet_front.stl", "Documents/Suit/helmet_back.stl", "Downloads/Arc Reactor.3mf", "AppData/x/helmet_secret.stl", "notes.txt"):
        f = tmp_path / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("x")
    files = apps.model_files(tmp_path)
    names = lambda wanted: sorted(f.name for f in apps.find_models(files, wanted, tmp_path))
    assert len(files) == 3
    assert names("arc reactor") == ["Arc Reactor.3mf"]
    assert names("helmet front file") == ["helmet_front.stl"]
    assert names("helmet") == ["helmet_back.stl", "helmet_front.stl"]
    assert names("suit helmet front") == ["helmet_front.stl"]
    assert names("banana") == []
    assert apps.open_in_cura("banana", tmp_path).startswith("I can't find")


class FakeWindows:
    def __init__(self, titles):
        self.titles, self.front = titles, None
    def EnumWindows(self, look, extra):
        for i in range(len(self.titles)):
            look(i + 1, extra)
    def GetWindowTextW(self, window, buffer, size):
        buffer.value = self.titles[window - 1]
    def IsWindowVisible(self, window):
        return True
    def IsIconic(self, window):
        return True
    def ShowWindow(self, window, how):
        pass
    def keybd_event(self, *a):
        pass
    def SetForegroundWindow(self, window):
        self.front = window


def test_the_hub_comes_to_the_front_or_opens():
    opened = []
    there = FakeWindows(["Jarvis", "Zara's Hub - Google Chrome"])
    assert apps.show_hub("https://hub", "cal", there, opened.append) and there.front == 2 and opened == []
    away = FakeWindows(["Jarvis"])
    assert apps.show_hub("https://hub", "cal", away, opened.append) and opened == ["https://hub/#cal"]
    assert not apps.show_hub("https://hub", "down", away, opened.append) and len(opened) == 1


def test_a_misheard_name_offers_the_closest(tmp_path):
    (tmp_path / "Nightstand Holder v2.stl").write_text("x")
    (tmp_path / "knee.stl").write_text("x")
    assert apps.closest(apps.model_files(tmp_path), "night stand holder thing") == ["Nightstand Holder v2"]
    assert apps.open_in_cura("lamp holder", tmp_path).startswith("I can't find lamp holder. The closest are Nightstand")


def test_the_talk_key_and_drafts():
    import desktop, jarvis
    class Keys:
        def GetAsyncKeyState(self, key):
            return 0x8000
    assert desktop.talk_key_held(Keys()) and not desktop.talk_key_held(type("None_", (), {"GetAsyncKeyState": lambda self, k: 0})())
    frames = iter([1] * 3)
    assert jarvis.record_held(lambda: None, lambda: False) is None
    assert "https://evil.example/mail".startswith(jarvis.DRAFTS) is False


def test_the_screen_picture_is_a_small_jpeg_with_a_ring():
    Image = pytest.importorskip("PIL.Image")
    import base64, io, desktop
    data = base64.b64decode(desktop.picture_of(Image.new("RGB", (3200, 1800)), (100, 100)))
    out = Image.open(io.BytesIO(data))
    assert data[:2] == b"\xff\xd8" and out.size == (1600, 900) and out.getpixel((36, 50))[0] > 120
