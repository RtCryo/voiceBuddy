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

Then open `https://voice.homebuddy.home.arpa`, sign in, and set up a provider. The daily limit
defaults to 1.00 USD.

| | OpenAI | Claude (Anthropic) |
|---|---|---|
| Signs in with | API key, billed by use | Token of your own Claude subscription, uses its limits |
| Hears and speaks | The provider | The browser of each device (Chrome, Edge, Safari, recent Firefox) |
| Receives audio | OpenAI | No homeBuddy container and not Anthropic, but possibly the browser's manufacturer |
| Receives text and looked-up data | OpenAI | Anthropic |

### Claude with your subscription

1. On a computer with [Claude Code](https://code.claude.com/docs/en/setup), run `claude setup-token` and approve it in the
   browser. The token is valid for one year. Do not share it or commit it.
2. In the voice settings, select Claude, save, and enter the token.
3. Choose the answer language. With "Automatic", only the language of the browser is recognized.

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

`npm start` serves the built UI on port 8080 and metrics on port 8081. Signing in and tokens need an
authBuddy; set `AUTH_URL` and `AUTH_JWKS_URI` to reach it. `npm run dev -w web` serves the settings UI
with a proxy to port 8080. The simulated provider costs nothing and is for development only.

| Variable | Default | Meaning |
|---|---|---|
| `VOICEBUDDY_SECRETS_KEY` | none, required | Encrypts stored provider keys (at least 16 characters) |
| `VOICEBUDDY_DB` | `voicebuddy.sqlite` (`/data/voicebuddy.sqlite` in the image) | SQLite file |
| `VOICEBUDDY_PRODUCTS` | empty | `name=mcp-url,...`; user tokens are sent to these addresses only |
| `AUTH_URL` | `http://auth:8080` | authBuddy, for sign-in of the settings UI |
| `AUTH_JWKS_URI`, `AUTH_ISSUER`, `AUTH_AUDIENCE` | authBuddy's JWKS, `homebuddy-auth`, `voicebuddy` | Token validation |
| `OPENAI_RELAY` | unset (direct) | `host:port` of the egress relay |
| `CLAUDE_RELAY` | unset (direct) | `host:port` of the egress relay for Claude |
| `CLAUDE_COMMAND` | `claude` | Program file of Claude Code; on Windows the path of `claude.exe` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | unset (no traces) | OTLP/HTTP collector |
| `PORT`, `METRICS_PORT` | `8080`, `8081` | Listen ports |

## Documentation

Start at the [documentation map](docs/README.md).
