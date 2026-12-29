# voiceBuddy architecture

One Node application and one egress relay. voiceBuddy holds no product code: everything it knows
about a product comes from the product's MCP endpoint and from what the embedding page registers.

```text
browser ── product UI /voice/ ──► voicebuddy-app ──MCP──► product API /mcp
   │                                    │  └── /api/auth/ ──► authBuddy
   │                                    ├──► voicebuddy-egress ──► api.openai.com (opens the session)
   │                                    └── claude -p ──► voicebuddy-egress ──► api.anthropic.com (text turns)
   └────────────── audio and events (WebRTC) ──────────────► OpenAI
```

There are two modes. In the all-in-one mode one model hears, thinks, and speaks (OpenAI). In the composed
mode the steps are chosen one by one: recognition on the device, an assistant that works with text (Claude),
and the voice of the browser. The settings keep the choice of each mode, and the active one decides which
provider, key, and prices a conversation uses.

With OpenAI, the browser sends audio straight to the provider. voiceBuddy sends the offer with the key and the
session configuration, so the browser never sees the key.

Claude works with text. The device recognizes speech and speaks the answers; the widget sends each turn
to `POST /voice/api/sessions/{id}/turns`, and voiceBuddy passes it to one Claude Code process per
conversation, signed in with the owner's subscription token. Claude Code sees the tools of the
conversation through an MCP endpoint on the loopback interface and has no others. Its requests wait there
until the widget has run the calls the usual way and sent the results with the next turn.

In the widget, [dialogue.ts](../widget/src/speech/dialogue.ts) decides when a turn ends and what interrupts
an answer. It hears through a `Recognizer`: the browser's speech recognition, which may send audio to the
browser's manufacturer, or [TinyASR](on-device-recognition.md), which runs in a worker of the page. The
engine and its models come from voiceBuddy under `/voice/asr/`; recognition adds no container, port, or
egress.

The browser also chooses the voice for Claude, because only it knows its voices. The settings hold a list of
preferred voices per language (`browserVoices`), and `GET /voice/api/config` gives it to the widget. A
conversation uses the first one that its browser offers. Without one, or for the rest of a conversation after it
failed, it uses the automatic choice: a voice on the device before an online one, then one of the same region.
Choosing a voice on the settings page replaces only the entries that this browser offers, so a computer and a
phone can each have their own. The settings page and the widget share these rules in
[voices.ts](../shared/voices.ts).

## Code

| Folder | Content |
|---|---|
| `server/` | Voice API, settings API, MCP client, provider server halves, SQLite, metrics, traces |
| `widget/` | `<homebuddy-voice>`, conversation state machine, provider browser halves |
| `web/` | Settings web service (React, Vite, Tailwind) |
| `shared/` | Types of the API between server, widget, and UI, and the rules for choosing a browser voice |
| `egress/` | nginx TCP relay |

Node runs the server's TypeScript directly, so there is no server build.

## Containers and networks

| Container | Memory | Networks |
|---|---|---|
| `voicebuddy-app` | 768 MiB, for up to three Claude Code processes | `homebuddy-edge`, `voicebuddy-identity`, `voicebuddy-embed`, `voicebuddy-metrics`, `calendarbuddy-voice`, `voicebuddy-backend` |
| `voicebuddy-egress` | 32 MiB | `voicebuddy-backend`, `voicebuddy-egress` |

`voicebuddy-backend` is internal; `voicebuddy-egress` is the only network with a way out. The shared
networks are created by the root bootstrap. No port is published on the host.

The relay forwards port 8443 to `api.openai.com:443` and port 8444 to `api.anthropic.com:443` without
terminating TLS. It reads the server name of the TLS greeting and closes connections with any other name. Claude Code reaches it through a proxy on the loopback interface that refuses every other
host. The certificates are verified inside `voicebuddy-app`, so the relay sees no content and a request
cannot be redirected to another host.

## Ports

| Port | Use | Reached by |
|---|---|---|
| 8080 | UI, widget, `/voice/api/`, `/api/`, `/healthz` | Traefik, product UIs |
| 8081 | `/metrics` | Prometheus only |
| 8443 (relay) | TLS to OpenAI | `voicebuddy-app` |
| 8444 (relay) | TLS to Anthropic | `voicebuddy-app` |

## Data

SQLite in the volume `voicebuddy-data`: settings, provider keys and tokens (AES-256-GCM, key derived from
`VOICEBUDDY_SECRETS_KEY`), prices, product switches, sessions, and token counts with estimated cost.
Usage older than 13 months is deleted. No audio, transcripts, tool arguments, tool results, or tokens
are stored or logged. When a conversation fails in the browser, the log line `conversation failed` names a
code from a fixed list, for example `network` for speech recognition that cannot be reached. Open conversations and pending confirmations are held in memory only, so a
restart ends them. The words of a Claude conversation exist only in the memory of its process, which ends
with the conversation or one minute after the maximum duration.

## A conversation

1. The widget asks `GET /voice/api/config`, shows the first-use notice, and opens the microphone. For Claude
   the recognition opens it; TinyASR's files are loaded before that.
2. `POST /voice/api/sessions` loads the current product's tools and context over MCP and opens the
   provider session with the user's settings.
3. The provider asks for tool calls; the widget posts them; voiceBuddy calls the product with the
   user's token. Tools that delete or widely change declare a preview tool: voiceBuddy calls the
   preview, holds the bound arguments, and runs the real tool only when the user presses Confirm.
4. The widget reports token usage after each response and the end of the conversation. For Claude,
   voiceBuddy records the usage itself.
