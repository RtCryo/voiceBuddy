## ADDED Requirements

### Requirement: Only offered tools of Claude are run
The Claude adapter SHALL pass on only calls whose name was offered for the turn. A call of any other name SHALL be left to Claude Code, which answers it to Claude, and the turn SHALL go on. The instructions SHALL say that the tools of voiceBuddy belong to no product.

#### Scenario: Invented name
- **WHEN** Claude calls `calendarbuddy__cancel_actions` and then `cancel_actions`
- **THEN** only `cancel_actions` reaches the widget
