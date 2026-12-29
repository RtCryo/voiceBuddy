# Add a provider

A provider has a server half and a browser half. No other code knows the provider.

A provider that hears and speaks itself (`speech: 'provider'`) is offered in the all-in-one mode. One that
works with text (`speech: 'browser'`) is offered as the assistant of the composed mode, where the device
recognizes and speaks. The settings keep one choice for each mode.

1. **Server half**: implement `ProviderAdapter` from
   [types.ts](../server/src/providers/types.ts): models, voices, default prices per million tokens,
   what it signs in with, key test, and opening a session. Errors are `ProviderError` with a message that never holds the key.
2. **Browser half**: implement `ProviderConnection` from
   [types.ts](../widget/src/provider/types.ts) and load it on demand in
   [element.ts](../widget/src/element.ts). Translate the provider's events into `state`,
   `userSpeaking`, `toolCalls` (all calls of one response together), `usage`, and `error` (a code from `FAILURE_CODES`, which is logged, and the text for the user).
   A provider without speech of its own sets `speech: 'browser'` and uses
   [dialogue.ts](../widget/src/speech/dialogue.ts), with the `recognizer` of the options or else the browser's.
   Pass it `browserVoices` from the options, so that it speaks with the preferred voice. The settings page then
   lists the voices of the browser in place of the provider's `voices()`, for which one fixed entry is enough.
3. **Connection type**: if the provider does not use a WebRTC offer, add its type to `Connection` and
   `Offer` in [types.ts](../shared/types.ts). The key must stay on the server.
   If voiceBuddy calls the model itself, use `text-turns` and implement `openConversation`; voiceBuddy then
   streams the answers and records the usage. See [claude.ts](../server/src/providers/claude.ts).
4. **Register** the adapter in [main.ts](../server/src/main.ts).
5. **Egress**: add one port and one fixed host to [nginx.conf](../egress/nginx.conf) and point the
   adapter at it. Let the browser reach the provider as the root capability `homebuddy-voice` states.
6. **Test**: add both halves to the shared contract tests in
   [providers.test.ts](../server/test/providers.test.ts) and
   [providers.test.ts](../widget/test/providers.test.ts). A test that calls the real provider needs
   the owner's consent.

A further recognition implements [Recognizer](../widget/src/speech/recognizer.ts); add it to `Recognition` in
[types.ts](../shared/types.ts), to the settings validation and page, and to the notice in
[element.ts](../widget/src/element.ts). The shared dialogue tests in [claude.test.ts](../widget/test/claude.test.ts)
must pass with it.

The simulated provider ([server](../server/src/providers/simulated.ts),
[browser](../widget/src/provider/simulated.ts)) is the smallest example.
