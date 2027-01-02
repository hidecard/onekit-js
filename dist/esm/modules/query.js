/**
 * Create an optional IndexedDB-backed QueryStorage adapter.
 *
 * The adapter is safe to construct during SSR. When IndexedDB is unavailable,
 * reads return null and writes are ignored so QueryClient persistence remains
 * best-effort, matching the behavior of other storage adapters.
 */
function createIndexedDBQueryStorage(options = {}) {
    const databaseName = options.databaseName ?? 'onekit-query-cache';
    const storeName = options.storeName ?? 'queries';
    const version = options.version ?? 1;
    const getIndexedDB = () => {
        if (typeof globalThis === 'undefined')
            return undefined;
        return globalThis.indexedDB;
    };
    const openDatabase = () => {
        const indexedDB = getIndexedDB();
        if (!indexedDB)
            return Promise.resolve(undefined);
        return new Promise((resolve, reject) => {
            let request;
            try {
                request = indexedDB.open(databaseName, version);
            }
            catch (error) {
                reject(error);
                return;
            }
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(storeName)) {
                    request.result.createObjectStore(storeName);
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error ?? new Error('Unable to open IndexedDB'));
            request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked'));
        });
    };
    const run = (mode, operation) => openDatabase().then(database => {
        if (!database)
            return undefined;
        return new Promise((resolve, reject) => {
            let transaction;
            let request;
            try {
                transaction = database.transaction(storeName, mode);
                request = operation(transaction.objectStore(storeName));
            }
            catch (error) {
                database.close();
                reject(error);
                return;
            }
            let result;
            let settled = false;
            const fail = (error) => {
                if (settled)
                    return;
                settled = true;
                database.close();
                reject(error);
            };
            request.onsuccess = () => { result = request.result; };
            request.onerror = () => fail(request.error ?? new Error('IndexedDB request failed'));
            transaction.onerror = () => fail(transaction.error ?? new Error('IndexedDB transaction failed'));
            transaction.onabort = () => fail(transaction.error ?? new Error('IndexedDB transaction aborted'));
            transaction.oncomplete = () => {
                if (settled)
                    return;
                settled = true;
                database.close();
                resolve(result);
            };
        });
    });
    return {
        getItem: async (key) => (await run('readonly', store => store.get(key))) ?? null,
        setItem: async (key, value) => {
            await run('readwrite', store => store.put(value, key));
        },
        removeItem: async (key) => {
            await run('readwrite', store => store.delete(key));
        },
    };
}
function validateGcTime(gcTime) {
    if (gcTime === undefined || gcTime === Infinity)
        return;
    if (typeof gcTime !== 'number' || Number.isNaN(gcTime) || gcTime < 0) {
        throw new TypeError('gcTime must be a non-negative number of milliseconds or Infinity');
    }
}
function validateMaxEntries(maxEntries) {
    if (maxEntries === undefined || maxEntries === Infinity)
        return;
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
        throw new TypeError('maxEntries must be a positive integer or Infinity');
    }
}
const DEFAULT_MUTATION_QUEUE = Symbol('onekit-default-mutation-queue');
function isPlainRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
/**
 * Reversible type-tagged encoding for array key parts JSON cannot represent
 * distinctly (undefined vs null, NaN, -0, bigint, Date, object key order).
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
            throw new TypeError('Query keys must not contain cyclic values');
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
    throw new TypeError('Query key values must be strings, numbers, booleans, null, undefined, bigint, Dates, arrays, or plain objects');
}
function decodeKeyValue(text, start) {
    const tag = text[start];
    if (tag === 'n')
        return [null, start + 1];
    if (tag === 'u')
        return [undefined, start + 1];
    if (tag === 'b')
        return [text[start + 1] === '1', start + 2];
    if (tag === 's' || tag === '"') {
        let index = start + (tag === 's' ? 1 : 0);
        const quoteStart = index;
        index += 1;
        while (index < text.length && text[index] !== '"') {
            if (text[index] === '\\')
                index += 1;
            index += 1;
        }
        return [JSON.parse(text.slice(quoteStart, index + 1)), index + 1];
    }
    if (tag === 'a' || tag === 'o') {
        const isArray = tag === 'a';
        const close = isArray ? ']' : '}';
        let index = start + 2;
        const array = [];
        const record = {};
        if (text[index] === close)
            return [isArray ? array : record, index + 1];
        while (index < text.length) {
            if (isArray) {
                const [item, next] = decodeKeyValue(text, index);
                array.push(item);
                index = next;
            }
            else {
                const [key, afterKey] = decodeKeyValue(text, index);
                const [item, next] = decodeKeyValue(text, afterKey + 1);
                record[key] = item;
                index = next;
            }
            if (text[index] === close)
                return [isArray ? array : record, index + 1];
            index += 1; // comma
        }
        throw new Error('Malformed encoded query key');
    }
    let index = start + 1;
    while (index < text.length && !',]}'.includes(text[index]))
        index += 1;
    const raw = text.slice(start + 1, index);
    if (tag === 'd') {
        if (raw === 'NaN')
            return [Number.NaN, index];
        if (raw === 'Inf')
            return [Infinity, index];
        if (raw === '-Inf')
            return [-Infinity, index];
        if (raw === '-0')
            return [-0, index];
        return [Number(raw), index];
    }
    if (tag === 'g')
        return [BigInt(raw), index];
    if (tag === 't')
        return [new Date(Number(raw)), index];
    throw new Error('Malformed encoded query key');
}
function isSimpleJsonKeyValue(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean')
        return true;
    if (typeof value === 'number')
        return Number.isFinite(value) && !Object.is(value, -0);
    if (Array.isArray(value))
        return value.every(isSimpleJsonKeyValue);
    return false;
}
function normalizeKey(key) {
    // Type-tagged so the string '["a"]' never collides with the array ['a'].
    // Plain JSON-safe scalar arrays keep the historical `j:` encoding so
    // snapshots stay readable by older versions; anything JSON would merge or
    // drop (undefined, NaN, -0, bigint, Date, objects) uses the tagged `x:`
    // encoding, which legacyKey can decode back to the original key.
    if (typeof key === 'string')
        return `s:${key}`;
    if (key.every(isSimpleJsonKeyValue))
        return `j:${JSON.stringify(key)}`;
    return `x:${encodeKeyValue(key, new Set())}`;
}
function legacyKey(normalized) {
    // Snapshots persisted before type-tagging stored the bare string or the
    // JSON array; migrate array-looking keys back to arrays.
    if (normalized.startsWith('s:'))
        return normalized.slice(2);
    if (normalized.startsWith('x:')) {
        try {
            return decodeKeyValue(normalized.slice(2), 0)[0];
        }
        catch {
            return normalized.slice(2);
        }
    }
    if (normalized.startsWith('j:')) {
        try {
            return JSON.parse(normalized.slice(2));
        }
        catch {
            return normalized.slice(2);
        }
    }
    if (normalized.startsWith('[')) {
        try {
            const parsed = JSON.parse(normalized);
            if (Array.isArray(parsed))
                return parsed;
        }
        catch { /* fall through to string */ }
    }
    return normalized;
}
const SERIALIZED_ERROR_MARKER = '__onekitError';
function isJsonSafeValue(value, seen = new Set(), depth = 0) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean')
        return true;
    if (typeof value === 'number')
        return Number.isFinite(value);
    if (depth > 20 || (typeof value !== 'object'))
        return false;
    if (seen.has(value))
        return false;
    if (!Array.isArray(value) && !isPlainRecord(value))
        return false;
    seen.add(value);
    try {
        const items = Array.isArray(value) ? value : Object.values(value);
        return items.every(item => isJsonSafeValue(item, seen, depth + 1));
    }
    finally {
        seen.delete(value);
    }
}
/**
 * Dehydrated error states must be JSON-safe: a raw Error breaks SSR payload
 * creation (class instance) and JSON.stringify drops its message. Errors are
 * stored as a marked plain object and restored as Errors by hydrate.
 */
