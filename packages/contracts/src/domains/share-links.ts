import { z } from "zod";

/**
 * Share links: a public chat page for one agent, at `https://nixet.ai/a/<token>`.
 *
 * Anyone holding the link can chat with the agent, and every run is billed to
 * the workspace that made the link. So a link is a narrow capability rather
 * than a key: one agent, one pinned version, chat only, with a per-visitor
 * rate and a daily spending cap, and it can be revoked.
 */

export const SHARE_LINK_DEFAULTS = {
  max_messages_per_hour: 20,
  daily_budget_usd: 5,
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * How the chat page and the embedded widget look. Every field is optional, and
 * what is unset falls back to the agent's own name and description and to
 * Nixet's defaults, so a link works without any of it.
 */
export const shareAppearanceSchema = z
  .object({
    accent_color: z
      .string()
      .regex(HEX_COLOR, "accent_color is a hex colour such as #5B5BD6.")
      .optional()
      .describe("The send button, the launcher and the visitor's messages. A hex colour."),
    theme: z.enum(["dark", "light", "auto"]).optional().describe("`auto` follows the visitor's system. Defaults to dark."),
    title: z.string().trim().min(1).max(80).optional().describe("Shown in the header. Defaults to the agent's name."),
    greeting: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .describe("Shown before the first message. Defaults to the agent's description."),
    placeholder: z.string().trim().min(1).max(80).optional().describe("The input's hint. Defaults to `Message <title>`."),
    position: z.enum(["right", "left"]).optional().describe("Which bottom corner the widget's launcher sits in."),
    suggestions: z
      .array(z.string().trim().min(1).max(80))
      .max(4)
      .optional()
      .describe("Up to four starter prompts shown before the first message; a tap sends one."),
  })
  .strict();
export type ShareAppearance = z.infer<typeof shareAppearanceSchema>;

export const createShareLinkSchema = z
  .object({
    agent_id: z.string().min(1).describe("The agent to share."),
    agent_version: z
      .string()
      .optional()
      .describe(
        "Version to pin, such as `v3`. Defaults to the published one. Publishing later does not change the link.",
      ),
    max_messages_per_hour: z
      .number()
      .int()
      .min(1)
      .max(1_000)
      .optional()
      .describe(`Messages one visitor may send in an hour. Defaults to ${SHARE_LINK_DEFAULTS.max_messages_per_hour}.`),
    daily_budget_usd: z
      .number()
      .positive()
      .max(10_000)
      .optional()
      .describe(
        `Most the link may spend in a UTC day, across all visitors. Defaults to ${SHARE_LINK_DEFAULTS.daily_budget_usd}.`,
      ),
    expires_at: z.string().datetime().optional().describe("When the link stops working. RFC 3339."),
    appearance: shareAppearanceSchema.optional(),
  })
  .strict();
export type CreateShareLinkRequest = z.infer<typeof createShareLinkSchema>;

/** What may change on a live link: how it looks and its limits. The version and the token never change. */
export const updateShareLinkSchema = createShareLinkSchema
  .pick({ max_messages_per_hour: true, daily_budget_usd: true, appearance: true })
  .extend({ expires_at: z.string().datetime().nullable().optional() })
  .strict();
export type UpdateShareLinkRequest = z.infer<typeof updateShareLinkSchema>;

export const shareLinkSchema = z.object({
  id: z.string().describe("Prefixed `shl_`."),
  agent_id: z.string(),
  agent_version: z.string().describe("The version every chat on this link runs."),
  url: z.string().describe("The public chat page. Anyone with it can chat with the agent."),
  status: z.enum(["active", "revoked", "expired"]),
  max_messages_per_hour: z.number().int(),
  daily_budget_usd: z.number(),
  expires_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
  appearance: shareAppearanceSchema,
  created_at: z.string(),
});
export type ShareLink = z.infer<typeof shareLinkSchema>;

/** What the public page may know about the agent behind a link: its face, nothing else. */
export const sharedAgentSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  appearance: shareAppearanceSchema,
});
export type SharedAgent = z.infer<typeof sharedAgentSchema>;

/** One message the public page sends. History is kept by Nixet, so only the new text travels. */
export const shareChatRequestSchema = z
  .object({
    visitor: z
      .string()
      .uuid()
      .describe("A random id the page keeps in the browser; it decides whose conversation this is."),
    message: z.string().trim().min(1).max(4_000),
  })
  .strict();
export type ShareChatRequest = z.infer<typeof shareChatRequestSchema>;
