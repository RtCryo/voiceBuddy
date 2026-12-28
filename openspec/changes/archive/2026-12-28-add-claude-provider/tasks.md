# Tasks

Work on the branch `add-claude-provider`. Calls to the real Claude use the owner's subscription and need their consent.

## 1. Trial with real speech

- [x] 1.1 Build a throwaway page in `spike/` with browser recognition, `claude-haiku-5-5` through a local server, two fake tools, and browser speech. Verify that a spoken command calls a tool and the answer is spoken.
- [x] 1.2 With the owner, try Russian in Chrome on one computer, with and without headphones. Record in design.md: recognition errors, time from end of speech to start of speech, whether interruption works, whether the assistant hears itself, the end-of-turn pause, and cost. (Narrowed at the owner's request: German, English, phones, and tablets were not tried and stay open in design.md.)
- [x] 1.3 Use `claude-sonnet-5-6` once in the local stack and record the difference in cost. (Narrowed at the owner's request: the commands differed from those given to Haiku, and speed and accuracy were not compared.)
- [x] 1.4 Ask the owner to decide: continue, change the default model, or stop. Record the decision in design.md, and do not start section 2 without it.

## 2. Shared types and server

- [x] 2.1 Extend `shared/types.ts` with the `text-turns` offer and connection, turn input and stream events, and `speech`, `language`, and `credential`. Verify that type checking passes for all workspaces.
- [x] 2.2 Implement `claude-bridge.ts`: tools as an MCP endpoint and the proxy to the relay, both on the loopback interface. Verify that another host is refused.
- [x] 2.3 Implement `claude.ts`: process, environment, models, voice, prices, test, and error messages. Verify with a fake Claude Code that the contract tests pass, that no secret of the server reaches it, and that no message contains the token.
- [x] 2.4 Implement turns by the rules of design decision 3. Verify text, several calls, missing results, words together with results, abort, refusal, failure, and changed tools.
- [x] 2.5 Add `POST /voice/api/sessions/:id/turns` with streaming, one turn at a time, abort, ownership, and the daily limit. Verify each scenario of the `voice-sessions` delta, including 404 for another account and refusal for another kind of provider.
- [x] 2.6 Record usage on the server and refuse widget reports for these conversations. Verify the `usage-limits` scenarios, with cached tokens and an aborted turn.
- [x] 2.7 End the process at the end and by timer. Verify with a fake clock, and search logs, metrics, and the database for words of a Claude conversation.
- [x] 2.8 Update `instructions.ts` for text that is read aloud and for the recognition language, register the adapter in `main.ts`, and return `speech` and `language` from `/config`. Verify with the instruction and settings tests.
- [x] 2.9 Log a code when a conversation fails in the browser. Verify that every code comes from the fixed list and that other text is not logged.

## 3. Widget

- [x] 3.1 Implement `widget/src/provider/claude.ts` with recognition, sentence-wise speech, end of turn, restart, echo filter, interruption, and waiting words. Verify every scenario of "The browser hears and speaks for Claude" with fake speech functions, and add it to the browser contract tests.
- [x] 3.2 Add the `limit` event, the choice of who opens the microphone, and the check of the browser's abilities to the controller. Verify that no microphone or session is requested when recognition is missing or denied, and that the existing OpenAI tests pass unchanged.
- [x] 3.3 Show the notice that fits the provider. Verify that it appears again after a change of provider.
- [x] 3.4 Load the Claude half on demand in `element.ts`. Verify in the build output that the size of `widget.js` grows only by the checks and texts.

## 4. Settings page

- [x] 4.1 Show the source of the token and the notes on browser speech for the provider selected in the form. Verify with component tests and in the browser at 360 px and 1440 px.
- [x] 4.2 Verify in the browser that switching between OpenAI and Claude keeps key and token and shows the right models, voice, and prices.

## 5. Deployment and documentation

- [x] 5.1 Add port 8444 to `egress/nginx.conf`, `CLAUDE_RELAY` and the new limits to `docker-compose.yml`, Claude Code to the `Dockerfile`, and both to `.github/workflows/ci.yml`. Verify that the CI steps that run locally pass, that Claude Code starts in the container, and that each port reaches only its own host. (The CI check itself runs on the pull request and has to pass before the merge; the image job was not run as CI runs it.)
- [x] 5.2 Update `docs/ARCHITECTURE.md`, `docs/adding-a-provider.md` (providers called by the server, browser speech), `docs/README.md`, and `README.md`. Verify that all links resolve.

## 6. Completion

- [x] 6.1 Run lint, type check, all tests, and `openspec validate add-claude-provider --strict`. Verify that all pass.
- [x] 6.2 With the owner's consent, run the calendar commands against the local stack with Claude: create, change, find, delete three with confirmation, spoken "yes", interruption, silence, and limit. Verify that the token works through the relay, measure the memory of the container with three conversations, and record the result in design.md.
- [x] 6.3 Archive the change, then open the pull request.
