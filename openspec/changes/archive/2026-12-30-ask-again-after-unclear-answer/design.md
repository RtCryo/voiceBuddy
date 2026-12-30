# Design

## Context

See proposal.md. A review confirms itself after 15 seconds of silence. "Silence" so far meant that the countdown only stopped for good after a lone stop word or a dropped phrase with words. The recordings of the failed conversations were recognized correctly when they were sent to the speech service without the noise of a microphone, which pointed at the live path.

## Findings

### Short words: the silence around them

A phrase holds up to 0.8 s of sound before its beginning and 1 s of pause after its end, and all of it went to the recognition. With the slight noise of a microphone, a word of 0.4 s in those 2.2 s was turned into nothing or into other words, depending on a shift of a few milliseconds. The same engine, fed with the same recordings and noise at eight shifts each:

| Recording | Whole phrase | Trimmed to 0.32 s on each side |
|---|---|---|
| German "Stopp" | 0 of 8 | 8 of 8 |
| Russian "Нет" | 4 of 8 (once nothing, twice "Yeah.") | 8 of 8 |
| Russian "Да" | 2 of 8 (six times "Yeah.") | 8 of 8 |

Sentences were recognized as before. The gain, the pre-roll that is kept, and the echo filter of the widget were not the cause.

### "Unknown tool."

A live turn showed the name: `calendarbuddy__cancel_actions`. Claude puts a product's prefix before a tool that belongs to no product. Claude Code answers such a call itself and Claude repeats it correctly, but the adapter had passed the invented call on as well, so the widget sent it to voiceBuddy.

### The assistant's own voice

`confirm_actions` was accepted after any turn that began after the window opened. A misheard echo of the question is such a turn.

## Decisions

### 1. Anything noticed stops the time for good

While a review is open, a turn, a dropped phrase that may be the user's, a phrase without words, and a lone stop word all mean that time no longer stores this record. This replaces the narrower rule about refusals and needs no judgment about what was meant. Words that arrive while a change is still under way count for the window that opens then. The cost is one press or one "yes" more when the noticed sound was noise or the loudspeaker.

A phrase that the finder opens but that holds too little sound changes nothing, and neither does one without words and with less than 0.24 s of audible sound, such as a click. A phrase that begins while the assistant is heard, is not spoken nearby, and belongs to a microphone that has picked up the loudspeaker is taken for echo, as before.

### 2. A fixed sentence asks, not the model

For a dropped phrase or one without words there is no turn. Two ways to ask were compared.

| | Fixed sentence, spoken by the speech service | Request to the model |
|---|---|---|
| Cost and time | No request; heard within a second | One more request and its delay |
| Model knows what was asked | A note goes with the next turn | By itself |
| Language | The one of the conversation, which the speech service already uses for every answer | Follows the user's words, but the voice stays the same |
| After the daily limit | Would work, but no answer could be processed | Not allowed |
| Predictability | Always asks exactly once | The model may call a tool instead or ask at length |

The fixed sentence is used. It exists for the five languages of the speech service, uses no yes, no, or negation, and is asked only when nothing is being said or run. With the language set to automatic it is in the browser's language, like the voice.

For a turn, the model answers anyway, so it asks: the instructions tell it to ask once, briefly, whether to save when it cannot tell what was meant. The fixed sentence is then not added. Only when the model ends the conversation on request without an agreement does the widget still ask.

A lone stop word keeps its behavior: the window waits without a question, because the user has just asked for quiet. After the daily limit nothing is asked, since a spoken answer would reach nobody.

### 3. One question for each window; a correction opens a new one

A window is asked about at most once, so noise cannot produce a row of questions. A corrected record is a new window: it has its own countdown and may be asked about once. Only a clear turn that the model answers with a cancellation and a new request creates one, so noise alone cannot. The alternative, keeping every corrected record waiting for a press, was rejected: the user has just been understood, and sees and hears the new record.

A window that opens while something was already noticed waits from the start; the model's own question about it is enough.

### 4. Agreement is judged twice in the composed mode

The model decides whether to call `confirm_actions`; the widget accepts it only if the latest words that agree or refuse, since the window opened, agree. They agree when they hold a word of agreement of any of the five languages, because the recognition may write "Ja" as "Yeah", and no refusal, "but", or stop word. A word that the assistant has just said does not count. A phrase that began while the assistant was heard, was not spoken nearby, and repeats it, or reaches a microphone that hears the loudspeaker, does not agree either.

A word list was rejected for the previous change as the only judge. As a second condition beside the model it can only refuse: an unusual yes leads to one more question or a press.

### 5. The all-in-one mode

OpenAI gives the widget no words. There the time stops for good as soon as the user's speech is committed, the instructions ask for one question and a clear agreement, and nothing else changes. A transcription of the input would give words to judge, but costs money and could not be tried.

### 6. Invented tool names

The Claude adapter passes on only calls of names that the turn offered. It does not translate an invented name into the real one: Claude repeats the call anyway, and running it twice could cancel the corrected record.

## Risks / Trade-offs

- [Speech that is too quiet or too short to open a phrase, or shorter than 0.24 s without words] → Unnoticed; time stores the record. It can be deleted.
- [Noise that becomes words, or a loudspeaker that was not yet recognized as one] → The window waits for a press. Accepted: a wait is better than a wrong record.
- [A phrase without words that begins while the assistant is heard comes from its own voice, on a microphone not yet known to hear it] → The window waits for a press and the question is asked although nobody spoke. To watch on the tablet (task 4.2).
- [A remark over the question, without a refusal or a stop word, on a microphone that hears the loudspeaker and from further away] → Unnoticed, as before.
- [The model answers an unclear turn without asking] → The window still says to press Confirm or Cancel.
- [The assistant's voice is misheard as a word of agreement that it did not say, on a microphone that has not picked it up before] → Possible; the model also has to take it for a yes.
- [In the all-in-one mode the assistant's voice passes the echo cancellation] → Time no longer stores after it, but only the model stands between it and a confirmation.
- [With the language automatic, the user speaks another language than the browser's] → The question is in the browser's language.
- [A yes in words that are not on the list] → One more question, or a press.

## Verification

Done on 2026-12-30 with the recordings of the failed conversations against the engine of the released speech image in a separate container without network, and with the fake speech service and clock in the widget's tests. The changed images were not run in the installation. Open: the live conversations and the tablet (tasks 4.1 and 4.2).
