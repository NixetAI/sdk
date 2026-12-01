# my-agent

A Nixet agent. Edit the files, then run it.

```bash
npm install
cp .env.example .env        # add your NIXET_API_KEY
npm start                   # updates the agent on Nixet, then chats
npm start -- "Is it free?"  # one question
npm run deploy              # update only
```

| File | What it is |
| --- | --- |
| `agent.json` | Name, model, tools, and whether it remembers people (`memory`) |
| `instructions.md` | How the agent behaves |
| `knowledge/*.md` | What it answers from. One topic per file |
| `skills/*.md` | Optional. Expertise several agents share, one skill per file |
| `index.js` | Runs it. You rarely need to touch it |

Each run changes only what changed: an edited knowledge file is added again and
its old copy removed, and edited instructions publish a new version of the agent.

To use your own OpenAI key, set `"model": { "provider": "openai", "model": "gpt-4o-mini" }`
in `agent.json` and put `OPENAI_API_KEY` in `.env`.
