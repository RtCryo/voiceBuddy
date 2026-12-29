# Design

## Context

See proposal.md for the motivation. Today `Settings` holds one `provider`, `model`, and `voice`; a provider states `speech: 'provider' | 'browser'`. `BrowserSpeech` joins three things: the Web Speech recognition, speech synthesis, and the dialogue rules (pause, interruption, noise, echo). [`claudeConnection`](../../../../widget/src/provider/claude.ts) uses it and sends text turns.

Constraints: no audio through a container; no change to products; product pages have no COOP/COEP headers; `calendarbuddy-ui` proxies `/voice/` with 64 MiB of memory, which its temporary files share.

TinyASR facts, read from its repository at commit `c2e03f26` on 2026-12-29 and not yet measured by us: one language per recognition; input 16 kHz mono; events `partial`, `commit`, and `eou`; a single-threaded WebAssembly build of 0.9 MB; packs `en-ru-uk` (33.4 MB) and `fr-de` (32.3 MB); Silero VAD 1.9 MB; 100 to 120 MB of memory.

## Goals / Non-Goals

**Goals:** two modes in settings and code; recognition exchangeable behind one interface; rollback to the previous release without losing settings.

**Non-Goals:** cloud recognition or voices, neural voices on the device, another assistant than Claude, settings per device, language detection, switching the language within a conversation, word hints from product data, threads in WebAssembly.

## Decisions

### 1. Settings hold both modes

```ts
mode: 'realtime' | 'composed'
realtime: { provider: 'openai', model, voice }
composed: { recognition: 'browser' | 'tinyasr', assistant: 'claude', model, speech: 'browser' }
```

`browserVoices`, `language`, timeouts, and limits stay at the top level because they apply to both modes or are remembered per device. Both parts are always stored, so switching keeps the other one.

Alternative: derive the mode from the provider and add only `recognition`. Smaller, but it keeps the hidden coupling that the owner wants to replace, and forgets the other mode's model.

### 2. Takeover on read, old fields on write

The settings are one JSON document, so no migration of the schema is needed. A document without `mode` is read as `realtime` for OpenAI and as `composed` with `recognition: 'browser'` for Claude. Every save also writes the old top-level `provider`, `model`, and `voice` of the active mode. The previous release ignores the new fields and keeps working after a rollback.

`PUT` without `mode` comes from a page opened before the update. It answers 400 for the field `mode` with the text to reload the page, rather than guessing.

### 3. Three interfaces in the widget

- `Recognizer`: `start(language)`, `stop()`, and results as a growing list of `{ text, final }`, the shape the dialogue rules already use. Implementations: Web Speech and TinyASR.
- `Speaker`: `say`, `silence`, and its events. Implementation: speech synthesis with the preferred voices.
- `Dialogue`: the rules of today's `BrowserSpeech`, unchanged, on top of both.

The existing tests of the rules run against both recognizers through fakes. The first step is a pure refactoring under the existing tests.

The end of a turn stays the pause of 800 ms without new text. With TinyASR the microphone must also have been silent for 800 ms, because its text changes only about once a second (see Trial); a `Recognizer` therefore reports whether it hears sound. TinyASR's own `eou` event is not used: it also fired at a comma. So that a noisy room cannot hold a turn open for ever, a turn also ends 3 seconds after its text last changed.

The echo rule changed after the first run in the stack: answers interrupted themselves. It removed only the leading words that the answer contains, and TinyASR writes some differently ("15:15 Uhr" came back as "15 Uhr und 15 Minuten"), so the rest counted as the user's. Now words count as the user's only if more than half of the last six are not in the answer, or one is a stop word. For a recognition that lags, the echo is expected for 2.5 seconds after speaking instead of 1.2. The owner confirmed on 2026-12-29 in the local stack that answers no longer interrupt themselves.

The widget loads each file with `Range` requests of 1 MiB. In the local stack the central Traefik buffers responses on product hosts and writes larger ones to a temporary disk of 64 MiB; four whole models loading at once filled it and failed with 500.

### 4. TinyASR in a worker, one thread

An `AudioWorklet` takes the microphone at the device's rate, converts it to 16 kHz mono, and passes blocks to a dedicated worker that runs the WebAssembly module. Recognition thus never blocks the product's page. The microphone is requested with echo cancellation, noise suppression, and gain control. The `AudioContext` is created in the button press, because browsers require a user action.

Threads need COOP/COEP on every product page, which would be a change of all products and can break embedded content. The project's own figures for one thread leave a large margin on a fast computer; the trial measures ours.

A session of the engine is finished and replaced after each turn. This limits the open region that grows on slow devices (issue 72).

### 5. Files are part of the image and served under a version

A build stage downloads the engine, VAD, and the two packs from one pinned commit and checks SHA-256. The commit must be `ded454fb` or later, the one that introduced Apache 2.0. License and attributions (TinyASR, the YODAS data set, Silero VAD) are shipped beside the files.

They are served at `/voice/asr/<version>/…` without a token, like the widget, with a cache lifetime of one year. The widget keeps them in the Cache API and removes other versions. Storage is per origin, so each product loads them once.

The responses carry `X-Accel-Buffering: no`. Otherwise the product's nginx could buffer 33 MB for a slow client in a tmpfs inside its 64 MiB limit.

Alternatives: download from Hugging Face in the browser (reveals use to a third party and fails when it is down), or commit the files to Git (70 MB in every clone).

### 6. Languages

The two packs cover English, Russian, Ukrainian, German, and French. The pack follows from the language: `fr` and `de` use `fr-de`, the others `en-ru-uk`. The list is in `shared/`, so that the settings page can warn and the server can refuse a fixed language that TinyASR lacks. With an automatic language only the device knows it, so the widget reports it there. Another pack is one more entry and one more file.

