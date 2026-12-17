// HTTP/API Module
import { sanitizeURL } from '../core/security';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: { [key: string]: string };
  body?: any;
  timeout?: number;
  retries?: number;
  retryDelay?: number;
  onProgress?: (progress: number) => void;
  /**
   * Cancels the request: aborts the in-flight XHR, clears the timeout and
   * any pending retry backoff, and rejects with an `AbortError`. An
   * already-aborted signal rejects before any request is opened, and no
   * retry is attempted after an abort.
   */
  signal?: AbortSignal;
  /**
   * Opt-in: also retry non-idempotent methods (POST/PATCH). By default only
   * idempotent methods (GET/PUT/DELETE) are retried, and only for network
   * errors, timeouts, HTTP 429, and HTTP 5xx — other 4xx responses are
   * never retried.
   */
  retryNonIdempotent?: boolean;
}

interface ResponseData {
  status: number;
  statusText: string;
  headers: { [key: string]: string };
  data: any;
  url: string;
}

const defaultHeaders = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest'
};

const IDEMPOTENT_METHODS = new Set(['GET', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']);

/** Upper bound for a server-provided Retry-After delay. */
const MAX_RETRY_AFTER_MS = 60_000;

/**
 * Drop explicitly-undefined options so `{ timeout: undefined }` (common when
 * forwarding optional config) does not override the defaults below it.
 */
function stripUndefined<T extends object>(options: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) result[key] = value;
  }
  return result as Partial<T>;
}

function abortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted', 'AbortError') as unknown as Error;
  }
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

/** Bodies XHR can send natively; they must pass through untouched. */
function isPassThroughBody(body: unknown): boolean {
  if (body === null || body === undefined) return true;
  if (typeof body !== 'object') return true; // string/number/boolean: send as-is
  if (typeof ArrayBuffer !== 'undefined' && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) return true;
  const tag = Object.prototype.toString.call(body);
  return tag === '[object FormData]'
    || tag === '[object Blob]'
    || tag === '[object URLSearchParams]'
    || tag === '[object Document]';
}

function isJsonBody(body: unknown): boolean {
  return body !== null && typeof body === 'object' && !isPassThroughBody(body);
}

/**
 * Merge caller headers over the defaults (case-insensitively, caller wins)
 * instead of replacing them, so adding one custom header no longer drops
 * Content-Type. The default JSON Content-Type is only applied when the body
 * is actually JSON (or absent, preserving the historical default); for
 * FormData/Blob/etc. the browser must set its own Content-Type (multipart
 * boundary), unless the caller set one explicitly.
 */
function mergeHeaders(
  userHeaders: { [key: string]: string } | undefined,
  bodyIsJsonOrAbsent: boolean,
): { [key: string]: string } {
  const merged = new Map<string, [string, string]>();
  for (const [name, value] of Object.entries(defaultHeaders)) {
    if (name.toLowerCase() === 'content-type' && !bodyIsJsonOrAbsent) continue;
    merged.set(name.toLowerCase(), [name, value]);
  }
  for (const [name, value] of Object.entries(userHeaders ?? {})) {
    if (value === undefined) continue;
    merged.set(name.toLowerCase(), [name, value]);
  }
  return Object.fromEntries(merged.values());
}

/** Parse a Retry-After header (delta-seconds or HTTP-date) into milliseconds. */
function retryAfterMs(headers: { [key: string]: string }): number | undefined {
  const raw = headers['retry-after'];
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), MAX_RETRY_AFTER_MS);
  return undefined;
}

