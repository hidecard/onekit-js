// OneKit DevTools foundation: opt-in, browser/SSR-safe event inspection.
//
// Everything that leaves this module (history, listener events, inspector
// snapshots) passes through `devToolsSnapshot`: cycles become markers,
// secret-looking keys are redacted, and depth/breadth/string size are
// bounded, so inspecting app state can neither leak credentials nor blow
// up on huge or self-referential values.
const DEVTOOLS_SNAPSHOT_DEFAULTS = {
    maxDepth: 8,
    maxEntries: 100,
    maxStringLength: 1024,
};
/** Upper bound for `historySize`, however large a value is requested. */
const DEVTOOLS_MAX_HISTORY_SIZE = 10000;
const DEFAULT_HISTORY_SIZE = 100;
const DEFAULT_GLOBAL_NAME = '__ONEKIT_DEVTOOLS__';
let enabled = false;
let historySize = DEFAULT_HISTORY_SIZE;
let nextTargetId = 1;
let nextEffectId = 1;
let installedGlobalName = null;
let snapshotOptions;
const targetIds = new WeakMap();
const effectIds = new WeakMap();
const listeners = new Set();
const history = [];
const inspectors = new Map();
const resources = new Map();
const dependencies = new Map();
const profiler = new Map();
const scopeIds = new WeakMap();
let nextScopeId = 1;
function clampHistorySize(value) {
    if (value === undefined || !Number.isFinite(value))
        return DEFAULT_HISTORY_SIZE;
    return Math.min(DEVTOOLS_MAX_HISTORY_SIZE, Math.max(1, Math.floor(value)));
}
function addListener(listener, options) {
    const record = {
        listener,
        types: options?.types && options.types.length > 0 ? new Set(options.types) : null,
    };
    listeners.add(record);
    return () => { listeners.delete(record); };
}
function isDevToolsEnabled() {
    return enabled;
}
function enableDevTools(options = {}) {
    enabled = true;
    historySize = clampHistorySize(options.historySize);
    snapshotOptions = options.snapshot;
    while (history.length > historySize)
        history.shift();
    const bridge = {
        get enabled() { return enabled; },
        subscribe(listener, subscribeOptions) {
            return addListener(listener, subscribeOptions);
        },
        getHistory() {
            // History is already sanitized; clone it exactly so callers cannot
            // mutate stored events (and strings are not truncated twice).
            return history.map(event => cloneSanitized(event));
        },
        clearHistory() {
            history.length = 0;
        },
        getMetadata() {
            return {
                enabled,
                historySize,
                eventCount: history.length,
                listenerCount: listeners.size,
                inspectorCount: inspectors.size,
                profilerEntryCount: profiler.size
            };
        },
        getInspectors() {
            const result = {};
            inspectors.forEach((record, name) => {
                try {
                    result[name] = devToolsSnapshot(record.provider(), snapshotOptions);
                }
                catch {
                    result[name] = { error: 'inspector failed' };
                }
            });
            result.resources = getResourceGraph();
            result.dependencies = getDependencyGraph();
            return result;
        },
        getResourceGraph() {
            return getResourceGraph();
        },
        getDependencyGraph() {
            return getDependencyGraph();
        },
        getProfilerSummary() {
            return getDevToolsProfilerSummary();
        },
        clearProfiler() {
            clearDevToolsProfiler();
        },
        measure(name, task) {
            return measureDevTools(name, task);
        },
        dispose() {
            enabled = false;
            listeners.clear();
            history.length = 0;
            resources.clear();
            dependencies.clear();
            profiler.clear();
            snapshotOptions = undefined;
            inspectors.forEach((record, name) => {
                if (record.session)
                    inspectors.delete(name);
            });
            if (installedGlobalName && typeof window !== 'undefined') {
                delete window[installedGlobalName];
            }
            installedGlobalName = null;
        }
    };
    if (options.installGlobal && typeof window !== 'undefined') {
        const globalName = options.globalName ?? DEFAULT_GLOBAL_NAME;
        if (installedGlobalName && installedGlobalName !== globalName) {
            delete window[installedGlobalName];
        }
        window[globalName] = bridge;
        installedGlobalName = globalName;
    }
    return bridge;
}
function measureDevTools(name, task) {
    const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    const startedAt = now();
    try {
        const result = task();
        if (result && typeof result.then === 'function') {
            return Promise.resolve(result).then(value => {
                emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'success' });
                return value;
            }, error => {
                emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'error' });
                throw error;
            });
        }
        emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'success' });
        return result;
    }
    catch (error) {
        emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'error' });
        throw error;
    }
}
/**
 * Profiler aggregates for measures recorded while DevTools was enabled,
 * in first-seen name order. Returns detached copies.
 */
