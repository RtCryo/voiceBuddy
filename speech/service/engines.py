"""The real engines. Nothing else in the service knows them."""

import importlib.util
import os
from collections.abc import Iterator
from pathlib import Path

import numpy as np

from .phrases import RATE
from .voices import VOICES

THREADS = 4
MAX_TOKENS = 280
# Always the same, so that a voice sounds alike in every sentence.
SEED = 470


def load_parakeet(directory: Path):
    import sherpa_onnx

    recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(directory / "encoder.int8.onnx"),
        decoder=str(directory / "decoder.int8.onnx"),
        joiner=str(directory / "joiner.int8.onnx"),
        tokens=str(directory / "tokens.txt"),
        num_threads=THREADS,
        model_type="nemo_transducer",
    )

    def recognize(samples: np.ndarray) -> str:
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, samples)
        recognizer.decode_stream(stream)
        # Sound that it cannot spell must not be read as a word.
        return " ".join(stream.result.text.replace("<unk>", " ").split())

    return recognize


def _pokka_native():
    """Pokka's engine alone: importing the package would need libraries for training and for files."""
    package = importlib.util.find_spec("pokka")
    path = next(Path(package.submodule_search_locations[0]).glob("_native*"))
    spec = importlib.util.spec_from_file_location("_native", path)
    native = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(native)
    return native


def load_pokka(directory: Path):
    os.environ["RAYON_NUM_THREADS"] = str(THREADS)
    native = _pokka_native()
    engine = native.PokkaEngine(str(directory))
    voices = {voice: engine.resolve_voice(voice) for offered in VOICES.values() for voice in offered}

    def synthesize(text: str, language: str, voice: str, temperature: float) -> Iterator[np.ndarray]:
        def encode(part: str):
            return engine.encode(part, language)

        for index, chunk in enumerate(native.split_text_chunks(text, encode, max_tokens=MAX_TOKENS)):
            tokens = encode(chunk.text)
            yield from engine.stream_with_latents(
                tokens,
                voices[voice],
                temp=temperature,
                seed=SEED + index,
                chunk_frames=4,
                max_steps=native.default_chunk_max_steps(len(tokens)),
            )

    return synthesize
