import { z } from "zod";
import { REDACTION_OFF, redactionPolicySchema } from "./redaction.js";
import { toolPoliciesSchema } from "./tools.js";
import { GUARDRAILS_OFF, guardrailBindingSchema } from "./guardrails.js";

/**
 * Agents and their versions.
 *
 * An agent is a stable identity. A version is an immutable snapshot of the
 * configuration used to build it: instructions, model, tools. A run pins one
 * version, so a run can always be reproduced from what it recorded.
 */

export const MAX_AGENT_NAME = 80;
export const MAX_INSTRUCTIONS = 20_000;

export const agentSchema = z.object({
  id: z.string().describe("Unique identifier, prefixed `agt_`."),
  name: z.string().describe("Human-readable name."),
  description: z.string().nullable().describe("Optional summary of what the agent does."),
  current_version: z
    .string()
    .nullable()
    .describe("Version used when a run does not name one. Null until the first publish."),
  created_at: z.string().describe("RFC 3339 creation timestamp."),
  updated_at: z.string().describe("RFC 3339 timestamp of the last change."),
});
export type Agent = z.infer<typeof agentSchema>;

/** Ownership is never accepted from a body: scope comes from the API key. */
export const createAgentSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_AGENT_NAME).describe("Human-readable name."),
    description: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("Optional summary of what the agent does."),
  })
  .strict();
export type CreateAgentRequest = z.infer<typeof createAgentSchema>;

/**
 * Renaming or redescribing an agent. Its configuration is not here: that changes
 * only by publishing a version. Runs, conversations and share links keep working,
 * because they name the agent by id.
 */
export const updateAgentSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_AGENT_NAME).optional().describe("New name."),
    description: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("New summary. An empty string removes it."),
  })
  .strict()
  .refine((body) => body.name !== undefined || body.description !== undefined, {
    message: "Nothing to update.",
  });
export type UpdateAgentRequest = z.infer<typeof updateAgentSchema>;

/**
 * Model selection.
 *
 * `nix` is the managed default and needs no customer credential. The other
 * providers use a key the customer supplies. The model behind `nix` is
 * deliberately not part of the contract.
 */
export const providerSchema = z.enum(["nix", "openai", "anthropic"]);
export type Provider = z.infer<typeof providerSchema>;

/**
 * Capability tier for the managed `nix` provider.
 *
 * A tier states intent rather than naming a model, so the backing model can
 * change without breaking callers and without disclosing which model serves a
 * request. Callers who need an exact model bring their own provider key.
 */
export const tierSchema = z.enum(["fast", "balanced", "powerful"]);
export type Tier = z.infer<typeof tierSchema>;

/**
 * Where a workspace keeps its own key for each provider that needs one.
 *
 * `openai` and `anthropic` run on the customer's key, never on Nixet's: the
 * key is stored as a secret with this name in the environment the run belongs
 * to, written once and never readable back. A run on one of these providers
 * is refused before it starts when the secret is missing. `nix` is managed and
 * needs none.
 *
 * Fixed names rather than a field on the version, so rotating a key is one
 * secret update that every agent picks up on its next run, and a published
 * version never records which credential paid for it.
 */
export const PROVIDER_KEY_SECRETS = {
  openai: "openai-api-key",
  anthropic: "anthropic-api-key",
} as const;
export type KeyedProvider = keyof typeof PROVIDER_KEY_SECRETS;

export const modelSchema = z
  .object({
    provider: providerSchema
      .default("nix")
      .describe(
        "`nix` is managed and needs no key of your own. `openai` and `anthropic` run on your own key, stored as the secret `openai-api-key` or `anthropic-api-key`.",
      ),
    model: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe(
        "Model identifier. Required for `openai` and `anthropic`; rejected for `nix`, which selects by tier.",
      ),
    tier: tierSchema
      .optional()
      .describe(
        "Capability tier for `nix`, defaulting to `balanced`. Rejected for other providers.",
      ),
    temperature: z.number().min(0).max(2).optional().describe("Sampling temperature."),
    max_tokens: z
      .number()
      .int()
      .min(1)
      .max(200_000)
      .optional()
      .describe("Upper bound on generated tokens."),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.provider === "nix" && value.model) {
      // Accepting a model id here would publish a third party's model names as
      // part of this contract and undo the non-disclosure the tier provides.
      ctx.addIssue({
        code: "custom",
        path: ["model"],
        message: "The nix provider selects a model by tier. Use `tier` instead.",
      });
    }
    if (value.provider !== "nix") {
      if (!value.model) {
        ctx.addIssue({
          code: "custom",
          path: ["model"],
          message: `A model is required for the ${value.provider} provider.`,
        });
      }
      if (value.tier) {
        ctx.addIssue({
          code: "custom",
          path: ["tier"],
          message: "Tiers apply only to the nix provider. Name a model instead.",
        });
      }
    }
  });
export type ModelConfig = z.infer<typeof modelSchema>;

/** A tool the runtime resolves by name from its registry. */
export const toolRefSchema = z.object({ name: z.string().max(80) }).strict();

