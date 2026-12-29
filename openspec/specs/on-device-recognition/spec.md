# on-device-recognition Specification

## Purpose
Defines how the widget recognizes speech on the user's device with TinyASR, so that no audio leaves it: loading the model, languages, and failures.

## Requirements

### Requirement: Speech is recognized on the device
When TinyASR is selected, the widget SHALL turn speech into text inside the browser. It SHALL NOT send audio or put it into any storage, and SHALL discard it once it is recognized or the conversation ends. Recognition SHALL NOT block the product's page. Ending the conversation SHALL release the microphone and stop the recognition.

#### Scenario: No audio request
- **WHEN** a user speaks in a conversation with TinyASR
- **THEN** the page sends the recognized text to voiceBuddy and no request contains audio

#### Scenario: No connection to the speech service
- **WHEN** the browser's own speech service cannot be reached
- **THEN** recognition with TinyASR works unchanged

#### Scenario: End of the conversation
- **WHEN** the conversation ends for any reason
- **THEN** the browser no longer shows the microphone as in use and no recognition continues

### Requirement: The model comes from voiceBuddy and is loaded once
voiceBuddy SHALL serve the engine and the models under `/voice/`, from one pinned version whose files were checked when the image was built, together with their licenses. Neither the browser nor voiceBuddy SHALL load them from another host at run time. The widget SHALL load only what the language needs, only after the user agreed to the notice and before it requests the microphone and a session, and SHALL show the progress. It SHALL keep the files on the device for later conversations in the same product and remove those of other versions. Serving them SHALL NOT require a change or more memory in a product's proxy.

#### Scenario: First conversation
- **WHEN** a user starts the first conversation with TinyASR on a device
- **THEN** the status line shows the progress, and the microphone is requested when loading is complete

#### Scenario: Later conversation
- **WHEN** the files of the current version are on the device
- **THEN** the conversation starts without loading them again

#### Scenario: Cancelled loading
- **WHEN** the user presses the button again while loading
- **THEN** loading stops, and neither the microphone nor a session is requested

#### Scenario: Updated model
- **WHEN** a new voiceBuddy version contains another version of the files
- **THEN** the next conversation loads it and removes the old files

#### Scenario: Loading fails
- **WHEN** a file cannot be loaded or is damaged
- **THEN** the status line says that speech recognition could not be loaded, a damaged file is not kept, and neither the microphone nor a session is requested

### Requirement: Supported languages are known
TinyASR SHALL be offered for English, Russian, Ukrainian, German, and French. One conversation SHALL recognize one language: the one fixed in the settings, or that of the browser.

#### Scenario: German browser
- **WHEN** the language is automatic and the browser's language is German
- **THEN** German is recognized and answered

#### Scenario: Browser in another language
- **WHEN** the language is automatic and TinyASR does not offer the browser's language
- **THEN** the status line says so and points to the settings, and nothing is loaded and no microphone is requested

### Requirement: Slow devices are told so
When recognition falls more than 5 seconds behind the speech, the widget SHALL end the conversation and say that this device is too slow for recognition on the device. Completed actions SHALL remain.

#### Scenario: Device too slow
- **WHEN** recognition is more than 5 seconds behind
- **THEN** the conversation ends with this message, the microphone is released, and the log names the code `recognition-slow` without any words of the user
