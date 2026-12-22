# my-agent

```bash
npm install
cp .env.example .env              # add your NIXET_API_KEY
npm start "Is it free?"
```

| File | What it is |
| --- | --- |
| `agent.json` | Name and model |
| `instructions.md` | How the agent behaves |
| `knowledge/` | What it answers from, one topic per file |
| `skills/` | Optional. One `.md` file per skill, named after the file |
| `tools/` | Optional. One `.js` file per tool; its code runs on your machine |
| `agent.js` | `class Agent`: knowledge, skills, tools, deploy, ask |
| `index.js` | Runs the steps: knowledge, skills, tools, deploy, then asks |

A tool is one file in `tools/`:

```js
import { tool } from "@nixet/sdk";

export default tool({
  name: "order_status",
  description: "Look up an order by its number. Returns its status and delivery date.",
  input: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
  run: async ({ order }) => (await fetch(`https://shop.example/api/orders/${order}`)).json(),
});
```

When the agent calls it, the run pauses, `run` executes here and its result goes back to the agent.
Nixet stores only the name, description and input; the code and anything it reads stay on your machine.

To run on your own OpenAI key, set `"model": { "provider": "openai", "model": "gpt-4o-mini" }`
and store the key once in the console under Secrets as `openai-api-key`.
