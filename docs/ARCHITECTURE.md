# voiceBuddy architecture

One Node application and one egress relay. voiceBuddy holds no product code: everything it knows
about a product comes from the product's MCP endpoint and from what the embedding page registers.

```text
browser ── product UI /voice/ ──► voicebuddy-app ──MCP──► product API /mcp
   │                                    │  └── /api/auth/ ──► authBuddy
   │                                    └──► voicebuddy-egress ──► api.openai.com (opens the session)
   └────────────── audio and events (WebRTC) ──────────────► provider
```

The browser sends audio straight to the provider. voiceBuddy sends the offer with the key and the
session configuration, so the browser never sees the key.

## Code

| Folder | Content |
|---|---|
| `server/` | Voice API, settings API, MCP client, provider server halves, SQLite, metrics, traces |
| `widget/` | `<homebuddy-voice>`, conversation state machine, provider browser halves |
| `web/` | Settings web service (React, Vite, Tailwind) |
| `shared/` | Types of the API between server, widget, and UI |
| `egress/` | nginx TCP relay |

Node runs the server's TypeScript directly, so there is no server build.

## Containers and networks

| Container | Memory | Networks |
|---|---|---|
| `voicebuddy-app` | 192 MiB | `homebuddy-edge`, `voicebuddy-identity`, `voicebuddy-embed`, `voicebuddy-metrics`, `calendarbuddy-voice`, `voicebuddy-backend` |
| `voicebuddy-egress` | 32 MiB | `voicebuddy-backend`, `voicebuddy-egress` |

`voicebuddy-backend` is internal; `voicebuddy-egress` is the only network with a way out. The shared
networks are created by the root bootstrap. No port is published on the host.

The relay forwards port 8443 to `api.openai.com:443` without terminating TLS. The application
verifies the certificate of `api.openai.com` through it, so the relay sees no content and a request
cannot be redirected to another host.

## Ports

| Port | Use | Reached by |
|---|---|---|
| 8080 | UI, widget, `/voice/api/`, `/api/`, `/healthz` | Traefik, product UIs |
| 8081 | `/metrics` | Prometheus only |
| 8443 (relay) | TLS to the provider | `voicebuddy-app` |

## Data

SQLite in the volume `voicebuddy-data`: settings, provider keys (AES-256-GCM, key derived from
`VOICEBUDDY_SECRETS_KEY`), prices, product switches, sessions, and token counts with estimated cost.
Usage older than 13 months is deleted. No audio, transcripts, tool arguments, tool results, or tokens
are stored or logged. Open conversations and pending confirmations are held in memory only, so a
restart ends them.

## A conversation

1. The widget asks `GET /voice/api/config`, shows the first-use notice, and opens the microphone.
2. `POST /voice/api/sessions` loads the current product's tools and context over MCP and opens the
   provider session with the user's settings.
3. The provider asks for tool calls; the widget posts them; voiceBuddy calls the product with the
   user's token. Tools that delete or widely change declare a preview tool: voiceBuddy calls the
   preview, holds the bound arguments, and runs the real tool only when the user presses Confirm.
4. The widget reports token usage after each response and the end of the conversation.
