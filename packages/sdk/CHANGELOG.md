# Changelog

All notable changes to `@nixet/sdk` are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). Until 1.0.0, a minor version may
contain breaking changes; they are always listed under **Changed**.

## [0.5.0] — 2026-12-23

### Added

- `agents.update(agentId, { name?, description? })` renames an agent or changes
  its description. Its configuration still changes only by publishing a version,
  and runs, conversations and share links keep working because they name the
  agent by id.
- `agents.del(agentId)` deletes an agent: it leaves every list, cannot run or be
  published, and its share links stop working. Its runs, conversations, usage
  and versions are kept, and its name can be used again.

### Changed

- Depends on `@nixet/contracts` 0.5.0.

## [0.4.0] — 2026-12-22

### Added

- **Nixet Lens.** `lens: true` on a version sends every tool and MCP result to
  the model in a shorter form, with no extra model call. Across twelve
  results shaped like common APIs (GitHub, Stripe, Jira, Shopify, HubSpot and
  others), tool results took about half the tokens (median 55%), and answers
  from them were at least as accurate as from the raw JSON (30 questions, on
  two OpenAI models). The raw result stays in the
  trace, and the agent can read any part of it in full with `lens_expand`. The
  trace shows what each batch saved, and the console overview the total.
- **Conversations that stay sharp when they get long.** Past about 20,000
  tokens, older turns are folded into a summary the agent's own model writes:
  the goal, the rules the user set (word for word), facts, decisions, what was
  done and what is open. Each later compaction merges into it instead of
  starting over, and the latest turns stay word for word. `Conversation`
  gains `summary` and `compactions`; the run that compacts shows a
  `run.history.compacted` step with its cost.

### Fixed

- A conversation that grew long enough to compact failed to send, and the
  turns it was folding stopped reaching the agent. They are restored.

### Changed

- Depends on `@nixet/contracts` 0.4.0.

## [0.3.0] — 2026-12-22

### Added

- **Share links.** `nixet.shareLinks` (`create`, `retrieve`, `list`, `del`) and
  `share: true` on `agents.create`, which returns `share_link.url`: a chat page
  at `https://nixet.ai/a/<token>` that anyone with the link can use. A link pins
  one version and has a per-visitor hourly limit and a daily spending cap.
- `shareLinks.update` and `appearance` (accent colour, theme, title, greeting,
  placeholder, widget position and starter suggestions). The page can also be
  embedded on any website with `https://nixet.ai/a/widget.js`.
- **Answering with components.** `ui: true` on a version (and on
  `agents.create`) lets the agent answer with cards, choices, forms and
  charts, following A2UI v1.0: the basic catalog plus Nixet's `Chart` (bar,
  line, area, pie). Runs stream `run.ui.message` events, which the share page
  draws.
- `RunEventType` gains `run.ui.message`, and `AgentVersion` gains `ui`.

### Changed

- Depends on `@nixet/contracts` 0.3.0.

## [0.2.0] — 2026-12-18

### Added

- **Your own tools.** `tool({ name, description, input, run })` defines a tool
  whose code stays on your machine; Nixet stores only its name, description and
  input schema. Put it in `tools` when publishing a version, and pass the same
  tools to `runs.create` or `conversations.send`: when the agent calls one, the
  run pauses, the SDK runs your code and resumes the run until it finishes.
  `runs.serve({ agentIds, tools })` answers paused runs started anywhere, such
  as by a task or another process.
- **Approvals.** A tool with the `ask` policy pauses the run. Decide it with
  `onApproval` on `runs.create` or `conversations.send`, or later with
  `runs.resume(runId, { approvals })`.
- `runs.resume` and `runs.cancel`.
- **Teams.** `team: ["support", "billing"]` on a version makes the agent a team:
  for each message its model picks one member, who answers with the whole
  conversation. `member` on `runs.create` and `conversations.send` picks the
  member yourself. A run's `member` says who answered.
