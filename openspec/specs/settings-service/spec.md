# settings-service Specification

## Purpose
Defines the settings web service at the voice host, its API, sign-in, and key protection.

## Requirements

### Requirement: Signed-in users manage all settings
The web service SHALL let any signed-in homeBuddy account read and change: voice control on or off, provider, model, voice, preferred browser voices per language, language, silence timeout (default 30 seconds), maximum duration (default 10 minutes), daily limit (default 1.00 USD), limit time zone (default `Europe/Berlin`), prices per model, and which registered products may be used. It SHALL sign in through `/api/auth/`, forwarded to authBuddy with the client address. `/api/settings` and `/api/usage` SHALL require the audience `voicebuddy`.

#### Scenario: Without a sign-in
- **WHEN** a client without a valid token calls any settings or usage API
- **THEN** it receives 401 and no data

#### Scenario: Invalid value
- **WHEN** a negative limit or unknown time zone is saved
- **THEN** the response names the field and nothing changes

#### Scenario: Lost update
- **WHEN** two users save settings from the same earlier version
- **THEN** the second save receives 409

#### Scenario: Invalid browser voices
- **WHEN** preferred browser voices are saved with an invalid language, too many entries, or a voice that is not a short text
- **THEN** the response names the field and nothing changes

#### Scenario: Request without browser voices
- **WHEN** a client saves settings without preferred browser voices
- **THEN** the stored ones stay

### Requirement: The page shows state
The page SHALL show for each registered product whether its tools are reachable, the cost of today and of the current month per day and product labelled as estimates, and when and by which account the settings were last changed. It SHALL NOT offer to edit product addresses. It SHALL use the voiceBuddy palette per `homebuddy-ui-family` and work at 360 px and 1440 px.

#### Scenario: Product down
- **WHEN** a product's MCP endpoint does not answer
- **THEN** the page marks it as not reachable

### Requirement: API keys are write-only and encrypted
`PUT /api/settings/keys/{provider}` SHALL store the key encrypted with AES-256-GCM under a key derived from `VOICEBUDDY_SECRETS_KEY`. No API SHALL return it; only whether it is set and its last four characters. `DELETE` SHALL remove it. `POST /api/settings/test` SHALL report whether the provider accepts the key and model. The key SHALL NOT be logged.

#### Scenario: Enter and test
- **WHEN** a user saves a key and runs the test
- **THEN** the page reports the provider's verdict and later shows only "set" and four characters

#### Scenario: Secrets key changed
- **WHEN** the stored key cannot be decrypted
- **THEN** voice control reports that it is not set up and the page asks for the key again

### Requirement: The page explains what a provider needs
For the selected provider the page SHALL say what it signs in with and how to get it. For Claude it SHALL say that the subscription is for the owner's personal use. For a provider that relies on the browser's speech functions it SHALL also say that recognition and voice depend on each device's browser, that the page lists the voices of the browser it is open in, that the browser may send audio to its manufacturer, and that an automatic language means the browser's language.

#### Scenario: Claude selected
- **WHEN** a user selects Claude in the settings
- **THEN** the page names `claude setup-token` as the source of the token and shows the notes on speech before the settings are saved

#### Scenario: Keys of several providers
- **WHEN** a user changes from OpenAI to Claude, saves a Claude token, and changes back
- **THEN** both are still stored, and each conversation uses the key of the provider selected at its start

### Requirement: The browser's voices are chosen on the page
For a provider that relies on the browser's speech functions, the page SHALL list the voices of the browser that shows it for the selected language, with an automatic choice as the default. It SHALL separate voices on the device from online voices, SHALL name the voice that the automatic choice stands for, and SHALL say for an online voice that the text of the answers may be sent to its maker. It SHALL play a sample in the selected voice that contains no personal data. A saved choice SHALL apply from the next conversation in every product, on every device that offers the voice. It SHALL NOT remove preferred voices that the current browser does not offer.

#### Scenario: Choose a voice
- **WHEN** a user selects a voice and saves
- **THEN** the next conversation in that language in the same browser is spoken with this voice in every product

#### Scenario: Second device
- **WHEN** a voice was saved on a computer, and a user saves another voice on a phone that does not have the first one
- **THEN** the phone uses its own voice and the computer keeps the first one

#### Scenario: Return to automatic
- **WHEN** a user saves the automatic choice
- **THEN** no voice of this browser is preferred for the language any more, and preferred voices of other devices stay

#### Scenario: Listen before saving
- **WHEN** a user selects a voice and plays the sample
- **THEN** it is spoken in the selected voice and language, and nothing is saved

#### Scenario: Sample cannot be played
- **WHEN** the browser reports an error while speaking the sample
- **THEN** the page says that this voice could not be played

#### Scenario: Voices load late
- **WHEN** the browser delivers its voices after the page was shown
- **THEN** the list is filled without losing the selection

#### Scenario: No voice for the language
- **WHEN** the browser has no voice for the selected language, or cannot speak
- **THEN** the page says so, the other settings can be saved, and the stored voices stay

#### Scenario: Provider with its own voice
- **WHEN** the selected provider speaks itself, such as OpenAI
- **THEN** the page lists the voices of the provider as before
