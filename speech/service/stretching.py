"""
Changes how fast a voice speaks without changing its pitch: Pokka has no setting for that. The method is
WSOLA. The output is put together from short pieces of the input, which are taken closer together or farther
apart than they are written. Each one is shifted a little to where it continues the one before best, so that
the periods of the voice stay whole.
"""

from collections.abc import Iterable, Iterator

import numpy as np

# In samples at 24 kHz. Every HOP of output crosses over from one piece of the input to the next.
HOP = 360
# How much is compared to find the best continuation, and how far from its place a piece may be taken.
# The range holds a whole period of a voice down to 50 Hz.
MATCH = 480
SEARCH = 240

_FADE_IN = (0.5 - 0.5 * np.cos(np.pi * (np.arange(HOP) + 0.5) / HOP)).astype(np.float32)
_NOTHING = np.zeros(0, np.float32)


class Stretch:
    """One sentence. The result does not depend on how the input is cut into pieces."""

    def __init__(self, speed: float):
        self._speed = speed
        # The input that is still needed, and the position of its first sample in the whole input.
        self._kept = _NOTHING
        self._first = 0
        self._received = 0
        self._hops = 0
        # Where the last piece was taken from.
        self._taken = 0

    def push(self, samples: np.ndarray) -> np.ndarray:
        """Takes the next input and returns the output that it completes."""
        samples = np.asarray(samples, np.float32).ravel()
        self._kept = np.concatenate((self._kept, samples))
        self._received += len(samples)
        hops = []
        while self._received >= self._needed():
            hops.append(self._hop())
        return np.concatenate(hops) if hops else _NOTHING

    def finish(self) -> np.ndarray:
        """The rest, so that the whole output is as long as the input divided by the speed."""
        length = round(self._received / self._speed)
        produced = self._hops * HOP
        hops = []
        while self._hops * HOP < length:
            # Silence follows the sentence.
            missing = self._needed() - self._first - len(self._kept)
            if missing > 0:
                self._kept = np.concatenate((self._kept, np.zeros(missing, np.float32)))
            hops.append(self._hop())
        return np.concatenate(hops)[: length - produced] if hops else _NOTHING

    def _place(self) -> int:
        """Where the next piece would be taken without the shift."""
        return round(self._hops * HOP * self._speed)

    def _needed(self) -> int:
        """How much input the next hop needs."""
        if not self._hops:
            # No more than the output may become long.
            return max(HOP, round(HOP * self._speed))
        return max(self._place() + SEARCH, self._taken + HOP) + MATCH

    def _part(self, start: int, length: int) -> np.ndarray:
        return self._kept[start - self._first : start - self._first + length]

    def _hop(self) -> np.ndarray:
        if not self._hops:
            sound = self._part(0, HOP).copy()
        else:
            # What would be heard next without a change of speed.
            follows = self._part(self._taken + HOP, MATCH)
            lowest = max(self._place() - SEARCH, 0)
            near = self._part(lowest, self._place() + SEARCH - lowest + MATCH)
            energy = np.concatenate(([0.0], np.cumsum(np.square(near, dtype=np.float64))))
            likeness = np.correlate(near, follows) / np.sqrt(energy[MATCH:] - energy[:-MATCH] + 1e-9)
            self._taken = lowest + int(np.argmax(likeness))
            sound = follows[:HOP] + (self._part(self._taken, HOP) - follows[:HOP]) * _FADE_IN
        self._hops += 1
        unused = min(self._taken + HOP, max(self._place() - SEARCH, 0))
        self._kept = self._kept[unused - self._first :]
        self._first = unused
        return sound


def stretched(pieces: Iterable[np.ndarray], speed: float) -> Iterator[np.ndarray]:
    """The sound at this speed, piece by piece as it arrives. At 1 it is passed through as it is."""
    if speed == 1:
        yield from pieces
        return
    stretch = Stretch(speed)
    for samples in pieces:
        yield stretch.push(samples)
    yield stretch.finish()