- **Run time limit.** `maxDurationSeconds` on a version, and on a run to
  override it, up to the deployment's ceiling (one hour on Nixet's).
- **Structured answers.** `outputSchema` (a JSON Schema) on a version; the run's
  `output` is JSON text that matched it.
- **Webhooks.** `nixet.webhooks` (`create`, `retrieve`, `list`, `deliveries`,
  `del`) and `verifyWebhook(rawBody, header, secret)`, which uses Web Crypto so
  it works in Node, browsers and Workers.
- The `code` chunk strategy for knowledge sources.

### Changed

- `RunStatus` gains `requires_action`. A `switch` over every status needs the
  new case.
- `conversations.send` returns `status`, and `message` is `null` when the reply
  is still waiting on a tool or approval nobody here answered; `pending` then
  lists what it waits on.
- Depends on `@nixet/contracts` 0.2.0.

## [0.1.4] — 2026-11-30

### Fixed

- A request that creates something is no longer sent twice. A POST or PATCH
  that met a 5xx or a dropped connection used to be retried, so a failed
  conversation turn could leave three failed runs and three copies of the
  user's message. Those are now retried only after a 429 or when the
  connection never opened, when the server cannot have acted on them. GET and
  DELETE still retry on a 5xx or a lost connection.

### Changed

- A conversation turn whose run did not complete now fails with a 503
  `ServerError` carrying the reason, instead of a 502 whose message was lost on
  the way.

## [0.1.3] — 2026-11-30

### Changed

- Agents on the `openai` and `anthropic` providers run on your own key, never
  Nixet's. Store it once per environment as the secret `openai-api-key` or
  `anthropic-api-key` (`nixet.secrets.create`, or the console). A run,
  conversation message or task on those providers without it is refused with a
  `BadRequestError` that names the secret. Your provider bills you for those
  tokens, and Nixet adds none of it to its own bill. The README explains it.
- Depends on `@nixet/contracts` 0.1.3.

## [0.1.2] — 2026-11-10

### Changed

- The public source moved to [github.com/nixetai/sdk](https://github.com/nixetai/sdk).
  The `repository` and `bugs` links and the plugin install commands point
  there. 0.1.1 linked to the previous location, which redirects.

### Added

- Install buttons for npm, Claude Code and Codex at the top of the README.
- The plugin section lists its new skills: per-user connections, guardrails,
  variables and document conversion.

## [0.1.1] — 2026-11-10

### Added

- Full README covering every resource, with examples.
- `api.md`: every method, its HTTP request, parameters and return type.
- `CHANGELOG.md` and `SECURITY.md`.
- A section on installing the Nixet plugin for Claude Code and Codex.
- `repository` and `bugs` links to the public source.

### Fixed

- `guardrails.create` no longer requires `patterns` and `topics` when they do not apply. It now takes `CreateGuardrailParams`, the request type, rather than the parsed one.
- Corrected a comment that said `versions.create` could not name knowledge
  collections; `knowledgeCollections` has been supported since 0.1.0.

## [0.1.0] — 2026-11-09

First public release.

### Added

- `Nixet` client with API-key authentication, configurable base URL, timeout,
  retries and `fetch`.
- Agents and immutable versions: instructions, models, built-in tools, skills,
  MCP servers, tool policies, knowledge collections, variables, guardrails and
  redaction.
- Runs: synchronous, streaming (`RunStream`) and the recorded event log, with
  resume by sequence number.
- Tasks with `wait`, `cancel` and `retry`.
- Users, conversations and memory.
- Skills and skill versions.
- Knowledge collections and sources.
- Document conversion to Markdown, including password-protected PDFs.
- MCP servers, discovered tools and per-user connections.
- Workspace guardrails.
- Write-only secrets.
- Typed errors per HTTP status, with automatic retries for connection
  failures, rate limits and server errors.
- ESM and CommonJS builds with TypeScript declarations.

[0.1.1]: https://www.npmjs.com/package/@nixet/sdk/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/@nixet/sdk/v/0.1.0
