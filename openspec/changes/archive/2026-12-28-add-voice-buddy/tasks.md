# Tasks

## 1. Spike

- [x] 1.1 With the owner's key and consent, run the throwaway spike of design.md decision D: SDP relay, `gpt-realtime-2.1-mini`, tool calls against a stateless Spring Boot MCP endpoint with a bearer token, adding tools to a running session, a late confirmation result, interruption, and usage with cached tokens. Record requests, events, latency, and cost in design.md and correct the root design where it differs.

## 2. Scaffold

- [x] 2.1 Create the npm workspace of decision A with TypeScript, lint, Vitest, and builds. Verify that `npm run lint`, `npm test`, and `npm run build` pass.
- [x] 2.2 Add the Dockerfile, `docker-compose.yml`, `.env.example`, and `egress/` configuration. Verify that `docker compose config` passes and the image runs as a non-root user with a read-only file system.
- [x] 2.3 Add CI, pull-request title check, release-please, image publication, and Renovate as in calendarBuddy. Verify that `ci` passes on the pull request.

## 3. Server

- [x] 3.1 Database, migrations, token verification, and health. Verify with tests for 401 and migrations.
- [x] 3.2 Settings API, key encryption, key test, and `/api/auth/` forwarding. Verify with tests for validation, lost updates, write-only keys, and that no log contains a key or token.
- [x] 3.3 Provider server contract with the OpenAI and simulated adapters and the versioned instructions. Verify with the shared contract tests.
- [x] 3.4 MCP client and product registry: discovery, filtering, prefixes, `open_product`, unloading, caching, timeout, 401, unavailable product. Verify against two simulated products.
- [x] 3.5 Session API: open, tool calls, confirmation, usage, end. Verify with tests for every scenario of `voice-sessions` and `usage-limits`.
- [x] 3.6 Metrics, traces, and logs. Verify with tests for labels and for the absence of content.

## 4. Widget

- [x] 4.1 State machine with injected connection, microphone, clock, and API client. Verify with tests for every end reason and timer.
- [x] 4.2 Custom element: button, status line, first-use notice, registration, page actions. Verify with tests and an axe check.
- [x] 4.3 Confirmation dialog and result reporting. Verify every confirmation scenario with the simulated provider.
- [x] 4.4 OpenAI browser half (WebRTC), loaded on demand. Verify with the shared contract tests and a manual conversation.

## 5. Settings web service

- [x] 5.1 Sign-in, settings, keys, products, and usage pages with the voiceBuddy palette. Verify with UI tests and in the browser at 360 px and 1440 px.

## 6. Documentation

- [x] 6.1 Write `README.md`, `docs/ARCHITECTURE.md`, `docs/README.md`, the guide for connecting a product, and the guide for adding a provider. Verify that the links resolve and the architecture matches the Compose file.
