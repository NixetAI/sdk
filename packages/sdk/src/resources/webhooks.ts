import type { Transport } from "../transport.js";
import type { ListParams, Page } from "../types.js";

export type WebhookEvent =
  | "run.completed"
  | "run.failed"
  | "run.cancelled"
  | "run.requires_action"
  | "task.completed"
  | "task.failed"
  | "task.cancelled"
  | "task.waiting_for_approval";

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  /** The name of the signing secret, never its value. */
  secret: string;
  created_at: string;
}

export interface WebhookDelivery {
  id: string;
  webhook_id: string;
  event: WebhookEvent;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
}

export interface CreateWebhookParams {
  url: string;
  events: WebhookEvent[];
  /** Name of a stored secret (`nixet.secrets.create`); its value signs every delivery. */
  secret: string;
}

/**
 * Webhooks: Nixet posts to your URL when a run or task reaches a state worth
 * acting on, instead of you asking until it has.
 */
export class Webhooks {
  constructor(private readonly transport: Transport) {}

  create(params: CreateWebhookParams, options: { signal?: AbortSignal } = {}): Promise<Webhook> {
    return this.transport.request<Webhook>({ method: "POST", path: "/webhooks", body: params, signal: options.signal });
  }

  retrieve(webhookId: string, options: { signal?: AbortSignal } = {}): Promise<Webhook> {
    return this.transport.request<Webhook>({
      method: "GET",
      path: `/webhooks/${encodeURIComponent(webhookId)}`,
      signal: options.signal,
    });
  }

  list(params: ListParams = {}, options: { signal?: AbortSignal } = {}): Promise<Page<Webhook>> {
    return this.transport.requestPage<Webhook>({
      method: "GET",
      path: "/webhooks",
      query: { $limit: params.limit, $offset: params.offset },
      signal: options.signal,
    });
  }

  /** Every event sent to a webhook and how each attempt went, newest first. */
  deliveries(webhookId: string, params: ListParams = {}, options: { signal?: AbortSignal } = {}): Promise<Page<WebhookDelivery>> {
    return this.transport.requestPage<WebhookDelivery>({
      method: "GET",
      path: `/webhooks/${encodeURIComponent(webhookId)}/deliveries`,
      query: { $limit: params.limit, $offset: params.offset },
      signal: options.signal,
    });
  }

  del(webhookId: string, options: { signal?: AbortSignal } = {}): Promise<Webhook> {
    return this.transport.request<Webhook>({
      method: "DELETE",
      path: `/webhooks/${encodeURIComponent(webhookId)}`,
      signal: options.signal,
    });
  }
}

/**
 * Check that a webhook request came from Nixet: pass the raw body as received,
 * the `Nixet-Signature` header, and your secret's value. False for a forged or
 * changed body, another key, or one older than `toleranceSeconds`. Uses Web
 * Crypto, so it runs in Node, browsers and Workers alike.
 *
 * ```ts
 * app.post("/hooks/nixet", express.raw({ type: "application/json" }), async (req, res) => {
 *   const body = req.body.toString();
 *   if (!(await verifyWebhook(body, req.header("nixet-signature"), process.env.NIXET_WEBHOOK_SECRET!))) {
 *     return res.sendStatus(400);
 *   }
 *   const event = JSON.parse(body);   // { id, type, created_at, data }
 *   res.sendStatus(200);
 * });
 * ```
 */
export async function verifyWebhook(
  body: string,
  header: string | null | undefined,
  secret: string,
  toleranceSeconds = 300,
): Promise<boolean> {
  const parts = Object.fromEntries(
    String(header ?? "")
      .split(",")
      .map((part) => part.split("=") as [string, string]),
  );
  const timestamp = parts.t;
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > toleranceSeconds) return false;

  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`));
  const expected = [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const given = parts.v1 ?? "";
  if (given.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i += 1) difference |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}
