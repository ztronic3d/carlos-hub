# Jarvis for Roku

A private, read-only TV screen for Zara's Hub. It shows what needs you, what the AIs are doing, what's next, deadlines and the lab, and refreshes every minute.

- **Gold** needs you, **blue** an AI is working on it, **coral** stuck, **dim** quiet. The ball of light always turns; the thin bands around it turn only while an AI is working.
- **OK** on the remote refreshes now. **Back** or **Home** leaves.
- Nothing can be approved or changed from the TV.

## Build
`python3 build.py` makes `dist/jarvis-roku.zip` with sample data. `python3 build.py --live` makes the real one. Needs `numpy` and `pillow`.

The live build creates a random key in `private/tv-key.txt` and prints its SHA-256 hash. The hub keeps only the hash; `tv_feed()` answers only a TV that knows the key. The live zip contains the key, so treat it like a password. `private/` and `dist/` stay out of git. Changing the hash in the hub cuts the TV off, and the app then clears its screen.

## Test
`npm install brs-node@2.7.3`, then `node test/run.js dist/app picture.png` runs the app in a simulator and saves the screen. `test/hub.js` is a stand-in for the hub. A simulator can't show how the real TV handles the screensaver, time-outs or speed.

## Fonts
Saira Semi Condensed, SIL Open Font License (`app/fonts/OFL.txt`).
