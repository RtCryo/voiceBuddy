# voiceBuddy

Voice control for [homeBuddy](https://github.com/RtCryo/homeBuddy). A signed-in user talks to a
product; voiceBuddy lets a realtime speech model act on that product through the product's MCP tools
and asks for confirmation on screen before anything is deleted or widely changed.

It consists of:

- `<homebuddy-voice>`, the element that products embed (`/voice/widget.js`);
- the voice API (`/voice/api/`), which opens provider sessions and runs tool calls;
- the settings web service at `voice.<HOMEBUDDY_DOMAIN>`: provider key, model, voice, limits, costs.

## Run it in the central stack

From the homeBuddy root workspace:

```bash
scripts/homebuddy.sh up
```

Then open `https://voice.homebuddy.home.arpa`, sign in, and save your provider API key. Using the
provider costs money; the daily limit defaults to 1.00 USD.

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
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | unset (no traces) | OTLP/HTTP collector |
| `PORT`, `METRICS_PORT` | `8080`, `8081` | Listen ports |

## Documentation

Start at the [documentation map](docs/README.md).
