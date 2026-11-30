# Changelog

All notable changes to `@nixet/contracts` are recorded here, following
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/).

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
