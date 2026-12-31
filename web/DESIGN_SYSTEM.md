# voiceBuddy UI design system

This is voiceBuddy's part of the design system of its settings pages. The shared part, which is [part 1 of calendarBuddy's reference](https://github.com/RtCryo/calendarBuddy/blob/main/ui/DESIGN_SYSTEM.md#part-1-shared-foundations), defines everything that all homeBuddy products have in common: tokens, typography, layout and breakpoints, focus and motion, icons, buttons, icon buttons, fields, the shell, page headings, notices, badges, surfaces, and the empty, loading, and error states. It applies here unless this document says otherwise and is not repeated. Its authentication layout does not: people sign in at authBuddy, whose pages are not part of voiceBuddy. Data tables follow [finanzBuddy's reference](https://github.com/RtCryo/finanzBuddy/blob/main/ui/DESIGN_SYSTEM.md#data-tables). The contract is the root capability [`homebuddy-ui-family`](../../openspec/specs/homebuddy-ui-family/spec.md); behavior is in the [`settings-service` capability](../openspec/specs/settings-service/spec.md). Values are those of `src/index.css`.

The embedded voice button is not covered here: it takes the palette of the product that shows it.

## Palette

Tokens that the shared part marks as shared are copied unchanged. These are voiceBuddy's own values. Contrasts use the WCAG 2.2 formula; "soft" is `--color-primary-soft-surface`, "page" is `--color-page`.

| Token | Value | Use and contrast |
|---|---|---|
| `--color-primary` | `#8a3a7b` | Primary action, accent text, checked controls, slider: 7.07:1 on white, 6.60:1 on page, 6.19:1 on soft; white text on it 7.07:1 |
| `--color-primary-dark` | `#6f2d63` | Hover of a primary action, icons of icon buttons, active navigation: 9.41:1 on white, 8.79:1 on page, 8.24:1 on soft; white text on it 9.41:1 |
| `--color-focus` | `#8a3a7b` | Focus outline: 7.07:1 on white, 6.60:1 on page |
| `--color-primary-soft-surface` | `#f7edf5` | Active navigation, hover |
| `--color-primary-soft-border` | `#dfc3d9` | Decorative only |
| `--color-page` | `#faf6f9` | Page background and `theme-color` |

Shared colors on these two surfaces:

| Color | On page | On soft |
|---|---|---|
| `--color-text-strong` | 13.21:1 | 12.38:1 |
| `--color-text` | 9.77:1 | 9.16:1 |
| `--color-text-muted` | 5.38:1 | 5.04:1 |
| `--color-control-border` | 3.75:1 | 3.52:1 |
| `--color-success` (readiness) | 6.43:1 | 6.03:1 |
| `--color-danger` (readiness) | 6.40:1 | 6.00:1 |

The one token that the shared reference does not have, `--color-table-header-surface` (`#f8fafc`), is finanzBuddy's: muted text on it 5.51:1. The brand mark is a microphone glyph, white on primary.

## Components

| Component | Role |
|---|---|
| `AppShell` | The shared shell with four destinations in the hash: Voice model (`#/`), Conversation (`#/conversation`), Products (`#/products`), Costs (`#/costs`; the former `#/usage` leads there). Collapsed state in `voicebuddy.sidebar-collapsed` |
| `IconButton`, `Icons` | The shared icon button and icons |
| `SignOutButton` | Sign-out at the foot of the sidebar and at the end of the strip |
| `SessionGate`, `SessionScreen`, `SignInCallback` | [Signing in](#signing-in) |
| `ErrorNotice` | The shared error notice with "Retry", when the settings cannot be loaded |
| `PageMessage` | [Messages](#messages) |

The brand is reduced to its mark in the strip, because four destinations leave no room for the name. The stepping control is not used: nothing is paged.

## voiceBuddy patterns

### Signing in

voiceBuddy has no form for it. While there is no token, one card stands in the middle of the page with an `h1`, a sentence where it helps, and at most the button "Try again": "Signing you in…" (announced as a status), "Sign-in is temporarily unavailable" while authBuddy cannot be reached, and "Signing in did not work" (both alerts). Nothing of the settings is shown with it. A page that the browser restores for its back button shows this card until the sign-in is confirmed, and keeps its input.

### Settings panel

A surface with an `h2`, hints where they explain a setting, fields in two columns (three for prices), and its own Save button below. At 680 px or less there is one column. The panels are at most 1120 px wide. An error of a field has the danger border and a text below the control, which the control refers to with `aria-describedby`. The checkbox "Voice control is on" has a row of 44 px as its target.

The key or token of the selected provider stands below the model: a heading, what is saved and how to get one, the field with "Save", and then "Test" and "Remove".

### Voice, temperature, speed, and sample

For Claude's mode the voice has a row of its own, and below it the temperature and the speed stand beside each other.

- A language with one voice shows its name as text, as high as a field.
- The temperature and the speed are native range inputs, each 46 px high as its target, in the accent color, with their value in the label. They have the shared focus outline, a danger border when invalid, and an opacity of 0.6 when disabled. Arrow keys, pointer, and touch change it.
- "Listen" is a secondary button that becomes "Stop" while the sample plays. A failure stands beside it as an alert; while speech is not available, a hint takes its place.

### Readiness

"Voice model" says whether a conversation could start with the saved settings: a filled dot in the success color when ready, a ring in the danger color when not, so that the shape differs without color. It is at the right end of the link, and at the corner of the icon when the sidebar is collapsed and in the strip. The name of the link and its tooltip end with "(ready)" or "(not ready)". While the settings load there is neither dot nor text.

### Messages

The success or error of an action on the whole page is a shared notice that lies above the content, at most 560 px wide, and stays until the next action or another section. It takes no height, so it moves nothing; `role="status"` announces a success and `role="alert"` an error.

- It lies at the lower edge of the window.
- While it would there cover the focused element or a Save button, it lies at the upper edge instead, on a narrow screen below the strip while that is in view. It follows scrolling, resizing, and the focus.
- A text of many lines is shown whole; one higher than 40 % of the window scrolls inside.
- The page gets room at its end for a high message, which stays until the section changes.

A sign-out that fails is such a notice with the button "Try again". It stays beside later messages, also in another section, until signing out is tried again.

Errors of a single field stand at the field.

### Product row

A row of at least 61 px with the checkbox and the product's name, which fill its height as the target, and a status badge at the right: "Reachable" (success) or "Not reachable" (neutral), always as text.

### Costs

Three metric cards (today, daily limit, this month), the sentence that all amounts are estimates, and a data table of days and products in a named region that takes the keyboard focus and scrolls sideways when needed. A month without conversations shows the empty state. The prices used for estimates are in a disclosure whose summary is at least 44 px high.

## Deviations

| Place | Shared rule | voiceBuddy | Reason |
|---|---|---|---|
| Notices | A notice stands where its subject is, above the content or in the section | The message of an action lies above the page | The buttons that lead to it are far down a long form, and it must not push the form |
| Error of a field | In the place of the hint | Below the hint | The hint says which values are possible |
| 681 to 900 px | Surfaces beside each other become one column | The three metric cards stay in one row | They hold one short number each |
| Bottom padding | Keeps the end free of the voice button | The same 88 px without a voice button | One layout in all products |

## Changing the UI

Follow the [shared checklist](https://github.com/RtCryo/calendarBuddy/blob/main/ui/DESIGN_SYSTEM.md#checklist-for-a-change). Record a deviation above with its reason and a new color pair with its contrast. Run lint, tests, and build.
