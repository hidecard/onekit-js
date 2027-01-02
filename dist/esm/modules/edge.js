import { serverErrorResponse } from './server.js';

class EdgeRuntimeError extends Error {
    missing;
    constructor(missing) {
        super(`Edge runtime is missing required capabilities: ${missing.join(', ')}`);
        this.name = 'EdgeRuntimeError';
        this.missing = missing;
    }
}
function detectEdgeRuntime(runtime = globalThis) {
    return {
        fetch: typeof runtime.fetch === 'function',
        request: typeof runtime.Request === 'function',
        response: typeof runtime.Response === 'function',
        headers: typeof runtime.Headers === 'function',
        webStreams: typeof runtime.ReadableStream === 'function' && typeof runtime.TransformStream === 'function',
        abortController: typeof runtime.AbortController === 'function',
        textEncoder: typeof runtime.TextEncoder === 'function',
        webCrypto: Boolean(runtime.crypto && typeof runtime.crypto.subtle?.digest === 'function'),
        waitUntil: false,
    };
}
function assertEdgeRuntime(options = {}) {
    const runtime = options.runtime ?? globalThis;
    const capabilities = detectEdgeRuntime(runtime);
    const missing = [];
    if (!capabilities.fetch)
        missing.push('fetch');
    if (!capabilities.request)
        missing.push('Request');
    if (!capabilities.response)
        missing.push('Response');
    if (!capabilities.headers)
        missing.push('Headers');
    if (options.requireStreaming && !capabilities.webStreams)
        missing.push('Web Streams');
    if (options.requireWebCrypto && !capabilities.webCrypto)
        missing.push('Web Crypto SubtleCrypto');
    if (missing.length)
        throw new EdgeRuntimeError(missing);
    return capabilities;
}
/**
 * Wrap a Fetch-compatible ServerApp for Workers/Deno/Vercel-style deployments.
 * This module contains no Node imports and never buffers a Response body.
 */
function createEdgeHandler(app, options = {}) {
    const capabilities = assertEdgeRuntime(options);
    return {
        capabilities,
        async fetch(request, context = {}) {
            try {
                const response = await app.handle(request);
                return response;
            }
            catch (error) {
                if (options.onError)
                    return options.onError(error, request);
                return serverErrorResponse(error);
            }
        },
        schedule(promise, context = {}) {
            createEdgeRequestContext(context).waitUntil(promise);
        },
    };
}
function createEdgeRequestContext(context = {}) {
    return {
        env: context.env,
        executionContext: context.executionContext,
        waitUntil(promise) {
            const safePromise = Promise.resolve(promise);
            // Observe rejections ourselves so a background task can never become
            // an unhandled rejection if the platform hook ignores the promise;
            // the platform still receives the original promise and its outcome.
            void safePromise.catch(() => undefined);
            try {
                context.executionContext?.waitUntil?.(safePromise);
            }
            catch {
                // A platform hook rejecting registration must not break the
                // request path that scheduled non-critical background work.
            }
        },
    };
}

export { EdgeRuntimeError, assertEdgeRuntime, createEdgeHandler, createEdgeRequestContext, detectEdgeRuntime };
//# sourceMappingURL=edge.js.map
