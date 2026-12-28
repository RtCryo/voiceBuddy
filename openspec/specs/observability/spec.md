# observability Specification

## Purpose
Defines voiceBuddy's metrics, traces, and logs under the root monitoring, tracing, and logging capabilities.

## Requirements

### Requirement: Bounded anonymous metrics
`voicebuddy-app` SHALL serve Prometheus metrics on port 8081, which neither Traefik nor a product proxy reaches: sessions by product, provider, and end reason; tokens; cost; tool calls by product and outcome; confirmations by decision; provider errors; and connection time. No label SHALL carry accounts, content, or other unbounded values.

#### Scenario: Metrics through a proxy
- **WHEN** a browser requests `/metrics` on the voice host or through a product's `/voice/` proxy
- **THEN** it does not receive metrics

### Requirement: Traces and logs without content
A tool call SHALL form one trace from voiceBuddy through the product's MCP endpoint, with `service.name = voicebuddy-app` and `service.namespace = voicebuddy`. Spans and logs SHALL NOT contain tokens, keys, tool arguments, results, previews, or content; logs SHALL carry operation, outcome, and trace id only, and go to standard output.

#### Scenario: Search after a conversation
- **WHEN** an operator searches logs and spans for appointment titles, names, tokens, or the key
- **THEN** nothing is found
