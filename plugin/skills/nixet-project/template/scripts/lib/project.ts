import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ChunkStrategy,
  CreateGuardrailParams,
  McpAuth,
  McpTransport,
  MemoryPolicy,
  ModelConfig,
  RedactionPolicyInput,
  ToolPolicy,
} from "@nixet/sdk";

/**
 * Reads the project folders into one description of what should exist in
 * Nixet. Local only: nothing here touches the network, so `npm run check` can
 * catch a typo before anything is created.
 *
 *   nixet.json                     secrets to store, the test user, variable values
 *   agent/agent.json               model, tools, skills, knowledge, guardrails
 *   agent/instructions.md          the system prompt
 *   knowledge/<collection>/        collection.json and one source per file
 *   skills/<name>/                 skill.json and instructions.md
 *   memory/memory.json             what conversations remember
 *   memory/agent-facts.md          facts every user's conversations share
 *   guardrails/<name>.json         optional
 *   mcp/<name>.json                optional
 *   tests/cases.json               questions `npm test` asks
 */

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export interface ProjectConfig {
  /** Nixet secret name → the environment variable `npm run init` reads it from. */
  secrets: Record<string, string>;
  /** The end user `chat` and `test` speak as, by your own reference. */
  testUser: string;
  /** Values for `{{placeholders}}` when chatting. */
  variables: Record<string, string>;
}

export interface GuardrailBindingSpec {
  input?: string[];
  output?: string[];
  tool_result?: string[];
  mode?: "run_all" | "fail_fast";
  on_block?: "return_message" | "error";
}

export interface AgentSpec {
  name: string;
  description?: string;
  model: ModelConfig;
  tools: string[];
  /** `name` or `name@v2`. */
  skills: string[];
  knowledge: string[];
  mcpServers: string[];
  toolPolicies: Record<string, ToolPolicy>;
  guardrails?: GuardrailBindingSpec;
  redaction?: RedactionPolicyInput;
  instructions: string;
  /** Read from `{{name}}` in the instructions, which is what the API checks against. */
  variables: string[];
}

export interface SourceSpec {
  /** Path from the project root, for messages. */
  file: string;
  kind: "text" | "url" | "file";
  title: string;
  /** Text, or the address for a url source. Empty for a file. */
  content: string;
  /** Short content hash; part of the stored title so a change is a new source. */
  revision: string;
}

export interface CollectionSpec {
  name: string;
  description?: string;
  chunkStrategy: ChunkStrategy;
  chunkSize: number;
  chunkOverlap: number;
  sources: SourceSpec[];
}

export interface SkillSpec {
  name: string;
  description?: string;
  tools: string[];
  instructions: string;
}

export interface MemorySpec {
  policy: MemoryPolicy;
  /** Present when memory/agent-facts.md exists, even empty: the project then owns its facts. */
  managesFacts: boolean;
  agentFacts: { content: string; revision: string }[];
}

export type GuardrailSpec = CreateGuardrailParams;

export interface McpSpec {
  name: string;
  url: string;
  transport?: McpTransport;
  description?: string;
  auth?: McpAuth;
}

export interface TestCase {
  name: string;
  input: string;
  variables?: Record<string, string>;
  expect?: { includes?: string[]; excludes?: string[] };
}

export interface Project {
  root: string;
  config: ProjectConfig;
  agent: AgentSpec;
  collections: CollectionSpec[];
  skills: SkillSpec[];
  memory: MemorySpec;
  guardrails: GuardrailSpec[];
  mcpServers: McpSpec[];
  tests: TestCase[];
}

export class ProjectError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `The project has ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n` +
        problems.map((problem) => `  - ${problem}`).join("\n"),
    );
  }
}

/** Stored as `title (rev 1a2b3c4d)`: the suffix is how a push recognises its own sources. */
export const storedTitle = (source: Pick<SourceSpec, "title" | "revision">) =>
  `${source.title} (rev ${source.revision})`;
export const baseTitle = (title: string) => title.replace(/ \(rev [0-9a-f]{8}\)$/, "");
export const isManagedTitle = (title: string) => / \(rev [0-9a-f]{8}\)$/.test(title);

export const revisionOf = (content: string | Uint8Array) =>
  createHash("sha256").update(content).digest("hex").slice(0, 8);

