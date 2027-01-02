class RouteDataTransportError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'RouteDataTransportError';
        this.code = code;
    }
}
const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_DEPTH = 20;
const DEFAULT_MAX_STRING_LENGTH = 100_000;
function isRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
function encodeText(value) {
    if (typeof TextEncoder !== 'undefined')
        return new TextEncoder().encode(value);
    const bytes = [];
    for (let index = 0; index < value.length; index += 1) {
        const codePoint = value.codePointAt(index);
        if (codePoint > 0xffff)
            index += 1;
        if (codePoint <= 0x7f)
            bytes.push(codePoint);
        else if (codePoint <= 0x7ff)
            bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
        else if (codePoint <= 0xffff)
            bytes.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f));
        else
            bytes.push(0xf0 | (codePoint >> 18), 0x80 | ((codePoint >> 12) & 0x3f), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f));
    }
    return Uint8Array.from(bytes);
}
function byteLength(value) {
    return encodeText(value).byteLength;
}
function stableStringify(value) {
    if (value === null || typeof value !== 'object')
        return JSON.stringify(value);
    if (Array.isArray(value))
        return `[${value.map(item => stableStringify(item)).join(',')}]`;
    const record = value;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}
function sanitize(value, path, options, seen, depth, skipHooks = false) {
    if (!skipHooks && options.exclude?.(path, value))
        return undefined;
    if (!skipHooks && options.redact) {
        const replacement = options.redact(path, value);
        if (replacement === undefined)
            return undefined;
        value = replacement;
    }
    if (value === undefined)
        return undefined;
    if (value === null || typeof value === 'boolean')
        return value;
    if (typeof value === 'string') {
        if (value.length > (options.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH)) {
            throw new RouteDataTransportError('too-large', `String at ${path} exceeds the configured length limit`);
        }
        return value;
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            throw new RouteDataTransportError('unsupported-value', `Non-finite number at ${path} is not JSON-safe`);
        return value;
    }
    if (typeof value !== 'object')
        throw new RouteDataTransportError('unsupported-value', `Value at ${path} is not JSON-safe`);
    if (value instanceof Error) {
        // Dehydrated error queries (including hand-built or legacy snapshots
        // carrying a raw Error) must not break payload creation. Convert to the
        // same marked plain shape QueryClient.dehydrate emits, so hydrate can
        // restore an Error on the client; stack traces never cross the wire.
        if (seen.has(value))
            throw new RouteDataTransportError('unsupported-value', `Cyclic value at ${path} is not JSON-safe`);
        const plain = {
            __onekitError: true,
            name: value.name,
            message: value.message,
        };
        for (const [key, item] of Object.entries(value)) {
            if (key !== 'name' && key !== 'message' && key !== 'stack')
                plain[key] = item;
        }
        if (plain.cause === undefined && value.cause !== undefined)
            plain.cause = value.cause;
        seen.add(value);
        try {
            return sanitize(plain, path, options, seen, depth, true);
        }
        finally {
            seen.delete(value);
        }
    }
    if (depth >= (options.maxDepth ?? DEFAULT_MAX_DEPTH))
        throw new RouteDataTransportError('too-deep', `Value at ${path} exceeds the nesting limit`);
    if (seen.has(value))
        throw new RouteDataTransportError('unsupported-value', `Cyclic value at ${path} is not JSON-safe`);
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            return value.map((item, index) => sanitize(item, `${path}[${index}]`, options, seen, depth + 1) ?? null);
        }
        if (!isRecord(value))
            throw new RouteDataTransportError('unsupported-value', `Class instance at ${path} is not JSON-safe`);
        const output = Object.create(null);
        for (const [key, item] of Object.entries(value)) {
            const sanitized = sanitize(item, `${path}.${key}`, options, seen, depth + 1);
            if (sanitized !== undefined)
                output[key] = sanitized;
        }
        return output;
    }
    finally {
        seen.delete(value);
    }
}
function validateSnapshot(value) {
    if (!isRecord(value) || value.version !== 1 || typeof value.fullPath !== 'string' || !Array.isArray(value.routes))
        return false;
    return value.routes.every(route => isRecord(route) && typeof route.path === 'string' && (!('data' in route) || 'data' in route));
}
function validateQueryState(value) {
    if (!isRecord(value) || !Array.isArray(value.queries))
        return false;
    return value.queries.every(query => isRecord(query) && typeof query.key === 'string' && isRecord(query.state)
        && (query.state.status === 'success' || query.state.status === 'error')
        && typeof query.state.updatedAt === 'number' && Number.isFinite(query.state.updatedAt));
}
function unsignedBody(payload) {
    const { signature: _signature, ...body } = payload;
    return body;
}
function assertSize(serialized, options) {
    if (byteLength(serialized) > (options.maxBytes ?? DEFAULT_MAX_BYTES)) {
        throw new RouteDataTransportError('too-large', 'SSR route-data payload exceeds the configured byte limit');
    }
}
function bytesToBase64Url(bytes) {
    let binary = '';
    for (const byte of bytes)
        binary += String.fromCharCode(byte);
    const base64 = typeof btoa === 'function' ? btoa(binary) : binary;
    return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function base64UrlToBytes(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    if (typeof atob !== 'function')
        throw new Error('Base64 decoding is unavailable');
    const binary = atob(base64);
    return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function constantTimeEqual(left, right) {
    if (left.length !== right.length)
        return false;
    let difference = 0;
    for (let index = 0; index < left.length; index += 1)
        difference |= left[index] ^ right[index];
    return difference === 0;
}
/** Create a standards-based HMAC-SHA-256 adapter using Web Crypto. */
async function createHmacSha256Signer(secret) {
    const cryptoObject = globalThis.crypto;
    if (!cryptoObject?.subtle)
        throw new Error('Web Crypto SubtleCrypto is required for HMAC signing');
    const key = typeof CryptoKey !== 'undefined' && secret instanceof CryptoKey
        ? secret
        : await cryptoObject.subtle.importKey('raw', (typeof secret === 'string' ? encodeText(secret) : secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    return {
        async sign(payload) {
            const signature = await cryptoObject.subtle.sign('HMAC', key, encodeText(payload));
            return bytesToBase64Url(new Uint8Array(signature));
        },
        async verify(payload, signature) {
            try {
                const expected = new Uint8Array(await cryptoObject.subtle.sign('HMAC', key, encodeText(payload)));
                return constantTimeEqual(expected, base64UrlToBytes(signature));
            }
            catch {
                return false;
            }
        },
    };
}
/** Serialize a route/query handoff into a bounded, optionally signed envelope. */
async function createRouteDataPayload(snapshot, options = {}, query) {
    const now = options.now?.() ?? Date.now();
    const sanitizedSnapshot = sanitize(snapshot, '$.snapshot', options, new Set(), 0);
    const sanitizedQuery = query === undefined ? undefined : sanitize(query, '$.query', options, new Set(), 0);
    if (!validateSnapshot(sanitizedSnapshot))
        throw new RouteDataTransportError('invalid-input', 'Route snapshot is not valid');
    if (sanitizedQuery !== undefined && !validateQueryState(sanitizedQuery))
        throw new RouteDataTransportError('invalid-input', 'Query snapshot is not valid');
    const payload = {
        version: 1,
        kind: 'onekit-route-data',
        issuedAt: now,
        ...(options.ttl !== undefined ? { expiresAt: now + Math.max(0, options.ttl) } : {}),
        snapshot: sanitizedSnapshot,
        ...(sanitizedQuery !== undefined ? { query: sanitizedQuery } : {}),
    };
    const body = stableStringify(unsignedBody(payload));
    assertSize(body, options);
    if (options.signer)
        payload.signature = await options.signer.sign(body);
    const serialized = stableStringify(payload);
    assertSize(serialized, options);
    return serialized;
}
/** Apply a previously validated payload to the existing router/query hydration APIs. */
function applyRouteDataPayload(payload, router, queryClient) {
    router.hydrate(payload.snapshot);
    if (payload.query)
        queryClient?.hydrate(payload.query);
}
/** Parse and validate a route/query handoff. Invalid data is rejected with no usable payload. */
async function parseRouteDataPayload(input, options = {}) {
    if (typeof input !== 'string' || byteLength(input) > (options.maxBytes ?? DEFAULT_MAX_BYTES))
        return null;
    let parsed;
    try {
        parsed = JSON.parse(input);
    }
    catch {
        return null;
    }
    try {
        parsed = sanitize(parsed, '$', { ...options, exclude: undefined, redact: undefined }, new Set(), 0);
    }
    catch {
        return null;
    }
    if (!isRecord(parsed) || parsed.version !== 1 || parsed.kind !== 'onekit-route-data' || typeof parsed.issuedAt !== 'number')
        return null;
    if (!validateSnapshot(parsed.snapshot) || (parsed.query !== undefined && !validateQueryState(parsed.query)))
        return null;
    if (options.expectedFullPath !== undefined && parsed.snapshot.fullPath !== options.expectedFullPath)
        return null;
    const now = options.now?.() ?? Date.now();
    if (parsed.expiresAt !== undefined && (typeof parsed.expiresAt !== 'number' || now > parsed.expiresAt))
        return null;
    if (options.maxAge !== undefined && now - parsed.issuedAt > options.maxAge)
        return null;
    const body = stableStringify(unsignedBody(parsed));
    if (options.requireSignature && typeof parsed.signature !== 'string')
        return null;
    if (parsed.signature !== undefined) {
        if (!options.signer || typeof parsed.signature !== 'string')
            return null;
        if (!(await options.signer.verify(body, parsed.signature)))
            return null;
    }
    return parsed;
}

export { RouteDataTransportError, applyRouteDataPayload, createHmacSha256Signer, createRouteDataPayload, parseRouteDataPayload };
//# sourceMappingURL=ssr-data.js.map
