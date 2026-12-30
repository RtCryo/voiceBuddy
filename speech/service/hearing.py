"""Turns the sound of conversations into text, for several conversations at once."""

import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from .phrases import INTERIM_LAST_FRAMES, Phrase, PhraseFinder

WORKERS = 2
# A device that vanished without a word is forgotten after this time.
IDLE_SECONDS = 60
MAX_CONVERSATIONS = 32

Recognize = Callable[[np.ndarray], str]


class UnknownConversation(Exception):
    """The conversation has ended, or this process never knew it."""


class TooManyConversations(Exception):
    pass


class RecognitionFailed(Exception):
    """A phrase of the conversation has no text and never will."""


@dataclass
class Text:
    phrase: Phrase
    text: str
    # The piece whose answer carried this text. It is repeated until the next piece shows that it arrived.
    sent_with: int | None = None


@dataclass(eq=False)
class Conversation:
    seen: float
    finder: PhraseFinder = field(default_factory=PhraseFinder)
    last_piece: int = 0
    # Phrases that ended, each with the piece in which it did. The first one may be in work.
    ended: deque[tuple[Phrase, int]] = field(default_factory=deque)
    texts: list[Text] = field(default_factory=list)
    interim: Text | None = None
    # Texts of the parts of a phrase that goes on.
    parts: list[str] = field(default_factory=list)
    # Waits for a worker or is in work: only one works on a conversation, so its texts stay in order.
    scheduled: bool = False
    forgotten: bool = False
    failed: bool = False


class Hearing:
    def __init__(self, recognize: Recognize, workers: int = WORKERS, clock: Callable[[], float] = time.monotonic):
        self._recognize = recognize
        self._clock = clock
        self._conversations: dict[str, Conversation] = {}
        self._changed = threading.Condition()
        self._queue: deque[Conversation] = deque()
        self._idle = workers
        for _ in range(workers):
            threading.Thread(target=self._work, daemon=True).start()

    def piece(self, name: str, number: int, pcm: bytes) -> dict:
        """Takes one piece of sound. Finding phrases is quick, so the answer never waits for a recognition."""
        with self._changed:
            conversation = self._conversation(name, number)
            conversation.seen = self._clock()
            if conversation.failed:
                raise RecognitionFailed
            # A piece that was sent again, or comes late, was used already or is no longer in order.
            if number > conversation.last_piece:
                conversation.last_piece = number
                conversation.texts = [text for text in conversation.texts if text.sent_with is None]
                for phrase in conversation.finder.feed(pcm):
                    phrase.began = phrase.began or number
                    conversation.ended.append((phrase, number))
                if current := conversation.finder.current:
                    current.began = current.began or number
                self._schedule(conversation)
            return self._answer(conversation)

    def forget(self, name: str) -> None:
        with self._changed:
            self._drop(name)

    def forget_idle(self) -> None:
        with self._changed:
            limit = self._clock() - IDLE_SECONDS
            for name in [name for name, one in self._conversations.items() if one.seen < limit]:
                self._drop(name)

    def _conversation(self, name: str, number: int) -> Conversation:
        conversation = self._conversations.get(name)
        if conversation is None:
            # Only the first piece opens a conversation, so late sound cannot revive one that has ended.
            if number != 1:
                raise UnknownConversation
            if len(self._conversations) >= MAX_CONVERSATIONS:
                raise TooManyConversations
            conversation = self._conversations[name] = Conversation(self._clock())
        return conversation

    def _drop(self, name: str) -> None:
        conversation = self._conversations.pop(name, None)
        if conversation is None:
            return
        conversation.forgotten = True
        conversation.finder = PhraseFinder()
        conversation.ended.clear()
        conversation.texts.clear()
        conversation.interim = None
        conversation.parts.clear()
        if conversation in self._queue:
            self._queue.remove(conversation)

    def _answer(self, conversation: Conversation) -> dict:
        for text in conversation.texts:
            text.sent_with = conversation.last_piece
        current = conversation.finder.current
        interim = conversation.interim
        texts = [self._told(text, final=True) for text in conversation.texts]
        if interim and current and interim.phrase is current:
            texts.append(self._told(interim, final=False))
        return {
            # Every phrase that ended up to this piece has its text in this answer or an earlier one.
            "examined": conversation.ended[0][1] - 1 if conversation.ended else conversation.last_piece,
            "open": current is not None or bool(conversation.ended),
            "texts": texts,
        }

    @staticmethod
    def _told(text: Text, *, final: bool) -> dict:
        phrase = text.phrase
        return {
            "phrase": phrase.number,
            "began": phrase.began,
            "nearby": phrase.nearby,
            "echo": phrase.echo,
            "text": text.text,
            "final": final,
        }

    def _schedule(self, conversation: Conversation) -> None:
        if conversation.scheduled or conversation.forgotten or conversation.failed:
            return
        current = conversation.finder.current
        # Provisional text is left out when nobody is free for it.
        interim = current is not None and current.wants_interim() and self._idle > len(self._queue)
        if conversation.ended or interim:
            conversation.scheduled = True
            self._queue.append(conversation)
            self._changed.notify()

    def _work(self) -> None:
        while True:
            with self._changed:
                while not self._queue:
                    self._changed.wait()
                conversation = self._queue.popleft()
                self._idle -= 1
                final = bool(conversation.ended)
                phrase = conversation.ended[0][0] if final else conversation.finder.current
                if phrase is None:
                    sound = None
                elif final:
                    sound = phrase.sound() if phrase.has_speech else None
                else:
                    phrase.interim_at = len(phrase.frames)
                    sound = phrase.sound(INTERIM_LAST_FRAMES)
            text, failed = None, False
            if final and not phrase.has_speech:
                # The silence after the last part of a phrase.
                text = ""
            elif sound is not None:
                try:
                    text = self._recognize(sound).strip()
                except Exception:
                    failed = True
            del sound
            with self._changed:
                self._idle += 1
                conversation.scheduled = False
                if not conversation.forgotten and phrase is not None and text is not None:
                    self._finish(conversation, phrase, text, final)
                conversation.failed |= failed
                # At the end of the queue: another conversation may be waiting.
                self._schedule(conversation)
                del phrase, text

    @staticmethod
    def _finish(conversation: Conversation, phrase: Phrase, text: str, final: bool) -> None:
        text = " ".join([*conversation.parts, *([text] if text else [])])
        spoken = any(char.isalnum() for char in text)
        if final:
            conversation.ended.popleft()
            conversation.parts = [text] if phrase.goes_on and spoken else []
            # The text may wait for its delivery, the sound is no longer needed.
            phrase.frames.clear()
            if spoken and not phrase.goes_on:
                conversation.texts.append(Text(phrase, text))
        if final or phrase is conversation.finder.current:
            conversation.interim = Text(phrase, text) if spoken and not final else None