function serializeQueryError(error, seen = new Set()) {
    if (error instanceof Error) {
        if (seen.has(error))
            return { [SERIALIZED_ERROR_MARKER]: true, name: error.name, message: error.message };
        seen.add(error);
        try {
            const serialized = {
                [SERIALIZED_ERROR_MARKER]: true,
                name: error.name,
                message: error.message,
            };
            for (const [key, value] of Object.entries(error)) {
                if (key === 'name' || key === 'message' || key === 'stack')
                    continue;
                if (key === 'cause' && value instanceof Error)
                    serialized.cause = serializeQueryError(value, seen);
                else if (isJsonSafeValue(value))
                    serialized[key] = value;
            }
            if (serialized.cause === undefined && error.cause instanceof Error) {
                serialized.cause = serializeQueryError(error.cause, seen);
            }
            return serialized;
        }
        finally {
            seen.delete(error);
        }
    }
    if (isJsonSafeValue(error))
        return error;
    let message = 'Unknown error';
    if (typeof error !== 'function') {
        try {
            message = String(error);
        }
        catch { /* keep fallback */ }
    }
    return { [SERIALIZED_ERROR_MARKER]: true, name: 'Error', message };
}
function deserializeQueryError(value) {
    if (!isPlainRecord(value) || value[SERIALIZED_ERROR_MARKER] !== true || typeof value.message !== 'string')
        return value;
    const error = new Error(value.message);
    if (typeof value.name === 'string' && value.name)
        error.name = value.name;
    for (const [key, item] of Object.entries(value)) {
        if (key === SERIALIZED_ERROR_MARKER || key === 'name' || key === 'message')
            continue;
        error[key] = key === 'cause' ? deserializeQueryError(item) : item;
    }
    return error;
}
function abortReason(signal) {
    return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}
