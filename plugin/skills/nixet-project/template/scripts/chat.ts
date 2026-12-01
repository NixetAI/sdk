/**
 * Talk to the pushed agent as the project's test user.
 *
 *   npm run chat                       a conversation; an empty line ends it
 *   npm run chat -- "Is it free?"      one question, then exit
 *
 * Memory follows memory/memory.json, so a fact said in one chat is recalled in
 * the next when "user" is on.
 */
import { createInterface } from "node:readline/promises";
import { client, ensureUser, findAgent } from "./lib/nixet.js";
import { loadProjectOrExit } from "./lib/project.js";
import { describeError } from "./lib/report.js";
import { openThread, TurnFailed, type Answer } from "./lib/thread.js";

function show(answer: Answer): void {
  console.log(`\n${answer.text}\n`);
  const cost = answer.costUsd === null ? "" : `, $${answer.costUsd.toFixed(5)}`;
  console.log(`  (${answer.runId ?? "no run id"}${cost})\n`);
}

async function main(): Promise<number> {
  const project = loadProjectOrExit();
  const nixet = client();
  const agent = await findAgent(nixet, project.agent.name);
  if (!agent) {
    console.error(`There is no agent named ${project.agent.name} yet. Run npm run push first.`);
    return 1;
  }

  const user = await ensureUser(nixet, project.config.testUser);
  const thread = await openThread(nixet, project, agent, user, { title: `chat ${new Date().toISOString()}` });
  console.log(
    `${agent.name} ${agent.current_version ?? ""} as ${user.reference}` +
      (thread.kind === "conversation" ? ` in ${thread.id}` : " (one run per message: the instructions take variables)"),
  );

  const ask = async (input: string): Promise<boolean> => {
    try {
      show(await thread.ask(input));
      return true;
    } catch (error) {
      const run = error instanceof TurnFailed && error.runId ? ` (${error.runId})` : "";
      console.error(`\nFailed: ${error instanceof TurnFailed ? error.message : describeError(error)}${run}\n`);
      return false;
    }
  };

  const once = process.argv.slice(2).join(" ").trim();
  if (once) return (await ask(once)) ? 0 : 1;

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const input = (await terminal.question("you> ")).trim();
      if (!input || input === "exit") break;
      await ask(input);
    }
  } finally {
    terminal.close();
  }
  return 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(`Stopped: ${describeError(error)}`);
    process.exitCode = 1;
  },
);
