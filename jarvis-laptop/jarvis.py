"""Jarvis on a laptop. Say "Hey Jarvis", then talk, or type in the Jarvis window.

Listening for "Hey Jarvis" happens on this laptop. Nothing is sent anywhere until you say it;
then only that one request goes to Zara's own Jarvis (and its free AI, to turn speech into text).
Jarvis's voice is made on this laptop too. Closing the window stops everything.
"""
import base64, http.server, io, json, math, os, queue, re, secrets, subprocess, sys, tempfile, threading, time, urllib.error, urllib.parse, urllib.request, wave
from pathlib import Path

import numpy as np

import apps, desktop, room

HERE = Path(__file__).resolve().parent
URL = os.environ.get("JARVIS_URL", "https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/ask")
PORT = 47125                         # only this laptop can reach it; also stops two copies running at once
RATE, FRAME = 16000, 1280            # 80 ms pieces, what the wake word model expects
WAKE_SCORE = 0.5
MAX_SECONDS, QUIET_SECONDS, START_SECONDS = 20, 1.5, 6
NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
VOICE = 9                            # in the Kokoro voice pack: 9 = George, 10 = Lewis

# "Open ..." opens these pages, or an app from the Start menu (apps.py). Add your own lines: name = web address.
OPEN = {
    "hub": "https://carlos-hub-blond.vercel.app",
    "schoology": "https://app.schoology.com",
    "youtube": "https://www.youtube.com",
    "gmail": "https://mail.google.com",
    "calendar": "https://calendar.google.com",
    "google calendar": "https://calendar.google.com",
    "claude": "https://claude.ai",
}


def log(problem):
    """Problems only, never what anyone said."""
    file = HERE / "jarvis-log.txt"
    old = file.read_text("utf-8")[-20000:] if file.exists() else ""
    file.write_text(f"{old}{time.strftime('%Y-%m-%d %H:%M:%S')} {problem}\n", "utf-8")


