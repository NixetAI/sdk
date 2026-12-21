import type { Transport } from "../transport.js";
import type { ListParams, Page } from "../types.js";

/** How the chat page and the embedded widget look. Unset fields use the defaults. */
export interface ShareAppearance {
  /** Hex colour for the send button, the launcher and the visitor's messages, e.g. `#5B5BD6`. */
  accent_color?: string;
  /** `auto` follows the visitor's system. Defaults to dark. */
  theme?: "dark" | "light" | "auto";
  /** Header title. Defaults to the agent's name. */
  title?: string;
  /** Shown before the first message. Defaults to the agent's description. */
  greeting?: string;
  /** The input's hint. */
  placeholder?: string;
  /** Which bottom corner the widget's launcher sits in. Defaults to right. */
  position?: "right" | "left";
  /** Up to four starter prompts shown before the first message; a tap sends one. */
  suggestions?: string[];
}

/** A public chat page for one agent, at `https://nixet.ai/a/<token>`. */
export interface ShareLink {
  id: string;
  agent_id: string;
  /** The version every chat on this link runs; publishing later does not change it. */
  agent_version: string;
  /** The page. Anyone with it can chat with the agent, billed to your workspace. */
  url: string;
  status: "active" | "revoked" | "expired";
  max_messages_per_hour: number;
  daily_budget_usd: number;
  expires_at: string | null;
  revoked_at: string | null;
  appearance: ShareAppearance;
  created_at: string;
}

export interface ShareOptions {
  /** Version to pin, such as `v3`. Defaults to the published one. */
  version?: string;
  /** Messages one visitor may send in an hour. Defaults to 20. */
  maxMessagesPerHour?: number;
  /** Most the link may spend in a UTC day, across all visitors. Defaults to 5. */
  dailyBudgetUsd?: number;
  /** When the link stops working, as an RFC 3339 time. */
  expiresAt?: string;
  /** How the page and widget look. */
  appearance?: ShareAppearance;
}

export interface UpdateShareLinkParams {
  maxMessagesPerHour?: number;
  dailyBudgetUsd?: number;
  /** `null` removes the expiry. */
  expiresAt?: string | null;
  /** Replaces the stored appearance whole: a field left out returns to its default. */
  appearance?: ShareAppearance;
}

export interface CreateShareLinkParams extends ShareOptions {
  agentId: string;
}

/**
 * Share links: a chat page for an agent that anyone with the URL can use.
 *
 * Each visitor gets their own user and conversation, which you read like any
 * other. Revoke with `del`; the page stops answering at once.
 */
export class ShareLinks {
  constructor(private readonly transport: Transport) {}

  create(params: CreateShareLinkParams, options: { signal?: AbortSignal } = {}): Promise<ShareLink> {
    return this.transport.request<ShareLink>({
      method: "POST",
      path: "/share-links",
      body: {
        agent_id: params.agentId,
        ...(params.version ? { agent_version: params.version } : {}),
        ...(params.maxMessagesPerHour !== undefined ? { max_messages_per_hour: params.maxMessagesPerHour } : {}),
        ...(params.dailyBudgetUsd !== undefined ? { daily_budget_usd: params.dailyBudgetUsd } : {}),
        ...(params.expiresAt ? { expires_at: params.expiresAt } : {}),
        ...(params.appearance ? { appearance: params.appearance } : {}),
      },
      signal: options.signal,
    });
  }

  /** Change how a link looks or its limits. Its URL and version never change. */
  update(shareLinkId: string, params: UpdateShareLinkParams, options: { signal?: AbortSignal } = {}): Promise<ShareLink> {
    return this.transport.request<ShareLink>({
      method: "PATCH",
      path: `/share-links/${encodeURIComponent(shareLinkId)}`,
      body: {
        ...(params.maxMessagesPerHour !== undefined ? { max_messages_per_hour: params.maxMessagesPerHour } : {}),
        ...(params.dailyBudgetUsd !== undefined ? { daily_budget_usd: params.dailyBudgetUsd } : {}),
        ...(params.expiresAt !== undefined ? { expires_at: params.expiresAt } : {}),
        ...(params.appearance !== undefined ? { appearance: params.appearance } : {}),
      },
      signal: options.signal,
    });
  }

  retrieve(shareLinkId: string, options: { signal?: AbortSignal } = {}): Promise<ShareLink> {
    return this.transport.request<ShareLink>({
      method: "GET",
      path: `/share-links/${encodeURIComponent(shareLinkId)}`,
      signal: options.signal,
    });
  }

  list(params: ListParams & { agentId?: string } = {}, options: { signal?: AbortSignal } = {}): Promise<Page<ShareLink>> {
    return this.transport.requestPage<ShareLink>({
      method: "GET",
      path: "/share-links",
      query: { $limit: params.limit, $offset: params.offset, agent_id: params.agentId },
      signal: options.signal,
    });
  }

  /** Revoke: the page stops answering. The link and its conversations stay as a record. */
  del(shareLinkId: string, options: { signal?: AbortSignal } = {}): Promise<ShareLink> {
    return this.transport.request<ShareLink>({
      method: "DELETE",
      path: `/share-links/${encodeURIComponent(shareLinkId)}`,
      signal: options.signal,
    });
  }
}
