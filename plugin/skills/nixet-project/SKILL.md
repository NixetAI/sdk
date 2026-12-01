---
name: nixet-project
description: Lay out a Nixet agent as a project of folders (agent, instructions, knowledge, skills, memory, guardrails, MCP servers, tests) and push it with one command. Use whenever the user asks to build, create, start, scaffold or set up an agent or a Nixet project, wants an agent kept in git or edited as files, or has one long agent script to split up.
---

# A Nixet agent as a project

An agent that will outlive one conversation belongs in folders, not in one
long script. Each concern is its own file, so a change to the prompt is a diff to
`instructions.md` and a new fact is a new Markdown file. One command makes
Nixet match the folders, and running it again changes nothing.

```
my-agent/
├── nixet.json                 secrets to store, the test user, {{variable}} values
├── agent/
│   ├── agent.json             name, model, tools, skills, knowledge, guardrails
│   └── instructions.md        the system prompt
├── knowledge/
│   └── <collection>/          one folder per collection
│       ├── collection.json    chunking, fixed once created
│       ├── 01-pricing.md      one source per file
│       └── urls.txt           one web page per line
├── skills/
│   └── <skill>/               skill.json + instructions.md
├── memory/
│   ├── memory.json            what conversations remember
│   └── agent-facts.md         facts every user shares (optional)
├── guardrails/<name>.json     optional
├── mcp/<server>.json          optional
├── tests/cases.json           questions npm test asks
├── scripts/                   init, check, push, chat, test (do not edit)
├── .env.example               NIXET_API_KEY and model keys
└── package.json
```

## Scaffolding one

Run `scaffold.mjs` from this skill's folder. It copies `template/`, dotfiles
included, and never overwrites a file that is already there. The folder's name
becomes the agent's name and the knowledge collection's (`./lumen-support` gives
agent `lumen-support` and collection `lumen-support-kb`), so two projects in one
environment do not share either:

```bash
node "<this skill's folder>/scaffold.mjs" ./my-agent
cd my-agent && npm install
```

If running it needs the user's approval, ask for it. Do not recreate the
template by retyping its files: `scripts/` is the engine, the same in every
project, and a hand copy drifts. Leave `scripts/` as it is.

`node scaffold.mjs <folder> --update-scripts` replaces only `scripts/` in an
existing project, which is how a project picks up a newer engine.

Then write the content.

| File | Write |
| --- | --- |
| `agent/agent.json` | `name` (how push finds the agent again), `description`, `model`, and what it uses, by name |
| `agent/instructions.md` | The prompt. State the job, the constraints, and when to use each tool |
| `knowledge/<name>/*.md` | One topic per file. A `title:` in front matter, or the first `# heading`, names the source |
| `skills/<name>/` | Only expertise more than one agent will use; otherwise it belongs in the instructions |
| `memory/memory.json` | `conversation`, `user`, `agent`: all off unless the agent should remember |
| `tests/cases.json` | The questions that prove it works, with phrases the answer must or must not contain |
| `nixet.json` | Under `secrets`, map each secret to the environment variable holding it |
| `package.json` | Rename `name` |

**Facts go in `knowledge/`, behaviour in `instructions.md`.** Prices, policies,
hours and steps belong in knowledge files even when there are only a few: a
changed fact then re-ingests one file instead of publishing a new agent
version, and the person maintaining the agent edits a document rather than a
prompt. The instructions say how to behave: tone, what to refuse, when to hand
off, and to answer only from the knowledge.

Replace the starter `overview.md` in the collection folder, and the starter
cases in `tests/cases.json`.

## Running it

The user puts keys in `.env` themselves. Never ask for a key in chat, and never
write one into any file.

```bash
cp .env.example .env && chmod 600 .env   # the user fills it in
npm run check    # validates the folders, no network
npm run init     # checks the key; stores the secrets nixet.json lists
npm run plan     # what push would do; changes nothing
npm run push     # make Nixet match the folders
npm test         # ask tests/cases.json, each in a fresh conversation
npm run chat     # talk to it; or: npm run chat -- "a question"
```

Run `plan` before the first `push` into an environment that already has
things in it, and show the user the plan. Report what `push` printed, including
every `warning`.

## What push does

- **Looks before it writes.** Things are found by name: the agent by
  `agent.json` `name`, the rest by folder or file name. A second push reports
  everything `unchanged`.
- **Versions, never edits.** A changed prompt, model, tool, skill or knowledge
  list publishes a new agent version; a changed skill publishes a new skill
  version, and the agent is republished to pin it.
- **Re-ingests changed knowledge.** A source is stored as `title (rev 1a2b3c4d)`,
  a hash of its content. A changed file becomes a new source, and the old copy
  is removed once the new one is `ready`. A file deleted from the folder is
  removed from the collection. Sources added outside the project are left alone.
- **Stops the agent on a broken dependency.** If a collection, skill, guardrail
  or MCP server fails, the agent is not published, because the version would be
  refused anyway.

## Things to know before they surprise someone

| | |
| --- | --- |
| Renaming `name` in `agent.json` | Creates a second agent. The API has no rename and no delete |
| Two projects naming one collection | Each push removes the other's files from it. Give every project its own collection |
| Changing `chunkSize`, `chunkOverlap` or `chunkStrategy` | Refused for an existing collection. Rename the folder to build a new one |
| A source still being ingested | Cannot be removed until it is `ready` or `failed`. Push reports it as a warning and removes it next time |
| A changed guardrail file | Cannot be applied: guardrails have no update. Save it under a new name and point `agent.json` at it |
| `agent-facts.md` | Each line goes through memory extraction, so it may be stored reworded. Facts are tagged, and a deleted line is forgotten on the next push |
| `{{name}}` in the instructions | Declares a variable. `chat` and `test` then send separate runs instead of a conversation, with values from `nixet.json` or the test case |
| `"provider": "openai"` or `"anthropic"` | Runs on the user's key. `nixet.json` must map `openai-api-key` or `anthropic-api-key`, and `npm run init` stores it |
| `nix` runs fail with "The managed nix model is not available" | The deployment has no managed model configured. Switch the model to the user's own provider, or try again later |
| `"ask"` in `toolPolicies` | Refused at publish: nothing can pause a run for a person yet |

## Moving an existing agent into folders

When the agent already exists (made by a script, the API or an earlier
session), the project should take it over rather than duplicate it:

1. Use the agent's exact `name` in `agent.json`.
2. Copy the live instructions and model exactly.
3. Give each knowledge file the source's exact title in front matter
   (`title: Pricing`), and the file's text exactly as it was sent. A source
   whose title already ends in `(rev …)` was made this way, and matches when the
   text is identical.
4. Run `npm run plan`. Everything should say `unchanged`. Anything `planned` is
   a real difference: fix the file until the plan is clean, then push.

## Checking a change to the engine

`scripts/` is maintained here, in `template/scripts/`. After changing it,
scaffold a scratch folder, `npm install`, `npx tsc --noEmit`, then run `plan`,
`push` twice (the second must be all `unchanged`), and `test` against a
development key.
