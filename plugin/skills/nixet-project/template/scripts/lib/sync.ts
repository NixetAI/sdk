import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  Agent,
  AgentVersion,
  CreateVersionParams,
  KnowledgeCollection,
  KnowledgeSource,
  McpServer,
  ModelConfig,
  Nixet,
  RedactionPolicy,
  RedactionPolicyInput,
  Skill,
} from "@nixet/sdk";
import { findAgent, listAll, sleep } from "./nixet.js";
import {
  AGENT_FACTS_FILE,
  baseTitle,
  isManagedTitle,
  modelLabel,
  providerKeySecret,
  storedTitle,
  type AgentSpec,
  type CollectionSpec,
  type GuardrailBindingSpec,
  type GuardrailSpec,
  type McpSpec,
  type Project,
  type SourceSpec,
} from "./project.js";
import { describeError, heading, type Report } from "./report.js";

/**
 * Makes Nixet match the project folders.
 *
 * Every step looks before it writes, so a second push changes nothing. What
 * cannot be edited in place is replaced instead: a changed knowledge file is
 * ingested again and the old copy removed once the new one is searchable; a
 * changed agent or skill publishes a new immutable version. A dry run reports
 * the same plan without writing anything.
 *
 * Order matters: an agent version that names a collection, skill, guardrail or
 * MCP server is refused unless that thing exists, so those come first and the
 * agent is not published while any of them failed.
 */

/** The SDK returns guardrails without exporting their type by name. */
type Guardrail = Awaited<ReturnType<Nixet["guardrails"]["retrieve"]>>;

const INGEST_TIMEOUT_MS = 10 * 60_000;
const POLL_MS = 3_000;

export class Sync {
  /** Skill name → the version a bare reference will pin. `next` in a dry run. */
  private readonly skillVersions = new Map<string, string>();
  /** Things the agent depends on that did not make it. */
  private readonly blocked: string[] = [];

  constructor(
    private readonly nixet: Nixet,
    private readonly project: Project,
    private readonly report: Report,
    private readonly dryRun: boolean,
  ) {}

  async run(): Promise<void> {
    const { project } = this;

    heading("Model key");
    await this.step("model key", () => this.modelKey());

    if (project.guardrails.length > 0 || project.agent.guardrails) {
      heading("Guardrails");
      await this.step("guardrails", () => this.guardrails(), true);
    }

    if (project.mcpServers.length > 0 || project.agent.mcpServers.length > 0) {
      heading("MCP servers");
      await this.step("MCP servers", () => this.mcpServers(), true);
    }

    if (project.collections.length > 0 || project.agent.knowledge.length > 0) {
      heading("Knowledge");
      for (const collection of project.collections) {
        await this.step(`collection ${collection.name}`, () => this.collection(collection), true);
      }
      await this.step("knowledge references", () => this.remoteCollections(), true);
    }

    if (project.skills.length > 0 || project.agent.skills.length > 0) {
      heading("Skills");
      await this.step("skills", () => this.skills(), true);
    }

    heading("Agent");
    const agent = await this.step(`agent ${project.agent.name}`, () => this.agent());

    if (project.memory.managesFacts) {
      heading("Memory");
      if (agent) await this.step("agent facts", () => this.agentFacts(agent));
      else this.report.add("agent facts", this.dryRun ? "planned" : "skipped", "stored once the agent exists");
    }
  }

