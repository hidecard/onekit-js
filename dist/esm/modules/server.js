import { DependencyInjector } from '../core/di.js';

/** Safe, typed application error for Fetch-compatible route handlers. */
class ServerError extends Error {
    status;
    code;
    details;
    expose;
    headers;
    constructor(message, options = {}) {
        super(message);
        this.name = 'ServerError';
        const status = options.status ?? 500;
        this.status = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
        this.code = options.code ?? 'SERVER_ERROR';
        this.details = options.details;
        this.expose = options.expose ?? this.status < 500;
        this.headers = options.headers;
    }
}
function createServerError(message, options) {
    return new ServerError(message, options);
}
function serverErrorResponse(error, fallbackMessage = 'Internal Server Error') {
    const typed = error instanceof ServerError ? error : undefined;
    const headers = new Headers(typed?.headers);
    if (!headers.has('content-type'))
        headers.set('content-type', 'application/json; charset=utf-8');
    const body = {
        error: typed?.expose ? typed.message : fallbackMessage,
    };
    if (typed?.expose && typed.code)
        body.code = typed.code;
    if (typed?.expose && typed.details !== undefined)
        body.details = typed.details;
    return new Response(JSON.stringify(body), { status: typed?.status ?? 500, headers });
}
function defineController(controller) {
    return controller;
}
function defineModule(module) {
    return module;
}
function joinServerPath(prefix, path) {
    const left = prefix?.replace(/^\/+|\/+$/g, '') ?? '';
    const right = path.replace(/^\/+/, '');
    const joined = [left, right].filter(Boolean).join('/');
    return joined ? `/${joined}` : '/';
}
function escapeRegex(segment) {
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function compilePath(path) {
    const normalized = path === '/' ? '/' : `/${path.replace(/^\/+|\/+$/g, '')}`;
    const names = [];
    const pattern = normalized.split('/').map((segment, index) => {
        if (index === 0)
            return '';
        if (segment.startsWith(':')) {
            names.push(segment.slice(1));
            return '([^/]+)';
        }
        if (segment.startsWith('*')) {
            names.push(segment.slice(1) || 'splat');
            return '(.*)';
        }
        return escapeRegex(segment);
    }).join('/');
    const regex = new RegExp(`^${pattern || '/'}${normalized !== '/' ? '/?' : ''}$`);
    return (value) => {
        const match = regex.exec(value);
        if (!match)
            return null;
        return Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
    };
}
function json(data, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has('content-type'))
        headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(data), { ...init, headers });
}
function jsonResponse(data, init = {}) {
    return json(data, init);
}
function textResponse(data, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has('content-type'))
        headers.set('content-type', 'text/plain; charset=utf-8');
    return new Response(data, { ...init, headers });
}
function defineMiddleware(handler) {
    return handler;
}
function defineHandler(handler) {
    return (context) => handler(context);
}
function createMemoryRateLimitStore() {
    const counters = new Map();
    return {
        increment(key, windowMs) {
            const now = Date.now();
            const current = counters.get(key);
            const entry = !current || current.resetAt <= now
                ? { count: 0, resetAt: now + Math.max(1, windowMs) }
                : current;
            entry.count += 1;
            counters.set(key, entry);
            return entry;
        },
    };
}
function validateBody(validator) {
    return async (context, next) => {
        let value;
        try {
            value = await context.body();
        }
        catch {
            return json({ error: 'Invalid JSON body' }, { status: 400 });
        }
        try {
            context.state.body = validator(value);
            return next();
        }
        catch (error) {
            return json({ error: error instanceof Error ? error.message : 'Validation failed' }, { status: 400 });
        }
    };
}
function createServerApp(options = {}) {
    const injector = options.injector ?? new DependencyInjector();
    const middleware = [];
    const routes = [];
    const compiled = [];
    const appliedModules = new Set();
    let started = false;
    let stopping;
    const app = {
        get routes() { return routes; },
        use(...handlers) { middleware.push(...handlers); return app; },
        route(method, path, ...handlers) {
            const definition = { method, path, handlers };
            routes.push(definition);
            compiled.push({ definition, match: compilePath(path) });
            return app;
        },
        get(path, ...handlers) { return app.route('GET', path, ...handlers); },
        post(path, ...handlers) { return app.route('POST', path, ...handlers); },
        put(path, ...handlers) { return app.route('PUT', path, ...handlers); },
        patch(path, ...handlers) { return app.route('PATCH', path, ...handlers); },
        delete(path, ...handlers) { return app.route('DELETE', path, ...handlers); },
        head(path, ...handlers) { return app.route('HEAD', path, ...handlers); },
        options(path, ...handlers) { return app.route('OPTIONS', path, ...handlers); },
        resource(path, handlers) {
            const base = path === '/' ? '' : `/${path.replace(/^\/+|\/+$/g, '')}`;
            if (handlers.list)
                app.get(base || '/', handlers.list);
            if (handlers.get)
                app.get(`${base}/:id`, handlers.get);
            if (handlers.create)
                app.post(base || '/', handlers.create);
            if (handlers.update) {
                app.put(`${base}/:id`, handlers.update);
                app.patch(`${base}/:id`, handlers.update);
            }
            if (handlers.remove)
                app.delete(`${base}/:id`, handlers.remove);
            return app;
        },
        module(moduleDefinition) {
            if (appliedModules.has(moduleDefinition))
                return app;
            appliedModules.add(moduleDefinition);
            for (const imported of moduleDefinition.imports ?? [])
                app.module(imported);
            for (const provider of moduleDefinition.providers ?? []) {
                injector.register(provider.name, provider.factory, [...(provider.dependencies ?? [])], provider.singleton ?? true);
            }
            for (const handler of moduleDefinition.middleware ?? [])
                app.use(handler);
            moduleDefinition.configure?.(app);
            for (const controller of moduleDefinition.controllers ?? []) {
                const middleware = [...(controller.middleware ?? [])];
                for (const route of controller.routes) {
                    app.route(route.method, joinServerPath(controller.prefix, route.path), ...middleware, ...route.handlers);
                }
            }
            for (const route of moduleDefinition.routes ?? [])
                app.route(route.method, route.path, ...route.handlers);
            return app;
        },
        async start() {
            if (started)
                return;
            started = true;
            try {
                await options.onStart?.(app);
            }
            catch (error) {
                started = false;
                throw error;
            }
        },
        async stop() {
            if (stopping)
                return stopping;
            stopping = (async () => {
                if (!started)
                    return;
                try {
                    await options.onStop?.(app);
                }
                finally {
                    await options.database?.close?.();
                    started = false;
                }
            })();
            try {
                await stopping;
            }
            finally {
                stopping = undefined;
            }
        },
        async handle(request) {
            const url = new URL(request.url);
            const method = request.method.toUpperCase();
            const pathRoutes = compiled.filter(item => item.match(url.pathname));
            const pathRoute = pathRoutes[0];
            const route = pathRoutes.find(item => item.definition.method === '*' || item.definition.method === method);
            let parsedBody;
            let bodyLoaded = false;
            const context = {
                request,
                method,
                path: url.pathname,
                params: route ? itemMatch(route, url.pathname) : pathRoute ? itemMatch(pathRoute, url.pathname) : {},
                query: url.searchParams,
                state: {},
                services: injector,
                database: options.database,
                json: jsonResponse,
                text: textResponse,
                ok: (data) => jsonResponse(data),
                fail: (message, status = 400) => jsonResponse({ error: message }, { status }),
                async body() {
                    if (!bodyLoaded) {
                        bodyLoaded = true;
                        parsedBody = await request.clone().json();
                    }
                    return parsedBody;
                }
            };
            const handlers = [
                ...middleware,
                ...(route
                    ? route.definition.handlers
                    : pathRoute
                        ? [() => new Response(null, { status: 405, headers: { Allow: allowedMethods(pathRoutes) } })]
                        : [() => json({ error: 'Not Found' }, { status: 404 })])
            ];
            const finalize = (response) => method === 'HEAD' ? withoutResponseBody(response) : response;
            let index = -1;
            const dispatch = async (position) => {
                if (position <= index)
                    throw new Error('next() called multiple times');
                index = position;
                const handler = handlers[position];
                if (!handler)
                    return json({ error: 'Handler did not return a response' }, { status: 500 });
                return handler(context, () => dispatch(position + 1));
            };
            try {
                return finalize(await dispatch(0));
            }
            catch (error) {
                try {
                    if (options.onError)
                        return finalize(await options.onError(error, context));
                }
                catch (hookError) {
                    error = hookError;
                }
                if (options.errorResponse) {
                    try {
                        return finalize(await options.errorResponse(error, context));
                    }
                    catch {
                        return finalize(serverErrorResponse(error));
                    }
                }
                return finalize(serverErrorResponse(error));
            }
        }
    };
    return app;
}
function allowedMethods(routes) {
    const methods = new Set();
    for (const route of routes) {
        const routeMethods = route.definition.method === '*'
            ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
            : [route.definition.method];
        routeMethods.forEach(routeMethod => methods.add(routeMethod));
    }
    return Array.from(methods).join(', ');
}
function withoutResponseBody(response) {
    void response.body?.cancel().catch(() => undefined);
    return new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
    });
}
function itemMatch(route, path) {
    return route.match(path) ?? {};
}
const createApi = createServerApp;
function nodeHeaders(input) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(input)) {
        if (value !== undefined)
            headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    return headers;
}
async function nodeBody(request) {
    if (request.method === 'GET' || request.method === 'HEAD')
        return undefined;
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
        const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
        chunks.push(bytes);
        length += bytes.byteLength;
    }
    if (length === 0)
        return undefined;
    const body = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return body;
}
/**
 * Bridges a standard Node HTTP server to the Fetch-compatible ServerApp.
 * Import `node:http` in the application and pass this handler to `createServer`.
 */
