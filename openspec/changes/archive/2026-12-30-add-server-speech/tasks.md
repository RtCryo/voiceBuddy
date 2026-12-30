# Tasks

Work on the branch `add-server-speech`. Docker runs, downloads, and conversations with the real Claude need the owner's consent. Check the free space on drive C: before every build.

## 1. Speech service

- [x] 1.1 Add `speech/` with the pinned list of files and the build that checks them. Verify that a wrong checksum fails the build and that the image contains all licenses and attributions.
- [x] 1.2 Implement recognition by decision 4. Verify with tests and a fake engine: begin and end of a phrase, the report of an open phrase also while the engine is busy and after noise, sound before a phrase, provisional text, a nearby voice over the loudspeaker, pieces out of order or twice, two conversations without mixing, and that an ended conversation is forgotten.
- [x] 1.3 Implement speech. Verify with tests and a fake engine: pieces are sent as they are made, waiting in order, a closed request frees its place, invalid input, and no text in the log.
- [x] 1.4 Verify with the real engines that the recorded test sentences of all five languages are recognized, that every offered voice speaks its language, and that a closed request frees the engine within one second.
- [x] 1.5 Add the container to `docker-compose.yml` with limits, health check, and the hardening of the others, on `voicebuddy-backend` only. Verify the Compose file and that `voicebuddy-app` starts without the service.
- [x] 1.6 Extend the CI and release workflows and Renovate to the second image, with lint and tests of `speech/`. Verify in a pull request run that both images are built.
  - Open at the time of archiving, because only a pull request run can check it. Checked afterwards: the CI run of pull request #14 built both images, and in the speech image every voice was understood.
- [x] 1.7 Write `docs/server-speech.md` (files, updating, licenses, processor requirement, adding a voice) and link it in `docs/README.md`. Verify the documented commands by running them.

## 2. voiceBuddy server

- [x] 2.1 Add the client of the service with its readiness by decision 8. Verify with tests: ready, not ready, no answer within the timeout, and a changed state after five seconds.
- [x] 2.2 Add `POST …/audio` and `POST …/speech`. Verify with tests every scenario of "Speech becomes text during a conversation" and "The widget gets speech only for its own conversation" that concerns the server, and that a closed request and the end of a conversation reach the service.
- [x] 2.3 Change the settings by decision 7. Verify with tests every scenario of "Signed-in users manage all settings", the defaults, invalid values, and that the previous release reads the result.
- [x] 2.4 Add the sample endpoint by decision 10. Verify with tests: without sign-in, unknown voice, second request at the same time, invalid temperature, and that the caller cannot set the text.
- [x] 2.5 Add metrics and failure codes. Verify that no label or log line contains words of a conversation.

## 3. Settings page

- [x] 3.1 Name the modes OpenAI and Claude and replace recognition and browser voices by the voice, the temperature, and the sample. Verify with component tests every scenario of "The voice of Claude's answers is chosen on the page", with the keyboard, and in the browser at 360 px and 1440 px.

## 4. Widget

- [x] 4.1 Add the recording and the recognizer by decisions 3 and 5. Verify with fakes: order of the pieces, one request at a time, an open phrase that holds back the silence timeout without interrupting the assistant, waiting until all sound has been examined, a quiet microphone, 15 s of silence without a restart, and release at every end.
- [x] 4.2 Add the Pokka speaker by decision 6. Verify with fakes: order, the next sentence is requested early, no gaps, a stop ends sound and requests, late pieces are ignored, and a delay of more than 5 seconds fails.
- [x] 4.3 Run the dialogue tests with the new recognizer and speaker. Change the echo rule by decision 5. Verify every scenario of "homeBuddy hears and speaks for Claude", with garbled texts such as "стамодей" for "стоматолога" and "Scope" for "Стоп" as test cases.
- [x] 4.4 Add the new notice and the checks before the microphone. Verify every scenario of the two new `voice-widget` requirements and of "A failing speech service is told, not replaced".
- [x] 4.5 Delete the recognizers of the browser and TinyASR, the browser's speaker, `asr/`, its endpoint, scripts, and documentation, and let the widget remove TinyASR's stored files. Verify that no reference is left and that all tests pass.
- [x] 4.6 Update `docs/ARCHITECTURE.md`, `docs/adding-a-provider.md`, and the README. Verify that all links resolve.

## 5. Completion

- [x] 5.1 Run lint, type check, all tests, the builds, and `openspec validate add-server-speech --strict`. Verify that all pass.
- [x] 5.2 In the local stack, run the calendar commands on the computer and on the tablet: create, change, find, delete with confirmation, interruption, and silence. Verify the results and record them in design.md.
  - Marked as done on the owner's confirmation of 2026-12-30. The records show one conversation, so the run on the computer rests on the owner's word and on the earlier measurements with recorded sentences (design.md, The owner's test).
- [x] 5.3 With the owner, on the tablet over the home Wi-Fi and without the USB cable: German commands, and a lone "Стоп" during several answers. Verify that commands are recognized, that "Стоп" stops the assistant and does not become a turn, and that the answers have no gaps. If sentences are cut or merged, adjust the pause of decision 4.
  - Marked as done on the owner's confirmation of 2026-12-30. The records show one conversation, so the German commands rest on the owner's word and on the earlier measurements with recorded sentences (design.md, The owner's test).
- [x] 5.4 In the local stack, stop the speech service before and during a conversation, and let two devices talk at once. Verify the messages and that both devices work.
- [x] 5.5 Archive the change, then open the pull request. Verify that the archive has removed the capability `on-device-recognition`, which `retire_capabilities` in `.openspec.yaml` allows, and that no link to its spec is left.
