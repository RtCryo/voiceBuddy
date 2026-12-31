# Spec Delta

## MODIFIED Requirements

### Requirement: Reviewed calls wait for an answer
A tool SHALL count as reviewed when it declares a preview in `homebuddy/confirmation`, the value `review` in `homebuddy/confirmation-kind`, and no destructive hint. With any other or no kind, a tool with a preview SHALL be critical.

For a reviewed tool, voiceBuddy SHALL call only the preview, keep the bound arguments in memory, and return the preview texts, including labelled fields, with a confirmation id, the kind, and the product when all its actions belong to one, while the model gets `awaiting_confirmation`. It SHALL accept the confirmation by a press, by speech, or by the passing of time, and run the real tool with the bound arguments exactly once. A pending review SHALL be discarded when the conversation ends, at the latest one minute after its maximum duration, and nothing SHALL be confirmed after the conversation has ended. While it is pending, further data-changing calls SHALL be rejected. When the preview fails, no confirmation SHALL be opened, and the model SHALL get the product's message.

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
