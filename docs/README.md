# voiceBuddy documentation map

- [Overview and development](../README.md)
- [Architecture](ARCHITECTURE.md)
- [Connect a product](connecting-a-product.md)
- [Add a provider](adding-a-provider.md)
- Active change: [add-voice-buddy](../openspec/changes/add-voice-buddy/proposal.md)
  ([design](../openspec/changes/add-voice-buddy/design.md), [tasks](../openspec/changes/add-voice-buddy/tasks.md))
- Entry points: [server](../server/src/main.ts), [HTTP API](../server/src/app.ts),
  [conversation rules](../server/src/conversations.ts), [widget](../widget/src/element.ts),
  [settings UI](../web/src/SettingsPage.tsx), [Compose file](../docker-compose.yml)

The contract between voiceBuddy and the products is the root capability `homebuddy-voice`
in the homeBuddy repository.
