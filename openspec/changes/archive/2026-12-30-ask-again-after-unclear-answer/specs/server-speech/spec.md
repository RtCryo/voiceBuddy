## ADDED Requirements

### Requirement: A phrase is recognized as it was spoken, and told also without words
The speech service SHALL give the recognition no more than 0.32 s before the first and after the last audible sound of a phrase. A finished phrase of which at least 0.24 s are audible and that yields no word SHALL be told with an empty final text, in the same way and order as a text. A shorter one without words SHALL NOT be told.

#### Scenario: Short word in silence
- **WHEN** a single short word is spoken after a pause
- **THEN** the recognition gets the word with at most 0.32 s of silence on each side

#### Scenario: Speech without words
- **WHEN** a phrase of half a second yields no word
- **THEN** the widget gets an empty final text with the phrase's marks

#### Scenario: Click
- **WHEN** a sound of 0.16 s yields no word
- **THEN** no text is told
