/**
 * @jest-environment node
 */
import { webcrypto } from 'node:crypto';
import { TransformStream } from 'node:stream/web';
import {
  applyResponseHeaders,
  cacheControlHeader,
  createISRObservabilityCollector,
  createISRResponseHeaders,
  createStreamedRouteResponse,
  generateSitemapIndexXml,
  generateSitemapXml,
  h,
  rewriteAssetManifest,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../src/index';

(globalThis as typeof globalThis & { TransformStream?: typeof TransformStream }).TransformStream = TransformStream;
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

describe('deployment helpers (todo 628/655/665 additive gaps)', () => {
  test('sitemap resolves paths, escapes, dedupes, validates', () => {
    const xml = generateSitemapXml([
      { url: '/docs/start?a=1&b=2', lastModified: '2026-12-17', changeFrequency: 'weekly', priority: 0.8 },
      { url: '/docs/start?a=1&b=2' },
      { url: 'https://example.com/about#team' },
    ], { baseUrl: 'https://example.com' });
    expect(xml).toContain('<loc>https://example.com/docs/start?a=1&amp;b=2</loc>');
    expect(xml).toContain('<lastmod>2026-12-17T00:00:00.000Z</lastmod>');
    expect(xml).toContain('<priority>0.8</priority>');
    expect(xml.match(/<url>/g)).toHaveLength(2);
    expect(xml).not.toContain('#team');
    expect(() => generateSitemapXml([{ url: '/x' }])).toThrow(TypeError);
    expect(() => generateSitemapXml([{ url: 'javascript:alert(1)' }])).toThrow(TypeError);
    expect(() => generateSitemapXml([{ url: 'https://e.com', priority: 2 }])).toThrow(TypeError);
    expect(() => generateSitemapXml([{ url: 'https://e.com/a' }, { url: 'https://e.com/b' }], { maxEntries: 1 })).toThrow(RangeError);
    const index = generateSitemapIndexXml([{ url: '/sitemap-1.xml' }], { baseUrl: 'https://example.com' });
    expect(index).toContain('<sitemapindex');
    expect(index).toContain('https://example.com/sitemap-1.xml');
  });

  test('asset manifest rewrites exact quoted src/href only', () => {
    const html = '<script src="/app.js"></script><link href=\'/style.css\'><p>/app.js</p><img src="/app.js.map">';
    const out = rewriteAssetManifest(html, { '/app.js': '/app.abc123.js', '/style.css': '/style.def456.css' });
    expect(out).toContain('src="/app.abc123.js"');
    expect(out).toContain("href='/style.def456.css'");
    expect(out).toContain('<p>/app.js</p>');
    expect(out).toContain('src="/app.js.map"');
    expect(rewriteAssetManifest(html, {})).toBe(html);
  });

  test('cache-control and ISR response headers', () => {
    expect(cacheControlHeader({ public: true, maxAge: 0, sMaxAge: 60, staleWhileRevalidate: 300 }))
      .toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=300');
    expect(cacheControlHeader({ noStore: true })).toBe('no-store');
    expect(() => cacheControlHeader({ public: true, private: true })).toThrow(TypeError);
    expect(() => cacheControlHeader({ noStore: true, maxAge: 1 })).toThrow(TypeError);
    const headers = createISRResponseHeaders(
      { status: 'stale', generatedAt: 1_000_000, revalidate: 60_000 },
      { now: 1_045_000 },
    );
    expect(headers['x-onekit-cache']).toBe('STALE');
    expect(headers.age).toBe('45');
    expect(headers['cache-control']).toContain('s-maxage=60');
    const response = applyResponseHeaders(new Response('ok', { headers: { 'x-a': '1' } }), headers);
    expect(response.headers.get('x-onekit-cache')).toBe('STALE');
    expect(response.headers.get('x-a')).toBe('1');
  });

  test('ISR observability collector counts and isolates exporter failures', () => {
    const collector = createISRObservabilityCollector(() => { throw new Error('exporter down'); });
    collector.onEvent({ type: 'hit', path: '/', tags: [] });
    collector.onEvent({ type: 'stale', path: '/', tags: [] });
    collector.onEvent({ type: 'revalidation-failure', path: '/', error: new Error('x') });
    const snap = collector.snapshot();
    expect(snap.hits).toBe(1);
    expect(snap.stale).toBe(1);
    expect(snap.revalidationFailures).toBe(1);
    collector.reset();
    expect(collector.snapshot().hits).toBe(0);
  });

  test('webhook HMAC sign/verify with replay window', async () => {
    const secret = 'test-secret';
    const payload = '{"path":"/docs"}';
    const timestamp = 1_800_000_000;
    const signature = await signWebhookPayload(secret, payload, timestamp);
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
    await expect(verifyWebhookSignature({ secret, payload, signature, timestamp, nowSeconds: timestamp + 10 })).resolves.toBe(true);
    await expect(verifyWebhookSignature({ secret, payload, signature, timestamp, nowSeconds: timestamp + 10_000 })).resolves.toBe(false);
    await expect(verifyWebhookSignature({ secret, payload: '{"path":"/evil"}', signature, timestamp, nowSeconds: timestamp })).resolves.toBe(false);
    await expect(verifyWebhookSignature({ secret, payload, signature: 'sha256=zz' })).resolves.toBe(false);
    const bare = await signWebhookPayload(secret, payload);
    await expect(verifyWebhookSignature({ secret, payload, signature: bare.slice(7) })).resolves.toBe(true);
  });

  test('streamed route response streams HTML with headers', async () => {
    const response = await createStreamedRouteResponse(h('main', null, h('h1', null, 'Hello')), {
      headers: { 'cache-control': 'no-store' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.text()).resolves.toContain('<h1>Hello</h1>');
  });
});
