# settings-service Specification

## Purpose
Defines the settings web service at the voice host, its API, sign-in, and key protection.

## Requirements

### Requirement: Signed-in users manage all settings
The web service SHALL let any signed-in homeBuddy account read and change: voice control on or off, provider, model, voice, language, silence timeout (default 30 seconds), maximum duration (default 10 minutes), daily limit (default 1.00 USD), limit time zone (default `Europe/Berlin`), prices per model, and which registered products may be used. It SHALL sign in through `/api/auth/`, forwarded to authBuddy with the client address. `/api/settings` and `/api/usage` SHALL require the audience `voicebuddy`.

#### Scenario: Without a sign-in
- **WHEN** a client without a valid token calls any settings or usage API
- **THEN** it receives 401 and no data

#### Scenario: Invalid value
- **WHEN** a negative limit or unknown time zone is saved
- **THEN** the response names the field and nothing changes

#### Scenario: Lost update
- **WHEN** two users save settings from the same earlier version
- **THEN** the second save receives 409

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
