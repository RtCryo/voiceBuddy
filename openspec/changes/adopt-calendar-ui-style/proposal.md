# Proposal

## Why

The settings pages of voiceBuddy still have finanzBuddy's former frame with top bar, breadcrumb, and footer, and native select arrows. The root change [`adopt-calendar-ui-style`](../../../../openspec/changes/adopt-calendar-ui-style/proposal.md) makes calendarBuddy the shared reference; this change brings the pages to it.

## What Changes

- **Shell.** Top bar, breadcrumb, footer, and the slogans are removed. Email and sign-out stand at the foot of the sidebar, which can be collapsed to icons.
- **Narrow screens.** One strip with the brand mark, the four sections as icons, and sign-out replaces the present two bars.
- **Voice model** still shows whether a conversation could start, in every form of the navigation.
- **Headings** are one line; hints stay where they explain a setting.
- **Controls.** Selects have the shared arrow with even insets, checkboxes and notices the shared size.
- **Messages** such as "Saved" no longer push the form down.
- `web/DESIGN_SYSTEM.md` links to calendarBuddy's reference and describes the present four sections.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `settings-service`: the pages use the shared shell and keep the readiness of the voice model visible in all its forms.

## Impact

- `web/src/` with its tests, `web/DESIGN_SYSTEM.md`, `AGENTS.md`, and `docs/README.md`.
- No change to the server, the widget, the settings, or the embedding contract.
- **Order:** after calendarBuddy's [`publish-shared-ui-reference`](../../../../calendarBuddy/openspec/changes/archive/2026-12-30-publish-shared-ui-reference/proposal.md). [`adopt-single-sign-on`](../adopt-single-sign-on/proposal.md) also edits the shell and comes before or after this change, not at the same time.
- **Overlap:** [`add-server-speech`](../archive/2026-12-30-add-server-speech/proposal.md) rewrites the section Voice model: it removes the choice of recognition and browser voices and adds a voice list, a slider for the temperature, and a sample. It should be merged first, so that no field is restyled that is about to disappear. [`add-review-confirmation`](../archive/2026-12-30-add-review-confirmation/proposal.md) changes widget and server only and can run at the same time.
