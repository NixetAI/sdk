/**
 * Make Nixet match this folder: guardrails, MCP servers, knowledge, skills,
 * the agent, then agent facts. Safe to run again; unchanged things are left
 * alone, and changed ones get a new version rather than an edit.
 *
 *   npm run push            apply
 *   npm run plan            show what a push would do, change nothing
 */
import { client } from "./lib/nixet.js";
import { loadProjectOrExit } from "./lib/project.js";
import { describeError, Report } from "./lib/report.js";
import { Sync } from "./lib/sync.js";

const dryRun = process.argv.includes("--dry-run");

async function main(): Promise<number> {
  const project = loadProjectOrExit();
  const nixet = client();
  const me = await nixet.whoami();
  console.log(
    `${dryRun ? "Planning a push" : "Pushing"} to ${me.environment_id} (organisation ${me.organization_id}, project ${me.project_id})`,
  );

  const report = new Report();
  await new Sync(nixet, project, report, dryRun).run();
  report.summary();
  if (dryRun) console.log("\nNothing was changed. Run npm run push to apply this.");
  return report.failed ? 1 : 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(`Stopped: ${describeError(error)}`);
    process.exitCode = 1;
  },
);
