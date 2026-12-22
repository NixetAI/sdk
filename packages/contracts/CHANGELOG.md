# Changelog

All notable changes to `@nixet/contracts` are recorded here, following
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/).

## [0.5.0] — 2026-12-23

### Added

- Agents: `updateAgentSchema` (`UpdateAgentRequest`), the body for renaming an
  agent or changing its description.

## [0.4.0] — 2026-12-22

### Added

- Agent versions: `lens`, for Nixet Lens (tool results in fewer tokens).
- Conversations: `summary` and `compactions`.
- Runs: the `run.history.compacted` event.

## [0.3.0] — 2026-12-22

### Added

- Share links: the share link, its appearance and update request, the shared
  agent and the public chat request.
- Agent versions: `ui`, for answering with components (A2UI v1.0, the basic
  catalog plus Nixet's Chart).
- Runs: the `run.ui.message` event.

## [0.2.0] — 2026-12-18

### Added

- Agent versions: `team`, `max_duration_seconds`, `output_schema`, and tools
  described by your own code (`client` tools).
- Runs: the `requires_action` status, `pending`, `member`,
  `max_duration_seconds`, the `run.routed` and `run.paused` events, and the
  resume request.
- Conversations: `member` on a sent message.
- Webhooks: the webhook, delivery and event schemas.
- Knowledge: the `code` chunk strategy.

## [0.1.4] — 2026-11-30

### Changed

- No changes to the schemas. Released alongside `@nixet/sdk` 0.1.4, which
  shares its version.

## [0.1.3] — 2026-11-30

### Added

- `PROVIDER_KEY_SECRETS` and `KeyedProvider`: the secret names a workspace
  stores its own provider key under, `openai-api-key` and `anthropic-api-key`.

### Changed

- The `provider` field of a model configuration now says that `openai` and
  `anthropic` run on your own key, stored as that secret.

## [0.1.2] — 2026-11-10

### Changed

- Released alongside `@nixet/sdk` 0.1.2, with the `repository` and `bugs`
  links pointing at [github.com/nixetai/sdk](https://github.com/nixetai/sdk).
  No schema changes.

## [0.1.1] — 2026-11-10

### Added

- `CreateGuardrailParams`, the request type a caller writes. Fields with
  defaults (`patterns`, `topics`) are optional in it, where
  `CreateGuardrailRequest` describes the parsed result and requires them.

## [0.1.0] — 2026-11-09

First public release: request, response and event schemas for the Nixet API.
