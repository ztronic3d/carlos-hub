"""Jarvis on a laptop. Say "Hey Jarvis", then talk, or type in the Jarvis window.

Listening for "Hey Jarvis" happens on this laptop. Nothing is sent anywhere until you say it;
then only that one request goes to Zara's own Jarvis (and its free AI, to turn speech into text).
Jarvis's voice is made on this laptop too. Closing the window stops everything.
"""
import base64, http.server, io, json, os, queue, re, secrets, subprocess, sys, threading, time, urllib.error, urllib.parse, urllib.request, wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
URL = os.environ.get("JARVIS_URL", "https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/ask")
PORT = 47125                         # only this laptop can reach it; also stops two copies running at once
RATE, FRAME = 16000, 1280            # 80 ms pieces, what the wake word model expects
WAKE_SCORE = 0.5
MAX_SECONDS, QUIET_SECONDS, START_SECONDS = 20, 1.2, 5
VOICE = 9                            # in the Kokoro voice pack: 9 = George, 10 = Lewis

# "Open ..." only works for things on this list. Add your own lines: name = web address.
OPEN = {
    "hub": "https://carlos-hub-blond.vercel.app",
    "schoology": "https://app.schoology.com",
    "youtube": "https://www.youtube.com",
    "gmail": "https://mail.google.com",
    "calendar": "https://calendar.google.com",
    "claude": "https://claude.ai",
}


def log(problem):
    """Problems only, never what anyone said."""
    file = HERE / "jarvis-log.txt"
    old = file.read_text("utf-8")[-20000:] if file.exists() else ""
    file.write_text(f"{old}{time.strftime('%Y-%m-%d %H:%M:%S')} {problem}\n", "utf-8")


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
        if loudness(frame) > threshold:
            heard, quiet = True, 0
        else:
            quiet += 1
        if heard and quiet * FRAME / RATE >= QUIET_SECONDS:
            break
        if not heard and (i + 1) * FRAME / RATE >= START_SECONDS:
            return None
    return np.concatenate(frames) if heard else None


def sentences(text):
    """What to read aloud, in pieces, so Jarvis can start talking before the whole answer is ready."""
    text = re.sub(r"https?://\S+", "a link", re.sub(r"[*_#`]", "", text))
    return [s for s in re.split(r"(?<=[.!?:;])\s+|\n+", text.strip()) if re.search(r"\w", s)]


def voice_worker():
    """Runs as its own program, because the voice and the "Hey Jarvis" listener each bring their own AI engine."""
    import sherpa_onnx as so
    folder = HERE / "models" / "kokoro-en-v0_19"
    tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(
        kokoro=so.OfflineTtsKokoroModelConfig(model=str(folder / "model.onnx"), voices=str(folder / "voices.bin"),
                                              tokens=str(folder / "tokens.txt"), data_dir=str(folder / "espeak-ng-data")),
        num_threads=min(4, os.cpu_count() or 2))))
    for line in sys.stdin:                   # one sentence in, one sound out; ends when Jarvis closes
        audio = tts.generate(json.loads(line), sid=VOICE, speed=0.95)
        sound = wav(np.clip(np.array(audio.samples), -1, 1) * 32767, audio.sample_rate)
        print("SOUND " + base64.b64encode(sound).decode(), flush=True)


class Voice:
    """Kokoro, a free voice that runs on this laptop."""
    def __init__(self):
        self.worker = subprocess.Popen([sys.executable, str(HERE / "jarvis.py"), "--voice"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                       stderr=subprocess.DEVNULL, text=True, creationflags=0x08000000 if sys.platform == "win32" else 0)

    def make(self, text):
        self.worker.stdin.write(json.dumps(text) + "\n")
        self.worker.stdin.flush()
        for line in self.worker.stdout:
            if line.startswith("SOUND "):
                return base64.b64decode(line[6:])
        raise RuntimeError("the voice program closed")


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

    def play(self, sounds):
        """Play sounds in the window, one after another, and wait for the end. False if nothing took them."""
        self.stopped = False
        self.spoken.clear()
        seconds = 0
        for sound in sounds:
            if self.stopped or not self.pages:
                break
            self.clip += 1
            self.clips[str(self.clip)] = sound
            seconds += len(sound) / 48000
            self.show(play=self.clip)
        self.show(play=0)                    # 0 means that was the last one
        done = self.spoken.wait(seconds + 10)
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
            if not self.screen.play(s for part in ([first], pieces) for s in part):
                log("The window did not finish playing the voice.")
        except Exception as e:               # no voice is not a reason to lose the answer
            log(f"The voice failed: {type(e).__name__}: {e}")
            if self.voice.worker.poll() is not None:
                self.voice = Voice()             # start it again for next time
            self.screen.show(problem="My voice isn't working, so read this one. The reason is in jarvis-log.txt.")

    def answer(self, **request):
        """Ask, show, say, and open something if asked. True if Jarvis asked a question back."""
        self.screen.show(state="thinking", **({"you": request["text"], "answer": ""} if "text" in request else {}))
        reply = ask(self.key, **request)
        if reply.get("heard"):
            self.screen.show(you=reply["heard"])
        answer, wanted = reply.get("answer", ""), reply.get("open")
        if wanted:
            if wanted in OPEN:
                import webbrowser
                webbrowser.open(OPEN[wanted])
            else:
                answer = f"I don't have {wanted} on this laptop's list."
        if answer:
            self.say(answer)
        return answer.rstrip().endswith("?")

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

            noise = 100.0
            self.screen.show(state="ready")
            while mic.active and not self.screen.muted:
                frame = next_frame()
                called = max(model.predict(frame).values()) >= WAKE_SCORE
                if not called:
                    noise = 0.98 * noise + 0.02 * min(loudness(frame), 1500)
                    if self.screen.pressed.empty():
                        continue
                    called = self.pressed(*self.screen.pressed.get())
                while called:
                    self.screen.show(state="listening", you="", answer="")
                    time.sleep(0.25)             # let the chime finish, so it isn't recorded
                    fresh()
                    said = record(heard_frame, noise)
                    called = said is not None and self.answer(audio=base64.b64encode(wav(said, RATE)).decode())
                self.screen.show(state="ready")
                fresh()

    def run(self):
        while True:
            try:
                self.listen()
            except Exception as e:               # microphone unplugged, laptop slept: try again
                log(f"The microphone stopped: {type(e).__name__}: {e}")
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
        sys.exit(0 if len(Voice().make("Ready.")) > 10000 else 1)
    else:
        main()
