# Tasks

## 1. Shell and controls

- [x] 1.1 Confirm that calendarBuddy's `publish-shared-ui-reference` is merged, that `add-server-speech` is merged or deliberately postponed, and that `adopt-single-sign-on` is not in progress here, then create the branch `adopt-calendar-ui-style` from the updated `main`. Verify that no other active change adds a requirement with the same name.
- [x] 1.2 Add `Icons` and `IconButton` and replace the shared CSS by calendarBuddy's with the plum palette. Verify by comparison that every shared token has the value in calendarBuddy's reference.
- [x] 1.3 Replace the shell: sidebar with email and sign-out, collapsing, and strip; no top bar, breadcrumb, footer, or slogan. Verify with tests: four links with unchanged names, the current section, sign-out, the remembered collapsed state, and a browser without storage.
- [x] 1.4 Show the readiness by design decision 2. Verify with tests that it is part of the link's name when ready, not ready, and unknown while loading, and in the browser that both shapes can be told apart in grayscale.

## 2. Pages

- [x] 2.1 Apply headings, selects, checkboxes, panels, and the table to the four sections, in both voice modes, and, if `add-server-speech` is merged, the same height, focus, and disabled state to its slider and sample button. Verify that the existing tests pass, that the slider works by keyboard and touch with a target of at least 44 px, and that hints about providers, privacy, and languages are unchanged.
- [x] 2.2 Move page messages by design decision 3. Verify with tests for success, a conflict (409), a rejected key, and field errors, and in the browser at 360 px that Save is not covered.

## 3. Documentation

- [x] 3.1 Rewrite `web/DESIGN_SYSTEM.md`: links to the references of calendarBuddy and, for tables, finanzBuddy; plum palette with contrasts; own patterns (settings panel, product row, readiness, message, costs, and the slider with its sample, if present); deviations with rationale. Update the last sentence of `AGENTS.md` and link the change in `docs/README.md`. Verify that all links resolve and that no text describes a view that no longer exists.

## 4. Completion

- [x] 4.1 Run lint, type check, all tests, the build, and `openspec validate adopt-calendar-ui-style --strict`. Verify that all pass and that the diff contains nothing under `server/`, `widget/`, or `shared/`.
- [x] 4.2 Check all sections in the browser at 1440, 1024, 768, and 360 px, by keyboard and with an accessibility check. Verify that nothing scrolls sideways, focus is visible, and no violation is reported.
- [x] 4.3 Archive the change, then open the pull request.
