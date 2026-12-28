# Tasks

Work on the branch `add-voice-button-offsets`.

## 1. Widget

- [x] 1.1 Use the three properties with their defaults in `widget/src/styles.ts` and limit the status line's width; verify with a test in `widget/test` that names, defaults, and safe area are in the styles
- [x] 1.2 Check the built widget on a static page in the browser, without the properties and with 56 px, 38 px, and 0px, at 1440 and 360 px; verify both placement scenarios and that the longest status line stays in the viewport

## 2. Documentation

- [x] 2.1 Describe the properties, their defaults, the unit, and the product's duty to keep controls clear in `docs/connecting-a-product.md`; verify the values against `styles.ts`

## 3. Completion

- [x] 3.1 Run lint, type check, build, all tests, and `openspec validate add-voice-button-offsets --strict`; verify that all pass
- [x] 3.2 Archive the change, then open the pull request
