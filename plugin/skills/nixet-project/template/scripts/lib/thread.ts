import type { Agent, Nixet, User } from "@nixet/sdk";
import type { Project } from "./project.js";
import { describeError } from "./report.js";

export interface Answer {
  text: string;
  runId: string | null;
  costUsd: number | null;
}

/** Thrown for a turn that did not complete, carrying the run behind it when there is one. */
export class TurnFailed extends Error {
  constructor(
    message: string,
    readonly runId: string | null,
  ) {
    super(message);
  }
}

/**
 * A fresh thread with the agent, speaking as the project's test user.
 *
 * A conversation, with the memory memory.json asks for, unless the instructions
 * use `{{placeholders}}`: a conversation turn cannot carry variables, so each
 * message is then a separate run, with no history between them.
 */
export async function openThread(
  nixet: Nixet,
  project: Project,
  agent: Agent,
  user: User,
  options: { title: string; variables?: Record<string, string> },
): Promise<{ kind: "conversation" | "runs"; id: string | null; ask: (input: string) => Promise<Answer> }> {
  const declared = project.agent.variables;

  if (declared.length > 0) {
    const values = options.variables ?? project.config.variables;
    const missing = declared.filter((name) => values[name] === undefined);
    if (missing.length > 0) {
      throw new Error(
        `the instructions use ${missing.map((n) => `{{${n}}}`).join(", ")}; give a value for each under "variables"`,
      );
    }
    const given = Object.fromEntries(declared.map((name) => [name, values[name] ?? ""]));
    return {
      kind: "runs",
      id: null,
      ask: async (input) => {
        const run = await nixet.runs.create(agent.id, { input, userId: user.id, variables: given });
        if (run.status !== "completed") throw new TurnFailed(`run ${run.status}: ${run.error ?? "no reason given"}`, run.id);
        return { text: run.output ?? "", runId: run.id, costUsd: run.cost_usd };
      },
    };
  }

  const conversation = await nixet.conversations.create({
    agentId: agent.id,
    userId: user.id,
    title: options.title,
    memory: project.memory.policy,
  });
  return {
    kind: "conversation",
    id: conversation.id,
    ask: async (input) => {
      try {
        const reply = await nixet.conversations.send(conversation.id, { input });
        return { text: reply.message.content, runId: reply.run_id, costUsd: reply.cost_usd };
      } catch (error) {
        // A failed turn still records the message, with the run that failed.
        const transcript = await nixet.conversations.messages(conversation.id).catch(() => undefined);
        const turn = transcript?.data.filter((m) => m.role === "user" && m.content === input).at(-1);
        throw new TurnFailed(describeError(error), turn?.run_id ?? null);
      }
    },
  };
}
