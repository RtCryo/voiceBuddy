import http.client
import json
import threading
import time
import unittest

import numpy as np

from service.hearing import Hearing
from service.server import SpeechServer
from service.speaking import Speaking

from .test_hearing import QUIET, Panic, tone

SENTENCE = {"text": "Der Zahnarzt ist um zehn.", "language": "de", "voice": "de", "temperature": 0.3}


class Voice:
    """Makes one piece of sound per permit and counts what is in work."""

    def __init__(self, pieces: int = 3, permits: int = 10_000, samples: int = 100):
        self.samples = samples
        self.pieces, self.permits = pieces, threading.Semaphore(permits)
        self.running, self.most, self.spoken, self.lock = 0, 0, [], threading.Lock()

    def __call__(self, text, language, voice, temperature):
        if text == "fail":
            raise RuntimeError(text)
        if text == "panic":
            raise Panic(text)
        with self.lock:
            self.spoken.append(text)
            self.running += 1
            self.most = max(self.most, self.running)
        try:
            for index in range(self.pieces):
                self.permits.acquire(timeout=5)
                if text == "fail later" and index:
                    raise RuntimeError(text)
                yield np.full(self.samples, 0.5, np.float32)
        finally:
            with self.lock:
                self.running -= 1


class ServerTest(unittest.TestCase):
    def serve(self, voice: Voice, recognize=lambda samples: "Zahnarzt"):
        self.log: list[tuple] = []

        def log(*line):
            self.log.append(line)

        server = SpeechServer(("127.0.0.1", 0), Hearing(recognize, log=log), Speaking(voice, log=log), log)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def ask(self, method: str, path: str, body=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        self.addCleanup(connection.close)
        connection.request(method, path, json.dumps(body) if isinstance(body, dict) else body)
        return connection

    def status(self, method: str, path: str, body=None) -> int:
        response = self.ask(method, path, body).getresponse()
        response.read()
        return response.status

    def until(self, condition) -> None:
        end = time.monotonic() + 3
        while not condition():
            self.assertLess(time.monotonic(), end)
            time.sleep(0.005)

    def test_sound_is_sent_as_it_is_made(self):
        voice = Voice(permits=1)
        self.serve(voice)
        response = self.ask("POST", "/speech", SENTENCE).getresponse()
        self.assertEqual(response.status, 200)
        self.assertEqual(np.frombuffer(response.read(200), "<i2").tolist(), [16383] * 100)
        self.assertEqual(voice.running, 1, "the sentence is still being made")
        for _ in range(2):
            voice.permits.release()
        self.assertEqual(len(response.read()), 400)

    def test_the_speed_changes_how_long_the_sound_is(self):
        self.serve(Voice(samples=2400))
        for change, count in (({}, 7200), ({"speed": 1}, 7200), ({"speed": 1.5}, 4800), ({"speed": 0.8}, 9000)):
            response = self.ask("POST", "/speech", SENTENCE | change).getresponse()
            self.assertEqual(len(response.read()), 2 * count, change)

    def test_requests_wait_in_order_and_cancelled_ones_do_not_delay_them(self):
        voice = Voice(permits=0)
        self.serve(voice)
        running = [self.ask("POST", "/speech", SENTENCE | {"text": name}) for name in ("one", "two")]
        self.until(lambda: voice.running == 2)
        gone = self.ask("POST", "/speech", SENTENCE | {"text": "three"})
        time.sleep(0.1)
        last = self.ask("POST", "/speech", SENTENCE | {"text": "four"})
        time.sleep(0.1)
        gone.close()
        self.until(lambda: ("speech", "cancelled") in [line[:2] for line in self.log])
        for _ in range(9):
            voice.permits.release()
        for connection in (*running, last):
            self.assertEqual(len(connection.getresponse().read()), 600)
        self.assertCountEqual(voice.spoken, ["one", "two", "four"])
        self.assertEqual(voice.most, 2)

    def test_a_closed_request_frees_the_engine(self):
        voice = Voice(pieces=1000, permits=1)
        self.serve(voice)
        connection = self.ask("POST", "/speech", SENTENCE)
        response = connection.getresponse()
        response.read(200)
        # The socket stays open until both are closed.
        response.close()
        connection.close()
        self.until(lambda: self.log)
        voice.permits.release()
        self.until(lambda: voice.running == 0)

    def test_a_slow_listener_does_not_hold_the_engine(self):
        voice = Voice(pieces=200, samples=20_000)
        self.serve(voice)
        response = self.ask("POST", "/speech", SENTENCE).getresponse()
        self.until(lambda: voice.running == 0)
        self.assertEqual(len(response.read()), 200 * 40_000)

    def test_invalid_requests(self):
        voice = Voice()
        self.serve(voice)
        for change in (
            {"text": ""},
            {"text": "  "},
            {"text": "x" * 1001},
            {"text": 1},
            {"language": "es"},
            {"language": ["de"]},
            {"voice": "ru"},
            {"voice": None},
            {"temperature": 1.6},
            {"temperature": -0.1},
            {"temperature": True},
            {"temperature": "0.3"},
            {"temperature": float("nan")},
            {"speed": 0.6},
            {"speed": 1.6},
            {"speed": True},
            {"speed": "1"},
            {"speed": None},
            {"speed": float("nan")},
        ):
            self.assertEqual(self.status("POST", "/speech", SENTENCE | change), 400, change)
        self.assertEqual(self.status("POST", "/speech", b"\xff"), 400)
        self.assertEqual(self.status("POST", "/speech", b"[]"), 400)
        self.assertEqual(self.status("POST", "/speech", b"x" * 20_000), 413)
        self.assertEqual(voice.spoken, [])
        for path, body, status in (
            ("/audio/a", b"ab", 400),
            ("/audio/a?piece=0", b"ab", 400),
            ("/audio/a?piece=1", b"abc", 400),
            ("/audio/a?piece=1", b"", 400),
            ("/audio/a?piece=2", b"ab", 404),
            ("/audio/a?piece=1", b"x" * 32_002, 413),
            ("/audio/../a?piece=1", b"ab", 404),
            ("/x", b"", 404),
        ):
            self.assertEqual(self.status("POST", path, body), status, path)

    def test_sound_becomes_text_until_the_conversation_is_deleted(self):
        self.serve(Voice())
        connection = self.ask("POST", "/audio/a?piece=1", tone(1, 0.01) + b"")
        self.assertTrue(json.loads(connection.getresponse().read())["open"])
        number = 1
        texts = []
        while not texts:
            number += 1
            connection.request("POST", f"/audio/a?piece={number}", tone(0.4, QUIET))
            texts = [text for text in json.loads(connection.getresponse().read())["texts"] if text["final"]]
        self.assertEqual(texts[0]["text"], "Zahnarzt")
        self.assertEqual(self.status("DELETE", "/audio/a"), 200)
        self.assertEqual(self.status("POST", f"/audio/a?piece={number + 1}", tone(0.4, QUIET)), 404)

    def test_a_panic_of_the_voice_fails_its_sentence_and_no_worker(self):
        voice = Voice()
        self.serve(voice)
        # More often than there are workers.
        for _ in range(3):
            self.assertEqual(self.status("POST", "/speech", SENTENCE | {"text": "panic"}), 500)
        self.assertEqual(self.status("POST", "/speech", SENTENCE), 200)
        self.until(lambda: len(self.log) == 7)
        self.assertEqual([line[:2] for line in self.log].count(("speech", "Panic")), 3)

    def test_the_health_check_fails_without_workers(self):
        def gone(*args):
            raise SystemExit

        self.serve(Voice(), gone)
        self.assertEqual(self.status("GET", "/healthz"), 200)
        for name in "ab":
            for number, sound in enumerate((tone(0.5, 0.01), tone(0.6, QUIET), tone(0.6, QUIET)), 1):
                self.assertEqual(self.status("POST", f"/audio/{name}?piece={number}", sound), 200)
        self.until(lambda: self.status("GET", "/healthz") == 503)

    def test_the_log_holds_no_words(self):
        def broken(samples):
            raise RuntimeError("Zahnarzt")

        self.serve(Voice(), broken)
        self.assertEqual(self.status("GET", "/healthz"), 200)
        self.assertEqual(self.status("POST", "/speech", SENTENCE), 200)
        self.assertEqual(self.status("POST", "/speech", SENTENCE | {"text": "fail"}), 500)
        with self.assertRaises(http.client.IncompleteRead):
            self.ask("POST", "/speech", SENTENCE | {"text": "fail later"}).getresponse().read()
        self.assertEqual(self.status("POST", "/audio/a?piece=1", tone(0.5, 0.01) + tone(0.5, QUIET)), 200)
        number = 2
        while self.status("POST", f"/audio/a?piece={number}", tone(1, QUIET)) == 200:
            number += 1
        self.until(lambda: len(self.log) == 7)
        # The kind of an unexpected error is named, never what it says.
        self.assertEqual(
            [line[:2] for line in self.log],
            [
                ("speech", "done"),
                ("speech", "RuntimeError"),
                ("speech", "failed"),
                ("speech", "RuntimeError"),
                ("speech", "failed"),
                ("recognition", "RuntimeError"),
                ("recognition", "failed"),
            ],
        )
        self.assertNotIn("Zahnarzt", str(self.log))
        self.assertTrue(all(isinstance(line[2], (int, float)) for line in self.log))


if __name__ == "__main__":
    unittest.main()