  /** Runs one step; a throw is reported, and blocks the agent when `blocking`. */
  private async step<T>(name: string, work: () => Promise<T>, blocking = false): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      this.report.add(name, "failed", describeError(error));
      if (blocking) this.blocked.push(name);
      return undefined;
    }
  }

  private fail(step: string, detail: string): void {
    this.report.add(step, "failed", detail);
    this.blocked.push(step);
  }

  // ---------------------------------------------------------------- model key

  private async modelKey(): Promise<void> {
    const secret = providerKeySecret(this.project.agent.model);
    if (!secret) {
      this.report.add("model key", "unchanged", "nix is managed by Nixet; no key of yours is used");
      return;
    }
    const found = (await this.nixet.secrets.list({ name: secret })).data.some((s) => s.name === secret);
    if (found) this.report.add(`secret ${secret}`, "unchanged", "stored");
    else this.report.add(`secret ${secret}`, "warning", "not stored, so every run will be refused with a 400. Run: npm run init");
  }

  // ---------------------------------------------------------------- guardrails

  private async guardrails(): Promise<void> {
    const remote = await listAll((page) => this.nixet.guardrails.list(page));

    for (const spec of this.project.guardrails) {
      const step = `guardrail ${spec.name}`;
      const found = remote.find((g) => g.name === spec.name);
      if (!found) {
        if (this.dryRun) this.report.add(step, "planned", "would create");
        else this.report.add(step, "created", (await this.nixet.guardrails.create(spec)).id);
        continue;
      }
      const diffs = guardrailDiffs(found, spec);
      if (diffs.length === 0) this.report.add(step, "unchanged", found.id);
      else {
        this.report.add(
          step,
          "warning",
          `the file differs (${diffs.join(", ")}), and a guardrail cannot be changed through the API. ` +
            "Save the new rules under a new file name and point agent.json at it",
        );
      }
    }

    const binding = this.project.agent.guardrails;
    const named = [...(binding?.input ?? []), ...(binding?.output ?? []), ...(binding?.tool_result ?? [])];
    for (const name of new Set(named)) {
      const local = this.project.guardrails.some((g) => g.name === name);
      if (!local && !remote.some((g) => g.name === name)) {
        this.fail(`guardrail ${name}`, "agent.json uses it, but it is neither in guardrails/ nor in Nixet");
      }
    }
  }

  // ---------------------------------------------------------------- MCP servers

  private async mcpServers(): Promise<void> {
    const remote = await listAll((page) => this.nixet.mcpServers.list(page));

    for (const spec of this.project.mcpServers) {
      const step = `MCP server ${spec.name}`;
      const found = remote.find((s) => s.name === spec.name);
      const fields = {
        url: spec.url,
        transport: spec.transport ?? "http",
        ...(spec.description ? { description: spec.description } : {}),
        auth: spec.auth ?? { type: "none" as const },
      };

      if (!found) {
        if (this.dryRun) {
          this.report.add(step, "planned", "would register");
          continue;
        }
        const created = await this.nixet.mcpServers.create({ name: spec.name, ...fields });
        this.reportServer(step, "created", created);
        continue;
      }

      const diffs = mcpDiffs(found, spec);
      if (diffs.length === 0) this.reportServer(step, "unchanged", found);
      else if (this.dryRun) this.report.add(step, "planned", `would update ${diffs.join(", ")}`);
      else this.reportServer(step, "updated", await this.nixet.mcpServers.update(found.id, fields));
    }

    for (const name of this.project.agent.mcpServers) {
      const local = this.project.mcpServers.some((s) => s.name === name);
      if (!local && !remote.some((s) => s.name === name)) {
        this.fail(`MCP server ${name}`, "agent.json uses it, but it is neither in mcp/ nor in Nixet");
      }
    }
  }

  private reportServer(step: string, outcome: "created" | "updated" | "unchanged", server: McpServer): void {
    if (server.last_error) {
      this.report.add(step, "warning", `${outcome}, but Nixet could not reach it: ${truncate(server.last_error, 160)}`);
    } else {
      this.report.add(step, outcome, `${server.id}, ${server.tool_count} tools`);
    }
  }

  // ---------------------------------------------------------------- knowledge

  private async collection(spec: CollectionSpec): Promise<void> {
    const step = `collection ${spec.name}`;
    let found = (await this.nixet.knowledge.collections.list({ name: spec.name })).data.find(
      (c) => c.name === spec.name,
    );

    if (found) {
      const theirs = `${found.chunk_strategy} ${found.chunk_size}/${found.chunk_overlap}`;
      const ours = `${spec.chunkStrategy} ${spec.chunkSize}/${spec.chunkOverlap}`;
      if (theirs !== ours) {
        this.fail(
          step,
          `exists with chunking ${theirs}, collection.json says ${ours}. Chunking is fixed when a collection ` +
            "is created: set collection.json back, or rename the folder to build a new collection",
        );
        return;
      }
      this.report.add(step, "unchanged", `${found.id}, ${found.source_count} sources, ${found.chunk_count} chunks`);
    } else if (this.dryRun) {
      this.report.add(step, "planned", `would create (${spec.chunkStrategy} ${spec.chunkSize}/${spec.chunkOverlap})`);
      for (const source of spec.sources) this.report.add(`  ${source.file}`, "planned", "would add");
      return;
    } else {
      found = await this.nixet.knowledge.collections.create({
        name: spec.name,
        ...(spec.description ? { description: spec.description } : {}),
        chunkStrategy: spec.chunkStrategy,
        chunkSize: spec.chunkSize,
        chunkOverlap: spec.chunkOverlap,
      });
      this.report.add(step, "created", `${found.id}, embedded with ${found.embedding_model}`);
    }

    await this.sources(found, spec);
  }

  private async sources(collection: KnowledgeCollection, spec: CollectionSpec): Promise<void> {
    const remote = await listAll((page) =>
      this.nixet.knowledge.sources.list({ collectionId: collection.id, ...page }),
    );
    const kept: { spec: SourceSpec; source: KnowledgeSource; added: boolean }[] = [];

    for (const source of spec.sources) {
      const step = `  ${source.file}`;
      const same = remote.filter((r) => r.title === storedTitle(source));
      const usable = same.find((r) => r.status === "ready") ?? same.find((r) => r.status !== "failed");
      if (usable) {
        kept.push({ spec: source, source: usable, added: false });
        continue;
      }
      const replacing = remote.some((r) => isManagedTitle(r.title) && baseTitle(r.title) === source.title);
      if (this.dryRun) {
        this.report.add(step, "planned", replacing ? "changed; would ingest again" : "would add");
        continue;
      }
      try {
        kept.push({ spec: source, source: await this.addSource(collection.name, source), added: true });
      } catch (error) {
        this.report.add(step, "failed", `could not add: ${describeError(error)}`);
      }
    }

    const latest = await this.waitUntilSettled(kept.map(({ source }) => source));
    const ready = new Set<string>();

    for (const { spec: source, source: initial, added } of kept) {
      const step = `  ${source.file}`;
      const now = latest.get(initial.id) ?? initial;
      if (now.status === "ready") {
        ready.add(source.title);
        this.report.add(step, added ? "created" : "unchanged", `${now.chunk_count} chunks`);
      } else if (now.status === "failed") {
        this.report.add(step, "failed", `ingestion failed: ${now.error ?? "no reason given"} (${now.id})`);
      } else {
        this.report.add(step, "warning", `still ${now.status} after ${INGEST_TIMEOUT_MS / 60_000} minutes (${now.id}); push again later`);
      }
    }

    // Tidy what this project put there before. A replaced copy goes only once
    // its successor is searchable; a file deleted from the folder goes now.
    // Sources without a revision suffix were added some other way: left alone.
    const local = new Map(spec.sources.map((s) => [s.title, s]));
    const keptIds = new Set(kept.map(({ source }) => source.id));
    for (const old of remote) {
      if (keptIds.has(old.id) || !isManagedTitle(old.title)) continue;
      const title = baseTitle(old.title);
      const why = !local.has(title)
        ? "its file is gone from the folder"
        : old.status === "failed"
          ? "an earlier attempt that failed"
          : ready.has(title)
            ? "replaced by the new copy"
            : undefined;
      if (!why) continue;
      const step = `  ${title} (${old.id})`;
      if (this.dryRun) {
        this.report.add(step, "planned", `would remove: ${why}`);
        continue;
      }
      try {
        await this.nixet.knowledge.sources.del(old.id);
        this.report.add(step, "deleted", why);
      } catch (error) {
        this.report.add(step, "warning", `could not remove (${why}): ${describeError(error)}`);
      }
    }

    const foreign = remote.filter((r) => !isManagedTitle(r.title));
    if (foreign.length > 0) {
      this.report.add(
        `  ${foreign.length} other source(s)`,
        "unchanged",
        "added outside this project, so left as they are",
      );
    }
  }

  private async addSource(collection: string, source: SourceSpec): Promise<KnowledgeSource> {
    const title = storedTitle(source);
    if (source.kind === "file") {
      const converted = await this.nixet.documents.convert({
        file: new Uint8Array(readFileSync(join(this.project.root, source.file))),
        filename: basename(source.file),
        collection,
        title,
      });
      if (!converted.source) throw new Error("the document was converted but not filed as a source");
      return this.nixet.knowledge.sources.retrieve(converted.source.id);
    }
    return this.nixet.knowledge.sources.create({ collection, kind: source.kind, title, content: source.content });
  }

  private async waitUntilSettled(sources: KnowledgeSource[]): Promise<Map<string, KnowledgeSource>> {
    const latest = new Map(sources.map((s) => [s.id, s]));
    const settled = (s: KnowledgeSource) => s.status === "ready" || s.status === "failed";
    const deadline = Date.now() + INGEST_TIMEOUT_MS;
    let lastNote = 0;

    let pending = sources.filter((s) => !settled(s));
    while (pending.length > 0 && Date.now() < deadline) {
      if (Date.now() - lastNote > 15_000) {
        console.log(`  waiting for ${pending.length} source(s): ${pending.map((s) => `${baseTitle(s.title)} ${s.status}`).join(", ")}`);
        lastNote = Date.now();
      }
      await sleep(POLL_MS);
      const current = await Promise.all(pending.map((s) => this.nixet.knowledge.sources.retrieve(s.id)));
      for (const s of current) latest.set(s.id, s);
      pending = current.filter((s) => !settled(s));
    }
    return latest;
  }

  /** Collections agent.json names that this project does not hold must already exist. */
  private async remoteCollections(): Promise<void> {
    for (const name of this.project.agent.knowledge) {
      if (this.project.collections.some((c) => c.name === name)) continue;
      const found = (await this.nixet.knowledge.collections.list({ name })).data.some((c) => c.name === name);
      if (found) this.report.add(`collection ${name}`, "unchanged", "not in knowledge/, used as it is in Nixet");
      else this.fail(`collection ${name}`, "agent.json uses it, but it is neither in knowledge/ nor in Nixet");
    }
  }

  // ---------------------------------------------------------------- skills

  private async skills(): Promise<void> {
    const remote = await listAll((page) => this.nixet.skills.list(page));

    for (const spec of this.project.skills) {
      const step = `skill ${spec.name}`;
      const found = remote.find((s) => s.name === spec.name);

      if (!found) {
        if (this.dryRun) {
          this.report.add(step, "planned", "would create and publish v1");
          this.skillVersions.set(spec.name, "next");
          continue;
        }
        const created = await this.nixet.skills.create({
          name: spec.name,
          ...(spec.description ? { description: spec.description } : {}),
          instructions: spec.instructions,
          tools: spec.tools,
        });
        this.skillVersions.set(spec.name, created.current_version ?? "v1");
        this.report.add(step, "created", `${created.id}, ${created.current_version}`);
        continue;
      }

      const diffs = await this.skillDiffs(found, spec.instructions, spec.tools);
      if (diffs.length === 0) {
        this.skillVersions.set(spec.name, found.current_version ?? "");
        this.report.add(step, "unchanged", `${found.id}, ${found.current_version}`);
      } else if (this.dryRun) {
        this.skillVersions.set(spec.name, "next");
        this.report.add(step, "planned", `would publish a new version (${diffs.join(", ")})`);
      } else {
        const version = await this.nixet.skills.versions.create(found.id, {
          instructions: spec.instructions,
          tools: spec.tools,
        });
        this.skillVersions.set(spec.name, version.version);
        this.report.add(step, "updated", `published ${version.version} (${diffs.join(", ")})`);
      }
    }

    for (const ref of this.project.agent.skills) {
      const name = ref.split("@")[0] ?? ref;
      if (this.project.skills.some((s) => s.name === name)) continue;
      const found = remote.find((s) => s.name === name);
      if (!found?.current_version) {
        this.fail(`skill ${name}`, "agent.json uses it, but it is neither in skills/ nor published in Nixet");
        continue;
      }
      this.skillVersions.set(name, found.current_version);
      this.report.add(`skill ${name}`, "unchanged", `not in skills/, used as published (${found.current_version})`);
    }
  }

  private async skillDiffs(skill: Skill, instructions: string, tools: string[]): Promise<string[]> {
    if (!skill.current_version) return ["no published version"];
    const versions = await listAll((page) => this.nixet.skills.versions.list(skill.id, page));
    const live = versions.find((v) => v.version === skill.current_version);
    if (!live) return ["published version not found"];
    const diffs: string[] = [];
    if (live.instructions.trim() !== instructions) diffs.push("instructions");
    if (!sameSet(live.tools.map((t) => t.name), tools)) diffs.push("tools");
    return diffs;
  }

  // ---------------------------------------------------------------- agent

  private async agent(): Promise<Agent | undefined> {
    const spec = this.project.agent;
    const step = `agent ${spec.name}`;

    if (this.blocked.length > 0) {
      this.report.add(step, "skipped", `not published, because these failed above: ${this.blocked.join("; ")}`);
      return findAgent(this.nixet, spec.name);
    }

    const desired = versionParams(spec);
    const found = await findAgent(this.nixet, spec.name);

    if (!found) {
      if (this.dryRun) {
        this.report.add(step, "planned", "would create and publish v1");
        return undefined;
      }
      const created = await this.nixet.agents.create({
        name: spec.name,
        ...(spec.description ? { description: spec.description } : {}),
        ...desired,
      });
      const version = created.version;
      this.report.add(step, "created", `${created.id}, ${version?.version ?? "no version"} (digest ${version?.digest ?? "none"})`);
      return created;
    }

    const live = found.current_version
      ? await this.nixet.agents.versions.retrieve(found.id, found.current_version)
      : undefined;
    const diffs = live ? this.agentDiffs(live, spec) : ["no published version"];

    if (diffs.length === 0 && live) {
      this.report.add(step, "unchanged", `${found.id}, ${live.version} (digest ${live.digest})`);
    } else if (this.dryRun) {
      this.report.add(step, "planned", `would publish a new version (${diffs.join(", ")})`);
    } else {
      const version = await this.nixet.agents.versions.create(found.id, desired);
      this.report.add(
        step,
        "updated",
        `${found.id}, published ${version.version} over ${found.current_version ?? "nothing"} (${diffs.join(", ")})`,
      );
    }
    return found;
  }

  private agentDiffs(live: AgentVersion, spec: AgentSpec): string[] {
    const diffs: string[] = [];
    if (live.instructions.trim() !== spec.instructions) diffs.push("instructions");
    if (modelKey(live.model) !== modelKey(spec.model)) {
      diffs.push(`model ${modelLabel(live.model)} → ${modelLabel(spec.model)}`);
    }
    if (!sameSet(live.tools.map((t) => t.name), spec.tools)) diffs.push("tools");

    const pinned = live.skills.map((s) => `${s.name}@${s.version}`);
    const wanted = spec.skills.map((ref) => {
      const [name = ref, version] = ref.split("@");
      return `${name}@${version ?? this.skillVersions.get(name) ?? "?"}`;
    });
    if (!sameSet(pinned, wanted)) diffs.push("skills");

    if (!sameSet(live.knowledge_collections, spec.knowledge)) diffs.push("knowledge");
    if (!sameSet(live.mcp_servers, spec.mcpServers)) diffs.push("MCP servers");
    if (sorted(live.tool_policies) !== sorted(spec.toolPolicies)) diffs.push("tool policies");
    if (!sameSet(live.variables, spec.variables)) diffs.push("variables");
    if (sorted(bindingOf(live.guardrails)) !== sorted(bindingOf(spec.guardrails))) diffs.push("guardrails");
    if (redactionDiffers(live.redaction, spec.redaction)) diffs.push("redaction");
    return diffs;
  }

  // ---------------------------------------------------------------- memory

  /**
   * Facts every conversation that turns on agent memory can recall.
   *
   * A written fact goes through the same extraction as something a person
   * said, so what is stored may be worded differently. Each is tagged with the
   * file and a hash of its line, which is how a push recognises its own facts
   * and removes the ones whose line was deleted.
   */
  private async agentFacts(agent: Agent): Promise<void> {
    const { agentFacts, policy } = this.project.memory;
    // The API returns at most 100 and has no offset; a project's own facts are far fewer.
    const rows = await this.nixet.memory.list({ agentId: agent.id, scope: "agent", limit: 100 });
    const ours = rows.filter((row) => row.metadata?.["source"] === AGENT_FACTS_FILE && row.id);
    const stored = new Set(ours.map((row) => String(row.metadata["fact"])));

    if (agentFacts.length === 0 && ours.length === 0) {
      this.report.add("agent facts", "unchanged", `none in ${AGENT_FACTS_FILE}`);
      return;
    }
    if (agentFacts.length > 0 && !policy.agent) {
      this.report.add(
        "agent facts",
        "warning",
        `memory/memory.json has "agent": false, so conversations this project opens will not recall them`,
      );
    }

    for (const fact of agentFacts) {
      const step = `fact "${truncate(fact.content)}"`;
      if (stored.has(fact.revision)) {
        this.report.add(step, "unchanged", "");
        continue;
      }
      if (this.dryRun) {
        this.report.add(step, "planned", "would store");
        continue;
      }
      const created = await this.nixet.memory.create({
        scope: "agent",
        agentId: agent.id,
        content: fact.content,
        metadata: { source: AGENT_FACTS_FILE, fact: fact.revision },
      });
      if (created.length === 0) {
        this.report.add(step, "warning", "memory kept nothing from this line; state it as a plain fact");
      } else {
        this.report.add(step, "created", created.map((row) => row.content).join(" | "));
      }
    }

    const wanted = new Set(agentFacts.map((f) => f.revision));
    for (const row of ours) {
      if (wanted.has(String(row.metadata["fact"]))) continue;
      const step = `fact "${truncate(row.content)}"`;
      if (this.dryRun) this.report.add(step, "planned", "would forget: its line is gone");
      else {
        await this.nixet.memory.delete(row.id!, { agentId: agent.id });
        this.report.add(step, "deleted", "its line is gone");
      }
    }
  }
}

