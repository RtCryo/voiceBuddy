# delivery Specification

## Purpose
Defines how voiceBuddy instantiates the root capability `homebuddy-delivery`.

## Requirements

### Requirement: voiceBuddy follows the delivery contract
voiceBuddy SHALL satisfy `homebuddy-delivery` and SHALL NOT restate it. Its one deployable component is `app`, published as `ghcr.io/rtcryo/voicebuddy-app`. Its CI SHALL run lint, type check, tests, and build of all workspaces, build the image, validate the Compose file, and validate OpenSpec.

#### Scenario: A test fails
- **WHEN** a pull request breaks a widget test
- **THEN** `ci` fails

#### Scenario: First release
- **WHEN** the first release pull request is merged
- **THEN** the image `voicebuddy-app` is published with its version tags
