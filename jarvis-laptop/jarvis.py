"""Jarvis on a laptop. Say "Hey Jarvis", then talk. Or run it with --type and type instead.

Listening for "Hey Jarvis" happens on this laptop. Nothing is sent anywhere until you say it;
then only that one request goes to Zara's own Jarvis (and its free AI, to turn speech into text).
"""
import argparse, base64, io, json, os, queue, subprocess, sys, time, urllib.error, urllib.request, wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
URL = os.environ.get("JARVIS_URL", "https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/ask")
RATE, FRAME = 16000, 1280            # 80 ms pieces, what the wake word model expects
WAKE_SCORE = 0.5
MAX_SECONDS, QUIET_SECONDS, START_SECONDS = 20, 1.2, 5

# "Open ..." only works for things on this list. Add your own lines: name = web address.
OPEN = {
    "hub": "https://carlos-hub-blond.vercel.app",
    "schoology": "https://app.schoology.com",
    "youtube": "https://www.youtube.com",
    "gmail": "https://mail.google.com",
    "calendar": "https://calendar.google.com",
    "claude": "https://claude.ai",
}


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


def wav_base64(samples):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(samples.astype("<i2").tobytes())
    return base64.b64encode(out.getvalue()).decode()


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


def speak(text):
    print("Jarvis:", text, flush=True)
    if sys.platform != "win32":
        return
    # Windows' own voice. The words go in through stdin, so they can never run as a command.
    script = ("[Console]::InputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Speech; "
              "$v=New-Object System.Speech.Synthesis.SpeechSynthesizer; $v.Rate=1; "
              "$g=$v.GetInstalledVoices()|?{$_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-GB'}|select -First 1; "
              "if($g){$v.SelectVoice($g.VoiceInfo.Name)}; $v.Speak([Console]::In.ReadToEnd())")
    subprocess.run(["powershell", "-NoProfile", "-Command", script], input=text.encode(), creationflags=0x08000000, timeout=120, check=False)


def beep(high=True):
    if sys.platform == "win32":
        import winsound
        winsound.Beep(880 if high else 440, 120)


def handle(reply):
    """Say the answer and open something if asked. True if Jarvis asked a question back."""
    if reply.get("heard"):
        print("You:", reply["heard"], flush=True)
    answer, wanted = reply.get("answer", ""), reply.get("open")
    if wanted:
        if wanted in OPEN:
            import webbrowser
            webbrowser.open(OPEN[wanted])
        else:
            answer = f"I don't have {wanted} on this laptop's list."
    if answer:
        speak(answer)
    return answer.rstrip().endswith("?")


def listen(key):
    import sounddevice as sd
    from openwakeword.model import Model

    model = Model(wakeword_models=[str(HERE / "models" / "hey_jarvis_v0.1.onnx")], inference_framework="onnx",
                  melspec_model_path=str(HERE / "models" / "melspectrogram.onnx"),
                  embedding_model_path=str(HERE / "models" / "embedding_model.onnx"))
    sound = queue.Queue()
    with sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=FRAME,
                        callback=lambda data, *_: sound.put(data[:, 0].copy())) as mic:
        def next_frame():
            return sound.get(timeout=10)     # no sound for 10 s means the microphone went away

        def fresh():                         # forget what the mic heard while Jarvis was talking
            while not sound.empty():
                sound.get_nowait()
            model.reset()

        noise = 100.0
        print('Listening for "Hey Jarvis". Close this window to stop.', flush=True)
        while mic.active:
            frame = next_frame()
            if max(model.predict(frame).values()) < WAKE_SCORE:
                noise = 0.98 * noise + 0.02 * min(loudness(frame), 1500)
                continue
            again = True
            while again:
                beep()
                fresh()
                said = record(next_frame, noise)
                if said is None:
                    beep(high=False)
                    break
                again = handle(ask(key, audio=wav_base64(said)))
            fresh()


def main():
    p = argparse.ArgumentParser(description="Jarvis on this laptop")
    p.add_argument("--type", action="store_true", help="type instead of talking")
    args = p.parse_args()
    key = (HERE / "jarvis-key.txt").read_text().strip()
    if args.type:
        print("Type to Jarvis. Press Enter on an empty line to stop.")
        while text := input("You: ").strip():
            handle(ask(key, text=text))
        return
    while True:
        try:
            listen(key)
        except KeyboardInterrupt:
            return
        except Exception as e:               # microphone unplugged, laptop slept: try again
            print(f"The microphone stopped ({type(e).__name__}: {e}). Trying again in 15 seconds.", flush=True)
            time.sleep(15)


if __name__ == "__main__":
    main()
