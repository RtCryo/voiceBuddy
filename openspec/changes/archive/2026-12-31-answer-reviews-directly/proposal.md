# Proposal

## Why

The owner tried the review window on the tablet. Silence stored the record, but a spoken "Нет" took effect only after a second question, and "Да" did not store it: a press on Confirm did. The result was told seconds later. Attempts on the computer showed why:

- Each answer went through the model, which took 2 to 5 seconds and one or two requests, and could end in another question.
- A rest of the assistant's own question, cut off where the user began to speak, was taken for an answer. With a loud loudspeaker, "Нет" over the question became "Sure.", and the appointment was **stored**.

The owner also finds the question "Всё ли верно?" clumsy.

## What Changes

- The widget itself takes a clear yes or no to a review: it closes the window at once and says aloud what became of it, without a request to the model.
- The widget itself asks the question, at once and in fixed words: "Подтвердите данные встречи." for an appointment.
- Words that begin while the assistant is heard, and are not spoken nearby, never agree, unless they follow the complete question.
- A single word from the loudspeaker's sound is no longer taken for the user's answer.
- Corrections, questions, and everything else still go to the model. Critical actions do not change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `voice-widget`: who asks, who decides on a clear answer, and what counts as agreement over the assistant's voice.
- `voice-sessions`: a pending confirmation names its product.

## Impact

- `widget/src/conversation.ts`, `widget/src/provider/claude.ts`, `widget/src/speech/dialogue.ts`, `widget/src/speech/text.ts`
- `server/src/conversations.ts`, `server/src/providers/instructions.ts`, `shared/types.ts`
- The all-in-one mode has no words in the widget. Its assistant still asks and decides, with a new wording of the question.
