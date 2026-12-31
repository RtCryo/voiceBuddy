# Speech on the homeBuddy computer

In the mode Claude, homeBuddy hears and speaks itself. The container `voicebuddy-speech` (folder
[speech/](../speech)) recognizes speech with Parakeet TDT 0.6b v3 through sherpa-onnx and speaks with Pokka
Mini 1.1. It needs no internet and has no volume and no published port; of the other services only
`voicebuddy-app` calls it. Its only network, `voicebuddy-backend`, is internal. It shares it with the relay
`voicebuddy-egress`, through which it could reach the two provider hosts of the relay, and no other address outside.

It keeps sound and text in memory, only while a conversation needs them, and logs nothing but the kind of a
task, its outcome or the type of an unexpected error, and its duration. So that the memory does not reach a disk,
it and `voicebuddy-app` write no core dumps and ask for no swap (`ulimits` and `memswap_limit` in the
[Compose file](../docker-compose.yml)).

Docker can keep a container out of swap only if the kernel of its host supports that. Where `docker info` warns
`No swap limit support`, as on the present homeBuddy computer with Rancher Desktop, `memswap_limit` has no
effect, and a computer short of memory may swap sound and words to its disk. Only turning swap off on the host,
in WSL with `swap=0` in `.wslconfig`, prevents that there.

The recognition gets a phrase with 0.32 s before the first and after the last audible sound: with a second of
silence around it, a short word such as "no" was often turned into nothing or into other words. A phrase with
at least 0.24 s of audible sound and no word is told to the widget with an empty text, so that a review can
tell that something was said.

Pokka has no setting for the speed of speech. For another speed than 1.0 the service changes the length of the
sound as it is made and keeps its pitch ([stretching.py](../speech/service/stretching.py), WSOLA); at 1.0 the
sound of the engine is passed on unchanged.

## What it needs

- About 1.4 GiB of memory (limited to 1.5 GiB), and up to six threads. A computer that is busy with something
  else, such as a game, recognizes and speaks later.
- A 64-bit processor. On x86 it must know AVX2, which nearly all since 2015 do. On Linux,
  `grep -c avx2 /proc/cpuinfo` prints a number above 0 then.
- About 2 GB on the disk of Docker for the image.

If the service does not answer, the voice button and the settings page say so. Nothing else takes over, and the
mode OpenAI keeps working.

## Files

| File | Content |
|---|---|
| [models.json](../speech/models.json) | Addresses and SHA-256 of the models, the pronunciation dictionaries, and the voices |
| [requirements.txt](../speech/requirements.txt) | Versions and SHA-256 of the engines |
| [fetch.py](../speech/fetch.py) | Downloads and checks the models during the build |
| [service/](../speech/service) | The service: phrases, recognition, speech, HTTP interface |
| [check.py](../speech/check.py) | Lets every voice speak and recognizes it again, with the real engines |
| [NOTICE.md](../speech/NOTICE.md) | Attributions, in the image under `/licenses` |

A download with another checksum stops the build. The licenses of the models lie beside them in `/models`.

## Develop

The tests use fake engines and need only NumPy. In the folder `speech/`, with Python 3.13:

```bash
pip install -r requirements-dev.txt
python -m unittest
ruff check . && ruff format --check .
```

Build the image and check it with the real engines, without internet and with the limits of the Compose file:

```bash
docker build -t voicebuddy-speech:dev speech
docker run -d --name speech-check --network none --read-only --cap-drop ALL --memory 1536m --cpus 6 voicebuddy-speech:dev
docker exec -i speech-check python - < speech/check.py
docker rm -f speech-check
```

The check waits until the models are loaded. It prints what each voice said and what was recognized, and fails if
a voice is not understood or a cancelled sentence keeps the engine busy.

## Update

- **Engines:** Renovate proposes new versions of the packages in `requirements.txt` with their checksums.
- **Pokka's model:** change the commit in `source` of `models.json` and the checksums. Hugging Face shows the SHA-256
  of large files on their pages; compute those of small ones with `sha256sum` after reading them. The engine and the
  model must fit each other, which the health check shows, because it speaks once.
- **Parakeet:** change the address, the folder, and the checksum of the archive in `models.json`.

Then run the check above, and look at the licenses again.

## Add a voice

1. Add the file under `voices/presets/` with its checksum to `models.json`, and read its license in
   `voices/ATTRIBUTION.md` of the model.
2. Add the voice to its language in [voices.py](../speech/service/voices.py) and in
   [speech.ts](../shared/speech.ts), and to the list in [NOTICE.md](../speech/NOTICE.md). The first voice of a
   language is not always the default; `DEFAULT_VOICES` names it.
3. Run the check. The settings page shows a list as soon as a language has two voices.

A new language must also be known to Parakeet, and needs its stop words and replies in
[dialogue.ts](../widget/src/speech/dialogue.ts) and its sample in [app.ts](../server/src/app.ts).
