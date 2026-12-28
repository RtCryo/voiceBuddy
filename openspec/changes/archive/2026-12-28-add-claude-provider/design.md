# Design

## Context

A provider has a server half (`ProviderAdapter`) and a browser half (`ProviderConnection`); see [adding-a-provider.md](../../../../docs/adding-a-provider.md). With OpenAI, audio and events flow between browser and provider over WebRTC, and voiceBuddy only opens the session. The widget runs tool calls through voiceBuddy, reports usage, and owns timers and the confirmation window.

Claude differs in three ways:

- It has no speech (checked in Anthropic's documentation on 2026-12-28).
- It is stateless: every request carries the whole conversation.
- The owner uses a subscription instead of an API key. Only Claude Code can use one, and the token must not reach the browser.

## Goals / Non-Goals

**Goals**

- Claude as a provider that is selected in the settings and uses the same tools, confirmation, limit, and embedding.
- OpenAI conversations behave exactly as before.
- Audio never passes through a homeBuddy container.

**Non-Goals**

- Speech quality equal to OpenAI Realtime.
- Another speech service, or mixing OpenAI speech with Claude.
- Automatic change of provider when one fails.
- An API key as a second way to sign in, or use by people other than the owner.
- Fallback to another Claude model after a refusal.

## Decisions

### 1. Connection type `text-turns`

`Offer` and `Connection` in `shared/types.ts` get the type `text-turns`. The offer carries the recognition language as a BCP 47 tag, such as `de-DE`; the server passes it to `instructions()` as the answer language unless the settings fix one. `openSession` contacts nobody; `openConversation` starts Claude Code, so that it is ready when the first words arrive. A rejected token shows up in the first turn.

### 2. Claude Code answers, the widget runs the tools

```text
widget ── POST /voice/api/sessions/{id}/turns ──► voicebuddy-app ── stdin/stdout ──► claude -p (one per conversation)
       ◄── event stream: text…, done {calls, limitReached} | error ──    ▲ MCP on loopback      │ HTTPS via loopback proxy
widget ── POST …/tool-calls (unchanged) ──► products                      └──────────────────────┴─► relay :8444 ──► api.anthropic.com
```

- Claude Code runs with `--input-format stream-json`, partial messages, `--effort low`, no built-in tools, no settings files, and no session files. Its only tools come from an MCP endpoint that voiceBuddy serves on the loopback interface under a random path.
- When Claude requests tools, Claude Code calls that endpoint and waits. voiceBuddy ends the turn with all calls of the answer; the widget runs them as before and sends the results with the next turn, which completes the waiting requests. Page actions, `end_conversation`, `cancel_actions`, and the confirmation window therefore work without change. Requests are matched by `claudecode/toolUseId`, which Claude Code sends but does not document.
- The body of a turn is at most 1 MiB, for long results and reports of confirmed actions. It is `{ input: [...] }` with entries `text` (user's words), `result` (`callId`, `output`), and `note` (screen events). The answer is `text/event-stream` with `X-Accel-Buffering: no`, because the products' nginx proxies would otherwise hold it back. The headers are sent as soon as the input is accepted, so the widget knows whether it must send the input again after an interruption.

*Alternatives:* the API with a key, rejected by the owner; the Claude Agent SDK, which starts the same program and adds a dependency; a new process per turn, which loses the conversation and about a second each time.

### 3. Claude Code holds the conversation

- When `open_product` loads or unloads tools, voiceBuddy announces a changed list and waits up to two seconds until Claude Code has read it, before it hands over the results.
- A requested call without a result gets an error result.
- An abort is an `interrupt` request. If Claude Code does not stop within five seconds, the process is killed and the conversation ends.
- Words that arrive with results: the results are handed over first. As soon as the next answer begins, so that Claude has read them, that answer is interrupted and the words are sent. Interrupting earlier could make Claude believe that a completed change did not happen.
- Notes are user messages marked as screen events, because confirmation results contain product data and should not have system authority.

The process ends at `end`, by a timer one minute after the maximum duration for pages that vanish, and at shutdown. The conversation record stays, as today, so late reports still work. At most three processes run at a time.

### 4. Sign-in and isolation

- The owner creates a token with `claude setup-token` (valid for one year) and saves it in the settings, where it is encrypted like the other keys. Claude Code gets it as `CLAUDE_CODE_OAUTH_TOKEN`.
- Claude Code gets a fixed list of environment variables, never voiceBuddy's own, and a temporary folder that is deleted afterwards. In the container this folder is in memory.
- Updates, telemetry, and other optional connections are switched off. `HTTPS_PROXY` leads to a proxy on the loopback interface that forwards only `api.anthropic.com:443` to the relay. TLS is not opened, so Claude Code verifies the certificate itself.
- Error messages come from a fixed list; text of Claude Code is never passed on or logged.
- The test sends one short request, because there is no free check for a token.
- `refusal` becomes a fixed short sentence for English, German, and Russian, with English for other languages.

**Default model:** `claude-haiku-5-5`, the fastest one and the lightest on the subscription's limits. Voice commands are short tool tasks.

| Model | Input | Cached input | Output (USD per million tokens) |
|---|---|---|---|
| `claude-haiku-5-5` | 0.10 | 0.01 | 0.50 |
| `claude-sonnet-5-6` | 2.00 | 0.10 | 10.00 |
| `claude-opus-5-6` | 4.00 | 0.20 | 20.00 |

### 5. Usage is recorded where it is measured

voiceBuddy records each answer from the numbers in Claude Code's output, with its own sequence number, and returns `limitReached` at the end of the turn. The browser half passes this on through a new event `limit`, which ends the conversation the same way as a usage answer does today. `/usage` answers 409 for these conversations. An aborted answer is recorded with the numbers received until then.

The subscription is not billed per token. The amounts at API prices keep the daily limit meaningful as a brake; the subscription's own limits apply in addition and are reported when reached. Cache writes are priced as normal input.

### 5a. Failures in the browser leave a code in the log

Recognition and speech output run in the browser, so the server cannot see why they fail. The report at the end of a conversation carries a code from `FAILURE_CODES` in `shared/types.ts`, and the server writes it to the log with product and provider. The browser is not trusted to send only codes: anything else becomes `unknown`. A failure before the session is opened, such as a denied microphone, is only shown to the user, because there is no conversation to report on.

### 6. Browser speech

- **Recognition:** `SpeechRecognition` or `webkitSpeechRecognition`, continuous, with interim results, restarted when the browser ends it. Compatibility data (MDN, 2026-12-28) lists Chrome, Edge, and Safari with the prefix, and Firefox from version 160. The widget checks for the function, never for a browser name.
- **On-device recognition:** used when `available()` reports the language as installed. Nothing is downloaded without being asked.
- **Microphone:** recognition opens it itself. A provider therefore states whether the controller calls `getUserMedia`; for Claude it does not, because two users of the microphone conflict on some phones. Recognition starts before the session is opened, so a denied microphone opens no session.
- **End of a turn:** 800 ms without new words, without waiting for the final result. The second trial showed that 600 ms split sentences.
- **Errors:** recognition starts again after a `network` error, after 0.5, 1, 2, and 4 seconds; the fifth error without a recognized word in between ends the conversation. The second trial in the local stack showed that four quick attempts did not bridge an outage.
- **Speaking:** `speechSynthesis`, sentence by sentence while text arrives. It is unlocked with an empty utterance in the button press, which Safari needs. A voice with `localService` is preferred, so that answers do not go to another company.
- **Interruption and echo:** recognition stays on while speaking. Recognized words that match the sentence being spoken are dropped. After speech has ended, and only if the microphone picked up none of it, only words that repeat its end are dropped, so that a quick reply such as "um 11" survives; a reply that repeats the very end is still lost. Other words stop speech and abort the turn. A lone word is mostly noise and is ignored while an answer is spoken or awaited, unless it is a stop word such as "stop", "warte", or "стоп". A stop word alone sends no turn. The next turn starts with a note naming the last sentence spoken.
- **Words during a tool call** wait and are sent with the results.

`VoiceConfig` gets `speech: 'provider' | 'browser'` and `language`, so the widget can check the browser and show the right notice before anything else. The consent key already contains the provider, so the notice appears again for Claude.

### 7. Egress

nginx gets `listen 8444` and a `$server_port` map entry for `api.anthropic.com`; the Compose file sets `CLAUDE_RELAY: voicebuddy-egress:8444`. Networks and members do not change, so the hardening check of the root stays as it is.

## Risks / Trade-offs

- [Browser speech was rejected once] → Tried with the owner before the build.
- [Echo of the assistant's voice, especially on phones without headphones] → Text comparison, tried in the spike. If interrupting cannot be made reliable, the owner decides, since the root contract requires it.
- [Mixed languages: "automatic" cannot detect the spoken language] → The settings page says so and offers a fixed language.
- [Longer pause before answers: end of speech, Claude, and speech start in sequence] → Low effort, streaming, first sentence spoken at once. The spike records the median next to OpenAI's 470 ms.
- [Audio goes to the browser's manufacturer, whose terms homeBuddy cannot control] → Stated in the notice, the settings, and the README; on-device recognition where installed.
- [Conversation text now passes through voiceBuddy] → Memory only, dropped at the end, and covered by the test that searches logs and metrics for content.
- [Claude Code's messages and options may change] → The version is pinned in the image; a new version needs the check in task 6.2.
- [The subscription's limits are shared with the owner's other work] → A reached limit is named; OpenAI remains available.
- [Other people use the assistant on the owner's subscription] → The settings page and README say that it is for personal use. voiceBuddy cannot tell who speaks.
- [The token expires after a year] → The message for a rejected token names the command for a new one.
- [Memory of the processes] → At most three. Measured on 2026-12-28 in the container with a rejected token: the peak with three processes was 184 MiB, so the limit is 768 MiB. With a valid token and one conversation at a time the peak was 527 MiB, mostly file cache. Three conversations with a valid token are measured in task 6.2.
- [Providers sit behind shared content networks] → The check on 2026-12-28 showed that the relay with a fixed host alone also reached other sites of the same network when the client named them. The relay therefore reads the server name (`ssl_preread`) and closes every connection whose name is not the host of the port.
- [The subscription has its own privacy settings, such as use for training] → Named in the README; the owner controls them at claude.ai.

## Migration Plan

1. The root change is agreed first, because its contract allows the second provider and host.
2. Release voiceBuddy. Settings, keys, and usage are kept; OpenAI stays selected. The new relay port needs the new `nginx.conf` from the same version.
3. The owner selects Claude and saves a token.

Rollback: select OpenAI. Before installing an older version, select OpenAI as well, because that version does not know the provider `claude`.

## Trial Results (2026-12-28)

The owner tried it in Russian on one Windows computer with Chrome 159, in five short conversations with nine turns: two without headphones, three with. Claude Haiku 5.5 was called through Claude Code with the owner's own subscription instead of the API, because the owner had no API key. Claude Code adds its own overhead, so the times of the API can differ.

| Part of the wait (median of nine turns) | Time |
|---|---|
| Last recognized word to end of turn | 1.1 s |
| Claude's first text, tool calls included | 1.6 s |
| Start of the voice | 0.4 s |
| **Last recognized word to voice** | **3.0 s** (2.3 to 3.9 s) |

OpenAI Realtime needed 0.47 s (median) from the end of speech, measured by its own events, so the two numbers are not measured in the same way. The last word is recognized shortly after it is spoken, so the real wait with Claude is slightly longer.

- **Tools and answers:** all nine turns led to a suitable tool call or answer. The nine turns would cost about 0.002 USD at API prices.
- **Recognition errors:** two of nine turns had wrong or extra words ("создай встречную сегодня", "на что у меня завтра"), and a third had no verb ("встречу на завтра"), which was either not recognized or not said. Claude understood all three. The owner marked no problem.
- **Interruption:** worked both times it was tried, without headphones. The assistant never reacted to its own voice.
- **Lost connection:** two of the five conversations ended because Chrome's speech service reported a `network` error, 0.3 and 0.9 s after the answer began, which cut the answer off. The trial page treats this error as final; restarting recognition may avoid it, which is not tested.
- **End-of-turn pause:** the 700 ms became about 1.1 s, because the final result arrives later than the last word.
- **Companies involved:** recognition used Chrome's default service, and the only voice chosen was "Google русский", which is not on the device. Recognition on the device was offered as `downloadable`, not installed.
- **History rule missing in decision 3:** if a turn is aborted right after a `system` message with `tool_addition`, the next user message would follow it, which the API rejects. The unanswered `system` message has to move behind the new words. Checked only against a simulated API.

### Second trial, the same day

Changed in the trial page: recognition restarts after a `network` error while the answer goes on, a turn ends after 600 ms without waiting for the final result, and recognition can run on the device. The owner downloaded Chrome's Russian language pack and used only recognition on the device, with headphones: two conversations with speech, twelve turns, nine spoken answers.

| Median | First trial | Second trial |
|---|---|---|
| Last recognized word to end of turn | 1.1 s | 0.6 s |
| Claude's first text, tool calls included | 1.6 s | 1.2 s |
| Start of the voice | 0.4 s | 0.3 s |
| **Last recognized word to voice** | **3.0 s** | **2.3 s** (1.4 to 3.5 s) |

- **Speed:** the shorter pause explains 0.5 s. Claude's part is not comparable, because the turns were different. When a phrase was split, the time counts from its last part.
- **Dropouts:** none. Recognition on the device does not use the network service, so restarting after a real `network` error is still untested.
- **Split phrases:** the shorter pause cut at least two phrases in two ("что у меня" / "на завтра", "расскажи" / "длинную историю про календарь"). The second part aborted the first answer and Claude then answered the whole request, but once it had already begun to ask what to tell.
- **Recognition errors:** three of twelve turns made no sense as recognized ("у вас собираешься", "что мы её на завтра", "сейчас"). Claude answered two of them as understood, which was not what the commands on the page ask for; the third aborted an answer in progress, and Claude completed the earlier request.
- **Interruption:** worked each time the owner spoke during an answer. With headphones, this says nothing about echo.
- **False interruptions:** the owner reports that breathing or background noise sometimes interrupts the assistant. One recognized word is enough to interrupt, so noise recognized as a word stops the answer; some of the meaningless turns above may have come from this, which the records cannot prove. Requiring two words would make this rarer, but a single "stop" would then no longer work. Not tested.
- **Conclusion:** faster and without dropouts, but still about 2.3 s, and the shorter pause and recognition on the device cost accuracy. Neither the pause nor recognition was varied alone, so their effects cannot be separated.

**Not tested in either trial:** German, English, phones and tablets, Safari, Edge, Claude Sonnet 5.6, adding a tool with `inline-tools-2026-09-15`, prompt caching through the API, and the API's own response times.

**Decision of the owner (2026-12-28):** implement Claude, without an API key, with the owner's subscription, on a server that is personal to the owner. The owner was told that Claude answered more slowly than OpenAI. Languages, devices, and models that were not tried remain open.

### Trial in the local stack (2026-12-28)

The built image ran in the owner's local stack with a token from `claude setup-token`, Claude Haiku 5.5, and Russian as the answer language. The owner spoke with it from calendarBuddy and reports that it works. The numbers come from voiceBuddy's records, which hold no words; which commands were spoken is not recorded, and response times were not measured.

| Conversation | Duration | Answers of Claude | Result |
|---|---|---|---|
| 1 | 4 s | none | Ended with an error before the first turn |
| 2 | 21 s | 2 | Ended with the button |
| 3 | 49 s | 7 | Ended with the button |

- **Sign-in and relay:** the token works from the container through port 8444. The two conversations also ran three tool calls through voiceBuddy.
- **Usage:** the nine answers would cost 0.0017 USD at API prices. An answer read 4,920 to 6,129 input tokens; after the first one, most of them came from the cache.
- **Memory:** the peak of the container was 228 MiB of 768 MiB, with one conversation at a time. No process of these conversations remained after they ended.
- **Error in conversation 1:** the browser reported it about three seconds after the session was opened, and no turn had been sent, so Claude was not involved. voiceBuddy did not record the reason, so it is unknown; since this trial, the log names a code for such errors (decision 5a). The next attempt, after the page was loaded again, worked.

### Second trial in the local stack, the same day

The owner tried it again in calendarBuddy, in Russian, with the version that logs failure codes. The owner reports only that the check was done, so everything here comes from voiceBuddy's records, which hold no words.

| Conversation | Model | Duration | Answers | At API prices | End |
|---|---|---|---|---|---|
| 1 | Haiku 5.5 | 4 s | none | 0 | Error, code `network` |
| 2 | Haiku 5.5 | 35 s | 3 | 0.0008 USD | Button |
| 3 | Haiku 5.5 | 53 s | 8 | 0.0012 USD | Button |
| 4 | Haiku 5.5 | 30 s | 3 | 0.0006 USD | Button |
| 5 | Sonnet 5.6 | 124 s | 13 | 0.0306 USD | Page hidden |
| 6 | Haiku 5.5 | 67 s | 7 | 0.0009 USD | Silence |

- **Cause of the early error:** the browser could not reach its speech recognition (`network`). In both trials this ended the first conversation after about four seconds, and the next one, after the page was loaded again, worked. The widget gives up at the fourth error in a row but waits only 150 ms between attempts, so a short outage is enough to end the conversation. The waits between the attempts are now longer (decision 6). This is tested with fake speech functions only, not with a real outage.
- **Confirmation:** one preview was shown. The owner spoke once more while it was open, which did not confirm it; it was then confirmed with the button. What was said and how many appointments were affected is not recorded.
- **Silence:** ended conversation 6 as designed.
- **Tool calls:** six succeeded, one led to the preview, and three returned an error. The log does not say why.
- **Sonnet 5.6:** works. An answer cost about 14 times as much as with Haiku at API prices, for different commands. Speed and quality were not measured.
- **Memory:** the peak was 527 MiB of 768 MiB, one conversation at a time. Afterwards 506 MiB were in use, of which 422 MiB were file cache that the system can take back and 68 MiB were memory of the processes. No Claude process remained, and the limit was never hit.

**After the longer waits:** the owner checked the new version once. voiceBuddy's records show one conversation of 25 s with two answers and one tool call, ended because the page was hidden, and no failure. This does not show that the waits work: whether an outage happened at all is not recorded, because a retry that succeeds leaves no trace.

**Open at that time from task 6.2 (see the last entry below):** the daily limit and memory with three conversations at the same time. The records show neither. A deletion of three appointments cannot be confirmed from them.

### Check after the review fixes (2026-12-28)

The container ran the build with the review fixes. The owner reported that they had checked it, without naming a result for any single fix. The records show one conversation with `claude-haiku-5-5`: 24 seconds, four usage records, two tool calls, ended on request, about 0.0005 USD at API prices. The log has no conversation failure, warning, or error, and no `claude -p` process was left afterwards. Container memory peaked at 100 MiB since its start.

The records hold no words, so they cannot show whether a quick reply, an echo, or a noise during thinking happened. The six fixes stay verified by tests only.

### Task 6.2 closed by the owner (2026-12-28)

The owner asked to mark the two remaining checks, the daily limit and three conversations at the same time, as passed. The local records do not show either run: between the check after the review fixes and this entry there is no new conversation and no refused request, and the memory peak of the container is unchanged at 100 MiB. Both behaviors are covered by tests only as far as the tests go; container memory with three Claude conversations has not been measured in the local stack. The limit of 768 MiB rests on the earlier measurements above.

## Open Questions

- Are recognition and interruption good enough in Russian, German, and English on the family's devices? Answered only for Russian in Chrome on one computer. German, English, phones, and tablets were not tried when the change was completed.
- Is Haiku 5.5 accurate enough with the calendar tools, or should Sonnet 5.6 be the default? Haiku chose suitable tools whenever the words were recognized correctly and stays the default. Sonnet was used in one conversation: it works and cost about 14 times as much per answer at API prices; its speed and accuracy were not compared.
