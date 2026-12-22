---
name: nixet-project
description: Start a Nixet agent as a tiny project that runs with `npm start`, built around an Agent class, with its instructions, knowledge, skills and tools in plain files. Use whenever the user asks to build, create, start, scaffold or set up an agent or a Nixet project, or wants an agent kept in files they can edit.
---

# A Nixet agent as a project

A few files, and always the same shape: an `Agent` class that owns everything
the agent touches, and an `index.js` that calls it step by step.

```
my-agent/
├── agent.json         name, description, model
├── instructions.md    how the agent behaves
├── knowledge/         what it answers from, one topic per .md file
├── skills/            optional: one .md file per skill, named after the file
├── tools/             optional: one .js file per tool; its code runs on this machine
├── agent.js           class Agent
├── index.js           1. knowledge  2. skills  3. tools  4. deploy  then ask
├── .env               NIXET_API_KEY
└── package.json       npm start
```

`class Agent` (in `agent.js`) groups its work by what it acts on:

| Area | Methods |
| --- | --- |
| Knowledge | `listKnowledge()` `createKnowledge(title, text)` `uploadKnowledge(dir)` |
| Skills | `listSkills()` `createSkill(name, instructions)` `uploadSkills(dir)` |
| Tools | `loadTools(dir)` |
| Agent | `deploy()` `ask(question)` |

Keep the class plain: no base classes, options objects, caching, retries or
logging layers. When an agent needs something more (memory, a guardrail), add
one short method in the same style and one call in `index.js`, and only when
the user asks for it.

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

Add `skills/<name>.md` only for expertise several agents share; the file name is
the skill name (lowercase, hyphens).

## Tools

When the agent must look something up or act (an order, a ticket, a database),
add one file per tool to `tools/`, named after the tool:

```js
// tools/order_status.js
import { tool } from "@nixet/sdk";

export default tool({
  name: "order_status",
  description: "Look up an order by its number. Returns its status and delivery date.",
  input: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
  run: async ({ order }) => (await fetch(`${process.env.SHOP_URL}/orders/${order}`)).json(),
});
```

- The run pauses on a call, `run` executes on this machine, and its return
  value (anything but a string as JSON) goes back to the agent. Nixet stores
  only the name, description and input schema; the code and its credentials
  never leave the machine.
- Write the description for the model: what it returns and when to use it.
- Credentials come from `.env` through `process.env`; add each name, empty, to
  `.env.example`. Never write a value into a file.
- Every `.js` file in `tools/` must be a tool. Code several tools share goes
  in one module in the project folder (for example `shop.js`).
- A tool runs only while this project runs. Runs started elsewhere (the console,
  a share link, a schedule) wait on it until a process answers. Do not add scripts, tests, config files or
wrappers: the class and `index.js` are the whole program.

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
updates changed skills, and publishes a new agent version only when the
instructions, model, knowledge, skills or tools changed.
