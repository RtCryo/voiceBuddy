# Proposal

## Why

voiceBuddy was built so that its AI provider can be exchanged, but OpenAI is the only one. The owner wants to use Claude with the Claude subscription they already have, without an API key.

Claude's API works with text: as of 2026-12-28 its documentation describes no audio input, audio output, or realtime voice. The owner decided that the browser's own speech functions turn speech into text and text into speech, so that no second service is needed.

## What Changes

- **New provider "Claude (Anthropic)"** in the settings, with its own encrypted subscription token, a test, prices, and the models `claude-haiku-5-5` (default), `claude-sonnet-5-6`, and `claude-opus-5-6`. OpenAI stays the default provider and does not change.
- **Browser speech.** The widget recognizes speech and speaks answers with the Web Speech API. The user can still interrupt. A browser without speech recognition gets a clear message before the microphone is requested.
- **Claude Code inside voiceBuddy.** A subscription cannot be used through the API, so voiceBuddy runs Claude Code, one process per conversation, with the products' tools and nothing else.
- **Text turns through voiceBuddy.** The browser may not hold the token, so the widget sends each turn to voiceBuddy, which passes it to Claude Code and streams the answer back. The conversation text is held in memory until the conversation ends.
- **Usage measured on the server** for Claude, from the numbers Anthropic returns, instead of reported by the browser. The amounts are what the API would cost; the subscription is not billed per token.
- **First-use notice per provider** that also says that the browser may send audio to its manufacturer.
- **Second fixed egress host**, `api.anthropic.com`, on its own relay port. The relay now also checks the server name, for both providers.

Tools, confirmation window, daily limit, and embedding stay as they are. No product changes.

**Personal use.** Anthropic's terms describe subscription sign-in for ordinary use by the subscriber and do not allow requests on behalf of other people. The owner stated on 2026-12-28 that this server is personal. Use by other people needs an API key and another change.

**Known risk.** Browser speech with a text model is the approach of the earlier assistantBuddy, which the owner rejected (see the root change [`add-homebuddy-voice`](../../../../../openspec/changes/archive/2026-12-28-add-homebuddy-voice/proposal.md)). The first task therefore tried it with real speech; the owner then decided to continue.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `provider-adapters`: Claude adapter, browser speech, server-side turns in the provider contract, and instructions for text that is read aloud.
- `voice-sessions`: Endpoint for conversation turns, and conversation text in memory only.
- `usage-limits`: Usage recorded by voiceBuddy when it calls the model itself.
- `voice-widget`: Notice per kind of provider, and a check of the browser's abilities.
- `settings-service`: Notes on the token and on browser speech.
- `observability`: A code in the log for conversations that fail in the browser.
- `compose-deployment`: Second relay port for `api.anthropic.com`, and Claude Code in the image.

## Impact

- **Contract:** the root change [`add-claude-voice-provider`](../../../../../openspec/changes/archive/2026-12-28-add-claude-voice-provider/proposal.md) changes `homebuddy-voice` and `homebuddy-container-hardening`, which today allow only OpenAI.
- **Code:** `server/` (adapter, loopback bridge, turns, usage), `widget/` (browser half, notice, checks), `web/` (notes), `shared/types.ts`, `egress/nginx.conf`, `docker-compose.yml`, CI relay check, and documentation. No database migration.
- **Image:** Claude Code (npm package `@anthropic-ai/claude-code`, pinned) and `bash`, about 480 MB more on disk and 160 MB more to download. The memory limit rises from 192 MiB to 768 MiB for up to three processes.
- **Owner:** creates a token with `claude setup-token` and enters it in the settings; it is valid for one year.
- **Privacy:** Anthropic receives conversation text and looked-up data, but no audio. Depending on the browser, its manufacturer receives the audio.