function sleep(delay, signal) {
    const wait = Number.isFinite(delay) ? Math.min(Math.max(0, delay), 2_147_483_647) : 0;
    if (wait <= 0)
        return signal.aborted ? Promise.reject(abortReason(signal)) : Promise.resolve();
    return new Promise((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer);
            reject(abortReason(signal));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, wait);
        if (signal.aborted)
            abort();
        else
            signal.addEventListener('abort', abort, { once: true });
    });
}
function createController(signal) {
    const controller = new AbortController();
    if (!signal)
        return { controller, dispose: () => undefined };
    if (signal.aborted) {
        controller.abort(signal.reason);
        return { controller, dispose: () => undefined };
    }
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    return { controller, dispose: () => signal.removeEventListener('abort', abort) };
}
/**
 * Join a shared in-flight load as one waiter. Aborting one waiter's signal
 * rejects only that waiter; the shared load is cancelled once every waiter
 * has aborted. A waiter without a signal keeps the load alive.
 */
function joinWaiter(waiters, promise, signal, onAllAborted) {
    const waiter = { signal };
    waiters.push(waiter);
    const removeWaiter = () => {
        const index = waiters.indexOf(waiter);
        if (index >= 0)
            waiters.splice(index, 1);
    };
    if (!signal) {
        return promise.then(value => { removeWaiter(); return value; }, error => { removeWaiter(); throw error; });
    }
    return new Promise((resolve, reject) => {
        const abort = () => {
            if (waiters.every(entry => entry.signal?.aborted))
                onAllAborted();
            reject(abortReason(signal));
        };
        const settle = () => {
            signal.removeEventListener('abort', abort);
            removeWaiter();
        };
        signal.addEventListener('abort', abort, { once: true });
        promise.then(value => { settle(); resolve(value); }, error => { settle(); reject(error); });
    });
}
class QueryClient {
    records = new Map();
    options;
    cleanupListeners = [];
    persistTimer;
    disposed = false;
    mutationQueues = new Map();
    constructor(options = {}) {
        validateGcTime(options.gcTime);
        validateMaxEntries(options.maxEntries);
        this.options = options;
        this.restorePersisted();
        if (typeof window !== 'undefined') {
            if (options.revalidateOnWindowFocus !== false) {
                const onFocus = () => { void this.revalidate('focus'); };
                window.addEventListener('focus', onFocus);
                this.cleanupListeners.push(() => window.removeEventListener('focus', onFocus));
            }
            if (options.revalidateOnReconnect !== false) {
                const onOnline = () => { void this.revalidate('reconnect'); };
                window.addEventListener('online', onOnline);
                this.cleanupListeners.push(() => window.removeEventListener('online', onOnline));
            }
        }
    }
    record(key, options = {}) {
        const normalized = normalizeKey(key);
        let record = this.records.get(normalized);
        if (!record) {
            record = {
                key,
                generation: 0,
                state: {
                    status: options.initialData === undefined ? 'idle' : 'success',
                    data: options.initialData,
                    updatedAt: options.initialData === undefined ? 0 : Date.now(),
                },
                tags: new Set(options.tags ?? []),
                listeners: new Set(),
                gcTime: options.gcTime,
            };
            this.records.set(normalized, record);
            this.touch(normalized, record);
            // The just-created entry is exempt: a subscriber may not have attached
            // yet, and evicting the entry an operation is about to use would lose it.
            this.enforceMaxEntries(normalized);
        }
        else {
            if (options.tags)
                for (const tag of options.tags)
                    record.tags.add(tag);
            if (options.gcTime !== undefined)
                record.gcTime = options.gcTime;
            this.touch(normalized, record);
        }
        return record;
    }
    isInactive(record) {
        return record.listeners.size === 0 && !record.promise;
    }
    clearGcTimer(record) {
        if (record.gcTimer !== undefined) {
            clearTimeout(record.gcTimer);
            record.gcTimer = undefined;
        }
    }
    scheduleGc(normalized, record) {
        this.clearGcTimer(record);
        if (this.disposed || !this.isInactive(record))
            return;
        const gcTime = record.gcTime ?? this.options.gcTime;
        if (gcTime === undefined || gcTime === Infinity)
            return;
        const timer = setTimeout(() => {
            record.gcTimer = undefined;
            // Re-check at fire time: a subscriber or load may have claimed the
            // entry without going through a path that clears the timer.
            if (this.records.get(normalized) !== record || !this.isInactive(record))
                return;
            this.records.delete(normalized);
            this.schedulePersist();
        }, Math.min(gcTime, 2_147_483_647));
        // Eviction bookkeeping must not keep a Node process alive on its own.
        timer.unref?.();
        record.gcTimer = timer;
    }
    /** Mark an entry most-recently-used and restart its inactivity timer. */
    touch(normalized, record) {
        if (this.records.get(normalized) === record) {
            this.records.delete(normalized);
            this.records.set(normalized, record);
        }
        this.scheduleGc(normalized, record);
    }
    enforceMaxEntries(except) {
        const maxEntries = this.options.maxEntries;
        if (maxEntries === undefined || maxEntries === Infinity)
            return;
        if (this.records.size <= maxEntries)
            return;
        let evicted = false;
        // Map order is least- to most-recently-used (see touch()).
        for (const [normalized, record] of Array.from(this.records.entries())) {
            if (this.records.size <= maxEntries)
                break;
            if (normalized === except || !this.isInactive(record))
                continue;
            this.clearGcTimer(record);
            this.records.delete(normalized);
            evicted = true;
        }
        if (evicted)
            this.schedulePersist();
    }
    getState(key) {
        // Reading state must not create a cache record (unbounded growth from
        // probing keys), and callers get a copy they cannot use to corrupt it.
        const normalized = normalizeKey(key);
        const record = this.records.get(normalized);
        if (!record)
            return { status: 'idle', updatedAt: 0 };
        this.touch(normalized, record);
        return { ...record.state };
    }
    subscribe(key, listener) {
        const normalized = normalizeKey(key);
        const record = this.record(key);
        record.listeners.add(listener);
        this.clearGcTimer(record);
        return () => {
            record.listeners.delete(listener);
            if (record.listeners.size !== 0 || this.records.get(normalized) !== record)
                return;
            // Observer-created records with no data, loader, or listeners are
            // garbage; settled cache entries are retained for reuse (subject to
            // gcTime/maxEntries eviction from this point).
            if (record.state.status === 'idle' && !record.loader && !record.promise) {
                this.clearGcTimer(record);
                this.records.delete(normalized);
                return;
            }
            this.touch(normalized, record);
            this.enforceMaxEntries(normalized);
        };
    }
    async fetch(key, loader, options = {}) {
        if (options.signal?.aborted)
            throw abortReason(options.signal);
        validateGcTime(options.gcTime);
        const normalized = normalizeKey(key);
        const record = this.record(key, options);
        record.loader = loader;
        // The caller's signal belongs to this call only; remembering it would
        // poison later focus/reconnect revalidation once it aborts.
        record.options = { ...options, signal: undefined };
        if (record.promise && record.waiters && record.controller) {
            const controller = record.controller;
            return joinWaiter(record.waiters, record.promise, options.signal, () => controller.abort());
        }
        if (options.initialData !== undefined && record.generation === 0 && record.state.status === 'idle') {
            // A subscriber/getState may have created the record before the first
            // fetch supplied initialData; it still counts as the initial value.
            record.state = { status: 'success', data: options.initialData, updatedAt: Date.now() };
            this.notify(record);
        }
        const freshness = options.staleTime ?? options.revalidate;
        const isFresh = record.state.status === 'success' && freshness !== undefined
            && Date.now() - record.state.updatedAt < freshness;
        if (isFresh)
            return record.state.data;
        this.clearGcTimer(record);
        const controller = new AbortController();
        const generation = ++record.generation;
        const previousState = { ...record.state };
        record.controller = controller;
        record.previousState = previousState;
        record.invalidatedDuringFlight = false;
        const waiters = [];
        record.waiters = waiters;
        // Publish the shared promise before notifying, so a listener that
        // reentrantly fetches the same key joins this load instead of recursing.
        let resolveShared = () => undefined;
        let rejectShared = () => undefined;
        const shared = new Promise((resolve, reject) => { resolveShared = resolve; rejectShared = reject; });
        record.promise = shared;
        record.rejectPromise = rejectShared;
        const joined = joinWaiter(waiters, shared, options.signal, () => controller.abort());
        record.state = { ...record.state, status: 'pending', error: undefined };
        this.notify(record);
        const revert = () => {
            record.state = {
                ...previousState,
                updatedAt: record.invalidatedDuringFlight ? 0 : previousState.updatedAt,
            };
            this.notify(record);
            this.schedulePersist();
        };
        const commitSuccess = (data) => {
            if (record.generation !== generation)
                return;
            if (controller.signal.aborted) {
                revert();
                return;
            }
            record.state = {
                status: 'success',
                data,
                updatedAt: record.invalidatedDuringFlight ? 0 : Date.now(),
            };
            this.notify(record);
            this.schedulePersist();
        };
        const commitError = (error) => {
            if (record.generation !== generation)
                return;
            // Cancellation is not a query error: restore the pre-fetch state.
            if (controller.signal.aborted) {
                revert();
                return;
            }
            record.state = {
                ...record.state,
                status: 'error',
                error,
                updatedAt: record.invalidatedDuringFlight ? 0 : Date.now(),
            };
            this.notify(record);
            this.schedulePersist();
        };
        const maxRetries = typeof options.retry === 'number' ? Math.max(0, options.retry) : 0;
        const retry = options.retry;
        const delay = options.retryDelay ?? 0;
        void (async () => {
            let attempt = 0;
            while (true) {
                try {
                    if (controller.signal.aborted)
                        throw abortReason(controller.signal);
                    const data = await loader({ signal: controller.signal });
                    commitSuccess(data);
                    return data;
                }
                catch (error) {
                    if (controller.signal.aborted) {
                        commitError(error);
                        throw error;
                    }
                    let canRetry = false;
                    try {
                        canRetry = typeof retry === 'function' ? retry(attempt, error) : attempt < maxRetries;
                    }
                    catch (predicateError) {
                        // A broken retry predicate must not strand the query in
                        // `pending` or mask the loader error.
                        console.error('OneKit query retry predicate failed:', predicateError);
                    }
                    if (canRetry) {
                        attempt += 1;
                        let wait;
                        try {
                            wait = typeof delay === 'function' ? delay(attempt, error) : delay;
                        }
                        catch (delayError) {
                            console.error('OneKit query retryDelay failed:', delayError);
                            commitError(error);
                            throw error;
                        }
                        try {
                            await sleep(wait, controller.signal);
                        }
                        catch (sleepError) {
                            // Cancelled during backoff: revert instead of stuck pending.
                            commitError(sleepError);
                            throw sleepError;
                        }
                        continue;
                    }
                    commitError(error);
                    throw error;
                }
            }
        })().then(resolveShared, rejectShared).finally(() => {
            if (record.promise === shared) {
                record.promise = undefined;
                record.rejectPromise = undefined;
                record.controller = undefined;
                record.waiters = undefined;
                record.previousState = undefined;
                record.invalidatedDuringFlight = false;
                // Settling makes the entry evictable: start its gcTime window and
                // let maxEntries reclaim older inactive entries.
                if (this.records.get(normalized) === record) {
                    this.touch(normalized, record);
                    // Exempt the just-settled entry: if subscribed entries hold the
                    // cap, evicting the result the caller just received would be
                    // surprising; the cap reasserts on the next operation.
                    this.enforceMaxEntries(normalized);
                }
            }
        });
        return joined;
    }
    setData(key, data) {
        const record = this.record(key);
        // A manual write supersedes any in-flight loader commit; the loader's
        // callers still receive its result, but it cannot overwrite this value
        // or wedge later fetches behind its settled promise.
        record.generation += 1;
        record.promise = undefined;
        record.rejectPromise = undefined;
        record.controller = undefined;
        record.waiters = undefined;
        record.previousState = undefined;
        record.invalidatedDuringFlight = false;
        record.state = { status: 'success', data, updatedAt: Date.now() };
        this.notify(record);
        this.enforceMaxEntries(normalizeKey(key));
        this.schedulePersist();
    }
    getData(key) {
        return this.getState(key).data;
    }
    invalidate(key) {
        const records = key === undefined
            ? Array.from(this.records.values())
            : [this.records.get(normalizeKey(key))].filter(Boolean);
        for (const record of records) {
            // Invalidation during a flight must survive the commit: the loaded
            // value is stored stale so the next staleTime fetch revalidates.
            if (record.promise)
                record.invalidatedDuringFlight = true;
            record.state = { ...record.state, updatedAt: 0 };
            this.notify(record);
        }
        this.schedulePersist();
    }
    invalidateQueries(key) {
        this.invalidate(key);
    }
    invalidateTag(tag) {
        for (const record of Array.from(this.records.values())) {
            if (!record.tags.has(tag))
                continue;
            if (record.promise)
                record.invalidatedDuringFlight = true;
            record.state = { ...record.state, updatedAt: 0 };
            this.notify(record);
        }
        this.schedulePersist();
    }
    invalidateTags(tags) {
        for (const tag of tags)
            this.invalidateTag(tag);
    }
    async revalidateTag(tag) {
        const jobs = [];
        for (const record of Array.from(this.records.values())) {
            if (!record.tags.has(tag) || !record.loader || record.promise)
                continue;
            jobs.push(this.fetch(record.key, record.loader, record.options));
        }
        await Promise.allSettled(jobs);
    }
    cancel(key) {
        const records = key === undefined
            ? Array.from(this.records.values())
            : [this.records.get(normalizeKey(key))].filter(Boolean);
        for (const record of records) {
            if (!record.promise && !record.controller)
                continue;
            const controller = record.controller;
            const rejectPromise = record.rejectPromise;
            const previousState = record.previousState;
            const invalidated = record.invalidatedDuringFlight;
            // Bump the generation so a loader that ignores the abort signal
            // cannot commit after cancellation, and reject waiters promptly.
            record.generation += 1;
            record.promise = undefined;
            record.rejectPromise = undefined;
            record.controller = undefined;
            record.waiters = undefined;
            record.previousState = undefined;
            record.invalidatedDuringFlight = false;
            controller?.abort();
            if (previousState) {
                record.state = { ...previousState, updatedAt: invalidated ? 0 : previousState.updatedAt };
                this.notify(record);
                this.schedulePersist();
            }
            rejectPromise?.(controller ? abortReason(controller.signal) : new DOMException('The operation was aborted', 'AbortError'));
        }
        for (const record of records) {
            const normalized = normalizeKey(record.key);
            if (this.records.get(normalized) === record)
                this.touch(normalized, record);
        }
        this.enforceMaxEntries();
    }
    mutate(variables, options) {
        // A pre-aborted mutation never starts or queues: no hooks, no
        // optimistic write, and it does not hold a queue slot.
        if (options.signal?.aborted)
            return Promise.reject(abortReason(options.signal));
        const queue = options.queue ?? (this.options.mutationQueue ? true : false);
        if (queue === false)
            return this.runMutation(variables, options);
        if (typeof queue === 'string' && queue.length === 0) {
            return Promise.reject(new TypeError('mutation queue scope must be a non-empty string'));
        }
        const queueKey = queue === true ? DEFAULT_MUTATION_QUEUE : queue;
        const previous = this.mutationQueues.get(queueKey) ?? Promise.resolve();
        let started = false;
        const result = previous.then(() => {
            started = true;
            // Aborted while queued: runMutation's pre-check rejects before any
            // hook or optimistic write, and the queue moves on.
            return this.runMutation(variables, options);
        });
        const tail = result.then(() => undefined, () => undefined);
        this.mutationQueues.set(queueKey, tail);
        void tail.then(() => {
            if (this.mutationQueues.get(queueKey) === tail)
                this.mutationQueues.delete(queueKey);
        });
        const signal = options.signal;
        if (!signal)
            return result;
        // Reject promptly when aborted while still queued. Once running, the
        // mutation's own abort handling (rollback, onError, onSettled) decides
        // when the caller settles, exactly as for unqueued mutations.
        return new Promise((resolve, reject) => {
            const abort = () => { if (!started)
                reject(abortReason(signal)); };
            signal.addEventListener('abort', abort, { once: true });
            result.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
        });
    }
    async runMutation(variables, options) {
        if (options.signal?.aborted)
            throw abortReason(options.signal);
        const { controller, dispose } = createController(options.signal);
        const optimistic = options.optimistic;
        const previousState = optimistic ? this.getState(optimistic.key) : undefined;
        const previous = previousState?.data;
        let context;
        let data;
        let error;
        let optimisticValue;
        let optimisticApplied = false;
        // Cleanup/notification hooks (rollback, onError, onSettled) must never
        // mask the mutation's own outcome; their failures are isolated like
        // listener failures. onSuccess stays part of the pipeline: its failure
        // rejects the mutation but never retries or rolls back the commit.
        const rollback = () => {
            if (!optimistic || !optimisticApplied)
                return;
            try {
                if (optimistic.rollback) {
                    this.setData(optimistic.key, optimistic.rollback(this.getData(optimistic.key), context, variables));
                }
                else if (this.getData(optimistic.key) === optimisticValue) {
                    // Only roll back our own optimistic value; a newer write (another
                    // mutation, a fetch, setData) must not be clobbered.
                    if (previousState && previousState.status === 'success') {
                        this.setData(optimistic.key, previous);
                    }
                    else {
                        // No previous data: restore idle instead of a fake success
                        // holding undefined, which staleTime fetches would serve.
                        const record = this.record(optimistic.key);
                        record.generation += 1;
                        record.state = { status: 'idle', data: undefined, updatedAt: 0 };
                        this.notify(record);
                    }
                }
            }
            catch (rollbackError) {
                console.error('OneKit mutation rollback failed:', rollbackError);
            }
        };
        const fail = async (caught) => {
            error = caught;
            rollback();
            try {
                await options.onError?.(caught, variables, context);
            }
            catch (onErrorError) {
                console.error('OneKit mutation onError failed:', onErrorError);
            }
            throw caught;
        };
        try {
            context = await options.onMutate?.(variables);
            if (optimistic) {
                optimisticValue = optimistic.update(previous, variables);
                optimisticApplied = true;
                this.setData(optimistic.key, optimisticValue);
            }
            const retry = options.retry;
            const maxRetries = typeof retry === 'number' ? Math.max(0, retry) : 0;
            let attempt = 0;
            while (true) {
                try {
                    if (controller.signal.aborted)
                        throw abortReason(controller.signal);
                    data = await options.mutationFn(variables, { signal: controller.signal });
                    break;
                }
                catch (caught) {
                    if (controller.signal.aborted)
                        return await fail(caught);
                    let canRetry = false;
                    try {
                        canRetry = typeof retry === 'function' ? retry(attempt, caught) : attempt < maxRetries;
                    }
                    catch (predicateError) {
                        console.error('OneKit mutation retry predicate failed:', predicateError);
                    }
                    if (!canRetry)
                        return await fail(caught);
                    attempt += 1;
                    let wait;
                    try {
                        wait = typeof options.retryDelay === 'function' ? options.retryDelay(attempt, caught) : (options.retryDelay ?? 0);
                    }
                    catch (delayError) {
                        console.error('OneKit mutation retryDelay failed:', delayError);
                        return await fail(caught);
                    }
                    try {
                        await sleep(wait, controller.signal);
                    }
                    catch (sleepError) {
                        // Aborted during backoff: still roll back and run onError.
                        return await fail(sleepError);
                    }
                }
            }
            error = undefined;
            await options.onSuccess?.(data, variables, context);
            return data;
        }
        catch (caught) {
            if (error === undefined)
                error = caught;
            throw caught;
        }
        finally {
            try {
                await options.onSettled?.(data, error, variables, context);
            }
            catch (settledError) {
                console.error('OneKit mutation onSettled failed:', settledError);
            }
            finally {
                dispose();
            }
        }
    }
    remove(key) {
        this.cancel(key);
        const normalized = normalizeKey(key);
        const record = this.records.get(normalized);
        if (record)
            this.clearGcTimer(record);
        this.records.delete(normalized);
        this.schedulePersist();
    }
    clear() {
        this.cancel();
        for (const record of this.records.values())
            this.clearGcTimer(record);
        this.records.clear();
        this.schedulePersist();
    }
    /** Re-fetch queries with remembered loaders after focus or reconnect. */
    async revalidate(reason = 'manual') {
        const jobs = [];
        for (const record of Array.from(this.records.values())) {
            if (!record.loader || record.promise)
                continue;
            jobs.push(this.fetchFromRecord(record, reason));
        }
        await Promise.allSettled(jobs);
    }
    /** Remove browser event listeners and flush the last pending persistence update. */
    dispose() {
        this.disposed = true;
        for (const record of this.records.values())
            this.clearGcTimer(record);
        for (const cleanup of this.cleanupListeners.splice(0))
            cleanup();
        if (this.persistTimer) {
            clearTimeout(this.persistTimer);
            this.persistTimer = undefined;
            void this.persistNow();
        }
    }
    /** Export settled query states for a trusted SSR-to-client handoff. */
    dehydrate() {
        return {
            queries: Array.from(this.records.entries())
                .filter(([, record]) => record.state.status === 'success' || record.state.status === 'error')
                .map(([key, record]) => ({
                key,
                // Error states are serialized JSON-safely (see serializeQueryError)
                // so SSR payload creation and persistence never see a raw Error.
                state: record.state.status === 'error'
                    ? { ...record.state, error: serializeQueryError(record.state.error) }
                    : { ...record.state },
                ...(record.tags.size ? { tags: [...record.tags] } : {}),
            })),
        };
    }
    /** Restore dehydrated states without executing loaders or notifying listeners. */
    hydrate(snapshot) {
        this.hydrateInternal(snapshot, { notify: false, onlyNewer: false });
    }
    hydrateInternal(snapshot, options) {
        if (!snapshot || !Array.isArray(snapshot.queries))
            return;
        for (const entry of snapshot.queries) {
            if (!entry || typeof entry.key !== 'string' || !entry.state || typeof entry.state !== 'object')
                continue;
            const state = entry.state;
            if (!['idle', 'pending', 'success', 'error'].includes(state.status))
                continue;
            const originalKey = legacyKey(entry.key);
            const normalized = normalizeKey(originalKey);
            const existing = this.records.get(normalized);
            const updatedAt = typeof state.updatedAt === 'number' && Number.isFinite(state.updatedAt) ? state.updatedAt : 0;
            if (options.onlyNewer && existing
                && (existing.promise || (existing.state.status !== 'idle' && existing.state.updatedAt >= updatedAt))) {
                // Async persistence restore must not overwrite fresher local state
                // or an in-flight load that started after construction.
                continue;
            }
            const record = existing ?? {
                key: originalKey,
                generation: 0,
                state: { status: 'idle', updatedAt: 0 },
                tags: new Set(),
                listeners: new Set(),
            };
            // Hydration supersedes an in-flight load: abort it so its commit (or
            // its side effects) cannot land after the restored state.
            const controller = record.controller;
            const rejectPromise = record.rejectPromise;
            record.generation = (record.generation ?? 0) + 1;
            record.promise = undefined;
            record.rejectPromise = undefined;
            record.controller = undefined;
            record.waiters = undefined;
            record.previousState = undefined;
            record.invalidatedDuringFlight = false;
            controller?.abort();
            if (controller)
                rejectPromise?.(abortReason(controller.signal));
            // Dehydrate only emits settled states; a pending entry (hand-built or
            // legacy) must not strand the query in `pending` with no loader.
            const status = state.status === 'pending'
                ? (state.data === undefined ? 'idle' : 'success')
                : state.status;
            record.state = {
                ...state,
                status,
                updatedAt,
                ...(status === 'error' ? { error: deserializeQueryError(state.error) } : {}),
            };
            if (Array.isArray(entry.tags))
                for (const tag of entry.tags)
                    if (typeof tag === 'string' && tag)
                        record.tags.add(tag);
            this.records.set(normalized, record);
            this.touch(normalized, record);
            if (options.notify)
                this.notify(record);
        }
        this.enforceMaxEntries();
        this.schedulePersist();
    }
    async fetchFromRecord(record, _reason) {
        if (!record.loader)
            return undefined;
        return this.fetch(record.key, record.loader, record.options);
    }
    restorePersisted() {
        const persistence = this.options.persistence;
        if (!persistence)
            return;
        try {
            const value = persistence.storage.getItem(persistence.key ?? 'onekit-query-cache');
            Promise.resolve(value).then(serialized => {
                if (!serialized || this.disposed)
                    return;
                const snapshot = JSON.parse(serialized);
                if (!snapshot || !Array.isArray(snapshot.queries))
                    return;
                if (persistence.maxAge !== undefined) {
                    const now = Date.now();
                    snapshot.queries = snapshot.queries.filter(query => query?.state
                        && typeof query.state.updatedAt === 'number'
                        && now - query.state.updatedAt <= persistence.maxAge);
                }
                // Restore arrives asynchronously, possibly after subscribers mounted
                // and fresher local writes landed: notify existing listeners, but
                // never overwrite newer local state (unlike explicit hydrate()).
                this.hydrateInternal(snapshot, { notify: true, onlyNewer: true });
            }).catch(() => undefined);
        }
        catch {
            // Persistence is best-effort and must never break app startup.
        }
    }
    schedulePersist() {
        if (!this.options.persistence || this.disposed)
            return;
        if (this.persistTimer)
            return;
        this.persistTimer = setTimeout(() => {
            this.persistTimer = undefined;
            void this.persistNow();
        }, 0);
    }
    async persistNow() {
        const persistence = this.options.persistence;
        if (!persistence)
            return;
        try {
            const serialized = JSON.stringify(this.dehydrate());
            await persistence.storage.setItem(persistence.key ?? 'onekit-query-cache', serialized);
        }
        catch {
            // Non-serializable query data and storage failures are ignored rather than breaking rendering.
        }
    }
    notify(record) {
        // Snapshot + membership check: a listener unsubscribed by an earlier
        // listener in this round is skipped, and one subscribed during this
        // round first fires on the next change. Each listener gets its own
        // state copy so it cannot corrupt the cache or other listeners' view.
        for (const listener of Array.from(record.listeners)) {
            if (!record.listeners.has(listener))
                continue;
            try {
                listener({ ...record.state });
            }
            catch (error) {
                console.error('OneKit query listener failed:', error);
            }
        }
    }
}
/**
 * Connect a QueryClient to an application-controlled cross-tab invalidation channel.
 *
 * Only normalized query keys are broadcast; cached data and errors never leave the
 * current tab. The helper is safe when BroadcastChannel is unavailable and accepts
 * a compatible custom channel for tests or other runtimes.
 */
