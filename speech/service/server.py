"""The internal HTTP interface. Only voicebuddy-app can reach it."""

import json
import math
import queue
import re
import select
import socket
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from .hearing import Hearing, Log, RecognitionFailed, TooManyConversations, UnknownConversation
from .speaking import Sentence, Speaking, SpeechFailed
from .voices import MAX_SPEED, MAX_TEMPERATURE, MAX_TEXT, MIN_SPEED, VOICES

MAX_AUDIO_BYTES = 32_000
MAX_SPEECH_BYTES = 16_000
AUDIO_PATH = re.compile(r"/audio/([0-9a-zA-Z-]{1,64})")


def _number(value: object, lowest: float, highest: float) -> bool:
    return type(value) in (int, float) and math.isfinite(value) and lowest <= value <= highest


def parse_sentence(body: bytes) -> Sentence | None:
    try:
        request = json.loads(body)
        text, language, voice = request["text"], request["language"], request["voice"]
        temperature = request["temperature"]
        # A web service from before the setting sends none.
        speed = request.get("speed", 1.0)
    except (ValueError, KeyError, TypeError):
        return None
    valid = (
        isinstance(text, str)
        and text.strip()
        and len(text) <= MAX_TEXT
        and isinstance(language, str)
        and voice in VOICES.get(language, ())
        and _number(temperature, 0, MAX_TEMPERATURE)
        and _number(speed, MIN_SPEED, MAX_SPEED)
    )
    return Sentence(text, language, voice, float(temperature), float(speed)) if valid else None


def closed(connection: socket.socket) -> bool:
    """Whether the other side has gone. It sends nothing while it waits for an answer."""
    readable, _, _ = select.select([connection], [], [], 0)
    if not readable:
        return False
    try:
        return connection.recv(1, socket.MSG_PEEK) == b""
    except OSError:
        return True


class SpeechServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 32

    def __init__(self, address: tuple[str, int], hearing: Hearing, speaking: Speaking, log: Log):
        self.hearing = hearing
        self.speaking = speaking
        self.log = log
        super().__init__(address, Handler)

    def handle_error(self, request, client_address) -> None:
        # The default prints the exception, which may quote what it worked on.
        if not isinstance(sys.exception(), ConnectionError):
            self.log("connection", "failed", 0)


class Handler(BaseHTTPRequestHandler):
    server: SpeechServer
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    timeout = 70

    def log_message(self, format: str, *args) -> None:
        pass

    def do_GET(self) -> None:
        if self.path == "/healthz":
            # A service that can no longer recognize or speak must not count as ready.
            alive = self.server.hearing.alive and self.server.speaking.alive
            self._json(200 if alive else 503, {"status": "ok" if alive else "failed"})
        else:
            self._json(404, {})

    def do_DELETE(self) -> None:
        match = AUDIO_PATH.fullmatch(self.path)
        if match:
            self.server.hearing.forget(match[1])
        self._json(200 if match else 404, {})

    def do_POST(self) -> None:
        url = urlsplit(self.path)
        match = AUDIO_PATH.fullmatch(url.path)
        limit = MAX_AUDIO_BYTES if match else MAX_SPEECH_BYTES if url.path == "/speech" else 0
        length = self.headers.get("Content-Length", "")
        if not limit or not length.isdecimal() or int(length) > limit:
            # The body was not read, so the connection cannot be used again.
            self.close_connection = True
            return self._json(413 if limit else 404, {})
        body = self.rfile.read(int(length))
        if match:
            self._hear(match[1], parse_qs(url.query).get("piece", [""])[0], body)
        else:
            self._speak(body)

    def _hear(self, conversation: str, piece: str, pcm: bytes) -> None:
        if not re.fullmatch(r"[1-9][0-9]{0,8}", piece) or not pcm or len(pcm) % 2:
            return self._json(400, {})
        try:
            self._json(200, self.server.hearing.piece(conversation, int(piece), pcm))
        except UnknownConversation:
            self._json(404, {})
        except TooManyConversations:
            self._json(503, {})
        except RecognitionFailed:
            self.server.log("recognition", "failed", 0)
            self._json(500, {})

    def _speak(self, body: bytes) -> None:
        sentence = parse_sentence(body)
        if sentence is None:
            return self._json(400, {})
        started = time.monotonic()
        self.server.speaking.speak(sentence)
        outcome = "cancelled"
        try:
            outcome = self._stream(sentence)
        except OSError:
            pass
        finally:
            sentence.cancelled.set()
            if outcome != "done":
                self.close_connection = True
            self.server.log("speech", outcome, time.monotonic() - started)

    def _stream(self, sentence: Sentence) -> str:
        begun = False
        while True:
            try:
                sound = sentence.next(timeout=0.05)
            except queue.Empty:
                if closed(self.connection):
                    return "cancelled"
                continue
            except SpeechFailed:
                # After the first sound only a broken answer can tell the failure.
                if not begun:
                    self._json(500, {})
                return "failed"
            if closed(self.connection):
                return "cancelled"
            if not begun:
                begun = True
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
            self.wfile.write(b"%x\r\n%s\r\n" % (len(sound), sound) if sound else b"0\r\n\r\n")
            if not sound:
                return "done"

    def _json(self, status: int, value: dict) -> None:
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
