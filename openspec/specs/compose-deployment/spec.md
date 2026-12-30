# compose-deployment Specification

## Purpose
Defines voiceBuddy's Compose file, networks, egress relay, hardening, and configuration in the central stack.

## Requirements

### Requirement: Three containers in the central stack
The repository SHALL provide `docker-compose.yml`, included by the root, with `voicebuddy-app` (from `ghcr.io/rtcryo/voicebuddy-app:${VOICEBUDDY_VERSION}`, data in the volume `voicebuddy-data`, 768 MiB), `voicebuddy-speech` (from `ghcr.io/rtcryo/voicebuddy-speech:${VOICEBUDDY_VERSION}`, no volume, at most 1.5 GiB and six processor threads), and `voicebuddy-egress` (pinned unprivileged nginx, 32 MiB). None SHALL publish a host port, and all SHALL meet `homebuddy-container-hardening`. `voicebuddy-app` and `voicebuddy-speech`, which hold sound and words, SHALL have no swap beyond their memory limit wherever the kernel of the host can limit it, and SHALL NOT write core dumps.

#### Scenario: A process that holds sound crashes
- **WHEN** a process in `voicebuddy-app` or `voicebuddy-speech` crashes
- **THEN** no dump of its memory is written to a disk

#### Scenario: Restart
- **WHEN** `voicebuddy-app` is recreated
- **THEN** settings, keys, and usage remain

#### Scenario: Speech service stopped
- **WHEN** `voicebuddy-speech` is stopped or does not start
- **THEN** `voicebuddy-app` starts and stays healthy, and conversations in the all-in-one mode work

### Requirement: Network membership
`voicebuddy-app` SHALL join `homebuddy-edge`, `voicebuddy-identity`, `voicebuddy-embed`, `voicebuddy-metrics`, `calendarbuddy-voice`, and `voicebuddy-backend`. `voicebuddy-speech` SHALL join only `voicebuddy-backend`. `voicebuddy-egress` SHALL join only `voicebuddy-backend` and `voicebuddy-egress`, the only network of this file that is not internal.

#### Scenario: Missing shared network
- **WHEN** Compose starts without the root bootstrap
- **THEN** it fails naming the missing network

#### Scenario: Speech service tries to reach the internet
- **WHEN** a process in `voicebuddy-speech` connects to a public address directly
- **THEN** the connection fails, and recognition and speech work without it

### Requirement: The relay reaches only the provider
The relay SHALL forward TCP on port 8443 to `api.openai.com:443` only and on port 8444 to `api.anthropic.com:443` only, without terminating TLS and without any secret. It SHALL close a connection whose TLS greeting does not name the host of the port used.

#### Scenario: Another destination
- **WHEN** a client asks the relay for another host
- **THEN** the relay closes the connection, also when that host is served by the same content network as the provider

#### Scenario: Request to Claude
- **WHEN** `voicebuddy-app` calls the Claude API
- **THEN** the connection goes through port 8444, and the certificate of `api.anthropic.com` is verified inside `voicebuddy-app`

### Requirement: Configuration
`.env.example` SHALL define `VOICEBUDDY_VERSION` and `VOICEBUDDY_SECRETS_KEY=@generate`. The product registry SHALL be set in the Compose file. No provider setting SHALL be an environment variable.

#### Scenario: Fresh checkout
- **WHEN** the bootstrap creates `.env`
- **THEN** the secrets key is a generated value and no secret is in a tracked file

### Requirement: Claude Code is part of the image
The image SHALL contain a pinned version of Claude Code that does not update itself. Claude Code SHALL reach only `api.anthropic.com`, through the relay, and the container SHALL keep its read-only file system and unprivileged user.

#### Scenario: Another host
- **WHEN** Claude Code requests a connection to another host
- **THEN** the connection is refused inside `voicebuddy-app`
