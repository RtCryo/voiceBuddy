# Spec Delta

## MODIFIED Requirements

### Requirement: Traces and logs without content
A tool call SHALL form one trace from voiceBuddy through the product's MCP endpoint, with `service.name = voicebuddy-app` and `service.namespace = voicebuddy`. Spans and logs SHALL NOT contain tokens, keys, tool arguments, results, previews, or content; logs SHALL carry operation, outcome, and trace id only, and go to standard output. When an open conversation fails in the browser, the log SHALL name the product, the provider, and a code from a fixed list; anything else that the browser sends as a code SHALL be logged as `unknown`.

#### Scenario: Search after a conversation
- **WHEN** an operator searches logs and spans for appointment titles, names, tokens, or the key
- **THEN** nothing is found

#### Scenario: Speech recognition fails
- **WHEN** a conversation ends because the browser cannot reach its speech recognition
- **THEN** one log line names the product, the provider, and the code `network`

#### Scenario: Text instead of a code
- **WHEN** the report of a failed conversation contains other text in place of a code
- **THEN** the log says `unknown`, and the text is not logged
