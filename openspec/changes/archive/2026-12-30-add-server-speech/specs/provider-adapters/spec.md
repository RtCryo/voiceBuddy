# Spec Delta

## ADDED Requirements

### Requirement: homeBuddy hears and speaks for Claude
For a provider without speech of its own, the browser half SHALL send the user's speech to the recognition of `server-speech` and play the answer spoken by its voices. It SHALL NOT use the recognition or the voices of the browser. The language of a conversation SHALL be the one fixed in the settings, or the browser's language when the setting is automatic; the answers SHALL be spoken in it with the voice selected for it. It SHALL send a turn when the user has finished speaking, start speaking with the first complete sentence of the answer, and keep listening while it speaks.

#### Scenario: Interrupting
- **WHEN** the user says at least two words, or a stop word, while an answer is being spoken
- **THEN** speech stops, the rest of the answer is not spoken, and the model is told where it was interrupted

#### Scenario: Own voice in the microphone
- **WHEN** the microphone picks up the answer that is being spoken
- **THEN** it is neither treated as an interruption nor sent as a turn

#### Scenario: Noise during an answer
- **WHEN** a single recognized word that is not a stop word arrives while an answer is being spoken or awaited
- **THEN** the answer goes on, and the word is not sent

#### Scenario: Quick reply that repeats words of the question
- **WHEN** the user answers right after a question with words that the question also used, the microphone has not picked up the assistant, and the words are not the end of what was spoken
- **THEN** the words are sent as the user's turn

#### Scenario: Only a stop word
- **WHEN** the user interrupts an answer with nothing but a stop word
- **THEN** speech stops, no turn is sent, and the conversation keeps listening

#### Scenario: Stop word over the loudspeaker
- **WHEN** the user says only a stop word, and the microphone also delivers words of the assistant around it
- **THEN** speech stops, and neither these words nor the stop word become a turn

#### Scenario: Speaking while a tool runs
- **WHEN** the user speaks before the results of requested tool calls have arrived
- **THEN** the words are sent together with these results, and no tool call is lost or run twice

#### Scenario: Assistant on loudspeakers
- **WHEN** a tablet plays an answer on its loudspeaker without echo cancellation and nobody speaks
- **THEN** the answer is spoken to its end, and no turn is sent

## MODIFIED Requirements

### Requirement: Claude adapter
The provider `claude` SHALL be shown as "Claude (Anthropic)", run Claude Code with the owner's subscription token, and offer the models `claude-haiku-5-5` (default), `claude-sonnet-5-6`, and `claude-opus-5-6` with Anthropic's API list prices as default prices for estimates. It SHALL have no voice of its own; `server-speech` speaks its answers. The test SHALL check the token and the model with one short request. Every request SHALL limit the length of the answer. Claude Code SHALL have no tools other than those of the conversation, SHALL load no settings of the machine, SHALL receive no secret other than the token, and SHALL NOT save the conversation. At most three of its processes SHALL run at a time. The token SHALL NOT leave the server except to Anthropic.

#### Scenario: Test the token
- **WHEN** a user runs the test with a valid token
- **THEN** the page reports that Claude accepts the token and the model

#### Scenario: Rejected request
- **WHEN** Anthropic rejects the token, or the subscription's limit is reached, or Claude is overloaded or does not answer
- **THEN** the message names that reason without the token

#### Scenario: Refused answer
- **WHEN** the model refuses to answer
- **THEN** the assistant says briefly that it cannot help with that, no tool call of that answer runs, and the conversation continues

#### Scenario: Tools change during a conversation
- **WHEN** another product's tools are loaded or unloaded in a running conversation
- **THEN** the model can use exactly the tools that are now loaded, and earlier turns remain part of the conversation

## REMOVED Requirements

### Requirement: The browser hears and speaks for Claude
**Reason**: The recognition and the voices of the browsers are no longer used.
**Migration**: "homeBuddy hears and speaks for Claude" takes over the rules for turns, interruptions, noise, and echo.
