---
name: nixet-project
description: Start a Nixet agent as a small project that runs with `npm start`, with the instructions, knowledge and skills in their own files. Use whenever the user asks to build, create, start, scaffold or set up an agent or a Nixet project, or wants an agent kept in files they can edit.
---

# A Nixet agent as a project

Keep it small. An agent project is a few files and one script:

```
my-agent/
├── agent.json         name, model, tools, memory
├── instructions.md    how the agent behaves
├── knowledge/         what it answers from, one topic per .md file
├── skills/            optional: one .md file per shared skill
├── index.js           runs it (from the template; leave it alone)
├── .env               NIXET_API_KEY, and the model key if it uses one
└── package.json       npm start
```

`npm start` brings the agent on Nixet up to date with the files, then opens a
chat. A second run changes nothing unless a file changed.

## Creating one

Scaffold from this skill's folder; it never overwrites a file and names the
agent after the folder:

```bash
node "<this skill's folder>/scaffold.mjs" ./lumen-support
cd lumen-support && npm install
```

If running it needs the user's approval, ask. Do not retype the template.

Then fill in three things:

- **`agent.json`**: `name` (how the agent is found again: renaming it creates a
  new agent), a one-line `description`, the `model`, `tools`, and `memory: true`
  if it should remember people between chats.
- **`instructions.md`**: the job, what to refuse, when to hand off, and to answer
  only from the knowledge. Behaviour goes here.
- **`knowledge/`**: the facts, one topic per file (`pricing.md`, `returns.md`).
  Facts go here, not in the instructions, so changing one does not touch the
  prompt. Replace the starter `overview.md`.

Add `skills/<name>.md` only for expertise several agents share; the file name
is the skill name (lowercase, hyphens).

That is the whole project. Do not add test frameworks, extra scripts, config
layers or wrappers around `index.js`. Anything the agent needs beyond this
(guardrails, MCP servers, redaction) is a few SDK calls; see the other `nixet-*`
skills, and only when the user asks for it.

## Models

| `model` in `agent.json` | Needs |
| --- | --- |
| `{ "provider": "nix", "tier": "balanced" }` | Nothing; Nixet's managed model |
| `{ "provider": "openai", "model": "gpt-4o-mini" }` | `OPENAI_API_KEY` in `.env`; stored in Nixet on the first run |
| `{ "provider": "anthropic", "model": "…" }` | `ANTHROPIC_API_KEY` in `.env` |

If a run fails with "The managed nix model is not available", that deployment
has no managed model yet: switch to the user's own provider.

## Running it

The user puts keys in `.env` themselves. Never ask for a key in chat or write
one into a file.

```bash
cp .env.example .env         # the user adds NIXET_API_KEY
npm start                    # update the agent, then chat
npm start -- "Is it free?"   # one question, then exit
npm run deploy               # update only
```

Check the agent by asking it the questions that prove its job, with
`npm start -- "…"`, and read the answers. Report what you asked and what came
back.

## What a run does

- Stores the model key as a Nixet secret, once, when the model needs one.
- Puts every `knowledge/` file in the collection `<name>-kb` (or `collection`
  from `agent.json`). A changed file is added again and its old copy removed;
  a deleted file's copy is removed.
- Creates or updates each skill in `skills/`.
- Creates the agent, or publishes a new version when the instructions, model,
  tools, knowledge or skills changed. Versions are immutable; old runs keep
  pointing at the one they used.

## Taking over an existing agent

Use its exact name in `agent.json`, and set `collection` to its existing
collection's name. The first run adds the knowledge files and removes the
collection's old sources, then publishes a version if anything differs.
