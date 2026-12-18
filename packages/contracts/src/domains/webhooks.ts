import { z } from "zod";

/**
 * Webhooks: Nixet calls your URL when a run or task reaches a state worth
 * acting on, instead of you asking until it has.
 */

export const WEBHOOK_EVENTS = [
  "run.completed",
  "run.failed",
  "run.cancelled",
  "run.requires_action",
  "task.completed",
  "task.failed",
  "task.cancelled",
  "task.waiting_for_approval",
] as const;
export const webhookEventSchema = z.enum(WEBHOOK_EVENTS);
export type WebhookEvent = z.infer<typeof webhookEventSchema>;

export const createWebhookSchema = z
  .object({
    url: z.string().url().max(2_000).describe("Where to send events. Checked like any address Nixet connects to."),
    events: z.array(webhookEventSchema).min(1).max(WEBHOOK_EVENTS.length).describe("Which events to send."),
    secret: z
      .string()
      .min(1)
      .max(64)
      .describe(
        "Name of a stored secret whose value signs every delivery, so you can check it came " +
          "from Nixet. You chose the value when you stored it, so you can verify without Nixet " +
          "ever showing it.",
      ),
  })
  .strict();
export type CreateWebhookRequest = z.infer<typeof createWebhookSchema>;

export const webhookSchema = z.object({
  id: z.string().describe("Prefixed `whk_`."),
  url: z.string(),
  events: z.array(webhookEventSchema),
  secret: z.string().describe("The name of the signing secret, never its value."),
  created_at: z.string(),
});
export type Webhook = z.infer<typeof webhookSchema>;

export const webhookDeliverySchema = z.object({
  id: z.string().describe("Prefixed `whd_`; also sent as `Nixet-Delivery-Id`, so a receiver can ignore a repeat."),
  webhook_id: z.string(),
  event: webhookEventSchema,
  status: z.enum(["pending", "delivered", "failed"]),
  attempts: z.number().int(),
  last_status: z.number().int().nullable().describe("The HTTP status of the last attempt, if one answered."),
  last_error: z.string().nullable(),
  created_at: z.string(),
  delivered_at: z.string().nullable(),
});
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;
