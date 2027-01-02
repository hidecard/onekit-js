import { StreamingRenderer } from './ssr.js';

const CHANGE_FREQUENCIES = new Set(['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']);
function escapeXml(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function resolveSitemapUrl(url, baseUrl) {
    if (typeof url !== 'string' || !url)
        throw new TypeError('Sitemap entry url must be a non-empty string');
    let resolved;
    try {
        resolved = baseUrl ? new URL(url, baseUrl) : new URL(url);
    }
    catch {
        throw new TypeError(`Sitemap entry url is not a valid absolute URL (baseUrl required for paths): ${url}`);
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        throw new TypeError(`Sitemap entry url must be http(s): ${url}`);
    }
    resolved.hash = '';
    return resolved.toString();
}
function formatLastModified(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime()))
        throw new TypeError(`Invalid sitemap lastModified: ${String(value)}`);
    return date.toISOString();
}
/** Generate a sitemap.xml document. Duplicate URLs keep the first entry. */
function generateSitemapXml(entries, options = {}) {
    const maxEntries = options.maxEntries ?? 50_000;
    if (!Number.isInteger(maxEntries) || maxEntries < 1)
        throw new TypeError('maxEntries must be a positive integer');
    const seen = new Set();
    const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
    for (const entry of entries) {
        const url = resolveSitemapUrl(entry.url, options.baseUrl);
        if (seen.has(url))
            continue;
        seen.add(url);
        if (seen.size > maxEntries)
            throw new RangeError(`Sitemap exceeds ${maxEntries} entries; split it and use generateSitemapIndexXml`);
        if (entry.changeFrequency !== undefined && !CHANGE_FREQUENCIES.has(entry.changeFrequency)) {
            throw new TypeError(`Invalid sitemap changeFrequency: ${String(entry.changeFrequency)}`);
        }
        if (entry.priority !== undefined && (!Number.isFinite(entry.priority) || entry.priority < 0 || entry.priority > 1)) {
            throw new TypeError(`Sitemap priority must be between 0 and 1: ${String(entry.priority)}`);
        }
        lines.push('  <url>', `    <loc>${escapeXml(url)}</loc>`);
        if (entry.lastModified !== undefined)
            lines.push(`    <lastmod>${formatLastModified(entry.lastModified)}</lastmod>`);
        if (entry.changeFrequency)
            lines.push(`    <changefreq>${entry.changeFrequency}</changefreq>`);
        if (entry.priority !== undefined)
            lines.push(`    <priority>${entry.priority.toFixed(1)}</priority>`);
        lines.push('  </url>');
    }
    lines.push('</urlset>', '');
    return lines.join('\n');
}
/** Generate a sitemap index referencing split sitemap files. */
function generateSitemapIndexXml(sitemaps, options = {}) {
    const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
    const seen = new Set();
    for (const sitemap of sitemaps) {
        const url = resolveSitemapUrl(sitemap.url, options.baseUrl);
        if (seen.has(url))
            continue;
        seen.add(url);
        lines.push('  <sitemap>', `    <loc>${escapeXml(url)}</loc>`);
        if (sitemap.lastModified !== undefined)
            lines.push(`    <lastmod>${formatLastModified(sitemap.lastModified)}</lastmod>`);
        lines.push('  </sitemap>');
    }
    lines.push('</sitemapindex>', '');
    return lines.join('\n');
}
/**
 * Rewrite exact quoted asset references in HTML using a build manifest.
 * Only `src=`/`href=` attribute values equal to a manifest key are replaced;
 * substrings and text content are never touched.
 */
