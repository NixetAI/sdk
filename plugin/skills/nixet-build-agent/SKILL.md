---
name: nixet-build-agent
description: Create a Nixet agent and publish its first version. Use when the user asks to build, create, or scaffold an agent, or mentions Nixet agents, instructions, tools or model tiers.
---

# Building a Nixet agent

An agent is an identity; its behaviour lives in immutable versions. Creating one
means writing a version, so decide the configuration before calling the API.

## Where it lives

An agent someone will keep working on belongs in a small project, not a long
script: `build/agent.json`, `build/instructions.md` and a `build/knowledge/`
folder, built once with `npm run build` and run with `npm start`. Load
`nixet-project` and scaffold from its template. The decisions below still apply;
they become the contents of `build/agent.json` and `build/instructions.md`.

Write the calls below directly only for a one-off, or inside an application that
creates agents as part of what it does.

## Before writing code

Establish four things. Ask only about what the user has not already said.

| | |
| --- | --- |
| **Purpose** | What the agent does, in one sentence |
| **Instructions** | The system prompt. Specific beats clever |
| **Model** | A managed tier, or the user's own provider |
| **Tools** | Only what it needs. `calculate`, `current_time` |

## Creating it

```ts
import { Nixet } from "@nixet/sdk";

const nixet = new Nixet();   // reads NIXET_API_KEY

const agent = await nixet.agents.create({
  name: "Support Assistant",
  description: "Answers product questions.",
  instructions: "You are concise. Cite the documentation when you can.",
  model: { provider: "nix", tier: "balanced" },
  tools: ["calculate"],
});
```

One call creates the identity and publishes `v1`. Omitting `instructions`
creates an identity that cannot run yet, which is rarely what someone wants.

## Choosing a model

The managed provider needs no key of the user's own:

| Tier | For |
| --- | --- |
| `fast` | Short, straightforward work |
| `balanced` | The default |
| `powerful` | Harder reasoning, longer context |

To name a specific model, the user must bring their own provider key:

```ts
model: { provider: "openai", model: "gpt-4o-mini" }
model: { provider: "anthropic", model: "claude-sonnet-4-20250514" }
```

Nixet never supplies a key for these. Before the first run, the user stores
theirs once per environment as the secret `openai-api-key` or
`anthropic-api-key` (console → Secrets, or the call below). Read it from the
user's environment; never write a key into code or print it.

```ts
await nixet.secrets.create({ name: "openai-api-key", value: process.env.OPENAI_API_KEY! });
```

Without it, every run on that provider is refused with a `400` naming the
secret. Creating the agent and publishing still succeed.

`tier` exists only on `nix`, and `model` is required on the others. The types
enforce this, so a wrong combination fails to compile.

## Writing instructions

Instructions are the agent. Weak instructions cannot be fixed by a better model.

- State the job, then the constraints: *"Answer support questions. If the docs do
  not cover it, say so rather than guessing."*
- Name when to use a tool: *"Use `calculate` for any arithmetic."* Without this,
  an agent often does mental arithmetic and gets it wrong.
- Say what not to do, if it matters: *"Never quote prices."*

## Changing an agent later

Versions are immutable, so publish a new one:

```ts
await nixet.agents.versions.create(agent.id, {
  instructions: "…revised…",
});
```

Numbered in order, and the published version becomes the default for new runs.
Pass `publish: false` to stage a change without sending traffic to it.

The name and description are not part of a version, so they change in place:

```ts
await nixet.agents.update(agent.id, { name: "billing-desk", description: "Answers billing questions." });
```

Runs, conversations, tasks and share links refer to the agent by id, so a rename
breaks none of them. A team version that names it as a member keeps working too,
because a team pins its members at publish; publishing the team again needs the
new name. Code that looks the agent up by name must use the new one.

## Deleting an agent

```ts
await nixet.agents.del(agent.id);
```

It leaves every list and cannot run, be published or be renamed again; its
share links stop working, and a team cannot take it as a member (a team that
already has it fails when it picks it, until the team is published without it).
Its runs,
conversations, usage and versions are kept and still name it, and the name can
be used for a new agent. There is no undo, so confirm with the user before
deleting, and say which agent by name and id.

## Checks worth making

- An unknown tool name is rejected when the version publishes, not mid-run. If
  the user names a tool, confirm it exists rather than assuming.
- `agent.version.digest` is the hash of the frozen configuration. Worth showing
  the user, because every run records it.
- A version naming an MCP server can refuse to publish for a reason nobody
  typed: a `destructive` tool takes `ask` by default, which is not yet
  enforceable. See `nixet-mcp`.
