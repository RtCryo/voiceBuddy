# Spec Delta

## MODIFIED Requirements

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