function rewriteAssetManifest(html, manifest) {
    if (typeof html !== 'string')
        throw new TypeError('html must be a string');
    const entries = Object.entries(manifest)
        .filter(([from, to]) => from && typeof to === 'string' && to && from !== to)
        .sort((a, b) => b[0].length - a[0].length);
    if (!entries.length)
        return html;
    const lookup = new Map(entries);
    return html.replace(/\b(src|href)(\s*=\s*)(["'])([^"']*)\3/gi, (match, attr, eq, quote, value) => {
        const replacement = lookup.get(value);
        return replacement === undefined ? match : `${attr}${eq}${quote}${replacement}${quote}`;
    });
}
function secondsDirective(name, value) {
    if (value === undefined)
        return null;
    if (!Number.isFinite(value) || value < 0)
        throw new TypeError(`${name} must be a non-negative number of seconds`);
    return `${name}=${Math.floor(value)}`;
}
/** Build a Cache-Control header value from explicit directives. */
function cacheControlHeader(options = {}) {
    if (options.public && options.private)
        throw new TypeError('Cache-Control cannot be both public and private');
    if (options.noStore && (options.maxAge !== undefined || options.sMaxAge !== undefined)) {
        throw new TypeError('no-store cannot be combined with max-age/s-maxage');
    }
    const parts = [];
    if (options.noStore)
        parts.push('no-store');
    if (options.noCache)
        parts.push('no-cache');
    if (options.public)
        parts.push('public');
    if (options.private)
        parts.push('private');
    for (const part of [
        secondsDirective('max-age', options.maxAge),
        secondsDirective('s-maxage', options.sMaxAge),
        secondsDirective('stale-while-revalidate', options.staleWhileRevalidate),
        secondsDirective('stale-if-error', options.staleIfError),
    ])
        if (part)
            parts.push(part);
    if (options.immutable)
        parts.push('immutable');
    if (options.mustRevalidate)
        parts.push('must-revalidate');
    return parts.join(', ');
}
/** Response headers for an ISR page result: Cache-Control, Age, cache status. */
function createISRResponseHeaders(result, options = {}) {
    const now = options.now ?? Date.now();
    const age = Math.max(0, Math.floor((now - result.generatedAt) / 1000));
    const sMaxAge = options.sMaxAge ?? Math.max(0, Math.floor(result.revalidate / 1000));
    return {
        'cache-control': cacheControlHeader({
            public: true,
            // Fresh hits may be reused for the revalidate window; stale/miss
            // responses must revalidate with the origin/CDN before reuse.
            maxAge: result.status === 'hit' ? sMaxAge : 0,
            sMaxAge,
            staleWhileRevalidate: result.status === 'miss' ? undefined : (options.staleWhileRevalidate ?? sMaxAge),
            mustRevalidate: result.status === 'miss',
        }),
        age: String(age),
        'x-onekit-cache': result.status.toUpperCase(),
    };
}
/** Return a copy of `response` with `headers` applied (existing values replaced). */
function applyResponseHeaders(response, headers) {
    const next = new Headers(response.headers);
    for (const [name, value] of Object.entries(headers))
        next.set(name, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: next });
}
/** In-memory ISR event counters an application can export to its own metrics system. */
function createISRObservabilityCollector(forward) {
    const counts = {
        hits: 0, misses: 0, stale: 0, revalidationStarts: 0,
        revalidationSuccesses: 0, revalidationFailures: 0, lockUnavailable: 0, lastEventAt: null,
    };
    return {
        onEvent(event) {
            counts.lastEventAt = Date.now();
            switch (event.type) {
                case 'hit':
                    counts.hits += 1;
                    break;
                case 'miss':
                    counts.misses += 1;
                    break;
                case 'stale':
                    counts.stale += 1;
                    break;
                case 'revalidation-start':
                    counts.revalidationStarts += 1;
                    break;
                case 'revalidation-success':
                    counts.revalidationSuccesses += 1;
                    break;
                case 'revalidation-failure':
                    counts.revalidationFailures += 1;
                    break;
                case 'lock-unavailable':
                    counts.lockUnavailable += 1;
                    break;
            }
            try {
                forward?.(event);
            }
            catch { /* exporter failures must not break rendering */ }
        },
        snapshot: () => ({ ...counts }),
        reset() {
            counts.hits = counts.misses = counts.stale = counts.revalidationStarts = 0;
            counts.revalidationSuccesses = counts.revalidationFailures = counts.lockUnavailable = 0;
            counts.lastEventAt = null;
        },
    };
}
function subtleCrypto() {
    const crypto = globalThis.crypto;
    if (!crypto?.subtle)
        throw new Error('Web Crypto (globalThis.crypto.subtle) is required for webhook signatures');
    return crypto.subtle;
}
function toHex(bytes) {
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function hmacHex(secret, payload) {
    if (!secret)
        throw new TypeError('webhook secret must be a non-empty string');
    const encoder = new TextEncoder();
    const key = await subtleCrypto().importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return toHex(await subtleCrypto().sign('HMAC', key, encoder.encode(payload)));
}
/**
 * Sign a webhook payload. With `timestamp` (unix seconds) the signed content
 * is `${timestamp}.${payload}`, which lets verifiers reject replays.
 * Returns `sha256=<hex>`.
 */
async function signWebhookPayload(secret, payload, timestamp) {
    const content = timestamp === undefined ? payload : `${timestamp}.${payload}`;
    return `sha256=${await hmacHex(secret, content)}`;
}
function timingSafeEqualHex(a, b) {
    if (a.length !== b.length)
        return false;
    let diff = 0;
    for (let i = 0; i < a.length; i += 1)
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}
/** Verify an HMAC-SHA256 webhook signature in constant time. Never throws on bad input. */
async function verifyWebhookSignature(options) {
    try {
        if (!options.secret || typeof options.payload !== 'string' || typeof options.signature !== 'string')
            return false;
        if (options.timestamp !== undefined) {
            if (!Number.isFinite(options.timestamp))
                return false;
            const tolerance = options.toleranceSeconds ?? 300;
            const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
            if (Math.abs(now - options.timestamp) > tolerance)
                return false;
        }
        const provided = options.signature.trim().toLowerCase().replace(/^sha256=/, '');
        if (!/^[0-9a-f]{64}$/.test(provided))
            return false;
        const expected = (await signWebhookPayload(options.secret, options.payload, options.timestamp)).slice('sha256='.length);
        return timingSafeEqualHex(provided, expected);
    }
    catch {
        return false;
    }
}
/**
 * Stream a route's VNode as an HTML Fetch Response. This wires the existing
 * StreamingRenderer to a Response; route data loading stays application-owned
 * (the route-data lifecycle RFC is deferred and not implemented here).
 */
async function createStreamedRouteResponse(vnode, options = {}) {
    const { context, status = 200, headers, ...streamOptions } = options;
    const stream = await new StreamingRenderer(context).renderToStream(vnode, streamOptions);
    const encoder = new TextEncoder();
    const body = stream.pipeThrough(new TransformStream({
        transform(chunk, controller) { controller.enqueue(encoder.encode(chunk)); },
    }));
    const responseHeaders = new Headers({
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
    });
    for (const [name, value] of Object.entries(headers ?? {}))
        responseHeaders.set(name, value);
    return new Response(body, { status, headers: responseHeaders });
}

export { applyResponseHeaders, cacheControlHeader, createISRObservabilityCollector, createISRResponseHeaders, createStreamedRouteResponse, generateSitemapIndexXml, generateSitemapXml, rewriteAssetManifest, signWebhookPayload, verifyWebhookSignature };
//# sourceMappingURL=deployment.js.map
