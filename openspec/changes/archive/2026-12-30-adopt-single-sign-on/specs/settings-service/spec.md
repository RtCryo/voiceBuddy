# Spec Delta

## ADDED Requirements

### Requirement: Users sign in through authBuddy
The settings pages SHALL obtain its token as the root capability `homebuddy-single-sign-on` defines, as client `voicebuddy` with the callback page `/auth/callback`, and SHALL NOT offer forms for signing in or creating an account. The section that was requested SHALL open afterwards. The callback page SHALL remove the code from the address before it uses it. If signing in fails, it SHALL explain so and offer to try again, and SHALL NOT start again by itself.

#### Scenario: Requested page
- **WHEN** a visitor without a sign-in opens `#/costs`
- **THEN** authBuddy's sign-in page opens, and after signing in the browser shows `#/costs`

#### Scenario: Unknown section
- **WHEN** the stored return path is not one of the four sections
- **THEN** Voice model opens and no other site

#### Scenario: Exchange fails
- **WHEN** the code has expired or the state does not match
- **THEN** the page explains that signing in did not work and offers to try again, and nothing is repeated without the user

#### Scenario: Back button after signing in
- **WHEN** a user presses back right after signing in
- **THEN** the callback page does not appear and no code is used twice

### Requirement: The session is renewed without interrupting the user
The settings pages SHALL keep the token only in memory and SHALL renew it as `homebuddy-single-sign-on` defines, before it expires, when the page becomes visible again, and once when an API answers 401, repeating that request once. Simultaneous requests SHALL share one renewal. While authBuddy cannot be reached, an open page SHALL stay with its input, and a page being opened SHALL say that signing in is temporarily unavailable and try again. When a renewal returns another account, they SHALL discard everything of the former account before they use the new token. Tokens that earlier versions left in browser storage SHALL be deleted at the start.

#### Scenario: Unsaved settings
- **WHEN** a user changes settings, waits for 40 minutes, and saves
- **THEN** they are saved without a sign-in page, a reload, or lost input

#### Scenario: authBuddy unavailable at the start
- **WHEN** a user opens the app while authBuddy restarts
- **THEN** the page says that signing in is temporarily unavailable, and opens by itself when authBuddy is back

#### Scenario: Request with an expired token
- **WHEN** several API requests get 401 at the same time and the sign-in is active
- **THEN** one renewal follows, each request is repeated once, and the user notices nothing

#### Scenario: API refuses new tokens
- **WHEN** an API also answers 401 to the repeated request
- **THEN** the page shows an error and does not redirect in a loop

#### Scenario: Another account signed in
- **WHEN** another account has signed in through a second tab and this tab renews
- **THEN** it loads again for the new account, and no data or input of the former one is stored under the new account

### Requirement: The server forwards only exchange, renewal, and sign-out
Under `/api/auth/`, the server SHALL forward only `POST` requests to `token`, `refresh`, and `logout` to authBuddy and answer everything else with 404. It SHALL pass on the `Origin` header, the client address, and the renewal cookie, but no other cookie, and SHALL return authBuddy's status, body, and cookies unchanged. When authBuddy does not answer, it SHALL respond 503 and never 401. Cookies, codes, and PKCE verifiers SHALL appear in no log, trace, or metric.

#### Scenario: Password through the voice host
- **WHEN** a client posts credentials to `/api/auth/login` or `/api/auth/register`
- **THEN** the response is 404 and authBuddy receives nothing

#### Scenario: Renew
- **WHEN** a browser renews its token
- **THEN** authBuddy receives the renewal cookie, the origin, and the client's address

#### Scenario: authBuddy does not answer
- **WHEN** authBuddy is stopped and a page renews its token
- **THEN** the response is 503, and the page keeps its input and tries again

### Requirement: Users can sign out of all products
The settings pages SHALL offer a sign-out action that ends the sign-in at authBuddy for all products in this browser, discards the session and the settings shown, and opens the sign-in page. When authBuddy cannot be reached, the page SHALL say that the user is still signed in.

#### Scenario: Sign out
- **WHEN** a signed-in user activates sign-out
- **THEN** the sign-in page opens, and the settings are not reachable without signing in again

#### Scenario: Signing out fails
- **WHEN** authBuddy cannot be reached
- **THEN** the page stays, says that the user is still signed in, and offers to try again

#### Scenario: Back after signing out
- **WHEN** a user presses the browser's back button after signing out
- **THEN** no data of the account is shown
