# Nixet agent

This folder is the agent. Edit the files, then `npm run push` makes Nixet match
them. Pushing again changes nothing unless a file changed.

## Setup

```bash
npm install
cp .env.example .env && chmod 600 .env   # then fill in NIXET_API_KEY
npm run init                              # checks the key, stores secrets
npm run push
npm test
```

Create `NIXET_API_KEY` in the [console](https://console.nixet.ai) under API keys.
It is bound to one environment, so a development key pushes to development.

## Where things go

| Path | What it holds |
| --- | --- |
| `agent/agent.json` | Name, model, and the tools, skills, knowledge, MCP servers and guardrails it uses |
| `agent/instructions.md` | The system prompt. `{{name}}` declares a per-run variable |
| `knowledge/<collection>/` | `collection.json` and one source per file: `.md`, `.txt`, PDF, Word, Excel, PowerPoint, CSV, or `urls.txt` with one address per line |
| `skills/<skill>/` | `skill.json` (description, tools) and `instructions.md`, for expertise several agents share |
| `memory/memory.json` | Which memory conversations keep: `conversation`, `user`, `agent` |
| `memory/agent-facts.md` | Optional. Lines starting `- ` are facts every conversation with agent memory recalls |
| `guardrails/<name>.json` | Optional. A guardrail, as `nixet.guardrails.create` takes it, without `name` |
| `mcp/<server>.json` | Optional. `url`, `transport`, `description`, and `auth` naming a stored secret |
| `tests/cases.json` | Questions for `npm test`, each with phrases the answer must (`includes`) or must not (`excludes`) contain |
| `nixet.json` | `secrets` to store (secret name → environment variable), `testUser`, and `variables` for chat |

Files and folders starting with `_` or `.` are ignored, so `_notes.md` stays out
of the knowledge.

## Commands

| Command | Does |
| --- | --- |
| `npm run check` | Typechecks and validates the folders. No network |
| `npm run init` | Confirms the key works and stores the secrets in `nixet.json`. `-- --rotate <name>` replaces one |
| `npm run plan` | Shows what a push would do, and changes nothing |
| `npm run push` | Creates or updates guardrails, MCP servers, knowledge, skills, the agent and agent facts |
| `npm test` | Asks every case in a fresh conversation and checks the answers |
| `npm run chat` | Talk to the agent as the test user. `-- "question"` asks once |

## Good to know

- The agent is found by its `name`. Renaming it creates a new agent.
- Versions are immutable. A change publishes a new version; old runs keep
  pointing at the one they used.
- A changed knowledge file is ingested again, and the old copy, with its
  passages, is removed once the new one is searchable.
- A collection's chunking cannot change after it is created. Rename the folder
  to build a new collection.
- Guardrails cannot be edited. Save changed rules under a new name.
- `.env` holds keys and is git-ignored. The scripts never print a key.
