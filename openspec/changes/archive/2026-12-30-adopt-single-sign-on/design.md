# Design

## Context

The flow, cookies, and lifetimes are in the root [design](../../../../../openspec/changes/add-single-sign-on/design.md); the endpoints and answers are in authBuddy's [design](../../../../../authBuddy/openspec/changes/archive/2026-12-30-add-sign-in-service/design.md).

`web/src/api.ts` keeps the token in `sessionStorage` and reads the email from it. The page has no router; its sections are hashes such as `#/conversation`. The server forwards `login` and `register` itself, without `Origin` or cookies, and serves only files that exist, so `/auth/callback` would be 404.

## Goals / Non-Goals

**Goals:** no lost settings, no loops of redirects, a server that forwards no more than necessary.

**Non-Goals:** changes of the widget, a shared package for the products, and signing in from the Vite server.

## Decisions

### 1. One session module owns the token

`web/src/session.ts` takes over from `api.ts`. The module holds token, email, account id, and expiry in memory, and it alone calls `/api/auth/`. At start, the app calls `POST /api/auth/refresh` before it shows anything of the user:

| Answer | Result |
|---|---|
| 200 | The app opens |
| 401 | The browser goes to authBuddy |
| No answer, 429, 5xx | "Sign-in is temporarily unavailable", with new attempts at growing intervals up to 30 seconds and a button |
| Anything else, such as 403 | An error with a button; no redirect, because authBuddy has not said that the user is signed out |

Afterwards it renews when less than one minute is left, when the page becomes visible again, and once after a 401 from an API, whose request it then repeats once. A second 401 is shown as an error, so that a wrongly configured API causes no loop. Callers at the same time wait for the same renewal. The remaining time follows from `expiresInSeconds` and the monotonic clock (`performance.now()`) and is checked again when the page becomes visible, because timers stop while a device sleeps.

### 2. The way to authBuddy and back

The auth host is `auth.` plus the own host name without its first label; the address therefore needs no setting. State, verifier, and return path are stored in `sessionStorage` under `voicebuddy.sign-in` and deleted when the callback page reads them. `/auth/callback` first removes the fragment from the address with `history.replaceState`, compares the state, exchanges the code, and opens the return path in place of itself. Every failure ends on this page with an explanation and "Try again"; nothing starts again by itself.

An exchange that gets no answer is not repeated, because a code is valid once. "Try again" starts a new authorization, which needs no password while the user is signed in.

### 3. Another account

If a renewal returns another `accountId` than before, the page reloads before the new token is used. So no request with the new token fills a page of the former account. The voice assistant's conversation ends with the reload.

### 4. Callback and hash routes

The server answers `GET /auth/callback` with the settings page. The code arrives in the fragment, where the sections are too, so the page looks at the path before it reads the hash as a section. The return path is one of the four sections; everything else opens Voice model. The email comes from the answers of authBuddy instead of the token.

### 5. The server forwards three actions

`POST /api/auth/token`, `refresh`, and `logout` go to authBuddy with the body as received, `Origin`, the client address as today, and of the cookies only `__Secure-homebuddy-renewal`. Status, body, `Set-Cookie`, `Cache-Control`, and `Retry-After` go back. `refresh` and `logout` have no body; an empty body with the JSON content type must not lead to 400, as Fastify's parser would answer.

If authBuddy does not answer within 10 seconds, the server answers 503, which the page treats as unavailable and never as signed out. Cookies, codes, and verifiers are written to no log or trace; the present rule against tokens covers them, and a test proves it.

### 6. Signing out

After 204 the page discards the session and goes to authBuddy. Otherwise it stays and says that the user is still signed in, with "Try again". A page that the browser restores from its back/forward cache hides its content until a renewal has succeeded.

## Risks / Trade-offs

- [Saving settings is repeated after 401] → The server checks the token before it stores anything, and the version of the settings refuses an outdated save.
- [A key that was typed but not saved is lost with a reload for another account] → Intended: input of one account must not be saved by another.
- [Blocked cookies: every start leads to authBuddy and back] → After a successful exchange the page opens with the token in memory. Each reload then takes the detour, but no loop arises.

## Migration Plan

Released after authBuddy's new version runs. Users sign in once at the auth host. Old tokens are deleted from `sessionStorage` at the first start. **Rollback:** set the previous `VOICEBUDDY_VERSION`; its form works until authBuddy's `remove-direct-sign-in`.