### 7. Order at the start of a conversation

Press, configuration, check of the browser, notice, then download with progress, then microphone, then session. The microphone is not opened while a download runs, and no session is counted for a failed download. Loading is not limited by the silence timeout; a second press cancels it.

### 8. Too slow means stop

The worker compares recognized with recorded audio. If it is more than 5 seconds behind, the conversation ends with the code `recognition-slow`. New codes in the fixed list: `model-unavailable`, `recognition-slow`. A failure of the engine uses the existing `speech-failed`.

### 9. Agreement is stored per set of recipients

The key names provider, recognition, and whether an online voice speaks. Agreements stored today as `openai` and `claude` stay valid for the same recipients, except that an online voice needs a new agreement because the notice did not mention it before.

## Risks / Trade-offs

- [One-word answers get lost] → Trial with "yes", "no", "stop" in Russian and German; at least 18 of 20 have to arrive. A pinned later commit may fix it.
- [The assistant hears itself] → Echo cancellation plus the existing echo rules; part of the trial without headphones.
- [Phones are slow or drop the 100 MB] → Trial on the owner's phone; clear message; browser recognition stays the default.
- [First conversation waits for 35 MB] → Progress in the status line; loaded once per product.
- [License history] → Pin after the change to Apache 2.0, ship the license, and check [issue 80](https://github.com/dkaraush/tinyasr/issues/80) before the release.
- [`AudioContext` at a different rate than the microphone fails in some browsers] → Keep the device's rate and convert in the worklet.

## Migration Plan

Release the image and set `VOICEBUDDY_VERSION`. Settings are taken over on first read. Rollback: set the previous version; it reads the old fields. An installation with TinyASR then uses the browser's recognition, whose notice the user has to accept if they had not before.

## Trial

**Decision of the owner, 2026-12-29: continue with TinyASR.** The owner deliberately spoke fast and indistinctly, so the errors below are from a hard case, not from normal speech. The decision was taken with the gaps listed at the end of this section.

### First run, 2026-12-29 (partial)

Scope: the owner, Russian, one desktop computer (Ryzen 5 2600X) with loudspeakers, a Chromium-based browser, relaxed-SIMD build, the 20 calendar commands in low-CPU mode. Errors were judged against the sentence the owner was asked to say.

| Measure | Result |
|---|---|
| Commands with the meaning kept, last attempt | 13 of 20; 2 more have errors whose meaning can be guessed |
| Wrong meaning | 5 of 20: a lost "tomorrow", a garbled date, a lost "paediatrician" with 11:45 heard as 1:45, "dinner" lost, "half past seven" heard as 5:30 |
| Repeated by the owner | 2 further commands were wrong at the first attempt |
| Sentence split into two turns | 1 of 20 |
| Last change of the text after the last sound | median about 0.7 s, up to 1.8 s; the turn ends 0.8 s later |
| Processing time / audio duration | 40 to 47 % in low-CPU mode; lag mostly below 1 s |
| Memory of the engine | 90 MiB |

Findings for the design:

- The rule of decision 4 and of today's dialogue, 800 ms without a change of the text, does not fit TinyASR: its text changes about every second during continuous speech, and in a test with synthesized speech the rule cut a sentence in two. The run used 800 ms without new text **and** without sound on the microphone.
- Wrong times are stored without a question, because only destructive actions are confirmed.

Not yet tried: browser recognition for comparison (every start failed with the error `network`), German, the phone, headphones, one-word answers, interruptions, five minutes of continuous listening, and the normal (not low-CPU) mode with live speech.

## Open Questions

- Would `eou` end turns better than the pause? The trial records it; a later change can use it.
- Does a beam width of 4 for the final pass recognize numbers better? The trial used 1, as the demo of the project does.

## Sections of the settings page

Decision of the owner, 2026-12-29: the sidebar holds Voice model, Conversation, Products, and Costs, instead of Settings and Usage with one long page. The key stood above everything and belonged to the saved mode, so a change of mode meant saving first and scrolling back. It now stands below the model and follows the selection; `POST /api/settings/test` takes the provider and model to test.

## Run in the local stack

The owner ran a shortened script on 2026-12-29 with a local build, in Russian with Claude Haiku, and reported it passed. Checked against the logs and the calendar:

- With TinyASR: one conversation of 206 s with 11 turns. Appointments were created, and one was deleted after the confirm button; the spoken "yes" before it did not delete. The conversation ended by silence. The page sent only text turns, tool calls, and the confirmation, no audio.
- With the browser's recognition: one conversation of 136 s with 7 turns, without the files of TinyASR being requested; an appointment was created for the requested time. It was ended with the button.
- No failed conversation and no error in the log.
- One wrong result, with TinyASR: an appointment asked for at "half past seven in the evening" in Russian was saved at 14:30, again in three repeats. Reproduced with a synthesized Russian voice and the pinned engine: the model writes "в половине восьмого" as "в 2:30" and "без четверти восемь" as "без 4:45", with beam 1 and beam 4 alike. "семь тридцать" and "девятнадцать тридцать" come out right. German is not affected: "halb acht" and "Viertel vor acht" stay words. The engine has no option for how numbers are written.
- Decision of the owner, 2026-12-29: keep TinyASR with Russian; it works well otherwise, and users will name such times plainly.

Not run: the all-in-one mode after the update, and changing an appointment. Interruption by "stop" is only known from the owner's report.

## License before the release

Checked 2026-12-29: the pinned commit is licensed under Apache 2.0. [Issue 80](https://github.com/dkaraush/tinyasr/issues/80) of TinyASR, open at that time, asks the author to remove leftover references to GPL 3.0. The owner asked to go on to the release.