// ---------------------------------------------------------------- comparison

function versionParams(spec: AgentSpec): CreateVersionParams {
  return {
    instructions: spec.instructions,
    model: spec.model,
    tools: spec.tools,
    skills: spec.skills,
    knowledgeCollections: spec.knowledge,
    mcpServers: spec.mcpServers,
    toolPolicies: spec.toolPolicies,
    variables: spec.variables,
    ...(spec.guardrails ? { guardrails: spec.guardrails } : {}),
    ...(spec.redaction ? { redaction: spec.redaction } : {}),
  };
}

type LooseModel = { provider?: string; tier?: string; model?: string; temperature?: number; max_tokens?: number };

function modelKey(model: ModelConfig): string {
  const m = model as LooseModel;
  const provider = m.provider ?? "nix";
  return JSON.stringify([
    provider,
    provider === "nix" ? (m.tier ?? "balanced") : m.model,
    m.temperature ?? null,
    m.max_tokens ?? null,
  ]);
}

function bindingOf(binding: GuardrailBindingSpec | undefined | null) {
  return {
    input: [...(binding?.input ?? [])].sort(),
    output: [...(binding?.output ?? [])].sort(),
    tool_result: [...(binding?.tool_result ?? [])].sort(),
    mode: binding?.mode ?? "run_all",
    on_block: binding?.on_block ?? "return_message",
  };
}