function createQueryBroadcastSync(client, options = {}) {
    const channel = options.channel ?? (typeof globalThis !== 'undefined' && typeof globalThis.BroadcastChannel === 'function'
        ? new globalThis.BroadcastChannel(options.channelName ?? 'onekit-query-sync')
        : undefined);
    const ownedChannel = channel !== undefined && options.channel === undefined;
    const source = `onekit-query-${Math.random().toString(36).slice(2)}`;
    const onMessage = (event) => {
        const message = event.data;
        if (!message || typeof message !== 'object')
            return;
        const payload = message;
        if (payload.source === source)
            return;
        if (payload.type === 'invalidate') {
            if (payload.key !== undefined && typeof payload.key !== 'string')
                return;
            client.invalidate(payload.key === undefined ? undefined : legacyKey(payload.key));
        }
        else if (payload.type === 'invalidate-tag' && typeof payload.tag === 'string') {
            client.invalidateTag(payload.tag);
        }
    };
    channel?.addEventListener('message', onMessage);
    return {
        available: channel !== undefined,
        publishInvalidate(key) {
            if (!channel)
                return;
            try {
                channel.postMessage({
                    source,
                    type: 'invalidate',
                    key: key === undefined ? undefined : normalizeKey(key),
                });
            }
            catch {
                // Broadcast failures are isolated from application state and rendering.
            }
        },
        publishInvalidateTag(tag) {
            if (!channel || !tag)
                return;
            try {
                channel.postMessage({ source, type: 'invalidate-tag', tag });
            }
            catch {
                // Broadcast failures are isolated from application state and rendering.
            }
        },
        dispose() {
            channel?.removeEventListener('message', onMessage);
            if (ownedChannel)
                channel?.close?.();
        },
    };
}
function createQueryClient(options = {}) {
    return new QueryClient(options);
}

export { QueryClient, createIndexedDBQueryStorage, createQueryBroadcastSync, createQueryClient };
//# sourceMappingURL=query.js.map
