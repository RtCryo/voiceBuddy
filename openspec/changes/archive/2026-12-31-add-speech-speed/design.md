# Design

## Context

Pokka's native engine (`pokka-tts` 1.2.0) offers `temp`, `eos_threshold`, frame and step counts, a seed, and a limit of silences for `stream_with_latents`. It has no parameter for the speed or the length of speech. The sound arrives in chunks of 16-bit samples at 24 kHz, two sentences at a time.

## Decisions

### Time stretch in the speech service

WSOLA, written with NumPy in `speech/service/stretching.py`: every 15 ms of output cross over to a piece of the input taken `speed` times as far along, shifted by up to 10 ms to where it correlates best with what would have followed. The periods of the voice stay whole, so the pitch stays.

Not chosen:

- `playbackRate` or another sample rate: changes the pitch.
- `preservesPitch` of a media element: the widget plays `AudioBuffer`s, which have no such option.
- A phase vocoder: more code and a hollow sound for speech.
- librosa, pyrubberband, or SoundTouch: large or native dependencies with their own licenses for about a hundred lines.

One `Stretch` serves one sentence, across all chunks of the engine. It keeps the input it still needs, so the result does not depend on how the input is cut. It holds back at most about 50 ms of input, so the first sound leaves with the engine's first chunk.

At exactly 1.0 the service does not touch the sound at all.

### Range 0.7 to 1.5, steps of 0.1

- Below 0.7, WSOLA repeats parts of the voice so often that it sounds doubled and rough.
- Above 1.5, the skipped parts take consonants with them and speech gets hard to follow. The service must also make sound faster than it is played: at 1.5 it needs 1.5 s of the engine's sound per second.
- Steps of 0.1 are those of the temperature. Finer ones are hardly audible.

The web service accepts any number in the range, as for the temperature.

### Compatibility

- Stored settings without the field read as 1.0. A save without the field keeps the stored value. No database migration.
- `POST /speech` without `speed` means 1.0, so an older `voicebuddy-app` keeps working with the new speech service. An older speech service ignores the field.

### Widget

`speaker.ts` takes the duration of every sentence from the `AudioBuffer`s it creates from the received samples, and its timers follow from them. No change is needed. A faster voice reaches the end of buffered sound sooner; the limit of 5 seconds of silence is unchanged.

## Measurements

With `voicebuddy-speech` 3.1.1 and the new `service/` mounted, four voices (`ru-f`, `ru`, `de`, `en-us-m`) each saying the settings sample of about 6 s, at 0.7, 0.8, 1.2, and 1.5, on the homeBuddy computer while its stack was running:

- **Length:** the input divided by the speed, to the sample.
- **Pitch:** the median fundamental frequency stayed within 2.7 % of that at 1.0 (84 to 211 Hz), mostly within 1 %.
- **Recognition:** Parakeet wrote down every sentence with the same words at every speed.
- **Seams:** the largest step between two samples was never larger than in the engine's sound. The sentences end in silence, so cutting the end at the exact length is inaudible.
- **Delay:** Pokka's chunks are 80 ms. The first chunk already gives 45 to 75 ms of output; the stretch itself took at most 5 ms per chunk.
- **CPU:** 0.6 to 1.2 % of one core per second of output.
- **Engine:** 2.1 to 2.7 times real time for one sentence, so at 1.5 it makes sound 1.4 to 1.8 times as fast as it is played.

## Risks

- A sound quality judgement needs ears: the range rests on the known limits of the method and on the recognition until the owner has listened.
- On a busy computer the engine may be slower than 1.5 times real time, and a fast voice would then pause within a sentence. A lower speed avoids that.
