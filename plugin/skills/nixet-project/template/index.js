// Runs this agent on Nixet. Brings it up to date with the files in this folder,
// then opens a chat.
//
//   npm start                    chat
//   npm start -- "a question"    ask once
//   npm run deploy               update the agent, no chat

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Nixet } from "@nixet/sdk";

try {
  process.loadEnvFile(); // .env, if there is one
} catch {}

const config = JSON.parse(readFileSync("agent.json", "utf8"));
const instructions = readFileSync("instructions.md", "utf8").trim();
const collection = config.collection ?? `${config.name}-kb`;
const nixet = new Nixet(); // reads NIXET_API_KEY

/** The .md and .txt files in a folder, as { name, text }. */
const files = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => /\.(md|txt)$/.test(file))
        .sort()
        .map((file) => ({
          name: file.replace(/\.(md|txt)$/, ""),
          text: readFileSync(`${dir}/${file}`, "utf8").trim(),
        }))
    : [];

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 8);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every item of a paginated list. */
async function all(list) {
  const items = [];
  for (let offset = 0; ; offset += 100) {
    const { data, count } = await list({ limit: 100, offset });
    items.push(...data);
    if (data.length < 100 || items.length >= count) return items;
  }
}

/** openai and anthropic run on your own key, stored once in Nixet as a secret. */
async function storeModelKey() {
  const provider = config.model?.provider ?? "nix";
  if (provider === "nix") return;
  const name = `${provider}-api-key`;
  const { data } = await nixet.secrets.list({ name });
  if (data.some((secret) => secret.name === name)) return;
  const value = process.env[`${provider.toUpperCase()}_API_KEY`];
  if (!value) throw new Error(`Put ${provider.toUpperCase()}_API_KEY in .env`);
  await nixet.secrets.create({ name, value });
  console.log(`Stored your ${provider} key in Nixet as ${name}`);
}

/** Each file in knowledge/ is one source. A changed file is added again, then its old copy removed. */
async function deployKnowledge() {
  const docs = files("knowledge");
  if (docs.length === 0) return [];

  let kb = (await nixet.knowledge.collections.list({ name: collection })).data.find((c) => c.name === collection);
  kb ??= await nixet.knowledge.collections.create({ name: collection, chunkStrategy: "markdown" });

  const existing = await all((page) => nixet.knowledge.sources.list({ collectionId: kb.id, ...page }));
  const wanted = new Map(docs.map((doc) => [`${doc.name} (rev ${hash(doc.text)})`, doc]));

  for (const [title, doc] of wanted) {
    if (existing.some((source) => source.title === title && source.status !== "failed")) continue;
    console.log(`Adding knowledge/${doc.name}`);
    let source = await nixet.knowledge.sources.create({ collection, kind: "text", title, content: doc.text });
    while (source.status !== "ready" && source.status !== "failed") {
      await sleep(2000);
      source = await nixet.knowledge.sources.retrieve(source.id);
    }
    if (source.status === "failed") throw new Error(`knowledge/${doc.name} could not be read: ${source.error}`);
  }

  for (const source of existing) {
    if (wanted.has(source.title)) continue;
    await nixet.knowledge.sources.del(source.id);
    console.log(`Removed old knowledge: ${source.title}`);
  }
  return [collection];
}

/** Each file in skills/ is a skill named after the file. Returns whether any changed. */
async function deploySkills() {
  const local = files("skills");
  const existing = local.length ? await all((page) => nixet.skills.list(page)) : [];
  let changed = false;

  for (const skill of local) {
    const found = existing.find((s) => s.name === skill.name);
    if (!found) {
      await nixet.skills.create({ name: skill.name, instructions: skill.text });
      console.log(`Created skill ${skill.name}`);
      changed = true;
      continue;
    }
    const versions = await all((page) => nixet.skills.versions.list(found.id, page));
    if (versions.find((v) => v.version === found.current_version)?.instructions.trim() === skill.text) continue;
    await nixet.skills.versions.create(found.id, { instructions: skill.text });
    console.log(`Updated skill ${skill.name}`);
    changed = true;
  }
  return { skills: local.map((s) => s.name), changed };
}

/** What a version says, comparable whether it came from the files or from Nixet. */
const fingerprint = (v) =>
  JSON.stringify([
    v.instructions.trim(),
    v.model?.provider ?? "nix",
    v.model?.model ?? v.model?.tier ?? "balanced",
    (v.tools ?? []).map((t) => t.name ?? t).sort(),
    [...(v.knowledge_collections ?? v.knowledgeCollections ?? [])].sort(),
    (v.skills ?? []).map((s) => s.name ?? s).sort(),
  ]);

/** Creates the agent, or publishes a new version when something here changed. */
async function deployAgent(knowledge, skills, skillsChanged) {
  const version = { instructions, model: config.model, tools: config.tools ?? [], knowledgeCollections: knowledge, skills };
  const agent = (await all((page) => nixet.agents.list(page))).find((a) => a.name === config.name);

  if (!agent) {
    const created = await nixet.agents.create({ name: config.name, description: config.description, ...version });
    console.log(`Created agent ${config.name}`);
    return created;
  }
  const live = agent.current_version && (await nixet.agents.versions.retrieve(agent.id, agent.current_version));
  if (live && !skillsChanged && fingerprint(live) === fingerprint(version)) return agent;

  const published = await nixet.agents.versions.create(agent.id, version);
  console.log(`Published ${config.name} ${published.version}`);
  return agent;
}

async function chat(agent) {
  const reference = "local-test-user";
  const user =
    (await nixet.users.list({ reference })).data.find((u) => u.reference === reference) ??
    (await nixet.users.create({ reference }));
  const conversation = await nixet.conversations.create({
    agentId: agent.id,
    userId: user.id,
    ...(config.memory ? { memory: { conversation: true, user: true } } : {}),
  });

  const ask = async (input) => {
    const reply = await nixet.conversations.send(conversation.id, { input });
    console.log(`\n${reply.message.content}\n`);
  };

  const question = process.argv.slice(2).filter((arg) => !arg.startsWith("--")).join(" ").trim();
  if (question) return ask(question);

  console.log(`Chatting with ${config.name}. Press Enter on an empty line to stop.\n`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  let open = true; // piped input closes the terminal as soon as it has been read
  terminal.on("close", () => (open = false));
  terminal.prompt();
  for await (const line of terminal) {
    if (!line.trim()) break;
    await ask(line.trim()).catch((error) => console.error(`Error: ${error.message}\n`));
    if (open) terminal.prompt();
  }
  terminal.close();
}

try {
  await storeModelKey();
  const knowledge = await deployKnowledge();
  const { skills, changed } = await deploySkills();
  const agent = await deployAgent(knowledge, skills, changed);
  if (!process.argv.includes("--deploy")) await chat(agent);
} catch (error) {
  console.error(`Error: ${error.status ? `${error.status} ` : ""}${error.message}`);
  process.exitCode = 1;
}
