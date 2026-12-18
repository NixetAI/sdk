import { RunStream } from "../stream.js";
import type { Transport } from "../transport.js";
import { runTool, type LocalTool } from "../tool.js";
import type { ListParams, Page, PendingCall, Provider, Run, RunEvent } from "../types.js";

export interface CreateRunParams {
  /** Message sent to the agent. */
  input: string;
  /** Pin a specific version. Defaults to the agent's published one. */
  version?: string;
  /** Override the version's provider for this run only. */
  provider?: Provider;
  /** Group related runs into one conversation. */
  sessionId?: string;
  /** Who the agent is serving. Decides whose MCP connections it may use. */
  userId?: string;
  /**
   * Values for the placeholders the version declared.
   *
   * A version whose instructions hold `{{data_context}}` requires it here.
   * Every declared placeholder must be supplied and nothing else may be: an
   * unknown key is refused rather than ignored, so a caller cannot reach a
   * slot the version never named.
   */
  variables?: Record<string, string>;
  /**
   * Narrow this run to some of the version's MCP servers.
   *
   * A subset, never an addition — the version's list is the boundary of what
   * the agent may reach. Useful when a user has connected one provider of
   * three and the run should use that one rather than failing on the others.
   */
  mcpServers?: string[];
  /** For a team, the member to answer by name, skipping the team's choice. */
  member?: string;
  /** How long this run may take, in seconds, overriding the version's limit. */
  maxDurationSeconds?: number;
  /**
   * Your own tools, made with `tool()`. When the run pauses on one, `create`
   * runs it here and resumes the run, until the run finishes.
   */
  tools?: LocalTool[];
  /**
   * Decide an `ask` tool's call. Return true to let it run. Without this, a run
   * that needs an approval is returned with `status: "requires_action"`, to be
   * answered later with `runs.resume`.
   */
  onApproval?: (call: PendingCall) => boolean | Promise<boolean>;
}

export interface ResumeRunParams {
  approvals?: { id: string; approve: boolean }[];
  toolOutputs?: { id: string; output: string }[];
}

export interface ServeToolsParams {
  /** The agents whose waiting runs this process answers. */
  agentIds: string[];
  tools: LocalTool[];
  onApproval?: (call: PendingCall) => boolean | Promise<boolean>;
  /** How often to look for waiting runs. Defaults to two seconds. */
  intervalMs?: number;
  /** Called when answering a run fails; the loop carries on. */
  onError?: (error: unknown) => void;
}

export interface ListEventsParams extends ListParams {
  /** Return only events after this sequence number, to resume a lost stream. */
  after?: number;
  type?: RunEvent["type"];
}

/**
 * Agent execution.
 *
 * `create` waits and returns the finished run; `stream` returns events as they
 * are produced. Both record the same run, so a stream that drops can still be
 * read afterwards.
 */
export class Runs {
  constructor(private readonly transport: Transport) {}

  /** Run an agent and wait for it to finish. */
  async create(
    agentId: string,
    params: CreateRunParams,
    options: { signal?: AbortSignal } = {},
  ): Promise<Run> {
    const run = await this.transport.request<Run>({
      method: "POST",
      path: `/agents/${encodeURIComponent(agentId)}/runs`,
      body: toBody(params),
      signal: options.signal,
    });
    return this.settle(run, params, options);
  }

  /**
   * Answer a paused run: a yes or no for each approval, and what your code
   * returned for each of your own tools. Returns the run as it stands after:
   * finished, or paused again.
   */
  async resume(
    runId: string,
    params: ResumeRunParams,
    options: { signal?: AbortSignal } = {},
  ): Promise<Run> {
    return this.transport.request<Run>({
      method: "POST",
      path: `/runs/${encodeURIComponent(runId)}/resume`,
      body: { approvals: params.approvals ?? [], tool_outputs: params.toolOutputs ?? [] },
      signal: options.signal,
    });
  }

  /** Stop a run: its model and tool calls end within seconds; its cost so far is kept. */
  async cancel(runId: string, options: { signal?: AbortSignal } = {}): Promise<Run> {
    return this.transport.request<Run>({
      method: "POST",
      path: `/runs/${encodeURIComponent(runId)}/cancel`,
      body: {},
      signal: options.signal,
    });
  }

