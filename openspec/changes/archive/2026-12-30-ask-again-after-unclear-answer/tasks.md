# Tasks

## 1. Speech service

- [x] 1.1 Find the cause of lost short words with the recordings, and recognize a phrase without the silence around it. Verify with a unit test and with the real engine.
- [x] 1.2 Tell of a phrase with audible sound and no words. Verify with unit tests: below and above 0.24 s, and punctuation alone.

## 2. Widget

- [x] 2.1 Stop the time of a review for good on anything noticed, and ask once with a fixed sentence when it was not understood. Verify with a fake clock: no text, other words, a late short refusal, noise, silence, a second unclear answer, a lone stop, the daily limit, a requested end, and a critical confirmation.
- [x] 2.2 Accept `confirm_actions` only after agreement in the composed mode, and take the assistant's own voice for none. Verify with tests for the five languages and for the echo of the question.
- [x] 2.3 Verify a yes, a no, and a correction after the question, words said while the preview was fetched, and the all-in-one mode.

## 3. Server and documentation

- [x] 3.1 Leave invented tool names to Claude Code, and name the tools without a product in the instructions. Verify with the fake Claude Code.
- [x] 3.2 Update `docs/ARCHITECTURE.md`, `docs/connecting-a-product.md`, `docs/server-speech.md`, and `docs/README.md`.

## 4. In the installation

- [ ] 4.1 After the release, repeat the live conversations in Russian and German: "Нет", "Nein", and "Stopp" in the last two seconds, the question in the microphone with nobody speaking, and a correction. Check how often the first call to cancel is still repeated. Open: needs the released images.
- [ ] 4.2 Try the review on the tablet: ten questions during which nobody speaks must store after 15 seconds, and no "нет" may be followed by a stored appointment. Open: needs the owner and the tablet.

## 5. Completion

- [x] 5.1 Run lint, type check, all tests, the build, and `openspec validate --all --strict`, and review the diff for a path that stores after a noticed utterance without a yes or a press.
- [x] 5.2 Archive the change, then open the pull request.
