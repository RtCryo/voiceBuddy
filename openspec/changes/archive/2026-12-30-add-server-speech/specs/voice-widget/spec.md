# Spec Delta

## ADDED Requirements

### Requirement: A notice names the recipients before the microphone
Before the first conversation on a device, the widget SHALL show for the selected provider who receives speech and looked-up data. In the composed mode it SHALL say that the text and the looked-up data go to the provider, and that the audio goes to the homeBuddy computer at home, which recognizes the speech, stores none of it, and sends it to nobody. The agreement SHALL hold for these recipients; a further recipient SHALL need a new one. It SHALL request the microphone and a session only after the user agrees.

#### Scenario: User declines
- **WHEN** the user closes the notice without agreeing
- **THEN** no microphone and no session are requested, and the notice is shown again next time

#### Scenario: Provider changed to Claude
- **WHEN** a user who agreed to OpenAI starts the first conversation with Claude
- **THEN** the notice is shown again and names the homeBuddy computer for the audio and Claude (Anthropic) for the text

#### Scenario: Agreement from before the update
- **WHEN** a user agreed to Claude with the recognition of the browser or of the device before the update
- **THEN** the notice is shown again, because the audio now goes to the homeBuddy computer

### Requirement: The widget checks what a conversation needs
Before the notice, the microphone, and a session, the widget SHALL check that the browser can record and play sound and, for the composed mode, that the speech service is ready and knows the language. It SHALL NOT require that the browser itself can recognize speech or speak.

#### Scenario: Browser without functions of its own
- **WHEN** the composed mode is selected and the browser offers neither speech recognition nor voices
- **THEN** the conversation starts

#### Scenario: Language not available
- **WHEN** the language is automatic and the browser's language is not one of the speech service
- **THEN** the status line says so and points to the settings, and neither the microphone nor a session is requested

#### Scenario: No microphone access
- **WHEN** the browser offers no recording to the page
- **THEN** the status line says so, and no session is requested

## REMOVED Requirements

### Requirement: A first-use notice precedes the microphone
**Reason**: The audio of the composed mode has a new recipient, the homeBuddy computer.
**Migration**: "A notice names the recipients before the microphone" replaces it. Users of the composed mode agree once more.

### Requirement: Browsers without speech functions are told so
**Reason**: The functions of the browser for recognition and voices are no longer used.
**Migration**: "The widget checks what a conversation needs" replaces it.
