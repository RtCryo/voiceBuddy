# Design

## Decisions

### 1. The ring measures the sound that is played

An `AnalyserNode` measures Claude's spoken answers on their way to the loudspeaker and OpenAI's audio stream beside the audio element, which keeps playing the sound. So the ring cannot change or delay the voice. If a browser cannot measure, the conversation works without the bars. The ring is drawn at most 30 times a second, which spares an old tablet.

### 2. Waves are plain CSS

The listening state needs no sound level, only a sign of life, so the microphone is not measured.

### 3. Properties instead of variants

The product sets size, shift, direction, and colors with custom properties like the existing distances. *Alternative:* a named layout "centered" would be one more thing for the contract to version.

### 4. Conversation follows the saved mode

Voice model saves the mode, Conversation shows the voices of the saved one. Both pages keep their own Save button, as the sections do already.
