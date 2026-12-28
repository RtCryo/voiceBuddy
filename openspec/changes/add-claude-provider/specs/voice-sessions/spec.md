# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Opening a session
`POST /voice/api/sessions` SHALL accept the product name, contract version, visible page, page actions, and the connection offer. It SHALL refuse the request when voice control is off, no key is stored, or the daily limit is reached, each with a distinct code. Otherwise it SHALL read the product's tools and `get_context`, build the instructions and tool list, open the provider session if the provider has one, and return the provider's answer with a session id and the connection type. It SHALL NOT return the API key or any provider credential.

#### Scenario: Limit reached
- **WHEN** today's cost has reached the limit
- **THEN** no provider session is opened and the code names the limit

#### Scenario: Product unreachable
- **WHEN** the current product's MCP endpoint does not answer
- **THEN** the session opens without its tools and the instructions say that the product is currently not available
