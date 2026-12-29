# Proposal

## Why

The widget always reserves 88 px at the end of the page. In a product that fills the window, such as calendarBuddy after its redesign, this is an empty strip below the content. The root change [`refine-voice-button-placement`](../../../../../openspec/changes/archive/2026-12-29-refine-voice-button-placement/proposal.md) lets a product set the button's placement; this change implements it.

## What Changes

- The widget reads its distances from the right and the bottom and the reserved room from three optional CSS custom properties. The defaults are today's values.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `voice-widget`: placement and reserved room of the button.

## Impact

- **Code:** `widget/src/styles.ts` and a test.
- **Documentation:** `docs/connecting-a-product.md`.
- **Unchanged:** look, behavior, API, embedding contract version 1, and products that set nothing.
- **Order:** released before calendarBuddy's `redesign-calendar-ui`.
