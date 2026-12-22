---
name: nixet-project
description: Start a Nixet agent as a tiny project that is built once with `npm run build` and run as often as needed with `npm start`, with its instructions, knowledge, skills and tools in plain files. Use whenever the user asks to build, create, start, scaffold or set up an agent or a Nixet project, or wants an agent kept in files they can edit.
---

# A Nixet agent as a project

Building an agent and running it are separate. `npm run build` puts the agent on
Nixet once: its instructions, model, knowledge, skills and the descriptions of
its tools. `npm start` then runs that agent by its id, as often as needed,
without uploading or publishing anything.

```
my-agent/
├── build/               everything that makes the agent
│   ├── agent.json       name, description, model
│   ├── instructions.md  how the agent behaves
│   ├── knowledge/       what it answers from, one topic per .md file
│   ├── skills/          optional: one .md file per skill, named after the file
│   └── build.js         npm run build
├── tools/index.js       optional: the tools it can call; their code runs where npm start runs
├── run.js               npm start
├── .env                 NIXET_API_KEY, and NIXET_AGENT_ID written by the build
└── package.json
```

`build/build.js` does four things in order: adds new and changed knowledge files
(and removes their old copies), saves changed skills, creates the agent or
publishes a new version of it, and writes the agent's id to `.env` as
`NIXET_AGENT_ID`. `run.js` opens a conversation with that id and passes the
tools, so the agent's calls run on this machine.

Keep both scripts plain: no classes, options objects, caching, retries or
logging layers. When the agent needs something more (memory, a guardrail), add
it to the version in `build.js`; when a run needs something more (a user, a
task), add it to `run.js`. Only when the user asks for it.

## Creating one

Scaffold from this skill's folder. It never overwrites a file, and names the
agent after the folder:

```bash
node "<this skill's folder>/scaffold.mjs" ./lumen-support
cd lumen-support && npm install
```

If running it needs the user's approval, ask. Do not retype the template.

Then write three things:

- **`build/agent.json`**: `name`, a one-line `description`, and the `model`.
  The build finds the agent by the id it saved in `.env`, so changing `name`
  or `description` and building again renames the same agent.
- **`build/instructions.md`**: the job, what to refuse, when to hand off, and to
  answer only from the knowledge.
- **`build/knowledge/`**: the facts, one short file per topic. Replace the
  starter `overview.md`.

Add `build/skills/<name>.md` only for expertise several agents share; the file
name is the skill name (lowercase, hyphens). Do not add scripts, tests, config
files or wrappers: `build.js`, `run.js` and `tools/` are the whole program.

The build owns the knowledge collection (`<project>-kb`, after the `name` in
`package.json`, so renaming the agent keeps it): a source that is not a file in
`build/knowledge/` is removed. If runs should add knowledge too, give
them a collection of their own.

## Tools

When the agent must look something up or act (an order, a ticket, a database),
add a tool to the list in `tools/index.js`:

```js
import { tool } from "@nixet/sdk";

export const tools = [
  tool({
    name: "order_status",
    description: "Look up an order by its number. Returns its status and delivery date.",
    input: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
    run: async ({ order }) => (await fetch(`${process.env.SHOP_URL}/orders/${order}`)).json(),
  }),
];
```

- The build sends Nixet each tool's name, description and input schema. Run
  `npm run build` again after adding a tool or changing those; changing only
  the code in `run` needs no build.
- When the agent calls a tool, the run pauses, `run` executes on the machine
  running `npm start`, and its return value (anything but a string as JSON) goes
  back to the agent. The code and its credentials never leave that machine.
- Write the description for the model: what it returns and when to use it.
- Credentials come from `.env` through `process.env`; add each name, empty, to
  `.env.example`. Never write a value into a file.
- Code several tools share goes in its own module in `tools/`, imported by
  `index.js`.
- A tool runs only while `npm start` runs. Runs started elsewhere (the console,
  a share link, a schedule) wait on it, and a version with these tools cannot be
  shared as a public chat page. For tools that must always be available, use an
  MCP server instead (the `nixet-mcp` skill).

## Models

| `model` | Needs |
| --- | --- |
| `{ "provider": "nix", "tier": "balanced" }` | Nothing; Nixet's managed model |
| `{ "provider": "openai", "model": "gpt-4o-mini" }` | The user's key, stored once as the secret `openai-api-key` |

If a run says "The managed nix model is not available", switch to `openai` and
build again. A run on `openai` without the secret is refused with a 400 naming
it. The user stores it in the console under Secrets, or with their key in `.env`
as `OPENAI_API_KEY`:

```bash
node --input-type=module -e 'process.loadEnvFile(); const { Nixet } = await import("@nixet/sdk"); await new Nixet().secrets.create({ name: "openai-api-key", value: process.env.OPENAI_API_KEY })'
```

Never ask for a key in chat or write one into a file.

## Building and running

```bash
cp .env.example .env         # the user adds NIXET_API_KEY
npm run build                # once, and after each change to build/ or tools/
npm start "Is it free?"      # one question
npm start                    # type questions; Ctrl+C to stop
```

Each build publishes a new agent version; runs never change the agent. To run
the same agent on another machine, copy the `NIXET_AGENT_ID` line from `.env`
instead of building there.

To delete the agent, confirm with the user first (there is no undo), then:

```bash
node --input-type=module -e 'process.loadEnvFile(); const { Nixet } = await import("@nixet/sdk"); await new Nixet().agents.del(process.env.NIXET_AGENT_ID)'
```

and remove the `NIXET_AGENT_ID` line from `.env`. Its runs and conversations are
kept; the next `npm run build` would create a new agent.

Check the agent by asking the questions that prove its job and reading the
answers. Report what you asked and what came back.
