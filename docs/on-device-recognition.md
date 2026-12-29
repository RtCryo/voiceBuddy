# Recognition on the device

In the composed mode, speech can be recognized by [TinyASR](https://github.com/dkaraush/tinyasr) inside
the browser, so that no audio leaves the device. The behavior is specified in the capability
`on-device-recognition`; this page says how the files are managed.

## Known limits

With Russian, TinyASR writes some clock phrases as a wrong time: "в половине восьмого" (7:30) comes out as
"в 2:30", and "без четверти восемь" as "без 4:45". The assistant cannot notice this. Name such times as
"семь тридцать" or "девятнадцать тридцать". German is not affected. Check these phrases again when updating
TinyASR.

## The pinned version

[asr.ts](../shared/asr.ts) names one commit of TinyASR, and for every file taken from it the path, size,
and SHA-256. The image build and development fetch exactly these files into `asr/<version>/`, which Git
ignores:

```bash
node scripts/fetch-asr.mjs
```

A file with another checksum stops the script and therefore the build. `ASR_SOURCE` replaces the download
address, for example with a mirror; the checksums stay the same.

voiceBuddy serves the directory at `/voice/asr/<version>/`, cached for a year. The widget asks for each file in
parts of 1 MiB: the central Traefik buffers responses, and whole models would fill its temporary disk when a few
devices load at once. Browsers keep the files in
the Cache API for each product and remove those of other versions before they load new ones. The image
needs the files `LICENSE` (Apache 2.0) and `NOTICE.md` ([attributions](../scripts/asr-NOTICE.md)) beside them.

## Update TinyASR

1. Read the changes of TinyASR since the pinned commit, including its license files and the data its models
   were trained on. Update [the attributions](../scripts/asr-NOTICE.md) if they changed.
2. In [asr.ts](../shared/asr.ts) set `ASR_COMMIT`, `ASR_VERSION` (its first eight characters), and every size
   and checksum. `ASR_PATH` follows from the version, so browsers load the new files.
3. Compare `include/tinyasr.h` with [engine.ts](../widget/src/speech/engine.ts), which calls the engine.
4. Run the script above and the test with the real engine:

   ```bash
   npx vitest run widget/test/engine
   ```

The test recognizes one synthesized sentence per language pack. It is skipped while the files are missing,
except in CI.

## Add a language pack

Add the file to `ASR_FILES` and its languages to `ASR_LANGUAGES` in [asr.ts](../shared/asr.ts). The settings
page and the widget offer exactly these languages. Add a recording of a synthesized sentence to
`widget/test/fixtures/` and a case to [engine.test.ts](../widget/test/engine.test.ts).

## In the widget

| File | Content |
|---|---|
| [tinyasr.ts](../widget/src/speech/tinyasr.ts) | Loaded only for a conversation with TinyASR: model, microphone, worker |
| [model.ts](../widget/src/speech/model.ts) | Download with progress, checksum, cache |
| [tinyasr.worklet.ts](../widget/src/speech/tinyasr.worklet.ts) | Resamples the microphone to 16 kHz |
| [tinyasr.worker.ts](../widget/src/speech/tinyasr.worker.ts), [session.ts](../widget/src/speech/session.ts) | Runs the engine, one session per turn |
| [tinyasr-recognizer.ts](../widget/src/speech/tinyasr-recognizer.ts) | The engine as a `Recognizer` of the dialogue rules |

The worker and the worklet are built as `asr-worker.js` and `asr-worklet.js` beside `widget.js`.
