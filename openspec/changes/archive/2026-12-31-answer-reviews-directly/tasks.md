# Tasks

## 1. Implementation

- [x] 1.1 Add clear answers and the words after the question to `text.ts`. Verify with tests in five languages, including corrections, "неверно", and mixed answers, which stay with the model.
- [x] 1.2 Make the dialogue tell clear answers apart and distrust agreement over the assistant's voice. Verify with the phrases recorded in the attempts: "Sure.", "S.", and an answer in one phrase with the question.
- [x] 1.3 Decide, speak the result, and ask the question in the widget. Verify with a fake clock: yes, no, press, time, failure, limit, requested end, correction, and a critical window.
- [x] 1.4 Name the product in the confirmation, and adapt the texts for the model. Verify with server tests.

## 2. Completion

- [x] 2.1 Update `docs/ARCHITECTURE.md`. Verify that lint, type check, tests, build, and `openspec validate --all --strict` pass.
- [x] 2.2 After the release, repeat the attempts in the installation: yes and no 1.5, 2.5, and 4 seconds after the window opens, at two levels of the loudspeaker. Verify that no refusal stores anything. Verified on 2026-12-31 with 3.2.0: all six refusals canceled, five of them without the model. Of seven agreements, five stored at once, one spoken over the loud question was not heard, and one conversation was lost before the window opened while the computer was busy.
- [x] 2.3 With the owner, repeat yes and no on the tablet. The owner tried both on 2026-12-31 with 3.2.0 and reported that they worked.
