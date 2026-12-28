# compose-deployment Specification

## Purpose
Defines voiceBuddy's Compose file, networks, egress relay, hardening, and configuration in the central stack.

## Requirements

### Requirement: Two containers in the central stack
The repository SHALL provide `docker-compose.yml`, included by the root, with `voicebuddy-app` (from `ghcr.io/rtcryo/voicebuddy-app:${VOICEBUDDY_VERSION}`, data in the volume `voicebuddy-data`, 192 MiB) and `voicebuddy-egress` (pinned unprivileged nginx, 32 MiB). Neither SHALL publish a host port, and both SHALL meet `homebuddy-container-hardening`.

#### Scenario: Restart
- **WHEN** `voicebuddy-app` is recreated
- **THEN** settings, keys, and usage remain

### Requirement: Network membership
`voicebuddy-app` SHALL join `homebuddy-edge`, `voicebuddy-identity`, `voicebuddy-embed`, `voicebuddy-metrics`, `calendarbuddy-voice`, and `voicebuddy-backend`. `voicebuddy-egress` SHALL join only `voicebuddy-backend` and `voicebuddy-egress`, the only network of this file that is not internal.

#### Scenario: Missing shared network
- **WHEN** Compose starts without the root bootstrap
- **THEN** it fails naming the missing network

### Requirement: The relay reaches only the provider
The relay SHALL forward TCP on port 8443 to `api.openai.com:443` only, without terminating TLS and without any secret.

#### Scenario: Another destination
- **WHEN** a client asks the relay for another host
- **THEN** the connection still goes only to `api.openai.com`, and the certificate check fails for the other name

### Requirement: Configuration
`.env.example` SHALL define `VOICEBUDDY_VERSION` and `VOICEBUDDY_SECRETS_KEY=@generate`. The product registry SHALL be set in the Compose file. No provider setting SHALL be an environment variable.

#### Scenario: Fresh checkout
- **WHEN** the bootstrap creates `.env`
- **THEN** the secrets key is a generated value and no secret is in a tracked file
