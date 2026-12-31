# voice-sessions Specification

## Purpose
Defines the session API, the product registry, the MCP client, and how tool calls and confirmations run.

## Requirements

### Requirement: The session API requires a voicebuddy token
Every `/voice/api/` endpoint except `GET /voice/widget.js` SHALL require a homeBuddy token with the audience `voicebuddy`, validated as `homebuddy-identity-contract` requires, and SHALL answer 401 otherwise. A conversation SHALL be usable only by the account that opened it.

#### Scenario: Foreign conversation
- **WHEN** another account sends a tool call or confirmation for a conversation
- **THEN** voiceBuddy answers 404 and runs nothing

### Requirement: Opening a session
`POST /voice/api/sessions` SHALL accept the product name, contract version, visible page, page actions, and the connection offer. It SHALL refuse the request when voice control is off, no key is stored, or the daily limit is reached, each with a distinct code. Otherwise it SHALL read the product's tools and `get_context`, build the instructions and tool list, open the provider session if the provider has one, and return the provider's answer with a session id and the connection type. It SHALL NOT return the API key or any provider credential.

#### Scenario: Limit reached
- **WHEN** today's cost has reached the limit
- **THEN** no provider session is opened and the code names the limit

#### Scenario: Product unreachable
- **WHEN** the current product's MCP endpoint does not answer
- **THEN** the session opens without its tools and the instructions say that the product is currently not available

### Requirement: Only registered products are reached
The product registry SHALL come from the deployment configuration and SHALL NOT be editable through any API. The user's token SHALL be sent only to the MCP endpoint of a registered and switched-on product, and SHALL NOT be stored, logged, or kept beyond the request that carried it.

#### Scenario: Product switched off
- **WHEN** a product is switched off in the settings
- **THEN** new conversations neither list nor call its tools

### Requirement: Tools are discovered and filtered
voiceBuddy SHALL offer the current product's tools under names prefixed with `<product>__`, hide preview tools, and omit every data-changing tool without a valid `homebuddy/confirmation` declaration. It SHALL offer `open_product`, listing other available products in one line each, which loads their tools into the running conversation. Above 40 loaded tools it SHALL unload the least recently used product, never the current one. Tool lists SHALL be cached for at most 60 seconds.

#### Scenario: Undeclared tool
- **WHEN** a product publishes a data-changing tool without the declaration
- **THEN** the model is not offered it

#### Scenario: Second product
- **WHEN** the model calls `open_product` for another registered product
- **THEN** that product's tools and context are added to the session

### Requirement: Tool calls run safely
voiceBuddy SHALL run only calls to tools loaded in the conversation, pass the user's token, and time out a call after 10 seconds. A repeated call id SHALL return the first result without running again. A failed data-changing call SHALL NOT be retried automatically. A product's 401 SHALL be answered with 401.

#### Scenario: Repeated call
- **WHEN** the same call id arrives twice
- **THEN** the tool ran once and both answers are equal

#### Scenario: Timeout
- **WHEN** a tool does not answer within 10 seconds
- **THEN** the result says that the product did not answer and that the change may or may not have happened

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

### Requirement: Conversation turns through voiceBuddy
For a provider whose model voiceBuddy calls, `POST /voice/api/sessions/{id}/turns` SHALL accept the user's words, tool results, and notes about events on screen, and SHALL stream the answer's text as it is generated, followed by all tool calls of the answer together and whether the daily limit is reached. One turn SHALL run at a time per conversation; a new one SHALL stop the running one. Aborting the request SHALL stop the generation. The endpoint SHALL refuse a conversation of another kind of provider, and a turn that starts after the daily limit is reached unless it only delivers outstanding tool results.

#### Scenario: Answer with a tool call
- **WHEN** a turn makes the model request two tools
- **THEN** the text arrives first, both calls arrive together at the end, and nothing runs until the widget sends them as tool calls

#### Scenario: Missing tool result
- **WHEN** a turn arrives without the result of a requested tool call
- **THEN** the model is told that this call was not completed, and the conversation continues

#### Scenario: Interrupted generation
- **WHEN** the widget aborts a turn
- **THEN** generation stops, no tool call of that answer is offered, and the next turn continues the conversation

#### Scenario: Provider error
- **WHEN** the provider fails during a turn
- **THEN** the stream ends with a message that names the reason without the token, and the conversation ends

### Requirement: The conversation text is held in memory only
The words and answers of a conversation that voiceBuddy needs for the next turn SHALL be kept in memory only, SHALL NOT be logged, traced, or written to disk, and SHALL be discarded when the conversation ends, or at the latest one minute after the maximum duration.

#### Scenario: End of a conversation
- **WHEN** a conversation ends or its page disappears without reporting the end
- **THEN** its text is discarded, and later turns for it are answered with 404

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
