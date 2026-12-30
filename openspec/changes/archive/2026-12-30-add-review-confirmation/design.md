# Design

## Context

- `conversations.ts` turns every tool with a preview into one pending confirmation of 60 seconds and rejects other changes meanwhile.
- `conversation.ts` in the widget owns the timers. It already knows when the user speaks, the assistant speaks, or a tool runs (`#refresh`), and runs `cancel_actions` itself through the confirmation endpoint.
- `dialogue.ts` ignores a single word while an answer is spoken or awaited, unless it is a stop word. A "yes" during the assistant's question would be lost there.
- This plan builds on [`add-server-speech`](../2026-12-30-add-server-speech/design.md). With it, the text comes 1.4 to 2.5 s after the last sound, an open phrase is reported much earlier, and words of one or two letters count for nothing beside the assistant's voice, although "да", "ja", and "no" are such words.

The contract is in the root change; see its design for the choice of the declaration.

## Goals / Non-Goals

**Goals:** reuse the existing pending confirmation, endpoint, and window for both kinds.

**Non-Goals:** a second window, a queue of several windows, or a configurable time.

## Decisions

### 1. The kind belongs to the pending confirmation

`Confirmation` gets `kind: 'critical' | 'review'`. It is `review` only if every action of the request is a reviewed tool without `destructiveHint`. Mixed requests therefore follow the strict rules without extra code paths.

### 2. The request says who confirmed

`POST …/confirmations/{id}` accepts `by: 'button' | 'speech' | 'timeout'` beside `confirm`; missing means `button`, so a widget script still in the browser's cache keeps working. The server answers 409 to `speech` and `timeout` for a critical confirmation and keeps it pending. The metric gets the same value as label `by`.

The server cannot verify a press; it trusts the user's browser as it does today. The check protects against the model, whose calls reach the endpoint only through the widget's own code.

### 3. `confirm_actions` runs in the widget

It is always offered, like `cancel_actions`, so that the tool list does not change during a conversation. The widget runs it only for a review and only if a phrase of the user that began after the window opened has become a turn; otherwise the model gets an error that tells it to ask the user, or to ask for a press. The beginning counts because the text of an earlier "yes, please" can arrive after the window has opened. The beginning is noticed a moment after the speech starts, so words that are reported as begun less than 0.4 s after the window opened count as older. A response that also calls `cancel_actions` confirms nothing, and with OpenAI a `confirm_actions` of a response that the user has spoken over is dropped. The result of the stored action is returned as the tool's output, so the assistant can speak about it directly. Recognizing "yes" with a word list was rejected: it would need every language, and would misread "yes, but at four".

### 4. The countdown lives in the widget

Only the widget knows who speaks. `#refresh` starts a timer of 15 seconds when the state is listening, the user is silent, and no action runs, and stops it otherwise. Silent means that no phrase is open, not that no text has arrived: with text alone, a "no" in the last two seconds would come after the appointment was stored. In the all-in-one mode, OpenAI's event for the beginning of speech has the same role.

In the all-in-one mode there is no report of how far the sound has been heard. The widget therefore gives the report of a beginning one more second after the countdown, and confirms nothing while the connection is down. It also counts the user as speaking from the end of the speech until the answer to it is complete.

In the composed mode some sound is always still on its way. When the timer runs out, the widget therefore closes nothing yet, but waits until the service has examined all sound recorded up to this moment, normally less than 0.3 s. If a phrase is open then, the countdown stops as usual. If the service does not answer, the conversation ends as `server-speech` defines, and nothing is stored. The line shows "Saving…" during this wait, and Confirm and Cancel still work.

A phrase that is dropped as noise or as the assistant's own voice lets the countdown start again at 15. Otherwise the widget confirms with `by: 'timeout'` and tells the model to announce the result. Closing the window before the request is sent, as today, prevents a second confirmation by a press or a spoken yes at the same moment.

The server keeps a review until the conversation ends, at the latest one minute after its maximum duration, which covers the time to open it, because pauses can make it last longer than 60 seconds. If the widget disappears, nothing runs.

### 5. A correction is a cancellation and a new request

The instructions tell the model to call `cancel_actions` and the tool with all corrected values in the same response. The widget runs the cancellation first, so the second preview opens normally. Replacing the pending action by any new call of the same tool was rejected: "and another one at five" would silently lose the first appointment. Without the cancellation, the call is rejected as today, and the model tells the user to decide about the open one first.

