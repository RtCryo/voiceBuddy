import unittest
from functools import partial

import numpy as np

from service.speaking import Sentence, Speaking, to_pcm
from service.stretching import stretched

RATE = 24000
SPEEDS = (0.7, 0.8, 0.9, 1.1, 1.3, 1.5)


def voice(pitch: float, seconds: float = 2.0) -> np.ndarray:
    """A sound like a vowel: the pitch and two overtones."""
    time = np.arange(int(RATE * seconds)) / RATE
    waves = sum(level * np.sin(2 * np.pi * pitch * over * time) for over, level in ((1, 0.5), (2, 0.25), (3, 0.12)))
    return waves.astype(np.float32)


def cut(samples: np.ndarray, sizes: tuple[int, ...]) -> list[np.ndarray]:
    pieces, start = [], 0
    while start < len(samples):
        size = sizes[len(pieces) % len(sizes)]
        pieces.append(samples[start : start + size])
        start += size
    return pieces


def at(samples: np.ndarray, speed: float, sizes: tuple[int, ...] = (7680,)) -> np.ndarray:
    return np.concatenate([np.zeros(0, np.float32), *stretched(cut(samples, sizes), speed)])


def pitch_of(samples: np.ndarray) -> float:
    spectrum = np.abs(np.fft.rfft(samples * np.hanning(len(samples)), 1 << 19))
    return int(np.argmax(spectrum)) * RATE / (1 << 19)


class StretchingTest(unittest.TestCase):
    def test_the_length_follows_the_speed_and_the_pitch_stays(self):
        for pitch in (70, 110, 220):
            for speed in SPEEDS:
                sound = at(voice(pitch), speed)
                self.assertEqual(len(sound), round(2 * RATE / speed), (pitch, speed))
                self.assertAlmostEqual(pitch_of(sound), pitch, delta=pitch * 0.01, msg=(pitch, speed))

    def test_a_periodic_sound_has_no_seams(self):
        steepest = np.abs(np.diff(voice(110))).max()
        for speed in SPEEDS:
            # The very end fades into the silence behind the input.
            sound = at(voice(110), speed)[: -RATE // 10]
            self.assertLess(np.abs(np.diff(sound)).max(), steepest * 1.1, speed)
            # A cancellation at a crossover would lower the level there.
            frames = sound[: len(sound) // 480 * 480].reshape(-1, 480)
            level = np.sqrt(np.mean(frames**2, axis=1))
            self.assertLess(level.max() / level.min(), 1.15, speed)

    def test_the_pieces_of_the_input_do_not_change_the_result(self):
        samples = np.random.default_rng(1).uniform(-0.5, 0.5, RATE).astype(np.float32)
        for speed in (0.7, 1.5):
            whole = at(samples, speed, (RATE,))
            for sizes in ((1,) * 50 + (1000,), (7680,), (333, 0, 5000, 17)):
                np.testing.assert_array_equal(at(samples, speed, sizes), whole, str((speed, sizes[-1])))

    def test_sound_comes_with_the_first_piece(self):
        for speed in SPEEDS:
            first = next(stretched(iter([voice(110)[:7680]]), speed))
            # At most 60 ms of the 320 ms wait for more input.
            self.assertGreater(len(first) * speed, 7680 - 1440, speed)

    def test_very_short_and_no_sound(self):
        for speed in (0.7, 1.5):
            for count in (0, 1, 100, 360, 1000):
                self.assertEqual(len(at(voice(110)[:count], speed)), round(count / speed))

    def test_at_its_own_speed_the_pieces_are_passed_on(self):
        pieces = cut(voice(110), (7680,))
        self.assertTrue(all(given is taken for given, taken in zip(stretched(pieces, 1.0), pieces, strict=True)))

    def test_a_sentence_is_spoken_at_its_speed(self):
        pieces = cut(voice(110), (7680,))
        speaking = Speaking(lambda *request: iter(pieces), workers=1)
        for speed, expected in ((1.0, to_pcm(voice(110))), (1.5, to_pcm(at(voice(110), 1.5)))):
            sentence = Sentence("Hallo.", "de", "de", 0.3, speed)
            speaking.speak(sentence)
            sound = b"".join(iter(partial(sentence.next, 5), None))
            self.assertEqual(sound, expected, speed)


if __name__ == "__main__":
    unittest.main()