function getDevToolsProfilerSummary() {
    return Array.from(profiler.values(), entry => ({ ...entry }));
}
function clearDevToolsProfiler() {
    profiler.clear();
}
function recordProfilerMeasure(name, duration, status) {
    if (!Number.isFinite(duration) || duration < 0)
        return;
    const safeName = name.length > 256 ? `${name.slice(0, 256)}…[truncated]` : name;
    const existing = profiler.get(safeName);
    if (!existing) {
        profiler.set(safeName, {
            name: safeName,
            count: 1,
            totalDuration: duration,
            minDuration: duration,
            maxDuration: duration,
            averageDuration: duration,
            lastDuration: duration,
            successCount: status === 'success' ? 1 : 0,
            errorCount: status === 'error' ? 1 : 0,
            lastStatus: status,
        });
        return;
    }
    existing.count += 1;
    existing.totalDuration += duration;
    existing.minDuration = Math.min(existing.minDuration, duration);
    existing.maxDuration = Math.max(existing.maxDuration, duration);
    existing.averageDuration = existing.totalDuration / existing.count;
    existing.lastDuration = duration;
    if (status === 'success')
        existing.successCount += 1;
    else
        existing.errorCount += 1;
    existing.lastStatus = status;
}
function recordDevToolsError(error, context = 'Unknown') {
    const normalized = error instanceof Error ? error : new Error(String(error));
    emitDevToolsEvent({
        type: 'runtime:error',
        context,
        error: {
            name: normalized.name || 'Error',
            message: normalized.message,
            ...(normalized.stack ? { stack: normalized.stack } : {})
        }
    });
}
function onDevToolsEvent(listener, options) {
    return addListener(listener, options);
}
function getDevToolsTargetId(target) {
    const existing = targetIds.get(target);
    if (existing)
        return existing;
    const id = nextTargetId++;
    targetIds.set(target, id);
    return id;
}
function getDevToolsScopeId(scope) {
    const existing = scopeIds.get(scope);
    if (existing)
        return existing;
    const id = nextScopeId++;
    scopeIds.set(scope, id);
    return id;
}
/**
 * Register a named inspector provider shown by `bridge.getInspectors()`.
 * Inspectors registered while DevTools is enabled are session inspectors
 * and are removed by `dispose()`; ones registered while disabled (the
 * built-in component/store inspectors) persist across dispose/re-enable.
 * Returns an unregister function for this provider.
 */
function registerDevToolsInspector(name, provider) {
    const existing = inspectors.get(name);
    inspectors.set(name, { provider, session: existing ? existing.session : enabled });
    return () => {
        if (inspectors.get(name)?.provider === provider)
            inspectors.delete(name);
    };
}
function getDevToolsEffectId(effect) {
    const existing = effectIds.get(effect);
    if (existing)
        return existing;
    const id = nextEffectId++;
    effectIds.set(effect, id);
    return id;
}
function registerDevToolsResource(resource) {
    if (!enabled)
        return;
    resources.set(resource.resourceId, resource);
}
function disposeDevToolsResource(resourceId) {
    resources.delete(resourceId);
    dependencies.delete(resourceId);
}
function recordDevToolsDependency(effectId, targetId, key) {
    if (!enabled)
        return;
    const effectDependencies = dependencies.get(effectId) ?? new Map();
    const dependency = { effectId, targetId, key };
    effectDependencies.set(`${targetId}:${key}`, dependency);
    dependencies.set(effectId, effectDependencies);
}
function clearDevToolsDependencies(effectId) {
    dependencies.delete(effectId);
}
function getDependencyGraph() {
    return Array.from(dependencies.values()).flatMap(items => Array.from(items.values(), item => devToolsSnapshot(item, snapshotOptions)));
}
function getResourceGraph() {
    return Array.from(resources.values(), resource => devToolsSnapshot(resource, snapshotOptions));
}
/* ------------------------------------------------------------------ */
/* Safe snapshot                                                       */
/* ------------------------------------------------------------------ */
const SECRET_KEY_PARTS = [
    'password', 'passwd', 'secret', 'token', 'apikey', 'authorization',
    'cookie', 'credential', 'privatekey', 'sessionkey', 'sessionid',
    'accesskey', 'clientsecret', 'refreshtoken', 'accesstoken', 'authkey',
];
function normalizeKey(key) {
    return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}
