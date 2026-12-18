/**
 * A tool your own code runs.
 *
 * Nixet stores its name, description and input schema; the code never leaves
 * your machine. When the model calls it, the run pauses, the SDK runs `run`
 * here with the model's arguments, and the run continues with what it returned.
 *
 * ```ts
 * const lookupOrder = tool({
 *   name: "lookup_order",
 *   description: "Find an order by its id",
 *   input: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
 *   run: async ({ orderId }) => db.orders.find(orderId),
 * });
 * ```
 */
export interface LocalTool<Args = Record<string, unknown>> {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  input: Record<string, unknown>;
  /** Runs on your machine. Its return value is sent to the model; anything but a string as JSON. */
  run: (args: Args) => unknown | Promise<unknown>;
}

export function tool<Args = Record<string, unknown>>(definition: LocalTool<Args>): LocalTool<Args> {
  return definition;
}

export const isLocalTool = (value: unknown): value is LocalTool =>
  typeof value === "object" && value !== null && typeof (value as LocalTool).run === "function";

/** What the model is told about a tool: everything but its code. */
export const describeTool = (local: LocalTool) => ({
  name: local.name,
  description: local.description,
  input_schema: local.input,
});

/** Run a tool for one pending call and turn its result into the text the model reads. */
export async function runTool(
  tools: readonly LocalTool[],
  call: { tool: string; arguments: Record<string, unknown> },
): Promise<string> {
  const local = tools.find((candidate) => candidate.name === call.tool);
  if (!local) return `No tool named ${call.tool} is available here.`;
  try {
    const result = await local.run(call.arguments as never);
    return typeof result === "string" ? result : JSON.stringify(result ?? null);
  } catch (error) {
    return `The tool failed: ${(error as Error)?.message ?? String(error)}`;
  }
}
