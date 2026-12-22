// npm start "your question"   ask once
// npm start                   type questions, Ctrl+C to stop

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Agent } from "./agent.js";

const agent = new Agent({
  ...JSON.parse(readFileSync("agent.json", "utf8")),
  instructions: readFileSync("instructions.md", "utf8"),
});

await agent.uploadKnowledge("knowledge"); // 1. knowledge
await agent.uploadSkills("skills"); //       2. skills
await agent.loadTools("tools"); //           3. tools, which run on this machine
await agent.deploy(); //                     4. create or update the agent

const question = process.argv.slice(2).join(" ");
if (question) {
  console.log(`\n${await agent.ask(question)}\n`);
} else {
  console.log(`Ask ${agent.name} something:`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim()) console.log(`\n${await agent.ask(line)}\n`);
  }
}
