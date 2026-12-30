# Tasks

Start after `add-server-speech` is merged, on the branch `add-review-confirmation` from the updated `main`. Conversations with a real provider and Docker runs need the owner's consent.

## 1. Server

- [x] 1.1 Compare this plan with the released `add-server-speech`: the report of an open phrase, the mark for speech nearby, and the final rules for echo. Verify that design decisions 3, 4, and 6 match them, and correct the plan first if they do not.
- [x] 1.2 Read `homebuddy/confirmation-kind` in `mcp.ts`, and add the kind and the optional `fields` of an item to `shared/types.ts` and to the preview in `conversations.ts`. Verify in `sessions.test.ts`: review, missing and unknown kind, review on a destructive tool, a mixed request, and fields with wrong types being left out.
- [x] 1.3 Accept `by` in the confirmation endpoint and enforce the rules of design decision 2. Verify with tests: spoken and timed confirmation of a review run once, both are refused with 409 for a critical one that stays pending, a missing `by` counts as a press, and an unknown value is refused with 400.
- [x] 1.4 Keep a pending review until the end of the conversation instead of 60 seconds, and discard it there. Verify with a fake clock that it can be confirmed after 90 seconds and not after the conversation has ended, and that critical ones still expire after 60 seconds.
- [x] 1.5 Add the label `by` to `confirmations_total`. Verify in `observability.test.ts` that no title or field value appears in logs, traces, or metrics.
- [x] 1.6 Offer `confirm_actions` as a reserved tool and extend `instructions.ts`: ask briefly without reading out the details, confirm only after a clear agreement, correct by cancelling and requesting again in one response, and carry on with further wishes after the decision. Verify with tests of the tool list and the instructions.

## 2. Widget

- [x] 2.1 Implement the countdown in `conversation.ts` by design decision 4. Verify with a fake clock: saving after 15 seconds, stopping for user, assistant, and running tool, a new start at 15, one single request when a press and the timeout coincide, an open phrase in the last second whose text comes two seconds later, sound that is still being examined at the end, a phrase dropped as noise, and a speech service that no longer answers. Verify the last second also in the all-in-one mode with OpenAI's event.
- [x] 2.2 Run `confirm_actions` by design decision 3. Verify with tests: after the user has spoken, with words that began before the window opened but arrived later, without speech since the window opened, for a critical confirmation, and without an open window.
- [x] 2.3 Verify with a test that a cancellation and a new request in one response show only the corrected record, and that a further request without a cancellation leaves the open review untouched.
- [x] 2.4 Let a requested end and the daily limit wait for an open review, and show "Nothing was saved." after any other end. Verify with tests for each reason to end.
- [x] 2.5 Show fields, countdown line, and focus in `element.ts` and `styles.ts` by design decision 8. Verify with element tests that values are inserted as text and that the focus differs by kind, and in the browser at 360 px and 1440 px that long notes leave the buttons visible. Checked in headless Edge at 360, 768, 1280, and 1440 px and at 640 x 360, with the keyboard and axe.
- [x] 2.6 Accept a single word as an answer in `dialogue.ts` by design decision 6. Verify with tests in both modes: "да", "ja", and "no" during the question and after it, the assistant's own word, a misheard rest of the assistant's sentence, a phrase marked as spoken nearby, provisional text, and an unchanged rule without a review. In the all-in-one mode OpenAI hears the answer itself, so there are no dialogue rules to test there.
- [ ] 2.7 With the owner's consent, try the review on the tablet at the usual volume: ten questions during which nobody speaks, ten with a "да" during the question, and ten with a "нет" in the last two seconds. Verify that no silent question stores anything before its 15 seconds are over, that no "нет" is followed by a stored appointment, and that the results are recorded in design.md; if a silent question produces an answer, apply the stricter rule of design decision 6. Open: needs the owner and the tablet; not run.

## 3. Documentation

- [x] 3.1 Describe the kind, `fields`, and when to choose a review in `docs/connecting-a-product.md`, and both kinds in `docs/ARCHITECTURE.md`; link the change in `docs/README.md`. Verify that all links resolve and that the described result matches the types.

## 4. Completion

- [x] 4.1 Run lint, type check, all tests, the build, and `openspec validate add-review-confirmation --strict`. Verify that all pass.
- [x] 4.2 Archive the change, then open the pull request.
