function isPlainRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/**
 * Type-tagged stable encoding so NaN/null/undefined/-0/bigint inputs do not
 * collide and object key order does not fragment the cache.
 */
function encodeKeyValue(value, seen) {
    if (value === null)
        return 'n';
    if (value === undefined)
        return 'u';
    if (typeof value === 'boolean')
        return value ? 'b1' : 'b0';
    if (typeof value === 'number') {
        if (Number.isNaN(value))
            return 'dNaN';
        if (value === Infinity)
            return 'dInf';
        if (value === -Infinity)
            return 'd-Inf';
        if (Object.is(value, -0))
            return 'd-0';
        return `d${value}`;
    }
    if (typeof value === 'bigint')
        return `g${value}`;
    if (typeof value === 'string')
        return `s${JSON.stringify(value)}`;
    if (value instanceof Date)
        return `t${value.getTime()}`;
    if (Array.isArray(value) || isPlainRecord(value)) {
        if (seen.has(value))
            throw new TypeError('Server data inputs must not contain cyclic values; supply a custom key function');
        seen.add(value);
        try {
            if (Array.isArray(value))
                return `a[${value.map(item => encodeKeyValue(item, seen)).join(',')}]`;
            const entries = Object.keys(value).sort()
                .map(key => `${JSON.stringify(key)}:${encodeKeyValue(value[key], seen)}`);
            return `o{${entries.join(',')}}`;
        }
        finally {
            seen.delete(value);
        }
    }
    return `f${String(value)}`;
}
function defaultKey(input) {
    if (typeof input === 'string')
        return input;
    return encodeKeyValue(input, new Set());
}
function abortReason(signal) {
    return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}
/**
 * Join a shared load as one waiter: aborting one caller's signal rejects
 * only that caller; the loader is cancelled once every waiter has aborted.
 * A waiter without a signal keeps the load alive.
 */
function joinWaiter(entry, signal) {
    const waiter = { signal };
    entry.waiters.push(waiter);
    const removeWaiter = () => {
        const index = entry.waiters.indexOf(waiter);
        if (index >= 0)
            entry.waiters.splice(index, 1);
    };
    if (!signal) {
        return entry.promise.then(value => { removeWaiter(); return value; }, error => { removeWaiter(); throw error; });
    }
    return new Promise((resolve, reject) => {
        const abort = () => {
            if (entry.waiters.every(item => item.signal?.aborted))
                entry.controller.abort();
            reject(abortReason(signal));
        };
        const settle = () => {
            signal.removeEventListener('abort', abort);
            removeWaiter();
        };
        signal.addEventListener('abort', abort, { once: true });
        entry.promise.then(value => { settle(); resolve(value); }, error => { settle(); reject(error); });
    });
}
/**
 * Creates a small server-safe data resource with request deduplication, optional
 * TTL caching, invalidation, and an injectable distributed cache contract.
 */
function createServerData(options) {
    const keyFor = options.key ?? defaultKey;
    const pending = new Map();
    const generations = new Map();
    let clearGeneration = 0;
    const localCache = new Map();
    const cache = options.cache;
    // The injectable cache is an optimization boundary: its failures must not
    // break loads or invalidation that the local state can still serve.
    const cacheGet = async (key) => {
        if (!cache)
            return undefined;
        try {
            return await cache.get(key);
        }
        catch (error) {
            console.error('OneKit server-data cache get failed:', error);
            return undefined;
        }
    };
    const cacheSet = async (key, entry) => {
        if (!cache)
            return;
        try {
            await cache.set(key, entry);
        }
        catch (error) {
            console.error('OneKit server-data cache set failed:', error);
        }
    };
    const cacheDelete = async (key) => {
        if (!cache?.delete)
            return;
        try {
            await cache.delete(key);
        }
        catch (error) {
            console.error('OneKit server-data cache delete failed:', error);
        }
    };
    const cacheClear = async () => {
        if (!cache?.clear)
            return;
        try {
            await cache.clear();
        }
        catch (error) {
            console.error('OneKit server-data cache clear failed:', error);
        }
    };
    const get = async (key) => {
        const external = await cacheGet(key);
        const entry = external ?? localCache.get(key);
        if (!entry)
            return undefined;
        if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
            await cacheDelete(key);
            localCache.delete(key);
            return undefined;
        }
        return entry;
    };
    return {
        load(input, requestOptions = {}) {
            if (requestOptions.signal?.aborted)
                return Promise.reject(abortReason(requestOptions.signal));
            const key = keyFor(input);
            const existing = pending.get(key);
            if (existing)
                return joinWaiter(existing, requestOptions.signal);
            // Register the pending load synchronously, before the async cache
            // lookup, so concurrent callers always deduplicate onto one load.
            const controller = new AbortController();
            let resolveShared = () => undefined;
            let rejectShared = () => undefined;
            const promise = new Promise((resolve, reject) => { resolveShared = resolve; rejectShared = reject; });
            const entry = { promise, controller, waiters: [] };
            pending.set(key, entry);
            const joined = joinWaiter(entry, requestOptions.signal);
            void (async () => {
                const generation = generations.get(key) ?? 0;
                const clearedAt = clearGeneration;
                const cached = await get(key);
                if ((generations.get(key) ?? 0) !== generation || clearGeneration !== clearedAt) ;
                else if (cached && (options.staleTime === undefined || Date.now() - cached.updatedAt < options.staleTime)) {
                    return cached.data;
                }
                const data = await options.load(input, { request: requestOptions.request, signal: controller.signal });
                // Invalidated/cleared while loading: return the value to this
                // caller but do not resurrect it into the cache.
                if ((generations.get(key) ?? 0) !== generation || clearGeneration !== clearedAt)
                    return data;
                const updatedAt = Date.now();
                const cacheEntry = {
                    data,
                    updatedAt,
                    expiresAt: options.staleTime === undefined ? undefined : updatedAt + Math.max(0, options.staleTime),
                };
                localCache.set(key, cacheEntry);
                await cacheSet(key, cacheEntry);
                return data;
            })().then(resolveShared, rejectShared).finally(() => {
                if (pending.get(key) === entry)
                    pending.delete(key);
            });
            return joined;
        },
        async invalidate(input) {
            if (input === undefined) {
                clearGeneration += 1;
                pending.clear();
                localCache.clear();
                await cacheClear();
                return;
            }
            const key = keyFor(input);
            generations.set(key, (generations.get(key) ?? 0) + 1);
            pending.delete(key);
            localCache.delete(key);
            await cacheDelete(key);
        },
        async clear() {
            clearGeneration += 1;
            pending.clear();
            localCache.clear();
            await cacheClear();
        },
    };
}
function createMemoryServerDataCache() {
    const entries = new Map();
    return {
        get: (key) => entries.get(key),
        set: (key, entry) => { entries.set(key, entry); },
        delete: key => { entries.delete(key); },
        clear: () => { entries.clear(); },
    };
}

export { createMemoryServerDataCache, createServerData };
//# sourceMappingURL=server-data.js.map
