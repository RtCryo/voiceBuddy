# settings-service Specification

## Purpose
Defines the settings web service at the voice host, its API, sign-in, and key protection.

## Requirements

### Requirement: Signed-in users manage all settings
The web service SHALL let any signed-in homeBuddy account read and change: voice control on or off, mode, model and voice of the all-in-one mode, recognition, assistant, and model of the composed mode, preferred browser voices per language, language, silence timeout (default 30 seconds), maximum duration (default 10 minutes), daily limit (default 1.00 USD), limit time zone (default `Europe/Berlin`), prices per model, and which registered products may be used. It SHALL sign in through `/api/auth/`, forwarded to authBuddy with the client address. `/api/settings` and `/api/usage` SHALL require the audience `voicebuddy`.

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

#### Scenario: Settings from before the modes
- **WHEN** stored settings name a provider but no mode
- **THEN** OpenAI is read as the all-in-one mode and Claude as the composed mode with the browser's recognition, with the stored model, and keys and prices stay

#### Scenario: Page from before the update
- **WHEN** a page that was opened before the update saves settings without a mode
- **THEN** the response asks to reload the page and nothing changes

#### Scenario: Language that the recognition lacks
- **WHEN** the composed mode with TinyASR is saved with a fixed language that TinyASR does not offer
- **THEN** the response names the language field and nothing changes

#### Scenario: Return to the previous release
- **WHEN** the previous release reads settings saved by this one
- **THEN** it uses the provider, model, and voice of the mode that was active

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
For the selected provider the page SHALL say what it signs in with and how to get it. For Claude it SHALL say that the subscription is for the owner's personal use. For the composed mode it SHALL also say that the voice depends on each device's browser, that the page lists the voices of the browser it is open in, and that an automatic language means the browser's language. For the browser's recognition it SHALL say that it depends on each device's browser, which may send audio to its manufacturer. For TinyASR it SHALL say that audio stays on the device, how much each device loads before its first conversation, which languages it knows, and that slow devices may not be able to use it.

#### Scenario: Claude selected
- **WHEN** a user selects the composed mode with Claude in the settings
- **THEN** the page names `claude setup-token` as the source of the token and shows the notes on speech before the settings are saved

#### Scenario: Keys of several providers
- **WHEN** a user changes from the all-in-one to the composed mode, saves a Claude token, and changes back
- **THEN** both keys are still stored, and each conversation uses the key of the provider of the mode selected at its start

#### Scenario: TinyASR selected
- **WHEN** a user selects TinyASR as the recognition
- **THEN** its notes are shown before the settings are saved

### Requirement: The browser's voices are chosen on the page
For the composed mode, the page SHALL list the voices of the browser that shows it for the selected language, with an automatic choice as the default. It SHALL separate voices on the device from online voices, SHALL name the voice that the automatic choice stands for, and SHALL say for an online voice that the text of the answers may be sent to its maker. It SHALL play a sample in the selected voice that contains no personal data. A saved choice SHALL apply from the next conversation in every product, on every device that offers the voice. It SHALL NOT remove preferred voices that the current browser does not offer.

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
- **WHEN** the all-in-one mode is selected
- **THEN** the page lists the voices of the provider as before

### Requirement: The page offers the two modes
The page SHALL let the user choose between "All in one (OpenAI)" and "Composed". It SHALL show only the settings of the chosen mode: model and voice for the first; speech recognition, assistant with its model, and spoken answer for the second, in the order of a conversation. It SHALL keep the choices of the other mode, also when they were changed before saving. The key and its test SHALL stand below the model and be those of the provider selected there, also before the selection is saved; saving the key SHALL NOT discard unsaved choices. The prices SHALL be those of the saved mode.

#### Scenario: Change the mode
- **WHEN** a user selects "Composed"
- **THEN** the page shows the three steps with their last saved choices in place of OpenAI's model and voice, and nothing is saved yet

#### Scenario: Key missing for the mode
- **WHEN** a user selects a mode whose provider has no stored key
- **THEN** the field for its key or token appears below the model, and it can be saved and tested before the mode is saved

### Requirement: The page is divided into sections
The page SHALL offer four sections in its main navigation: Voice model (voice control on or off, mode, its steps, and the key), Conversation (language, silence timeout, maximum duration), Products, and Costs (spending, daily limit and its time zone, prices). Each form SHALL have its own Save button. The navigation SHALL show at Voice model whether a conversation could start with the saved settings.

#### Scenario: Not set up
- **WHEN** voice control is off or the saved mode has no key
- **THEN** Voice model is marked as not ready, in a way that does not rely on color alone for assistive technology

#### Scenario: Former usage address
- **WHEN** a user opens the address of the former usage view
- **THEN** the Costs section is shown
