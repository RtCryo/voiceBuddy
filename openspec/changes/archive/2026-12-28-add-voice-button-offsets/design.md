# Design

## Context

`widget/src/styles.ts` fixes the host's height at 88 px and the dock at `calc(16px + env(safe-area-inset-…))`. The contract is in the root change [`refine-voice-button-placement`](../../../../../openspec/changes/archive/2026-12-29-refine-voice-button-placement/design.md).

## Decisions

### 1. Defaults in `var()`

The three values become `var(--homebuddy-voice-right, 16px)`, `var(--homebuddy-voice-bottom, 16px)`, and `var(--homebuddy-voice-space, 88px)` at their place of use. Nothing is declared on `:host`, so a value set on the element or any ancestor applies. The safe area is added inside `calc()`, so a product cannot lose it.

### 2. Width of the status line

The status line's maximum width takes the distance from the right into account, so that it does not leave the viewport on the left: `min(320px, 100vw - 56px - 12px - 16px - right distance - safe area)`. The 60vw limit stays as an additional bound.

## Risks / Trade-offs

- [jsdom does not compute `var()` in shadow styles] → The unit test checks the style text; the placement is checked in a browser.
- [A space of `0` without a unit is valid as a height but not inside `calc()`] → The distances need a unit; the guide says so.
