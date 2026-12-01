/**
 * Read the folders and say what a push would send, without the network.
 * Catches a misspelt field, a missing file or a bad name before anything is
 * created. `npm run check` also typechecks the scripts.
 */
import { loadProjectOrExit, modelLabel } from "./lib/project.js";

const project = loadProjectOrExit();
const { agent, collections, skills, memory, guardrails, mcpServers, tests, config } = project;

const list = (items: string[]) => (items.length > 0 ? items.join(", ") : "none");

const rows: [string, string][] = [
  ["agent", `${agent.name}, ${modelLabel(agent.model)}`],
  ["instructions", `${agent.instructions.length} characters; variables: ${list(agent.variables.map((v) => `{{${v}}}`))}`],
  ["tools", list(agent.tools)],
  ["skills", list(agent.skills)],
  ["knowledge", list(agent.knowledge)],
  ...collections.map((c): [string, string] => [
    `  ${c.name}`,
    `${c.sources.length} sources (${c.chunkStrategy} ${c.chunkSize}/${c.chunkOverlap})`,
  ]),
  ["local skills", list(skills.map((s) => s.name))],
  ["memory", `${list(Object.entries(memory.policy).filter(([, on]) => on).map(([scope]) => scope))}; ${memory.agentFacts.length} agent facts`],
  ["guardrails", list(guardrails.map((g) => g.name))],
  ["MCP servers", list(mcpServers.map((s) => s.name))],
  ["redaction", agent.redaction?.mode ?? "off"],
  ["secrets", list(Object.entries(config.secrets).map(([name, env]) => `${name} ← ${env}`))],
  ["tests", `${tests.length} cases`],
];

const width = Math.max(...rows.map(([label]) => label.length));
for (const [label, value] of rows) console.log(`${label.padEnd(width)}  ${value}`);

const notes = [
  ...collections.filter((c) => !agent.knowledge.includes(c.name)).map((c) => `knowledge/${c.name} is pushed but the agent does not search it`),
  ...skills.filter((s) => !agent.skills.some((ref) => ref.split("@")[0] === s.name)).map((s) => `skills/${s.name} is pushed but the agent does not use it`),
];
for (const note of notes) console.log(`note: ${note}`);
console.log("\nThe folders are valid.");
