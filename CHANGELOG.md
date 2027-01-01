# Changelog

## [3.3.0](https://github.com/RtCryo/voiceBuddy/compare/v3.2.0...v3.3.0) (2027-01-01)


### Features

* let the button show who is speaking and tidy the voice settings ([#30](https://github.com/RtCryo/voiceBuddy/issues/30)) ([8773153](https://github.com/RtCryo/voiceBuddy/commit/87731537f97bbe55c26642cb61265679909ae1af))

## [3.2.0](https://github.com/RtCryo/voiceBuddy/compare/v3.1.1...v3.2.0) (2026-12-31)


### Features

* answer reviews directly in the widget ([#26](https://github.com/RtCryo/voiceBuddy/issues/26)) ([d8a7c86](https://github.com/RtCryo/voiceBuddy/commit/d8a7c865ccffac14a131ed04c787ab2604da0667))
* choose how fast the voices of Claude's answers speak ([#27](https://github.com/RtCryo/voiceBuddy/issues/27)) ([8a88460](https://github.com/RtCryo/voiceBuddy/commit/8a8846063da2bef18c0afd6bd0c4a1f5b75b40a8))

## [3.1.1](https://github.com/RtCryo/voiceBuddy/compare/v3.1.0...v3.1.1) (2026-12-30)


### Bug fixes

* **widget:** recognize the assistant's garbled question as its echo ([#24](https://github.com/RtCryo/voiceBuddy/issues/24)) ([58ff9a9](https://github.com/RtCryo/voiceBuddy/commit/58ff9a9cee6316667eaa32e27ff2c5c1541e0715))

## [3.1.0](https://github.com/RtCryo/voiceBuddy/compare/v3.0.0...v3.1.0) (2026-12-30)


### Features

* **widget:** ask again after an unclear answer instead of storing ([#22](https://github.com/RtCryo/voiceBuddy/issues/22)) ([a28df7f](https://github.com/RtCryo/voiceBuddy/commit/a28df7fa2a4eb350f5466bdc9462add9b9a7fa21))

## [3.0.0](https://github.com/RtCryo/voiceBuddy/compare/v2.1.0...v3.0.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* **web:** the server forwards only token, refresh, and logout to authBuddy. /api/auth/login and /api/auth/register on the voice host answer 404. authBuddy 2.2.0 or later and its auth host are required.

### Features

* adopt the shared calendarBuddy style in the settings pages ([#18](https://github.com/RtCryo/voiceBuddy/issues/18)) ([194b18f](https://github.com/RtCryo/voiceBuddy/commit/194b18f981d16efab012c4e79dfee453958e68d9))
* **web:** sign in through authBuddy ([#21](https://github.com/RtCryo/voiceBuddy/issues/21)) ([7293a7e](https://github.com/RtCryo/voiceBuddy/commit/7293a7e67a4ac23d7790c151f6de7b468222cac0))


### Bug fixes

* **widget:** show the border of Cancel in the confirmation ([#20](https://github.com/RtCryo/voiceBuddy/issues/20)) ([85a66a4](https://github.com/RtCryo/voiceBuddy/commit/85a66a4b7d0e20a74c7d0cc54f8fcf2fe66e554d))

## [2.1.0](https://github.com/RtCryo/voiceBuddy/compare/v2.0.0...v2.1.0) (2026-12-30)


### Features

* review new records before they are stored ([#16](https://github.com/RtCryo/voiceBuddy/issues/16)) ([4fd436e](https://github.com/RtCryo/voiceBuddy/commit/4fd436ee0e64cf8708485a1fa2ff7b52f0106a04))

## [2.0.0](https://github.com/RtCryo/voiceBuddy/compare/v1.4.0...v2.0.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* hear and speak for Claude with a speech service on the homeBuddy host ([#14](https://github.com/RtCryo/voiceBuddy/issues/14))

### Features

* hear and speak for Claude with a speech service on the homeBuddy host ([#14](https://github.com/RtCryo/voiceBuddy/issues/14)) ([106a223](https://github.com/RtCryo/voiceBuddy/commit/106a223ace866d1a2c5584a75bf71ad9d604597e))

## [1.4.0](https://github.com/RtCryo/voiceBuddy/compare/v1.3.0...v1.4.0) (2026-12-29)


### Features

* offer two voice modes and recognition on the device ([#12](https://github.com/RtCryo/voiceBuddy/issues/12)) ([e514daf](https://github.com/RtCryo/voiceBuddy/commit/e514daf2642f7ff52d4c6deef8da1c1b25db6c7f))

## [1.3.0](https://github.com/RtCryo/voiceBuddy/compare/v1.2.0...v1.3.0) (2026-12-28)


### Features

* let a product place the voice button ([#9](https://github.com/RtCryo/voiceBuddy/issues/9)) ([91aab96](https://github.com/RtCryo/voiceBuddy/commit/91aab96079626b2d192ef712d1c2ef804c630b52))

## [1.2.0](https://github.com/RtCryo/voiceBuddy/compare/v1.1.0...v1.2.0) (2026-12-28)


### Features

* choose the browser's voice for Claude ([#7](https://github.com/RtCryo/voiceBuddy/issues/7)) ([ca7beb2](https://github.com/RtCryo/voiceBuddy/commit/ca7beb28d0457500df31ccd61bfdec837c30fa44))

## [1.1.0](https://github.com/RtCryo/voiceBuddy/compare/v1.0.0...v1.1.0) (2026-12-28)


### Features

* add Claude as a voice provider ([#4](https://github.com/RtCryo/voiceBuddy/issues/4)) ([7ebcd1f](https://github.com/RtCryo/voiceBuddy/commit/7ebcd1f55da1b7032226501d6bbf2a9822823790))

## 1.0.0 (2026-12-28)


### Features

* add the voice service ([#1](https://github.com/RtCryo/voiceBuddy/issues/1)) ([a505d2e](https://github.com/RtCryo/voiceBuddy/commit/a505d2e2f63d602d08f148476b900e87d4c0dc19))
