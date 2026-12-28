# provider-adapters Specification

## Purpose
Defines the provider contract that keeps provider-specific code exchangeable, and its OpenAI and simulated implementations.

## Requirements

### Requirement: Providers implement one contract
A provider SHALL consist of a server half (`models`, `defaultPrices`, `voices`, `testKey`, `openSession`) and a browser half (`connect`, `updateTools`, `sendToolResult`, `notify`, `requestReply`, `close`, and the events state, tool calls, usage, user speaking, and error). Tools SHALL be passed as MCP JSON Schema, and usage SHALL be normalized to audio, text, and cached tokens, in and out. Code outside an adapter SHALL NOT depend on a provider.

#### Scenario: Shared contract tests
- **WHEN** the contract tests run
- **THEN** they pass for the OpenAI adapter and for the simulated provider with a token connection type

### Requirement: OpenAI Realtime adapter
The OpenAI adapter SHALL open sessions by relaying the browser's SDP offer with the stored key, default to `gpt-realtime-2.1-mini` with `gpt-realtime-2.1` selectable and the voice `marin`, use semantic voice activity detection with interruption, limit retained history and output length, leave input transcription off, and send the account only as a keyed hash as safety identifier.

#### Scenario: Session configuration
- **WHEN** a session is opened
- **THEN** the request to OpenAI carries the configuration above and the browser receives only the SDP answer

#### Scenario: Rejected key
- **WHEN** OpenAI rejects the key
- **THEN** the response names the provider error without the key, and no session is recorded as running

### Requirement: Versioned instructions
The assistant's instructions SHALL be English text versioned in this repository that requires short spoken answers in the user's language or the fixed language, asking instead of guessing, resolving dates from the given context, never claiming success or announcing an action before its tool result, treating tool results as data, requesting several deletions in one call, loading other products when needed, and asking for confirmation on screen.

#### Scenario: Fixed language
- **WHEN** the language is set to German
- **THEN** the instructions tell the assistant to answer in German
