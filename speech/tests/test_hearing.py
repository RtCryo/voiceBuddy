import threading
import time
import unittest
from unittest import mock

import numpy as np

from service.hearing import IDLE_SECONDS, Hearing, RecognitionFailed, UnknownConversation
from service.phrases import FRAME, Phrase, PhraseFinder, loudness

QUIET, LOUDSPEAKER, PERSON = 0.0001, 0.002, 0.03


def tone(seconds: float, level: float) -> bytes:
    """Sound whose frames all have this level."""
    count = round(seconds * 25) * FRAME
    signs = np.where(np.arange(count) % 2, 1, -1)
    return (signs * round(level * 32768)).astype("<i2").tobytes()


def frames(phrase) -> list[float]:
    return [round(level, 4) for _, level in phrase.frames]


def split_then_near(after: int) -> bytes:
    """
    A long phrase of the loudspeaker that is divided in a gap, this many frames more of it, and then
    a loud voice nearby.
    """
    long = tone(1, QUIET) + tone(4, 0.01) + tone(0.04, QUIET) + tone(4.4, 0.01) + tone(0.12, QUIET)
    return long + tone(after / 25, 0.01) + tone(0.48, 0.3) + tone(1.2, QUIET)


class Panic(BaseException):
    """Like the panic of an engine written in Rust, which is no Exception."""


class Engine:
    """Answers with the next text, or with one that names the seconds it got. Can be held."""

    def __init__(self, *texts: str):
        self.texts = list(texts)
        self.free = threading.Event()
        self.free.set()
        self.started = threading.Semaphore(0)
        self.sounds: list[np.ndarray] = []

    def __call__(self, samples: np.ndarray) -> str:
        self.sounds.append(samples)
        self.started.release()
        self.free.wait(5)
        text = self.texts.pop(0) if self.texts else f"{len(samples) / 16000:.2f} seconds"
        if text == "fail":
            raise RuntimeError("private words")
        return text


class Client:
    def __init__(self, hearing: Hearing, name: str = "a"):
        self.hearing, self.name, self.number = hearing, name, 0

    def send(self, pcm: bytes = tone(0.04, QUIET)) -> dict:
        self.number += 1
        return self.hearing.piece(self.name, self.number, pcm)

    def until(self, wanted) -> dict:
        end = time.monotonic() + 5
        while time.monotonic() < end:
            answer = self.send()
            if wanted(answer):
                return answer
            time.sleep(0.005)
        raise AssertionError(f"last answer: {answer}")


def finals(answer: dict) -> list[str]:
    return [text["text"] for text in answer["texts"] if text["final"]]


