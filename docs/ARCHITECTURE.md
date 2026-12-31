# voiceBuddy architecture

One Node application and one egress relay. voiceBuddy holds no product code: everything it knows
about a product comes from the product's MCP endpoint and from what the embedding page registers.

```text
browser ── product UI /voice/ ──► voicebuddy-app ──MCP──► product API /mcp
   │                                    │  └── /api/auth/{token,refresh,logout} ──► authBuddy
   │                                    ├──► voicebuddy-egress ──► api.openai.com (opens the session)
   │                                    └── claude -p ──► voicebuddy-egress ──► api.anthropic.com (text turns)
   └────────────── audio and events (WebRTC) ──────────────► OpenAI
```

There are two modes. With OpenAI one model hears, thinks, and speaks. With Claude homeBuddy hears and speaks
itself, on the computer that runs it, and Claude works with the text. The settings keep the choice of each mode,
and the active one decides which provider, key, and prices a conversation uses.

With OpenAI, the browser sends audio straight to the provider. voiceBuddy sends the offer with the key and the
session configuration, so the browser never sees the key.

With Claude, the widget sends the sound of the microphone to `POST /voice/api/sessions/{id}/audio`, in numbered
pieces of about 150 ms, and gets back what was recognized. It sends each turn to
`POST /voice/api/sessions/{id}/turns` and gets the sound of each sentence of the answer from
`POST /voice/api/sessions/{id}/speech`. voiceBuddy passes the turns to one Claude Code process per
conversation, signed in with the owner's subscription token. Claude Code sees the tools of the
conversation through an MCP endpoint on the loopback interface and has no others. Its requests wait there
until the widget has run the calls the usual way and sent the results with the next turn.

[`voicebuddy-speech`](server-speech.md) finds the phrases in the sound by its level, recognizes them, and speaks.
`voicebuddy-app` checks token and conversation, adds the voice, the temperature, and the speed of the settings
(`pokkaVoices`, `speechTemperature`, `speechSpeed`), and passes sound on without collecting it. It asks for the health of the
service when a configuration or the settings are requested. Without the service a conversation with Claude does
not start; nothing else takes over.

In the widget, [dialogue.ts](../widget/src/speech/dialogue.ts) decides what becomes a turn and what interrupts an
answer. It hears through a [`Recognizer`](../widget/src/speech/recognizer.ts) and speaks through
[speaker.ts](../widget/src/speech/speaker.ts). The microphone hears the loudspeaker too, so the dialogue compares
what was recognized with the sentences that are being heard ([text.ts](../widget/src/speech/text.ts)).

## Signing in

The settings web service is the client `voicebuddy` of the root capability `homebuddy-single-sign-on`. It has no
password form.

```text
page without a token ── POST /api/auth/refresh ── 200 ──► token in memory
                                               └─ 401 ──► auth.<base>/api/auth/authorize
/auth/callback#code&state ── POST /api/auth/token ──► token in memory and the renewal cookie of this host
```

[session.ts](../web/src/session.ts) alone holds the token and calls `/api/auth/`. It renews the 15-minute token
when less than a minute is left, when the page becomes visible, and once after an API answered 401. Nothing but
the state, verifier, and return section of a sign-in on its way, and the state and section of the last one, is
kept in `sessionStorage`.

`voicebuddy-app` forwards `POST /api/auth/token`, `refresh`, and `logout` to authBuddy with the body, the
`Origin`, the client address that Traefik set (with its own connection added), and of the cookies only
`__Secure-homebuddy-renewal`; it returns status, body, and cookies, and answers 503 when authBuddy does not.
Everything else under `/api/auth/` is 404. Nothing of this is logged or traced. `/auth/callback` serves the
settings page.

The widget is not part of this: it asks the product for the token before each request, so a conversation goes
on with a renewed one, and voiceBuddy keeps none.

## Code

| Folder | Content |
|---|---|
| `server/` | Voice API, settings API, MCP client, provider server halves, SQLite, metrics, traces |
| `widget/` | `<homebuddy-voice>`, conversation state machine, provider browser halves |
| `web/` | Settings web service (React, Vite, Tailwind) |
| `shared/` | Types of the API between server, widget, and UI, and the languages and voices of the speech service |
| `speech/` | The speech service (Python) |
| `egress/` | nginx TCP relay |

Node runs the server's TypeScript directly, so there is no server build.

## Containers and networks

| Container | Memory | Networks |
|---|---|---|
| `voicebuddy-app` | 768 MiB, for up to three Claude Code processes | `homebuddy-edge`, `voicebuddy-identity`, `voicebuddy-embed`, `voicebuddy-metrics`, `calendarbuddy-voice`, `voicebuddy-backend` |
| `voicebuddy-speech` | 1536 MiB, six threads | `voicebuddy-backend` |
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
| 8080 (speech) | Recognition, speech, `/healthz` | `voicebuddy-app` |
| 8443 (relay) | TLS to OpenAI | `voicebuddy-app` |
| 8444 (relay) | TLS to Anthropic | `voicebuddy-app` |

