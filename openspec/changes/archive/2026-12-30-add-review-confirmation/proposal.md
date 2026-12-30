# Proposal

## Why

Tools that add data run at once, so a misheard detail is stored before the user can see it. The root change [`review-voice-appointments`](../../../../../openspec/changes/review-voice-appointments/proposal.md) adds the review: the user sees the details first, and a spoken yes, a press, or 15 seconds without an answer stores them. voiceBuddy has to implement it for every product.

## What Changes

- voiceBuddy reads `homebuddy/confirmation-kind` from a tool. `review` allows a spoken confirmation and saving after 15 seconds; everything else stays critical.
- The assistant gets the tool `confirm_actions`. The server and the widget accept it only for reviews.
- The confirmation window shows labelled details, and for a review a visible countdown and Confirm as the preselected button.
- The countdown stops as soon as somebody begins to speak, not only when the words are recognized, and while an action runs. Then it starts again.
- A single word such as "yes" is understood while the assistant is still asking, also with homeBuddy's own recognition.
- The end of a conversation that the user asks for waits for an open review.
- Critical actions keep their rules: only a press runs them, and they are discarded after 60 seconds.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `voice-sessions`: kinds of confirmation, who may confirm, and how long a review waits.
- `voice-widget`: window, countdown, spoken confirmation, and ending while a review is open.

## Impact

- **Server:** `mcp.ts`, `conversations.ts`, `app.ts`, `metrics.ts` (a new label `by`; the Grafana query stays valid), and `providers/instructions.ts`.
- **Shared types and widget:** `types.ts`, `conversation.ts`, `element.ts`, `styles.ts`, `api.ts`, `speech/dialogue.ts`, and the recognizer that `add-server-speech` adds.
- **Documentation:** `docs/connecting-a-product.md`, `docs/ARCHITECTURE.md`, `docs/README.md`.
- **Order:** starts after [`add-server-speech`](../2026-12-30-add-server-speech/proposal.md) is merged, because that replaces the recognizers, changes the rules for echo, and reports when somebody begins to speak. If the owner decides against `add-server-speech`, this plan is revised first. Is released before calendarBuddy's part and changes nothing visible until then. After calendarBuddy's release voiceBuddy must not be rolled back alone.
- No new setting, dependency, database change, or change of the embedding contract.
