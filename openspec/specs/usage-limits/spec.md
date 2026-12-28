# usage-limits Specification

## Purpose
Defines how usage is recorded, priced, limited, and deleted.

## Requirements

### Requirement: Usage is recorded and priced
When voiceBuddy calls the model itself, it SHALL record the usage that the provider reports for every answer, including an interrupted one, and SHALL refuse usage reports from the widget for that conversation. Otherwise the widget SHALL report usage after every response with a sequence number to `POST /voice/api/sessions/{id}/usage`. voiceBuddy SHALL check ownership and plausible size, ignore duplicates, price the tokens with the current prices, and store account, product, provider, model, start, duration, tokens by kind, and cost. No content SHALL be stored.

#### Scenario: Duplicate report
- **WHEN** the same sequence number arrives twice
- **THEN** the cost is counted once

#### Scenario: Price changed
- **WHEN** a price is changed
- **THEN** later usage uses it and recorded costs stay

#### Scenario: Claude conversation
- **WHEN** Claude answers a turn
- **THEN** its text tokens in, cached, and out are recorded and priced as an estimate without a report from the widget, and audio tokens are zero

#### Scenario: Report for a Claude conversation
- **WHEN** the widget reports usage for a conversation whose model voiceBuddy calls
- **THEN** the report is refused and the cost does not change

### Requirement: The daily limit is enforced
The day SHALL be computed in the configured time zone. When its cost reaches the limit, the usage answer or the end of the turn SHALL say so, further tool calls of running conversations SHALL still finish, and new sessions SHALL be refused.

#### Scenario: Reached during a conversation
- **WHEN** a report or a turn raises today's cost to the limit
- **THEN** the answer says that the limit is reached

### Requirement: Old usage is deleted
voiceBuddy SHALL delete usage records older than 13 months at startup and once a day.

#### Scenario: Retention
- **WHEN** a record is 14 months old at cleanup time
- **THEN** it is deleted