export function request(url: string, options: RequestOptions = {}): Promise<ResponseData> {
  return new Promise((resolve, reject) => {
    // Sanitize URL to prevent XSS
    const sanitizedUrl = sanitizeURL(url);
    if (!sanitizedUrl) {
      reject(new Error('Invalid URL'));
      return;
    }

    const config: RequestOptions = {
      method: 'GET',
      timeout: 30000,
      retries: 0,
      retryDelay: 1000,
      ...stripUndefined(options),
    };

    if (config.signal?.aborted) {
      reject(abortError(config.signal));
      return;
    }

    // Serialize a JSON body once, up front: a stringify failure (circular
    // structure, BigInt) rejects immediately instead of being retried, and
    // pass-through bodies (FormData, Blob, URLSearchParams, ArrayBuffer,
    // typed arrays, strings) reach XHR untouched rather than as "{}".
    const jsonBody = isJsonBody(config.body);
    let preparedBody: any;
    try {
      preparedBody = jsonBody ? JSON.stringify(config.body) : config.body;
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const headers = mergeHeaders(config.headers, jsonBody || config.body === null || config.body === undefined);
    const method = (config.method ?? 'GET').toUpperCase();
    const methodRetryable = IDEMPOTENT_METHODS.has(method) || config.retryNonIdempotent === true;

    let settled = false;
    let activeXhr: XMLHttpRequest | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let retryId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      if (retryId !== undefined) clearTimeout(retryId);
      timeoutId = undefined;
      retryId = undefined;
      config.signal?.removeEventListener('abort', onAbort);
    };

    const settleResolve = (response: ResponseData) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };

    const settleReject = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const onAbort = () => {
      if (settled) return;
      const xhr = activeXhr;
      // Settle first so abort-triggered XHR events cannot race the rejection,
      // and so no retry is scheduled after an abort.
      settleReject(abortError(config.signal));
      try { xhr?.abort(); } catch { /* already finished */ }
    };
    config.signal?.addEventListener('abort', onAbort, { once: true });

    const scheduleRetryOrReject = (
      error: Error,
      attempt: number,
      retryable: boolean,
      serverDelayMs?: number,
    ) => {
      if (settled) return;
      if (config.signal?.aborted) {
        settleReject(abortError(config.signal));
        return;
      }
      if (retryable && methodRetryable && attempt < (config.retries || 0)) {
        const delay = Math.max(config.retryDelay || 0, serverDelayMs ?? 0);
        retryId = setTimeout(() => {
          retryId = undefined;
          makeRequest(attempt + 1);
        }, delay);
      } else {
        settleReject(error);
      }
    };

    const makeRequest = (attempt: number = 0) => {
      if (settled) return;
      if (config.signal?.aborted) {
        settleReject(abortError(config.signal));
        return;
      }
      // A synchronous throw anywhere in an attempt (XHR construction, open,
      // setRequestHeader, send) must fail the attempt through the normal
      // retry/reject path. Previously a throw on a retry attempt escaped the
      // bare setTimeout callback uncaught and the promise never settled.
      let attemptDone = false;
      try {
        const xhr = new XMLHttpRequest();
        activeXhr = xhr;

        const fail = (error: Error, retryable: boolean, serverDelayMs?: number) => {
          if (attemptDone || settled) return;
          attemptDone = true;
          if (timeoutId !== undefined) clearTimeout(timeoutId);
          timeoutId = undefined;
          scheduleRetryOrReject(error, attempt, retryable, serverDelayMs);
        };

        // Set up timeout. Timeouts participate in the same retry policy as
        // network and HTTP failures, while the attemptDone guard prevents an
        // abort-triggered error event from settling the attempt twice.
        timeoutId = setTimeout(() => {
          timeoutId = undefined;
          const wasDone = attemptDone;
          fail(new Error('Request timeout'), true);
          if (!wasDone) {
            try { xhr.abort(); } catch { /* already finished */ }
          }
        }, config.timeout);

        xhr.open(method, sanitizedUrl);

        for (const header in headers) {
          xhr.setRequestHeader(header, headers[header]);
        }

        if (config.onProgress) {
          xhr.addEventListener('progress', (e) => {
            if (e.lengthComputable) {
              config.onProgress!(e.loaded / e.total);
            }
          });
        }

        xhr.onload = function() {
          if (attemptDone || settled) return;
          try {
            const response: ResponseData = {
              status: xhr.status,
              statusText: xhr.statusText,
              headers: parseHeaders(xhr.getAllResponseHeaders?.() ?? ''),
              data: null,
              url: xhr.responseURL
            };

            try {
              if (xhr.responseText) {
                response.data = JSON.parse(xhr.responseText);
              }
            } catch (e) {
              // If not JSON, return as text
              response.data = xhr.responseText;
            }

            if (xhr.status >= 200 && xhr.status < 300) {
              attemptDone = true;
              settleResolve(response);
            } else {
              const error = new Error(`HTTP ${xhr.status}: ${xhr.statusText}`);
              (error as any).response = response;
              const retryable = xhr.status === 429 || xhr.status >= 500;
              fail(error, retryable, retryable ? retryAfterMs(response.headers) : undefined);
            }
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)), true);
          }
        };

        xhr.onerror = function() {
          fail(new Error('Network error'), true);
        };

        xhr.onabort = function() {
          // External aborts settle through the signal listener and timeouts
          // mark the attempt done before aborting, so this only fires for
          // aborts originating elsewhere; never retry them.
          if (attemptDone || settled) return;
          attemptDone = true;
          if (timeoutId !== undefined) clearTimeout(timeoutId);
          timeoutId = undefined;
          settleReject(abortError(config.signal));
        };

        xhr.send(preparedBody);
      } catch (error) {
        if (attemptDone || settled) return;
        attemptDone = true;
        if (timeoutId !== undefined) clearTimeout(timeoutId);
        timeoutId = undefined;
        scheduleRetryOrReject(
          error instanceof Error ? error : new Error(String(error)),
          attempt,
          true,
        );
      }
    };

    makeRequest();
  });
}