function createNodeHandler(app, baseUrl = 'http://localhost') {
    return async (request, response) => {
        try {
            const url = new URL(request.url ?? '/', baseUrl);
            const body = await nodeBody(request);
            const fetchRequest = new Request(url, {
                method: request.method ?? 'GET',
                headers: nodeHeaders(request.headers),
                body: body,
                ...(body ? { duplex: 'half' } : {})
            });
            const result = await app.handle(fetchRequest);
            const payload = new Uint8Array(await result.arrayBuffer());
            const headers = {};
            result.headers.forEach((value, name) => { headers[name] = value; });
            response.writeHead(result.status, headers);
            response.end(payload);
        }
        catch {
            response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
            response.end(new TextEncoder().encode(JSON.stringify({ error: 'Internal Server Error' })));
        }
    };
}
const securityMiddleware = {
    authenticate(resolveUser) {
        return async (context, next) => {
            const user = await resolveUser(context);
            if (!user)
                return context.fail('Authentication required', 401);
            context.state.user = user;
            return next();
        };
    },
    authorize(isAllowed) {
        return async (context, next) => {
            const user = context.state.user;
            if (!user)
                return context.fail('Authentication required', 401);
            if (!(await isAllowed(user, context)))
                return context.fail('Forbidden', 403);
            return next();
        };
    },
    session(provider) {
        return securityMiddleware.authenticate((context) => provider.getUser(context.request));
    },
    token(provider) {
        return securityMiddleware.authenticate((context) => provider.verify(context.request));
    },
    rateLimit(options) {
        const store = options.store ?? createMemoryRateLimitStore();
        return async (context, next) => {
            const now = Date.now();
            const key = options.key?.(context) ?? 'global';
            const entry = await store.increment(key, options.windowMs);
            const remaining = Math.max(0, options.max - entry.count);
            if (entry.count > options.max) {
                return context.json({ error: options.message ?? 'Too many requests' }, {
                    status: 429,
                    headers: {
                        'retry-after': String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))),
                        'x-ratelimit-limit': String(options.max),
                        'x-ratelimit-remaining': '0',
                        'x-ratelimit-reset': String(Math.ceil(entry.resetAt / 1000))
                    }
                });
            }
            const response = await next();
            const headers = new Headers(response.headers);
            headers.set('x-ratelimit-limit', String(options.max));
            headers.set('x-ratelimit-remaining', String(remaining));
            headers.set('x-ratelimit-reset', String(Math.ceil(entry.resetAt / 1000)));
            return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
        };
    }
};
const serverMiddleware = {
    rateLimit: securityMiddleware.rateLimit,
    cors(options = {}) {
        return async (context, next) => {
            const headers = new Headers();
            headers.set('access-control-allow-origin', options.origin ?? '*');
            headers.set('access-control-allow-methods', options.methods ?? 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
            headers.set('access-control-allow-headers', options.headers ?? context.request.headers.get('access-control-request-headers') ?? 'content-type, authorization');
            if (options.credentials)
                headers.set('access-control-allow-credentials', 'true');
            if (options.maxAge !== undefined)
                headers.set('access-control-max-age', String(Math.max(0, options.maxAge)));
            if (context.method === 'OPTIONS' && context.request.headers.has('access-control-request-method')) {
                return new Response(null, { status: 204, headers });
            }
            const response = await next();
            const responseHeaders = new Headers(response.headers);
            for (const [name, value] of headers)
                responseHeaders.set(name, value);
            return new Response(response.body, {
                status: response.status,
                statusText: response.statusText,
                headers: responseHeaders,
            });
        };
    },
    requestId(header = 'x-request-id') {
        return async (context, next) => {
            const runtimeCrypto = globalThis.crypto;
            context.state.requestId = context.request.headers.get(header) ?? runtimeCrypto?.randomUUID?.() ?? `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            return next();
        };
    }
};

export { ServerError, createApi, createMemoryRateLimitStore, createNodeHandler, createServerApp, createServerError, defineController, defineHandler, defineMiddleware, defineModule, jsonResponse, securityMiddleware, serverErrorResponse, serverMiddleware, textResponse, validateBody };
//# sourceMappingURL=server.js.map
