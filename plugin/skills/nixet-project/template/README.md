# my-agent

```bash
npm install
cp .env.example .env      # add your NIXET_API_KEY
npm run build             # once: puts the agent on Nixet and saves its id in .env
npm start "Is it free?"   # as often as you like
```

Build again only after changing `build/` or `tools/`. To run on another machine, copy the
`NIXET_AGENT_ID` line from `.env` instead of building.

| Path | What it is |
| --- | --- |
| `build/agent.json` | Name, description and model |
| `build/instructions.md` | How the agent behaves |
| `build/knowledge/` | What it answers from, one topic per file |
| `build/skills/` | Optional. One `.md` file per skill, named after the file |
| `build/build.js` | `npm run build`: creates the agent, or publishes a new version of it |
| `tools/index.js` | Optional. The tools the agent can call; their code runs where `npm start` runs |
| `run.js` | `npm start`: asks the agent |

A tool, in `tools/index.js`:

```js
tool({
  name: "order_status",
  description: "Look up an order by its number. Returns its status and delivery date.",
  input: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
  run: async ({ order }) => (await fetch(`${process.env.SHOP_URL}/orders/${order}`)).json(),
}),
```

When the agent calls it, the run pauses, `run` executes here and its result goes back to the agent.
Nixet stores only the name, description and input; the code and anything it reads stay on your machine.

To run on your own OpenAI key, set `"model": { "provider": "openai", "model": "gpt-4o-mini" }`
and store the key once in the console under Secrets as `openai-api-key`.
