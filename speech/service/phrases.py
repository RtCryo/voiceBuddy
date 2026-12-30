"""Finds the phrases in the sound of one conversation by its level (design decision 4)."""

from dataclasses import dataclass, field

import numpy as np

RATE = 16_000
FRAME = 640
FRAMES_PER_SECOND = RATE // FRAME

# Full scale is 1. The microphone of the main tablet is very quiet.
MIN_LEVEL = 0.0006
OVER_NOISE = 3
START_FRAMES = 3
FRAMES_BEFORE = 20
PAUSE_FRAMES = 25
MAX_FRAMES = 30 * FRAMES_PER_SECOND
# A long phrase is recognized in parts while it goes on, so that its text does not take longer the longer
# it was. A part ends in a short gap, or at the latest where the last seconds were quietest.
PART_FRAMES = 8 * FRAMES_PER_SECOND
PART_GAP_FRAMES = 3
MAX_PART_FRAMES = 12 * FRAMES_PER_SECOND
CUT_WITHIN_FRAMES = 2 * FRAMES_PER_SECOND

# A person near the device is much louder than its loudspeaker. A sudden rise of the level starts a
# phrase of its own, in which the quieter loudspeaker counts as silence.
NEARBY_RISE = 4
NEARBY_MIN_LEVEL = 0.008
NEARBY_FRAMES = 2
NEARBY_AFTER_FRAMES = 12
NEARBY_FRAMES_BEFORE = 8
NEARBY_PAUSE_FRAMES = 20
# Around a word spoken nearby the loudspeaker is silenced, except this close to it: words begin and end quietly.
NEARBY_KEPT_FRAMES = 3

INTERIM_FRAMES = 18
NEARBY_INTERIM_FRAMES = 10
INTERIM_LAST_FRAMES = 200
# No provisional text once the speaker pauses for this long: the final text follows.
INTERIM_MAX_SILENCE = 10

# The recognition gets this much before the first and after the last audible frame. A short word such as
# "no" is often turned into nothing, or into other words, when a second of silence surrounds it.
EDGE_FRAMES = 8
# A frame this much quieter than the speech of the phrase is not audible as a part of it.
EDGE_BELOW = 20

TARGET_LEVEL = 0.08
MIN_GAIN = 0.5
MAX_GAIN = 25


def loudness(levels: list[float]) -> float:
    """The 80th percentile, which pauses inside a phrase do not lower."""
    ordered = sorted(levels)
    return ordered[int(len(ordered) * 0.8)] if ordered else 0.0


@dataclass(eq=False)
class Phrase:
    number: int
    nearby: bool
    frames: list[tuple[np.ndarray, float]]
    # Levels of the frames that count as speech.
    levels: list[float] = field(default_factory=list)
    silent: int = 0
    # Number of frames at the last provisional text.
    interim_at: int = 0
    # The piece of sound in which it was noticed. Set by the caller.
    began: int = 0
    # Frames of the earlier parts of the phrase.
    earlier: int = 0
    # Frames of this part that count as speech.
    loud: int = 0
    # Level of the person who had spoken nearby until just before.
    person: float = 0
    # This part has ended, but the phrase has not.
    goes_on: bool = False

    @property
    def has_speech(self) -> bool:
        enough = self.loud >= START_FRAMES or (self.nearby and self.loud >= NEARBY_FRAMES)
        return enough and bool(self.frames)

    @property
    def echo(self) -> bool:
        """Far quieter than the person who was just heard, so it is the loudspeaker that goes on."""
        return loudness(self.levels) < self.person / NEARBY_RISE

    def wants_interim(self) -> bool:
        every = NEARBY_INTERIM_FRAMES if self.nearby else INTERIM_FRAMES
        return self.has_speech and len(self.frames) - self.interim_at >= every and self.silent < INTERIM_MAX_SILENCE

    def sound(self, last_frames: int | None = None) -> np.ndarray:
        """The sound at the level that the recognition needs."""
        frames = self.frames[-last_frames:] if last_frames else self.frames
        frames = self._trimmed(frames)
        # A short word nearby is less than a fifth of its phrase, most of which is the loudspeaker.
        levels = self.levels if self.nearby else [level for _, level in frames]
        gain = TARGET_LEVEL / max(1e-5, loudness(levels))
        samples = np.concatenate([samples for samples, _ in frames])
        if self.nearby:
            loud = np.array([level for _, level in frames]) > loudness(self.levels) / NEARBY_RISE
            near = np.convolve(loud, np.ones(2 * NEARBY_KEPT_FRAMES + 1), "full")[
                NEARBY_KEPT_FRAMES:-NEARBY_KEPT_FRAMES
            ]
            samples = samples * np.repeat(near > 0, FRAME)
        return np.clip(samples * min(MAX_GAIN, max(MIN_GAIN, gain)), -1, 1)


    def _trimmed(self, frames: list[tuple[np.ndarray, float]]) -> list[tuple[np.ndarray, float]]:
        """Without the silence before and after what can be heard of the phrase."""
        audible = max(MIN_LEVEL, loudness(self.levels) / EDGE_BELOW)
        loud = [index for index, (_, level) in enumerate(frames) if level > audible]
        return frames[max(0, loud[0] - EDGE_FRAMES) : loud[-1] + 1 + EDGE_FRAMES] if loud else frames