export const AGENT_FACTS_FILE = "memory/agent-facts.md";

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SKILL_NAME = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)?$/;
const SKILL_REF = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)?(@v[0-9]+)?$/;
const VARIABLE = /\{\{([a-z][a-z0-9_]*)\}\}/g;

const TEXT_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);
/** What `documents.convert` reads. */
const FILE_EXTENSIONS = new Set([
  ".pdf", ".doc", ".docx", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".epub", ".csv",
]);
const MAX_FILE_BYTES = 20 * 1024 * 1024;

type Json = Record<string, unknown>;

class Problems {
  readonly list: string[] = [];
  constructor(private readonly root: string) {}
  add(file: string, message: string): void {
    this.list.push(`${relative(this.root, file) || file}: ${message}`);
  }
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every file a folder holds, skipping dotfiles and anything starting with `_`. */
function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith(".") && !entry.name.startsWith("_"))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? filesIn(path) : [path];
    })
    .sort();
}

function dirsIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("_"))
    .map((entry) => join(dir, entry.name))
    .sort();
}

class Reader {
  constructor(
    readonly file: string,
    readonly data: Json,
    private readonly problems: Problems,
  ) {}

  static open(file: string, problems: Problems, required: boolean): Reader | undefined {
    if (!existsSync(file)) {
      if (required) problems.add(file, "is missing");
      return undefined;
    }
    try {
      const data: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (isObject(data)) return new Reader(file, data, problems);
      problems.add(file, "must hold a JSON object");
    } catch (error) {
      problems.add(file, `is not valid JSON (${(error as Error).message})`);
    }
    return undefined;
  }

  problem(message: string): void {
    this.problems.add(this.file, message);
  }

  /** Catches a misspelt field, which JSON would otherwise ignore silently. */
  only(keys: string[]): void {
    for (const key of Object.keys(this.data)) {
      if (key !== "$comment" && !keys.includes(key)) {
        this.problem(`unknown field "${key}"; expected ${keys.map((k) => `"${k}"`).join(", ")}`);
      }
    }
  }

  string(key: string, required = false): string | undefined {
    const value = this.data[key];
    if (value === undefined || value === null) {
      if (required) this.problem(`"${key}" is required`);
      return undefined;
    }
    if (typeof value !== "string" || value.trim() === "") {
      this.problem(`"${key}" must be a non-empty string`);
      return undefined;
    }
    return value.trim();
  }

  number(key: string): number | undefined {
    const value = this.data[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.problem(`"${key}" must be a number`);
      return undefined;
    }
    return value;
  }

  boolean(key: string): boolean {
    const value = this.data[key];
    if (value === undefined) return false;
    if (typeof value !== "boolean") {
      this.problem(`"${key}" must be true or false`);
      return false;
    }
    return value;
  }

  strings(key: string, pattern?: RegExp, what = "name"): string[] {
    const value = this.data[key];
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      this.problem(`"${key}" must be a list of strings`);
      return [];
    }
    const items = value as string[];
    if (pattern) {
      for (const item of items) if (!pattern.test(item)) this.problem(`"${item}" in "${key}" is not a valid ${what}`);
    }
    const repeated = items.filter((item, i) => items.indexOf(item) !== i);
    if (repeated.length > 0) this.problem(`"${key}" lists ${repeated.join(", ")} more than once`);
    return items;
  }

  record(key: string): Record<string, string> {
    const value = this.data[key];
    if (value === undefined || value === null) return {};
    if (!isObject(value) || Object.values(value).some((item) => typeof item !== "string")) {
      this.problem(`"${key}" must map names to strings`);
      return {};
    }
    return value as Record<string, string>;
  }

  object(key: string): Json | undefined {
    const value = this.data[key];
    if (value === undefined || value === null) return undefined;
    if (!isObject(value)) {
      this.problem(`"${key}" must be an object`);
      return undefined;
    }
    return value;
  }

  oneOf<T extends string>(key: string, allowed: readonly T[]): T | undefined {
    const value = this.data[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      this.problem(`"${key}" must be one of ${allowed.map((a) => `"${a}"`).join(", ")}`);
      return undefined;
    }
    return value as T;
  }

  child(key: string): Reader | undefined {
    const value = this.object(key);
    return value ? new Reader(this.file, value, this.problems) : undefined;
  }
}

