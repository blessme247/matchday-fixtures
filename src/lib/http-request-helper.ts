import { hasDotSegment } from "./utils/has-dot-segment";

const DEFAULT_TIMEOUT_MS = 20_000;
// Enough of an error body to debug with, without flooding the log.
const MAX_ERROR_BODY = 2_000;

function isDebugEnabled(): boolean {
  return typeof process !== "undefined" && process.env.MATCHDAY_DEBUG === "true";
}

export type HttpErrorName = "invalid_parameter" | "http_error" | "invalid_json" | "network_error" | "timeout" | "aborted";

export type HttpError = {
  /** Which upstream failed, e.g. "foursquare". */
  service: string;
  name: HttpErrorName;
  message: string;
  method: string;
  /** Path without the query string, which can carry user input or keys. */
  path: string;
  /** Null when no response arrived. */
  statusCode: number | null;
  /** The response body, truncated. Upstreams usually say what was wrong here. */
  body: string | null;
  /** From the Retry-After header, when the upstream sent one. */
  retryAfterMs: number | null;
};

export type HttpResponse<T> =
  | { data: T; error: null; status: number; statusText: string; headers: Headers }
  | { data: null; error: HttpError; status: number | null; statusText: string | null; headers: Headers | null };

export type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Undefined and null values are left out. */
  query?: Record<string, string | number | boolean | null | undefined>;
  /** Sent as JSON. */
  body?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal;
  timeoutMs?: number;
  cache?: RequestCache;
};

export type HttpRequestHelperOptions = {
  /** Names the upstream in every error and log line, e.g. "foursquare". */
  service: string;
  baseUrl: string;
  /** Sent as a bearer token. Never logged. */
  apiKey?: string;
  /** Sent with every request, e.g. an API version header. */
  headers?: HeadersInit;
};

function describe(e: HttpError): string {
  const retry = e.retryAfterMs !== null ? `, retry after ${e.retryAfterMs} ms` : "";
  return `[${e.service}] ${e.method} ${e.path} failed (${e.statusCode ?? e.name}${retry}): ${e.message}${e.body ? ` | body: ${e.body}` : ""}`;
}

/** Retry-After is either delay-seconds or an HTTP date. */
function parseRetryAfter(value: string | null | undefined): number | null {
  if (!value?.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

/**
 * An HttpError as an exception, for callers that must throw: a "use cache"
 * function stores whatever it returns, so a failure has to be thrown to stay
 * out of the cache. Errors crossing that boundary keep only their message, so
 * the message carries the service, status, path and body as well.
 */
export class HttpRequestError extends Error {
  constructor(readonly error: HttpError) {
    super(describe(error));
    this.name = "HttpRequestError";
  }
}

const DESCRIBED = /^\[([\w-]+)\] [A-Z]+ \S+ failed \((\d{3}|[a-z_]+)(?:, retry after (\d+) ms)?\)/;

/**
 * Reads an HttpRequestError back, including one a cache boundary turned into a
 * plain Error. Null for any other error.
 */
export function readHttpError(
  err: unknown,
): { service: string; name: HttpErrorName; statusCode: number | null; retryAfterMs: number | null } | null {
  if (err instanceof HttpRequestError) {
    const { service, name, statusCode, retryAfterMs } = err.error;
    return { service, name, statusCode, retryAfterMs };
  }
  const match = err instanceof Error ? err.message.match(DESCRIBED) : null;
  if (!match) return null;
  const isStatus = /^\d+$/.test(match[2]);
  return {
    service: match[1],
    name: isStatus ? "http_error" : (match[2] as HttpErrorName),
    statusCode: isStatus ? Number(match[2]) : null,
    retryAfterMs: match[3] ? Number(match[3]) : null,
  };
}

/**
 * JSON over HTTP for one upstream service. Failures come back as values
 * (`{ data: null, error }`) rather than throws, and are always logged with
 * the service, path, status and response body. Headers and the query string
 * are never logged, since they can carry keys.
 *
 * Set MATCHDAY_DEBUG=true to also log every request with its timing.
 */
export class HttpRequestHelper {
  readonly service: string;
  private readonly baseUrl: string;
  private readonly headers: Headers;
  private readonly debug = isDebugEnabled();

  constructor({ service, baseUrl, apiKey, headers }: HttpRequestHelperOptions) {
    if (!service) throw new Error("service is required");
    if (!baseUrl) throw new Error("baseUrl is required");
    this.service = service;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.headers = new Headers(headers);
    if (!this.headers.has("accept")) this.headers.set("accept", "application/json");
    if (apiKey) this.headers.set("authorization", `Bearer ${apiKey}`);
  }

  async fetchRequest<T>(path: string, options: RequestOptions = {}): Promise<HttpResponse<T>> {
    const method = options.method ?? "GET";
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const fail = (
      name: HttpErrorName,
      message: string,
      { res, body = null, logPath = path }: { res?: Response; body?: string | null; logPath?: string } = {},
    ): HttpResponse<T> => {
      const error: HttpError = {
        service: this.service,
        name,
        message,
        method,
        path: logPath,
        statusCode: res?.status ?? null,
        body: body?.slice(0, MAX_ERROR_BODY) || null,
        retryAfterMs: parseRetryAfter(res?.headers.get("retry-after")),
      };
      // A caller's own abort isn't a failure worth logging.
      if (name !== "aborted") console.error(describe(error));
      return { data: null, error, status: res?.status ?? null, statusText: res?.statusText ?? null, headers: res?.headers ?? null };
    };

    if (hasDotSegment(path)) return fail("invalid_parameter", "Path parameters cannot be `.` or `..`.");

    const url = new URL(`${this.baseUrl}/${path.replace(/^\/+/, "")}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const logPath = url.pathname;

    const headers = new Headers(this.headers);
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    let body: string | undefined;
    if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      if (!headers.has("content-type")) headers.set("content-type", "application/json");
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const started = Date.now();

    let res: Response;
    let text: string;
    try {
      res = await fetch(url, { method, headers, body, signal, cache: options.cache });
      text = await res.text();
    } catch (err) {
      if (options.signal?.aborted) return fail("aborted", "The request was cancelled", { logPath });
      if (timeout.aborted) return fail("timeout", `No response after ${timeoutMs} ms`, { logPath });
      return fail("network_error", err instanceof Error ? err.message : String(err), { logPath });
    }

    if (this.debug) console.debug(`[${this.service}] ${method} ${logPath} ${res.status} in ${Date.now() - started} ms`);

    if (!res.ok) return fail("http_error", res.statusText || `HTTP ${res.status}`, { res, body: text, logPath });

    let data: T;
    try {
      data = (text ? JSON.parse(text) : null) as T;
    } catch {
      return fail("invalid_json", "The response wasn't valid JSON", { res, body: text, logPath });
    }
    return { data, error: null, status: res.status, statusText: res.statusText, headers: res.headers };
  }
}
