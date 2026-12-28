# Tasks

Work on the branch `add-browser-voice-choice`. Conversations with the real Claude use the owner's subscription and need their consent; so does starting the local Docker stack.

## 1. Voice rules and server

- [x] 1.1 Create `shared/voices.ts` by design decisions 1 and 3, with the language tag moved from `claude.ts`. Verify with unit tests: `de_DE` and `de-AT` for German, device voices first, an empty list, the first preferred voice that exists, a choice that keeps entries of other devices, Automatic, and a full list.
- [x] 1.2 Add `browserVoices` to `shared/types.ts` and `server/src/settings.ts`, and return it from `/api/settings` and `/voice/api/config`. Verify in `server/test`: settings stored without the field, saving and reading, every limit with the field named in the error, and a request without the field that keeps the stored value.

## 2. Speaking

- [x] 2.1 Pass the preferred voices from the configuration through the controller to `claude.ts` and `speech.ts`. Verify in `widget/test` that a conversation uses the preferred voice, and the automatic one when it is missing.
- [x] 2.2 Change to the automatic voice after the preferred one failed. Verify with a test, and that the existing speech tests pass unchanged.

## 3. Settings page

- [x] 3.1 Show the browser's voices in the field Voice for a provider with browser speech, by design decision 4. Verify with component tests: groups, the voice named by Automatic, the online note, a changed language, voices that arrive late, no voice of the language, a browser without speech, the saved request, OpenAI unchanged, and no accessibility violations.
- [x] 3.2 Add **Listen**. Verify with component tests that the sample uses the selected voice and language, stops when the selection changes or the page is left or hidden, and shows a message on failure.
- [x] 3.3 Extend the notes on browser speech. Verify with a component test, and check the form in the browser at 360 px and 1440 px.
- [x] 3.4 Update `docs/ARCHITECTURE.md` (how the voice is chosen), `docs/adding-a-provider.md` (what comes with `speech: 'browser'`), and `docs/README.md`. Verify that all links resolve.

## 4. Completion

- [x] 4.1 Run lint, type check, build, all tests, and `openspec validate add-browser-voice-choice --strict`. Verify that all pass.
- [x] 4.2 With the owner's consent, try it on the local stack with Claude: choose a device voice and an online voice on the settings page, listen, hold a short conversation with each in calendarBuddy, and interrupt once. Verify that the answers use the chosen voice and that the assistant does not react to itself. Record the result in design.md. (Done with an online voice; the owner decided to skip the device voice.)
- [x] 4.3 Archive the change, then open the pull request.
