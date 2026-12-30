"""Loads both engines, lets each work once, and then listens: an answer of /healthz means ready."""

import ctypes
import json
import os
import signal
import sys
import threading
import time
from pathlib import Path

import numpy as np

from .engines import load_parakeet, load_pokka
from .hearing import Hearing
from .phrases import RATE
from .server import SpeechServer
from .speaking import Speaking

MODELS = Path(os.environ.get("SPEECH_MODELS", "/models"))
PORT = int(os.environ.get("PORT", "8080"))


def private_log():
    """
    Writes one JSON line per event. Everything else that the process or a native library prints is
    dropped from now on, because a panic of an engine can quote the text it worked on.
    """
    output = os.fdopen(os.dup(1), "w", buffering=1)
    nowhere = os.open(os.devnull, os.O_WRONLY)
    sys.stdout.flush()
    os.dup2(nowhere, 1)
    os.dup2(nowhere, 2)

    def log(operation: str, outcome: str, seconds: float) -> None:
        output.write(json.dumps({"operation": operation, "outcome": outcome, "seconds": round(seconds, 2)}) + "\n")

    return log


def forbid_core_dumps() -> None:
    """A crash must not write the memory, with sound and words in it, to a disk."""
    if sys.platform == "linux":
        pr_set_dumpable = 4
        ctypes.CDLL(None).prctl(pr_set_dumpable, 0)


def main() -> None:
    # The first process of a container gets no default handling of this signal.
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
    forbid_core_dumps()
    started = time.monotonic()
    recognize = load_parakeet(MODELS / "parakeet")
    synthesize = load_pokka(MODELS / "pokka")
    recognize(np.zeros(RATE, np.float32))
    for _ in synthesize("Готово.", "ru", "ru-f", 0.3):
        pass
    log = private_log()
    hearing = Hearing(recognize, log=log)

    def forget_idle() -> None:
        while True:
            time.sleep(10)
            hearing.forget_idle()

    threading.Thread(target=forget_idle, daemon=True).start()
    server = SpeechServer(("0.0.0.0", PORT), hearing, Speaking(synthesize, log=log), log)
    log("start", "ready", time.monotonic() - started)
    server.serve_forever()


if __name__ == "__main__":
    main()