/** Text after an optional `---` front matter block, and the `title:` it set. */
function splitFrontMatter(raw: string): { title?: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (!match) return { body: raw.trim() };
  const title = /^title:\s*(.+)$/m.exec(match[1] ?? "")?.[1]?.trim().replace(/^["']|["']$/g, "");
  return { title, body: raw.slice(match[0].length).trim() };
}

function readConfig(root: string, problems: Problems): ProjectConfig {
  const reader = Reader.open(join(root, "nixet.json"), problems, false);
  if (!reader) return { secrets: {}, testUser: "test-user", variables: {} };
  reader.only(["secrets", "testUser", "variables"]);

  const secrets = reader.record("secrets");
  for (const [name, envVar] of Object.entries(secrets)) {
    if (!NAME.test(name)) reader.problem(`secret name "${name}" must be lowercase letters, numbers and hyphens`);
    if (!/^[A-Z_][A-Z0-9_]*$/.test(envVar)) reader.problem(`"${envVar}" is not an environment variable name`);
  }
  return {
    secrets,
    testUser: reader.string("testUser") ?? "test-user",
    variables: reader.record("variables"),
  };
}

function readModel(reader: Reader | undefined): ModelConfig {
  if (!reader) return { provider: "nix", tier: "balanced" };
  reader.only(["provider", "tier", "model", "temperature", "max_tokens"]);

  const provider = reader.oneOf("provider", ["nix", "openai", "anthropic"] as const) ?? "nix";
  const tier = reader.oneOf("tier", ["fast", "balanced", "powerful"] as const);
  const model = reader.string("model");
  const temperature = reader.number("temperature");
  const maxTokens = reader.number("max_tokens");
  const tuning = {
    ...(temperature === undefined ? {} : { temperature }),
    ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }),
  };

  if (provider === "nix") {
    if (model) reader.problem(`"model" is not allowed on nix, which picks by "tier"`);
    return { provider, tier: tier ?? "balanced", ...tuning };
  }
  if (tier) reader.problem(`"tier" only applies to nix; ${provider} takes "model"`);
  if (!model) reader.problem(`"model" is required for ${provider}, e.g. "gpt-4o-mini"`);
  return { provider, model: model ?? "", ...tuning };
}

function readRedaction(reader: Reader | undefined): RedactionPolicyInput | undefined {
  if (!reader) return undefined;
  reader.only(["mode", "reversible", "minimumConfidence", "labels", "retainFor"]);
  const mode = reader.oneOf("mode", ["off", "structured", "standard", "strict"] as const);
  if (!mode) {
    reader.problem(`"redaction.mode" is required`);
    return undefined;
  }
  const minimumConfidence = reader.number("minimumConfidence");
  const retainFor = reader.oneOf("retainFor", ["1h", "24h", "7d", "30d"] as const);
  const labels = reader.strings("labels") as RedactionPolicyInput["labels"];
  return {
    mode,
    ...(reader.data["reversible"] === undefined ? {} : { reversible: reader.boolean("reversible") }),
    ...(minimumConfidence === undefined ? {} : { minimumConfidence }),
    ...(labels && labels.length > 0 ? { labels } : {}),
    ...(retainFor ? { retainFor } : {}),
  };
}

function readGuardrailBinding(reader: Reader | undefined): GuardrailBindingSpec | undefined {
  if (!reader) return undefined;
  reader.only(["input", "output", "tool_result", "mode", "on_block"]);
  const binding: GuardrailBindingSpec = {
    input: reader.strings("input", NAME, "guardrail name"),
    output: reader.strings("output", NAME, "guardrail name"),
    tool_result: reader.strings("tool_result", NAME, "guardrail name"),
  };
  const mode = reader.oneOf("mode", ["run_all", "fail_fast"] as const);
  const onBlock = reader.oneOf("on_block", ["return_message", "error"] as const);
  if (mode) binding.mode = mode;
  if (onBlock) binding.on_block = onBlock;
  return binding;
}

