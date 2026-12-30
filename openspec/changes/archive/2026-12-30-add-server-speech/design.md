# Design

## Context

See proposal.md for the motivation. In the composed mode the browser or TinyASR recognizes speech, and [`Speaker`](../../../../widget/src/speech/speaker.ts) reads the answers with a voice of the browser. [`Dialogue`](../../../../widget/src/speech/dialogue.ts) decides about turns, interruptions, and echo. It gets text through the interface in [`recognizer.ts`](../../../../widget/src/speech/recognizer.ts) and needs to know which sentence is being heard. The settings contain the recognition and `browserVoices`, a list of voices per language.

The owner's main device is a tablet with Android 8. Its browser interrupts the recognition about every 5 seconds, TinyASR needs about twice the duration of the speech on it, and it cannot run Pokka. The computer that runs homeBuddy can do both directions.

## Goals / Non-Goals

**Goals:** one way of hearing and speaking for Claude that works the same on every device, above all on the tablet; no change of products or of the database; a rollback without losing settings.

**Non-Goals:** a choice of engines, recognition or voices of the browser as a fallback, cloud speech, voice cloning, a speaking speed, a graphics card, a wake word, and any change of the OpenAI mode.

## Decisions

### 1. One container for both directions, in Python

`voicebuddy-speech` contains the published Linux wheels of sherpa-onnx (Parakeet) and Pokka, NumPy, the models, and a small HTTP server from Python's standard library. Both wheels exist for the same Python version, x86-64, and arm64, and need glibc, so the base is a slim Debian image. All downloads have a pinned version and SHA-256 and happen in the build.

The interface is internal: sound in and text out per conversation, `POST /speech` with text, language, voice, and temperature, and `GET /healthz`, which answers once both models are loaded and have worked once.

Alternatives:
- Two containers: each could be updated alone, but neither is of use without the other, and the voice mode would have two states of readiness.
- Inside `voicebuddy-app`: speech would compete with the server and Claude Code for one memory limit, and a crash would end all conversations.

### 2. Limits: 1.5 GiB and six threads

Parakeet needs about 870 MiB and Pokka about 210 MiB. The service recognizes and speaks for two conversations at once with four threads for each engine; the container is limited to six of the twelve logical cores, so the computer stays usable. With these limits a phrase of 5 s is recognized within 1.5 s and the first sound comes within 0.5 s, also when two of these tasks run at once (see Measurements). The health check has a start period of 60 s, because loading takes up to half a minute.

### 3. Sound travels as short requests

The widget keeps one recording open in an `AudioWorklet`, converts to 16 kHz, and sends a numbered piece of about 150 ms with each `POST …/audio`. The answer carries the text recognized since the last piece, the number of the last piece that was examined, and whether a phrase is open (decision 4). One request is open at a time; what gathers meanwhile goes into the next one. A piece holds at most 8,000 bytes, because a product's nginx keeps a body in memory only up to 8 KiB; the widget's blocks of 40 ms make that 7,680 bytes, or 0.24 s of sound. After a delay the widget therefore catches up with several such pieces in a row, and a network that needs more than 0.24 s for a request and its answer cannot keep up.

This is 32 kB and about seven requests per second. The products' proxies pass them on unchanged, and the limit at the edge is 100 requests per second for each address.

Alternatives:
- WebSocket: fewer requests, but every product's proxy would need new headers.
- One long request: browsers support streaming uploads only over HTTP/2 and not all of them, and the proxies collect request bodies.

The widget does not raise the level itself, because the service needs the true one to tell a person from the loudspeaker (decision 4). The service raises each phrase before it recognizes it, up to 25 times. The browser's echo cancellation stays off: it does not keep the assistant from hearing itself, and it changes the level unpredictably. Noise suppression and automatic gain stay on.

### 4. The service finds the phrases

Parakeet recognizes whole phrases. The service therefore detects speech, keeps some sound from before it, and ends a phrase after a pause. Speech is detected by the level of the sound, and a phrase ends after a pause. The values are constants, not settings:

| Constant | Value |
|---|---|
| Frame | 40 ms |
| Sound counts as speech | above 3 times the noise floor, at least 0.0006 (full scale is 1) |
| Phrase begins | 3 such frames in a row; 0.8 s before them are kept |
| Phrase ends | after a pause of 1 s, nearby 0.8 s, or after 30 s |
| Provisional text | every 0.7 s, nearby 0.4 s, from the last 8 s |
| Nearby voice | 2 frames above 4 times the level of the phrase and above 0.008, after at least 0.5 s of it; the last 0.32 s move to the new phrase |
| Parts of a long phrase | from 8 s on in a gap of 0.12 s, at the latest after 12 s where the last 2 s were quietest |
| Loudspeaker around a nearby voice | silent, except within 0.12 s of it |
| Level of a phrase | 80th percentile of its frames; raised to 0.08, by 0.5 to 25 times |

