/**
 * First run in an environment: confirm the Nixet key works, then store the
 * secrets nixet.json lists, reading each value from the environment variable it
 * names. A secret already stored is left alone; `--rotate <name>` replaces it.
 *
 * Values are never printed. Nixet keeps them write-only: no call returns one.
 *
 *   npm run init
 *   npm run init -- --rotate openai-api-key
 */
import { client } from "./lib/nixet.js";
import { loadProjectOrExit, providerKeySecret } from "./lib/project.js";
import { describeError, heading, Report } from "./lib/report.js";

function rotations(): string[] {
  const names: string[] = [];
  const args = process.argv.slice(2);
  args.forEach((arg, i) => {
    if (arg === "--rotate" && args[i + 1]) names.push(args[i + 1]!);
  });
  return names;
}

async function main(): Promise<number> {
  const project = loadProjectOrExit();
  const nixet = client();
  const report = new Report();

  heading("Nixet key");
  const me = await nixet.whoami();
  report.add(
    "key",
    "unchanged",
    `works: ${me.environment_id} environment, organisation ${me.organization_id}, project ${me.project_id}`,
  );

  heading("Secrets");
  const rotate = rotations();
  const entries = Object.entries(project.config.secrets);
  if (entries.length === 0) report.add("secrets", "unchanged", "nixet.json lists none");

  for (const [name, envVar] of entries) {
    const step = `secret ${name}`;
    try {
      const found = (await nixet.secrets.list({ name })).data.find((s) => s.name === name);
      const value = process.env[envVar]?.trim();

      if (found && !rotate.includes(name)) {
        report.add(step, "unchanged", `already stored (${found.hint}); use --rotate ${name} to replace it`);
      } else if (!value) {
        report.add(step, "failed", `${envVar} is not set. Add it to .env, then run npm run init again`);
      } else if (found) {
        await nixet.secrets.update(found.id, { value });
        report.add(step, "updated", `new value from ${envVar} stored`);
      } else {
        const created = await nixet.secrets.create({ name, value, description: `Stored from ${envVar} by npm run init` });
        report.add(step, "created", `${created.id}, from ${envVar}`);
      }
    } catch (error) {
      report.add(step, "failed", describeError(error));
    }
  }

  const keySecret = providerKeySecret(project.agent.model);
  console.log(
    keySecret
      ? `\nThe agent runs on ${project.agent.model.provider} with your own key, stored as ${keySecret}.`
      : "\nThe agent runs on nix, Nixet's managed model; no key of yours is used for it.",
  );

  report.summary();
  if (!report.failed) console.log("\nNext: npm run push, then npm run chat or npm test.");
  return report.failed ? 1 : 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(`Stopped: ${describeError(error)}`);
    process.exitCode = 1;
  },
);
