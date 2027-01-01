# settings-service Specification

## Purpose
Defines the settings web service at the voice host, its API, sign-in, and key protection.

## Requirements

### Requirement: Signed-in users manage all settings
The web service SHALL let any signed-in homeBuddy account read and change: voice control on or off, mode, model and voice of the all-in-one mode, assistant and model of the composed mode, Pokka voice per language and their temperature, language, silence timeout (default 30 seconds), maximum duration (default 10 minutes), daily limit (default 1.00 USD), limit time zone (default `Europe/Berlin`), prices per model, and which registered products may be used. It SHALL sign in through `/api/auth/`, forwarded to authBuddy with the client address. `/api/settings` and `/api/usage` SHALL require the audience `voicebuddy`.

#### Scenario: Without a sign-in
- **WHEN** a client without a valid token calls any settings or usage API
- **THEN** it receives 401 and no data

#### Scenario: Invalid value
- **WHEN** a negative limit or unknown time zone is saved
- **THEN** the response names the field and nothing changes

#### Scenario: Lost update
- **WHEN** two users save settings from the same earlier version
- **THEN** the second save receives 409

#### Scenario: Invalid browser voices
- **WHEN** a page opened before the update sends voices of browsers or a recognition, valid or not
- **THEN** they are ignored without an error, and the other settings are saved

#### Scenario: Request without browser voices
- **WHEN** settings are saved that were stored with voices of browsers and a recognition before the update
- **THEN** these stay stored without effect, for a return to the previous release

#### Scenario: Settings from before the modes
- **WHEN** stored settings name a provider but no mode
- **THEN** OpenAI is read as the all-in-one mode and Claude as the composed mode, with the stored model, and keys and prices stay

#### Scenario: Page from before the update
- **WHEN** a page that was opened before the update saves settings without a mode
- **THEN** the response asks to reload the page and nothing changes

#### Scenario: Language that the recognition lacks
- **WHEN** the composed mode is saved with a fixed language other than English, Russian, Ukrainian, German, and French
- **THEN** the response names the language field and nothing changes

#### Scenario: Return to the previous release
- **WHEN** the previous release reads settings saved by this one
- **THEN** it uses the provider, model, and voice of the mode that was active, and the recognition and browser voices that were stored before the update

### Requirement: The page shows state
The page SHALL show for each registered product whether its tools are reachable, the cost of today and of the current month per day and product labelled as estimates, and when and by which account the settings were last changed. It SHALL NOT offer to edit product addresses. It SHALL use the voiceBuddy palette per `homebuddy-ui-family` and work at 360 px and 1440 px.

#### Scenario: Product down
- **WHEN** a product's MCP endpoint does not answer
- **THEN** the page marks it as not reachable

### Requirement: API keys are write-only and encrypted
`PUT /api/settings/keys/{provider}` SHALL store the key encrypted with AES-256-GCM under a key derived from `VOICEBUDDY_SECRETS_KEY`. No API SHALL return it; only whether it is set and its last four characters. `DELETE` SHALL remove it. `POST /api/settings/test` SHALL report whether the provider accepts the key and model. The key SHALL NOT be logged.

#### Scenario: Enter and test
- **WHEN** a user saves a key and runs the test
- **THEN** the page reports the provider's verdict and later shows only "set" and four characters

#### Scenario: Secrets key changed
- **WHEN** the stored key cannot be decrypted
- **THEN** voice control reports that it is not set up and the page asks for the key again

### Requirement: The page offers the two modes
The page SHALL let the user choose between "OpenAI" and "Claude". Voice model SHALL show the model of the chosen mode, and Conversation the settings of the saved mode: the voice for the first; the voice, the temperature, and the speed for the second. It SHALL keep the choices of the other mode, also when they were changed before saving. The key and its test SHALL stand below the model and be those of the provider selected there, also before the selection is saved; saving the key SHALL NOT discard unsaved choices. A saved key SHALL be shown by its last characters with controls to test, replace, and remove it, and its field only while a key is missing or being replaced. The prices SHALL be those of the saved mode.

#### Scenario: Change the mode
- **WHEN** a user selects "Claude"
- **THEN** the page shows its model with the last saved choice and its token in place of those of OpenAI, and nothing is saved yet

#### Scenario: Key missing for the mode
- **WHEN** a user selects a mode whose provider has no stored key
- **THEN** the field for its key or token appears below the model, and it can be saved and tested before the mode is saved

#### Scenario: Replace a key
- **WHEN** a user chooses to replace a saved key and cancels
- **THEN** the saved key is shown as before and still in use

### Requirement: The page is divided into sections
The page SHALL offer four sections in its main navigation: Voice model (voice control on or off, mode, model, and the key), Conversation (language, voice, temperature, speed, silence timeout, maximum duration), Products, and Costs (spending, daily limit and its time zone, prices). Each form SHALL have its own Save button. The navigation SHALL show at Voice model whether a conversation could start with the saved settings.

#### Scenario: Not set up
- **WHEN** voice control is off or the saved mode has no key
- **THEN** Voice model is marked as not ready, in a way that does not rely on color alone for assistive technology

