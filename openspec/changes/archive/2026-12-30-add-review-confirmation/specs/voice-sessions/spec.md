# Spec Delta

## ADDED Requirements

### Requirement: Reviewed calls wait for an answer
A tool SHALL count as reviewed when it declares a preview in `homebuddy/confirmation`, the value `review` in `homebuddy/confirmation-kind`, and no destructive hint. With any other or no kind, a tool with a preview SHALL be critical.

For a reviewed tool, voiceBuddy SHALL call only the preview, keep the bound arguments in memory, and return the preview texts, including labelled fields, with a confirmation id and the kind, while the model gets `awaiting_confirmation`. It SHALL accept the confirmation by a press, by speech, or by the passing of time, and run the real tool with the bound arguments exactly once. A pending review SHALL be discarded when the conversation ends, at the latest one minute after its maximum duration, and nothing SHALL be confirmed after the conversation has ended. While it is pending, further data-changing calls SHALL be rejected. When the preview fails, no confirmation SHALL be opened, and the model SHALL get the product's message.

voiceBuddy SHALL offer the model the tool `confirm_actions` beside `cancel_actions`, and the instructions SHALL require a clear agreement of the user before it is called.

#### Scenario: Review opened
- **WHEN** the model calls a reviewed tool
- **THEN** only its preview runs, and the answer carries the kind `review`, the title, and the fields

#### Scenario: Confirmed after a long pause
- **WHEN** a review is confirmed by speech 90 seconds after it was opened in a running conversation
- **THEN** the tool runs once with the previewed arguments

#### Scenario: Review of a destructive tool
- **WHEN** a product declares a review for a tool with the destructive hint
- **THEN** voiceBuddy treats it as critical

#### Scenario: Invalid details
- **WHEN** the preview reports that the end is before the start
- **THEN** no window is opened, and the model gets this message

#### Scenario: Conversation ended
- **WHEN** a review is confirmed after its conversation has ended
- **THEN** nothing runs

## MODIFIED Requirements

### Requirement: Critical calls wait for confirmation
For a tool that declares a preview and is not a review, voiceBuddy SHALL call only the preview, keep the bound arguments in memory for 60 seconds, and return the preview texts with a confirmation id while the model gets `awaiting_confirmation`. All critical and reviewed calls of one request SHALL share one confirmation, which is critical if any of them is. While one is pending, further data-changing calls SHALL be rejected. `POST /voice/api/sessions/{id}/confirmations/{confirmationId}` SHALL confirm or cancel, and SHALL state whether a press, the user's speech, or the passing of time decided; without this statement it SHALL count as a press. A critical confirmation SHALL be accepted only by a press; any other SHALL be answered with 409 and leave it pending. A confirmation SHALL run the real tools with the bound arguments exactly once.

#### Scenario: Several deletions
- **WHEN** one request carries two critical calls
- **THEN** one confirmation lists both and nothing is deleted yet

#### Scenario: Second confirm
- **WHEN** a confirmation id is used a second time or after 60 seconds
- **THEN** nothing runs

#### Scenario: Change while waiting
- **WHEN** a data-changing call arrives while a confirmation is pending
- **THEN** it is rejected with a result saying that the confirmation is still waiting, and the pending confirmation stays

#### Scenario: Speech for a critical action
- **WHEN** a critical confirmation is confirmed by speech or by the passing of time
- **THEN** voiceBuddy answers 409, nothing runs, and a later press still works
