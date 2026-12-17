import { StreamingRenderer, type SSRContext, type StreamingRenderOptions } from './ssr.cjs';
import type { ISRPageResult, ISRRevalidationEvent } from './isr.cjs';
/**
 * Vendor-neutral deployment helpers (Experimental, additive).
 * They do not own hosting, secrets, storage, or provider clients:
 * applications supply URLs, manifests, secrets, and response policy.
 */
export type SitemapChangeFrequency = 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
export interface SitemapEntry {
    /** Absolute URL, or a path resolved against `baseUrl`. */
    url: string;
    lastModified?: Date | string | number;
    changeFrequency?: SitemapChangeFrequency;
    /** 0.0 - 1.0 */
    priority?: number;
}
export interface SitemapOptions {
    /** Required when entries use paths; must be an absolute http(s) URL. */
    baseUrl?: string;
    /** Sitemap protocol limit is 50,000 URLs per file. */
    maxEntries?: number;
}
/** Generate a sitemap.xml document. Duplicate URLs keep the first entry. */
export declare function generateSitemapXml(entries: readonly SitemapEntry[], options?: SitemapOptions): string;
/** Generate a sitemap index referencing split sitemap files. */
export declare function generateSitemapIndexXml(sitemaps: readonly {
    url: string;
    lastModified?: Date | string | number;
}[], options?: SitemapOptions): string;
/** Logical asset path -> deployed (usually hashed) asset path. */
export type AssetManifest = Readonly<Record<string, string>>;
/**
 * Rewrite exact quoted asset references in HTML using a build manifest.
 * Only `src=`/`href=` attribute values equal to a manifest key are replaced;
 * substrings and text content are never touched.
 */
export declare function rewriteAssetManifest(html: string, manifest: AssetManifest): string;
export interface CacheControlOptions {
    public?: boolean;
    private?: boolean;
    maxAge?: number;
    sMaxAge?: number;
    staleWhileRevalidate?: number;
    staleIfError?: number;
    noStore?: boolean;
    noCache?: boolean;
    immutable?: boolean;
    mustRevalidate?: boolean;
}
/** Build a Cache-Control header value from explicit directives. */
export declare function cacheControlHeader(options?: CacheControlOptions): string;
export interface ISRResponseHeaderOptions {
    /** CDN/shared-cache freshness in seconds; defaults to the page revalidate window. */
    sMaxAge?: number;
    staleWhileRevalidate?: number;
    /** Override "now" for deterministic tests. */
    now?: number;
}
/** Response headers for an ISR page result: Cache-Control, Age, cache status. */
export declare function createISRResponseHeaders(result: Pick<ISRPageResult, 'status' | 'generatedAt' | 'revalidate'>, options?: ISRResponseHeaderOptions): Record<string, string>;
/** Return a copy of `response` with `headers` applied (existing values replaced). */
export declare function applyResponseHeaders(response: Response, headers: Record<string, string>): Response;
export interface ISROObservabilitySnapshot {
    hits: number;
    misses: number;
    stale: number;
    revalidationStarts: number;
    revalidationSuccesses: number;
    revalidationFailures: number;
    lockUnavailable: number;
    lastEventAt: number | null;
}
export interface ISROObservabilityCollector {
    /** Pass directly as ISRRendererOptions.onEvent. Never throws into rendering. */
    onEvent: (event: ISRRevalidationEvent) => void;
    snapshot: () => ISROObservabilitySnapshot;
    reset: () => void;
}
/** In-memory ISR event counters an application can export to its own metrics system. */
export declare function createISRObservabilityCollector(forward?: (event: ISRRevalidationEvent) => void): ISROObservabilityCollector;
/**
 * Sign a webhook payload. With `timestamp` (unix seconds) the signed content
 * is `${timestamp}.${payload}`, which lets verifiers reject replays.
 * Returns `sha256=<hex>`.
 */
export declare function signWebhookPayload(secret: string, payload: string, timestamp?: number): Promise<string>;
export interface VerifyWebhookOptions {
    secret: string;
    /** Raw request body, exactly as received. */
    payload: string;
    /** `sha256=<hex>` or bare hex signature header value. */
    signature: string;
    /** Unix-seconds timestamp header value, when the sender signed one. */
    timestamp?: number;
    /** Reject timestamps older/newer than this. Defaults to 300s when timestamp is given. */
    toleranceSeconds?: number;
    /** Override "now" (unix seconds) for deterministic tests. */
    nowSeconds?: number;
}
/** Verify an HMAC-SHA256 webhook signature in constant time. Never throws on bad input. */
export declare function verifyWebhookSignature(options: VerifyWebhookOptions): Promise<boolean>;
export interface StreamedRouteResponseOptions extends StreamingRenderOptions {
    context?: SSRContext;
    status?: number;
    headers?: Record<string, string>;
}
/**
 * Stream a route's VNode as an HTML Fetch Response. This wires the existing
 * StreamingRenderer to a Response; route data loading stays application-owned
 * (the route-data lifecycle RFC is deferred and not implemented here).
 */
export declare function createStreamedRouteResponse(vnode: Parameters<StreamingRenderer['renderToStream']>[0], options?: StreamedRouteResponseOptions): Promise<Response>;
