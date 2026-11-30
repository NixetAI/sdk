import { APIError, ConnectionError, RateLimitError, ServerError } from "./errors.js";

export interface TransportOptions {
  apiKey: string;
  baseURL: string;
  timeout: number;
  maxRetries: number;
  fetch: typeof fetch;
}

export interface RequestOptions {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  /**
   * Send the body as multipart rather than JSON.
   *
   * One route takes a file, and bytes do not belong in JSON. When set, the
   * body is handed to fetch untouched and the Content-Type header is omitted:
   * the runtime generates a boundary and sets it, and a header we wrote would
   * be the wrong one.
   */
  form?: boolean;
  signal?: AbortSignal;
  /** Ask for an event stream rather than JSON. */
  stream?: boolean;
}

/**
 * Methods that leave the same state however many times they arrive. Only
 * these are retried after the server may already have acted on them.
 */
const IDEMPOTENT = new Set<RequestOptions["method"]>(["GET", "DELETE"]);

/**
 * Connection failures that happen before a request is written, so the server
 * cannot have seen it and any request is safe to send again. A reset or a
 * timeout is not here: by then the request may have arrived and been acted on.
 */
const NEVER_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** The system error code behind a fetch failure, which wraps it in `cause`. */
function causeCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * HTTP transport.
 *
 * Retries only what cannot do harm twice:
 *
 * - a 429, which the API returns before doing any work;
 * - a 5xx or a lost connection on GET and DELETE, which are idempotent;
 * - a connection that never opened, on any method.
 *
 * A POST or PATCH that met a 5xx or a dropped connection is not retried. The
 * server may already have created the run, the message or the task, and
 * sending it again created a second one: a conversation turn that failed with
 * a 5xx used to be posted three times, leaving three failed runs and three
 * copies of the user's message. A 4xx means the request itself was wrong, so
 * repeating it cannot help either.
 */
export class Transport {
  constructor(private readonly options: TransportOptions) {}

  async request<T>(request: RequestOptions): Promise<T> {
    const response = await this.send(request);
    const text = await response.text();
    const body = text ? (JSON.parse(text) as { data: T }) : undefined;
    return body?.data as T;
  }

  /** List responses carry a total alongside the rows. */
  async requestPage<T>(request: RequestOptions): Promise<{ data: T[]; count: number }> {
    const response = await this.send(request);
    const body = (await response.json()) as { data: T[]; count: number };
    return { data: body.data, count: body.count };
  }

  async stream(request: RequestOptions): Promise<Response> {
    return this.send({ ...request, stream: true });
  }

  private async send(request: RequestOptions): Promise<Response> {
    const idempotent = IDEMPOTENT.has(request.method);
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.options.maxRetries; attempt += 1) {
      const last = attempt === this.options.maxRetries;
      let response: Response;

      try {
        response = await this.attempt(request);
      } catch (error) {
        const name = (error as { name?: string })?.name;
        // The caller cancelled; never second-guess that.
        if (name === "AbortError") throw error;

        const unsent = NEVER_SENT.has(causeCode(error) ?? "");
        if (last || !(idempotent || unsent)) {
          throw new ConnectionError("Could not reach the Nixet API.", error);
        }
        lastError = error;
        await backoff(attempt);
        continue;
      }

      if (response.ok) return response;

      const error = await this.toError(response);
      const retryable =
        error instanceof RateLimitError || (idempotent && error instanceof ServerError);
      if (last || !retryable) throw error;
      lastError = error;
      await backoff(attempt);
    }

    throw lastError instanceof Error
      ? lastError
      : new ConnectionError("Could not reach the Nixet API.");
  }

  private async attempt(request: RequestOptions): Promise<Response> {
    const url = new URL(this.options.baseURL.replace(/\/$/, "") + request.path);
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const timeout = AbortSignal.timeout(this.options.timeout);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;

    return this.options.fetch(url.toString(), {
      method: request.method,
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        ...(request.form ? {} : { "Content-Type": "application/json" }),
        Accept: request.stream ? "text/event-stream" : "application/json",
      },
      ...(request.body === undefined
        ? {}
        : { body: request.form ? (request.body as BodyInit) : JSON.stringify(request.body) }),
      signal,
    });
  }

  private async toError(response: Response): Promise<APIError> {
    const requestId = response.headers.get("x-request-id");
    let message = `The request failed with status ${response.status}.`;
    try {
      const body = (await response.json()) as { message?: string };
      if (body?.message) message = body.message;
    } catch {
      // A body that is not JSON leaves the status-derived message in place.
    }
    return APIError.from(response.status, message, requestId);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Exponential backoff with jitter, so retries from many clients do not arrive
 * together and repeat the overload that caused them.
 */
function backoff(attempt: number): Promise<unknown> {
  const delay = Math.min(500 * 2 ** attempt, 8000);
  return sleep(delay * (0.5 + Math.random() * 0.5));
}
