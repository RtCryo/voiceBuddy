# Proposal

## Why

The settings page offers a provider, and everything else follows from it. The owner wants two clear modes: the OpenAI API for everything, or a conversation composed of recognition, assistant, and voice, each with its own setting. Recognition is the step with the most to gain: the browser's service may send audio to its manufacturer, fails when that service cannot be reached, and is missing in some browsers.

## What Changes

- **Mode in the settings:** "All in one (OpenAI)" or "Composed". Each mode remembers its own choices, so switching back loses nothing.
- **Composed mode with three settings:**

  | Step | Choices in this change |
  |---|---|
  | Speech recognition | Browser (default), TinyASR on the device |
  | Assistant | Claude, with its models |
  | Spoken answer | Voices of the browser, as today |

- **TinyASR** (Apache 2.0) recognizes speech in the browser with WebAssembly. voiceBuddy serves the engine and the models itself. A device loads about 35 MB once per product before its first conversation. Languages at first: English, Russian, Ukrainian, German, and French.
- **Dialogue logic is shared.** End of turn, interruption, noise, and echo handling work the same for both kinds of recognition.
- **Clear failures:** unsupported language, failed download, and a device that is too slow each have their own message. The widget never changes the recognition by itself.
- **Notice per combination** of recipients.
- **Existing settings are taken over:** OpenAI becomes the all-in-one mode, Claude the composed mode with the browser's recognition.

Tools, confirmation, limits, prices, and embedding stay as they are.

**Known risk.** TinyASR is new; its license changed from GPL-3.0 to Apache 2.0 on 2026-12-29. Open reports describe lost one-word answers ([PR 33](https://github.com/dkaraush/tinyasr/issues/33)) and growing delay on slow devices ([issue 72](https://github.com/dkaraush/tinyasr/issues/72)). The first tasks are therefore a trial with real speech, after which the owner decides.

## Capabilities

### New Capabilities

- `on-device-recognition`: Recognizing speech in the browser with TinyASR: loading, languages, privacy, and failures.

### Modified Capabilities

- `provider-adapters`: The steps of a composed conversation as exchangeable parts, with dialogue rules that hold for every recognition.
- `settings-service`: Mode, settings per mode, takeover of existing settings, and explanations per step.
- `voice-widget`: Notice per combination of recipients, and the check of what the selected combination needs.

## Impact

- **Contract:** the root change [`add-composed-voice-mode`](../../../../../openspec/changes/archive/2026-12-29-add-composed-voice-mode/proposal.md) changes `homebuddy-voice`.
- **Code:** `shared/types.ts`, `server/` (settings, configuration for the widget, serving model files), `widget/` (recognition split from speech, TinyASR worker, notice, checks), `web/` (settings page), `Dockerfile`, CI, and documentation. No change to the database schema.
- **Image:** about 70 MB larger. Build stage downloads from GitHub, pinned by commit and checksum; nothing is downloaded at run time.
- **Settings API:** `PUT /api/settings` requires the new shape. Its only client is the settings page; a page opened before the update is asked to reload.
- **Privacy:** with TinyASR audio stays on the device. Claude still receives text and looked-up data.
