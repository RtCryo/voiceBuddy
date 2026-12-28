# Proposal

## Why

With Claude, the browser speaks the answers. Every browser offers several voices, but voiceBuddy picks one itself, and the settings page offers only `device`. People who dislike that voice can only change provider.

## What Changes

- For a provider that relies on the browser's speech functions, the field **Voice** on the settings page lists the voices of the browser that shows the page, for the selected language. **Listen** plays a sample.
- voiceBuddy stores the preferred voices of each language. A conversation uses the preferred voice that its browser offers, so a computer and a phone can each have their own.
- **Automatic** stays the default and behaves as today. It is also used when no preferred voice exists on the device or the voice fails.
- The page says which voices work online, because the text of the answers may then be sent to the maker of the voice.

Not included: a voice per account, new voices for OpenAI, speed and pitch, and a separate speech service.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `settings-service`: preferred browser voices as a setting, and choosing them on the page.
- `provider-adapters`: the browser half speaks with the preferred voice and falls back to the automatic one.

## Impact

- **Code:** `shared/`, `server/src/settings.ts`, `server/src/app.ts`, `web/src/SettingsPage.tsx`, and in the widget the controller and the browser speech.
- **API:** `/api/settings` and `GET /voice/api/config` get the field `browserVoices`. The database needs no migration.
- **Unchanged:** the widget's appearance, embedding contract version 1, OpenAI, the products, and the root capability `homebuddy-voice`.
