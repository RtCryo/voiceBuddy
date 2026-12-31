# Tasks

## 1. Implementation

- [x] 1.1 Add clear answers and the words after the question to `text.ts`. Verify with tests in five languages, including corrections, "неверно", and mixed answers, which stay with the model.
- [x] 1.2 Make the dialogue tell clear answers apart and distrust agreement over the assistant's voice. Verify with the phrases recorded in the attempts: "Sure.", "S.", and an answer in one phrase with the question.
- [x] 1.3 Decide, speak the result, and ask the question in the widget. Verify with a fake clock: yes, no, press, time, failure, limit, requested end, correction, and a critical window.
- [x] 1.4 Name the product in the confirmation, and adapt the texts for the model. Verify with server tests.

## 2. Completion

- [x] 2.1 Update `docs/ARCHITECTURE.md`. Verify that lint, type check, tests, build, and `openspec validate --all --strict` pass.
- [ ] 2.2 After the release, repeat the attempts in the installation: yes and no 1.5, 2.5, and 4 seconds after the window opens, at two levels of the loudspeaker. Verify that no refusal stores anything. Open: needs the released images.
- [ ] 2.3 With the owner, repeat yes and no on the tablet. Open: needs the owner and the tablet.
