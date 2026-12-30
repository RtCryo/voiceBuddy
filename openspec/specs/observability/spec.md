# observability Specification

## Purpose
Defines voiceBuddy's metrics, traces, and logs under the root monitoring, tracing, and logging capabilities.

## Requirements

### Requirement: Bounded anonymous metrics
`voicebuddy-app` SHALL serve Prometheus metrics on port 8081, which neither Traefik nor a product proxy reaches: sessions by product, provider, and end reason; tokens; cost; tool calls by product and outcome; confirmations by decision; provider errors; connection time; and for the speech service, for recognition and speech separately, requests by outcome, and the time to the finished text and to the first sound. No label SHALL carry accounts, content, or other unbounded values.

#### Scenario: Metrics through a proxy
- **WHEN** a browser requests `/metrics` on the voice host or through a product's `/voice/` proxy
- **THEN** it does not receive metrics

### Requirement: Traces and logs without content
A tool call SHALL form one trace from voiceBuddy through the product's MCP endpoint, with `service.name = voicebuddy-app` and `service.namespace = voicebuddy`. Spans and logs SHALL NOT contain tokens, keys, tool arguments, results, previews, or content; logs SHALL carry operation, outcome, and trace id only, and go to standard output. When an open conversation fails in the browser, the log SHALL name the product, the provider, and a code from a fixed list; anything else that the browser sends as a code SHALL be logged as `unknown`.

#### Scenario: Search after a conversation
- **WHEN** an operator searches logs and spans for appointment titles, names, tokens, or the key
- **THEN** nothing is found

#### Scenario: Speech recognition fails
- **WHEN** a conversation ends because the speech service does not answer
- **THEN** one log line names the product, the provider, and the code `speech-unavailable`

#### Scenario: Text instead of a code
- **WHEN** the report of a failed conversation contains other text in place of a code
- **THEN** the log says `unknown`, and the text is not logged
