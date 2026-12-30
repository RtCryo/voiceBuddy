# Proposal

## Why

With Claude, each device's browser recognizes the speech and speaks the answers, so quality differs from device to device. On the owner's main device, an old tablet, the recognition is interrupted every few seconds, some times are misheard, and the voice is not acceptable. The computer that runs homeBuddy can do both better, free and at home: Parakeet gets every date and time of the owner's 20 test commands right, and Pokka speaks about four times faster than real time.

## What Changes

- **Two ways to talk, without a choice of engines.** OpenAI does everything itself, as before. With Claude, Parakeet hears and Pokka speaks.
- **A speech service.** A new container, `voicebuddy-speech`, does both on the processor and without internet.
- **The device only records and plays.** Its microphone stays open for the whole conversation, and every device sounds the same.
- **BREAKING: the recognition of the browser, TinyASR, and the voices of the browsers are removed**, with their settings.
- **Settings for Claude:** the Pokka voice per language, with `ru-f` as the default for Russian, and the temperature, with a sample. Token and model stay.
- **The user's audio passes through homeBuddy**, in memory only. Each device asks for a new agreement.
- **No fallback.** If the service is missing or too slow, a conversation with Claude is refused or ends with a message.

Decided by the owner on 2026-12-30. The design rests on measurements on the owner's computer and tablet, including interruptions while the loudspeaker is on.

## Capabilities

### New Capabilities

- `server-speech`: Hearing and speaking on the homeBuddy host: the service, its interface to the widget, interruption, limits, and failures.

### Modified Capabilities

- `on-device-recognition`: Removed.
- `provider-adapters`: The speech service hears and speaks for Claude, under the same dialogue rules.
- `voice-widget`: A new notice and new checks before a conversation.
- `settings-service`: Two modes named OpenAI and Claude; voice and temperature in place of recognition and browser voices.
- `compose-deployment`: A third container on the internal backend network. The memory limit of `voicebuddy-app` is corrected to the one in use.
- `delivery`: A second image, `voicebuddy-speech`.
- `observability`: Metrics and failure codes of the speech service.

## Impact

- **Contract:** adapted by the root change [`add-server-speech`](../../../../../openspec/changes/add-server-speech/proposal.md). The embedding contract stays at version 1, and products do not change.
- **Code:** new folder `speech/` (Python service, Dockerfile, tests); a client and endpoints in `server/`; a new recognizer and speaker in `widget/src/speech/` in place of those for the browser and TinyASR; the settings page; `docker-compose.yml`; the CI and release workflows. `asr/` and `shared/asr.ts` are removed, and `shared/voices.ts` keeps only the rules for languages. The database does not change.
- **Resources:** an image of about 1 GB, about 1.1 GiB of memory, and up to six processor threads while someone talks.
- **Dependencies:** Parakeet TDT 0.6b v3 (CC BY 4.0) with sherpa-onnx 2.0.4 (Apache 2.0); Pokka 1.2.0 with the model Pokka Mini 1.1 (Apache 2.0; voices CC BY 4.0, CC0, or Apache 2.0).
- **Overlap:** [`adopt-single-sign-on`](../../adopt-single-sign-on/proposal.md) also edits `server/src/app.ts` and adds requirements to `settings-service`, but modifies none of those changed here. [`add-review-confirmation`](../2026-12-30-add-review-confirmation/proposal.md) starts after this change, because it builds on the new recognizer and its report that somebody is speaking; it changes other requirements of `voice-widget`. The branch `fix-android-recognition-results` corrects code that this change deletes.
