# voiceBuddy UI design system

The voiceBuddy settings web service adopts the [finanzBuddy UI design system](../../finanzBuddy/ui/DESIGN_SYSTEM.md) as its anatomy reference and the root [`homebuddy-ui-family`](../../openspec/specs/homebuddy-ui-family/spec.md) contract. Typography, spacing, radii, elevation, focus outline, motion, breakpoints, application shell, authentication layout, buttons, fields, tables, notices, and empty and loading states are the same, with the CSS token names of `src/index.css` shared with the other products. This file records only what differs.

The embedded voice button is not covered here: it takes the palette of the product that shows it.

## Divergence from finanzBuddy

| Token | finanzBuddy | voiceBuddy | Verified pair |
|---|---|---|---|
| `--color-primary`, `--color-focus` | `#167D68` | `#8A3A7B` plum | 7.07:1 on white, 6.60:1 on page |
| `--color-primary-dark` | `#116653` | `#6F2D63` | 9.41:1 on white, 8.24:1 on the soft surface |
| `--color-text-strong`, `--color-ink` | `#172B4D` | `#1E2A4A` | 14.14:1 on white |
| `--color-page` | `#F6F8FB` | `#FAF6F9` | muted text 5.38:1 |
| `--color-primary-soft-surface` | `#F7FBF9` | `#F7EDF5` | primary 6.19:1, muted 5.04:1 |
| `--color-primary-soft-border` | `#AFCFC4` | `#DFC3D9` | decorative only |
| Brand mark | invoice glyph | microphone glyph | white on primary 7.07:1 |

Semantic success, warning, danger, info, and neutral colors are unchanged.

## Voice settings patterns

| Pattern | Anatomy | States and behavior |
|---|---|---|
| Settings panel | Surface with an `h2`, hint text, fields in two columns (three for prices), actions below | Invalid fields have a danger border and inline text; one column at 680 px or less |
| Product row | Checkbox with the product name and a status badge | "Reachable" (success) or "Not reachable" (neutral), always as text |
| Usage | Three metric cards, then a table of days and products | Empty month shows the empty state; amounts are estimates |

Settings and Usage are two views of one page, addressed by `#/` and `#/usage`.
