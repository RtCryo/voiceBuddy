# server-speech Specification

## Purpose
Defines how the homeBuddy host hears and speaks for the composed mode, so that every device works the same: the speech service with Parakeet and Pokka, its interface to the widget, interruption, limits, and failures.

## Requirements

### Requirement: One service recognizes and speaks
voiceBuddy SHALL provide a speech service that turns speech into text with Parakeet and sentences into speech with Pokka, on the processor of the host and without a connection to the internet. It SHALL support English, Russian, Ukrainian, German, and French. The models, the voices, and the engines SHALL be part of the image, from pinned versions whose files were checked when it was built, together with their licenses and attributions. It SHALL keep audio and text only in memory and only as long as it works on them, and SHALL NOT store or log them.

#### Scenario: Without internet
- **WHEN** the host has no internet connection
- **THEN** speech is recognized and sentences are spoken

#### Scenario: File with a wrong checksum
- **WHEN** a downloaded file does not match its pinned checksum
- **THEN** the image is not built

#### Scenario: Search after a conversation
- **WHEN** an operator searches the logs and file systems of the containers for the words of a conversation or for sound
- **THEN** nothing is found

### Requirement: The microphone stays open during a conversation
From the start to the end of a conversation in the composed mode the widget SHALL keep one recording open and send its sound to voiceBuddy in short pieces, in order, as 16-bit mono sound at 16 kHz. It SHALL NOT restart the recording because nobody speaks. The speech service SHALL also recognize speech from a quiet microphone. No sound SHALL be sent before the user agreed to the notice or after the conversation ended.

#### Scenario: Silence
- **WHEN** nobody speaks for 15 seconds during a conversation
- **THEN** the microphone is not interrupted, the device plays no tones, and the next words are recognized from their beginning

#### Scenario: Quiet microphone
- **WHEN** a user speaks at a normal distance to a tablet with a quiet microphone
- **THEN** the speech is recognized

#### Scenario: End of the conversation
- **WHEN** the conversation ends for any reason
- **THEN** the browser no longer shows the microphone as in use, no further sound is sent, and what the speech service still holds of it is discarded

### Requirement: Speech becomes text during a conversation
The endpoint for sound under `/voice/api/sessions/{id}/` SHALL accept pieces only with the token of the account that opened the conversation, for an open conversation in the composed mode, and only up to a fixed size and rate. The service SHALL find where a phrase begins and ends, deliver its beginning as provisional text while the user speaks, and deliver the complete phrase as final text after a pause. Provisional text SHALL only serve to notice an interruption and to show that the user is heard; only final text SHALL become a turn. Noise without speech SHALL NOT become text.

The service SHALL report that a phrase is open within half a second after speech begins, also when it is too busy for provisional text, and SHALL report it until the final text is delivered or the phrase is dropped as noise. While a phrase is open, the widget SHALL NOT end the conversation for silence. This report alone SHALL NOT interrupt the assistant and SHALL NOT become a turn. The widget SHALL be able to tell up to which piece the sound has been examined.

#### Scenario: Speaking at the end of the silence timeout
- **WHEN** the user begins to speak just before the silence timeout ends, and the text is ready only after it
- **THEN** the conversation goes on, and the words become a turn

#### Scenario: Noise opens a phrase
- **WHEN** a noise is taken for speech at first and then dropped
- **THEN** the phrase is reported as closed, no turn is sent, and the silence timeout starts again

#### Scenario: Times in words
- **WHEN** a user says "запиши Мишу на футбол в среду с пяти до половины седьмого"
- **THEN** the turn contains these times and no others

#### Scenario: Foreign or ended conversation
- **WHEN** sound arrives for a conversation of another account or one that has ended
- **THEN** the response is 404, and the speech service does not get it

#### Scenario: Piece too large
- **WHEN** a piece is larger than allowed or not 16-bit sound
- **THEN** it is rejected, and the speech service does not get it

