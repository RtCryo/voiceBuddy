# Proposal

## Why

The owner can set how lively the voices of the composed mode sound, but not how fast they speak. A speed that suits one listener is too slow or too fast for another.

## What Changes

- A new setting `speechSpeed` beside `speechTemperature`: from 0.7 to 1.5 in steps of 0.1, with 1.0 as the default, which is how the assistant speaks today.
- The speech service changes the length of the sound and keeps its pitch, on the sound as it is made. At 1.0 the sound of the engine is passed through unchanged.
- The page offers it for Claude's mode, and the sample uses it. The mode OpenAI shows neither temperature nor speed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `server-speech`: the speed of the spoken answers.
- `settings-service`: the setting on the page.

## Impact

- **Speech service:** new `stretching.py`; `POST /speech` takes an optional `speed`.
- **Web service:** `settings.ts`, `app.ts`, `speech.ts`; the settings row gets the field with its next save, without a migration.
- **Settings page:** `SpeechFields.tsx`.
- **Widget:** none. It schedules the sound by the length of the samples that arrive.
- **Root contract:** `homebuddy-voice` names the voice and its temperature as settings of the composed mode; it should name the speed too. That belongs to the root repository.
