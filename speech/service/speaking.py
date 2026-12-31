"""Speaks sentences, two at a time and in the order of the requests."""

import queue
import threading
from collections.abc import Callable, Iterator

import numpy as np

from .hearing import Log
from .stretching import stretched

WORKERS = 2

Synthesize = Callable[[str, str, str, float], Iterator[np.ndarray]]


class Sentence:
    """One request. Its sound waits here, so a slow listener does not hold the engine."""

    def __init__(self, text: str, language: str, voice: str, temperature: float, speed: float = 1.0):
        self.request = (text, language, voice, temperature)
        self.speed = speed
        self.cancelled = threading.Event()
        self._sound: queue.SimpleQueue[bytes | None | Exception] = queue.SimpleQueue()

    def put(self, item: bytes | None | Exception) -> None:
        self._sound.put(item)

    def next(self, timeout: float) -> bytes | None:
        """The next sound, or None at the end. Raises queue.Empty after the timeout, or the engine's error."""
        item = self._sound.get(timeout=timeout)
        if isinstance(item, Exception):
            raise item
        return item


class SpeechFailed(Exception):
    pass


def to_pcm(samples: np.ndarray) -> bytes:
    return (np.clip(np.asarray(samples).ravel(), -1, 1) * 32767).astype("<i2").tobytes()


class Speaking:
    def __init__(self, synthesize: Synthesize, workers: int = WORKERS, log: Log = lambda *line: None):
        self._synthesize = synthesize
        self._log = log
        self._waiting: queue.SimpleQueue[Sentence] = queue.SimpleQueue()
        self._workers = [threading.Thread(target=self._work, daemon=True) for _ in range(workers)]
        for worker in self._workers:
            worker.start()

    @property
    def alive(self) -> bool:
        return any(worker.is_alive() for worker in self._workers)

    def speak(self, sentence: Sentence) -> None:
        self._waiting.put(sentence)

    def _work(self) -> None:
        while True:
            self._speak(self._waiting.get())

    def _speak(self, sentence: Sentence) -> None:
        if sentence.cancelled.is_set():
            return
        try:
            for samples in stretched(self._synthesize(*sentence.request), sentence.speed):
                if sentence.cancelled.is_set():
                    return
                if len(samples):
                    sentence.put(to_pcm(samples))
            sentence.put(None)
        except (KeyboardInterrupt, SystemExit):
            raise
        # Also the panic of Pokka, which is written in Rust: it is no Exception.
        except BaseException as error:
            # The engine's own message may contain the sentence.
            self._log("speech", type(error).__name__, 0)
            sentence.put(SpeechFailed())