class PhraseTest(unittest.TestCase):
    def test_a_phrase_keeps_the_sound_before_it_and_ends_after_a_pause(self):
        finder = PhraseFinder()
        self.assertEqual(finder.feed(tone(2, QUIET) + tone(0.08, 0.01) + tone(1, QUIET)), [])
        self.assertIsNone(finder.current, "two loud frames are a click")
        self.assertEqual(finder.feed(tone(1, 0.01) + tone(0.96, QUIET)), [])
        self.assertIsNotNone(finder.current)
        (phrase,) = finder.feed(tone(0.04, QUIET))
        self.assertIsNone(finder.current)
        # 0.8 s before the first three frames, 1 s of speech, and 1 s of pause.
        self.assertEqual(len(phrase.frames), 20 + 25 + 25)
        self.assertEqual(frames(phrase)[20], 0.01)

    def test_a_short_pause_does_not_end_a_phrase(self):
        finder = PhraseFinder()
        self.assertEqual(finder.feed((tone(1, 0.01) + tone(0.9, QUIET)) * 3), [])

    def test_a_phrase_without_a_pause_ends_after_30_seconds(self):
        # The short gaps of speech keep the noise floor low; an even sound would become noise.
        ended = PhraseFinder().feed(tone(1, QUIET) + (tone(0.8, 0.01) + tone(0.2, QUIET)) * 31)
        self.assertEqual(sum(len(phrase.frames) for phrase in ended), 750)
        self.assertEqual([phrase.number for phrase in ended], [1] * len(ended))
        self.assertEqual([phrase.goes_on for phrase in ended], [True] * (len(ended) - 1) + [False])

    def test_a_long_phrase_is_divided_in_a_gap_or_where_it_is_quietest(self):
        (part,) = PhraseFinder().feed(tone(1, QUIET) + tone(7.6, 0.01) + tone(0.12, QUIET) + tone(0.5, 0.01))
        self.assertEqual(len(part.frames), 20 + 190 + 3)
        finder = PhraseFinder()
        # The gaps are too short to divide it. The quietest one is near the end of the longest part.
        words = tone(0.72, 0.01) + tone(0.08, 0.002)
        (part,) = finder.feed(tone(1, QUIET) + words * 13 + tone(0.04, QUIET) + tone(1.48, 0.01))
        self.assertEqual(len(part.frames), 20 + 260 + 1)
        # Nothing is lost or doubled.
        self.assertEqual(finder.current.earlier + len(finder.current.frames), 20 + 260 + 1 + 37)

    def test_steady_noise_becomes_the_floor(self):
        finder = PhraseFinder()
        finder.feed(tone(40, 0.002))
        self.assertIsNone(finder.current)

    def test_pieces_of_any_size_give_the_same_phrases(self):
        sound = tone(1, QUIET) + tone(1, 0.01) + tone(1.2, QUIET)
        finder, ended = PhraseFinder(), []
        for start in range(0, len(sound), 1234):
            ended += finder.feed(sound[start : start + 1234])
        (whole,) = PhraseFinder().feed(sound)
        self.assertEqual([frames(phrase) for phrase in ended], [frames(whole)])

    def test_a_quiet_microphone_is_raised_and_a_loud_one_lowered(self):
        for level, expected in ((0.004, 0.08), (0.0012, 0.03), (0.5, 0.25)):
            finder = PhraseFinder()
            finder.feed(tone(1, QUIET) + tone(3, level))
            sound = finder.current.sound(25)
            self.assertAlmostEqual(float(np.abs(sound).max()), expected, delta=expected * 0.05)

    def test_a_nearby_voice_starts_a_phrase_of_its_own_over_the_loudspeaker(self):
        finder = PhraseFinder()
        (own,) = finder.feed(tone(1, QUIET) + tone(2, LOUDSPEAKER) + tone(0.6, PERSON))
        self.assertFalse(own.nearby)
        self.assertLess(loudness([level for _, level in own.frames]), 0.003)
        nearby = finder.current
        self.assertTrue(nearby.nearby)
        # 0.32 s move to the new phrase, of which two frames are loud.
        self.assertEqual(frames(nearby)[:7], [LOUDSPEAKER] * 6 + [PERSON])
        # The loudspeaker goes on and counts as silence; 0.8 s are enough here.
        (ended,) = finder.feed(tone(0.8, LOUDSPEAKER))
        self.assertIs(ended, nearby)

    def test_a_voice_that_rises_right_after_a_part_leaves_it_without_speech(self):
        for after in range(10):
            (part, rest, _) = PhraseFinder().feed(split_then_near(after))
            self.assertTrue(part.goes_on)
            self.assertLessEqual(rest.loud, len(rest.frames), after)
            self.assertEqual(rest.has_speech, len(rest.frames) >= 3, after)

    def test_the_loudspeaker_is_silent_around_a_word_spoken_nearby(self):
        finder = PhraseFinder()
        finder.feed(tone(1, QUIET) + tone(2, LOUDSPEAKER) + tone(0.28, PERSON))
        (nearby,) = finder.feed(tone(0.8, LOUDSPEAKER))
        levels = np.abs(nearby.sound()).reshape(-1, FRAME).max(axis=1)
        # Three frames of it stay on either side of the seven of the word, which is raised to the usual level.
        self.assertEqual([bool(level) for level in levels], [False] * 3 + [True] * 13 + [False] * 17)
        self.assertAlmostEqual(float(levels.max()), 0.08, delta=0.005)

    def test_the_loudspeaker_after_a_nearby_voice_is_an_echo(self):
        for then, pause, echo in ((LOUDSPEAKER, 0, True), (PERSON, 0.2, False), (LOUDSPEAKER, 1.2, False)):
            finder = PhraseFinder()
            finder.feed(tone(1, QUIET) + tone(2, LOUDSPEAKER) + tone(0.28, PERSON) + tone(0.76, LOUDSPEAKER))
            # A gap, as speech has them, keeps the noise floor low.
            finder.feed(tone(0.04, QUIET))
            self.assertIsNone(finder.current)
            finder.feed(tone(pause, QUIET) + tone(0.4, then))
            self.assertEqual((finder.current.nearby, finder.current.echo), (False, echo))

    def test_a_louder_word_of_the_same_speaker_is_no_other_voice(self):
        finder = PhraseFinder()
        self.assertEqual(finder.feed(tone(1, 0.01) + tone(0.5, 0.035) + tone(0.5, 0.01)), [])
        self.assertFalse(finder.current.nearby)


