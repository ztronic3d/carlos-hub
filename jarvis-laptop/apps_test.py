"""Opening apps, against a pretend Start menu. Run: python apps_test.py"""
import unittest

import apps

MENU = [{"Name": n, "AppID": f"id-{n}"} for n in ("Uninstall Paint Studio", "Paint Studio 360", "Paint Studio 360 Help", "Notes", "Notes Extra")]


class Apps(unittest.TestCase):
    def setUp(self):
        self.opened = []
        self.real = apps.APPS, apps.installed, apps.launch
        apps.APPS = {"paint studio": "Paint Studio", "notes": "Notes", "gone": "Gone"}
        apps.installed, apps.launch = lambda: MENU, lambda app: self.opened.append(app["AppID"])

    def tearDown(self):
        apps.APPS, apps.installed, apps.launch = self.real

    def test_only_the_list(self):
        for said in ("Paint Studio", "paint-studio", "paint studio app", "paint studio on my laptop", "paint studio app on this computer"):
            self.assertEqual(apps.on_list(said, apps.APPS), "paint studio", said)
        for said in ("notes extra", "calc", "powershell", "notes & calc", "", "id-Notes"):
            self.assertIsNone(apps.on_list(said, apps.APPS), said)

    def test_opens_the_app_itself(self):
        self.assertEqual(apps.open_app("paint studio"), "Opening Paint Studio.")
        self.assertEqual(apps.open_app("notes"), "Opening Notes.")
        self.assertEqual(self.opened, ["id-Paint Studio 360", "id-Notes"])

    def test_not_installed(self):
        self.assertIn("can't find Gone", apps.open_app("gone"))
        self.assertEqual(self.opened, [])


if __name__ == "__main__":
    unittest.main()