export function get(url: string, options: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<ResponseData> {
  return request(url, { ...options, method: 'GET' });
}

export function post(url: string, data?: any, options: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<ResponseData> {
  return request(url, { ...options, method: 'POST', body: data });
}

export function put(url: string, data?: any, options: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<ResponseData> {
  return request(url, { ...options, method: 'PUT', body: data });
}

export function del(url: string, options: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<ResponseData> {
  return request(url, { ...options, method: 'DELETE' });
}

export function patch(url: string, data?: any, options: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<ResponseData> {
  return request(url, { ...options, method: 'PATCH', body: data });
}

function parseHeaders(headerString: string): { [key: string]: string } {
  const headers: { [key: string]: string } = {};
  const lines = headerString.split('\n');

  for (const line of lines) {
    const index = line.indexOf(':');
    if (index > 0) {
      const name = line.slice(0, index).trim().toLowerCase();
      const value = line.slice(index + 1).trim();
      headers[name] = value;
    }
  }

  return headers;
}

// RESTful API helper
export class API {
  private baseURL: string;
  private defaultOptions: RequestOptions;

  constructor(baseURL: string, defaultOptions: RequestOptions = {}) {
    this.baseURL = baseURL.replace(/\/$/, ''); // Remove trailing slash
    this.defaultOptions = defaultOptions;
  }

  private buildURL(endpoint: string): string {
    return `${this.baseURL}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
  }

  private mergeOptions(options: RequestOptions): RequestOptions {
    // Explicitly-undefined per-call options must not erase instance defaults,
    // and per-call headers merge over instance headers instead of replacing.
    const merged: RequestOptions = { ...stripUndefined(this.defaultOptions), ...stripUndefined(options) };
    if (this.defaultOptions.headers || options.headers) {
      merged.headers = { ...this.defaultOptions.headers, ...options.headers };
    }
    return merged;
  }

  get(endpoint: string, options: RequestOptions = {}): Promise<ResponseData> {
    return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'GET' });
  }

  post(endpoint: string, data?: any, options: RequestOptions = {}): Promise<ResponseData> {
    return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'POST', body: data });
  }

  put(endpoint: string, data?: any, options: RequestOptions = {}): Promise<ResponseData> {
    return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'PUT', body: data });
  }

  delete(endpoint: string, options: RequestOptions = {}): Promise<ResponseData> {
    return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'DELETE' });
  }

  patch(endpoint: string, data?: any, options: RequestOptions = {}): Promise<ResponseData> {
    return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'PATCH', body: data });
  }
}
