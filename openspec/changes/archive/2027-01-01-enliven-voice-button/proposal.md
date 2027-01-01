# Proposal

## Why

During a conversation the button hardly showed whether it listened or spoke, and a product could neither enlarge nor center it. In the settings, the voice stood at Voice model although it belongs to the conversation, voices had names like `ru-f`, and long notes hid the few fields.

## What Changes

- Waves spread from the button while it listens, and bars around it follow the assistant's voice.
- A product may set the button's size and colors, center it, and put the status line above it.
- The widget tells the product when a conversation begins and ends, so that a page does not take a talking user for an absent one.
- Voice, temperature, speed, and the sample move to Conversation. Voices are called Female and Male.
- The mode is chosen with two buttons, a saved key is one line with Test, Replace, and Remove, and the notes are short.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `voice-widget`: the button's motion, size, and placement.
- `settings-service`: where the settings stand and how they are explained.

## Impact

- Widget and settings page only. The API, the stored settings, and the embedding contract version stay the same; the new properties are optional.
- calendarBuddy's `show-month-and-messages` needs the new properties, so this change is released first.
- Part of the root change [`improve-calendar-on-tablet`](https://github.com/RtCryo/homeBuddy/blob/main/openspec/changes/improve-calendar-on-tablet/proposal.md), which extends the shared contract `homebuddy-voice`.