function isSecretKey(key, extra) {
    const normalized = normalizeKey(key);
    if (!normalized)
        return false;
    if (extra.has(normalized))
        return true;
    if (normalized === 'auth' || normalized === 'pwd')
        return true;
    return SECRET_KEY_PARTS.some(part => normalized.includes(part));
}
function resolveSnapshotOptions(options) {
    const bound = (value, fallback) => value === undefined || !Number.isFinite(value) ? fallback : Math.max(0, Math.floor(value));
    return {
        maxDepth: bound(options?.maxDepth, DEVTOOLS_SNAPSHOT_DEFAULTS.maxDepth),
        maxEntries: bound(options?.maxEntries, DEVTOOLS_SNAPSHOT_DEFAULTS.maxEntries),
        maxStringLength: bound(options?.maxStringLength, DEVTOOLS_SNAPSHOT_DEFAULTS.maxStringLength),
        redactKeys: new Set((options?.redactKeys ?? []).map(normalizeKey)),
        disableRedaction: options?.disableRedaction === true,
    };
}
function truncateString(value, maxLength) {
    if (value.length <= maxLength)
        return value;
    return `${value.slice(0, maxLength)}…[truncated ${value.length - maxLength} chars]`;
}
function setOwn(target, key, value) {
    // defineProperty so '__proto__' & friends become plain data properties
    // instead of mutating the snapshot's prototype.
    Object.defineProperty(target, key, {
        value, enumerable: true, writable: true, configurable: true,
    });
}
function sanitize(value, options, depth, ancestors) {
    if (typeof value === 'string')
        return truncateString(value, options.maxStringLength);
    if (typeof value === 'number') {
        if (Number.isNaN(value))
            return '[NaN]';
        if (value === Number.POSITIVE_INFINITY)
            return '[Infinity]';
        if (value === Number.NEGATIVE_INFINITY)
            return '[-Infinity]';
        return value;
    }
    if (typeof value === 'bigint')
        return { __onekitType: 'BigInt', value: String(value) };
    if (typeof value === 'symbol')
        return `[${String(value)}]`;
    if (typeof value === 'function') {
        return `[Function ${value.name || 'anonymous'}]`;
    }
    if (value === null || typeof value !== 'object')
        return value;
    if (ancestors.has(value))
        return '[Circular]';
    if (depth >= options.maxDepth)
        return '[MaxDepth]';
    if (value instanceof Date) {
        const time = value.getTime();
        return { __onekitType: 'Date', value: Number.isNaN(time) ? 'Invalid Date' : value.toISOString() };
    }
    if (value instanceof RegExp)
        return { __onekitType: 'RegExp', value: String(value) };
    if (value instanceof Error) {
        return {
            __onekitType: 'Error',
            name: value.name || 'Error',
            message: truncateString(value.message, options.maxStringLength),
            ...(value.stack ? { stack: truncateString(value.stack, options.maxStringLength) } : {}),
        };
    }
    if (typeof Promise !== 'undefined' && value instanceof Promise) {
        return { __onekitType: 'Promise' };
    }
    if (value instanceof WeakMap)
        return { __onekitType: 'WeakMap' };
    if (value instanceof WeakSet)
        return { __onekitType: 'WeakSet' };
    if (typeof Node !== 'undefined' && value instanceof Node) {
        const node = value;
        return {
            __onekitType: node.nodeType === 1 ? 'Element' : 'Node',
            nodeName: node.nodeName,
            ...(node.tagName ? { tagName: node.tagName } : {}),
            ...(node.id ? { id: truncateString(node.id, options.maxStringLength) } : {}),
            ...(typeof node.className === 'string' && node.className
                ? { className: truncateString(node.className, options.maxStringLength) }
                : {}),
        };
    }
    if (value instanceof ArrayBuffer) {
        return { __onekitType: 'ArrayBuffer', byteLength: value.byteLength };
    }
    if (ArrayBuffer.isView(value)) {
        const view = value;
        const result = {
            __onekitType: value.constructor?.name || 'TypedArray',
            byteLength: value.byteLength,
        };
        if (typeof view.length === 'number') {
            result.length = view.length;
            result.values = Array.from(value, item => sanitize(item, options, depth + 1, ancestors)).slice(0, options.maxEntries);
        }
        return result;
    }
    ancestors.add(value);
    try {
        if (Array.isArray(value)) {
            const result = [];
            const kept = Math.min(value.length, options.maxEntries);
            for (let index = 0; index < kept; index += 1) {
                let item;
                try {
                    item = value[index];
                }
                catch {
                    result.push('[Unreadable]');
                    continue;
                }
                result.push(sanitize(item, options, depth + 1, ancestors));
            }
            if (value.length > kept)
                result.push(`[Truncated ${value.length - kept} more]`);
            return result;
        }
        if (value instanceof Map) {
            const entries = [];
            let seen = 0;
            value.forEach((entryValue, entryKey) => {
                if (seen >= options.maxEntries)
                    return;
                seen += 1;
                const redacted = !options.disableRedaction
                    && typeof entryKey === 'string'
                    && isSecretKey(entryKey, options.redactKeys);
                entries.push([
                    sanitize(entryKey, options, depth + 1, ancestors),
                    redacted ? '[Redacted]' : sanitize(entryValue, options, depth + 1, ancestors),
                ]);
            });
            if (value.size > seen)
                entries.push(`[Truncated ${value.size - seen} more]`);
            return { __onekitType: 'Map', entries };
        }
        if (value instanceof Set) {
            const values = [];
            let seen = 0;
            value.forEach(item => {
                if (seen >= options.maxEntries)
                    return;
                seen += 1;
                values.push(sanitize(item, options, depth + 1, ancestors));
            });
            if (value.size > seen)
                values.push(`[Truncated ${value.size - seen} more]`);
            return { __onekitType: 'Set', values };
        }
        const result = {};
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== null && prototype !== Object.prototype) {
            const typeName = value.constructor?.name;
            if (typeName && typeName !== 'Object')
                setOwn(result, '__onekitType', typeName);
        }
        const keys = Object.keys(value);
        const kept = keys.slice(0, options.maxEntries);
        kept.forEach(key => {
            if (!options.disableRedaction && isSecretKey(key, options.redactKeys)) {
                setOwn(result, key, '[Redacted]');
                return;
            }
            let property;
            try {
                property = value[key];
            }
            catch {
                setOwn(result, key, '[Unreadable]');
                return;
            }
            setOwn(result, key, sanitize(property, options, depth + 1, ancestors));
        });
        if (keys.length > kept.length) {
            setOwn(result, '__onekitTruncated', `[Truncated ${keys.length - kept.length} more]`);
        }
        return result;
    }
    finally {
        ancestors.delete(value);
    }
}
/**
 * Detached, JSON-safe snapshot of a value for inspection: cycles become
 * `'[Circular]'`, secret-looking keys are `'[Redacted]'`, depth/breadth/
 * string length are bounded (see {@link DevToolsSnapshotOptions}), and
 * non-plain values (Date, Map, Set, Error, BigInt, functions, DOM nodes,
 * class instances, ...) get tagged representations instead of `{}`.
 * Shared non-circular references are duplicated, never aliased.
 *
 * The legacy second argument (a `WeakMap` of seen objects) is still
 * accepted for compatibility but no longer needed.
 */