A shorter pause answers earlier but cuts sentences in two. A model for detecting speech, such as Silero VAD, is not used: it would also take the loudspeaker for speech, so the level is needed in any case.

The text comes 1.4 to 2.5 s after the last sound, which is too late for everything that waits for silence. The service therefore also reports that a phrase is open: from the moment it detects speech until the final text is delivered or the phrase is dropped as noise. The report needs no recognition, so it is not left out when the service is busy. The widget lets no countdown for silence end while a phrase is open. The report alone never interrupts the assistant and never becomes a turn, because noise and the loudspeaker can cause it too.

While the user speaks, the beginning is recognized again and again. This provisional text only serves interruptions. It costs up to 0.5 s of work each time and is left out when the service is busy.

A person near the tablet is 5 to 10 times louder than its loudspeaker in the microphone. When the level suddenly rises to more than four times that of the running phrase, the service ends this phrase and starts another one, marked as spoken nearby, in which the quieter loudspeaker counts as silence. Without this, a short "Стоп" disappears in the assistant's sentence.

The time for a text grows with the length of the phrase, and an answer that the microphone hears is one long phrase: 27 s of it took 4.8 to 6.3 s, longer than the widget waits. A long phrase is therefore recognized in parts while it goes on, and its parts are delivered as one text.

In the phrase of a nearby voice, the loudspeaker between and after the words is silenced before the recognition. Otherwise the few tenths of a second of a "Стоп" get lost among the assistant's words. The phrase that follows a nearby voice at once and is less than a quarter as loud is marked as an echo. After a "Стоп" it holds only the last syllables of the answer, for which the recognition invents words such as "Продолжение следует", so the dialogue ignores it.

Parakeet finds the language itself and cannot be told one. The language of the settings still decides about the voice, the stop words, and the instructions for Claude. It may write a lone "Стоп" as "Stop", so the stop words of all supported languages count in every conversation.

### 5. The dialogue rules stay in the widget

A new recognizer implements the existing interface and delivers provisional and final results. The interface gets one more event, that a phrase is open or closed, and a way to wait until all sound recorded so far has been examined. `Dialogue` keeps its rules for turns and noise. The rule that recognizes the assistant's own words changes, because recognition garbles some of these words ("стамодей" for "стоматолога"), and the present rule takes them for the user's:
- A word counts as the assistant's if it resembles a word of its last sentences: the same first four letters, or at most 40 % of the letters different, for words of at least four letters. Numbers and words of one or two letters decide nothing, and neither does the last word of an unfinished phrase.
- An interruption needs a stop word, or two other words with at most two of the assistant's words between them.
- In a phrase spoken nearby, a word that resembles a stop word counts as one ("Scope" for "Стоп"). Words of the assistant after a stop word are dropped, so that they do not become a turn.

A final phrase already contains the pause, so the dialogue does not wait a second time. The recognizers of the browser and TinyASR, their worker, the files in `asr/`, and their endpoint are deleted.

### 6. Speech is requested sentence by sentence through `voicebuddy-app`

The widget splits the answer as today and requests one sentence, and the next while the first is heard. `voicebuddy-app` checks token, conversation, and length, adds language, voice, and temperature, and passes the stream on without collecting it. A closed request closes the one to the service, and the engine is free within 0.1 s.

The sound is 16-bit PCM at 24 kHz, 48 kB per second, played piece by piece in an `AudioContext` that the button press creates. A sentence counts as spoken from its first audible piece to the end of its last one, including the output delay that the browser reports.

### 7. Settings: a voice per language and one temperature

New fields: `pokkaVoices`, one voice per language, and `speechTemperature`, from 0 to 1.5, default 0.3. Defaults for the voices: `en-us-f`, `ru-f`, `uk`, `de`, `fr`. Only English and Russian have a second one (`en-us-m`, `ru`), so the page shows a list only there. `voicebuddy-app` remembers the values when a conversation opens.

The model of Claude, its token, and the general settings (language, silence, duration, costs) stay as they are.

The database does not change, because the settings are one JSON text. `composed.recognition` and `browserVoices` are no longer read, but written back as stored, because the previous release needs them. It drops the new fields when it saves.