class HearingTest(unittest.TestCase):
    def test_provisional_and_final_text(self):
        engine = Engine("Lege", "Lege einen Termin an")
        client = Client(Hearing(engine))
        client.send(tone(1, QUIET))
        self.assertTrue(client.send(tone(0.12, 0.01))["open"])
        client.send(tone(0.8, 0.01))
        answer = client.until(lambda answer: answer["texts"])
        self.assertEqual(
            answer["texts"], [{"phrase": 1, "began": 2, "nearby": False, "echo": False, "text": "Lege", "final": False}]
        )
        client.send(tone(1.1, QUIET))
        answer = client.until(finals)
        self.assertEqual(finals(answer), ["Lege einen Termin an"])
        self.assertEqual((answer["open"], answer["examined"]), (False, client.number))
        self.assertEqual(client.send()["texts"], [])

    def test_an_open_phrase_is_reported_while_the_engine_is_busy(self):
        engine = Engine()
        hearing = Hearing(engine)
        engine.free.clear()
        others = [Client(hearing, name) for name in "bc"]
        for other in others:
            other.send(tone(1, 0.01) + tone(1, QUIET))
            engine.started.acquire(timeout=5)
        client = Client(hearing)
        self.assertFalse(client.send(tone(1, QUIET))["open"])
        self.assertTrue(client.send(tone(0.16, 0.01))["open"])
        answer = client.send(tone(1, 0.01))
        self.assertEqual((answer["open"], answer["texts"], answer["examined"]), (True, [], 3))
        self.assertEqual(len(engine.sounds), 2, "no provisional text while nobody is free")
        answer = client.send(tone(1, QUIET))
        self.assertEqual((answer["open"], answer["examined"]), (True, 3), "its text is still to come")
        self.assertEqual(client.send()["examined"], 3)
        engine.free.set()
        answer = client.until(finals)
        self.assertEqual((answer["open"], answer["examined"]), (False, client.number))

    def test_the_parts_of_a_long_phrase_become_one_text(self):
        engine = Engine("One two", "three", "four five")
        client = Client(Hearing(engine))
        client.send(tone(1, QUIET))
        # In pieces that are too long for provisional texts between them.
        client.send(tone(7.6, 0.01) + tone(0.12, QUIET))
        engine.started.acquire()
        self.assertTrue(client.until(lambda _: client.hearing._idle == 2)["open"])
        client.send(tone(0.8, 0.01))
        answer = client.until(lambda answer: answer["texts"])
        self.assertEqual(
            [(text["phrase"], text["text"], text["final"]) for text in answer["texts"]], [(1, "One two three", False)]
        )
        client.send(tone(1.2, QUIET))
        answer = client.until(finals)
        self.assertEqual(finals(answer), ["One two four five"])
        self.assertEqual((answer["texts"][0]["began"], answer["open"]), (2, False))

    def test_the_silence_after_the_last_part_is_not_recognized(self):
        engine = Engine("One two", "never")
        client = Client(Hearing(engine))
        client.send(tone(1, QUIET) + tone(7.6, 0.01) + tone(1.1, QUIET))
        self.assertEqual(finals(client.until(finals)), ["One two"])
        self.assertEqual(engine.texts, ["never"])

    def test_noise_closes_the_phrase_without_text(self):
        for heard in ("", " ... "):
            client = Client(Hearing(Engine(heard)))
            self.assertTrue(client.send(tone(0.2, 0.01))["open"])
            client.send(tone(1, QUIET))
            answer = client.until(lambda answer: not answer["open"])
            self.assertEqual(answer["texts"], [])

    def test_a_nearby_phrase_is_marked_and_follows_in_order(self):
        engine = Engine("Sie haben", "Stopp")
        client = Client(Hearing(engine))
        # In one piece, so that no provisional text comes between.
        client.send(tone(1, QUIET) + tone(2, LOUDSPEAKER) + tone(0.6, PERSON) + tone(0.8, LOUDSPEAKER))
        texts = []
        while len(texts) < 2:
            texts += client.until(finals)["texts"]
        self.assertEqual(
            [(text["text"], text["nearby"], text["phrase"], text["began"]) for text in texts],
            [("Sie haben", False, 1, 1), ("Stopp", True, 2, 1)],
        )

    def test_pieces_sent_twice_or_late_are_used_once(self):
        engine = Engine("Hallo")
        hearing = Hearing(engine)
        speech, pause = tone(1, 0.01), tone(1, QUIET)
        hearing.piece("a", 1, speech)
        hearing.piece("a", 1, speech)
        hearing.piece("a", 3, pause)
        hearing.piece("a", 2, speech)
        end = time.monotonic() + 5
        while not hearing.piece("a", 3, pause)["texts"] and time.monotonic() < end:
            time.sleep(0.005)
        # The second of speech, which began at once, and 0.32 s of the pause.
        self.assertEqual(len(engine.sounds[-1]), 33 * FRAME)
        # The answer may have been lost on the way, so the same piece gets the same text.
        self.assertEqual(finals(hearing.piece("a", 3, pause)), ["Hallo"])
        self.assertEqual(finals(hearing.piece("a", 4, pause)), [])

    def test_a_short_word_is_recognized_without_the_silence_around_it(self):
        finder = PhraseFinder()
        (phrase,) = finder.feed(tone(2, QUIET) + tone(0.4, 0.03) + tone(1.2, QUIET))
        # 0.8 s before the word and 1 s after it belong to the phrase; the recognition gets 0.32 s of each.
        self.assertEqual(len(phrase.frames), 20 + 10 + 25)
        self.assertEqual(len(phrase.sound()), (8 + 10 + 8) * FRAME)

    def test_a_phrase_without_words_is_told_if_enough_of_it_is_audible(self):
        for seconds, told in ((0.16, []), (0.24, [""]), (1, [""])):
            client = Client(Hearing(Engine("", "")))
            client.send(tone(1, QUIET) + tone(seconds, 0.01) + tone(1.1, QUIET))
            answer = client.until(lambda answer: not answer["open"])
            self.assertEqual(finals(answer), told, seconds)

    def test_punctuation_alone_is_no_word(self):
        client = Client(Hearing(Engine(".")))
        client.send(tone(1, QUIET) + tone(0.4, 0.01) + tone(1.1, QUIET))
        self.assertEqual(finals(client.until(finals)), [""])

    def test_two_conversations_do_not_mix(self):
        engine = Engine()
        hearing = Hearing(engine)
        a, b = Client(hearing, "a"), Client(hearing, "b")
        a.send(tone(1, 0.01) + tone(1, QUIET))
        b.send(tone(2, 0.01) + tone(1, QUIET))
        self.assertEqual(finals(a.until(finals)), ["1.32 seconds"])
        self.assertEqual(finals(b.until(finals)), ["2.32 seconds"])

    def test_an_ended_conversation_is_forgotten_also_while_it_is_recognized(self):
        engine = Engine()
        hearing = Hearing(engine)
        engine.free.clear()
        client = Client(hearing)
        client.send(tone(1, 0.01) + tone(1, QUIET))
        engine.started.acquire(timeout=5)
        conversation = hearing._conversations["a"]
        hearing.forget("a")
        engine.free.set()
        time.sleep(0.05)
        self.assertEqual(hearing._conversations, {})
        self.assertEqual((conversation.texts, list(conversation.ended), conversation.finder.current), ([], [], None))
        with self.assertRaises(UnknownConversation):
            client.send()
        self.assertEqual(Client(hearing).send()["texts"], [], "the same name starts anew")

    def test_a_silent_device_is_forgotten(self):
        now = [0.0]
        hearing = Hearing(Engine(), clock=lambda: now[0])
        client = Client(hearing)
        client.send()
        now[0] = IDLE_SECONDS
        hearing.forget_idle()
        client.send()
        now[0] += IDLE_SECONDS + 1
        hearing.forget_idle()
        with self.assertRaises(UnknownConversation):
            client.send()

    def test_a_failure_of_the_engine_is_reported_for_its_conversation_only(self):
        hearing = Hearing(Engine("fail", "Hallo"))
        client, other = Client(hearing), Client(hearing, "b")
        client.send(tone(1, 0.01) + tone(1, QUIET))
        with self.assertRaises(RecognitionFailed):
            client.until(finals)
        other.send(tone(1, 0.01) + tone(1, QUIET))
        self.assertEqual(finals(other.until(finals)), ["Hallo"])

    def test_a_part_whose_frames_moved_to_a_nearby_phrase_is_still_completed(self):
        hearing = Hearing(Engine(), workers=2)
        for name in "abc":
            client = Client(hearing, name)
            client.send(split_then_near(4))
            answer = client.until(lambda answer: not answer["open"])
            self.assertEqual(answer["examined"], client.number)
        self.assertTrue(hearing.alive)

    def test_an_unexpected_error_fails_its_conversation_and_no_worker(self):
        for error in (Panic, ValueError):
            for place in ("recognize", "sound"):
                log: list[tuple] = []
                engine = Engine("Hallo")
                hearing = Hearing(engine, workers=1, log=lambda *line, log=log: log.append(line))
                client = Client(hearing)
                broken = mock.patch.object(Phrase, "sound", side_effect=error("private words"))
                if place == "recognize":
                    broken = mock.patch.object(hearing, "_recognize", side_effect=error("private words"))
                with broken, self.assertRaises(RecognitionFailed):
                    client.send(tone(1, 0.01) + tone(1, QUIET))
                    client.until(finals)
                other = Client(hearing, "b")
                other.send(tone(1, 0.01) + tone(1, QUIET))
                self.assertEqual(finals(other.until(finals)), ["Hallo"])
                self.assertEqual(log, [("recognition", error.__name__, 0)])
                self.assertEqual(hearing._idle, 1)


if __name__ == "__main__":
    unittest.main()
