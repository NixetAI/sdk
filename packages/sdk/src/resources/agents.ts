import type { LocalTool } from "../tool.js";
import type { Transport } from "../transport.js";
import type {
  Agent,
  AgentVersion,
  ListParams,
  ModelConfig,
  Page,
  ToolPolicy,
  ToolRef,
} from "../types.js";
import { ShareLinks, type ShareLink, type ShareOptions } from "./share-links.js";
import type { CreateVersionParams, Versions } from "./versions.js";

export interface CreateAgentParams {
  name: string;
  description?: string;
  /**
   * Publish a first version at the same time.
   *
   * An agent without a version cannot run, so creating both in one call is the
   * common case. Omit this to create the identity alone.
   */
  instructions?: string;
  model?: ModelConfig;
  /** Built-in tools by name, and your own tools made with `tool()`. */
  tools?: (ToolRef | string | LocalTool)[];
  /** Skills the agent uses, as `name` or `name@v2`. */
  skills?: string[];
  /** Names of registered MCP servers the agent may use. */
  mcpServers?: string[];
  /** Per-tool overrides as `server.tool`. Only the exceptions. */
  toolPolicies?: Record<string, ToolPolicy>;
  /** Knowledge collections this agent may search, by name. */
  knowledgeCollections?: string[];
  /** Placeholders in `instructions`, as `{{name}}`, that a run supplies. */
  variables?: string[];
  /** Guardrails to run, by name, per stage. */
  guardrails?: CreateVersionParams["guardrails"];
  /** Make this agent a team of these agents, as `name` or `name@v2`. */
  team?: string[];
  /** How long a run may take, in seconds. Defaults to five minutes. */
  maxDurationSeconds?: number;
  /** JSON Schema the final answer must match. */
  outputSchema?: Record<string, unknown>;
  /** Answer with components as well as text (A2UI): `true` for the basic catalog. */
  ui?: CreateVersionParams["ui"];
  /** Nixet Lens: tool results reach the model in about half the tokens. */
  lens?: boolean;
  /**
   * Also make a public chat page for the new version, at `share_link.url`.
   * Anyone with the URL can chat with the agent, billed to your workspace.
   * Needs `instructions`, since only a published version can be shared.
   */
  share?: boolean | ShareOptions;
}

export interface UpdateAgentParams {
  /** The new name. Runs, conversations and share links name the agent by id, so they keep working. */
  name?: string;
  /** The new summary. An empty string removes it. */
  description?: string;
}

export interface CreatedAgent extends Agent {
  /** Present when `instructions` were supplied. */
  version?: AgentVersion;
  /** Present when `share` was set. */
  share_link?: ShareLink;
}

/**
 * Agents.
 *
 * An agent is an identity; its behaviour lives in versions. `create` accepts
 * instructions so that the usual case is one call rather than two.
 */
export class Agents {
  constructor(
    private readonly transport: Transport,
    /** Sub-resource, so `nixet.agents.versions.create(...)` reads naturally. */
    readonly versions: Versions,
  ) {}

  /**
   * Create an agent, optionally publishing its first version.
   *
   * ```ts
   * const agent = await nixet.agents.create({
   *   name: "Support Assistant",
   *   instructions: "You are concise.",
   *   model: { provider: "nix", tier: "fast" },
   *   tools: ["calculate"],
   * });
   * ```
   */
  async create(
    params: CreateAgentParams,
    options: { signal?: AbortSignal } = {},
  ): Promise<CreatedAgent> {
    const agent = await this.transport.request<Agent>({
      method: "POST",
      path: "/agents",
      body: {
        name: params.name,
        ...(params.description ? { description: params.description } : {}),
      },
      signal: options.signal,
    });

    if (!params.instructions) {
      if (params.share) throw new Error("share needs instructions: only a published version can be shared.");
      return agent;
    }

    const version = await this.versions.create(
      agent.id,
      {
        instructions: params.instructions,
        model: params.model,
        tools: params.tools,
        skills: params.skills,
        mcpServers: params.mcpServers,
        toolPolicies: params.toolPolicies,
        knowledgeCollections: params.knowledgeCollections,
        variables: params.variables,
        guardrails: params.guardrails,
        team: params.team,
        maxDurationSeconds: params.maxDurationSeconds,
        outputSchema: params.outputSchema,
        ui: params.ui,
        lens: params.lens,
      },
      options,
    );

    // The agent was fetched before the version published, so its pointer is
    // stale. Reflect the version that now exists rather than returning null.
    const created: CreatedAgent = { ...agent, current_version: version.version, version };
    if (!params.share) return created;

    const share = params.share === true ? {} : params.share;
    const shareLink = await new ShareLinks(this.transport).create(
      { ...share, agentId: agent.id, version: share.version ?? version.version },
      options,
    );
    return { ...created, share_link: shareLink };
  }

  async retrieve(agentId: string, options: { signal?: AbortSignal } = {}): Promise<Agent> {
    return this.transport.request<Agent>({
      method: "GET",
      path: `/agents/${encodeURIComponent(agentId)}`,
      signal: options.signal,
    });
  }

  async list(
    params: ListParams = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<Page<Agent>> {
    return this.transport.requestPage<Agent>({
      method: "GET",
      path: "/agents",
      query: { $limit: params.limit, $offset: params.offset },
      signal: options.signal,
    });
  }

  /**
   * Rename the agent, or change its description. Its instructions, model and
   * tools change only by publishing a version (`agents.versions.create`).
   *
   * ```ts
   * await nixet.agents.update(agent.id, { name: "billing-desk" });
   * ```
   */
  async update(
    agentId: string,
    params: UpdateAgentParams,
    options: { signal?: AbortSignal } = {},
  ): Promise<Agent> {
    return this.transport.request<Agent>({
      method: "PATCH",
      path: `/agents/${encodeURIComponent(agentId)}`,
      body: {
        ...(params.name === undefined ? {} : { name: params.name }),
        ...(params.description === undefined ? {} : { description: params.description }),
      },
      signal: options.signal,
    });
  }

  /**
   * Delete the agent. It leaves every list, cannot run or be published again,
   * and its share links stop working. Its runs, conversations, usage and
   * versions are kept. There is no undo.
   */
  async del(agentId: string, options: { signal?: AbortSignal } = {}): Promise<Agent> {
    return this.transport.request<Agent>({
      method: "DELETE",
      path: `/agents/${encodeURIComponent(agentId)}`,
      signal: options.signal,
    });
  }
}
