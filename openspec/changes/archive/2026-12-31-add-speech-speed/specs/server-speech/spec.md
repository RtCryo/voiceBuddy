## ADDED Requirements

### Requirement: The answers are spoken at the chosen speed
The speech service SHALL speak at a speed from 0.7 to 1.5 times that of the voice, as the request asks, and SHALL keep the pitch. At 1.0, and when a request names no speed, it SHALL pass on the sound of the engine unchanged. It SHALL change the speed while the sound is made, without audible seams and without waiting for the end of the sentence. A speed outside the range SHALL be rejected. voiceBuddy SHALL request every sentence of a conversation with the speed that the settings had when it was opened.

#### Scenario: Faster voice
- **WHEN** a sentence is requested at the speed 1.5
- **THEN** its sound lasts two thirds as long, at the same pitch

#### Scenario: Own speed
- **WHEN** a sentence is requested at the speed 1.0
- **THEN** the sound of the engine arrives unchanged

#### Scenario: Sound while the sentence is made
- **WHEN** a sentence is requested at another speed than 1.0
- **THEN** sound arrives before the whole sentence is ready

#### Scenario: Speed changed during a conversation
- **WHEN** a user saves another speed while a conversation is running
- **THEN** this conversation keeps its speed, and the next one uses the new one