#### Scenario: Former usage address
- **WHEN** a user opens the address of the former usage view
- **THEN** the Costs section is shown

### Requirement: The voice of Claude's answers is chosen on the page
When the composed mode is saved, Conversation SHALL offer the Pokka voices of `server-speech`, their temperature, and their speed, and no other choice about recognition or speech. For each language of the service exactly one voice SHALL be selected: `en-us-f` for English, `ru-f` for Russian, `uk` for Ukrainian, `de` for German, and `fr` for French until a user chooses another. The page SHALL show the choice for the fixed language, or for the browser's language when the language is automatic. Voices SHALL be named so that they can be told apart without knowing their identifiers, such as "Female" and "Male". The temperature SHALL range from 0 to 1.5 in steps of 0.1, with 0.3 as the default; the ends of its slider SHALL say that a low value sounds even and a high one livelier, but with more slips. The speed SHALL range from 0.7 to 1.5 in steps of 0.1, with 1.0, the speed of the voice itself, as the default, and the pitch SHALL stay the same. One temperature and one speed SHALL apply to all voices. Voice, temperature, and speed SHALL apply to every device from the next conversation. The page SHALL play a sample with the shown voice, temperature, and speed, with a text that voiceBuddy sets and that contains no personal data. The server SHALL reject values that are not offered and name the field. A save without these fields SHALL keep the stored values.

#### Scenario: Choose a voice
- **WHEN** a user selects "Male" for Russian and saves
- **THEN** the next conversation in Russian is spoken with it on every device, and the voices of other languages stay

#### Scenario: Nothing chosen
- **WHEN** nobody has chosen a voice
- **THEN** a conversation in Russian is spoken with `ru-f` at the temperature 0.3 and the speed 1.0

#### Scenario: Listen before saving
- **WHEN** a user selects a voice, moves the sliders, and plays the sample
- **THEN** it is spoken with the shown voice, temperature, and speed, and nothing is saved

#### Scenario: Language with one voice
- **WHEN** the language is German
- **THEN** the page names its voice without a list to choose from and says that it is the only one, and the temperature, the speed, and the sample can be used

#### Scenario: Invalid value
- **WHEN** a request contains a voice that is not offered for its language, or a temperature that is no number, below 0, or above 1.5, or a speed that is no number, below 0.7, or above 1.5
- **THEN** it is rejected with an error for this field, and nothing is saved

#### Scenario: Speech service not available
- **WHEN** the speech service does not answer
- **THEN** the page says so, the sample is not played, and all settings can be saved

#### Scenario: OpenAI selected
- **WHEN** the all-in-one mode is saved
- **THEN** Conversation shows OpenAI's voices as before and neither temperature nor speed

#### Scenario: Stored without a speed
- **WHEN** the settings were saved by a version without the speed
- **THEN** the speed is 1.0 and nothing has to be done

### Requirement: The page explains what a mode needs
For the selected provider the page SHALL say what it signs in with and how to get it. For Claude it SHALL say that the subscription is for the owner's personal use. For the composed mode it SHALL also say that speech stays on the homeBuddy computer and only text goes to Claude. Where the language is automatic, it SHALL say that this means the browser's language and which one that is, and for a language homeBuddy does not know it SHALL say so.

#### Scenario: Claude selected
- **WHEN** a user selects the composed mode with Claude in the settings
- **THEN** the page names `claude setup-token` as the source of the token and says where speech and text go before the settings are saved

#### Scenario: Keys of several providers
- **WHEN** a user changes from the all-in-one to the composed mode, saves a Claude token, and changes back
- **THEN** both keys are still stored, and each conversation uses the key of the provider of the mode selected at its start

### Requirement: The settings pages use the shared shell
The settings pages SHALL use the shell and controls defined by the root capability `homebuddy-ui-family`, with the voiceBuddy brand, the plum palette, and the four sections as navigation. Whether a conversation could start SHALL be visible and announced at Voice model in the expanded and the collapsed sidebar and in the narrow strip, and SHALL NOT depend on color alone. At 680 px or less the brand SHALL be reduced to its mark.

#### Scenario: Not ready with a collapsed sidebar
- **WHEN** the saved mode has no key and the sidebar is collapsed
- **THEN** the icon of Voice model shows that it is not ready, and its accessible name and tooltip say so

#### Scenario: Phone
- **WHEN** a user views the settings at 360 px
- **THEN** the four sections and sign-out are visible as icons in one strip without scrolling

#### Scenario: Change the section
- **WHEN** a user moves from a long section to a short one
- **THEN** sidebar and content keep their horizontal position

### Requirement: Messages do not move the form
Success and error messages that concern a whole page SHALL appear without moving the form or covering its Save button or the focused field, and SHALL be announced to assistive technology. Errors of a single field SHALL be shown at that field.

#### Scenario: Save twice
- **WHEN** a user saves, changes another value, and saves again
- **THEN** the Save button has stayed at its place, and each result was announced

#### Scenario: Long provider message
- **WHEN** testing a key fails with a message of several lines at 360 px
- **THEN** the message can be read completely, and the button that started the test is still reachable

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
