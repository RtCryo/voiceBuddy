# Spec Delta

## MODIFIED Requirements

### Requirement: A first-use notice precedes the microphone
Before the first conversation on a device, the widget SHALL show for the selected provider who receives speech and looked-up data. In the composed mode it SHALL say that the text and the looked-up data go to the provider, and either that the browser turns speech into text and may send the audio to its manufacturer, or that speech is recognized on the device, that the audio stays there, and how much is loaded for this. When an online voice will speak, it SHALL say that the text of the answers may go to its maker. The agreement SHALL hold for these recipients; a further recipient SHALL need a new one. It SHALL request the microphone and a session only after the user agrees.

#### Scenario: User declines
- **WHEN** the user closes the notice without agreeing
- **THEN** no microphone and no session are requested, and the notice is shown again next time

#### Scenario: Provider changed to Claude
- **WHEN** a user who agreed to OpenAI starts the first conversation with Claude
- **THEN** the notice is shown again and names the browser's speech recognition and Claude (Anthropic)

#### Scenario: Changed to the browser's recognition
- **WHEN** a user who agreed to TinyASR with Claude starts the first conversation after the setting was changed to the browser's recognition
- **THEN** the notice is shown again and says that the browser may send the audio to its manufacturer

#### Scenario: Agreement from before the update
- **WHEN** a user agreed to Claude before the update and neither the recognition nor the recipients have changed
- **THEN** the notice is not shown again

### Requirement: Browsers without speech functions are told so
Before the notice, the microphone, and a session, the widget SHALL check that the browser offers what the selected mode and recognition need.

#### Scenario: No speech recognition
- **WHEN** the browser's recognition is selected and the browser has none
- **THEN** the status line says that this browser has no speech recognition, and neither the microphone nor a session is requested

#### Scenario: Language not available
- **WHEN** the browser cannot recognize the language or its recognition service cannot be reached
- **THEN** the conversation ends with a message that names speech recognition as the reason

#### Scenario: Short outage of the recognition service
- **WHEN** the recognition service cannot be reached for a few seconds during a conversation
- **THEN** the widget tries again with growing waits, and the conversation goes on once the service answers

#### Scenario: TinyASR without the browser's recognition
- **WHEN** TinyASR is selected and the browser has no speech recognition of its own but can speak
- **THEN** the conversation starts