function readAgent(root: string, problems: Problems): AgentSpec {
  const file = join(root, "agent", "agent.json");
  const reader = Reader.open(file, problems, true);
  const instructionsFile = join(root, "agent", "instructions.md");
  let instructions = "";
  if (existsSync(instructionsFile)) {
    instructions = readFileSync(instructionsFile, "utf8").trim();
    if (!instructions) problems.add(instructionsFile, "is empty; an agent without instructions cannot run");
  } else {
    problems.add(instructionsFile, "is missing");
  }
  const variables = [...new Set([...instructions.matchAll(VARIABLE)].map((m) => m[1] ?? ""))].sort();

  if (!reader) {
    return {
      name: "", model: { provider: "nix", tier: "balanced" }, tools: [], skills: [], knowledge: [],
      mcpServers: [], toolPolicies: {}, instructions, variables,
    };
  }

  reader.only([
    "name", "description", "model", "tools", "skills", "knowledge",
    "mcpServers", "toolPolicies", "guardrails", "redaction",
  ]);

  const toolPolicies = reader.record("toolPolicies") as Record<string, ToolPolicy>;
  const mcpServers = reader.strings("mcpServers", NAME, "MCP server name");
  for (const [tool, policy] of Object.entries(toolPolicies)) {
    const server = tool.split(".")[0] ?? "";
    if (!tool.includes(".")) reader.problem(`tool policy "${tool}" must be "server.tool"`);
    else if (!mcpServers.includes(server)) reader.problem(`tool policy "${tool}" names "${server}", which is not in "mcpServers"`);
    if (policy === "ask") reader.problem(`"${tool}": "ask" is refused at publish, because nothing can pause a run for a person yet; use "allow" or "deny"`);
    else if (policy !== "allow" && policy !== "deny") reader.problem(`"${tool}" must be "allow" or "deny"`);
  }

  return {
    name: reader.string("name", true) ?? "",
    description: reader.string("description"),
    model: readModel(reader.child("model")),
    tools: reader.strings("tools"),
    skills: reader.strings("skills", SKILL_REF, "skill reference (name or name@v2)"),
    knowledge: reader.strings("knowledge", NAME, "collection name"),
    mcpServers,
    toolPolicies,
    guardrails: readGuardrailBinding(reader.child("guardrails")),
    redaction: readRedaction(reader.child("redaction")),
    instructions,
    variables,
  };
}

