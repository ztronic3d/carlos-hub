"""Opening apps, against a pretend Start menu. Run: python apps_test.py"""
import unittest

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
