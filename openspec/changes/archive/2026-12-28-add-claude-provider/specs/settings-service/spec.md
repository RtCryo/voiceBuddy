# Spec Delta

## ADDED Requirements

### Requirement: The page explains what a provider needs
For the selected provider the page SHALL say what it signs in with and how to get it. For Claude it SHALL say that the subscription is for the owner's personal use. For a provider that relies on the browser's speech functions it SHALL also say that recognition and voice depend on each device's browser, that the browser may send audio to its manufacturer, and that an automatic language means the browser's language.

#### Scenario: Claude selected
- **WHEN** a user selects Claude in the settings
- **THEN** the page names `claude setup-token` as the source of the token and shows the notes on speech before the settings are saved

#### Scenario: Keys of several providers
- **WHEN** a user changes from OpenAI to Claude, saves a Claude token, and changes back
- **THEN** both are still stored, and each conversation uses the key of the provider selected at its start
