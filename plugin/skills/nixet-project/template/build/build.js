// npm run build    puts the agent on Nixet. Run it once, then again after changing build/ or tools/.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Nixet } from "@nixet/sdk";
import { tools } from "../tools/index.js";

process.loadEnvFile(); // NIXET_API_KEY
const nixet = new Nixet();

const read = (path) => readFileSync(`build/${path}`, "utf8").trim();
const folder = (dir) =>
  existsSync(`build/${dir}`)
    ? readdirSync(`build/${dir}`)
        .filter((file) => file.endsWith(".md"))
        .map((file) => ({ name: file.slice(0, -3), text: read(`${dir}/${file}`) }))
    : [];
const { name, description, model } = JSON.parse(read("agent.json"));

// 1. knowledge: adds new and changed files, and removes the old copies. The collection is named
//    after the project (package.json), which stays the same when the agent is renamed.
const collection = `${JSON.parse(readFileSync("package.json", "utf8")).name}-kb`;
const kb =
  (await nixet.knowledge.collections.list({ name: collection })).data[0] ??
  (await nixet.knowledge.collections.create({ name: collection, chunkStrategy: "markdown" }));
const files = folder("knowledge").map((file) => ({
  ...file,
  title: `${file.name} ${createHash("md5").update(file.text).digest("hex").slice(0, 8)}`,
}));
const sources = (await nixet.knowledge.sources.list({ collectionId: kb.id, limit: 100 })).data;
for (const file of files.filter((file) => !sources.some((source) => source.title === file.title))) {
  console.log(`Adding knowledge: ${file.name}`);
  let source = await nixet.knowledge.sources.create({ collection, kind: "text", title: file.title, content: file.text });
  while (source.status !== "ready" && source.status !== "failed") {
    await sleep(2000);
    source = await nixet.knowledge.sources.retrieve(source.id);
  }
  if (source.status === "failed") console.warn(`Not searchable: ${file.name}: ${source.error}`);
}
for (const source of sources.filter((source) => !files.some((file) => file.title === source.title))) {
  await nixet.knowledge.sources.del(source.id);
}

// 2. skills: a new version only when its text changed
const skills = folder("skills");
const existing = (await nixet.skills.list({ limit: 100 })).data;
for (const { name: skillName, text } of skills) {
  const skill = existing.find((s) => s.name === skillName);
  if (!skill) {
    await nixet.skills.create({ name: skillName, instructions: text });
  } else {
    const versions = (await nixet.skills.versions.list(skill.id, { limit: 100 })).data;
    if (versions.find((v) => v.version === skill.current_version)?.instructions === text) continue;
    await nixet.skills.versions.create(skill.id, { instructions: text });
  }
  console.log(`Saved skill: ${skillName}`);
}

// 3. the agent: created the first time, a new version after that. It is found by the id the
//    first build saved, so changing the name in agent.json renames it rather than making another.
const version = {
  instructions: read("instructions.md"),
  model,
  skills: skills.map((skill) => skill.name),
  tools,
  knowledgeCollections: [collection],
};
const saved = process.env.NIXET_AGENT_ID;
let agent =
  (saved && (await nixet.agents.retrieve(saved).catch(() => null))) ||
  (await nixet.agents.list({ limit: 100 })).data.find((a) => a.name === name);
if (agent) {
  if (agent.name !== name || (agent.description ?? "") !== (description ?? "")) {
    await nixet.agents.update(agent.id, { name, description: description ?? "" });
    console.log(`Renamed: ${agent.name} → ${name}`);
  }
  await nixet.agents.versions.create(agent.id, version);
} else {
  agent = await nixet.agents.create({ name, description, ...version });
}

// 4. its id, for run.js
const env = readFileSync(".env", "utf8").replace(/\n*^NIXET_AGENT_ID=.*$/m, "").trimEnd();
writeFileSync(".env", `${env}\nNIXET_AGENT_ID=${agent.id}\n`);
console.log(`${name} is on Nixet: ${agent.id}`);
