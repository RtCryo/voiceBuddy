# Design

## Context

The architecture is decided in the [root design](../../../../../openspec/changes/archive/2026-12-28-add-homebuddy-voice/design.md): MCP tools with voiceBuddy as the only client (1), SDP relay (2), provider contract (3), OpenAI session configuration (4), widget (5), confirmation (6), Node and SQLite (8), key protection (9), networks and egress (10), limits (11), and observability (12). This document adds only how this repository is built. The contract is the root capability `homebuddy-voice`.

## Goals / Non-Goals

**Goals:**
- Confirmation, limits, and conversation rules are plain TypeScript, testable without a microphone or a provider.
- The button's script stays small; the provider connection is loaded on demand.

**Non-Goals:** several instances, a plugin system for providers, product-specific code.

## Decisions

### A. Repository layout

One npm workspace with a single lock file and one image:

| Folder | Content |
|---|---|
| `server/` | Fastify app: session API, MCP client, settings API, provider server halves, SQLite |
| `web/` | Settings UI (React 19, Vite, Tailwind 4), like the other products |
| `widget/` | Custom element, state machine, provider browser halves |
| `shared/` | Types of the HTTP API and the provider contract |
| `egress/` | nginx `stream` configuration of the relay |

The server serves the built `web/` and `widget/` files. Alternative: separate containers per part, which root decision 8 rejected.

### B. Server structure

- The database is opened with `node:sqlite`. Migrations are numbered SQL files applied at startup inside a transaction, tracked with `PRAGMA user_version`.
- Tokens are verified with `jose` against authBuddy's JWKS (`createRemoteJWKSet`).
- Open conversations live in an in-memory map with expiry. Nothing about tool arguments or results is written anywhere.
- The product registry comes from `VOICEBUDDY_PRODUCTS` (`name=url`, comma separated), set in the Compose file.
- The server listens on 8080 for HTTP and on 8081 for metrics only.
- Requests to the provider go to `voicebuddy-egress:8443` with TLS server name and host `api.openai.com`, so the certificate is verified end to end.

### C. Testing

- Vitest in every workspace; jsdom plus axe for the widget.
- The simulated provider (token connection type) drives widget and end-to-end tests without cost.
- MCP client tests run against two simulated products built with the MCP TypeScript SDK server.
- No automated test calls OpenAI.

### D. Spike first

A throwaway page and client prove the SDP relay, tool calls against a stateless Spring Boot MCP endpoint, tool updates in a running session, a late confirmation result, interruption, and usage with cached tokens. Its observations are recorded here and, where they differ, in the root design, before anything is built on them. The throwaway code is not committed.

## Spike results

Run against OpenAI on 2026-12-27 with `gpt-realtime-2.1-mini`, after checks against a local stand-in (Spring Boot 4.2.0, Spring AI 2.1.1, MCP Java SDK 2.2.1, `@modelcontextprotocol/client` 2.6.0):

- A stateless `/mcp` endpoint answers 401 without a token; the client passes the bearer token and `traceparent`.
- Tools registered in code keep a hand-written schema with `additionalProperties: false` and the `_meta` confirmation declaration. The SDK rejects unknown arguments itself.
- Those validation messages follow the JVM locale (German on this machine), so `calendar-api` must fix its locale or validate with its own messages.

### Observed against OpenAI

One conversation of 134 seconds in English with fake data, in the desktop browser. Russian and German are not tested yet.

- **Session:** `POST /v1/realtime/calls` with the form fields `sdp` and `session` answered 201 after 1.0 s with the SDP answer as `text/plain` and a `Location: /v1/realtime/calls/rtc_…` header. `session.created` still showed server VAD; the following `session.updated` showed the requested semantic VAD.
- **Tools:** calls arrive in `response.done` as `function_call` items, sometimes after a spoken message in the same response. `function_call_output` followed by `response.create` continues the conversation. MCP calls took 14 to 25 ms.
- **Adding tools:** `session.update` with the full tool list was acknowledged within 160 ms and the new tool was called at once. The first response after it had no cached tokens.
- **Confirmation:** on a spoken "yes" the model called the delete tool again, so the rejection of further changes while a window is open is required. A `system` message item with the result, sent 11 s later, was reported correctly.
- **Interruption:** `input_audio_buffer.speech_started` was followed within 3 ms by `output_audio_buffer.cleared` and `conversation.item.truncated`.
- **Limits:** a long story ended with status `incomplete`, reason `max_output_tokens`, at 1024 output tokens.
- **Usage:** `response.usage` carries `cached_tokens_details`; up to 1344 input tokens were cached. `output_token_details` also reports `reasoning_tokens`, which are part of the text output.
- **Latency:** from the end of speech to the start of audio 299 to 610 ms, median 470 ms.
- **Cost:** 0.056 USD for the whole conversation, estimated from usage with the list prices.
- **Behavior:** the model announced actions ("let me take care of those deletions") before their result, which the instructions must forbid.

## Risks / Trade-offs

- [Provider API details were read from summarized documentation] → The spike comes first.
- [`node:sqlite` is synchronous] → Queries are tiny and the service has one household.
