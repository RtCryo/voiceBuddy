# voice-widget Specification

## Purpose
Defines the `homebuddy-voice` web component that products embed, as voiceBuddy's implementation of the root capability `homebuddy-voice`.

## Requirements

### Requirement: The widget is one script with a versioned registration
voiceBuddy SHALL serve the component at `GET /voice/widget.js` as one script that defines `homebuddy-voice`, with styles in a shadow root. It SHALL implement embedding contract version 1 with `register({ contract, product, getToken, getView, pageActions, onChanged, onUnauthorized })`. The provider connection code SHALL be loaded only when a conversation starts.

#### Scenario: Wrong contract version
- **WHEN** a product registers with `contract: 2`
- **THEN** no button is shown, one console error names the supported version, and the product keeps working

#### Scenario: No token or voice switched off
- **WHEN** `getToken` returns nothing, or `GET /voice/api/config` reports voice control as off
- **THEN** no button is shown

### Requirement: The button shows the state of the conversation
The widget SHALL show a 56 px button at the bottom right, below product dialogs, with a status line beside it and no transcript. It SHALL expose the states ready, connecting, listening, speaking, working, waiting for confirmation, and error to assistive technology, and SHALL use the product's design tokens.

Its distances and the room it reserves SHALL follow the CSS custom properties of the root capability `homebuddy-voice`, with the defaults 16 px for `--homebuddy-voice-right` and `--homebuddy-voice-bottom` and 88 px for `--homebuddy-voice-space`; safe-area insets SHALL be added to both distances. The status line SHALL stay within the viewport at a width of 360 px and up to 64 px distance from the right.

#### Scenario: Keyboard use
- **WHEN** a user focuses the button with the keyboard and activates it
- **THEN** a conversation starts and the state changes are announced

#### Scenario: Not set up
- **WHEN** no API key is stored and the user presses the button
- **THEN** the status line says that voice control is not set up and links to the settings web service, and the microphone is not requested

#### Scenario: No properties set
- **WHEN** a product sets none of the three properties
- **THEN** the button is 16 px from the right and the bottom, and the element is 88 px high

#### Scenario: Product sets the placement
- **WHEN** a product sets 56 px, 38 px, and a space of 0px
- **THEN** the button is 56 px from the right and 38 px from the bottom, and the element takes no height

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

### Requirement: Conversations end cleanly
The widget SHALL end the conversation on a second press, when the user asks to stop, after the silence timeout while no confirmation window is open, at the maximum duration, when the page is hidden or closed, when the token disappears, when the daily limit is reported, and when the connection fails. Every end SHALL release the microphone, close the provider connection, discard pending confirmations, and report duration and reason.

#### Scenario: Page hidden
- **WHEN** the tab is hidden during a conversation
- **THEN** the microphone is released and the session is reported as ended

#### Scenario: Microphone denied
- **WHEN** the user denies microphone access
- **THEN** no session is opened and the widget explains how to allow it

### Requirement: Tool calls are run through voiceBuddy
The widget SHALL pass all tool calls of one model response to voiceBuddy in one request with the current token, and hand the results to the model. Page actions SHALL run in the browser and SHALL only change what is displayed. After data changed, it SHALL call `onChanged` with the changed products. On a 401 it SHALL end the conversation and call `onUnauthorized`.

#### Scenario: Page action
- **WHEN** the model calls a registered page action such as showing a date
- **THEN** the page's function runs and no request with that call reaches a product

#### Scenario: Data changed
- **WHEN** a tool changed data of calendarBuddy
- **THEN** `onChanged` is called with `calendarbuddy`

### Requirement: The confirmation window lists what will happen
When voiceBuddy returns a pending confirmation, the widget SHALL open a modal dialog in the browser's top layer showing the title, items, and details from the preview. **Cancel** SHALL have the initial focus, **Confirm** SHALL be a danger button for deletions, and Escape SHALL cancel. The dialog SHALL close without running anything after 60 seconds or when the conversation ends. The result of a confirmation SHALL be reported to the model, followed by a request for a spoken reply.

#### Scenario: Confirm
- **WHEN** the user presses Confirm
- **THEN** the widget sends the confirmation id once, shows the result, and the model names any action that failed

#### Scenario: Timeout
- **WHEN** 60 seconds pass without a decision
- **THEN** the dialog closes, nothing runs, and the model is told that the actions were discarded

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
