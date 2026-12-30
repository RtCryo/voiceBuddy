# Proposal

## Why

The settings pages have their own sign-in form and keep a 24-hour token in the browser's storage. The root change [`add-single-sign-on`](../../../../../openspec/changes/add-single-sign-on/proposal.md) moves signing in to authBuddy and keeps users signed in. This change is voiceBuddy's part.

## What Changes

- A user without a sign-in is sent to authBuddy and returns to the same section of the settings.
- The token lives in memory only and is renewed without interrupting the user. Unsaved settings stay.
- Signing out ends the sign-in of all products in this browser. If that fails, the user is told.
- The sign-in form is removed.
- **BREAKING:** the server forwards only the exchange, renewal, and sign-out to authBuddy, now with cookies and origin. `/api/auth/login` and `/api/auth/register` on the voice host answer 404.
- The widget and the embedding contract stay as they are. The products give the widget its token.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `settings-service`: signing in through authBuddy, renewal, and signing out everywhere replace the own form.

## Impact

- `web/src/` (`api.ts`, `App.tsx`, `SignIn.tsx`, shell), `server/src/app.ts` with tests, and documentation.
- Checking tokens, settings, conversations, and the widget do not change.
- **Order:** after authBuddy's [`add-sign-in-service`](../../../../../authBuddy/openspec/changes/archive/2026-12-30-add-sign-in-service/proposal.md) and the root part run in the installation. [`adopt-calendar-ui-style`](../2026-12-30-adopt-calendar-ui-style/proposal.md) also changes the shell; the two run one after the other, preferably that one first.
- **Overlap:** [`add-server-speech`](../2026-12-30-add-server-speech/proposal.md) and [`add-review-confirmation`](../2026-12-30-add-review-confirmation/proposal.md) also edit `server/src/app.ts`, in other places. Whichever is merged later rebases. This change adds requirements to `settings-service` and modifies none, so the order of archiving does not matter.
- **Local development:** the Vite server cannot sign in on its own host; signing in works in the stack started with `homebuddy up --build`.
