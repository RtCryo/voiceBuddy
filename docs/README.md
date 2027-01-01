# voiceBuddy documentation map

- [Overview and development](../README.md)
- [Architecture](ARCHITECTURE.md)
- [Connect a product](connecting-a-product.md)
- [Add a provider](adding-a-provider.md)
- [Speech on the homeBuddy computer](server-speech.md)
- Initial change (archived): [add-voice-buddy](../openspec/changes/archive/2026-12-28-add-voice-buddy/proposal.md)
  ([design](../openspec/changes/archive/2026-12-28-add-voice-buddy/design.md), [tasks](../openspec/changes/archive/2026-12-28-add-voice-buddy/tasks.md))
- Two voice modes, with recognition on the device at that time:
  [add-composed-voice-mode](../openspec/changes/archive/2026-12-29-add-composed-voice-mode/proposal.md)
- Hearing and speaking on the homeBuddy computer: [add-server-speech](../openspec/changes/archive/2026-12-30-add-server-speech/proposal.md)
  ([design and measurements](../openspec/changes/archive/2026-12-30-add-server-speech/design.md), [tasks](../openspec/changes/archive/2026-12-30-add-server-speech/tasks.md),
  [server-speech](../openspec/specs/server-speech/spec.md))
- Reviewing a new record before it is stored: [add-review-confirmation](../openspec/changes/archive/2026-12-30-add-review-confirmation/proposal.md)
  ([design](../openspec/changes/archive/2026-12-30-add-review-confirmation/design.md), [tasks](../openspec/changes/archive/2026-12-30-add-review-confirmation/tasks.md),
  [guide](connecting-a-product.md#critical-or-review))
- Asking again after an unclear answer: [ask-again-after-unclear-answer](../openspec/changes/archive/2026-12-30-ask-again-after-unclear-answer/proposal.md)
  ([design and findings](../openspec/changes/archive/2026-12-30-ask-again-after-unclear-answer/design.md), [tasks](../openspec/changes/archive/2026-12-30-ask-again-after-unclear-answer/tasks.md))
- The speed of the spoken answers: [add-speech-speed](../openspec/changes/archive/2026-12-31-add-speech-speed/proposal.md)
  ([design and measurements](../openspec/changes/archive/2026-12-31-add-speech-speed/design.md), [tasks](../openspec/changes/archive/2026-12-31-add-speech-speed/tasks.md))
- The settings pages in the style that all products share: [adopt-calendar-ui-style](../openspec/changes/archive/2026-12-30-adopt-calendar-ui-style/proposal.md)
  ([design](../openspec/changes/archive/2026-12-30-adopt-calendar-ui-style/design.md), [tasks](../openspec/changes/archive/2026-12-30-adopt-calendar-ui-style/tasks.md),
  [UI reference](../web/DESIGN_SYSTEM.md))
- Signing in through authBuddy: [adopt-single-sign-on](../openspec/changes/archive/2026-12-30-adopt-single-sign-on/proposal.md)
  ([design](../openspec/changes/archive/2026-12-30-adopt-single-sign-on/design.md), [tasks](../openspec/changes/archive/2026-12-30-adopt-single-sign-on/tasks.md),
  [settings-service](../openspec/specs/settings-service/spec.md), [architecture](ARCHITECTURE.md#signing-in))
- Claude as a provider: [add-claude-provider](../openspec/changes/archive/2026-12-28-add-claude-provider/proposal.md)
- Choosing the browser's voice, since replaced: [add-browser-voice-choice](../openspec/changes/archive/2026-12-28-add-browser-voice-choice/proposal.md)
- Placing the button: [add-voice-button-offsets](../openspec/changes/archive/2026-12-28-add-voice-button-offsets/proposal.md) ([guide](connecting-a-product.md#place-the-button), [styles](../widget/src/styles.ts))
- Motion and size of the button, voice settings at Conversation: [enliven-voice-button](../openspec/changes/archive/2027-01-01-enliven-voice-button/proposal.md) ([ring](../widget/src/ring.ts), [settings](../web/src/SpeechFields.tsx))
- Entry points: [server](../server/src/main.ts), [HTTP API](../server/src/app.ts),
  [conversation rules](../server/src/conversations.ts), [widget](../widget/src/element.ts),
  [settings UI](../web/src/SettingsPage.tsx), [session of the settings UI](../web/src/session.ts), [speech service](../speech/service/__main__.py), [Compose file](../docker-compose.yml)

The contract between voiceBuddy and the products is the root capability `homebuddy-voice`
in the homeBuddy repository.