function devToolsSnapshot(value, options) {
    const resolved = resolveSnapshotOptions(options instanceof WeakMap ? undefined : options);
    return sanitize(value, resolved, 0, new Set());
}
function cloneSanitized(value) {
    return sanitize(value, {
        maxDepth: Number.MAX_SAFE_INTEGER,
        maxEntries: Number.MAX_SAFE_INTEGER,
        maxStringLength: Number.MAX_SAFE_INTEGER,
        redactKeys: new Set(),
        disableRedaction: true,
    }, 0, new Set());
}
function emitDevToolsEvent(event) {
    if (!enabled)
        return;
    if (event.type === 'performance:measure') {
        recordProfilerMeasure(event.name, event.duration, event.status);
    }
    // A trigger on a secret-named property must not leak its values even
    // though the event's own keys (`oldValue`/`newValue`) look harmless.
    const resolved = resolveSnapshotOptions(snapshotOptions);
    const source = event.type === 'reactive:trigger'
        && !resolved.disableRedaction
        && isSecretKey(event.key, resolved.redactKeys)
        ? { ...event, oldValue: '[Redacted]', newValue: '[Redacted]' }
        : event;
    history.push(sanitize(source, resolved, 0, new Set()));
    while (history.length > historySize)
        history.shift();
    // Each listener receives its own sanitized copy: raw values never reach
    // listeners, and one listener mutating its event affects nobody else.
    Array.from(listeners).forEach(record => {
        if (record.types && !record.types.has(event.type))
            return;
        try {
            record.listener(sanitize(source, resolved, 0, new Set()));
        }
        catch {
            // DevTools must never break application execution.
        }
    });
}

export { DEVTOOLS_MAX_HISTORY_SIZE, DEVTOOLS_SNAPSHOT_DEFAULTS, clearDevToolsDependencies, clearDevToolsProfiler, devToolsSnapshot, disposeDevToolsResource, emitDevToolsEvent, enableDevTools, getDependencyGraph, getDevToolsEffectId, getDevToolsProfilerSummary, getDevToolsScopeId, getDevToolsTargetId, getResourceGraph, isDevToolsEnabled, measureDevTools, onDevToolsEvent, recordDevToolsDependency, recordDevToolsError, registerDevToolsInspector, registerDevToolsResource };
//# sourceMappingURL=devtools.js.map
