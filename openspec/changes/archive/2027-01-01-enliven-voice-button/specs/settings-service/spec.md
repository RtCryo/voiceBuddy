# Spec Delta

## MODIFIED Requirements

### Requirement: The page offers the two modes
The page SHALL let the user choose between "OpenAI" and "Claude". Voice model SHALL show the model of the chosen mode, and Conversation the settings of the saved mode: the voice for the first; the voice, the temperature, and the speed for the second. It SHALL keep the choices of the other mode, also when they were changed before saving. The key and its test SHALL stand below the model and be those of the provider selected there, also before the selection is saved; saving the key SHALL NOT discard unsaved choices. A saved key SHALL be shown by its last characters with controls to test, replace, and remove it, and its field only while a key is missing or being replaced. The prices SHALL be those of the saved mode.

#### Scenario: Change the mode
- **WHEN** a user selects "Claude"
- **THEN** the page shows its model with the last saved choice and its token in place of those of OpenAI, and nothing is saved yet

#### Scenario: Key missing for the mode
- **WHEN** a user selects a mode whose provider has no stored key
- **THEN** the field for its key or token appears below the model, and it can be saved and tested before the mode is saved

#### Scenario: Replace a key
- **WHEN** a user chooses to replace a saved key and cancels
- **THEN** the saved key is shown as before and still in use

### Requirement: The page is divided into sections
The page SHALL offer four sections in its main navigation: Voice model (voice control on or off, mode, model, and the key), Conversation (language, voice, temperature, speed, silence timeout, maximum duration), Products, and Costs (spending, daily limit and its time zone, prices). Each form SHALL have its own Save button. The navigation SHALL show at Voice model whether a conversation could start with the saved settings.

#### Scenario: Not set up
- **WHEN** voice control is off or the saved mode has no key
- **THEN** Voice model is marked as not ready, in a way that does not rely on color alone for assistive technology

#### Scenario: Former usage address
- **WHEN** a user opens the address of the former usage view
- **THEN** the Costs section is shown

### Requirement: The voice of Claude's answers is chosen on the page
When the composed mode is saved, Conversation SHALL offer the Pokka voices of `server-speech`, their temperature, and their speed, and no other choice about recognition or speech. For each language of the service exactly one voice SHALL be selected: `en-us-f` for English, `ru-f` for Russian, `uk` for Ukrainian, `de` for German, and `fr` for French until a user chooses another. The page SHALL show the choice for the fixed language, or for the browser's language when the language is automatic. Voices SHALL be named so that they can be told apart without knowing their identifiers, such as "Female" and "Male". The temperature SHALL range from 0 to 1.5 in steps of 0.1, with 0.3 as the default; the ends of its slider SHALL say that a low value sounds even and a high one livelier, but with more slips. The speed SHALL range from 0.7 to 1.5 in steps of 0.1, with 1.0, the speed of the voice itself, as the default, and the pitch SHALL stay the same. One temperature and one speed SHALL apply to all voices. Voice, temperature, and speed SHALL apply to every device from the next conversation. The page SHALL play a sample with the shown voice, temperature, and speed, with a text that voiceBuddy sets and that contains no personal data. The server SHALL reject values that are not offered and name the field. A save without these fields SHALL keep the stored values.

#### Scenario: Choose a voice
- **WHEN** a user selects "Male" for Russian and saves
- **THEN** the next conversation in Russian is spoken with it on every device, and the voices of other languages stay

#### Scenario: Nothing chosen
- **WHEN** nobody has chosen a voice
- **THEN** a conversation in Russian is spoken with `ru-f` at the temperature 0.3 and the speed 1.0

#### Scenario: Listen before saving
- **WHEN** a user selects a voice, moves the sliders, and plays the sample
- **THEN** it is spoken with the shown voice, temperature, and speed, and nothing is saved

#### Scenario: Language with one voice
- **WHEN** the language is German
- **THEN** the page names its voice without a list to choose from and says that it is the only one, and the temperature, the speed, and the sample can be used

#### Scenario: Invalid value
- **WHEN** a request contains a voice that is not offered for its language, or a temperature that is no number, below 0, or above 1.5, or a speed that is no number, below 0.7, or above 1.5
- **THEN** it is rejected with an error for this field, and nothing is saved

#### Scenario: Speech service not available
- **WHEN** the speech service does not answer
- **THEN** the page says so, the sample is not played, and all settings can be saved

#### Scenario: OpenAI selected
- **WHEN** the all-in-one mode is saved
- **THEN** Conversation shows OpenAI's voices as before and neither temperature nor speed

#### Scenario: Stored without a speed
- **WHEN** the settings were saved by a version without the speed
- **THEN** the speed is 1.0 and nothing has to be done

### Requirement: The page explains what a mode needs
For the selected provider the page SHALL say what it signs in with and how to get it. For Claude it SHALL say that the subscription is for the owner's personal use. For the composed mode it SHALL also say that speech stays on the homeBuddy computer and only text goes to Claude. Where the language is automatic, it SHALL say that this means the browser's language and which one that is, and for a language homeBuddy does not know it SHALL say so.

#### Scenario: Claude selected
- **WHEN** a user selects the composed mode with Claude in the settings
- **THEN** the page names `claude setup-token` as the source of the token and says where speech and text go before the settings are saved

#### Scenario: Keys of several providers
- **WHEN** a user changes from the all-in-one to the composed mode, saves a Claude token, and changes back
- **THEN** both keys are still stored, and each conversation uses the key of the provider of the mode selected at its start
