"""
Checks a running speech service with its real engines: every voice says a sentence, and the recognition must
understand it. Nothing but the service is needed, so it runs inside the container (docs/server-speech.md):

    docker exec -i voicebuddy-speech python - < speech/check.py
"""

import http.client
import json
import re
import sys
import time

import numpy as np

from service.phrases import FRAME, TARGET_LEVEL, loudness

HOST, PORT = "127.0.0.1", 8080
PIECE_SECONDS = 0.15
# For each language a sentence and what must be in its text. The recognition writes numbers in either way.
SENTENCES = {
    "en": ("Put the dentist on Thursday at half past four.", ["dentist", "thursday", "half past four|4:30"]),
    "ru": ("Запиши Мишу на футбол в среду с пяти до половины седьмого.", ["сред", "пяти|5", "половины седьмого|6:30"]),
    "uk": ("Запиши лікаря на четвер о пів на восьму.", ["лікар", "четвер", "пів на восьму|7:30"]),
    "de": ("Trag Jonas am Mittwoch von fünf bis halb sieben für Fußball ein.", ["mittwoch", "halb sieben|6:30|18:30"]),
    "fr": ("Mets le dentiste jeudi à dix-sept heures trente.", ["dentiste", "jeudi", "trente|17 ?h.*30"]),
}
VOICES = {"en": ["en-us-f", "en-us-m"], "ru": ["ru-f", "ru"], "uk": ["uk"], "de": ["de"], "fr": ["fr"]}
failed = False


def report(name: str, ok: bool, detail: str) -> None:
    global failed
    failed |= not ok
    print("ok    " if ok else "FAILED", name, "|", detail, flush=True)


def request_speech(text: str, language: str, voice: str):
    connection = http.client.HTTPConnection(HOST, PORT, timeout=60)
    body = json.dumps({"text": text, "language": language, "voice": voice, "temperature": 0.3})
    connection.request("POST", "/speech", body)
    return connection


def speak(text: str, language: str, voice: str) -> tuple[np.ndarray, float, float]:
    started = time.monotonic()
    response = request_speech(text, language, voice).getresponse()
    sound = response.read(2)
    first = time.monotonic() - started
    sound += response.read()
    return np.frombuffer(sound, "<i2").astype(np.float32) / 32768, first, time.monotonic() - started


def to_16k(samples: np.ndarray) -> np.ndarray:
    count = len(samples) * 2 // 3
    spectrum = np.fft.rfft(samples)[: count // 2 + 1]
    return np.fft.irfft(spectrum, count) * count / len(samples)


def at_speech_level(samples: np.ndarray) -> tuple[np.ndarray, float]:
    """
    Brings the sound to one level and returns the level it had. The voices differ several times in level, and
    "quiet" must mean the same microphone for all of them, not a share of what a voice happens to produce.
    """
    frames = samples[: len(samples) // FRAME * FRAME].reshape(-1, FRAME)
    level = loudness(np.sqrt(np.mean(frames * frames, axis=1)).tolist())
    return samples * (TARGET_LEVEL / max(level, 1e-5)), level


def hear(name: str, samples: np.ndarray, level: float) -> tuple[str, float]:
    """Sends the sound like a device, as fast as it was recorded, and returns the text and the wait after its end."""
    silence = np.zeros(8000)
    sound = np.concatenate([silence, samples * level, np.zeros(16000 * 6)])
    size = round(PIECE_SECONDS * 16000)
    ends = (len(silence) + len(samples)) / 16000
    connection = http.client.HTTPConnection(HOST, PORT, timeout=10)
    texts, started = [], time.monotonic()
    for number, start in enumerate(range(0, len(sound), size), 1):
        time.sleep(max(0.0, started + number * PIECE_SECONDS - time.monotonic()))
        pcm = (np.clip(sound[start : start + size], -1, 1) * 32767).astype("<i2").tobytes()
        connection.request("POST", f"/audio/{name}?piece={number}", pcm)
        answer = json.loads(connection.getresponse().read())
        texts += [text["text"] for text in answer["texts"] if text["final"]]
        if texts and not answer["open"]:
            break
    waited = time.monotonic() - started - ends
    connection.request("DELETE", f"/audio/{name}")
    connection.getresponse().read()
    return " ".join(texts), waited


def wait_until_ready() -> None:
    for _ in range(120):
        try:
            connection = http.client.HTTPConnection(HOST, PORT, timeout=5)
            connection.request("GET", "/healthz")
            connection.getresponse().read()
            return
        except OSError:
            time.sleep(1)
    sys.exit("The service does not answer.")


def main() -> None:
    wait_until_ready()
    for language, voices in VOICES.items():
        text, wanted = SENTENCES[language]
        for voice in voices:
            samples, first, total = speak(text, language, voice)
            seconds = len(samples) / 24000
            sound, spoken_at = at_speech_level(to_16k(samples))
            report(
                f"{voice} speaks",
                1 < seconds < 15,
                f"first sound {first:.2f} s, {seconds:.1f} s of sound in {total:.2f} s, level {spoken_at:.3f}",
            )
            for name, level in (("normal", 1), ("quiet", 0.02)):
                heard, waited = hear(f"check-{voice}-{name}", sound, level)
                ok = all(re.search(part, heard.lower()) for part in wanted)
                report(f"{voice} is understood, {name}", ok, f"{heard} ({waited:.2f} s after the last sound)")

    # Two cancelled answers must not delay the next one.
    long = " ".join([SENTENCES["ru"][0]] * 12)
    for _ in range(2):
        connection = request_speech(long, "ru", "ru-f")
        response = connection.getresponse()
        response.read(2)
        response.close()
        connection.close()
    _, first, _ = speak(SENTENCES["ru"][0], "ru", "ru-f")
    report("speech after two cancelled answers", first < 1, f"first sound {first:.2f} s")
    sys.exit(failed)


main()
