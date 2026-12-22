// npm start "your question"   ask once
// npm start                   type questions, Ctrl+C to stop
//
// Runs the agent that npm run build put on Nixet. Its tools run here.

import { createInterface } from "node:readline";
import { Nixet } from "@nixet/sdk";
import { tools } from "./tools/index.js";

process.loadEnvFile(); // NIXET_API_KEY, and NIXET_AGENT_ID from npm run build
const agentId = process.env.NIXET_AGENT_ID;
if (!agentId) {
  console.error("No NIXET_AGENT_ID in .env. Run npm run build first.");
  process.exit(1);
}
const nixet = new Nixet();

const conversation = await nixet.conversations.create({ agentId });
const ask = async (input) => (await nixet.conversations.send(conversation.id, { input, tools })).message.content;

const question = process.argv.slice(2).join(" ");
if (question) {
  console.log(`\n${await ask(question)}\n`);
} else {
  console.log("Ask something:");
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim()) console.log(`\n${await ask(line)}\n`);
  }
}