/** Skills an agent version uses, stored already resolved to a version. */
export const agentSkillSchema = z.object({
  name: z.string(),
  version: z.string(),
  digest: z.string(),
});

/**
 * A tool your own code runs. Nixet holds its name, description and input
 * schema; when the model calls it the run pauses, your SDK runs the code on
 * your machine, and the run continues with what it returned.
 */
/**
 * Answering with components. `basic` is A2UI's own basic catalog (text, image,
 * icon, row, column, list, card, tabs, modal, divider, button, text field,
 * check box, choice picker, slider and date-time input) plus Nixet's Chart
 * (bar, line, area and pie), under the catalog id
 * `https://nixet.ai/a2ui/catalogs/nixet/v1/catalog.json`.
 */
export const agentUiSchema = z
  .object({
    catalog: z.literal("basic").describe("Which components the agent may use. Only `basic` for now."),
  })
  .strict();
export type AgentUi = z.infer<typeof agentUiSchema>;

export const clientToolSchema = z.object({
  name: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/, "A tool name is letters, digits, - and _, starting with a letter.")
    .describe("What the model calls it."),
  description: z.string().max(1_000).default("").describe("When the model should use it."),
  input_schema: z
    .record(z.string(), z.unknown())
    .default({ type: "object", properties: {} })
    .describe("JSON Schema for its arguments."),
});
export type ClientTool = z.infer<typeof clientToolSchema>;

/** A team's member: another agent, pinned to one of its versions at publish. */
export const agentTeamMemberSchema = z.object({
  name: z.string(),
  agent_id: z.string(),
  version: z.string(),
  digest: z.string(),
});
export type AgentTeamMember = z.infer<typeof agentTeamMemberSchema>;

/**
 * A placeholder an agent's instructions may contain.
 *
 * Lowercase, because `{{Data_Context}}` and `{{data_context}}` being different
 * slots is a bug waiting to be filed.
 */
export const variableNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    "A variable name starts with a letter and holds lowercase letters, numbers and underscores.",
  );

/** The most a run may substitute into one placeholder. */
export const MAX_VARIABLE_VALUE = 10_000;

/**
 * Finds `{{name}}` in instructions.
 *
 * Deliberately strict: no spaces inside the braces, no nesting, no
 * expressions. A template language here would be a second thing to learn and a
 * second thing to get wrong, and the requirement is substitution.
 */
export const VARIABLE_PATTERN = /\{\{([a-z][a-z0-9_]*)\}\}/g;

/** Every placeholder an instruction string names, in order, without repeats. */
export function variablesIn(instructions: string): string[] {
  const found = new Set<string>();
  for (const match of instructions.matchAll(VARIABLE_PATTERN)) found.add(match[1]);
  return [...found];
}

/**
 * Substitute a run's values into a version's instructions.
 *
 * Values are inserted literally and never re-scanned, so a value that itself
 * contains `{{other}}` cannot pull in a second variable. That matters because
 * values come from a customer's backend at run time while the template was
 * fixed at publish: re-scanning would let a value reach a placeholder the
 * version never declared.
 */
export function applyVariables(
  instructions: string,
  values: Record<string, string>,
): string {
  return instructions.replace(VARIABLE_PATTERN, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : whole,
  );
}

export const agentVersionSchema = z.object({
  id: z.string(),
  agent_id: z.string(),
  /** Monotonic within an agent: v1, v2, v3. */
  version: z.string(),
  instructions: z.string(),
  model: modelSchema,
  tools: z.array(toolRefSchema),
  skills: z.array(agentSkillSchema).describe("Resolved at publish, not at run."),
  redaction: redactionPolicySchema.describe("Masking applied to run input and output."),
  mcp_servers: z
    .array(z.string())
    .describe("MCP servers this version may use, pinned by name at publish."),
  tool_policies: toolPoliciesSchema.describe(
    "Per-tool overrides as `server.tool`. Anything unnamed takes its tag's default.",
  ),
  knowledge_collections: z
    .array(z.string())
    .describe("Knowledge collections this version may search, pinned by name at publish."),
  variables: z
    .array(z.string())
    .describe("Placeholders in `instructions` that a run must supply."),
  guardrails: guardrailBindingSchema.describe(
    "Guardrails this version runs, pinned by name at publish.",
  ),
  output_schema: z
    .record(z.string(), z.unknown())
    .nullable()
    .describe("JSON Schema the final answer matches. Null for free text."),
  ui: agentUiSchema
    .nullable()
    .describe("Components the agent may answer with, drawn by the chat page or your own A2UI renderer. Null for text only."),
  lens: z
    .boolean()
    .describe("Nixet Lens: tool results reach the model in a shorter form that costs less."),
  client_tools: z
    .array(clientToolSchema.extend({ id: z.string() }))
    .describe("Tools your own code runs, each with an id. The run pauses when the model calls one."),
  max_duration_seconds: z
    .number()
    .int()
    .nullable()
    .describe("How long a run of this version may take, in seconds. Null means the deployment default."),
  team: z
    .array(agentTeamMemberSchema)
    .describe(
      "Member agents, pinned at publish. Empty for an ordinary agent. A team's model reads " +
        "each message and hands it to one member, which answers.",
    ),
  /** Content hash of the frozen configuration, recorded on every run. */
  digest: z.string(),
  created_at: z.string(),
});
export type AgentVersion = z.infer<typeof agentVersionSchema>;

