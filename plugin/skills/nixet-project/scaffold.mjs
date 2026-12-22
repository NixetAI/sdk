#!/usr/bin/env node
// Start a Nixet agent project from ./template.
//
//   node scaffold.mjs <folder>
//
// Copies the template without overwriting anything already there, and names
// the agent after the folder, so two projects never share an agent.

import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const target = process.argv[2];
if (!target) {
  console.error("Usage: node scaffold.mjs <folder>");
  process.exit(1);
}

const root = resolve(target);
const template = join(dirname(fileURLToPath(import.meta.url)), "template");
const fresh = !existsSync(join(root, "build", "agent.json"));

cpSync(template, root, { recursive: true, force: false, errorOnExist: false });

if (fresh) {
  const name = basename(root).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
  for (const file of ["build/agent.json", "package.json"]) {
    const path = join(root, file);
    writeFileSync(path, readFileSync(path, "utf8").replace('"name": "my-agent"', `"name": "${name}"`));
  }
  console.log(`Created the agent project "${name}" in ${root}`);
} else {
  console.log(`${root} already has build/agent.json; added only the files it was missing.`);
}
console.log("Next: npm install, edit build/ (and tools/ if it needs any), then npm run build once and npm start.");
