/**
 * Ask every question in tests/cases.json, each in a fresh conversation so one
 * answer cannot lean on another, and check the replies.
 *
 *   npm test
 *
 * A case passes when the reply contains every `includes` phrase and none of the
 * `excludes` ones, ignoring case. A case with no `expect` is printed for a
 * person to read. Phrase checks catch regressions; they do not judge tone, so
 * read the answers too.
 */
import { client, ensureUser, findAgent } from "./lib/nixet.js";
import { loadProjectOrExit, type TestCase } from "./lib/project.js";
import { describeError } from "./lib/report.js";
import { openThread, TurnFailed } from "./lib/thread.js";

type Verdict = "pass" | "fail" | "read" | "error";

function judge(test: TestCase, answer: string): { verdict: Verdict; why: string[] } {
  if (!test.expect) return { verdict: "read", why: [] };
  const text = answer.toLowerCase();
  const why = [
    ...(test.expect.includes ?? []).filter((p) => !text.includes(p.toLowerCase())).map((p) => `missing "${p}"`),
    ...(test.expect.excludes ?? []).filter((p) => text.includes(p.toLowerCase())).map((p) => `contains "${p}"`),
  ];
  return { verdict: why.length === 0 ? "pass" : "fail", why };
}

async function main(): Promise<number> {
  const project = loadProjectOrExit();
  if (project.tests.length === 0) {
    console.log("tests/cases.json holds no cases.");
    return 0;
  }

  const nixet = client();
  const agent = await findAgent(nixet, project.agent.name);
  if (!agent) {
    console.error(`There is no agent named ${project.agent.name} yet. Run npm run push first.`);
    return 1;
  }
  const user = await ensureUser(nixet, project.config.testUser);
  console.log(`Testing ${agent.name} ${agent.current_version ?? ""} as ${user.reference}\n`);

  const tally: Record<Verdict, number> = { pass: 0, fail: 0, read: 0, error: 0 };
  for (const test of project.tests) {
    let verdict: Verdict;
    let lines: string[];
    try {
      const thread = await openThread(nixet, project, agent, user, {
        title: `test: ${test.name}`,
        variables: test.variables ?? project.config.variables,
      });
      const answer = await thread.ask(test.input);
      const result = judge(test, answer.text);
      verdict = result.verdict;
      lines = [...result.why, `run ${answer.runId}`, "", ...answer.text.split("\n")];
    } catch (error) {
      verdict = "error";
      const run = error instanceof TurnFailed && error.runId ? `run ${error.runId}` : "";
      lines = [error instanceof TurnFailed ? error.message : describeError(error), run].filter(Boolean);
    }
    tally[verdict] += 1;
    console.log(`${verdict.toUpperCase().padEnd(5)} ${test.name}`);
    for (const line of lines) console.log(`      ${line}`);
    console.log("");
  }

  console.log(`${tally.pass} passed, ${tally.fail} failed, ${tally.error} errors, ${tally.read} to read`);
  return tally.fail + tally.error > 0 ? 1 : 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(`Stopped: ${describeError(error)}`);
    process.exitCode = 1;
  },
);
