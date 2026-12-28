# Spec Delta

## ADDED Requirements

### Requirement: Browsers without speech functions are told so
Before the notice, the microphone, and a session, the widget SHALL check that the browser offers what the selected provider needs.

#### Scenario: No speech recognition
- **WHEN** the selected provider relies on the browser's speech functions and the browser has no speech recognition
- **THEN** the status line says that this browser cannot be used with the selected provider, and neither the microphone nor a session is requested

#### Scenario: Language not available
- **WHEN** the browser cannot recognize the language or its recognition service cannot be reached
- **THEN** the conversation ends with a message that names speech recognition as the reason

#### Scenario: Short outage of the recognition service
- **WHEN** the recognition service cannot be reached for a few seconds during a conversation
- **THEN** the widget tries again with growing waits, and the conversation goes on once the service answers

## MODIFIED Requirements

### Requirement: A first-use notice precedes the microphone
Before the first conversation on a device, the widget SHALL show for the selected provider who receives speech and looked-up data. For a provider that relies on the browser's speech functions, it SHALL say that the browser turns speech into text and may send the audio to its manufacturer, and that the text and the looked-up data go to the provider. It SHALL request the microphone and a session only after the user agrees.

#### Scenario: User declines
- **WHEN** the user closes the notice without agreeing
- **THEN** no microphone and no session are requested, and the notice is shown again next time

#### Scenario: Provider changed to Claude
- **WHEN** a user who agreed to OpenAI starts the first conversation with Claude
- **THEN** the notice is shown again and names the browser's speech recognition and Claude (Anthropic)
