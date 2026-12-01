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
| `agent.js` | `class Agent`: knowledge, skills, deploy, ask |
| `index.js` | Runs the steps: knowledge, skills, deploy, then asks |

To run on your own OpenAI key, set `"model": { "provider": "openai", "model": "gpt-4o-mini" }`
and store the key once in the console under Secrets as `openai-api-key`.
