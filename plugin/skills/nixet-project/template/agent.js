import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Nixet } from "@nixet/sdk";

process.loadEnvFile(); // NIXET_API_KEY from .env
const nixet = new Nixet();

/** The .md files in a folder, as { name, text }. */
const readFolder = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith(".md"))
        .map((file) => ({ name: file.slice(0, -3), text: readFileSync(`${dir}/${file}`, "utf8").trim() }))
    : [];

/** JSON with every object's keys in order, so two copies of a schema compare equal. */
const canonical = (value) =>
  JSON.stringify(value, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));

export class Agent {
  constructor({ name, description, model, instructions }) {
    this.name = name;
    this.description = description;
    this.model = model;
    this.instructions = instructions.trim();
    this.collection = `${name}-kb`;
    this.skills = [];
    this.tools = [];
    this.changed = false;
  }

  // Knowledge

  async listKnowledge() {
    const kb =
      (await nixet.knowledge.collections.list({ name: this.collection })).data[0] ??
      (await nixet.knowledge.collections.create({ name: this.collection, chunkStrategy: "markdown" }));
    return (await nixet.knowledge.sources.list({ collectionId: kb.id, limit: 100 })).data;
  }

  async createKnowledge(title, text) {
    console.log(`Adding knowledge: ${title}`);
    let source = await nixet.knowledge.sources.create({ collection: this.collection, kind: "text", title, content: text });
    while (source.status !== "ready" && source.status !== "failed") {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      source = await nixet.knowledge.sources.retrieve(source.id);
    }
  }

  /** Adds new and changed files from the folder, and removes the old copies. */
  async uploadKnowledge(dir) {
    const files = readFolder(dir).map((file) => ({
      ...file,
      title: `${file.name} ${createHash("md5").update(file.text).digest("hex").slice(0, 8)}`,
    }));
    const existing = await this.listKnowledge();
    for (const file of files) {
      if (!existing.some((source) => source.title === file.title)) await this.createKnowledge(file.title, file.text);
    }
    for (const source of existing) {
      if (!files.some((file) => file.title === source.title)) await nixet.knowledge.sources.del(source.id);
    }
  }

  // Skills

  async listSkills() {
    return (await nixet.skills.list({ limit: 100 })).data;
  }

  /** Creates the skill, or saves a new version when its instructions changed. */
  async createSkill(name, instructions) {
    const skill = (await this.listSkills()).find((s) => s.name === name);
    if (!skill) {
      await nixet.skills.create({ name, instructions });
    } else {
      const versions = (await nixet.skills.versions.list(skill.id, { limit: 100 })).data;
      if (versions.find((v) => v.version === skill.current_version)?.instructions === instructions) return;
      await nixet.skills.versions.create(skill.id, { instructions });
    }
    console.log(`Saved skill: ${name}`);
    this.changed = true;
  }

  async uploadSkills(dir) {
    for (const { name, text } of readFolder(dir)) {
      await this.createSkill(name, text);
      this.skills.push(name);
    }
  }

  // Tools: one .js file per tool, each `export default tool({ ... })`. Their code runs on this machine.

  async loadTools(dir) {
    if (!existsSync(dir)) return;
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".js")).sort()) {
      const loaded = (await import(pathToFileURL(resolve(dir, file)).href)).default;
      if (typeof loaded?.run !== "function") throw new Error(`${dir}/${file} must \`export default tool({ ... })\``);
      this.tools.push(loaded);
    }
  }

  // Agent

  /** Creates the agent, or publishes a new version when something changed. */
  async deploy() {
    const version = {
      instructions: this.instructions,
      model: this.model,
      knowledgeCollections: [this.collection],
      skills: this.skills,
      tools: this.tools,
    };
    const agent = (await nixet.agents.list({ limit: 100 })).data.find((a) => a.name === this.name);
    if (!agent) {
      this.id = (await nixet.agents.create({ name: this.name, description: this.description, ...version })).id;
      console.log(`Created agent: ${this.name}`);
      return;
    }
    this.id = agent.id;
    const live = await nixet.agents.versions.retrieve(agent.id, agent.current_version);
    const modelChanged = ["provider", "model", "tier"].some((key) => live.model[key] !== this.model[key]);
    const described = (tools) => canonical(tools.map((t) => [t.name, t.description, t.input_schema ?? t.input]).sort());
    const toolsChanged = described(live.client_tools ?? []) !== described(this.tools);
    if (this.changed || modelChanged || toolsChanged || live.instructions !== this.instructions) {
      await nixet.agents.versions.create(agent.id, version);
      console.log(`Updated agent: ${this.name}`);
    }
  }

  async ask(question) {
    this.conversation ??= await nixet.conversations.create({ agentId: this.id });
    return (await nixet.conversations.send(this.conversation.id, { input: question, tools: this.tools })).message.content;
  }
}