def awake(key):
    """Tell Jarvis's brain this laptop is listening, in case the Echo is too. Only the one that heard Zara best answers."""
    req = urllib.request.Request(URL.rsplit("/", 1)[0] + "/wake", b"{}", {"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=10).close()
    except (urllib.error.URLError, OSError):
        pass                                 # then the answer decides alone


def clearness(samples):
    """How far a voice stands out from the room, in decibels. The Echo's copy of this in stt.py must stay the same."""
    pieces = np.sort([loudness(samples[i:i + FRAME]) for i in range(0, len(samples) - FRAME + 1, FRAME)] or [0.0])
    return round(20 * math.log10((pieces[int(len(pieces) * 0.9)] + 1) / (pieces[int(len(pieces) * 0.1)] + 1)), 1)


def ask(key, **body):
    """Send one request to Jarvis. Always gives back something Jarvis can say."""
    req = urllib.request.Request(URL, json.dumps(body).encode(), {"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return {"answer": "This laptop's key was refused." if e.code == 401 else "Something went wrong on my side. Try again in a minute."}
    except (urllib.error.URLError, TimeoutError, ValueError):
        return {"answer": "I can't reach the internet right now."}


def wav(samples, rate):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(samples.astype("<i2").tobytes())
    return out.getvalue()


def loudness(frame):
    return float(np.sqrt(np.mean(frame.astype(np.float64) ** 2)))


def record(next_frame, room_noise):
    """Record until about a second of quiet. None if nobody spoke."""
    threshold = max(250.0, room_noise * 2.5)
    frames, heard, quiet = [], False, 0
    for i in range(int(MAX_SECONDS * RATE / FRAME)):
        frame = next_frame()
        frames.append(frame)
        if loudness(frame) > (threshold * 0.6 if heard else threshold):   # the end of a sentence trails off
            heard, quiet = True, 0
        else:
            quiet += 1
        if heard and quiet * FRAME / RATE >= QUIET_SECONDS:
            break
        if not heard and (i + 1) * FRAME / RATE >= START_SECONDS:
            return None
    return np.concatenate(frames) if heard else None


def record_held(next_frame, held):
    """Record for as long as the talk key is down. None for a tap with nothing said."""
    frames = []
    while held() and len(frames) < MAX_SECONDS * RATE // FRAME:
        frames.append(next_frame())
    return np.concatenate(frames) if len(frames) * FRAME >= RATE / 2 else None


# the only pages the brain may send this laptop to: new drafts, which Zara sends or saves themselves
DRAFTS = ("https://mail.google.com/mail/?", "https://calendar.google.com/calendar/render?")


def sentences(text):
    """What to read aloud, in pieces, so Jarvis can start talking before the whole answer is ready."""
    text = re.sub(r"https?://\S+", "a link", re.sub(r"[*_#`]", "", text))
    return [s for s in re.split(r"(?<=[.!?:;])\s+|\n+", text.strip()) if re.search(r"\w", s)]


DESK_SAID = {"minimize_all": "Showing your desktop.", "minimize": "Minimized.", "maximize": "Maximized.", "close_tab": "Closed the tab.",
             "close_window": "Closing it.", "new_tab": "New tab.", "switch_window": "Switched.", "scroll_down": "Going down.", "scroll_up": "Going up.",
             "volume_up": "Louder.", "volume_down": "Quieter.", "mute": "I pressed mute.", "next_track": "Next one.", "previous_track": "Going back.",
             "lock": "Locking it.", "screenshot": "Screenshot saved in your Pictures.", "copy": "Copied.", "refresh": "Refreshed.", "paste": "Pasted.", "type": "Typed it."}


# The voices in Kokoro's pack, in the order "change your voice" goes through them
VOICES = {"george": (9, "a British man"), "lewis": (10, "another British man"), "michael": (6, "an American man"), "adam": (5, "another American man"),
          "emma": (7, "a British woman"), "isabella": (8, "another British woman"), "bella": (1, "an American woman"), "sarah": (3, "another American woman")}
VOICE_FILE = HERE / "voice-choice.txt"


def voice_name():
    try:
        name = VOICE_FILE.read_text("utf-8").strip()
    except OSError:
        name = ""
    return name if name in VOICES else "george"


def chosen_voice():
    return VOICES[voice_name()][0]


def change_voice(wanted):
    """Save the voice asked for, or the next one, and give back what to say in it."""
    names = list(VOICES)
    name = wanted if wanted in VOICES else names[(names.index(voice_name()) + 1) % len(names)]
    VOICE_FILE.write_text(name, "utf-8")
    return f"I'm {name.title()}, {VOICES[name][1]}. Say change your voice to hear the next one."


def voice_worker():
    """Runs as its own program, because the voice and the "Hey Jarvis" listener each bring their own AI engine."""
    if sys.platform == "win32":              # Windows has its own old onnxruntime.dll; load the voice's one first
        import ctypes
        import importlib.util
        for engine in Path(importlib.util.find_spec("sherpa_onnx").origin).parent.rglob("onnxruntime.dll"):
            ctypes.WinDLL(str(engine))
    import sherpa_onnx as so
    folder = HERE / "models" / "kokoro-en-v0_19"
    tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(
        kokoro=so.OfflineTtsKokoroModelConfig(model=str(folder / "model.onnx"), voices=str(folder / "voices.bin"),
                                              tokens=str(folder / "tokens.txt"), data_dir=str(folder / "espeak-ng-data")),
        num_threads=min(4, os.cpu_count() or 2))))
    for line in sys.stdin:                   # one sentence in, one sound out; ends when Jarvis closes
        text, voice = json.loads(line)
        audio = tts.generate(text, sid=voice, speed=0.88)
        sound = wav(np.clip(np.array(audio.samples), -1, 1) * 32767, audio.sample_rate)
        print("SOUND " + base64.b64encode(sound).decode(), flush=True)


class Voice:
    """George, from Kokoro: a free voice that runs on this laptop. If he can't talk, Windows' own voice does."""
    ERRORS = HERE / "voice-errors.txt"       # what the voice program said this time, never what it read aloud

    def __init__(self):
        self.tries = 0
        self.start()

    def start(self):
        self.tries += 1
        python = Path(sys.executable)
        if python.name.lower() == "pythonw.exe":
            python = python.with_name("python.exe")   # pythonw can drop the pipes; the flag below keeps it windowless
        with open(self.ERRORS, "wb") as errors:
            self.worker = subprocess.Popen([str(python), str(HERE / "jarvis.py"), "--voice"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                           stderr=errors, text=True, creationflags=NO_WINDOW)
        self.lines = queue.Queue()
        threading.Thread(target=self.read, args=(self.worker, self.lines), daemon=True).start()

    @staticmethod
    def read(worker, lines):
        for line in worker.stdout:
            if line.startswith("SOUND "):
                lines.put(line[6:])
        lines.put(None)                      # it closed

    def george(self, text):
        try:
            self.worker.stdin.write(json.dumps([text, chosen_voice()]) + "\n")
            self.worker.stdin.flush()
            sound = self.lines.get(timeout=60)
        except (OSError, queue.Empty):
            sound = None
        if sound is None:
            self.worker.kill()
            code = self.worker.wait()
            said = self.ERRORS.read_text("utf-8", "replace").strip().splitlines()[-6:]
            raise RuntimeError(f"George stopped (code {code}): " + (" | ".join(said) or "no reason given"))
        return base64.b64decode(sound)

    def make(self, text):
        if self.tries <= 2:
            try:
                return self.george(text)
            except RuntimeError as e:
                log(e)
                if self.tries < 2:
                    self.start()             # one more chance, ready for the next sentence
                else:
                    self.tries = 3           # Windows' voice until Jarvis is opened again
        return self.windows(text)

    @staticmethod
    def windows(text):
        # The words go in through stdin, so they can never run as a command.
        script = ("[Console]::InputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; "
                  "$v=New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                  "$g=$v.GetInstalledVoices()|?{$_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-GB'}|select -First 1; "
                  "if($g){$v.SelectVoice($g.VoiceInfo.Name)}; "
                  "$v.SetOutputToWaveFile($env:JARVIS_WAV); $v.Speak([Console]::In.ReadToEnd()); $v.Dispose()")
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "voice.wav"
            done = subprocess.run(["powershell", "-NoProfile", "-Command", script], input=text.encode(), capture_output=True, timeout=60,
                                  env={**os.environ, "JARVIS_WAV": str(file)}, creationflags=NO_WINDOW)
            if not file.exists() or file.stat().st_size < 1000:
                raise RuntimeError("Windows' voice failed too: " + done.stderr.decode("utf-8", "replace").strip()[:300])
            return file.read_bytes()


class Screen:
    """The Jarvis window: a page served only to this laptop. Python tells it what to show, it tells Python what was pressed."""
    FILES = {"/": "index.html", "/jarvis.ico": "jarvis.ico", "/saira-300.ttf": "saira-300.ttf", "/saira-500.ttf": "saira-500.ttf"}
    TYPES = {".html": "text/html; charset=utf-8", ".ico": "image/x-icon", ".ttf": "font/ttf"}

    def __init__(self):
        self.key, self.pages, self.now = secrets.token_urlsafe(24), [], {"state": "starting"}
        self.pressed, self.muted, self.clips = queue.Queue(), False, {}
        self.spoken, self.stopped, self.clip = threading.Event(), False, 0
        screen = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass

            def reply(self, code, body=b"", kind="text/plain"):
                self.send_response(code)
                for name, value in (("Content-Type", kind), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer")):
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                url = urllib.parse.urlsplit(self.path)
                if url.path in screen.FILES:
                    file = HERE / "screen" / screen.FILES[url.path]
                    return self.reply(200, file.read_bytes(), screen.TYPES[file.suffix])
                asked = urllib.parse.parse_qs(url.query)
                if not secrets.compare_digest(asked.get("k", [""])[0].encode(), screen.key.encode()):
                    return self.reply(403)
                if url.path == "/voice" and (sound := screen.clips.pop(asked.get("n", [""])[0], None)):
                    return self.reply(200, sound, "audio/wav")
                if url.path == "/events":
                    return screen.stream(self)
                self.reply(404)

            def do_POST(self):
                # another website can't send this header, so only the Jarvis window can press things
                if not secrets.compare_digest(self.headers.get("x-jarvis", "").encode(), screen.key.encode()):
                    return self.reply(403)
                body = json.loads(self.rfile.read(min(int(self.headers.get("content-length", 0)), 20000)) or b"{}")
                screen.press(self.path[1:], body)
                self.reply(204)

        class Server(http.server.ThreadingHTTPServer):
            allow_reuse_address = False      # on Windows this would let a second Jarvis share the port
            daemon_threads = True

        self.server = Server(("127.0.0.1", PORT), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.address = f"http://127.0.0.1:{self.server.server_port}/?k={self.key}"

    def stream(self, handler):
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream")
        handler.send_header("Cache-Control", "no-store")
        handler.end_headers()
        page = queue.Queue()
        page.put(dict(self.now))
        self.pages.append(page)
        try:
            while True:
                try:
                    line = "data: " + json.dumps(page.get(timeout=2)) + "\n\n"
                except queue.Empty:
                    line = ": still here\n\n"
                handler.wfile.write(line.encode())
                handler.wfile.flush()
        except OSError:                      # the window closed or reloaded
            self.pages.remove(page)

    def show(self, **change):
        self.now.update({k: v for k, v in change.items() if k in ("state", "you", "answer")})
        for page in list(self.pages):
            page.put(change)

    def press(self, what, body):
        if what == "mute":
            self.muted = bool(body.get("on"))
        elif what == "spoken":
            self.stopped = bool(body.get("stopped"))
            if body.get("error"):
                log(f"The window could not play the voice: {str(body['error'])[:200]}")
            self.spoken.set()
        elif what in ("tap", "test") or (what == "type" and body.get("text")):
            self.pressed.put((what, str(body.get("text", ""))[:2000]))

    def interrupt(self):
        self.show(hush=1)
        self.show(hush=0)                    # so a window opened later isn't hushed
        self.stopped = True

    def play(self, sounds, cut_in=lambda: False):
        """Play sounds in the window, one after another, and wait for the end. False if nothing took them."""
        self.stopped = False
        self.spoken.clear()
        seconds = 0
        for sound in sounds:
            if cut_in():
                self.interrupt()
            if self.stopped or not self.pages:
                break
            self.clip += 1
            self.clips[str(self.clip)] = sound
            seconds += len(sound) / 48000
            self.show(play=self.clip)
        self.show(play=0)                    # 0 means that was the last one
        end, done = time.monotonic() + seconds + 10, False
        while not done and time.monotonic() < end:
            if cut_in():
                self.interrupt()
            done = self.spoken.wait(0.05)
        self.clips.clear()
        return done

    def open_window(self):
        for root in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
            edge = Path(os.environ.get(root, "")) / "Microsoft/Edge/Application/msedge.exe"
            if edge.exists():
                subprocess.Popen([str(edge), f"--app={self.address}", f"--user-data-dir={HERE / 'window'}", "--window-size=960,680",
                                  "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync"])
                return
        import webbrowser
        webbrowser.open(self.address)

    def stop_when_closed(self):
        """Closing the window stops Jarvis, microphone included."""
        opened, gone, start = False, 0, time.monotonic()
        while gone < 5 and (opened or time.monotonic() - start < 60):
            opened = opened or bool(self.pages)
            gone = 0 if self.pages or not opened else gone + 1
            time.sleep(1)
        if not opened:
            log("The Jarvis window never opened.")
        os._exit(0)


class Jarvis:
    cut_in, interrupted = staticmethod(lambda: False), False   # set by listen(): did Zara say "Hey Jarvis" over the answer?

    def __init__(self, key, screen):
        self.key, self.screen, self.voice = key, screen, Voice()   # starts now, so it is warm for the first answer

    def say(self, text):
        self.screen.show(answer=text)
        try:
            pieces = (self.voice.make(s) for s in sentences(text))
            first = next(pieces, None)
            if first is None:
                return
            self.screen.show(state="speaking")
            if not self.screen.play((s for part in ([first], pieces) for s in part), self.cut_in):
                log("The window did not finish playing the voice.")
        except Exception as e:               # no voice is not a reason to lose the answer
            log(f"The voice failed: {type(e).__name__}: {e}")
            self.screen.show(problem="My voice isn't working, so read this one. The reason is in jarvis-log.txt.")

    def answer(self, **request):
        """Ask, show, say, and open something if asked. True if Jarvis asked a question back."""
        self.screen.show(state="thinking", **({"you": request["text"], "answer": ""} if "text" in request else {}))
        reply = ask(self.key, **request)
        if reply.get("heard"):
            self.screen.show(you=reply["heard"])
        answer, wanted = reply.get("answer", ""), reply.get("open")
        if wanted == "hub" and reply.get("page"):
            if not apps.show_hub(OPEN["hub"], reply["page"]):
                answer = "Your hub isn't open on this laptop."
        elif wanted:
            page = apps.same(wanted, OPEN)
            if page:
                import webbrowser
                webbrowser.open(OPEN[page])
            else:
                try:
                    answer = apps.open_app(wanted)
                except Exception as e:
                    log(f"Opening an app failed: {type(e).__name__}: {e}")
                    answer = "I couldn't open that. The reason is in jarvis log."
        if reply.get("room"):
            try:
                answer = room.do(reply["room"])
            except room.Problem as e:        # a plain sentence for Zara
                answer = str(e)
            except Exception as e:
                log(f"The room failed: {type(e).__name__}: {e}")
                answer = "Something went wrong with the room. The reason is in jarvis log."
        if (reply.get("desk") or {}).get("do") == "voice":
            answer = change_voice(reply["desk"].get("text"))
        elif (reply.get("desk") or {}).get("do") == "cura":
            try:
                answer = apps.open_in_cura(reply["desk"].get("text", ""))
            except Exception as e:
                log(f"Opening a model failed: {type(e).__name__}: {e}")
                answer = "I couldn't open that. The reason is in jarvis log."
        elif reply.get("desk"):
            try:
                app = reply["desk"].get("app")
                found, sure = apps.find(apps.installed(), app) if app else ([], True)
                if not sure or (app and not found):
                    answer = f"I'm not sure which app {app} is, so I didn't type anything."
                elif app:
                    apps.launch(found[0])
                    time.sleep(4)            # give it time to come to the front
                if sure and (found or not app) and desktop.do(reply["desk"]):
                    answer = DESK_SAID.get(reply["desk"]["do"], "Okay.")
                    if app:
                        answer = f"Typed it in {found[0]['Name']}."
            except Exception as e:
                log(f"A laptop command failed: {type(e).__name__}: {e}")
                answer = "I couldn't do that. The reason is in jarvis log."
        self.interrupted = False
        if str(reply.get("link", "")).startswith(DRAFTS):
            import webbrowser
            webbrowser.open(reply["link"])
        if answer:
            self.say(answer)
        # keep listening after a question, and when the brain says the talk isn't over
        return self.interrupted or answer.rstrip().endswith("?") or bool(answer and reply.get("listen"))

    def pressed(self, what, text):
        """Something was typed or pressed. True if it means "listen to me now"."""
        if what == "type":
            self.answer(text=text)
        elif what == "test":
            self.say("Good evening. This is my voice.")
        return what == "tap"

    def listen(self):
        import sounddevice as sd
        from openwakeword.model import Model

        models = HERE / "models"
        model = Model(wakeword_models=[str(models / "hey_jarvis_v0.1.onnx")], inference_framework="onnx",
                      melspec_model_path=str(models / "melspectrogram.onnx"), embedding_model_path=str(models / "embedding_model.onnx"))
        sound = queue.Queue()
        with sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=FRAME,
                            callback=lambda data, *_: sound.put(data[:, 0].copy())) as mic:
            def next_frame():
                return sound.get(timeout=10)     # no sound for 10 s means the microphone went away

            def heard_frame():                   # the same, but the ring on the screen follows it
                frame = next_frame()
                self.screen.show(level=round(min(1, loudness(frame) / 4000) ** 0.6, 2))
                return frame

            def fresh():                         # forget what the mic heard while Jarvis was talking
                while not sound.empty():
                    sound.get_nowait()
                model.reset()

            def cut_in():                        # "Hey Jarvis" or the talk key while he is talking stops him
                if desktop.talk_key_held():      # stop talking; the main loop then takes the question
                    return True
                heard = False
                while not sound.empty():
                    heard = max(model.predict(sound.get_nowait()).values()) >= WAKE_SCORE or heard
                if heard:
                    model.reset()
                    self.interrupted = True
                return heard

            self.cut_in = cut_in
            model.reset()
            noise = 100.0
            self.screen.show(state="ready")
            while mic.active and not self.screen.muted:
                frame = next_frame()
                called = max(model.predict(frame).values()) >= WAKE_SCORE
                woke = time.monotonic() if called else None      # only a spoken "Hey Jarvis" can also wake the Echo
                if called:
                    threading.Thread(target=awake, args=(self.key,), daemon=True).start()
                if not called and desktop.talk_key_held():
                    self.screen_question(next_frame, heard_frame)
                    fresh()
                    continue
                if not called:
                    noise = 0.98 * noise + 0.02 * min(loudness(frame), 1500)
                    if self.screen.pressed.empty():
                        continue
                    called = self.pressed(*self.screen.pressed.get())
                turns = 0                            # answers in a row without "Hey Jarvis", so a talking TV can't keep it going
                while called and turns < 6:
                    self.screen.show(state="listening", you="", answer="")
                    time.sleep(0.25)             # let the chime finish, so it isn't recorded
                    fresh()
                    said = record(heard_frame, noise)
                    extra = {"woke": {"ago": round((time.monotonic() - woke) * 1000), "level": clearness(said)}} if woke and said is not None else {}
                    if turns:
                        extra["followup"] = True
                    called, woke = said is not None and self.answer(audio=base64.b64encode(wav(said, RATE)).decode(), **extra), None
                    turns = 0 if self.interrupted else turns + 1
                self.screen.show(state="ready")
                fresh()

    def screen_question(self, next_frame, heard_frame):
        """The talk key is down: listen until it is let go, with one picture of the screen taken now and only now."""
        shot = []
        taking = threading.Thread(target=lambda: shot.append(self.picture()), daemon=True)
        taking.start()
        self.screen.show(state="listening", you="", answer="")
        said = record_held(heard_frame, desktop.talk_key_held)
        if said is not None:
            taking.join(timeout=20)
            extra = {"screen": shot[0]} if shot and shot[0] else {}
            self.answer(audio=base64.b64encode(wav(said, RATE)).decode(), **extra)
        self.screen.show(state="ready")

    @staticmethod
    def picture():
        try:
            return desktop.screen_picture()
        except Exception as e:
            log(f"The screen picture failed: {type(e).__name__}: {e}")
            return None

    def run(self):
        while True:
            try:
                self.listen()
            except Exception as e:               # microphone unplugged, laptop slept: try again
                log(f"The microphone stopped: {type(e).__name__}: {e}")
                self.cut_in = lambda: False
                self.wait("nomic", lambda: False, 15)
            self.wait("muted", lambda: not self.screen.muted, None)

    def wait(self, state, over, seconds):
        """No microphone for now, but typing still works."""
        end = time.monotonic() + (seconds or 1e9)
        while not over() and time.monotonic() < end:
            if self.screen.now["state"] != state:
                self.screen.show(state=state)
            try:
                self.pressed(*self.screen.pressed.get(timeout=0.3))
            except queue.Empty:
                pass


def main():
    try:
        screen = Screen()
    except OSError:                              # Jarvis is already open
        return
    screen.open_window()
    threading.Thread(target=screen.stop_when_closed, daemon=True).start()
    try:
        Jarvis((HERE / "jarvis-key.txt").read_text().strip(), screen).run()
    except Exception as e:
        log(f"Jarvis stopped: {type(e).__name__}: {e}")
        raise


if __name__ == "__main__":
    if "--voice" in sys.argv:
        voice_worker()
    elif "--check" in sys.argv:              # used by setup.ps1
        try:
            sys.exit(0 if len(Voice().george("Ready.")) > 10000 else "George made no sound.")
        except RuntimeError as problem:
            sys.exit(f"{problem}\nPython {sys.version}")
    else:
        main()