export const createAgentVersionSchema = z
  .object({
    instructions: z
      .string()
      .trim()
      .min(1)
      .max(MAX_INSTRUCTIONS)
      .describe("System prompt that defines the agent's behaviour."),
    model: modelSchema.default({ provider: "nix" }).describe("Model configuration."),
    tools: z
      .array(toolRefSchema)
      .max(32)
      .default([])
      .describe(
        "Tools the agent may call, by name. Unknown names are rejected at publish rather " +
          "than failing a run. Nixet provides `current_time`, `calculate`, `web_search` and " +
          "`fetch_url`; your own tools reach an agent through an MCP server instead. " +
          "`fetch_url` reads a page the model chose, so the address is resolved and checked " +
          "first — a private, loopback or cloud-metadata address is refused.",
      ),
    skills: z
      .array(z.string())
      .max(16)
      .default([])
      .describe("Skills to use, as `name` or `name@v2`."),
    redaction: redactionPolicySchema
      .default(REDACTION_OFF)
      .describe(
        "Mask personal data in run input and output before dispatch. Traces are not redacted.",
      ),
    mcp_servers: z
      .array(z.string().min(1).max(64))
      .max(10)
      .default([])
      .describe(
        "Names of registered MCP servers. Cannot be combined with redaction: a masked " +
          "run would hand tools placeholders instead of values.",
      ),
    tool_policies: toolPoliciesSchema
      .default({})
      .describe(
        "Per-tool overrides as `server.tool`, each `allow`, `ask` or `deny`. Only the " +
          "exceptions: anything unnamed takes its tag's default, so a server adding a " +
          "tool does not require republishing. An `ask` tool pauses the run with " +
          "`requires_action` until someone approves or declines it.",
      ),
    knowledge_collections: z
      .array(z.string().min(1).max(64))
      .max(10)
      .default([])
      .describe(
        "Names of knowledge collections this version may search. A collection with no " +
          "ready sources is not an error: it returns nothing until one finishes.",
      ),
    variables: z
      .array(variableNameSchema)
      .max(16)
      .default([])
      .describe(
        "Placeholders in `instructions`, as `{{name}}`, that a run supplies. Declared here " +
          "so a run can only fill slots this version named: a run that could inject arbitrary " +
          "prompt text would make the caller's own backend a prompt-injection surface, and the " +
          "version would no longer describe how the agent behaves.",
      ),
    guardrails: guardrailBindingSchema
      .default(GUARDRAILS_OFF)
      .describe(
        "Named guardrails to run, per stage. Order is the order given: under `run_all` each " +
          "guard sees the text the previous one produced, so which runs first is part of the " +
          "configuration rather than incidental.",
      ),
    output_schema: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        "JSON Schema the final answer must match. The run's `output` is then that JSON " +
          "(as text), and a run whose answer does not match fails with what was wrong.",
      ),
    ui: agentUiSchema
      .optional()
      .describe(
        "Let the agent answer with components (cards, lists, forms, buttons) as well as text, " +
          "following A2UI v1.0. Each run then streams `run.ui.message` events beside its text. " +
          "Adds about 5,800 prompt tokens to every run, so leave it off for text-only agents.",
      ),
    lens: z
      .boolean()
      .optional()
      .describe(
        "Nixet Lens. Each JSON tool or MCP result reaches the model in a shorter form, with " +
          "no extra model call, so tool results cost less. The raw result stays in the trace, " +
          "and the model can read any part of it in full with the `lens_expand` tool.",
      ),
    client_tools: z
      .array(clientToolSchema)
      .max(32)
      .default([])
      .describe(
        "Tools your own code runs: name, description and input schema. When the model calls " +
          "one the run pauses with `requires_action`; your SDK runs the code and resumes it.",
      ),
    max_duration_seconds: z
      .number()
      .int()
      .min(10)
      .max(86_400)
      .optional()
      .describe(
        "How long a run of this version may take, in seconds. A run can override it. Both are " +
          "capped by the deployment's ceiling; without either, a run has the deployment default " +
          "(five minutes). For long work, prefer a task or a streamed run: an open request can be " +
          "closed by a proxy before the run ends.",
      ),
    team: z
      .array(z.string().min(1).max(100))
      .max(10)
      .default([])
      .describe(
        "Make this version a team: member agents, as `name` or `name@v2`, each pinned to its " +
          "published version now. For every message the version's model picks the member best " +
          "placed to answer, from each member's description, and that member answers with the " +
          "whole conversation. A team version has instructions (how to choose) and a model, " +
          "and nothing else: tools, skills, servers, knowledge and guardrails belong on members.",
      ),
    publish: z
      .boolean()
      .default(true)
      .describe("Make this the version new runs use by default."),
  })
  .strict();
export type CreateAgentVersionRequest = z.infer<typeof createAgentVersionSchema>;