function readSource(root: string, path: string, problems: Problems): SourceSpec[] {
  const file = relative(root, path);
  const extension = extname(path).toLowerCase();

  if (basename(path).toLowerCase() === "urls.txt") {
    return readFileSync(path, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .flatMap((url) => {
        if (!/^https?:\/\/\S+$/.test(url)) {
          problems.add(path, `"${url}" is not an http(s) address`);
          return [];
        }
        return [{ file, kind: "url" as const, title: url, content: url, revision: revisionOf(url) }];
      });
  }

  if (TEXT_EXTENSIONS.has(extension)) {
    const { title, body } = splitFrontMatter(readFileSync(path, "utf8"));
    if (!body) {
      problems.add(path, "is empty");
      return [];
    }
    const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
    const stem = basename(path, extname(path)).replace(/^\d+[-_.\s]*/, "");
    return [{ file, kind: "text", title: title ?? heading ?? stem, content: body, revision: revisionOf(body) }];
  }

  if (FILE_EXTENSIONS.has(extension)) {
    const size = statSync(path).size;
    if (size > MAX_FILE_BYTES) {
      problems.add(path, `is ${(size / 1048576).toFixed(1)} MB; the limit is 20 MB`);
      return [];
    }
    return [{ file, kind: "file", title: basename(path), content: "", revision: revisionOf(readFileSync(path)) }];
  }

  problems.add(path, `is not a source type Nixet reads (${extension || "no extension"}); rename it to start with "_" to keep it here unsent`);
  return [];
}

function readCollections(root: string, problems: Problems): CollectionSpec[] {
  return dirsIn(join(root, "knowledge")).map((dir) => {
    const name = basename(dir);
    if (!NAME.test(name)) problems.add(dir, "a collection folder name must be lowercase letters, numbers and hyphens");

    const reader = Reader.open(join(dir, "collection.json"), problems, false);
    reader?.only(["description", "chunkStrategy", "chunkSize", "chunkOverlap"]);
    const chunkSize = reader?.number("chunkSize") ?? 1000;
    const chunkOverlap = reader?.number("chunkOverlap") ?? 200;
    if (chunkSize < 128 || chunkSize > 8000) reader?.problem(`"chunkSize" must be 128 to 8000`);
    if (chunkOverlap < 0 || chunkOverlap >= chunkSize) reader?.problem(`"chunkOverlap" must be at least 0 and below "chunkSize"`);

    const sources = filesIn(dir)
      .filter((path) => basename(path) !== "collection.json")
      .flatMap((path) => readSource(root, path, problems));
    const titles = new Map<string, string>();
    for (const source of sources) {
      const earlier = titles.get(source.title);
      if (earlier) problems.add(join(root, source.file), `has the same title as ${earlier} ("${source.title}"); give one a "title:" line in front matter`);
      titles.set(source.title, source.file);
    }
    if (sources.length === 0) problems.add(dir, "holds no sources");

    return {
      name,
      description: reader?.string("description"),
      chunkStrategy: reader?.oneOf("chunkStrategy", ["markdown", "recursive"] as const) ?? "markdown",
      chunkSize,
      chunkOverlap,
      sources,
    };
  });
}

/** `skills/<name>/` or, for a namespaced skill, `skills/<group>/<name>/`. */
function readSkills(root: string, problems: Problems): SkillSpec[] {
  const base = join(root, "skills");
  const skillDirs = dirsIn(base).flatMap((dir) =>
    existsSync(join(dir, "instructions.md")) || existsSync(join(dir, "skill.json")) ? [dir] : dirsIn(dir),
  );

  return skillDirs.map((dir) => {
    const name = relative(base, dir).split(sep).join("/");
    if (!SKILL_NAME.test(name)) problems.add(dir, "a skill folder name must be lowercase letters, numbers and hyphens");

    const reader = Reader.open(join(dir, "skill.json"), problems, false);
    reader?.only(["description", "tools"]);
    const instructionsFile = join(dir, "instructions.md");
    const instructions = existsSync(instructionsFile) ? readFileSync(instructionsFile, "utf8").trim() : "";
    if (!instructions) problems.add(instructionsFile, "is missing or empty; a skill without instructions cannot be used");

    return { name, description: reader?.string("description"), tools: reader?.strings("tools") ?? [], instructions };
  });
}

function readMemory(root: string, problems: Problems): MemorySpec {
  const reader = Reader.open(join(root, "memory", "memory.json"), problems, false);
  reader?.only(["conversation", "user", "agent"]);
  const policy: MemoryPolicy = {
    conversation: reader?.boolean("conversation") ?? false,
    user: reader?.boolean("user") ?? false,
    agent: reader?.boolean("agent") ?? false,
  };

  const factsFile = join(root, AGENT_FACTS_FILE);
  const managesFacts = existsSync(factsFile);
  const agentFacts = managesFacts
    ? readFileSync(factsFile, "utf8")
        .split(/\r?\n/)
        .map((line) => /^\s*[-*]\s+(.+)$/.exec(line)?.[1]?.trim())
        .filter((fact): fact is string => Boolean(fact))
        .map((content) => ({ content, revision: revisionOf(content) }))
    : [];

  return { policy, managesFacts, agentFacts };
}

function readGuardrails(root: string, problems: Problems): GuardrailSpec[] {
  return filesIn(join(root, "guardrails")).flatMap((path) => {
    if (extname(path) !== ".json") {
      problems.add(path, "guardrails are .json files named after the guardrail");
      return [];
    }
    const name = basename(path, ".json");
    if (!NAME.test(name)) problems.add(path, "a guardrail file name must be lowercase letters, numbers and hyphens");
    const reader = Reader.open(path, problems, true);
    if (!reader) return [];
    reader.only(["description", "stage", "action", "patterns", "detector", "topics", "max_characters", "message"]);
    if (!reader.oneOf("stage", ["input", "output", "tool_result"] as const)) reader.problem(`"stage" is required`);
    if (!reader.oneOf("action", ["allow", "modify", "warn", "block"] as const)) reader.problem(`"action" is required`);
    return [{ ...(reader.data as Omit<GuardrailSpec, "name">), name } as GuardrailSpec];
  });
}

function readMcpServers(root: string, problems: Problems): McpSpec[] {
  return filesIn(join(root, "mcp")).flatMap((path) => {
    if (extname(path) !== ".json") {
      problems.add(path, "MCP servers are .json files named after the server");
      return [];
    }
    const name = basename(path, ".json");
    if (!NAME.test(name)) problems.add(path, "an MCP server file name must be lowercase letters, numbers and hyphens");
    const reader = Reader.open(path, problems, true);
    if (!reader) return [];
    reader.only(["url", "transport", "description", "auth"]);
    const auth = reader.object("auth") as McpAuth | undefined;
    if (auth && JSON.stringify(auth).match(/"(token|value|password|key)"/i)) {
      reader.problem(`"auth" must name a stored secret ({ "type": "bearer", "secret": "github-token" }), never carry the token`);
    }
    return [{
      name,
      url: reader.string("url", true) ?? "",
      transport: reader.oneOf("transport", ["http", "sse"] as const),
      description: reader.string("description"),
      auth,
    }];
  });
}

function readTests(root: string, problems: Problems): TestCase[] {
  const file = join(root, "tests", "cases.json");
  if (!existsSync(file)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    problems.add(file, `is not valid JSON (${(error as Error).message})`);
    return [];
  }
  if (!Array.isArray(raw)) {
    problems.add(file, "must hold a list of cases");
    return [];
  }
  return raw.flatMap((item, index) => {
    if (!isObject(item)) {
      problems.add(file, `case ${index + 1} must be an object`);
      return [];
    }
    const reader = new Reader(file, item, problems);
    reader.only(["name", "input", "variables", "expect"]);
    const input = reader.string("input", true);
    if (!input) return [];
    const expect = reader.child("expect");
    expect?.only(["includes", "excludes"]);
    return [{
      name: reader.string("name") ?? input,
      input,
      variables: item["variables"] === undefined ? undefined : reader.record("variables"),
      expect: expect ? { includes: expect.strings("includes"), excludes: expect.strings("excludes") } : undefined,
    }];
  });
}

export function loadProject(root = ROOT): Project {
  const problems = new Problems(root);
  const project: Project = {
    root,
    config: readConfig(root, problems),
    agent: readAgent(root, problems),
    collections: readCollections(root, problems),
    skills: readSkills(root, problems),
    memory: readMemory(root, problems),
    guardrails: readGuardrails(root, problems),
    mcpServers: readMcpServers(root, problems),
    tests: readTests(root, problems),
  };

  const { agent, memory } = project;
  const remembers = memory.policy.conversation || memory.policy.user || memory.policy.agent;
  if (remembers && agent.redaction && agent.redaction.mode !== "off") {
    problems.add(
      join(root, "memory", "memory.json"),
      "memory is refused while the agent redacts: it would only ever remember placeholders. Turn one off",
    );
  }
  if (memory.agentFacts.length > 0 && agent.redaction && agent.redaction.mode !== "off") {
    problems.add(join(root, AGENT_FACTS_FILE), "agent facts cannot be used while the agent redacts");
  }

  const keySecret = providerKeySecret(agent.model);
  if (keySecret && !project.config.secrets[keySecret]) {
    const provider = agent.model.provider ?? "nix";
    problems.add(
      join(root, "nixet.json"),
      `the agent runs on ${provider}, which uses your own key: add "${keySecret}": "${provider.toUpperCase()}_API_KEY" under "secrets"`,
    );
  }

  if (problems.list.length > 0) throw new ProjectError(problems.list);
  return project;
}

/** For commands: print what is wrong with the folders and stop, before any network call. */
export function loadProjectOrExit(): Project {
  try {
    return loadProject();
  } catch (error) {
    if (!(error instanceof ProjectError)) throw error;
    console.error(error.message);
    console.error("\nNothing was sent to Nixet.");
    process.exit(1);
  }
}

/** `nix/balanced`, `openai/gpt-4o-mini`. */
export function modelLabel(model: ModelConfig): string {
  const m = model as { provider?: string; tier?: string; model?: string };
  const provider = m.provider ?? "nix";
  return `${provider}/${provider === "nix" ? (m.tier ?? "balanced") : m.model}`;
}

/** The secret a provider's runs read, or none for the managed `nix`. */
export function providerKeySecret(model: ModelConfig): string | undefined {
  const provider = model.provider ?? "nix";
  if (provider === "openai") return "openai-api-key";
  if (provider === "anthropic") return "anthropic-api-key";
  return undefined;
}
