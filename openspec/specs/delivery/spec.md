# delivery Specification

## Purpose
Defines how voiceBuddy instantiates the root capability `homebuddy-delivery`.

## Requirements

### Requirement: voiceBuddy follows the delivery contract
voiceBuddy SHALL satisfy `homebuddy-delivery` and SHALL NOT restate it. Its deployable components are `app`, published as `ghcr.io/rtcryo/voicebuddy-app`, and `speech`, published as `ghcr.io/rtcryo/voicebuddy-speech`. Its CI SHALL run lint, type check, tests, and build of all components, build both images, validate the Compose file, and validate OpenSpec.

#### Scenario: A test fails
- **WHEN** a pull request breaks a widget test
- **THEN** `ci` fails

#### Scenario: First release
- **WHEN** the first release pull request is merged
- **THEN** the images of all components are published with their version tags