function redactionDiffers(live: RedactionPolicy | null | undefined, wanted: RedactionPolicyInput | undefined): boolean {
  const liveMode = live?.mode ?? "off";
  const wantedMode = wanted?.mode ?? "off";
  if (liveMode !== wantedMode) return true;
  if (wantedMode === "off" || !wanted || !live) return false;
  if ((wanted.reversible ?? false) !== live.reversible) return true;
  if (wanted.minimumConfidence !== undefined && wanted.minimumConfidence !== live.minimum_confidence) return true;
  if (wanted.retainFor !== undefined && wanted.retainFor !== live.retain_for) return true;
  if (wanted.labels !== undefined && !sameSet(live.labels ?? [], wanted.labels)) return true;
  return false;
}

function guardrailDiffs(live: Guardrail, spec: GuardrailSpec): string[] {
  const diffs: string[] = [];
  if (live.stage !== spec.stage) diffs.push("stage");
  if (live.action !== spec.action) diffs.push("action");
  if ((live.description ?? null) !== (spec.description ?? null)) diffs.push("description");
  if ((live.detector ?? null) !== (spec.detector ?? null)) diffs.push("detector");
  if (JSON.stringify(live.patterns ?? []) !== JSON.stringify(spec.patterns ?? [])) diffs.push("patterns");
  if (!sameSet(live.topics ?? [], spec.topics ?? [])) diffs.push("topics");
  if ((live.max_characters ?? null) !== (spec.max_characters ?? null)) diffs.push("max_characters");
  if ((live.message ?? null) !== (spec.message ?? null)) diffs.push("message");
  return diffs;
}

function mcpDiffs(live: McpServer, spec: McpSpec): string[] {
  const diffs: string[] = [];
  if (live.url !== spec.url) diffs.push("url");
  if (live.transport !== (spec.transport ?? "http")) diffs.push("transport");
  if (spec.description !== undefined && live.description !== spec.description) diffs.push("description");
  if (sorted(live.auth) !== sorted(spec.auth ?? { type: "none" })) diffs.push("auth");
  return diffs;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}

/** JSON with keys in a fixed order, so two equal objects compare equal. */
function sorted(value: unknown): string {
  return JSON.stringify(value ?? {}, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

function truncate(text: string, length = 60): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}
