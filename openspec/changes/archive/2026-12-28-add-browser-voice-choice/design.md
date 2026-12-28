# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- `BrowserSpeech.#voice()` in `widget/src/provider/speech.ts` picks a voice for every sentence: first one on the device, then any other of the language.
- Only a browser knows its voices. The server knows one voice for Claude, `device`.
- The settings page is on `voice.<domain>`, the widget on each product's origin. They do not share local storage, so the choice has to go through the server.
- The settings are one JSON value in one row, shared by the household and protected by a version. Missing fields get defaults when it is read.
- Browsers load the list of voices late: `getVoices()` can be empty until the event `voiceschanged`.

## Goals / Non-Goals

**Goals:**
- Choose once per device, for all products.
- A choice on one device leaves another device alone unless both have the same voices.
- Without a choice, nothing changes.

**Non-Goals:**
- Different voices for people who use the same kind of device. The voice is a household setting, as for OpenAI.

## Decisions

### 1. A list of preferred voices per language, not one voice

New setting `browserVoices: Record<string, string[]>`: primary language to `voiceURI`s, for example `{ "de": ["Microsoft Katja", "com.apple.voice.compact.de-DE.Anna"] }`. A conversation uses the first entry that its browser offers.

When a voice is chosen, the page removes the entries that this browser offers and appends the new one. Entries of other devices stay in front, so a device with an own entry keeps it. **Automatic** only removes.

*Alternatives:* one voice for all: a voice of the computer is often missing on the phone. One entry per device: a device cannot be recognized across the origins of the products without an identifier that follows people. A choice in the widget: needs a second button and has to be repeated in every product; the owner decided against it.

### 2. The server checks the form, not the voices

The server accepts at most 20 languages (two or three lower-case letters) with at most 20 voices each, every one a text of 1 to 200 characters without duplicates. It cannot check whether a voice exists. The page drops the oldest entry when the list is full. A request without the field keeps the stored value, so that a page opened before an update does not delete it.

`voice` stays `device` for Claude. For a provider with `speech: 'browser'`, the page shows the browser's voices in its place.

### 3. One module for the rules

`shared/voices.ts` holds the language tag (`recognitionLanguage`, moved from `claude.ts`), the voices of a language in order, the automatic choice, the preferred voice, and the change of the list. The settings page and `speech.ts` both use it, so the sample and the conversation cannot differ. It uses no DOM types beyond the fields it needs.

Voices belong to a language when the primary language matches (`de-AT` for `de-DE`); those with the same region come first. With the language **Automatic**, the page uses the language of its browser, as the widget does.

### 4. A native select, grouped by where the voice works

The select offers **Automatic**, which names the voice it stands for here, and the groups **On this device** and **Online**. A line below says when the selected voice, or the one behind **Automatic**, is online. The list follows the language selected in the form, also before saving, and is rebuilt on `voiceschanged`.

### 5. The sample is the current date and time

`Intl.DateTimeFormat` formats them in the selected language. This works in every language without translations, resembles calendar answers, and contains nothing personal. *Alternative:* translated sentences. Rejected: with an automatic language, any browser language can occur. A changed selection, leaving the page, or hiding it stops the sample.

### 6. A failed preferred voice falls back

The list reaches the widget with `GET /voice/api/config`, which it reads at every start. If speaking with the preferred voice fails, for example because an online voice cannot be reached, the rest of the conversation uses the automatic choice. The setting stays, because the failure may be temporary. If the next sentence fails too, the conversation ends with `no-voice`, as today.

## Risks / Trade-offs

- [Two devices with the same voices share the choice] → Accepted as a household setting; the page says that the choice applies to every device that has this voice.
- [The same voice could have another `voiceURI` on another origin] → Expected to be the same within one browser; checked in the final test. If it differs, the automatic choice is used.
- [Online voices send the text of the answers to their maker] → They are grouped and explained, and never preferred by the automatic choice. The automatic choice already uses one when the device has no voice of the language; the page now shows this. The first-use notice in the widget names only the audio. Extending it would change the root contract and is left out here.
- [`localService` is reported by the browser and can be wrong] → The text says "may be sent".
- [The settings page can be open in another browser than the one used for talking] → The page says that it lists the voices of this browser.

## Migration Plan

Release voiceBuddy. Stored settings get an empty list when they are read. After a rollback the older version ignores the field and drops it at the next save; the automatic choice then applies.

## Result of the final test

2026-12-28, local stack, Chrome on Windows, provider Claude, answer language German:

- The owner chose the online voice Google Deutsch on the settings page and held two conversations in calendarBuddy. They reported that the checks passed: the chosen voice, interrupting, and no reaction to the assistant's own voice. The log shows both conversations without an error.
- This voice is not the automatic choice on a computer with German device voices, so the preference reached the widget and its `voiceURI` is the same on both origins.
- For Russian, Chrome offered only Google русский there, so **Automatic** and this entry are the same voice.
- A conversation with a chosen device voice was not held. The owner decided to skip it, because they do not want to use the Microsoft voices. Component and widget tests cover this case.
