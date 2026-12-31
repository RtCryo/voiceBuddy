## MODIFIED Requirements

### Requirement: The page offers the two modes
The page SHALL let the user choose between "OpenAI" and "Claude". It SHALL show only the settings of the chosen mode: model and voice for the first; Claude's model, the voice, the temperature, and the speed for the second. It SHALL keep the choices of the other mode, also when they were changed before saving. The key and its test SHALL stand below the model and be those of the provider selected there, also before the selection is saved; saving the key SHALL NOT discard unsaved choices. The prices SHALL be those of the saved mode.

#### Scenario: Change the mode
- **WHEN** a user selects "Claude"
- **THEN** the page shows its model, voice, temperature, and speed with their last saved choices in place of OpenAI's model and voice, and nothing is saved yet

#### Scenario: Key missing for the mode
- **WHEN** a user selects a mode whose provider has no stored key
- **THEN** the field for its key or token appears below the model, and it can be saved and tested before the mode is saved

### Requirement: The voice of Claude's answers is chosen on the page
For the composed mode, the page SHALL offer the Pokka voices of `server-speech`, their temperature, and their speed, and no other choice about recognition or speech. For each language of the service exactly one voice SHALL be selected: `en-us-f` for English, `ru-f` for Russian, `uk` for Ukrainian, `de` for German, and `fr` for French until a user chooses another. The page SHALL show the choice for the fixed language, or for the browser's language when the language is automatic. The temperature SHALL range from 0 to 1.5 in steps of 0.1, with 0.3 as the default; the page SHALL explain that a low value sounds even and a high one livelier, but with more slips. The speed SHALL range from 0.7 to 1.5 in steps of 0.1, with 1.0, the speed of the voice itself, as the default; the page SHALL explain that the pitch stays the same. One temperature and one speed SHALL apply to all voices. Voice, temperature, and speed SHALL apply to every device from the next conversation. The page SHALL play a sample with the shown voice, temperature, and speed, with a text that voiceBuddy sets and that contains no personal data. The server SHALL reject values that are not offered and name the field. A save without these fields SHALL keep the stored values.

#### Scenario: Choose a voice
- **WHEN** a user selects `ru` for Russian and saves
- **THEN** the next conversation in Russian is spoken with it on every device, and the voices of other languages stay

#### Scenario: Nothing chosen
- **WHEN** nobody has chosen a voice
- **THEN** a conversation in Russian is spoken with `ru-f` at the temperature 0.3 and the speed 1.0

#### Scenario: Listen before saving
- **WHEN** a user selects a voice, moves the sliders, and plays the sample
- **THEN** it is spoken with the shown voice, temperature, and speed, and nothing is saved

#### Scenario: Language with one voice
- **WHEN** the language is German
- **THEN** the page names the voice `de` without a list to choose from, and the temperature, the speed, and the sample can be used

#### Scenario: Invalid value
- **WHEN** a request contains a voice that is not offered for its language, or a temperature that is no number, below 0, or above 1.5, or a speed that is no number, below 0.7, or above 1.5
- **THEN** it is rejected with an error for this field, and nothing is saved

#### Scenario: Speech service not available
- **WHEN** the speech service does not answer
- **THEN** the page says so, the sample is not played, and all settings can be saved

#### Scenario: OpenAI selected
- **WHEN** the all-in-one mode is selected
- **THEN** the page shows OpenAI's voices as before and neither temperature nor speed

#### Scenario: Stored without a speed
- **WHEN** the settings were saved by a version without the speed
- **THEN** the speed is 1.0 and nothing has to be done
