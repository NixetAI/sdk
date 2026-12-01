import { statSync } from "node:fs";
import { join } from "node:path";
import { ConflictError, Nixet } from "@nixet/sdk";
import type { Agent, Page, User } from "@nixet/sdk";
import { ROOT } from "./project.js";

/**
 * The client, and the lookups every command shares.
 *
 * Keys come from the shell or from `.env` beside `package.json`. None is ever
 * printed: errors are reported through `describeError`, which carries the
 * API's message and request id and nothing from the request.
 */

export function loadEnv(): void {
  const file = join(ROOT, ".env");
  try {
    process.loadEnvFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`Could not read .env (${(error as Error).message}); using the shell environment only.`);
    }
    return;
  }
  // Other accounts on this machine can read a 644 file; keys belong in a 600 one.
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) {
    console.warn("Warning: .env is readable by other users on this machine. Run: chmod 600 .env");
  }
}

export function client(): Nixet {
  loadEnv();
  if (!process.env.NIXET_API_KEY) {
    console.error("NIXET_API_KEY is not set. Create a key in the console (API keys), then put it in .env.");
    process.exit(1);
  }
  return new Nixet();
}

export async function listAll<T>(
  page: (params: { limit: number; offset: number }) => Promise<Page<T>>,
): Promise<T[]> {
  const limit = 100;
  const all: T[] = [];
  for (let offset = 0; ; offset += limit) {
    const result = await page({ limit, offset });
    all.push(...result.data);
    if (result.data.length < limit || all.length >= result.count) return all;
  }
}

/** Agents are found by name. With several of one name, the oldest is the one this project owns. */
export async function findAgent(nixet: Nixet, name: string): Promise<Agent | undefined> {
  const matches = (await listAll((page) => nixet.agents.list(page)))
    .filter((agent) => agent.name === name)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return matches[0];
}

export async function ensureUser(nixet: Nixet, reference: string): Promise<User> {
  const find = async () =>
    (await nixet.users.list({ reference })).data.find((user) => user.reference === reference);
  const existing = await find();
  if (existing) return existing;
  try {
    return await nixet.users.create({ reference, metadata: { purpose: "test user for this project's chat and tests" } });
  } catch (error) {
    const raced = error instanceof ConflictError ? await find() : undefined;
    if (raced) return raced;
    throw error;
  }
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
