/**
 * Preserve a route literal so TypeScript can retain its path type in generated
 * route tables while keeping the runtime representation compatible with Route.
 */
function defineRoute(path, route = {}) {
    return { ...route, path };
}
/** Define a parent route whose component is composed around its child matches. */
function defineLayoutRoute(path, layout, children, route = {}) {
    return { ...route, path, layout, children: [...children] };
}
/** Convert a file-system-like module key into a router path. */
function fileRouteKind(filePath) {
    const name = filePath.replace(/\\/g, '/').split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
    if (name === 'middleware' || name === '_middleware')
        return 'middleware';
    if (name === 'layout' || name === '_layout')
        return 'layout';
    return 'route';
}
function routeManifestEntry(filePath, options) {
    const kind = fileRouteKind(filePath);
    const conventionPath = kind === 'route' ? filePath : filePath.replace(/[\\/]([^\\/]+)$/, '');
    const path = filePathToRoutePath(conventionPath, options.root ?? '');
    const relative = path.replace(/^\//, '');
    const segments = relative.split('/').filter(Boolean);
    const dynamicSegments = segments.filter(segment => segment.startsWith(':') || segment === '*' || segment === '*?');
    const entry = {
        path,
        file: filePath,
        kind,
        ...(segments.length > 1 ? { parentPath: `/${segments.slice(0, -1).join('/')}` } : {}),
        ...(dynamicSegments.length ? { dynamic: true } : {}),
        ...(dynamicSegments.some(segment => segment === '*' || segment === '*?') ? { catchAll: true } : {}),
        ...(dynamicSegments.some(segment => segment === '*?') ? { optional: true } : {}),
    };
    return entry;
}
/** Find page files that normalize to the same or an ambiguous URL pattern. */
function findFileRouteConflicts(manifest) {
    const entriesByPattern = new Map();
    const canonicalPath = (path) => path
        .replace(/:[^/]+/g, ':param')
        .replace(/\*\?/g, '*?')
        .replace(/\*/g, '*');
    for (const entry of manifest.routes) {
        const entries = entriesByPattern.get(canonicalPath(entry.path)) ?? [];
        entries.push(entry);
        entriesByPattern.set(canonicalPath(entry.path), entries);
    }
    return [...entriesByPattern.values()]
        .filter(entries => entries.length > 1)
        .map(entries => ({
        path: entries[0].path,
        files: entries.map(entry => entry.file).sort(),
    }))
        .sort((left, right) => left.path.localeCompare(right.path));
}
/** Return explicit directory-scoped layout/middleware metadata without composing it. */
function createFileRouteAssociations(manifest) {
    const containing = (entry, kind) => manifest[kind]
        .filter(candidate => candidate.path === '/' || candidate.path === entry.path || entry.path === '/' || entry.path.startsWith(`${candidate.path}/`))
        .sort((left, right) => left.path.localeCompare(right.path) || left.file.localeCompare(right.file))
        .map(candidate => candidate.file);
    return manifest.routes.map(entry => ({
        path: entry.path,
        layouts: containing(entry, 'layouts'),
        middleware: containing(entry, 'middleware'),
    }));
}
function infrastructureValue(module) {
    if (!module || typeof module !== 'object')
        return module;
    const value = module;
    return value.default ?? value.layout ?? value.middleware ?? module;
}
/**
 * Resolve file-route infrastructure explicitly for application-owned composition.
 * This helper does not mutate routes or inject middleware into Router navigation.
 */
function composeFileRouteInfrastructure(modules, options = {}) {
    const manifest = createFileRouteManifest(Object.keys(modules), { ...options, includeInfrastructure: true });
    const routeModules = Object.fromEntries(manifest.routes.map(entry => [entry.file, modules[entry.file]]));
    const routes = createFileRoutes(routeModules, options);
    const associations = createFileRouteAssociations(manifest);
    const routesByPath = new Map(routes.map(route => [route.path, route]));
    const modulesByFile = new Map(Object.entries(modules));
    const composed = [];
    for (const association of associations) {
        const route = routesByPath.get(association.path);
        if (!route)
            continue;
        composed.push({
            path: association.path,
            route,
            layouts: association.layouts.map(file => infrastructureValue(modulesByFile.get(file))),
            middleware: association.middleware.map(file => infrastructureValue(modulesByFile.get(file))),
            association,
        });
    }
    return composed;
}
function createFileRouteManifest(filePaths, options = {}) {
    const entries = filePaths
        .filter(filePath => options.includePrivate || !filePath.split(/[\\/]/).some(segment => segment.startsWith('_') && !/^_?(?:layout|middleware)(?:\.[^.]+)?$/.test(segment)))
        .map(filePath => routeManifestEntry(filePath, options))
        .filter(entry => options.includeInfrastructure || entry.kind === 'route')
        .sort((left, right) => left.path.localeCompare(right.path) || left.kind.localeCompare(right.kind) || left.file.localeCompare(right.file));
    return {
        version: 1,
        root: options.root ?? '',
        routes: entries.filter(entry => entry.kind === 'route'),
        layouts: entries.filter(entry => entry.kind === 'layout'),
        middleware: entries.filter(entry => entry.kind === 'middleware'),
    };
}
function filePathToRoutePath(filePath, root = '') {
    let value = filePath.replace(/\\/g, '/');
    if (root) {
        const normalizedRoot = root.replace(/\\/g, '/').replace(/\/$/, '');
        if (value === normalizedRoot)
            value = '';
        else if (value.startsWith(`${normalizedRoot}/`))
            value = value.slice(normalizedRoot.length + 1);
    }
    value = value.replace(/^\.\//, '').replace(/\.(?:[cm]?[jt]sx?|vue|svelte)$/i, '');
    const segments = value.split('/').filter(Boolean);
    const routeSegments = [];
    for (const segment of segments) {
        if (/^(?:index|page)$/.test(segment))
            continue;
        if (segment === '_layout' || segment === 'layout' || /^\(.+\)$/.test(segment))
            continue;
        if (/^\[\[\.\.\.(.+)\]\]$/.test(segment)) {
            routeSegments.push('*?');
            continue;
        }
        if (/^\[\.\.\.(.+)\]$/.test(segment)) {
            routeSegments.push('*');
            continue;
        }
        const dynamic = segment.match(/^\[(.+)\]$/);
        routeSegments.push(dynamic ? `:${dynamic[1]}` : segment);
    }
    return routeSegments.length ? `/${routeSegments.join('/')}` : '/';
}
function isRoute(value) {
    return typeof value === 'object' && value !== null && 'path' in value && typeof value.path === 'string';
}
/**
 * Convert an import.meta.glob-style module map into ordinary OneKit routes.
 * The function is runtime-only and works in browser bundles because it does
 * not access fs; callers provide the module map generated by their bundler.
 */
function createFileRoutes(modules, options = {}) {
    const root = options.root ?? '';
    return Object.entries(modules)
        .filter(([filePath]) => options.includePrivate || !filePath.split('/').some(segment => segment.startsWith('_')))
        .map(([filePath, module]) => {
        if (isRoute(module))
            return module;
        const route = module.route ?? {};
        const component = module.default ?? route.component;
        return {
            ...route,
            path: route.path ?? filePathToRoutePath(filePath, root),
            ...(component !== undefined ? { component } : {}),
        };
    })
        .sort((left, right) => left.path.localeCompare(right.path));
}
function routeHref(path, params = {}) {
    let result = path.replace(/\/:([A-Za-z0-9_]+)\?/g, (_, key) => {
        const value = params[key];
        return value === undefined ? '' : `/${encodeURIComponent(String(value))}`;
    });
    result = result.replace(/\/:([A-Za-z0-9_]+)/g, (_, key) => `/${encodeURIComponent(String(params[key] ?? ''))}`);
    result = result.replace(/\/\*\?/g, params.wildcard === undefined ? '' : `/${encodeURIComponent(String(params.wildcard))}`);
    result = result.replace(/\*/g, encodeURIComponent(String(params.wildcard ?? '')));
    return result || '/';
}
/**
 * Compose middleware root-to-leaf (onion order) around a final handler.
 * Additive and framework-agnostic: OneKit does not inject this into Router
 * navigation; applications wire it into their server/edge handler. A
 * middleware that returns without calling next() short-circuits; calling
 * next() twice throws.
 */
function composeRouteMiddleware(middleware, handler) {
    return async (context) => {
        let index = -1;
        const dispatch = async (position) => {
            if (position <= index)
                throw new Error('[OneKit] Middleware next() called multiple times');
            index = position;
            const current = middleware[position];
            if (!current)
                return handler(context);
            return current(context, () => dispatch(position + 1));
        };
        return dispatch(0);
    };
}
/** Wrap a page in layouts root-to-leaf: layouts[0] is the outermost. */
function composeRouteLayouts(layouts, page) {
    return layouts.reduceRight((children, layout) => layout(children), page);
}

export { composeFileRouteInfrastructure, composeRouteLayouts, composeRouteMiddleware, createFileRouteAssociations, createFileRouteManifest, createFileRoutes, defineLayoutRoute, defineRoute, filePathToRoutePath, findFileRouteConflicts, routeHref };
//# sourceMappingURL=file-routes.js.map