### 6. Short answers are heard

The widget passes the connection a function that tells whether an answer to a review is awaited. While it is, the dialogue accepts a single word, also one of one or two letters, if all of this is true:
- The text is final.
- The word is the whole phrase, or the phrase is marked as spoken nearby.
- The word does not occur in the assistant's last sentences.

The second condition matters most: a rest of the assistant's own sentence that is misheard as "да" must not store anything. An answer during the question is therefore understood only at its end, not from provisional text. A single word that the assistant has just said is dropped altogether. A phrase with a refusal ("нет, отмени", "no, leave it", "cancel it") is also heard if none of its words are the assistant's, or if it was spoken nearby: the usual rules need two words of their own side by side and would drop it, and the countdown would then store what the user refused. A refusal can store nothing. The instructions tell the assistant not to use the words yes or no in its question, because a word it has just said is not taken for an answer.

Some speech makes no turn, or a turn the assistant may only answer with a question, and the countdown would then store what the user may have refused. The dialogue therefore reports it, and time no longer confirms this window: it shows that a press is needed, while a press or a spoken yes still stores, and a spoken no or Cancel discards. This is reported for
- every lone stop word that survives the echo rules, also one that becomes a turn in silence, and a provisional stop whose final text never comes or is taken for echo;
- a dropped phrase with a refusal or stop word that the assistant did not just say, or any such word if spoken nearby;
- a dropped phrase spoken nearby with words of the user's own;
- a dropped phrase made of the user's words only, one of them longer than two letters, as long as the microphone has not picked up the assistant.

A stop said while the preview is still being fetched counts for the window that then opens. Echo that the rules recognize is not reported. What stays unnoticed: speech that the service turns into no text, and, on a device whose microphone hears the loudspeaker, a remark that is not nearby and has neither a refusal nor a stop word, such as "leave it" over the question. In the all-in-one mode the widget has no words at all; only the instruction to take a lone stop as a refusal protects there.

Outside of a review, the protection against noise and echo stays as it is. The rule was not part of the trial on the tablet, so task 2.7 tries it there. If the loudspeaker produces a "yes" even once, a single word counts only after the assistant has finished speaking.

### 7. Ending waits for the review

`end_conversation` and the daily limit already let the assistant finish a sentence. With an open review, this end is remembered and carried out after the decision and the closing sentence. After the daily limit no new answer may be requested from the provider, so only the window and the status line are used: Confirm, Cancel, or the countdown decide, and the status line shows the result. One exception: when the user says something about the review after the limit, a refusal might go unanswered, so the countdown stops for good and only a press stores the record.

### 8. Window

- Items get optional `fields: { label, value }[]`, shown as a description list; `text` stays the heading of the item. All values are set as text, never as HTML.
- For a review, Confirm is the primary button and has the initial focus. For critical actions, Cancel keeps it.
- The line "Confirms automatically in 12 s" changes every second. Screen readers hear it once when the window opens, not every second. While the countdown is stopped, the line says "Waiting for you to finish".
- Long notes scroll inside the window; the buttons stay visible at 360 px width.

## Comparison with the released `add-server-speech`

The released recognizer matches decisions 3, 4, and 6: it reports an open phrase through `open` before its text, `examined()` resolves once all recorded sound has its results, each result carries `startedAt`, `nearby`, `echo`, and `final`, and `REPLIES` in `dialogue.ts` holds the short answers. `startedAt` is the time of the piece of sound in which the phrase was noticed.

## Risks / Trade-offs

- [The model takes an unclear answer for a yes] → The instructions demand a clear agreement and otherwise a question; the action is by contract easy to undo.
- [A noise word interrupts the assistant's question] → The details stay on screen, and the countdown starts again.
- [Noise or background speech stops the countdown] → A press decides at any time; the maximum duration ends the conversation and discards the action with a message.
- [The model confirms without being asked] → Refused unless the user has spoken since the window opened.
- [With OpenAI the assistant's own voice passes the browser's echo cancellation and is taken for speech] → There are no words that the widget could check, so only the instructions and the model stand between this and a confirmation. The trial of the all-in-one mode in the root change has to watch for it.

## Migration Plan

Release before calendarBuddy. No data changes. Once calendarBuddy declares its review, voiceBuddy must not be rolled back alone: the previous version would ask for a press, but drop the `fields`, so the window would show only the title of the appointment. Roll calendarBuddy back first.
