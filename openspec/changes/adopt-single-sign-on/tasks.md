# Tasks

## 1. Preparation

- [ ] 1.1 Confirm that authBuddy's `add-sign-in-service` and the root part run in the installation, and that `adopt-calendar-ui-style` is not in progress here. Create the branch `adopt-single-sign-on` from the updated `main`. Verify that the auth host opens and that no other change has added a requirement with a name used here.

## 2. Session

- [ ] 2.1 Implement the session module by design decision 1. Verify with tests and simulated time: start with 200, 401, 403, 429, 503, and no answer; renewal before expiry, on visibility, and after sleep; ten callers with one request; and a 401 that a second attempt does not cure.
- [ ] 2.2 Implement the way to authBuddy and the callback page by design decision 2. Verify with tests: PKCE against the published example of RFC 7636, both groups of hosts, every return path, foreign and malformed return paths, a missing or wrong state, a failed exchange, no answer, and that the code is gone from address and history.
- [ ] 2.3 Reload when the account changes, by design decision 3. Verify with a test that no request with the new token was sent before.
- [ ] 2.4 Delete the tokens of earlier versions at the start. Verify with a test that neither `localStorage` nor `sessionStorage` holds a token before, during, and after signing in.

## 3. User interface

- [ ] 3.1 Use the module in `api.ts` and `App.tsx`, handle the callback path before the hash (design decision 4), and remove `SignIn.tsx` with its styles. Verify with tests every scenario of the two requirements for signing in and renewal, for all four sections, including unsaved settings and a typed key across a renewal and an outage.
- [ ] 3.2 Implement signing out by design decision 6. Verify with tests: 204, 503, no answer, two clicks, and a page restored by the back button.
- [ ] 3.3 Confirm that the widget is unaffected. Verify that the diff contains nothing under `widget/` or `shared/` and that its tests pass.

## 4. Proxy

- [ ] 4.1 Forward the three actions in `server/src/app.ts` and serve the callback page by design decisions 4 and 5. Verify with tests against a stand-in for authBuddy: headers, only the one cookie, several `Set-Cookie` headers, requests without a body, 401, 403, 429 with `Retry-After`, 503, a timeout, other actions and methods with 404, and captured logs and spans without any of the values.

## 5. Documentation

- [ ] 5.1 Update `README.md` (local development, signing in), `web/DESIGN_SYSTEM.md`, `docs/ARCHITECTURE.md`, and `docs/README.md`. Verify that no text describes an own form or a stored token and that all links resolve.

## 6. Completion

- [ ] 6.1 Run lint, type check, all tests, the build, and `openspec validate adopt-single-sign-on --strict`. Verify that all pass.
- [ ] 6.2 With the owner's consent, build and start the local stack. Verify in the browser under both groups of hosts: requested section, new tab, reload, two accounts in two tabs, signing out, and a restart of authBuddy with unsaved settings.
- [ ] 6.3 In the same stack, search logs and traces for the cookie, code, verifier, and token of the test. Verify that none is found.
- [ ] 6.4 Archive the change, then open the pull request.
