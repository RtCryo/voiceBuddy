# voiceBuddy contributor instructions

This repository is an independent homeBuddy service. Write code, comments, documentation, specifications, and commit messages in English.

Read `docs/ARCHITECTURE.md`, the relevant OpenSpec capability, and the root homeBuddy contract (above all `homebuddy-voice`) before changing authentication, service boundaries, routing, ports, the embedding contract, or shared UI foundations. Cross-service contracts and umbrella rollout plans belong in the root `openspec/`; voiceBuddy behavior belongs here.

Keep `docs/ARCHITECTURE.md` aligned with code and Compose configuration. Keep `docs/README.md` linked to current capabilities, implementation entry points, and archived changes. Validate changes with `openspec validate <name> --strict`.

Implement every change on its own branch named after the change, created from an up-to-date `main`. Never commit feature work to `main`. Open the pull request only after the change is archived.

## Rules

- voiceBuddy holds no product-specific code. It acts on product data only through the products' MCP tools.
- Never commit secrets, `.env`, or API keys. Never store or log audio, transcripts, tool arguments, tool results, user tokens, or API keys.
- Tests use the simulated provider; a test that calls a real provider needs the owner's consent.

The UI follows [`web/DESIGN_SYSTEM.md`](web/DESIGN_SYSTEM.md): the shared anatomy and token names of calendarBuddy's reference, finanzBuddy's data tables, and the voiceBuddy palette.
