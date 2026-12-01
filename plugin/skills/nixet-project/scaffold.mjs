#!/usr/bin/env node
/**
 * Lay out a Nixet agent project from ./template.
 *
 *   node scaffold.mjs <folder>                   start a project; never overwrites a file
 *   node scaffold.mjs <folder> --update-scripts  replace scripts/ with this version's engine
 *
 * Plain Node with no dependencies, so it runs before `npm install`.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "template");
const SKIP = new Set(["node_modules", ".DS_Store", "package-lock.json", ".env"]);

const args = process.argv.slice(2);
const target = args.find((arg) => !arg.startsWith("--"));
if (!target) {
  console.error("Usage: node scaffold.mjs <folder> [--update-scripts]");
  process.exit(1);
}
const root = resolve(target);

function files(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !SKIP.has(entry.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? files(path) : [path];
    });
}

if (args.includes("--update-scripts")) {
  if (!existsSync(join(root, "agent", "agent.json"))) {
    console.error(`${root} has no agent/agent.json, so it is not a project to update.`);
    process.exit(1);
  }
  rmSync(join(root, "scripts"), { recursive: true, force: true });
  cpSync(join(TEMPLATE, "scripts"), join(root, "scripts"), { recursive: true });
  console.log(`Replaced scripts/ in ${root}. Nothing else was touched. Run: npm run check`);
  process.exit(0);
}

// Named after the folder, so two projects in one environment never share an
// agent or a collection: a push removes files it does not have from its own
// collection, and would remove another project's.
const slug = basename(root).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
const collection = `${slug}-kb`;

const created = [];
const kept = [];
for (const source of files(TEMPLATE)) {
  const path = relative(TEMPLATE, source).replace(/^knowledge[\\/]docs(?=[\\/])/, join("knowledge", collection));
  const destination = join(root, path);
  if (existsSync(destination)) {
    kept.push(path);
    continue;
  }
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  created.push(path);
}

// Name what this run wrote after the folder.
function rewrite(path, change) {
  if (!created.includes(path)) return;
  const file = join(root, path);
  const json = JSON.parse(readFileSync(file, "utf8"));
  change(json);
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
}
rewrite("package.json", (pkg) => (pkg.name = slug));
rewrite(join("agent", "agent.json"), (agent) => {
  agent.name = slug;
  agent.knowledge = (agent.knowledge ?? []).map((name) => (name === "docs" ? collection : name));
});

console.log(`Created ${created.length} file(s) in ${root}`);
for (const path of created) console.log(`  + ${path}`);
if (kept.length > 0) {
  console.log(`Left ${kept.length} existing file(s) as they were:`);
  for (const path of kept) console.log(`  = ${path}`);
}
console.log("\nNext: npm install, then fill in agent/, knowledge/ and tests/.");