## Data

SQLite in the volume `voicebuddy-data`: settings, provider keys and tokens (AES-256-GCM, key derived from
`VOICEBUDDY_SECRETS_KEY`), prices, product switches, sessions, and token counts with estimated cost.
Usage older than 13 months is deleted. No audio, transcripts, tool arguments, tool results, or tokens
are stored or logged. When a conversation fails in the browser, the log line `conversation failed` names a
code from a fixed list, for example `speech-unavailable` for a speech service that does not answer. Open conversations and pending confirmations are held in memory only, so a
restart ends them. The words of a Claude conversation exist only in the memory of its process, which ends
with the conversation or one minute after the maximum duration, and in that of `voicebuddy-speech`, which
forgets a conversation at its end or after one minute without sound.

## A conversation

1. The widget asks `GET /voice/api/config`, shows the first-use notice, and opens the microphone. For Claude
   it checks before that whether the speech service is ready and knows the language.
2. `POST /voice/api/sessions` loads the current product's tools and context over MCP and opens the
   provider session with the user's settings.
3. The provider asks for tool calls; the widget posts them; voiceBuddy calls the product with the
   user's token. A tool that declares a preview tool waits for the user: voiceBuddy calls the
   preview, holds the bound arguments, and runs the real tool after a confirmation. The Claude adapter runs only
   calls of names that it offered; Claude Code answers an invented one, and Claude repeats the call.
4. The widget reports token usage after each response and the end of the conversation. For Claude,
   voiceBuddy records the usage itself.

## Confirmations

| Kind | Declared by | Runs after | Discarded |
|---|---|---|---|
| `critical` | a preview | a press on Confirm | after 60 seconds, or with the conversation |
| `review` | a preview and `homebuddy/confirmation-kind: "review"`, no destructive hint | a press, a spoken agreement, or 15 seconds in which nothing is heard from the user | with the conversation, at the latest one minute after its maximum duration |

`POST /voice/api/sessions/{id}/confirmations/{confirmationId}` takes `confirm` and `by` (`button`, `speech`,
`timeout`; missing means `button`). The server answers 409 to `speech` and `timeout` for a critical
confirmation and keeps it pending, confirms nothing after the conversation has ended, and runs the bound
arguments once. It cannot verify a press or speech; it trusts the user's browser.

The rest is in the widget ([conversation.ts](../widget/src/conversation.ts)):

- In the composed mode the widget asks the user itself to confirm the details, with a fixed sentence, as soon as
  the window opens. The result of the call still goes to the model at once, because Claude Code does not wait
  long for it, but this reply is not spoken.
- In the composed mode the widget itself takes a clear answer, one that holds nothing but agreements or nothing
  but refusals ([`decisionOf`](../widget/src/speech/text.ts)). It confirms or cancels at once, says so with a
  fixed sentence, and tells the model with the next turn. Everything else, such as a correction, is a turn.
- For all other answers, the model confirms with the tool `confirm_actions`, which the widget runs itself. It accepts it only for a
  review, and only if words of the user that began after the window opened have become a turn. In the composed
  mode the latest words that agree or refuse must agree ([`answerOf`](../widget/src/speech/text.ts)): a word of
  agreement that the assistant has not just said, and no refusal, "but", or stop word. A phrase that began
  while the assistant was heard, and was not spoken nearby, agrees only with what follows the whole question.
- The time of a review runs while nobody speaks and nothing runs. When it is over, the widget waits until all
  sound recorded so far has been examined. With OpenAI, which reports no such progress, it gives the report
  of a beginning one more second and waits while the connection is down.
- While a review is open, the [dialogue](../widget/src/speech/dialogue.ts) accepts a single word and a
  refusal, also beside the assistant's voice, but nothing the assistant has just said.
- Once something is noticed from the user (a turn, a lone stop word, a dropped phrase that may be theirs, or
  a phrase with audible sound and no words), time never stores that window: only a spoken yes, Confirm, or
  Cancel decide it, and it ends at the latest with the conversation. A corrected record is a new window.
- If what was noticed is neither a turn nor a stop word, the widget asks once per window, with a fixed sentence
  in the language of the conversation and without a request to the model, whether to save. It tells the model
  with the next turn. A turn is answered by the model, which asks itself.
- With OpenAI the widget has no words: committed speech of the user stops the time, the instructions have the
  model ask once and take a lone stop as a refusal, and agreement cannot be checked in the widget.
- An end that the user asks for, and the end at the daily limit, wait for the review. After the limit no
  answer is requested and nothing is asked; if the user says something then, only a press stores the record.