#### Scenario: Sound missing
- **WHEN** a piece is lost or arrives late because of a weak network
- **THEN** the pieces are used in their order, none is used twice, and the conversation goes on

### Requirement: The widget gets speech only for its own conversation
`POST /voice/api/sessions/{id}/speech` SHALL take one sentence of at most 1000 characters and answer with a stream of 16-bit mono sound at 24 kHz that neither voiceBuddy nor a product's proxy holds back or caches. It SHALL require the token of the account that opened the conversation and an open conversation in the composed mode. It SHALL accept at most two requests of one conversation at the same time. The sentence SHALL be spoken in the language of the conversation, with the voice and the temperature that the settings had when it was opened. Neither recognition nor speech SHALL count towards the spending limit.

#### Scenario: Sentence of an answer
- **WHEN** the widget requests a sentence in an open conversation
- **THEN** sound arrives before the whole sentence is ready

#### Scenario: Settings changed during a conversation
- **WHEN** a user saves another voice or temperature while a conversation is running
- **THEN** this conversation keeps its values, and the next one uses the new ones without a restart of a container

#### Scenario: Foreign or ended conversation
- **WHEN** the request names a conversation of another account or one that has ended
- **THEN** it receives 404 and no sound

#### Scenario: Invalid request
- **WHEN** the text is empty or too long
- **THEN** the response is 400 and the speech service gets no request

### Requirement: Answers sound without gaps and stop at once
The widget SHALL request the next sentence while the current one is heard, and play the sentences in order. When the user interrupts the assistant or the conversation ends, the sound SHALL stop at once and the open requests SHALL be cancelled, and voiceBuddy and the speech service SHALL stop working on them. The next answer SHALL NOT wait for speech that is no longer wanted.

#### Scenario: Long answer
- **WHEN** the assistant answers with several sentences
- **THEN** the first is heard while later ones are still being worded or prepared

#### Scenario: Interruption
- **WHEN** the user interrupts a long answer
- **THEN** the sound stops, the speech service is free again within one second, and the next answer starts as fast as any other

#### Scenario: Page closed
- **WHEN** the page is closed while an answer is spoken
- **THEN** the speech service stops working on the answer and forgets the conversation

### Requirement: Two conversations work at the same time
The speech service SHALL recognize and speak for two conversations at the same time and let further work wait in order. The work of a cancelled request SHALL NOT delay a waiting one.

#### Scenario: Computer and tablet
- **WHEN** two users talk at the same time on two devices
- **THEN** both are recognized without mixing their words, and both hear their answers without gaps

### Requirement: A failing speech service is told, not replaced
Before the microphone and a session, the widget SHALL check that the speech service is ready. When it is not ready, fails, or lets the user wait more than 5 seconds for a text or a sentence, the widget SHALL refuse or end the conversation with a message that names the reason. It SHALL NOT continue with the recognition or a voice of the browser. Completed actions SHALL remain. The log SHALL contain a code for the reason without any words of the conversation.

#### Scenario: Error while recognizing or speaking
- **WHEN** an engine or the service fails unexpectedly on the sound or the sentence of one conversation
- **THEN** only this conversation or sentence fails, the service goes on for others, and the log names at most the type of the error

#### Scenario: Nothing left to work
- **WHEN** the service can no longer recognize or can no longer speak
- **THEN** it does not report that it is ready

#### Scenario: Service not ready
- **WHEN** a user presses the button and the speech service does not answer
- **THEN** the status line says that speech is not available at the moment, and neither the microphone nor a session is requested

#### Scenario: Service stops during a conversation
- **WHEN** the speech service stops while a conversation is running
- **THEN** the conversation ends with a message, the microphone is released, and completed actions remain

#### Scenario: Host too busy
- **WHEN** a finished phrase is not recognized, or a sentence is not heard, within 5 seconds and nothing else is being spoken
- **THEN** the conversation ends with the message that the homeBuddy computer is too slow at the moment

#### Scenario: OpenAI selected
- **WHEN** the speech service is not available and the all-in-one mode is selected
- **THEN** the conversation works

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
