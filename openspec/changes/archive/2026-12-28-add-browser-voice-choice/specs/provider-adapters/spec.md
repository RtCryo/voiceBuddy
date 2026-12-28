# Spec Delta

## MODIFIED Requirements

### Requirement: The browser hears and speaks for Claude
For a provider without speech of its own, the browser half SHALL turn the user's speech into text and the answer into speech with the speech functions of the browser. It SHALL recognize the language fixed in the settings, or the browser's language when the setting is automatic, and speak in the same language. It SHALL use the first preferred voice from the settings for this language that the browser offers, and otherwise choose one itself, preferring a voice that runs on the device. It SHALL recognize on the device without sending audio away when the browser already offers this for the language. It SHALL send a turn when the user has finished speaking, start speaking with the first complete sentence of the answer, and keep listening while it speaks.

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
- **WHEN** the browser ends recognition by itself while the conversation is running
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
