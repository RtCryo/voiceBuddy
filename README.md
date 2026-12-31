# voiceBuddy

Voice control for [homeBuddy](https://github.com/RtCryo/homeBuddy). A signed-in user talks to a
product; voiceBuddy lets a realtime speech model act on that product through the product's MCP tools
and asks for confirmation on screen before anything is deleted or widely changed.

It consists of:

- `<homebuddy-voice>`, the element that products embed (`/voice/widget.js`);
- the voice API (`/voice/api/`), which opens provider sessions, runs tool calls, and answers turns with Claude;
- the settings web service at `voice.<HOMEBUDDY_DOMAIN>`: key or token, model, voice, limits, costs.

## Run it in the central stack

From the homeBuddy root workspace:

```bash
scripts/homebuddy.sh up
```

Then open `https://voice.homebuddy.home.arpa` (or `https://voice.localhost` on the computer itself), sign in,
and set up a provider. The daily limit defaults to 1.00 USD.

Signing in happens at authBuddy, at `auth.<HOMEBUDDY_DOMAIN>`: the settings have no password form of their own.
One sign-in opens every homeBuddy product in that browser and lasts 30 days without use, at most 90 days.
**Sign out** ends it for all products. This needs authBuddy 2.2.0 or later.

The settings offer two modes: **OpenAI**, where one model hears and speaks, and **Claude**, where homeBuddy itself
[recognizes speech and speaks](docs/server-speech.md) on the computer that runs it, and Claude answers as text
(English, Russian, Ukrainian, German, French). It works the same on every device with a current browser.

| | OpenAI | Claude (Anthropic) |
|---|---|---|
| Signs in with | API key, billed by use | Token of your own Claude subscription, uses its limits |
| Hears and speaks | The provider | The homeBuddy computer, with about 1.4 GiB of memory; its processor needs AVX2 |
| Receives audio | OpenAI | Nobody; it does not leave the home network |
| Receives text and looked-up data | OpenAI | Anthropic |

### Claude with your subscription

1. On a computer with [Claude Code](https://code.claude.com/docs/en/setup), run `claude setup-token` and approve it in the
   browser. The token is valid for one year. Do not share it or commit it.
2. In the voice settings under **Voice model**, select the mode Claude, enter the token below the model, and save.
3. Choose the language under **Conversation**. "Automatic" means the language of the browser.
4. Under **Voice model**, choose the voice, its temperature, and its speed, and listen to a sample.

The subscription is for your own use. Anthropic's
[terms](https://code.claude.com/docs/en/legal-and-compliance) do not allow using it on behalf of other people. The costs
shown for Claude are what the API would charge; the subscription is not billed per token. How Anthropic may
use your conversations follows the privacy settings of your claude.ai account.

## Develop

Node 26 (24 or later works) and npm.

```bash
npm ci
npm run lint
npm test
npm run build
VOICEBUDDY_SECRETS_KEY=local-development-only VOICEBUDDY_SIMULATED_PROVIDER=true npm start
```

`npm start` serves the built UI on port 8080 and metrics on port 8081. Tokens need an authBuddy; set
`AUTH_URL` and `AUTH_JWKS_URI` to reach it. `npm run dev -w web` serves the settings UI with a proxy to port
8080, for working on its layout: signing in does not work there or on `npm start` alone, because authBuddy
accepts only the products' own HTTPS hosts. To sign in with a local build, start the stack from the homeBuddy
root with `scripts/homebuddy.sh up --build`. The simulated provider costs nothing and is for development only.

| Variable | Default | Meaning |
|---|---|---|
| `VOICEBUDDY_SECRETS_KEY` | none, required | Encrypts stored provider keys (at least 16 characters) |
| `VOICEBUDDY_DB` | `voicebuddy.sqlite` (`/data/voicebuddy.sqlite` in the image) | SQLite file |
| `VOICEBUDDY_PRODUCTS` | empty | `name=mcp-url,...`; user tokens are sent to these addresses only |
| `AUTH_URL` | `http://auth:8080` | authBuddy, for single sign-on of the settings UI |
| `AUTH_JWKS_URI`, `AUTH_ISSUER`, `AUTH_AUDIENCE` | authBuddy's JWKS, `homebuddy-auth`, `voicebuddy` | Token validation |
| `OPENAI_RELAY` | unset (direct) | `host:port` of the egress relay |
| `CLAUDE_RELAY` | unset (direct) | `host:port` of the egress relay for Claude |
| `SPEECH_URL` | `http://voicebuddy-speech:8080` | The speech service for Claude |
| `CLAUDE_COMMAND` | `claude` | Program file of Claude Code; on Windows the path of `claude.exe` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | unset (no traces) | OTLP/HTTP collector |
| `PORT`, `METRICS_PORT` | `8080`, `8081` | Listen ports |

## Documentation

Start at the [documentation map](docs/README.md).
