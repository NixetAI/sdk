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
| `index.js` | 1. uploads the knowledge, 2. creates or updates the agent, 3. asks it |

To run on your own OpenAI key, set `"model": { "provider": "openai", "model": "gpt-4o-mini" }`
and store the key once in the console under Secrets as `openai-api-key`.