class PhraseFinder:
    def __init__(self) -> None:
        self.current: Phrase | None = None
        self._count = 0
        self._rest = np.empty(0, np.float32)
        self._before: list[tuple[np.ndarray, float]] = []
        self._loud = 0
        self._risen = 0
        self._noise = MIN_LEVEL
        # Of a nearby phrase that has just ended, and the frames since then.
        self._person = 0.0
        self._since = 0

    def feed(self, pcm: bytes) -> list[Phrase]:
        """Takes 16-bit sound and returns the phrases that ended in it."""
        samples = np.frombuffer(pcm, "<i2").astype(np.float32) / 32768
        samples = np.concatenate([self._rest, samples])
        whole = len(samples) // FRAME * FRAME
        self._rest = samples[whole:]
        ended: list[Phrase] = []
        for start in range(0, whole, FRAME):
            frame = samples[start : start + FRAME]
            self._frame(frame, float(np.sqrt(np.mean(frame * frame))), ended)
        return ended

    def _frame(self, samples: np.ndarray, level: float, ended: list[Phrase]) -> None:
        # The noise floor falls at once and rises slowly.
        self._noise = max(level, 1e-5) if level < self._noise else self._noise * 0.998 + level * 0.002
        floor = max(MIN_LEVEL, self._noise * OVER_NOISE)
        phrase = self.current
        if phrase is None:
            self._before = [*self._before[-(FRAMES_BEFORE + START_FRAMES - 1) :], (samples, level)]
            self._loud = self._loud + 1 if level > floor else 0
            self._since += 1
            if self._since > PAUSE_FRAMES:
                self._person = 0.0
            if self._loud >= START_FRAMES:
                self._begin(self._before, START_FRAMES, nearby=False)
            return

        usual = loudness(phrase.levels)
        if phrase.nearby:
            floor = max(floor, usual / NEARBY_RISE)
        rises = (
            not phrase.nearby
            and len(phrase.levels) >= NEARBY_AFTER_FRAMES
            and level > max(NEARBY_MIN_LEVEL, usual * NEARBY_RISE)
        )
        self._risen = self._risen + 1 if rises else 0
        phrase.frames.append((samples, level))
        if self._risen >= NEARBY_FRAMES:
            own = phrase.frames[-NEARBY_FRAMES_BEFORE:]
            del phrase.frames[-NEARBY_FRAMES_BEFORE:]
            # What moves no longer counts here; the last frame has not been counted yet. A part that
            # has just been divided can be left without any frame.
            moved = sum(level > floor for _, level in own[:-1])
            phrase.loud = max(0, min(len(phrase.frames), phrase.loud - moved))
            ended.append(phrase)
            self._begin(own, NEARBY_FRAMES, nearby=True)
            return
        if level > floor:
            phrase.silent = 0
            phrase.loud += 1
            # The first frame of a rise must not hide the second one.
            if not rises:
                phrase.levels.append(level)
        else:
            phrase.silent += 1
        pause = NEARBY_PAUSE_FRAMES if phrase.nearby else PAUSE_FRAMES
        if phrase.silent >= pause or phrase.earlier + len(phrase.frames) >= MAX_FRAMES:
            ended.append(phrase)
            self.current = None
            self._person = usual if phrase.nearby else 0.0
            self._since = 0
            self._before = []
            self._loud = 0
        elif len(phrase.frames) >= MAX_PART_FRAMES:
            last = [level for _, level in phrase.frames[-CUT_WITHIN_FRAMES:]]
            self._divide(phrase, len(last) - last.index(min(last)) - 1, floor, ended)
        elif len(phrase.frames) >= PART_FRAMES and phrase.silent >= PART_GAP_FRAMES:
            self._divide(phrase, 0, floor, ended)

    def _divide(self, phrase: Phrase, keep: int, floor: float, ended: list[Phrase]) -> None:
        """Ends a part of the phrase. Its last frames begin the next one."""
        cut = len(phrase.frames) - keep
        tail = phrase.frames[cut:]
        del phrase.frames[cut:]
        phrase.goes_on = True
        ended.append(phrase)
        self.current = Phrase(
            phrase.number,
            phrase.nearby,
            tail,
            phrase.levels[-MAX_PART_FRAMES:],
            silent=phrase.silent,
            interim_at=keep,
            began=phrase.began,
            person=phrase.person,
            earlier=phrase.earlier + cut,
            loud=sum(level > floor for _, level in tail),
        )

    def _begin(self, frames: list[tuple[np.ndarray, float]], loud: int, *, nearby: bool) -> None:
        self._count += 1
        self.current = Phrase(self._count, nearby, list(frames), [level for _, level in frames[-loud:]], loud=loud)
        # The words before a rise are the loudspeaker's, so a nearby phrase is worth a look at once.
        self.current.person = self._person
        self._person = 0.0
        self.current.interim_at = 0 if nearby else len(frames)
        self._before = []
        self._loud = self._risen = 0
