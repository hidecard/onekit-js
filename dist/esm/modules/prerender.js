import { renderToString } from './ssr.js';

function abortError(signal) {
    if (signal.reason !== undefined)
        return signal.reason;
    if (typeof DOMException === 'function')
        return new DOMException('The prerender operation was aborted', 'AbortError');
    return new Error('The prerender operation was aborted');
}
function normalizePath(path) {
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
        throw new TypeError(`Prerender paths must be absolute URL paths: ${String(path)}`);
    }
    const pathname = path.split(/[?#]/, 1)[0] || '/';
    if (pathname.split('/').some(segment => segment === '..' || segment === '.')) {
        throw new TypeError(`Prerender paths cannot contain traversal segments: ${path}`);
    }
    return path;
}
function isRenderResult(value) {
    return Boolean(value && typeof value === 'object' && 'html' in value && typeof value.html === 'string' && 'context' in value);
}
function normalizeRenderValue(value) {
    if (typeof value === 'string')
        return renderToString(value);
    if (isRenderResult(value))
        return value;
    return renderToString(value);
}
/**
 * Render a finite, application-selected set of concrete paths in deterministic order.
 * The utility is sequential by design so applications control request/cache isolation.
 */
async function prerenderRoutes(options) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const abort = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted)
        abort();
    else
        externalSignal?.addEventListener('abort', abort, { once: true });
    try {
        const sourcePaths = typeof options.paths === 'function' ? await options.paths() : options.paths;
        const paths = [...new Set(sourcePaths.map(normalizePath))].sort((left, right) => left.localeCompare(right));
        const pages = [];
        for (const path of paths) {
            if (controller.signal.aborted)
                throw abortError(controller.signal);
            const rendered = await options.render({ path, signal: controller.signal, manifest: options.manifest });
            if (controller.signal.aborted)
                throw abortError(controller.signal);
            const result = normalizeRenderValue(rendered);
            const page = { path, html: result.html, context: result.context };
            pages.push(page);
            await options.onPage?.(page);
        }
        return pages;
    }
    finally {
        externalSignal?.removeEventListener('abort', abort);
    }
}
/** Map a concrete route path to its conventional static HTML file path. */
function prerenderFilePath(path) {
    const pathname = normalizePath(path).split(/[?#]/, 1)[0] || '/';
    if (pathname === '/')
        return 'index.html';
    const trimmed = pathname.replace(/^\/+|\/+$/g, '');
    if (!trimmed)
        return 'index.html';
    return trimmed.endsWith('.html') ? trimmed : `${trimmed}/index.html`;
}
/**
 * Build an app-owned file map (relative file path -> HTML) from prerendered
 * pages. OneKit never writes files; the application decides where the map
 * goes (disk, object storage, deployment upload). Duplicate output files
 * throw instead of silently overwriting.
 */
function createPrerenderFileMap(pages) {
    const files = new Map();
    for (const page of pages) {
        const file = prerenderFilePath(page.path);
        if (files.has(file))
            throw new TypeError(`Duplicate prerender output file: ${file} (from ${page.path})`);
        files.set(file, page.html);
    }
    return files;
}
/** Convenience: prerenderRoutes + createPrerenderFileMap in one call. */
async function prerenderRoutesToFiles(options) {
    const pages = await prerenderRoutes(options);
    return { pages, files: createPrerenderFileMap(pages) };
}

export { createPrerenderFileMap, prerenderFilePath, prerenderRoutes, prerenderRoutesToFiles };
//# sourceMappingURL=prerender.js.map
