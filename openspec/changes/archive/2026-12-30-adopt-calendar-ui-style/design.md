# Design

## Context

See [proposal.md](proposal.md) and the root [design](../../../../../openspec/changes/adopt-calendar-ui-style/design.md). The pages have four sections, addressed by the hash (`#/`, `#/conversation`, `#/products`, `#/costs`), one `AppShell`, and 121 lines of CSS. `web/DESIGN_SYSTEM.md` still describes the two former views, Settings and Usage.

## Goals / Non-Goals

**Goals:** the same frame and controls as calendarBuddy, with the plum palette.

**Non-Goals:** other settings, other texts for providers, the sign-in page, and the voice button, which takes the colors of the product that shows it.

## Decisions

### 1. Components are copied

`Icons`, `IconButton`, the shell with collapsing, and the shared CSS come from calendarBuddy. The links stay plain anchors with a hash, because the page has no router. The collapsed state is stored as `voicebuddy.sidebar-collapsed`. `Stepper` is not copied, since nothing here is paged.

### 2. Readiness as a dot on the icon

The present dot at the right end of the link would vanish with the text. It moves to the corner of the icon when the sidebar is collapsed and in the strip. The hidden text "(ready)" or "(not ready)" stays part of the link's name, and the tooltip carries it too. The dot differs in shape as well: filled when ready, a ring when not, because the colors alone are hard to tell apart.

### 3. Messages lie above the content

Notices are inserted above the form today and push it down while the user aims at the next button. A success message appears in a fixed place at the lower edge, takes no height, and stays until the next action. An error that concerns the whole page appears in the same place with `role="alert"`; errors of a field stay at the field. The place leaves the Save button and the focused field uncovered at 360 px. A fixed place alone cannot guarantee that, because a Save button can be scrolled to the lower edge. While the message would cover a Save button or the focused element there, it therefore lies at the upper edge, below the strip while that is in view. A high message adds room at the end of the page until the section changes, so that everything can be scrolled clear of it.

*Alternative:* a reserved empty line above every form. Rejected, because longer provider messages need several lines.

### 4. Table of costs

Data tables follow finanzBuddy's reference. The table has the shared header and cells and scrolls in its own region.

## Risks / Trade-offs

- [`add-server-speech` rewrites the section Voice model] → It goes first if possible. Its slider and sample button exist in no other product, so they are described as voiceBuddy's own patterns, built from the shared tokens. If this change goes first, `add-server-speech` builds its fields with the new controls and repeats the check at 360 px.
- [A message at the lower edge is overlooked] → It is announced to assistive technology as before, and its color and text are those of a notice.
