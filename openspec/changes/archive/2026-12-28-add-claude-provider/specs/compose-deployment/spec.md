# Spec Delta

## MODIFIED Requirements

### Requirement: The relay reaches only the provider
The relay SHALL forward TCP on port 8443 to `api.openai.com:443` only and on port 8444 to `api.anthropic.com:443` only, without terminating TLS and without any secret. It SHALL close a connection whose TLS greeting does not name the host of the port used.

#### Scenario: Another destination
- **WHEN** a client asks the relay for another host
- **THEN** the relay closes the connection, also when that host is served by the same content network as the provider

#### Scenario: Request to Claude
- **WHEN** `voicebuddy-app` calls the Claude API
- **THEN** the connection goes through port 8444, and the certificate of `api.anthropic.com` is verified inside `voicebuddy-app`

## ADDED Requirements

### Requirement: Claude Code is part of the image
The image SHALL contain a pinned version of Claude Code that does not update itself. Claude Code SHALL reach only `api.anthropic.com`, through the relay, and the container SHALL keep its read-only file system and unprivileged user.

#### Scenario: Another host
- **WHEN** Claude Code requests a connection to another host
- **THEN** the connection is refused inside `voicebuddy-app`
