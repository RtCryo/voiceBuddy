# Spec Delta

## ADDED Requirements

### Requirement: The settings pages use the shared shell
The settings pages SHALL use the shell and controls defined by the root capability `homebuddy-ui-family`, with the voiceBuddy brand, the plum palette, and the four sections as navigation. Whether a conversation could start SHALL be visible and announced at Voice model in the expanded and the collapsed sidebar and in the narrow strip, and SHALL NOT depend on color alone. At 680 px or less the brand SHALL be reduced to its mark.

#### Scenario: Not ready with a collapsed sidebar
- **WHEN** the saved mode has no key and the sidebar is collapsed
- **THEN** the icon of Voice model shows that it is not ready, and its accessible name and tooltip say so

#### Scenario: Phone
- **WHEN** a user views the settings at 360 px
- **THEN** the four sections and sign-out are visible as icons in one strip without scrolling

#### Scenario: Change the section
- **WHEN** a user moves from a long section to a short one
- **THEN** sidebar and content keep their horizontal position

### Requirement: Messages do not move the form
Success and error messages that concern a whole page SHALL appear without moving the form or covering its Save button or the focused field, and SHALL be announced to assistive technology. Errors of a single field SHALL be shown at that field.

#### Scenario: Save twice
- **WHEN** a user saves, changes another value, and saves again
- **THEN** the Save button has stayed at its place, and each result was announced

#### Scenario: Long provider message
- **WHEN** testing a key fails with a message of several lines at 360 px
- **THEN** the message can be read completely, and the button that started the test is still reachable
