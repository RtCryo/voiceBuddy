# Spec Delta

## MODIFIED Requirements

### Requirement: The widget is one script with a versioned registration
voiceBuddy SHALL serve the component at `GET /voice/widget.js` as one script that defines `homebuddy-voice`, with styles in a shadow root. It SHALL implement embedding contract version 1 with `register({ contract, product, getToken, getView, pageActions, onChanged, onUnauthorized, onConversation })`. When given, `onConversation` SHALL be called with `true` once when a conversation begins, its notice included, and with `false` once when it is over, whatever ended it. The provider connection code SHALL be loaded only when a conversation starts.

#### Scenario: Wrong contract version
- **WHEN** a product registers with `contract: 2`
- **THEN** no button is shown, one console error names the supported version, and the product keeps working

#### Scenario: No token or voice switched off
- **WHEN** `getToken` returns nothing, or `GET /voice/api/config` reports voice control as off
- **THEN** no button is shown

#### Scenario: Conversation announced to the product
- **WHEN** a product registered `onConversation` and the user starts and stops a conversation
- **THEN** it is called with `true` and then with `false`

### Requirement: The button shows the state of the conversation
The widget SHALL show a round button at the bottom right, 56 px wide by default, below product dialogs, with a status line beside it and no transcript. It SHALL expose the states ready, connecting, listening, speaking, working, waiting for confirmation, and error to assistive technology, and SHALL use the product's design tokens. While it listens, waves SHALL spread from the button, and while the assistant speaks, bars around the button SHALL follow the sound that is played. With reduced motion preferred, neither SHALL move, and the state SHALL be visible without them. Measuring the sound SHALL NOT change it, and a failure to measure SHALL NOT disturb the conversation.

Its size, colors, distances, and the room it reserves SHALL follow the CSS custom properties of the root capability `homebuddy-voice`, with the defaults 16 px for `--homebuddy-voice-right` and `--homebuddy-voice-bottom` and 88 px for `--homebuddy-voice-space`; safe-area insets SHALL be added to both distances. The status line SHALL stay within the viewport at a width of 360 px and up to 64 px distance from the right.

#### Scenario: Keyboard use
- **WHEN** a user focuses the button with the keyboard and activates it
- **THEN** a conversation starts and the state changes are announced

#### Scenario: Not set up
- **WHEN** no API key is stored and the user presses the button
- **THEN** the status line says that voice control is not set up and links to the settings web service, and the microphone is not requested

#### Scenario: No properties set
- **WHEN** a product sets none of the properties
- **THEN** the button is 56 px wide, 16 px from the right and the bottom, and the element is 88 px high

#### Scenario: Product sets the placement
- **WHEN** a product sets 56 px, 38 px, and a space of 0px
- **THEN** the button is 56 px from the right and 38 px from the bottom, and the element takes no height

#### Scenario: Button in the middle
- **WHEN** a product sets a size of 76 px, 50 % from the right, a shift of 50 %, and the direction `column`
- **THEN** the button is 76 px wide and centered, and the status line stands centered above it

#### Scenario: The assistant speaks
- **WHEN** the assistant speaks in either mode
- **THEN** the bars around the button follow its voice, and they vanish when it stops

#### Scenario: Reduced motion
- **WHEN** the system asks for reduced motion
- **THEN** nothing around the button moves, and a still ring shows that a conversation is running
