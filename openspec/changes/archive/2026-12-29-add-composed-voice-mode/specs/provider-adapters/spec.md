# Spec Delta

## MODIFIED Requirements

### Requirement: Providers implement one contract
A provider SHALL consist of a server half (`models`, `defaultPrices`, `voices`, `testKey`, `openSession`) and a browser half (`connect`, `updateTools`, `sendToolResult`, `notify`, `requestReply`, `close`, and the events state, tool calls, usage, limit reached, user speaking, and error). A provider SHALL state whether it hears and speaks itself, for the all-in-one mode, or works with text, for the composed mode, and a provider whose model voiceBuddy calls SHALL also answer conversation turns on the server. Tools SHALL be passed as MCP JSON Schema, and usage SHALL be normalized to audio, text, and cached tokens, in and out. Code outside an adapter SHALL NOT depend on a provider.

#### Scenario: Shared contract tests
- **WHEN** the contract tests run
- **THEN** they pass for the OpenAI adapter, for the Claude adapter, and for the simulated provider with a token connection type

### Requirement: The browser hears and speaks for Claude
For a provider without speech of its own, the browser half SHALL turn the user's speech into text with the recognition selected in the settings and the answer into speech with the speech functions of the browser. The rules of this requirement SHALL hold for every recognition. It SHALL recognize the language fixed in the settings, or the browser's language when the setting is automatic, and speak in the same language. It SHALL use the first preferred voice from the settings for this language that the browser offers, and otherwise choose one itself, preferring a voice that runs on the device. The recognition of the browser SHALL work on the device without sending audio away when the browser already offers this for the language. It SHALL send a turn when the user has finished speaking, start speaking with the first complete sentence of the answer, and keep listening while it speaks.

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

#### Scenario: Recognition pauses
- **WHEN** the recognition of the browser ends by itself while the conversation is running
- **THEN** recognition starts again without a message to the user

#### Scenario: Speaking while a tool runs
- **WHEN** the user speaks before the results of requested tool calls have arrived
- **THEN** the words are sent together with these results, and no tool call is lost or run twice

#### Scenario: Preferred voice
- **WHEN** the browser offers a voice that the settings prefer for the language
- **THEN** the answers are spoken with this voice

#### Scenario: No preferred voice on this device
- **WHEN** the browser offers none of the preferred voices
- **THEN** the answers are spoken with the automatically chosen voice

#### Scenario: Preferred voice fails
- **WHEN** the browser reports an error while speaking with the preferred voice
- **THEN** the following sentences of the conversation are spoken with the automatically chosen voice, and the setting stays

#### Scenario: Same rules with TinyASR
- **WHEN** the shared dialogue tests run with the recognition of the browser and with TinyASR
- **THEN** both pass the same scenarios for turns, interruptions, noise, and echo
