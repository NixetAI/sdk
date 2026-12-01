// npm start "your question"   ask once
// npm start                   then type questions, Ctrl+C to stop

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Nixet } from "@nixet/sdk";

process.loadEnvFile(); // NIXET_API_KEY from .env
const nixet = new Nixet();
const { name, description, model } = JSON.parse(readFileSync("agent.json", "utf8"));
const instructions = readFileSync("instructions.md", "utf8").trim(); // Nixet stores it trimmed
const collection = `${name}-kb`;

// 1. Knowledge: upload each file in knowledge/. A changed file is uploaded
//    again and its old copy removed.
let kb = (await nixet.knowledge.collections.list({ name: collection })).data[0];
kb ??= await nixet.knowledge.collections.create({ name: collection, chunkStrategy: "markdown" });

const uploaded = (await nixet.knowledge.sources.list({ collectionId: kb.id, limit: 100 })).data;
const files = readdirSync("knowledge").map((file) => {
  const text = readFileSync(`knowledge/${file}`, "utf8");
  const version = createHash("md5").update(text).digest("hex").slice(0, 8);
  return { title: `${file} ${version}`, text };
});

for (const file of files) {
  if (uploaded.some((source) => source.title === file.title)) continue;
  console.log(`Uploading ${file.title}`);
  let source = await nixet.knowledge.sources.create({ collection, kind: "text", title: file.title, content: file.text });
  while (source.status !== "ready" && source.status !== "failed") {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    source = await nixet.knowledge.sources.retrieve(source.id);
  }
}
for (const source of uploaded) {
  if (!files.some((file) => file.title === source.title)) await nixet.knowledge.sources.del(source.id);
}

// 2. Agent: create it, or publish a new version when the instructions or model changed.
const version = { instructions, model, knowledgeCollections: [collection] };
let agent = (await nixet.agents.list({ limit: 100 })).data.find((a) => a.name === name);
if (!agent) {
  agent = await nixet.agents.create({ name, description, ...version });
} else {
  const live = await nixet.agents.versions.retrieve(agent.id, agent.current_version);
  const modelChanged = ["provider", "model", "tier"].some((key) => live.model[key] !== model[key]);
  if (live.instructions !== instructions || modelChanged) {
    await nixet.agents.versions.create(agent.id, version);
  }
}

// 3. Run: ask it.
const conversation = await nixet.conversations.create({ agentId: agent.id });
const ask = async (input) => {
  const reply = await nixet.conversations.send(conversation.id, { input });
  console.log(`\n${reply.message.content}\n`);
};

const question = process.argv.slice(2).join(" ");
if (question) {
  await ask(question);
} else {
  console.log(`Ask ${name} something:`);
  for await (const line of createInterface({ input: process.stdin })) if (line.trim()) await ask(line);
}
