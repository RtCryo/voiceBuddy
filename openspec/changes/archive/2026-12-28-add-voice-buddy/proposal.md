# Proposal

## Why

The root change [`add-homebuddy-voice`](../../../../../openspec/changes/archive/2026-12-28-add-homebuddy-voice/proposal.md) gives homeBuddy voice control. It needs one new service that owns the voice framework, the provider connection, the settings, and the client that runs the assistant's actions against the products. This change builds that service.

## What Changes

- The embeddable `<homebuddy-voice>` web component: button, conversation, and confirmation window.
- The session API and the MCP client, with confirmation and limits enforced on the server.
- A provider contract with the OpenAI Realtime adapter and a simulated provider.
- The settings web service: provider, key, model, voice, language, limits, prices, products, and usage.
- One container (`voicebuddy-app`) with SQLite, an egress relay to `api.openai.com`, a Compose file, metrics, traces, CI, and releases.

## Capabilities

### New Capabilities

- `voice-widget`: the web component, its states, and its conversation and confirmation behavior.
- `voice-sessions`: the session API, product registry, MCP client, tool execution, and confirmation.
- `provider-adapters`: the provider contract, the OpenAI adapter, and the simulated provider.
- `settings-service`: the settings web service, its API, and key protection.
- `usage-limits`: usage records, pricing, the daily limit, and retention.
- `observability`: metrics, traces, and logs.
- `compose-deployment`: the Compose file, networks, egress relay, hardening, and configuration.
- `delivery`: CI and releases.

### Modified Capabilities

None.

## Non-goals

As in the root change: no second provider adapter, no text chat, no stored audio or transcripts, no roles, no access to product MCP endpoints from outside homeBuddy.

## Impact

- This repository: everything.
- Root workspace: networks, edge routes, monitoring, and documentation (root change).
- authBuddy: `add-voice-audience`. calendarBuddy: `add-calendar-voice-control`.
- The first task is a spike that needs the owner's OpenAI key and consent.
