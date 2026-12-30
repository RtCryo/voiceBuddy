# Proposal

## Why

In conversations with the released 3.0.0, a short refusal such as "Nein" or "Stopp" was often turned into nothing or into other words. The countdown then started again and stored the appointment against the user's will. Once the assistant's own question came back through the microphone and the model confirmed the review although nobody had spoken. And the model's first call to cancel was regularly answered with "Unknown tool.".

## What Changes

- The speech service recognizes a phrase without the silence around it, which was the cause of most lost short words, and tells of a phrase with audible sound that it could turn into no word.
- Once something was noticed from the user while a review is open, time never stores that record. Only a spoken yes, **Confirm**, or **Cancel** decide it.
- When what was noticed could not be understood, the widget asks once per window, with a fixed sentence in the language of the conversation, whether to save.
- In the composed mode the model's `confirm_actions` is accepted only after words that clearly agree and that the assistant has not just said itself.
- A call of a tool name that was not offered to Claude is left to Claude Code, which has Claude try again, and the instructions name the tools that belong to no product.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `voice-widget`: when time still stores a review, the question after an unclear answer, and what counts as agreement.
- `server-speech`: the silence around a phrase, and phrases without words.
- `provider-adapters`: calls of names that Claude invents.

## Impact

- **Widget:** `conversation.ts`, `speech/dialogue.ts`, `speech/text.ts`, `provider/claude.ts`, `provider/types.ts`, `provider/simulated.ts`.
- **Speech service:** `phrases.py`, `hearing.py`. The HTTP interface keeps its form; a final text can now be empty.
- **Server:** `providers/claude.ts`, `providers/instructions.ts`.
- **Root contract:** `homebuddy-voice` says when time stores a reviewed record. The root repository is changed separately.
- **Order:** voiceBuddy alone; products do not change. Both images of a release belong together: a new widget with an older speech service works, but misses phrases without words.
- No new setting, dependency, database change, or change of the embedding contract.
