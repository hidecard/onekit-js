const ONEKIT_RSC_PROTOCOL_VERSION = 1;
const DEFAULT_MAX_BYTES = 256 * 1024;
const DEFAULT_MAX_DEPTH = 12;
const DEFAULT_MAX_RECORDS = 1_024;
const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
function isPlainRecord(value) {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
function isClientReference(value) {
    if (!value || typeof value !== 'object' || !isPlainRecord(value))
        return false;
    const candidate = value;
    return candidate.$$typeof === 'onekit.client.reference'
        && typeof candidate.moduleId === 'string'
        && candidate.moduleId.length > 0
        && typeof candidate.exportName === 'string'
        && candidate.exportName.length > 0;
}
function sanitize(value, depth, options, seen) {
    if (depth > options.maxDepth)
        throw new RangeError('RSC model exceeds the maximum nesting depth');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
        if (typeof value === 'string' && value.length > options.maxBytes)
            throw new RangeError('RSC string exceeds the maximum length');
        return value;
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            throw new TypeError('RSC model contains a non-finite number');
        return value;
    }
    if (isClientReference(value))
        return { ...value };
    if (typeof value !== 'object' || !isPlainRecord(value) && !Array.isArray(value)) {
        throw new TypeError('RSC model contains a non-serializable value');
    }
    if (seen.has(value))
        throw new TypeError('RSC model contains a cyclic reference');
    seen.add(value);
    try {
        if (Array.isArray(value))
            return value.map(item => sanitize(item, depth + 1, options, seen));
        const output = Object.create(null);
        for (const [key, item] of Object.entries(value)) {
            if (BLOCKED_KEYS.has(key))
                throw new TypeError(`RSC model contains a blocked key: ${key}`);
            output[key] = sanitize(item, depth + 1, options, seen);
        }
        return output;
    }
    finally {
        seen.delete(value);
    }
}
function optionsWithDefaults(options = {}) {
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
    const maxRecords = options.maxRecords ?? DEFAULT_MAX_RECORDS;
    if (!Number.isInteger(maxBytes) || maxBytes < 1)
        throw new RangeError('RSC maxBytes must be a positive integer');
    if (!Number.isInteger(maxDepth) || maxDepth < 0)
        throw new RangeError('RSC maxDepth must be a non-negative integer');
    if (!Number.isInteger(maxRecords) || maxRecords < 1)
        throw new RangeError('RSC maxRecords must be a positive integer');
    return { maxBytes, maxDepth, maxRecords };
}
function createRSCClientReference(moduleId, exportName = 'default') {
    if (!moduleId || !exportName)
        throw new TypeError('RSC client references require moduleId and exportName');
    return { $$typeof: 'onekit.client.reference', moduleId, exportName };
}
function createRSCFlightRecord(id, value, type = 'model') {
    if (!id)
        throw new TypeError('RSC flight records require a non-empty id');
    return { id, type, value };
}
/** Serialize bounded, JSON-compatible Flight-like records as newline-delimited transport chunks. */
function encodeRSCFlight(records, options = {}) {
    const resolved = optionsWithDefaults(options);
    if (records.length > resolved.maxRecords)
        throw new RangeError('RSC flight payload exceeds the maximum record count');
    const chunks = [];
    for (const record of records) {
        const safeRecord = {
            id: record.id,
            type: record.type,
            value: sanitize(record.value, 0, resolved, new Set()),
        };
        const chunk = JSON.stringify({ kind: 'onekit-flight', version: ONEKIT_RSC_PROTOCOL_VERSION, record: safeRecord });
        chunks.push(`${chunk}\n`);
    }
    const payload = chunks.join('');
    if (payload.length > resolved.maxBytes)
        throw new RangeError('RSC flight payload exceeds the maximum byte length');
    return payload;
}
/** Parse and validate Flight-like chunks. Invalid or unsafe payloads fail closed with `null`. */
function decodeRSCFlight(payload, options = {}) {
    try {
        const resolved = optionsWithDefaults(options);
        if (typeof payload !== 'string' || payload.length > resolved.maxBytes)
            return null;
        const records = [];
        for (const line of payload.split('\n')) {
            if (!line.trim())
                continue;
            if (records.length >= resolved.maxRecords)
                return null;
            const parsed = JSON.parse(line);
            if (!parsed || typeof parsed !== 'object' || !isPlainRecord(parsed))
                return null;
            const envelope = parsed;
            if (envelope.kind !== 'onekit-flight' || envelope.version !== ONEKIT_RSC_PROTOCOL_VERSION)
                return null;
            const record = envelope.record;
            if (!record || typeof record !== 'object' || !isPlainRecord(record))
                return null;
            const candidate = record;
            if (typeof candidate.id !== 'string' || (candidate.type !== 'model' && candidate.type !== 'client-reference'))
                return null;
            const value = sanitize(candidate.value, 0, resolved, new Set());
            records.push({ id: candidate.id, type: candidate.type, value });
        }
        return records;
    }
    catch {
        return null;
    }
}
async function resolveValue(value, resolver) {
    if (isClientReference(value))
        return resolver(value);
    if (Array.isArray(value))
        return Promise.all(value.map(item => resolveValue(item, resolver)));
    if (value && typeof value === 'object') {
        const output = Object.create(null);
        for (const [key, item] of Object.entries(value))
            output[key] = await resolveValue(item, resolver);
        return output;
    }
    return value;
}
/** Resolve client references explicitly; this does not import, execute, or render components automatically. */
async function resolveRSCFlight(records, resolver) {
    return Promise.all(records.map(async (record) => ({
        id: record.id,
        type: record.type,
        value: await resolveValue(record.value, resolver),
    })));
}
/** Produce protocol chunks progressively without making the browser bundle depend on a server transport. */
function createRSCFlightStream(records, options = {}) {
    const payload = encodeRSCFlight(records, options);
    const chunks = payload.split(/(?<=\n)/);
    return new ReadableStream({
        async start(controller) {
            try {
                for (const chunk of chunks) {
                    if (options.signal?.aborted)
                        throw options.signal.reason ?? new DOMException('The RSC stream was aborted', 'AbortError');
                    controller.enqueue(chunk);
                    await new Promise(resolve => setTimeout(resolve, 0));
                }
                controller.close();
            }
            catch (error) {
                controller.error(error);
            }
        },
    });
}

export { ONEKIT_RSC_PROTOCOL_VERSION, createRSCClientReference, createRSCFlightRecord, createRSCFlightStream, decodeRSCFlight, encodeRSCFlight, resolveRSCFlight };
//# sourceMappingURL=rsc.js.map
