# Tasks

Work on the branch `add-composed-voice-mode`. Conversations with the real Claude and Docker runs need the owner's consent.

## 1. Trial of TinyASR with real speech

- [ ] 1.1 Build a throwaway page in the untracked `spike/` that runs the pinned engine with `en-ru-uk` and `fr-de` beside the browser's recognition. Verify that both show text for the same spoken sentence.
  - Not completed: whether both recognitions showed the same sentence side by side is not recorded.
- [ ] 1.2 With the owner, try Russian and German on the computer and the phone, with and without headphones: 20 calendar commands with dates, times, and names, 20 one-word answers, 5 interruptions of a spoken answer, and 5 minutes of continuous listening. Verify that recognition errors, lost words, delay after the end of speech, memory, and self-hearing are recorded for both kinds of recognition.
  - Not completed: tried with Russian on one computer only; no comparison with the browser, no German, phone, headphones, short answers, or 5 minutes of listening. The owner decided to continue (task 1.3).
- [x] 1.3 Record the results in design.md and ask the owner to decide: continue with TinyASR, or ship the two modes without it. Verify that the decision is recorded; do not start section 4 without it, and remove TinyASR from both changes if it is rejected.

## 2. Mode in types, server, and settings

- [x] 2.1 Change `Settings` and `VoiceConfig` in `shared/types.ts` by design decision 1. Verify that type checking passes for all workspaces.
- [x] 2.2 Implement takeover, validation, and the old fields in `settings.ts` by decision 2. Verify with tests: takeover from OpenAI, from Claude, and from an empty document; both modes kept when switching; `PUT` without `mode` refused; the written document readable by the previous release's rules.
- [x] 2.3 Use the active mode in `app.ts` for sessions, configuration, key test, and prices. Verify that the existing session, usage, and provider tests pass, adapted only to the new shape.
- [x] 2.4 Rebuild the settings page: choice of mode, then either OpenAI's model and voice, or the three steps with their notes. Verify with component tests and in the browser at 360 px and 1440 px that switching keeps each mode's choices and shows the right key, prices, and notes.
- [x] 2.5 Update `docs/ARCHITECTURE.md` and `docs/adding-a-provider.md` for modes and steps. Verify that all links resolve.
- [x] 2.6 Divide the page into the sections Voice model, Conversation, Products, and Costs, with the key below the model. Verify with component tests and in the browser at 360 px and 1440 px.

## 3. Recognizer, speaker, and dialogue in the widget

- [x] 3.1 Split `speech.ts` into recognizer, speaker, and dialogue by decision 3 without changing behavior. Verify that the existing speech and Claude tests pass with changes to construction only.
- [x] 3.2 Store the agreement per set of recipients and compose the notice from them by decision 9. Verify every scenario of "A first-use notice precedes the microphone", and that agreements given before stay valid for the same recipients.
- [x] 3.3 Make the check of the browser depend on the selected recognition. Verify that a browser without Web Speech recognition is refused only when that recognition is selected.

## 4. TinyASR

- [x] 4.1 Add the build stage with pinned commit and checksums, licenses, and attributions to the `Dockerfile`, and a script that fetches the same files for development. Verify that a wrong checksum fails the build and that the image contains the license files.
- [x] 4.2 Serve the files under a versioned path with long caching and without proxy buffering. Verify the headers, and that an unknown version answers 404.
- [x] 4.3 Implement loading with progress, the cache, removal of other versions, and cancelling. Verify with tests: first load, second load without a request, damaged file, no connection, and a second press while loading.
- [x] 4.4 Implement worklet and worker as a `Recognizer` by decision 4. Verify with fakes that partial and final results reach the dialogue rules in the right shape, that the engine's session is replaced after a turn, and that ending releases microphone, worklet, and worker.
- [x] 4.5 Run the dialogue tests against both recognizers, and recognize one recorded sentence per pack with the real engine. Verify that the recordings are free of personal data and that both tests run in CI.
  - The recordings are synthesized speech. Both tests ran in CI on the pull request.
- [x] 4.6 Add the language list, its check in settings and widget, the limit for slow devices, and the new failure codes. Verify every failure scenario of `on-device-recognition`, and that only listed codes are logged.
- [x] 4.7 Offer TinyASR on the settings page with its notes on download, languages, and privacy. Verify with component tests that an unsupported fixed language is reported at the field.
- [x] 4.8 Verify in the build output that `widget.js` contains neither engine nor worker and that they load only for a conversation with TinyASR.
- [x] 4.9 Document versions, updating, and adding a language pack in `docs/`, and link the new capability in `docs/README.md`. Verify the documented commands by running them.

## 5. Completion

- [x] 5.1 Run lint, type check, all tests, the build, and `openspec validate add-composed-voice-mode --strict`. Verify that all pass.
- [ ] 5.2 With the owner's consent, run the calendar commands in the local stack in both modes and with both kinds of recognition: create, change, find, delete with confirmation, spoken "yes", interruption, and silence. Verify that no audio request appears with TinyASR, and record the result in design.md.
  - Partly run: not the all-in-one mode after the update, and not every command with both recognitions. See "Run in the local stack" in design.md.
- [x] 5.3 Archive the change, then open the pull request.