### 8. Readiness and failures

An error of an engine or of the service fails the sentence or the conversation it worked on, never the thread that did the work; the log names its type only. This includes the panics of Pokka, which is written in Rust: in Python they are no `Exception`. `GET /healthz` answers 503 when no thread is left for one of the two directions.

`voicebuddy-app` asks for the health of the service when a configuration or the settings are requested, with a timeout of one second and an answer kept for five. It does not depend on the service in Compose, so the OpenAI mode works without it.

New codes in the fixed list: `speech-unavailable`, `speech-failed`, `speech-slow`. Codes of the removed recognizers are deleted.

### 9. A new agreement

The audio has a new recipient, the homeBuddy computer. Every device therefore shows the notice once more before the first conversation with Claude.

### 10. The sample

`POST /api/settings/speech-sample` takes voice, language, and temperature as shown on the page and speaks a text that the server sets. It needs a sign-in and no conversation, and runs once at a time per account.

## Risks / Trade-offs

- [Without echo cancellation the tablet hears the assistant, so it may interrupt itself, or the user cannot interrupt it] → The rules of decisions 4 and 5, which worked on the tablet. A lone "Стоп" can need a second try; the button always ends the conversation.
- [No fallback: a stopped service or a sleeping computer means no voice with Claude] → Accepted by the owner. The element names the reason, and the OpenAI mode works.
- [Parakeet writes in another language or adds a word at the end] → Rare: 3 of 25 recorded sentences and none of the owner's 20 commands. Deleting needs a confirmation on the screen anyway.
- [Two commands with a short pause become one turn] → Claude can carry out both.
- [About 1.1 GiB more memory and an image of about 1 GB; drive C: of the host has 6.5 GB left] → Free space is checked before each build, and nothing is deleted without the owner.
- [Four tasks at once are slower] → Two at once stay within the limits. If two users speak in the same moment in which both also hear answers, a text took up to 2.6 s and a first sound up to 0.7 s; there was still no gap, because speech stayed faster than real time.
- [Weak Wi-Fi at the tablet] → 32 kB per second up and 48 kB down; checked in task 5.3.
- [No cap on open conversations per account, so one account could take all of the service's places] → Accepted limit by the owner: everybody in the household is trusted.
- [Sound in memory could reach a disk by swapping or by a core dump] → Both containers that hold it get `memswap_limit` equal to `mem_limit` and a core limit of 1. On this host the kernel cannot limit swap (`docker info`: `No swap limit support`), so sound can still be swapped out; `docs/server-speech.md` says what prevents it. The owner accepted this on 2026-12-30: the swap file stays on the same computer, and turning swap off would let WSL kill containers when memory runs short. A limit of 0 is not enough: the kernel of WSL pipes dumps to a program and writes them to the Windows disk all the same, which a test showed on 2026-12-30; with 1 it writes none. The speech service also makes itself not dumpable.
- [Anyone at home could listen to audio on the way] → It travels over the same HTTPS connection as everything else.
- [Russian yes/no questions mostly sound like statements] → Accepted by the owner on 2026-12-30.
- [Pokka and this release of Parakeet are young] → Pinned and checked files in our image.
- [Python is a new language in this repository] → One small service without a framework, with its own lint and tests in CI.
- [The processor needs certain instructions (AVX2 on x86)] → The host has them; the documentation names the requirement.

## Migration Plan

Release both images with one version, then update voiceBuddy's checkout and `VOICEBUDDY_VERSION` together. An installation in the composed mode hears and speaks with the new service from the next conversation, after a new agreement on each device. Files of TinyASR on a device are removed by the widget.

Rollback: check out the previous release of voiceBuddy as well as setting its version. It finds the former recognition and voices of the browsers.

## Measurements

Taken on 2026-12-29 and 2026-12-30 on the homeBuddy computer (Ryzen 5 2600X) and the main tablet (SM-T230NZ, Android 8, Brave). They support the limits and constants above.

| What | Result |
|---|---|
| 20 Russian commands of the owner, spoken to the tablet | every date and time right; text ready 1.4 to 2.5 s after the last sound, 1 s of which is the pause |
| 25 recorded sentences, Russian and German | every Russian time right; one text in Ukrainian, two with a wrong last word |
| Tablet microphone, open for 162 s | no interruption, no tones; a piece takes 28 ms there and back over USB |
| Pokka on the tablet's loudspeaker | first sound 0.36 s after the tap plus 0.17 s output delay, no gap in 15 s |
| Assistant speaking, nobody else (tolerant echo rule) | 5 of 5 answers spoken to the end |
| Owner interrupting | stopped in 4 of 4 answers; both commands complete; "Стоп" once needed a second try |
| Cancelled speech | engine free after at most 77 ms |

Both engines in one Linux container with the limits of decision 2, beside the running homeBuddy stack:

| Work at the same time | Recognition of a phrase | First sound |
|---|---|---|
| one task | at most 1.39 s | 0.10 to 0.24 s |
| one hears, one speaks | at most 1.39 s | 0.18 to 0.20 s |
| two hear | at most 1.23 s | |
| two speak | | 0.12 to 0.29 s |
| two hear and two speak without a pause | at most 2.60 s | 0.29 to 0.71 s |

The memory peaked at 1359 MiB, and the service was ready after 26 s with the models on a mounted Windows drive.

### Checks of the implementation

Taken on 2026-12-30 on the homeBuddy computer in the local stack, through Traefik and calendarBuddy's page in Chrome. The microphone was simulated: recorded sentences, a little noise, and the loudspeaker at 6 % of its level. Claude was replaced by a stand-in, because no token was configured.

| What | Result |
|---|---|
| All seven voices, each recognized again at normal and at 2 % level | understood in all five languages; first sound 0.10 to 0.25 s, text 1.3 to 1.9 s after the last sound |
| Ready after the start, memory | 11 s; 0.8 to 1.1 GiB |
| Phrases of 15 and 27 s, recognized in parts | text 2.1 and 1.8 s after the last sound |
| A piece of sound there and back | median 50 ms, 95 % within 110 ms |
| Answer of six sentences with its echo in the microphone | spoken to the end, no turn, no gap over 30 ms between its 70 pieces |
| Two browsers at once, one of them interrupting | both understood, words not mixed |
| "Стоп" and "Stopp" of 0.3 s over the loudspeaker | recognized in 11 of 12 cases, in 3 of 12 without silencing the loudspeaker; commands in 12 of 12 with both |
| "Стоп" in the page, at different moments of the answer | stopped the assistant each time and became no turn |
| Service stopped before and during a conversation | the message names the reason, the microphone is released, no session or an ended one; works again after the start |
| 20 s without a word, then a command; 30 s of silence at the end | command complete; ended for silence |
| Settings page at 360 and 1440 px, by keyboard | usable, nothing cut off; the sample plays and stops |
| Words of the conversations in logs, metrics, database, and files of the containers | none |

With a game and the image builds of other work on the same computer (processor at 70 to 100 %), the first sound took up to 1.6 s and a phrase two to three times as long; some conversations ended with the message that the computer is too slow.

The 2 % of the first row was a share of each voice's own level. The Ukrainian voice speaks several times quieter than the others (a level of 0.016 on the CI runner, against 0.08 to 0.10), so its quiet run lay below the least level that counts as speech (decision 4), and it failed in the first CI run of the image. `check.py` now brings every voice to the same level first, so that its quiet run is 2 % of the usual level of 0.08 for all of them.

**Open: Traefik collects the answers.** Its middleware `body-1m` (`buffering`) passes a response on only when it is complete. The first sound of a sample of 6 s came after 2.0 to 2.4 s through the edge and after 0.36 to 0.6 s directly; with a copy of the rules without this middleware it came after 0.30 to 0.49 s. The results above were taken with that copy. The rules belong to the root repository, whose change `add-server-speech` exempts the routes that carry sound; its pull request follows this repository's.

### The owner's test

On 2026-12-30 the owner tested on the tablet over Wi-Fi with the real Claude, was given the list of tasks 5.2 and 5.3, reported that everything works, and asked to merge.

voiceBuddy's session records show one conversation (model `claude-haiku-5-5`, 134 s, 17 usage events, ended by silence), and the logs of `voicebuddy-app` and `voicebuddy-speech` show no errors. They therefore do not show the German commands or the run on the computer. These rest on the owner's word and on the earlier measurements with recorded sentences above. Tasks 5.2 and 5.3 are marked as done on that basis. The pause of decision 4 was not changed.

### Review of the implementation

An independent review on 2026-12-30 found that a voice nearby that rose a few frames after a long phrase was divided left a part without sound. The worker that recognized it died, and after two such events nothing was recognized until a restart, while the health check stayed green. The frames that move to the nearby phrase now no longer count for the part, a phrase without sound gives an empty text, and decision 8 keeps the workers alive.
