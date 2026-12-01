---
name: nixet-project
description: Start a Nixet agent as a tiny project that runs with `npm start`, with its instructions and knowledge in plain files. Use whenever the user asks to build, create, start, scaffold or set up an agent or a Nixet project, or wants an agent kept in files they can edit.
---

# A Nixet agent as a project

Four files and a folder. Keep it that way.

```
my-agent/
├── agent.json         name, description, model
├── instructions.md    how the agent behaves
├── knowledge/         what it answers from, one topic per .md file
├── index.js           1. uploads knowledge  2. creates or updates the agent  3. asks it
├── .env               NIXET_API_KEY
└── package.json       npm start
```

## Creating one

Scaffold from this skill's folder. It never overwrites a file, and names the
agent after the folder:

```bash
node "<this skill's folder>/scaffold.mjs" ./lumen-support
cd lumen-support && npm install
```

If running it needs the user's approval, ask. Do not retype the template.

Then write three things:

- **`agent.json`**: `name` (how the agent is found again; renaming creates a new
  agent), a one-line `description`, and the `model`.
- **`instructions.md`**: the job, what to refuse, when to hand off, and to answer
  only from the knowledge.
- **`knowledge/`**: the facts, one short file per topic. Replace the starter
  `overview.md`.

Do not change `index.js`, and do not add scripts, tests, config or other
files. Anything more (tools, skills, memory, guardrails, MCP servers) is a few
SDK calls covered by the other `nixet-*` skills, added only when the user asks.

## Models

| `model` | Needs |
| --- | --- |
| `{ "provider": "nix", "tier": "balanced" }` | Nothing; Nixet's managed model |
| `{ "provider": "openai", "model": "gpt-4o-mini" }` | The user's key, stored once as the secret `openai-api-key` |

If a run says "The managed nix model is not available", switch to `openai`.
A run on `openai` without the secret is refused with a 400 naming it. The user
stores it in the console under Secrets, or with their key in `.env` as
`OPENAI_API_KEY`:

```bash
node --input-type=module -e 'process.loadEnvFile(); const { Nixet } = await import("@nixet/sdk"); await new Nixet().secrets.create({ name: "openai-api-key", value: process.env.OPENAI_API_KEY })'
```

Never ask for a key in chat or write one into a file.

## Running it

```bash
cp .env.example .env         # the user adds NIXET_API_KEY
npm start "Is it free?"      # one question
npm start                    # type questions; Ctrl+C to stop
```

Check the agent by asking the questions that prove its job and reading the
answers. Report what you asked and what came back.

Each run uploads only changed knowledge files (and removes their old copies),
and publishes a new agent version only when the instructions or model changed.
