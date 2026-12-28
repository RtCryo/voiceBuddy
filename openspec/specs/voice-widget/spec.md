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
The widget SHALL show a 56 px button at the bottom right, respecting safe-area insets, below product dialogs, with a status line beside it and no transcript. It SHALL expose the states ready, connecting, listening, speaking, working, waiting for confirmation, and error to assistive technology, and SHALL use the product's design tokens.

#### Scenario: Keyboard use
- **WHEN** a user focuses the button with the keyboard and activates it
- **THEN** a conversation starts and the state changes are announced

#### Scenario: Not set up
- **WHEN** no API key is stored and the user presses the button
- **THEN** the status line says that voice control is not set up and links to the settings web service, and the microphone is not requested

### Requirement: A first-use notice precedes the microphone
Before the first conversation on a device, the widget SHALL show which provider receives speech and looked-up data, and SHALL request the microphone and a session only after the user agrees.

#### Scenario: User declines
- **WHEN** the user closes the notice without agreeing
- **THEN** no microphone and no session are requested, and the notice is shown again next time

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