  /**
   * Keep answering a run that pauses on your tools until it finishes, or until
   * it needs an approval nobody here can give.
   */
  async settle(
    run: Run,
    params: { tools?: LocalTool[]; onApproval?: CreateRunParams["onApproval"] },
    options: { signal?: AbortSignal } = {},
  ): Promise<Run> {
    let current = run;
    while (current.status === "requires_action" && current.pending?.length) {
      const pending = current.pending;
      if (pending.some((call) => call.kind === "approval") && !params.onApproval) return current;
      if (pending.some((call) => call.kind === "tool" && !params.tools?.some((t) => t.name === call.tool))) {
        return current;
      }

      const approvals: { id: string; approve: boolean }[] = [];
      const toolOutputs: { id: string; output: string }[] = [];
      for (const call of pending) {
        if (call.kind === "approval") {
          approvals.push({ id: call.id, approve: Boolean(await params.onApproval!(call)) });
        } else {
          toolOutputs.push({ id: call.id, output: await runTool(params.tools ?? [], call) });
        }
      }
      current = await this.resume(current.id, { approvals, toolOutputs }, options);
    }
    return current;
  }

  /**
   * Answer every run of these agents that waits on your tools, for as long as
   * this process runs: the always-on way to give agents tools on your machine,
   * including runs started elsewhere (a schedule, the console, another
   * service). It connects out to Nixet, so nothing on your machine is opened.
   * Returns a function that stops it.
   */
  serve(params: ServeToolsParams): () => void {
    let stopped = false;
    const busy = new Set<string>();
    const tick = async () => {
      for (const agentId of params.agentIds) {
        const page = await this.list(agentId, { status: "requires_action", limit: 50 });
        for (const run of page.data) {
          if (stopped || busy.has(run.id)) continue;
          busy.add(run.id);
          this.settle(run, params)
            .catch((error) => params.onError?.(error))
            .finally(() => busy.delete(run.id));
        }
      }
    };
    const loop = async () => {
      while (!stopped) {
        await tick().catch((error) => params.onError?.(error));
        await new Promise((resolve) => setTimeout(resolve, params.intervalMs ?? 2_000));
      }
    };
    void loop();
    return () => {
      stopped = true;
    };
  }

  /**
   * Run an agent and receive events as they happen.
   *
   * ```ts
   * const stream = await nixet.runs.stream(agentId, { input: "Hello" });
   * for await (const chunk of stream.chunks()) process.stdout.write(chunk);
   * ```
   */
  async stream(
    agentId: string,
    params: CreateRunParams,
    options: { signal?: AbortSignal } = {},
  ): Promise<RunStream> {
    const response = await this.transport.stream({
      method: "POST",
      path: `/agents/${encodeURIComponent(agentId)}/runs/stream`,
      body: toBody(params),
      signal: options.signal,
    });
    return new RunStream(response);
  }

  async retrieve(runId: string, options: { signal?: AbortSignal } = {}): Promise<Run> {
    return this.transport.request<Run>({
      method: "GET",
      path: `/runs/${encodeURIComponent(runId)}`,
      signal: options.signal,
    });
  }

  async list(
    agentId: string,
    params: ListParams & { status?: Run["status"] } = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<Page<Run>> {
    return this.transport.requestPage<Run>({
      method: "GET",
      path: `/agents/${encodeURIComponent(agentId)}/runs`,
      query: { $limit: params.limit, $offset: params.offset, status: params.status },
      signal: options.signal,
    });
  }

  /**
   * The recorded event log.
   *
   * Pass `after` to resume from the last event already seen, rather than
   * running the agent again.
   */
  async events(
    runId: string,
    params: ListEventsParams = {},
    options: { signal?: AbortSignal } = {},
  ): Promise<Page<RunEvent>> {
    return this.transport.requestPage<RunEvent>({
      method: "GET",
      path: `/runs/${encodeURIComponent(runId)}/events`,
      query: {
        "sequence[$gt]": params.after,
        type: params.type,
        $limit: params.limit,
        $offset: params.offset,
      },
      signal: options.signal,
    });
  }
}

const toBody = (params: CreateRunParams) => ({
  input: params.input,
  ...(params.version ? { agent_version: params.version } : {}),
  ...(params.provider ? { provider: params.provider } : {}),
  ...(params.sessionId ? { session_id: params.sessionId } : {}),
  ...(params.userId ? { user_id: params.userId } : {}),
  ...(params.variables ? { variables: params.variables } : {}),
  ...(params.mcpServers ? { mcp_servers: params.mcpServers } : {}),
  ...(params.member ? { member: params.member } : {}),
  ...(params.maxDurationSeconds ? { max_duration_seconds: params.maxDurationSeconds } : {}),
});
