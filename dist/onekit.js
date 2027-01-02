(function (global, factory) {
    typeof exports === 'object' && typeof module !== 'undefined' ? factory(exports) :
    typeof define === 'function' && define.amd ? define(['exports'], factory) :
    (global = typeof globalThis !== 'undefined' ? globalThis : global || self, factory(global.OneKit = {}));
})(this, (function (exports) { 'use strict';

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
    function normalizeKey$1(key) {
        return key.toLowerCase().replace(/[^a-z0-9]/g, '');
    }
    function isSecretKey(key, extra) {
        const normalized = normalizeKey$1(key);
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
            redactKeys: new Set((options?.redactKeys ?? []).map(normalizeKey$1)),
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
    function sanitize$2(value, options, depth, ancestors) {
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
                result.values = Array.from(value, item => sanitize$2(item, options, depth + 1, ancestors)).slice(0, options.maxEntries);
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
                    result.push(sanitize$2(item, options, depth + 1, ancestors));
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
                        sanitize$2(entryKey, options, depth + 1, ancestors),
                        redacted ? '[Redacted]' : sanitize$2(entryValue, options, depth + 1, ancestors),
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
                    values.push(sanitize$2(item, options, depth + 1, ancestors));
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
                setOwn(result, key, sanitize$2(property, options, depth + 1, ancestors));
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
        return sanitize$2(value, resolved, 0, new Set());
    }
    function cloneSanitized(value) {
        return sanitize$2(value, {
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
        history.push(sanitize$2(source, resolved, 0, new Set()));
        while (history.length > historySize)
            history.shift();
        // Each listener receives its own sanitized copy: raw values never reach
        // listeners, and one listener mutating its event affects nobody else.
        Array.from(listeners).forEach(record => {
            if (record.types && !record.types.has(event.type))
                return;
            try {
                record.listener(sanitize$2(source, resolved, 0, new Set()));
            }
            catch {
                // DevTools must never break application execution.
            }
        });
    }

    // Error handling system
    let errorReporter = null;
    function toError(error) {
        return error instanceof Error ? error : new Error(String(error));
    }
    function setErrorReporter(reporter) {
        const previous = errorReporter;
        errorReporter = reporter;
        return () => { errorReporter = previous; };
    }
    function createErrorReport(error, context = 'Unknown') {
        const normalized = toError(error);
        return {
            context,
            error: {
                name: normalized.name || 'Error',
                message: normalized.message,
                ...(normalized.stack ? { stack: normalized.stack } : {})
            }
        };
    }
    function errorHandler(error, context = 'Unknown') {
        console.error(`OneKit Error [${context}]:`, error);
        const report = createErrorReport(error, context);
        recordDevToolsError(error, context);
        try {
            errorReporter?.(report);
        }
        catch {
            // User-provided reporters must never break application execution.
        }
        // Dispatch a custom error event only when a DOM is available.
        if (typeof document !== 'undefined' && typeof CustomEvent !== 'undefined') {
            const event = new CustomEvent('onekit-error', {
                detail: { error, context, report },
                bubbles: true,
                cancelable: true
            });
            document.dispatchEvent(event);
        }
        return null;
    }
    // Safe method wrapper
    function safeMethod(method) {
        return function (...args) {
            try {
                return method.apply(this, args);
            }
            catch (error) {
                errorHandler(error, method.name);
                return this; // Return this for method chaining
            }
        };
    }
    function createErrorBoundary(options) {
        const state = { error: null, pending: false };
        let runToken = 0;
        const reset = () => {
            runToken += 1;
            state.error = null;
            state.pending = false;
        };
        const report = (error, context) => {
            const normalized = toError(error);
            state.error = normalized;
            options.onError?.(normalized, context);
            errorHandler(normalized, context);
            return normalized;
        };
        const run = (work, context = 'boundary') => {
            runToken += 1;
            try {
                state.error = null;
                return work();
            }
            catch (error) {
                throw report(error, context);
            }
        };
        const runAsync = async (work, context = 'boundary') => {
            const token = ++runToken;
            state.pending = true;
            state.error = null;
            try {
                const value = await work();
                return value;
            }
            catch (error) {
                if (token !== runToken)
                    throw toError(error);
                throw report(error, context);
            }
            finally {
                if (token === runToken)
                    state.pending = false;
            }
        };
        const render = (work, context = 'render') => {
            try {
                return run(work, context);
            }
            catch (error) {
                return options.fallback(toError(error), reset);
            }
        };
        const renderAsync = async (work, context = 'render') => {
            try {
                return await runAsync(work, context);
            }
            catch (error) {
                return options.fallback(toError(error), reset);
            }
        };
        return { state, run, runAsync, render, renderAsync, reset };
    }
    function createLoadingBoundary() {
        const state = { error: null, pending: false };
        let value;
        let runToken = 0;
        const run = async (work) => {
            const token = ++runToken;
            state.pending = true;
            state.error = null;
            try {
                const nextValue = await work();
                if (token === runToken)
                    value = nextValue;
                return nextValue;
            }
            catch (error) {
                if (token === runToken)
                    state.error = toError(error);
                throw toError(error);
            }
            finally {
                if (token === runToken)
                    state.pending = false;
            }
        };
        const render = (loading, ready) => state.pending ? loading : (value ?? ready);
        return { state, run, render };
    }

    let activeScope = null;
    const activeScopes = new Set();
    let leakTimer;
    class ScopeImpl {
        parent;
        createdAt = Date.now();
        id = getDevToolsScopeId(this);
        cleanups = new Set();
        children = new Set();
        disposedState = false;
        constructor(detached = false) {
            this.parent = detached ? null : activeScope;
            if (this.parent instanceof ScopeImpl)
                this.parent.children.add(this);
            activeScopes.add(this);
            emitDevToolsEvent({ type: 'scope:lifecycle', scopeId: this.id, phase: 'create' });
        }
        get disposed() { return this.disposedState; }
        run(fn) {
            if (this.disposedState)
                throw new Error('[OneKit] Cannot run a disposed scope');
            const previous = activeScope;
            activeScope = this;
            try {
                return fn();
            }
            finally {
                activeScope = previous;
            }
        }
        add(dispose) {
            if (this.disposedState) {
                dispose();
                return () => undefined;
            }
            let active = true;
            const wrapped = () => {
                if (!active)
                    return;
                active = false;
                this.cleanups.delete(wrapped);
                dispose();
            };
            this.cleanups.add(wrapped);
            return wrapped;
        }
        diagnostics() {
            return {
                id: this.id,
                disposed: this.disposedState,
                createdAt: this.createdAt,
                ageMs: Math.max(0, Date.now() - this.createdAt),
                cleanupCount: this.cleanups.size,
                childCount: this.children.size,
            };
        }
        dispose() {
            if (this.disposedState)
                return;
            this.disposedState = true;
            for (const child of Array.from(this.children))
                child.dispose();
            this.children.clear();
            for (const cleanup of Array.from(this.cleanups).reverse()) {
                try {
                    cleanup();
                }
                catch (error) {
                    console.warn('[OneKit] Scope cleanup failed', error);
                }
            }
            this.cleanups.clear();
            activeScopes.delete(this);
            if (this.parent instanceof ScopeImpl)
                this.parent.children.delete(this);
            emitDevToolsEvent({ type: 'scope:lifecycle', scopeId: this.id, phase: 'dispose' });
        }
    }
    function effectScope(detached = false) { return new ScopeImpl(detached); }
    function getCurrentScope() { return activeScope; }
    function onScopeDispose(dispose) {
        if (!activeScope)
            return () => undefined;
        return activeScope.add(dispose);
    }
    function withScope(fn, detached = false) {
        const scope = effectScope(detached);
        return { value: scope.run(fn), scope };
    }
    function registerDisposable(resource) {
        const dispose = resource.dispose ?? resource.stop ?? resource.unsubscribe;
        if (dispose)
            onScopeDispose(() => dispose.call(resource));
        return resource;
    }
    function getActiveScopeDiagnostics() {
        return Array.from(activeScopes, (scope) => scope.diagnostics());
    }
    function enableScopeLeakWarnings(options = {}) {
        disableScopeLeakWarnings();
        const thresholdMs = Math.max(1_000, options.thresholdMs ?? 60_000);
        const intervalMs = Math.max(1_000, options.intervalMs ?? 30_000);
        const warn = () => {
            for (const scope of activeScopes) {
                const diagnostics = scope.diagnostics();
                if (diagnostics.ageMs < thresholdMs || diagnostics.cleanupCount === 0)
                    continue;
                const message = `[OneKit] Scope ${diagnostics.id} has been active for ${diagnostics.ageMs}ms with ${diagnostics.cleanupCount} pending cleanup(s)`;
                if (options.onWarning)
                    options.onWarning(diagnostics);
                else
                    console.warn(message, diagnostics);
                emitDevToolsEvent({ type: 'scope:lifecycle', scopeId: diagnostics.id, phase: 'create' });
            }
        };
        leakTimer = setInterval(warn, intervalMs);
        return disableScopeLeakWarnings;
    }
    function disableScopeLeakWarnings() {
        if (leakTimer !== undefined)
            clearInterval(leakTimer);
        leakTimer = undefined;
    }

    const DEFAULT_SECURITY_CONFIG = {
        ALLOWED_TAGS: [
            'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            'ul', 'ol', 'li', 'a', 'img', 'br', 'strong', 'em', 'b', 'i',
            'table', 'thead', 'tbody', 'tr', 'th', 'td', 'input', 'button',
            'main', 'section', 'article', 'header', 'footer', 'nav', 'aside',
            'form', 'label', 'select', 'option', 'textarea', 'output'
        ],
        ALLOWED_ATTRIBUTES: [
            'id', 'class', 'style', 'href', 'src', 'alt', 'title', 'type',
            'name', 'value', 'placeholder', 'disabled', 'checked', 'selected',
            'width', 'height', 'colspan', 'rowspan', 'role', 'tabindex', 'target', 'rel', 'aria-*', 'inputmode', 'data-*'
        ],
        enableSanitization: true,
        enableValidation: true
    };
    let securityConfig = { ...DEFAULT_SECURITY_CONFIG };
    // Sanitize HTML content with enhanced security
    function sanitizeHTML(html) {
        if (!securityConfig.enableSanitization)
            return html;
        if (typeof document === 'undefined') {
            // DOM-free SSR (Node/edge): no parser is available, so strip the
            // executable constructs a string pass can identify reliably. Template
            // interpolations are escaped by callers; treat remaining markup as
            // developer-authored and prefer VNode rendering for untrusted content.
            return html
                .replace(/<\s*(script|iframe|object|embed|base|link|meta|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
                .replace(/<\s*(script|iframe|object|embed|base|link|meta)\b[^>]*\/?>/gi, '')
                .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
                .replace(/\s(href|src|action|formaction|poster)\s*=\s*(?:"\s*(?:javascript|vbscript|data)\s*:[^"]*"|'\s*(?:javascript|vbscript|data)\s*:[^']*'|(?:javascript|vbscript|data):[^\s>]*)/gi, '');
        }
        const div = document.createElement('div');
        div.innerHTML = html;
        const sanitizeNode = (node) => {
            if (node.nodeType === Node.ELEMENT_NODE) {
                const element = node;
                const tagName = element.tagName.toLowerCase();
                if (!securityConfig.ALLOWED_TAGS.includes(tagName)) {
                    element.remove();
                    return;
                }
                // Remove disallowed attributes and dangerous ones
                const attributes = Array.from(element.attributes);
                for (const attr of attributes) {
                    const attrName = attr.name.toLowerCase();
                    const attrValue = attr.value;
                    // Check for dangerous attribute patterns
                    const dangerousAttrPatterns = [
                        /^on\w+$/i, // Event handlers
                        /^javascript:/i,
                        /^vbscript:/i,
                        /^data:/i,
                        /expression\s*\(/i,
                        /eval\s*\(/i,
                        /Function\s*\(/i
                    ];
                    const isDangerous = dangerousAttrPatterns.some(pattern => pattern.test(attrName) || pattern.test(attrValue));
                    const isDirective = attrName.startsWith('ok-') && /^ok-[a-z][a-z0-9-]*(?:\.[a-z0-9_-]+)*$/i.test(attrName);
                    const isAllowed = isDirective || securityConfig.ALLOWED_ATTRIBUTES.some(allowed => {
                        if (allowed.endsWith('*')) {
                            return attrName.startsWith(allowed.slice(0, -1));
                        }
                        return attrName === allowed;
                    });
                    if (!isAllowed || isDangerous) {
                        element.removeAttribute(attr.name);
                    }
                }
                // Sanitize children
                const children = Array.from(element.childNodes);
                for (const child of children) {
                    sanitizeNode(child);
                }
            }
            else if (node.nodeType === Node.TEXT_NODE) {
                // Ensure text nodes don't contain dangerous content
                const textContent = node.textContent || '';
                const dangerousTextPatterns = [
                    /javascript:/i,
                    /vbscript:/i,
                    /data:/i,
                    /on\w+\s*=/i
                ];
                if (dangerousTextPatterns.some(pattern => pattern.test(textContent))) {
                    node.textContent = textContent.replace(/javascript:|vbscript:|data:|on\w+=/gi, '');
                }
            }
        };
        sanitizeNode(div);
        return div.innerHTML;
    }
    // Validate CSS selector for security
    function validateSelector(selector) {
        if (!securityConfig.enableValidation)
            return true;
        // Basic validation - prevent script injection
        const dangerousPatterns = [
            /javascript:/i,
            /vbscript:/i,
            /data:/i,
            /expression\s*\(/i,
            /on\w+\s*=/i
        ];
        return !dangerousPatterns.some(pattern => pattern.test(selector));
    }
    // Validate URL protocols without requiring a browser global. Relative URLs are allowed.
    function isSafeURL(url, base = 'http://onekit.invalid/') {
        if (!securityConfig.enableValidation)
            return true;
        try {
            const parsed = new URL(url, base);
            return ['http:', 'https:'].includes(parsed.protocol);
        }
        catch {
            return false;
        }
    }
    // Sanitize URL
    function sanitizeURL(url) {
        if (!securityConfig.enableValidation)
            return url;
        try {
            const origin = typeof window !== 'undefined' ? window.location.origin : 'http://onekit.invalid';
            const parsed = new URL(url, origin);
            if (!isSafeURL(url, `${origin}/`))
                return '';
            return parsed.href;
        }
        catch {
            return '';
        }
    }
    // Reject CSS values that can execute markup or trigger legacy CSS script bindings.
    function sanitizeStyleValue(value) {
        if (!securityConfig.enableValidation)
            return value;
        const unsafe = /(?:javascript|vbscript|data)\s*:|expression\s*\(|url\s*\(\s*["']?\s*(?:javascript|vbscript|data):|-moz-binding|behavior\s*:/i;
        return unsafe.test(value) ? '' : value;
    }
    // Deep clone with security checks
    function deepCloneSafe(obj) {
        if (obj === null || typeof obj !== 'object')
            return obj;
        if (obj instanceof Date)
            return new Date(obj);
        if (obj instanceof RegExp)
            return new RegExp(obj);
        if (typeof obj === 'function')
            return obj; // Functions are allowed but not cloned
        if (Array.isArray(obj)) {
            return obj.map(item => deepCloneSafe(item));
        }
        const cloned = Object.create(null);
        for (const key of Object.keys(obj)) {
            if (validateStorageKey(key) || !['__proto__', 'constructor', 'prototype'].includes(key)) {
                cloned[key] = deepCloneSafe(obj[key]);
            }
        }
        return cloned;
    }
    // Validate storage key
    function validateStorageKey(key) {
        if (!securityConfig.enableValidation)
            return true;
        // Prevent prototype pollution and other attacks
        const dangerousKeys = [
            '__proto__',
            'constructor',
            'prototype',
            'toString',
            'valueOf',
            'hasOwnProperty',
            'isPrototypeOf'
        ];
        return !dangerousKeys.includes(key) && typeof key === 'string' && key.length > 0;
    }
    // Update security configuration
    function updateSecurityConfig(config) {
        securityConfig = { ...securityConfig, ...config };
    }
    // Get current security configuration
    function getSecurityConfig() {
        return { ...securityConfig };
    }
    // Generate Content Security Policy header
    function generateCSPHeader(directives) {
        const defaultDirectives = {
            'default-src': ["'self'"],
            'script-src': ["'self'"],
            'style-src': ["'self'", "'unsafe-inline'"],
            'img-src': ["'self'", 'data:', 'https:'],
            'font-src': ["'self'"],
            'connect-src': ["'self'"],
            'object-src': ["'none'"],
            'base-uri': ["'self'"],
            'form-action': ["'self'"]
        };
        const finalDirectives = { ...defaultDirectives, ...directives };
        return Object.entries(finalDirectives)
            .map(([key, values]) => `${key} ${values.join(' ')}`)
            .join('; ');
    }
    // Validate JSON input for security
    function validateJSON(jsonString) {
        if (!securityConfig.enableValidation)
            return true;
        try {
            const parsed = JSON.parse(jsonString);
            // Check for prototype pollution attempts
            const checkObject = (obj) => {
                if (obj === null || typeof obj !== 'object')
                    return true;
                if (Array.isArray(obj))
                    return obj.every(checkObject);
                return Object.keys(obj).every(key => {
                    if (['__proto__', 'constructor', 'prototype'].includes(key))
                        return false;
                    return checkObject(obj[key]);
                });
            };
            return checkObject(parsed);
        }
        catch {
            return false;
        }
    }
    // Sanitize user input for database/storage
    function sanitizeInput(input) {
        if (!securityConfig.enableSanitization)
            return input;
        return input
            .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
            .replace(/javascript:/gi, '')
            .replace(/vbscript:/gi, '')
            .replace(/on\w+\s*=/gi, '')
            .replace(/\0/g, ''); // Remove null bytes
    }

    // Core OneKit functionality
    class OneKit {
        elements = [];
        static _cache = new Map();
        constructor(selector) {
            if (!selector) {
                return;
            }
            if (selector instanceof Element) {
                this.elements.push(selector);
                return;
            }
            if (typeof selector === 'string') {
                if (!validateSelector(selector)) {
                    console.error('OneKit: Invalid selector - potential security risk');
                    return;
                }
                if (selector.charAt(0) === '<' && selector.charAt(selector.length - 1) === '>') {
                    const sanitized = sanitizeHTML(selector);
                    const div = document.createElement('div');
                    div.innerHTML = sanitized;
                    for (let i = 0; i < div.childNodes.length; i++) {
                        this.elements.push(div.childNodes[i]);
                    }
                    return;
                }
                const elements = document.querySelectorAll(selector);
                for (let i = 0; i < elements.length; i++) {
                    this.elements.push(elements[i]);
                }
                return;
            }
            if (selector instanceof NodeList) {
                for (let i = 0; i < selector.length; i++) {
                    this.elements.push(selector[i]);
                }
                return;
            }
            if (selector instanceof OneKit) {
                this.elements = [...selector.elements];
                return;
            }
            if (Array.isArray(selector)) {
                this.elements = [...selector];
                return;
            }
        }
        // Core methods
        first() {
            if (this.elements.length > 0) {
                return new OneKit(this.elements[0]);
            }
            return new OneKit();
        }
        last() {
            if (this.elements.length > 0) {
                return new OneKit(this.elements[this.elements.length - 1]);
            }
            return new OneKit();
        }
        each(callback) {
            for (let i = 0; i < this.elements.length; i++) {
                callback.call(this.elements[i], i, this.elements[i]);
            }
            return this;
        }
        find(selector) {
            const elements = [];
            this.each(function () {
                const found = this.querySelectorAll(selector);
                for (let i = 0; i < found.length; i++) {
                    elements.push(found[i]);
                }
            });
            return new OneKit(elements);
        }
        // DOM manipulation methods
        class(className) {
            return this.each(function () {
                if (this.classList) {
                    this.classList.add(className);
                }
                else {
                    this.className += ' ' + className;
                }
            });
        }
        unclass(className) {
            return this.each(function () {
                if (this.classList) {
                    this.classList.remove(className);
                }
                else {
                    this.className = this.className.replace(new RegExp('(^|\\b)' + className.split(' ').join('|') + '(\\b|$)', 'gi'), ' ');
                }
            });
        }
        toggleClass(className) {
            return this.each(function () {
                if (this.classList) {
                    this.classList.toggle(className);
                }
                else {
                    const classes = this.className.split(' ');
                    const existingIndex = classes.indexOf(className);
                    if (existingIndex >= 0) {
                        classes.splice(existingIndex, 1);
                    }
                    else {
                        classes.push(className);
                    }
                    this.className = classes.join(' ');
                }
            });
        }
        html(content) {
            if (content === undefined) {
                return this.elements.length > 0 ? this.elements[0].innerHTML : null;
            }
            return this.each(function () {
                this.innerHTML = sanitizeHTML(content);
            });
        }
        text(content) {
            if (content === undefined) {
                return this.elements.length > 0 ? this.elements[0].textContent : null;
            }
            return this.each(function () {
                this.textContent = content;
            });
        }
        attr(name, value) {
            const apply = (element, key, rawValue) => {
                if (/^on/i.test(key))
                    return;
                const lowerKey = key.toLowerCase();
                if (['href', 'src', 'action', 'formaction', 'poster'].includes(lowerKey) && !isSafeURL(rawValue)) {
                    element.removeAttribute(key);
                    return;
                }
                element.setAttribute(key, rawValue);
            };
            if (typeof name === 'object') {
                return this.each(function () {
                    for (const key of Object.keys(name))
                        apply(this, key, name[key]);
                });
            }
            if (value === undefined) {
                return this.elements.length > 0 ? this.elements[0].getAttribute(name) || '' : '';
            }
            return this.each(function () { apply(this, name, value); });
        }
        unattr(name) {
            return this.each(function () {
                this.removeAttribute(name);
            });
        }
        css(prop, value) {
            const apply = (element, key, rawValue) => {
                const safeValue = sanitizeStyleValue(String(rawValue));
                if (safeValue)
                    element.style[key] = safeValue;
                else
                    element.style[key] = '';
            };
            if (typeof prop === 'object') {
                return this.each(function () {
                    const element = this;
                    for (const key of Object.keys(prop))
                        apply(element, key, prop[key]);
                });
            }
            if (value === undefined) {
                if (this.elements.length > 0) {
                    const styles = window.getComputedStyle(this.elements[0]);
                    return styles.getPropertyValue(prop);
                }
                return null;
            }
            return this.each(function () { apply(this, prop, value); });
        }
        show() {
            return this.each(function () {
                this.style.display = '';
            });
        }
        hide() {
            return this.each(function () {
                this.style.display = 'none';
            });
        }
        toggle() {
            return this.each(function () {
                const element = this;
                element.style.display = element.style.display === 'none' ? '' : 'none';
            });
        }
        clone() {
            const elements = [];
            this.each(function () {
                elements.push(this.cloneNode(true));
            });
            return new OneKit(elements);
        }
        parent() {
            if (this.elements.length > 0) {
                return new OneKit(this.elements[0].parentNode);
            }
            return new OneKit();
        }
        kids(selector) {
            const elements = [];
            this.each(function () {
                const children = selector ?
                    this.querySelectorAll(selector) :
                    this.children;
                for (let i = 0; i < children.length; i++) {
                    elements.push(children[i]);
                }
            });
            return new OneKit(elements);
        }
        sibs(selector) {
            const elements = [];
            this.each(function () {
                if (this.parentNode) {
                    const siblings = this.parentNode.children;
                    for (let i = 0; i < siblings.length; i++) {
                        if (siblings[i] !== this && (!selector || siblings[i].matches?.(selector))) {
                            elements.push(siblings[i]);
                        }
                    }
                }
            });
            return new OneKit(elements);
        }
        append(content) {
            return this.each(function () {
                if (typeof content === 'string') {
                    const sanitized = sanitizeHTML(content);
                    this.insertAdjacentHTML('beforeend', sanitized);
                }
                else if (content instanceof Element) {
                    this.appendChild(content);
                }
                else if (content instanceof OneKit) {
                    for (let i = 0; i < content.elements.length; i++) {
                        this.appendChild(content.elements[i]);
                    }
                }
            });
        }
        prepend(content) {
            return this.each(function () {
                if (typeof content === 'string') {
                    const sanitized = sanitizeHTML(content);
                    this.insertAdjacentHTML('afterbegin', sanitized);
                }
                else if (content instanceof Element) {
                    this.insertBefore(content, this.firstChild);
                }
                else if (content instanceof OneKit) {
                    for (let i = content.elements.length - 1; i >= 0; i--) {
                        this.insertBefore(content.elements[i], this.firstChild);
                    }
                }
            });
        }
        remove() {
            return this.each(function () {
                if (this.parentNode) {
                    this.parentNode.removeChild(this);
                }
            });
        }
        on(event, selector, handler) {
            if (typeof selector === 'function') {
                handler = selector;
                selector = undefined;
            }
            return this.each(function () {
                if (selector && handler) {
                    const delegatedSelector = selector;
                    this.addEventListener(event, function (e) {
                        if (e.target && e.target.matches?.(delegatedSelector)) {
                            handler.call(e.target, e);
                        }
                    });
                }
                else if (handler) {
                    this.addEventListener(event, handler);
                }
            });
        }
        off(event, handler) {
            return this.each(function () {
                this.removeEventListener(event, handler);
            });
        }
        click(handler) {
            return this.on('click', handler);
        }
        hover(enterHandler, leaveHandler) {
            return this.on('mouseenter', enterHandler).on('mouseleave', leaveHandler);
        }
        focus(handler) {
            return this.on('focus', handler);
        }
        // Animation methods
        fade_in(duration = 400) {
            return new Promise(resolve => {
                this.each(function () {
                    const element = this;
                    element.style.opacity = '0';
                    element.style.display = '';
                    const start = performance.now();
                    function animate(time) {
                        let timeFraction = (time - start) / duration;
                        if (timeFraction > 1)
                            timeFraction = 1;
                        element.style.opacity = timeFraction.toString();
                        if (timeFraction < 1) {
                            requestAnimationFrame(animate);
                        }
                        else {
                            resolve(element);
                        }
                    }
                    requestAnimationFrame(animate);
                });
            });
        }
        fade_out(duration = 400) {
            return new Promise(resolve => {
                this.each(function () {
                    const element = this;
                    const startOpacity = parseFloat(window.getComputedStyle(element).opacity);
                    const start = performance.now();
                    function animate(time) {
                        let timeFraction = (time - start) / duration;
                        if (timeFraction > 1)
                            timeFraction = 1;
                        element.style.opacity = (startOpacity * (1 - timeFraction)).toString();
                        if (timeFraction < 1) {
                            requestAnimationFrame(animate);
                        }
                        else {
                            element.style.display = 'none';
                            resolve(element);
                        }
                    }
                    requestAnimationFrame(animate);
                });
            });
        }
        slide_up(duration = 400) {
            return new Promise(resolve => {
                this.each(function () {
                    const element = this;
                    const height = element.scrollHeight;
                    element.style.height = height + 'px';
                    element.style.overflow = 'hidden';
                    element.style.transition = `height ${duration}ms`;
                    element.offsetHeight; // Force reflow
                    element.style.height = '0px';
                    setTimeout(() => {
                        element.style.display = 'none';
                        element.style.height = '';
                        element.style.overflow = '';
                        element.style.transition = '';
                        resolve(element);
                    }, duration);
                });
            });
        }
        slide_down(duration = 400) {
            return new Promise(resolve => {
                this.each(function () {
                    const element = this;
                    element.style.display = '';
                    const height = element.scrollHeight;
                    element.style.height = '0px';
                    element.style.overflow = 'hidden';
                    element.style.transition = `height ${duration}ms`;
                    element.offsetHeight; // Force reflow
                    element.style.height = height + 'px';
                    setTimeout(() => {
                        element.style.height = '';
                        element.style.overflow = '';
                        element.style.transition = '';
                        resolve(element);
                    }, duration);
                });
            });
        }
        animate(props, duration = 400) {
            return new Promise(resolve => {
                this.each(function () {
                    const element = this;
                    const startValues = {};
                    const changeValues = {};
                    for (const prop in props) {
                        const value = parseFloat(window.getComputedStyle(element)[prop]) || 0;
                        startValues[prop] = value;
                        changeValues[prop] = parseFloat(props[prop]) - value;
                    }
                    const start = performance.now();
                    function animateStep(time) {
                        let timeFraction = (time - start) / duration;
                        if (timeFraction > 1)
                            timeFraction = 1;
                        for (const prop in props) {
                            element.style[prop] = startValues[prop] + changeValues[prop] * timeFraction +
                                (typeof props[prop] === 'string' && props[prop].includes('px') ? 'px' : '');
                        }
                        if (timeFraction < 1) {
                            requestAnimationFrame(animateStep);
                        }
                        else {
                            resolve(element);
                        }
                    }
                    requestAnimationFrame(animateStep);
                });
            });
        }
        move(x, y, duration = 300) {
            return new Promise(resolve => {
                this.each(function () {
                    const element = this;
                    element.style.transition = `transform ${duration}ms ease-out`;
                    element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
                    const handleTransitionEnd = () => {
                        element.removeEventListener('transitionend', handleTransitionEnd);
                        resolve(element);
                    };
                    element.addEventListener('transitionend', handleTransitionEnd);
                });
            });
        }
        // Form methods
        form_data() {
            if (this.elements.length === 0)
                return {};
            const form = this.elements[0];
            if (form.tagName !== 'FORM')
                return {};
            const data = {};
            const inputs = form.querySelectorAll('input, select, textarea');
            inputs.forEach(input => {
                const inputEl = input;
                if (inputEl.name && !inputEl.disabled) {
                    if (inputEl.type === 'checkbox' || inputEl.type === 'radio') {
                        if (inputEl.checked) {
                            if (data[inputEl.name] === undefined) {
                                data[inputEl.name] = inputEl.value;
                            }
                            else if (Array.isArray(data[inputEl.name])) {
                                data[inputEl.name].push(inputEl.value);
                            }
                            else {
                                data[inputEl.name] = [data[inputEl.name], inputEl.value];
                            }
                        }
                    }
                    else if (inputEl.type !== 'file') {
                        data[inputEl.name] = inputEl.value;
                    }
                }
            });
            return data;
        }
        reset() {
            return this.each(function () {
                if (this.tagName === 'FORM') {
                    this.reset();
                }
            });
        }
        // Utility methods
        isVisible() {
            if (this.elements.length === 0)
                return false;
            const el = this.elements[0];
            const style = window.getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
        }
        inViewport(threshold = 0) {
            if (this.elements.length === 0)
                return false;
            const el = this.elements[0];
            const rect = el.getBoundingClientRect();
            const windowHeight = window.innerHeight || document.documentElement.clientHeight;
            const windowWidth = window.innerWidth || document.documentElement.clientWidth;
            const vertInView = (rect.top <= windowHeight * (1 - threshold)) && ((rect.top + rect.height) >= windowHeight * threshold);
            const horInView = (rect.left <= windowWidth * (1 - threshold)) && ((rect.left + rect.width) >= windowWidth * threshold);
            return vertInView && horInView;
        }
        getDimensions() {
            if (this.elements.length === 0)
                return { width: 0, height: 0, innerWidth: 0, innerHeight: 0, top: 0, left: 0 };
            const el = this.elements[0];
            return {
                width: el.offsetWidth,
                height: el.offsetHeight,
                innerWidth: el.clientWidth,
                innerHeight: el.clientHeight,
                top: el.offsetTop,
                left: el.offsetLeft
            };
        }
        log() {
            if (this.elements.length > 0) {
                console.log(this.elements[0]);
            }
            return this;
        }
        info() {
            if (this.elements.length > 0) {
                console.log({
                    element: this.elements[0],
                    tagName: this.elements[0].tagName,
                    id: this.elements[0].id,
                    className: this.elements[0].className,
                    children: this.elements[0].children.length
                });
            }
            return this;
        }
    }
    // Main function
    function ok(selector) {
        return new OneKit(selector);
    }
    // Module registry
    const modules = {};
    ok.module = function (name, factory) {
        modules[name] = factory;
    };
    // Static cache
    OneKit._cache = new Map();
    OneKit.clearCache = function () {
        OneKit._cache.clear();
    };
    // Wrap critical methods with safeMethod
    const criticalMethods = [
        'find', 'html', 'text', 'attr', 'css', 'append', 'prepend',
        'remove', 'on', 'off', 'fade_in', 'fade_out', 'slide_up',
        'slide_down', 'animate', 'move'
    ];
    criticalMethods.forEach(methodName => {
        if (OneKit.prototype[methodName]) {
            const originalMethod = OneKit.prototype[methodName];
            OneKit.prototype[methodName] = safeMethod(originalMethod);
        }
    });
    // Initialize modules
    const moduleNames = ['component', 'reactive', 'vdom', 'animation', 'gesture', 'api', 'utils', 'form', 'plugin', 'a11y', 'theme', 'router', 'storage', 'crypto', 'physics', 'timeline', 'scene3d', 'csp', 'cli', 'stories', 'wasm'];
    moduleNames.forEach(name => {
        if (modules[name]) {
            modules[name]();
        }
    });
    // Global error handlers are installed only in browser environments.
    if (typeof window !== 'undefined') {
        window.addEventListener('unhandledrejection', function (event) {
            errorHandler(event.reason, 'Unhandled Promise Rejection');
            event.preventDefault();
        });
        window.addEventListener('error', function (event) {
            errorHandler(event.error, 'JavaScript Error');
        });
    }
    // Expose to global
    if (typeof window !== 'undefined') {
        window.ok = ok;
        window.OneKit = OneKit;
    }
    // Core OneKit functionality - Refactored into ES modules

    class DependencyInjector {
        services = new Map();
        instances = new Map();
        register(name, factory, dependencies = [], singleton = true) {
            this.services.set(name, { factory, dependencies, singleton });
        }
        resolve(name) {
            const service = this.services.get(name);
            if (!service) {
                throw new Error(`Service "${name}" not registered`);
            }
            if (service.singleton && this.instances.has(name)) {
                return this.instances.get(name).instance;
            }
            const deps = service.dependencies?.map(dep => this.resolve(dep)) || [];
            const instance = service.factory(...deps);
            if (service.singleton) {
                this.instances.set(name, { instance, singleton: true });
            }
            return instance;
        }
        has(name) {
            return this.services.has(name);
        }
        clear() {
            this.services.clear();
            this.instances.clear();
        }
    }
    const di = new DependencyInjector();

    class OneKitPluginManager {
        plugins = new Map();
        installed = new Set();
        register(plugin, options) {
            if (this.plugins.has(plugin.name)) {
                console.warn(`Plugin "${plugin.name}" is already registered. Overwriting...`);
            }
            this.plugins.set(plugin.name, plugin);
            // Auto-install if not already installed
            if (!this.installed.has(plugin.name)) {
                try {
                    plugin.install({}, options);
                    this.installed.add(plugin.name);
                }
                catch (error) {
                    console.error(`Failed to install plugin "${plugin.name}":`, error);
                }
            }
        }
        unregister(name) {
            const plugin = this.plugins.get(name);
            if (plugin && plugin.uninstall) {
                try {
                    plugin.uninstall({});
                    this.installed.delete(name);
                }
                catch (error) {
                    console.error(`Failed to uninstall plugin "${name}":`, error);
                }
            }
            this.plugins.delete(name);
        }
        get(name) {
            return this.plugins.get(name);
        }
        list() {
            return Array.from(this.plugins.values());
        }
        clear() {
            for (const [name, plugin] of this.plugins) {
                if (plugin.uninstall && this.installed.has(name)) {
                    try {
                        plugin.uninstall({});
                    }
                    catch (error) {
                        console.error(`Failed to uninstall plugin "${name}":`, error);
                    }
                }
            }
            this.plugins.clear();
            this.installed.clear();
        }
    }
    const pluginManager = new OneKitPluginManager();

    // Reactive State Management Module (Vue 3-style)
    // Global state
    const state$1 = {};
    const watchers = {};
    // Dependency tracking
    const targetMap = new WeakMap();
    const proxyCache = new WeakMap();
    const proxySet = new WeakSet();
    const rawMap = new WeakMap();
    const ITERATE_KEY = Symbol('onekit.iterate');
    let activeEffect = null;
    const effectStack = [];
    // Batch updates
    let batchDepth = 0;
    const updateQueue = new Set();
    let isFlushing = false;
    function queueJob(job) {
        if (!updateQueue.has(job)) {
            updateQueue.add(job);
            if (!isFlushing) {
                isFlushing = true;
                queueMicrotask(flushJobs);
            }
        }
    }
    function flushJobs() {
        if (isFlushing && updateQueue.size === 0) {
            isFlushing = false;
            return;
        }
        const jobs = Array.from(updateQueue);
        updateQueue.clear();
        let firstError;
        for (const job of jobs) {
            if (job.stopped)
                continue;
            try {
                job();
            }
            catch (error) {
                if (firstError === undefined)
                    firstError = error;
            }
        }
        isFlushing = false;
        if (firstError !== undefined)
            throw firstError;
    }
    const pendingEffects = new Map();
    const computedCheckers = new WeakMap();
    let triggerDepth = 0;
    let flushingPending = false;
    function flushPendingEffects() {
        if (flushingPending)
            return;
        flushingPending = true;
        let firstError;
        try {
            while (pendingEffects.size > 0) {
                const entries = Array.from(pendingEffects.entries());
                pendingEffects.clear();
                for (const [effectFn, pending] of entries) {
                    if (effectFn.stopped)
                        continue;
                    if (!pending.direct && pending.computeds.size > 0) {
                        let changed = false;
                        for (const checkChanged of pending.computeds) {
                            if (checkChanged())
                                changed = true;
                        }
                        if (!changed)
                            continue;
                    }
                    try {
                        if (effectFn.options?.scheduler) {
                            effectFn.options.scheduler(effectFn);
                        }
                        else if (batchDepth > 0) {
                            queueJob(effectFn);
                        }
                        else {
                            effectFn();
                        }
                    }
                    catch (error) {
                        if (firstError === undefined)
                            firstError = error;
                    }
                }
            }
        }
        finally {
            flushingPending = false;
        }
        if (firstError !== undefined)
            throw firstError;
    }
    function runCleanups$1(effectFn) {
        const callbacks = effectFn.cleanups.splice(0);
        callbacks.forEach(callback => {
            try {
                callback();
            }
            catch (error) {
                console.error('OneKit effect cleanup failed:', error);
            }
        });
    }
    function cleanup$1(effectFn) {
        clearDevToolsDependencies(getDevToolsEffectId(effectFn));
        effectFn.deps.forEach(dep => dep.delete(effectFn));
        effectFn.deps.length = 0;
    }
    function track(target, key) {
        if (!activeEffect || activeEffect.stopped)
            return;
        let depsMap = targetMap.get(target);
        if (!depsMap) {
            depsMap = new Map();
            targetMap.set(target, depsMap);
        }
        let dep = depsMap.get(key);
        if (!dep) {
            dep = new Set();
            depsMap.set(key, dep);
        }
        if (!dep.has(activeEffect)) {
            dep.add(activeEffect);
            activeEffect.deps.push(dep);
            recordDevToolsDependency(getDevToolsEffectId(activeEffect), getDevToolsTargetId(target), String(key));
        }
    }
    function isArrayIndex(key) {
        return typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key);
    }
    function trigger(target, key, oldValue, newValue) {
        emitDevToolsEvent({
            type: 'reactive:trigger',
            targetId: getDevToolsTargetId(target),
            key: String(key),
            oldValue,
            newValue
        });
        const depsMap = targetMap.get(target);
        if (!depsMap)
            return;
        const effectsToRun = new Set();
        depsMap.get(key)?.forEach(effect => effectsToRun.add(effect));
        // Array index additions change length, while shortening an array invalidates
        // effects that read removed indexes. The implicit length write performed by
        // push/splice is not consistently observable through a Proxy set trap.
        if (Array.isArray(target)) {
            if (isArrayIndex(key) && Number(key) >= target.length - 1) {
                depsMap.get('length')?.forEach(effect => effectsToRun.add(effect));
            }
            if (key === 'length' && typeof newValue === 'number') {
                depsMap.forEach((effects, depKey) => {
                    if (isArrayIndex(depKey) && Number(depKey) >= newValue) {
                        effects.forEach(effect => effectsToRun.add(effect));
                    }
                });
            }
        }
        if (effectsToRun.size === 0)
            return;
        const checker = key === 'value' ? computedCheckers.get(target) : undefined;
        triggerDepth += 1;
        try {
            effectsToRun.forEach(effect => {
                if (effect.stopped)
                    return;
                if (effectStack.includes(effect)) {
                    // Self-trigger: rerun after the current run instead of dropping it.
                    effect.rerunRequested = true;
                    return;
                }
                if (effect.isComputed && effect.options?.scheduler) {
                    effect.options.scheduler(effect);
                    return;
                }
                let pending = pendingEffects.get(effect);
                if (!pending) {
                    pending = { direct: false, computeds: new Set() };
                    pendingEffects.set(effect, pending);
                }
                if (checker)
                    pending.computeds.add(checker);
                else
                    pending.direct = true;
            });
        }
        finally {
            triggerDepth -= 1;
            if (triggerDepth === 0)
                flushPendingEffects();
        }
    }
    function isPlainObjectOrArray(value) {
        if (Array.isArray(value))
            return true;
        const proto = Object.getPrototypeOf(value);
        return proto === Object.prototype || proto === null;
    }
    function reactive(obj) {
        if (proxySet.has(obj))
            return obj;
        if (!isPlainObjectOrArray(obj))
            return obj;
        const cached = proxyCache.get(obj);
        if (cached)
            return cached;
        const proxy = new Proxy(obj, {
            get(target, key, receiver) {
                const result = Reflect.get(target, key, receiver);
                track(target, key);
                if (Array.isArray(target) &&
                    typeof result === 'function' &&
                    ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'].includes(key)) {
                    // Mutators perform many internal writes; batch them so effects only
                    // observe the final state, never intermediate sort/splice states.
                    return (...args) => batch(() => result.apply(receiver, args));
                }
                if (typeof result === 'object' && result !== null) {
                    return reactive(result);
                }
                return result;
            },
            set(target, key, value, receiver) {
                const rawValue = (typeof value === 'object' && value !== null && rawMap.has(value))
                    ? rawMap.get(value) : value;
                const hadKey = Object.prototype.hasOwnProperty.call(target, key);
                const oldValue = Reflect.get(target, key, receiver);
                const result = Reflect.set(target, key, rawValue, receiver);
                if (!Object.is(oldValue, rawValue)) {
                    trigger(target, key, oldValue, rawValue);
                    if (!hadKey)
                        trigger(target, ITERATE_KEY);
                    if (watchers[key]) {
                        watchers[key].forEach(watcher => {
                            watcher.callback(rawValue, oldValue, watcher.property);
                        });
                    }
                }
                else if (!hadKey) {
                    trigger(target, ITERATE_KEY);
                }
                return result;
            },
            deleteProperty(target, key) {
                const hadKey = Object.prototype.hasOwnProperty.call(target, key);
                const oldValue = Reflect.get(target, key);
                const result = Reflect.deleteProperty(target, key);
                if (result && hadKey) {
                    trigger(target, key, oldValue, undefined);
                    trigger(target, ITERATE_KEY);
                    if (Array.isArray(target) && isArrayIndex(key))
                        trigger(target, 'length');
                }
                return result;
            },
            has(target, key) {
                track(target, key);
                return Reflect.has(target, key);
            },
            ownKeys(target) {
                track(target, ITERATE_KEY);
                return Reflect.ownKeys(target);
            }
        });
        proxyCache.set(obj, proxy);
        proxySet.add(proxy);
        rawMap.set(proxy, obj);
        return proxy;
    }
    function computed(getter) {
        let value;
        let hasValue = false;
        let dirty = true;
        const recompute = () => {
            const previous = value;
            effectFn();
            dirty = false;
            const changed = !hasValue || !Object.is(previous, value);
            hasValue = true;
            return changed;
        };
        const effectFn = effect(() => {
            value = getter();
        }, {
            lazy: true,
            scheduler: () => {
                if (!dirty) {
                    dirty = true;
                    trigger(computedRef, 'value');
                }
            }
        });
        effectFn.isComputed = true;
        const computedRef = {
            get value() {
                if (dirty)
                    recompute();
                track(computedRef, 'value');
                return value;
            },
            __isComputed: true
        };
        computedCheckers.set(computedRef, () => (dirty ? recompute() : false));
        return computedRef;
    }
    function effect(fn, options = {}) {
        const effectFn = (() => {
            if (effectFn.stopped)
                return;
            if (effectStack.includes(effectFn)) {
                effectFn.rerunRequested = true;
                return;
            }
            let iterations = 0;
            let result;
            do {
                effectFn.rerunRequested = false;
                // Nested effects from the previous run are owned by this effect:
                // stop them before rerunning so they cannot leak across reruns.
                if (effectFn.children) {
                    Array.from(effectFn.children).forEach(child => stop(child));
                    effectFn.children.clear();
                }
                emitDevToolsEvent({ type: 'reactive:effect', effectId: getDevToolsEffectId(effectFn), phase: 'run' });
                runCleanups$1(effectFn);
                cleanup$1(effectFn);
                try {
                    effectStack.push(effectFn);
                    activeEffect = effectFn;
                    const registerCleanup = callback => {
                        if (!effectFn.stopped)
                            effectFn.cleanups.push(callback);
                    };
                    result = fn(registerCleanup);
                }
                finally {
                    effectStack.pop();
                    activeEffect = effectStack[effectStack.length - 1] || null;
                }
                iterations += 1;
                if (effectFn.rerunRequested && iterations >= 100) {
                    throw new Error('[OneKit] Maximum recursive effect updates exceeded (100); an effect is triggering itself unconditionally');
                }
            } while (effectFn.rerunRequested && !effectFn.stopped);
            return result;
        });
        effectFn.deps = [];
        effectFn.cleanups = [];
        effectFn.children = new Set();
        effectFn.options = options;
        if (activeEffect && activeEffect !== effectFn) {
            activeEffect.children?.add(effectFn);
        }
        const effectId = getDevToolsEffectId(effectFn);
        const ownerScope = getCurrentScope();
        registerDevToolsResource({
            resourceId: effectId,
            ownerId: ownerScope ? getDevToolsScopeId(ownerScope) : null,
            resourceType: 'effect',
            createdAt: Date.now(),
        });
        emitDevToolsEvent({
            type: 'resource:lifecycle',
            resourceId: effectId,
            ownerId: ownerScope ? getDevToolsScopeId(ownerScope) : null,
            resourceType: 'effect',
            phase: 'create',
        });
        if (!options.lazy) {
            effectFn();
        }
        onScopeDispose(() => {
            emitDevToolsEvent({
                type: 'resource:lifecycle',
                resourceId: effectId,
                ownerId: ownerScope ? getDevToolsScopeId(ownerScope) : null,
                resourceType: 'effect',
                phase: 'dispose',
            });
            disposeDevToolsResource(effectId);
            stop(effectFn);
        });
        return effectFn;
    }
    function stop(runner) {
        const effectFn = runner;
        if (effectFn.children) {
            Array.from(effectFn.children).forEach(child => stop(child));
            effectFn.children.clear();
        }
        effectFn.stopped = true;
        runCleanups$1(effectFn);
        emitDevToolsEvent({ type: 'reactive:effect', effectId: getDevToolsEffectId(effectFn), phase: 'stop' });
        cleanup$1(effectFn);
    }
    // Alias for effect
    const autorun = effect;
    function watch(source, callback, options = {}) {
        let getter;
        let oldValue;
        if (typeof source === 'string' || typeof source === 'symbol') {
            const key = source;
            getter = () => state$1[key];
            // Backward compatibility
            if (!watchers[key]) {
                watchers[key] = [];
            }
            const watcher = { callback: callback, property: key };
            watchers[key].push(watcher);
            return () => {
                const index = watchers[key].indexOf(watcher);
                if (index > -1) {
                    watchers[key].splice(index, 1);
                }
            };
        }
        else if (typeof source === 'function') {
            const sourceGetter = source;
            getter = () => {
                const value = sourceGetter();
                return options.deep ? traverse(value, true) : value;
            };
        }
        else if (typeof source === 'object' && source !== null) {
            getter = () => {
                if (options.deep ?? true)
                    return traverse(source, true);
                // Shallow: track the object's own keys without descending.
                for (const key of Object.keys(source)) {
                    void source[key];
                }
                return source;
            };
        }
        else {
            throw new Error('Invalid watch source');
        }
        let stopped = false;
        const job = () => {
            if (stopped)
                return;
            const newValue = runner();
            const previousValue = oldValue;
            oldValue = newValue;
            callback(newValue, previousValue);
        };
        const queuedJob = (() => job());
        queuedJob.deps = [];
        queuedJob.cleanups = [];
        const runner = effect(getter, {
            lazy: true,
            scheduler: () => {
                if (stopped)
                    return;
                if (batchDepth > 0)
                    queueJob(queuedJob);
                else
                    job();
            }
        });
        if (options.immediate) {
            job();
        }
        else {
            oldValue = runner();
        }
        return () => {
            stopped = true;
            queuedJob.stopped = true;
            stop(runner);
        };
    }
    function traverse(value, deep = false, seen = new Set()) {
        if (!deep || typeof value !== 'object' || value === null || seen.has(value)) {
            return value;
        }
        seen.add(value);
        if (Array.isArray(value)) {
            const array = value;
            // Read length explicitly so deep watchers observe push/pop/splice even
            // when the mutation adds an index that did not exist during registration.
            for (let index = 0; index < array.length; index += 1) {
                traverse(array[index], true, seen);
            }
        }
        else {
            for (const key of Object.keys(value)) {
                traverse(value[key], true, seen);
            }
        }
        return value;
    }
    function batch(fn) {
        batchDepth += 1;
        try {
            return fn();
        }
        finally {
            batchDepth -= 1;
            if (batchDepth === 0)
                flushJobs();
        }
    }
    function nextTick(callback) {
        return Promise.resolve().then(() => callback?.());
    }
    function snapshot(obj) {
        return deepCloneSafe(obj);
    }
    function bind(element, reactiveObj, property, attribute = 'value') {
        const el = typeof element === 'string' ? document.querySelector(element) : element;
        if (!el)
            return;
        // Validate property to prevent prototype pollution
        if (!validateStorageKey(property)) {
            console.error('OneKit Security: Invalid property key (prototype pollution attempt blocked)');
            return;
        }
        // Set initial value
        const initialValue = reactiveObj[property];
        if (initialValue !== undefined) {
            el[attribute] = initialValue;
        }
        el.addEventListener('input', function () {
            // Sanitize input value
            let value = this[attribute];
            if (typeof value === 'string') {
                // For text inputs, sanitize but preserve content
                value = value.replace(/\0/g, ''); // Remove null bytes
            }
            reactiveObj[property] = value;
        });
        watch(property, function (newValue) {
            // Sanitize output value for HTML attributes
            if (typeof newValue === 'string' && attribute === 'innerHTML') {
                el[attribute] = newValue; // Note: sanitization should be handled by caller
            }
            else {
                el[attribute] = newValue;
            }
        });
    }

    const blockedIdentifiers = new Set(['globalThis', 'window', 'document', 'Function', 'eval', 'constructor', '__proto__', 'prototype', 'import', 'new']);
    function tokenize(input) {
        const tokens = [];
        let index = 0;
        while (index < input.length) {
            const rest = input.slice(index);
            const whitespace = rest.match(/^\s+/);
            if (whitespace) {
                index += whitespace[0].length;
                continue;
            }
            const string = rest.match(/^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
            if (string) {
                tokens.push({ type: 'string', value: string[0] });
                index += string[0].length;
                continue;
            }
            const number = rest.match(/^\d+(?:\.\d+)?/);
            if (number) {
                tokens.push({ type: 'number', value: number[0] });
                index += number[0].length;
                continue;
            }
            const identifier = rest.match(/^[A-Za-z_$][\w$]*/);
            if (identifier) {
                if (blockedIdentifiers.has(identifier[0]))
                    throw new Error(`Blocked identifier: ${identifier[0]}`);
                tokens.push({ type: 'identifier', value: identifier[0] });
                index += identifier[0].length;
                continue;
            }
            const operator = rest.match(/^(===|!==|==|!=|>=|<=|&&|\|\||[+\-*/%><!?:.,()[\]])/);
            if (operator) {
                const value = operator[0];
                tokens.push({ type: value.match(/^[()[\].,?:]$/) ? 'punctuation' : 'operator', value });
                index += value.length;
                continue;
            }
            throw new Error(`Unsupported token near: ${rest.slice(0, 12)}`);
        }
        tokens.push({ type: 'eof', value: '' });
        return tokens;
    }
    class Parser {
        tokens;
        context;
        index = 0;
        constructor(tokens, context) {
            this.tokens = tokens;
            this.context = context;
        }
        parse() {
            const result = this.parseConditional();
            if (this.peek().type !== 'eof')
                throw new Error(`Unexpected token: ${this.peek().value}`);
            return result;
        }
        peek() { return this.tokens[this.index]; }
        take(value) {
            const token = this.peek();
            if (value && token.value !== value)
                throw new Error(`Expected ${value}, received ${token.value}`);
            this.index += 1;
            return token;
        }
        parseConditional() {
            const condition = this.parseOr();
            if (this.peek().value !== '?')
                return condition;
            this.take('?');
            const whenTrue = this.parseConditional();
            this.take(':');
            const whenFalse = this.parseConditional();
            return condition ? whenTrue : whenFalse;
        }
        parseOr() {
            let value = this.parseAnd();
            while (this.peek().value === '||') {
                this.take();
                const right = this.parseAnd();
                value = value || right;
            }
            return value;
        }
        parseAnd() {
            let value = this.parseEquality();
            while (this.peek().value === '&&') {
                this.take();
                const right = this.parseEquality();
                value = value && right;
            }
            return value;
        }
        parseEquality() {
            let value = this.parseComparison();
            while (['===', '!==', '==', '!='].includes(this.peek().value)) {
                const operator = this.take().value;
                const right = this.parseComparison();
                value = operator === '===' ? value === right : operator === '!==' ? value !== right : operator === '==' ? value == right : value != right;
            }
            return value;
        }
        parseComparison() {
            let value = this.parseTerm();
            while (['>', '<', '>=', '<='].includes(this.peek().value)) {
                const operator = this.take().value;
                const right = this.parseTerm();
                if (operator === '>')
                    value = value > right;
                if (operator === '<')
                    value = value < right;
                if (operator === '>=')
                    value = value >= right;
                if (operator === '<=')
                    value = value <= right;
            }
            return value;
        }
        parseTerm() {
            let value = this.parseFactor();
            while (['+', '-'].includes(this.peek().value)) {
                const operator = this.take().value;
                const right = this.parseFactor();
                value = operator === '+' ? value + right : value - right;
            }
            return value;
        }
        parseFactor() {
            let value = this.parseUnary();
            while (['*', '/', '%'].includes(this.peek().value)) {
                const operator = this.take().value;
                const right = this.parseUnary();
                if (operator === '*')
                    value = value * right;
                if (operator === '/')
                    value = value / right;
                if (operator === '%')
                    value = value % right;
            }
            return value;
        }
        parseUnary() {
            if (this.peek().value === '!') {
                this.take();
                return !this.parseUnary();
            }
            if (this.peek().value === '-') {
                this.take();
                return -this.parseUnary();
            }
            if (this.peek().value === '+') {
                this.take();
                return +this.parseUnary();
            }
            return this.parsePostfix().value;
        }
        parsePostfix() {
            let reference = this.parsePrimary();
            while (this.peek().value === '.' || this.peek().value === '[' || this.peek().value === '(') {
                if (this.peek().value === '.') {
                    this.take('.');
                    const key = this.take().value;
                    if (blockedIdentifiers.has(key))
                        throw new Error(`Blocked property: ${key}`);
                    const owner = reference.value;
                    reference = { value: owner == null ? undefined : owner[key], owner };
                }
                else if (this.peek().value === '[') {
                    this.take('[');
                    const key = this.parseConditional();
                    this.take(']');
                    const owner = reference.value;
                    reference = { value: owner == null ? undefined : owner[key], owner };
                }
                else {
                    this.take('(');
                    const args = [];
                    if (this.peek().value !== ')') {
                        do {
                            args.push(this.parseConditional());
                        } while (this.peek().value === ',' && (this.take(), true));
                    }
                    this.take(')');
                    if (typeof reference.value !== 'function')
                        throw new Error('Expression value is not callable');
                    reference = { value: reference.value.apply(reference.owner ?? this.context, args), owner: this.context };
                }
            }
            return reference;
        }
        parsePrimary() {
            const token = this.take();
            if (token.type === 'number')
                return { value: Number(token.value), owner: this.context };
            if (token.type === 'string')
                return { value: JSON.parse(token.value[0] === '"' ? token.value : `"${token.value.slice(1, -1).replace(/"/g, '\\"')}"`), owner: this.context };
            if (token.value === '(') {
                const value = this.parseConditional();
                this.take(')');
                return { value, owner: this.context };
            }
            if (token.type === 'identifier') {
                if (token.value === 'true')
                    return { value: true, owner: this.context };
                if (token.value === 'false')
                    return { value: false, owner: this.context };
                if (token.value === 'null')
                    return { value: null, owner: this.context };
                return { value: this.context[token.value], owner: this.context };
            }
            throw new Error(`Unexpected token: ${token.value}`);
        }
    }
    function evaluateSafeExpression(expression, context) {
        if (!expression.trim() || /[;{}]|=>|`/.test(expression))
            return undefined;
        try {
            return new Parser(tokenize(expression), context ?? {}).parse();
        }
        catch {
            return undefined;
        }
    }

    // Template Engine Module with Directives
    const directives = {};
    /**
     * Register (or replace) a directive usable as `ok-<name>` in templates.
     * Returns an unregister function that removes this handler only if it is
     * still the registered one, so a later replacement is never clobbered.
     * Existing callers that ignore the return value are unaffected.
     */
    function registerDirective(name, handler) {
        directives[name] = handler;
        return () => {
            if (directives[name] === handler) {
                delete directives[name];
            }
        };
    }
    /** Remove a directive by name. Returns whether one was registered. */
    function unregisterDirective(name) {
        if (!(name in directives))
            return false;
        delete directives[name];
        return true;
    }
    /** Whether a directive is currently registered under `name`. */
    function hasDirective(name) {
        return name in directives;
    }
    // Parse directive from attribute name
    function parseDirective(attrName) {
        // Directive names may be kebab-case (ok-my-directive); modifiers follow a dot.
        const directiveRegex = /^ok-([a-zA-Z_][a-zA-Z0-9_-]*?)(?:\.(.*))?$/;
        const match = attrName.match(directiveRegex);
        if (!match)
            return null;
        const name = match[1];
        const modifiers = match[2] ? match[2].split('.') : [];
        return { name, modifiers, rawName: attrName };
    }
    // Evaluate the deliberately small, side-effect-limited expression grammar.
    // No dynamic JavaScript compilation is used here.
    function evaluateExpression(expression, context) {
        return evaluateSafeExpression(expression, context ?? {});
    }
    function assignExpression(expression, context, value) {
        const path = expression.trim().split('.');
        if (!path.length || path.some(part => !/^[A-Za-z_$][\w$]*$/.test(part)))
            return false;
        let target = context;
        for (const key of path.slice(0, -1)) {
            if (target == null || typeof target !== 'object')
                return false;
            target = target[key];
        }
        if (target == null || typeof target !== 'object')
            return false;
        target[path[path.length - 1]] = value;
        return true;
    }
    // Compile template with directives. When `adoptRoot` is given (hydration),
    // directive/interpolation bindings attach to the existing server-rendered
    // nodes paired by position instead of the freshly parsed template nodes, and
    // interpolation does not rewrite server text until the value actually
    // changes. Returns null when the server structure cannot be paired.
    function compileTemplate(template, context, adoptRoot, options = {}) {
        // Create a temporary container
        const container = document.createElement('div');
        container.innerHTML = sanitizeHTML(template);
        const templateRoot = container.firstElementChild;
        let adoptPairs = null;
        if (adoptRoot) {
            if (!templateRoot || templateRoot.tagName !== adoptRoot.tagName)
                return null;
            adoptPairs = new Map();
            const pair = (templateNode, adoptNode) => {
                if (templateNode.nodeType !== adoptNode.nodeType)
                    return false;
                if (templateNode.nodeType === Node.ELEMENT_NODE &&
                    templateNode.tagName !== adoptNode.tagName)
                    return false;
                if (templateNode.childNodes.length !== adoptNode.childNodes.length)
                    return false;
                adoptPairs.set(templateNode, adoptNode);
                if (templateNode.nodeType === Node.ELEMENT_NODE) {
                    const templateEl = templateNode;
                    const adoptEl = adoptNode;
                    Array.from(templateEl.attributes).forEach((attr) => {
                        if (!attr.name.startsWith('ok-'))
                            adoptEl.setAttribute(attr.name, attr.value);
                    });
                    Array.from(adoptEl.attributes).forEach((attr) => {
                        if (attr.name.startsWith('ok-'))
                            adoptEl.removeAttribute(attr.name);
                        else if (!options.preserveServerText && !templateEl.hasAttribute(attr.name)) {
                            adoptEl.removeAttribute(attr.name);
                        }
                    });
                }
                for (let i = 0; i < templateNode.childNodes.length; i += 1) {
                    if (!pair(templateNode.childNodes[i], adoptNode.childNodes[i]))
                        return false;
                }
                return true;
            };
            if (!pair(templateRoot, adoptRoot))
                return null;
        }
        const resolveNode = (node) => adoptPairs?.get(node) ?? node;
        // Process all elements for directives.
        //
        // Directives inside an ok-for row (including other directives on the
        // ok-for element itself, and any nested ok-for) are NOT bound here: the
        // item/index variables are not in scope at this level. Their attributes
        // stay in place so the ok-for handler's per-item compileTemplate call
        // binds them against the item context. Only the ok-for attribute itself
        // is consumed at this level.
        const hasForDirective = (element) => Array.from(element.attributes).some(attr => parseDirective(attr.name)?.name === 'for');
        const elements = container.querySelectorAll('*');
        // Snapshot before collection removes any ok-for attribute, so row
        // descendants are still recognisable after their ancestor is processed.
        const forElements = new Set();
        elements.forEach(element => {
            if (hasForDirective(element))
                forElements.add(element);
        });
        const isInsideForRow = (node) => {
            let current = node.parentNode;
            while (current && current !== container) {
                if (forElements.has(current))
                    return true;
                current = current.parentNode;
            }
            return false;
        };
        const directiveBindings = [];
        elements.forEach(element => {
            if (isInsideForRow(element))
                return;
            const elementHasFor = forElements.has(element);
            const attributes = Array.from(element.attributes);
            attributes.forEach(attr => {
                const directive = parseDirective(attr.name);
                if (!directive)
                    return;
                // Sibling directives on the ok-for element belong to the row scope.
                if (elementHasFor && directive.name !== 'for')
                    return;
                const { name, modifiers, rawName } = directive;
                const expression = attr.value;
                // Remove the directive attribute
                element.removeAttribute(rawName);
                // Store binding for later processing
                directiveBindings.push({
                    element,
                    directive: name,
                    expression,
                    modifiers
                });
            });
        });
        // Process directive bindings
        directiveBindings.forEach(binding => {
            const handler = directives[binding.directive];
            if (!handler) {
                console.warn(`Unknown directive: o-${binding.directive}`);
                return;
            }
            const directiveCtx = {
                element: resolveNode(binding.element),
                expression: binding.expression,
                modifiers: binding.modifiers,
                rootContext: context
            };
            // Create reactive binding
            const getter = () => evaluateExpression(binding.expression, context);
            if (handler.bind) {
                // Event expressions must run only when the event fires, not during bind.
                directiveCtx.value = binding.directive === 'on' ? undefined : getter();
                handler.bind(directiveCtx);
            }
            let effectFn;
            if (handler.update) {
                // Create effect for reactive updates
                effectFn = effect(() => {
                    const newValue = getter();
                    directiveCtx.oldValue = directiveCtx.value;
                    directiveCtx.value = newValue;
                    handler.update(directiveCtx);
                });
            }
            binding.cleanup = () => {
                if (effectFn)
                    stop(effectFn);
                handler.unbind?.(directiveCtx);
            };
            directiveCtx.element.__onekitTemplateCleanup = binding.cleanup;
            onScopeDispose(binding.cleanup);
        });
        // Compile text interpolations into fine-grained text-node effects.
        // Each effect updates only its own text node instead of replacing the root DOM.
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        let currentNode = walker.nextNode();
        while (currentNode) {
            textNodes.push(currentNode);
            currentNode = walker.nextNode();
        }
        textNodes.forEach((textNode) => {
            const source = textNode.nodeValue ?? '';
            if (!/\{\{[^}]+\}\}/.test(source))
                return;
            // Row text is interpolated by the per-item compile, where the
            // item/index variables are in scope.
            if (isInsideForRow(textNode))
                return;
            const target = resolveNode(textNode);
            let firstRun = true;
            effect(() => {
                const rendered = source.replace(/\{\{([^}]+)\}\}/g, (_match, expression) => {
                    const value = evaluateExpression(String(expression).trim(), context);
                    return value === undefined || value === null ? '' : String(value);
                });
                // Hydration: preserve server text until the value actually changes.
                if (firstRun && adoptPairs && options.preserveServerText) {
                    firstRun = false;
                    return;
                }
                firstRun = false;
                target.nodeValue = rendered;
            });
        });
        // Return the first child (the actual template content)
        if (adoptRoot)
            return adoptRoot;
        return container.firstElementChild || container;
    }
    // Built-in directives
    // ok-if directive
    registerDirective('if', {
        bind(ctx) {
            ctx.element.style.display = ctx.value ? '' : 'none';
        },
        update(ctx) {
            ctx.element.style.display = ctx.value ? '' : 'none';
        }
    });
    // v-show directive
    registerDirective('show', {
        bind(ctx) {
            ctx.element.style.display = ctx.value ? '' : 'none';
        },
        update(ctx) {
            ctx.element.style.display = ctx.value ? '' : 'none';
        }
    });
    /**
     * Longest subsequence of reused ok-for rows whose previous indexes are
     * already increasing in the new order — those rows are in correct
     * relative DOM order and never need to move. Patience algorithm,
     * O(n log n); only runs when an update actually reorders rows.
     */
    function longestOrderedBlocks(ordered, previousBlocks) {
        const reused = ordered.filter(block => previousBlocks.get(block.key) === block);
        // tails[l] = index into `reused` of the smallest possible tail of an
        // increasing subsequence of length l + 1.
        const tails = [];
        const predecessor = new Array(reused.length).fill(-1);
        for (let i = 0; i < reused.length; i += 1) {
            let lo = 0;
            let hi = tails.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (reused[tails[mid]].index < reused[i].index)
                    lo = mid + 1;
                else
                    hi = mid;
            }
            if (lo > 0)
                predecessor[i] = tails[lo - 1];
            tails[lo] = i;
        }
        const stable = new Set();
        let cursor = tails.length ? tails[tails.length - 1] : -1;
        while (cursor !== -1) {
            stable.add(reused[cursor]);
            cursor = predecessor[cursor];
        }
        return stable;
    }
    // ok-for directive
    registerDirective('for', {
        bind(ctx) {
            const forMatch = ctx.expression.match(/^\s*\(?(\w+)(?:\s*,\s*(\w+))?\)?\s+in\s+(.+)$/);
            if (!forMatch) {
                console.error('Invalid ok-for expression:', ctx.expression);
                return;
            }
            const [, itemName, indexName, collectionExpr] = forMatch;
            const templateElement = ctx.element.cloneNode(true);
            const parent = ctx.element.parentElement;
            if (!parent)
                return;
            parent.removeChild(ctx.element);
            let blocks = new Map();
            const itemKey = (item, index) => {
                if (item && typeof item === 'object') {
                    const record = item;
                    const key = record.id ?? record.key;
                    if (typeof key === 'string' || typeof key === 'number')
                        return key;
                }
                return index;
            };
            const renderList = (items) => {
                if (!Array.isArray(items)) {
                    console.error('ok-for collection must be an array:', collectionExpr);
                    return;
                }
                const nextBlocks = new Map();
                const ordered = [];
                const seenKeys = new Set();
                // Surviving rows keep their relative DOM order when their previous
                // indexes increase monotonically; then no surviving row needs to
                // move at all (the common remove/append/update case).
                let orderStable = true;
                let lastPreviousIndex = -1;
                let surviving = 0;
                items.forEach((item, index) => {
                    const baseKey = itemKey(item, index);
                    let key = baseKey;
                    if (seenKeys.has(baseKey)) {
                        key = `${String(baseKey)}::duplicate:${index}`;
                        console.warn(`[OneKit] Duplicate ok-for key "${String(baseKey)}"; using a positional fallback for item ${index}.`);
                    }
                    seenKeys.add(key);
                    const previous = blocks.get(key);
                    if (previous) {
                        surviving += 1;
                        // Only write through the row proxy when the value actually
                        // changed: an unchanged write still costs the proxy traps and
                        // reactive set on every row of every update.
                        if (previous.item !== item) {
                            previous.context[itemName] = item;
                            previous.item = item;
                        }
                        if (indexName && previous.index !== index) {
                            previous.context[indexName] = index;
                        }
                        if (previous.index < lastPreviousIndex)
                            orderStable = false;
                        else
                            lastPreviousIndex = previous.index;
                        nextBlocks.set(key, previous);
                        ordered.push(previous);
                        return;
                    }
                    // Row scope: item/index are reactive locals; every other name
                    // delegates live to the parent context (no spread snapshot, so
                    // root state and methods stay current inside the row, and writes
                    // to non-local names land on the parent). Nested ok-for rows chain
                    // through this context the same way.
                    const locals = reactive({
                        [itemName]: item,
                        ...(indexName ? { [indexName]: index } : {}),
                    });
                    const parentContext = (ctx.rootContext ?? {});
                    const context = new Proxy(locals, {
                        get(target, key) {
                            if (key in target)
                                return Reflect.get(target, key);
                            return parentContext[key];
                        },
                        set(target, key, value) {
                            if (key === itemName || key === indexName) {
                                return Reflect.set(target, key, value);
                            }
                            parentContext[key] = value;
                            return true;
                        },
                        has(target, key) {
                            return key in target || key in parentContext;
                        },
                    });
                    const scope = effectScope(true);
                    const element = scope.run(() => compileTemplate(templateElement.outerHTML, context));
                    const block = { key, element, scope, context, item, index };
                    nextBlocks.set(key, block);
                    ordered.push(block);
                });
                // Batch disposal, and take stale rows out of the DOM *before*
                // placement. Leaving them in place while placing by child index
                // shifted every surviving row one slot, so removing the first of
                // n rows re-inserted all n-1 survivors (O(n^2) DOM moves over a
                // remove-all). Disposal still runs while the row is attached,
                // exactly as before.
                blocks.forEach((block, key) => {
                    if (!nextBlocks.has(key)) {
                        block.scope.dispose();
                        if (block.element.parentNode === parent)
                            parent.removeChild(block.element);
                    }
                });
                // The parent is owned by this list: drop any child that is not a
                // surviving row (static siblings, adopted server rows). The length
                // check keeps the common case free of a childNodes snapshot and a
                // membership set; the sweep itself is O(n), not the old
                // ordered.includes() scan inside the loop.
                if (parent.childNodes.length > surviving) {
                    const survivingElements = new Set();
                    ordered.forEach(block => {
                        if (block.element.parentNode === parent)
                            survivingElements.add(block.element);
                    });
                    Array.from(parent.childNodes).forEach((node) => {
                        if (!survivingElements.has(node))
                            parent.removeChild(node);
                    });
                }
                if (surviving === 0 && parent.childNodes.length === 0 && ordered.length > 1) {
                    // Initial render (or refill after emptying): one fragment append
                    // instead of one insertBefore per row.
                    const fragment = document.createDocumentFragment();
                    ordered.forEach(block => fragment.appendChild(block.element));
                    parent.appendChild(fragment);
                }
                else {
                    // Keyed placement, back to front so each row's successor is
                    // already in its final place and can anchor the insert. Rows in
                    // the longest already-ordered subsequence never move; on a
                    // stable update that is every surviving row, so only new (or
                    // externally detached) rows are inserted.
                    const stable = orderStable ? null : longestOrderedBlocks(ordered, blocks);
                    for (let i = ordered.length - 1; i >= 0; i -= 1) {
                        const block = ordered[i];
                        if (block.element.parentNode === parent && (!stable || stable.has(block)))
                            continue;
                        parent.insertBefore(block.element, ordered[i + 1]?.element ?? null);
                    }
                }
                ordered.forEach((block, index) => { block.index = index; });
                blocks = nextBlocks;
            };
            ctx.element.__onekitForUpdate = renderList;
            ctx.element.__onekitForCollectionExpr = collectionExpr;
            renderList(evaluateExpression(collectionExpr, ctx.rootContext));
            onScopeDispose(() => {
                blocks.forEach(block => block.scope.dispose());
                blocks.clear();
            });
        },
        update(ctx) {
            const element = ctx.element;
            const renderList = element.__onekitForUpdate;
            const collectionExpr = element.__onekitForCollectionExpr;
            renderList?.(collectionExpr ? evaluateExpression(collectionExpr, ctx.rootContext) : ctx.value);
        }
    });
    // v-bind directive
    registerDirective('bind', {
        bind(ctx) {
            updateBind(ctx);
        },
        update(ctx) {
            updateBind(ctx);
        }
    });
    function updateBind(ctx) {
        const element = ctx.element;
        const attrName = ctx.modifiers[0] || 'value'; // Default to 'value' if no modifier
        if (attrName === 'class') {
            element.className = ctx.value == null ? '' : String(ctx.value);
        }
        else if (attrName === 'style') {
            if (ctx.value && typeof ctx.value === 'object') {
                Object.assign(element.style, ctx.value);
            }
            else {
                element.removeAttribute('style');
            }
        }
        else if (attrName === 'href' || attrName === 'src') {
            const safeURL = ctx.value == null ? '' : sanitizeURL(String(ctx.value));
            if (safeURL)
                element.setAttribute(attrName, safeURL);
            else
                element.removeAttribute(attrName);
        }
        else if (ctx.value == null || ctx.value === false) {
            element.removeAttribute(attrName);
        }
        else {
            element.setAttribute(attrName, String(ctx.value));
        }
    }
    // o-model directive
    registerDirective('model', {
        bind(ctx) {
            const element = ctx.element;
            const eventType = getEventType(element);
            // Set initial value
            setElementValue(element, ctx.value);
            // Listen for changes
            const handler = () => {
                const newValue = getElementValue(element);
                if (!assignExpression(ctx.expression, ctx.rootContext, newValue)) {
                    console.error('ok-model expression must be an assignable property path:', ctx.expression);
                }
            };
            element.addEventListener(eventType, handler);
            // Store cleanup
            element._vmodelCleanup = handler;
        },
        update(ctx) {
            const element = ctx.element;
            setElementValue(element, ctx.value);
        },
        unbind(ctx) {
            const element = ctx.element;
            const handler = element._vmodelCleanup;
            if (handler) {
                const eventType = getEventType(element);
                element.removeEventListener(eventType, handler);
            }
        }
    });
    function getEventType(element) {
        const tagName = element.tagName.toLowerCase();
        const type = element.type;
        if (tagName === 'select')
            return 'change';
        if (type === 'checkbox' || type === 'radio')
            return 'change';
        return 'input';
    }
    function getElementValue(element) {
        const tagName = element.tagName.toLowerCase();
        if (tagName === 'select') {
            const select = element;
            if (select.multiple) {
                return Array.from(select.selectedOptions).map(option => option.value);
            }
            return select.value;
        }
        const inputElement = element;
        const type = inputElement.type;
        if (type === 'checkbox') {
            return inputElement.checked;
        }
        if (type === 'radio') {
            return inputElement.checked ? inputElement.value : undefined;
        }
        if (type === 'number') {
            return parseFloat(inputElement.value) || 0;
        }
        return inputElement.value;
    }
    function setElementValue(element, value) {
        const tagName = element.tagName.toLowerCase();
        if (tagName === 'select') {
            const select = element;
            if (select.multiple && Array.isArray(value)) {
                Array.from(select.options).forEach(option => {
                    option.selected = value.includes(option.value);
                });
            }
            else {
                select.value = value;
            }
            return;
        }
        const inputElement = element;
        const type = inputElement.type;
        if (type === 'checkbox') {
            inputElement.checked = Boolean(value);
            return;
        }
        if (type === 'radio') {
            inputElement.checked = inputElement.value === value;
            return;
        }
        inputElement.value = value;
    }
    // v-on directive
    registerDirective('on', {
        bind(ctx) {
            const element = ctx.element;
            const eventType = ctx.modifiers[0] || 'click'; // Default to click
            const handler = (event) => {
                // Prevent default if .prevent modifier
                if (ctx.modifiers.includes('prevent')) {
                    event.preventDefault();
                }
                // Stop propagation if .stop modifier
                if (ctx.modifiers.includes('stop')) {
                    event.stopPropagation();
                }
                // Preserve the reactive root Proxy so methods and state remain available.
                const eventContext = new Proxy({ $event: event }, {
                    get(target, key) {
                        if (key === '$event')
                            return target.$event;
                        return ctx.rootContext?.[key];
                    },
                    has(_target, key) {
                        return key === '$event' || key in (ctx.rootContext ?? {});
                    },
                });
                evaluateExpression(ctx.expression, eventContext);
            };
            element.addEventListener(eventType, handler);
            // Store cleanup
            element._vonCleanup = { eventType, handler };
        },
        unbind(ctx) {
            const element = ctx.element;
            const cleanup = element._vonCleanup;
            if (cleanup) {
                element.removeEventListener(cleanup.eventType, cleanup.handler);
            }
        }
    });
    // Initialize built-in directives
    function initTemplateEngine() {
        // Directives are already registered above
    }

    /* OneKit style: a tiny host registry breaks the component <-> vdom import cycle.
       The vdom renderer only needs to activate, update, and destroy component
       instances it encounters; the component module registers those operations
       when it loads. A component instance can only exist after the component
       module has loaded, so the host is always registered before first use. */
    let host = null;
    function registerComponentHost(next) {
        host = next;
    }
    function getComponentHost() {
        if (!host) {
            throw new Error('OneKit component host is not registered; import the component module before rendering component vnodes.');
        }
        return host;
    }

    /* OneKit style: predictable DOM ownership, keyed updates, explicit prop diffing, and small renderer primitives. */
    const eventListeners = new WeakMap();
    /** Record a listener attached outside the renderer (hydration) so patch cleanup can remove it. */
    function trackEventListener(element, event, listener) {
        const listeners = eventListeners.get(element) ?? new Map();
        listeners.set(event, listener);
        eventListeners.set(element, listeners);
    }
    /** Drop a tracked listener record when it still points at the given listener. */
    function untrackEventListener(element, event, listener) {
        const listeners = eventListeners.get(element);
        if (listeners?.get(event) === listener)
            listeners.delete(event);
    }
    const booleanAttributes$1 = new Set([
        'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls',
        'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert',
        'ismap', 'itemscope', 'loop', 'multiple', 'muted', 'nomodule',
        'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed',
        'selected',
    ]);
    const voidTags = new Set([
        'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
        'link', 'meta', 'param', 'source', 'track', 'wbr',
    ]);
    function hyphenateStyleKey(key) {
        if (key.startsWith('--'))
            return key;
        return key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    }
    /** Parse a style string into sanitized [property, value] declarations. */
    function parseStyleDeclarations(style) {
        const declarations = [];
        let current = '';
        let depth = 0;
        let quote = '';
        const parts = [];
        for (const char of style) {
            if (quote) {
                current += char;
                if (char === quote)
                    quote = '';
            }
            else if (char === '"' || char === "'") {
                quote = char;
                current += char;
            }
            else if (char === '(') {
                depth += 1;
                current += char;
            }
            else if (char === ')') {
                depth = Math.max(0, depth - 1);
                current += char;
            }
            else if (char === ';' && depth === 0) {
                parts.push(current);
                current = '';
            }
            else {
                current += char;
            }
        }
        if (current)
            parts.push(current);
        for (const part of parts) {
            const colon = part.indexOf(':');
            if (colon <= 0)
                continue;
            const property = part.slice(0, colon).trim();
            const value = part.slice(colon + 1).trim();
            if (!/^(--)?[A-Za-z][A-Za-z0-9-]*$/.test(property) || !value)
                continue;
            const safeValue = sanitizeStyleValue(value);
            if (safeValue)
                declarations.push([property.startsWith('--') ? property : property.toLowerCase(), safeValue]);
        }
        return declarations;
    }
    /** Normalize an object or string style prop into sanitized declarations (SSR/client shared shape). */
    function styleDeclarations(value) {
        if (typeof value === 'string')
            return parseStyleDeclarations(value);
        if (!value || typeof value !== 'object')
            return [];
        const declarations = [];
        for (const [key, item] of Object.entries(value)) {
            if (item == null || item === false || item === '')
                continue;
            const safeValue = sanitizeStyleValue(String(item));
            if (safeValue)
                declarations.push([hyphenateStyleKey(key), safeValue]);
        }
        return declarations;
    }
    function createElement(tag, props = {}, ...children) {
        const normalized = children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false).map(child => typeof child === 'object' ? child : String(child));
        return {
            tag,
            props: props || {},
            children: normalized,
            key: props?.key
        };
    }
    function isFragment(vnode) { return vnode.tag === 'fragment'; }
    function setProp(element, prop, value, oldValue) {
        if (prop === 'key' || prop === 'children')
            return;
        if (prop === 'ref') {
            if (oldValue && oldValue !== value) {
                if (typeof oldValue === 'function')
                    oldValue(null);
                else if (typeof oldValue === 'object')
                    oldValue.current = null;
            }
            if (typeof value === 'function')
                value(element);
            else if (value && typeof value === 'object')
                value.current = element;
            return;
        }
        if (/^on/i.test(prop)) {
            const event = prop.slice(2).toLowerCase();
            if (!event)
                return;
            const registered = eventListeners.get(element);
            const previousListener = registered?.get(event);
            if (previousListener && previousListener !== value) {
                element.removeEventListener(event, previousListener);
                registered?.delete(event);
            }
            else if (oldValue && typeof oldValue === 'function' && oldValue !== value) {
                element.removeEventListener(event, oldValue);
            }
            if (typeof value === 'function' && value !== oldValue) {
                element.addEventListener(event, value);
                const listeners = registered ?? new Map();
                listeners.set(event, value);
                eventListeners.set(element, listeners);
            }
            return;
        }
        if (prop === 'className' || prop === 'htmlFor') {
            const attribute = prop === 'className' ? 'class' : 'for';
            if (value == null || value === false)
                element.removeAttribute(attribute);
            else
                element.setAttribute(attribute, String(value));
            return;
        }
        if (prop === 'style' && value != null && value !== false) {
            const style = element.style;
            if (!style)
                return;
            const next = new Map(styleDeclarations(value));
            styleDeclarations(oldValue).forEach(([key]) => {
                if (!next.has(key))
                    style.removeProperty(key);
            });
            next.forEach((item, key) => style.setProperty(key, item));
            if (next.size === 0)
                element.removeAttribute('style');
            return;
        }
        if (prop === 'style') {
            element.removeAttribute('style');
            return;
        }
        const propertyNames = new Set(['value', 'checked', 'selected', 'selectedIndex', 'disabled', 'readOnly', 'required', 'multiple', 'muted', 'hidden']);
        if (propertyNames.has(prop) && prop in element) {
            try {
                element[prop] = value == null ? (typeof value === 'boolean' ? false : '') : value;
            }
            catch { /* fall through to attribute */ }
        }
        if (value == null || value === false) {
            element.removeAttribute(prop);
            const booleanProps = new Set(['checked', 'disabled', 'hidden', 'multiple', 'muted', 'required', 'readOnly', 'selected']);
            if (booleanProps.has(prop) && prop in element) {
                try {
                    element[prop] = false;
                }
                catch { /* read-only DOM property */ }
            }
            return;
        }
        if (value === true) {
            // Boolean attributes serialize bare; enumerated/other attributes need "true"
            // so client DOM matches SSR output and hydration expectations.
            element.setAttribute(prop, booleanAttributes$1.has(prop.toLowerCase()) ? '' : 'true');
            return;
        }
        if (['href', 'src', 'action', 'formaction', 'poster'].includes(prop.toLowerCase()) && !isSafeURL(String(value))) {
            element.removeAttribute(prop);
            return;
        }
        if (prop in element && typeof value !== 'string') {
            try {
                element[prop] = value;
                return;
            }
            catch { /* fall through to attribute */ }
        }
        element.setAttribute(prop, String(value));
    }
    function updateProps(element, next, previous) {
        const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
        keys.forEach(prop => setProp(element, prop, next[prop], previous[prop]));
    }
    function isStatefulComponent(tag) {
        return tag.__onekitStateful === true;
    }
    function renderComponent(vnode) {
        const result = vnode.tag(vnode.props);
        if (result && typeof result === 'object' && 'element' in result && 'update' in result) {
            const instance = result;
            const node = instance.element ?? document.createElement('div');
            if (node.nodeType === Node.ELEMENT_NODE) {
                node._componentVNode = vnode;
                node._componentInstance = instance;
                setProp(node, 'ref', vnode.props.ref);
            }
            return node;
        }
        const rendered = result;
        const node = render(rendered);
        if (node.nodeType === Node.ELEMENT_NODE) {
            node._componentVNode = rendered;
            setProp(node, 'ref', vnode.props.ref);
        }
        return node;
    }
    function render(vnode) {
        if (typeof vnode === 'string')
            return document.createTextNode(vnode);
        if (Array.isArray(vnode)) {
            const fragment = document.createDocumentFragment();
            vnode.forEach(child => fragment.appendChild(render(child)));
            return fragment;
        }
        if (vnode == null || typeof vnode === 'boolean')
            return document.createTextNode('');
        if (isFragment(vnode)) {
            const fragment = document.createDocumentFragment();
            vnode.children.forEach(child => fragment.appendChild(render(child)));
            return fragment;
        }
        if (typeof vnode.tag === 'function')
            return renderComponent(vnode);
        const element = document.createElement(vnode.tag);
        updateProps(element, vnode.props, {});
        // Void elements cannot have children in HTML; SSR drops them, so client does too.
        if (voidTags.has(vnode.tag.toLowerCase())) {
            element._vnode = vnode;
            return element;
        }
        vnode.children.forEach(child => {
            const childNode = render(child);
            element.appendChild(childNode);
            if (childNode.nodeType === Node.ELEMENT_NODE && childNode._componentInstance) {
                getComponentHost().activate(childNode._componentInstance);
            }
        });
        element._vnode = vnode;
        return element;
    }
    function patchNode(parent, domNode, next, previous) {
        if (previous === undefined || domNode === null) {
            const created = render(next);
            parent.appendChild(created);
            if (created.nodeType === Node.ELEMENT_NODE && created._componentInstance)
                getComponentHost().activate(created._componentInstance);
            return created.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? parent.lastChild : created;
        }
        if (typeof next === 'string' && typeof previous === 'string') {
            if (next !== previous && domNode.nodeValue !== next)
                domNode.nodeValue = next;
            return domNode;
        }
        const nextIsComponent = typeof next !== 'string' && typeof next.tag === 'function';
        const previousIsComponent = typeof previous !== 'string' && typeof previous.tag === 'function';
        if (nextIsComponent || previousIsComponent) {
            if (nextIsComponent && previousIsComponent && next.tag === previous.tag && next.key === previous.key && domNode.nodeType === Node.ELEMENT_NODE) {
                const element = domNode;
                if (isStatefulComponent(next.tag) && element._componentInstance) {
                    const instance = element._componentInstance;
                    const current = getComponentHost().updateComponentProps(instance, next.props);
                    const currentElement = current?.nodeType === Node.ELEMENT_NODE ? current : element;
                    setProp(currentElement, 'ref', next.props.ref, previous.props.ref);
                    if (current) {
                        current._componentVNode = next;
                        current._componentInstance = instance;
                        return current;
                    }
                    return domNode;
                }
                const previousRendered = element._componentVNode;
                if (previousRendered !== undefined) {
                    const nextRendered = next.tag(next.props);
                    const updated = patchNode(parent, domNode, nextRendered, previousRendered);
                    if (updated?.nodeType === Node.ELEMENT_NODE) {
                        updated._componentVNode = nextRendered;
                    }
                    return updated;
                }
            }
            const nextSibling = domNode.nextSibling;
            if (typeof previous !== 'string') {
                const previousElement = domNode;
                if (previousIsComponent && previousElement._componentInstance) {
                    setProp(previousElement, 'ref', undefined, previous.props.ref);
                    getComponentHost().destroy(previousElement._componentInstance);
                }
                else {
                    const renderedPrevious = previousIsComponent ? previousElement._componentVNode : undefined;
                    cleanupVNode(renderedPrevious ?? previous, domNode);
                }
            }
            const created = nextIsComponent ? renderComponent(next) : render(next);
            if (domNode.parentNode === parent)
                parent.replaceChild(created, domNode);
            else
                parent.insertBefore(created, nextSibling);
            if (created.nodeType === Node.ELEMENT_NODE && created._componentInstance)
                getComponentHost().activate(created._componentInstance);
            return created;
        }
        if (typeof next === 'string' || typeof previous === 'string') {
            if (typeof previous !== 'string')
                cleanupVNode(previous, domNode);
            const created = render(next);
            parent.replaceChild(created, domNode);
            return created;
        }
        if (isFragment(next) || isFragment(previous)) {
            const oldCount = countTopLevelNodes(previous);
            const childNodes = Array.from(parent.childNodes);
            const domIndex = childNodes.findIndex(node => node === domNode);
            const anchor = childNodes[domIndex + oldCount] ?? null;
            let current = domNode;
            for (let index = 0; index < oldCount && current; index += 1) {
                const following = current.nextSibling;
                parent.removeChild(current);
                current = following;
            }
            const created = render(next);
            parent.insertBefore(created, anchor);
            return created.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? parent.childNodes[Math.max(0, Array.from(parent.childNodes).indexOf(anchor) - 1)] ?? null : created;
        }
        if (next.tag !== previous.tag || next.key !== previous.key) {
            cleanupVNode(previous, domNode);
            const created = render(next);
            parent.replaceChild(created, domNode);
            return created;
        }
        const element = domNode;
        updateProps(element, next.props, previous.props);
        patchChildren(element, next.children, previous.children);
        element._vnode = next;
        return element;
    }
    function countTopLevelNodes(vnode) {
        if (typeof vnode === 'string' || !isFragment(vnode))
            return 1;
        return vnode.children.reduce((count, child) => count + countTopLevelNodes(child), 0);
    }
    function patchChildren(parent, nextChildren, previousChildren) {
        // Fragments can occupy more than one DOM node, so retain the fragment-specific
        // path until the renderer has explicit range ownership. The keyed path below
        // deliberately handles one-node element/text children only.
        if (nextChildren.some(child => typeof child !== 'string' && isFragment(child)) ||
            previousChildren.some(child => typeof child !== 'string' && isFragment(child))) {
            patchChildrenLegacy(parent, nextChildren, previousChildren);
            return;
        }
        const domChildren = Array.from(parent.childNodes);
        const entries = previousChildren.map((vnode, index) => ({
            vnode,
            node: domChildren[index],
            used: false,
        })).filter(entry => Boolean(entry.node));
        const keyed = new Map();
        const unkeyed = entries.filter(entry => typeof entry.vnode === 'string' || entry.vnode.key === undefined);
        entries.forEach(entry => {
            if (typeof entry.vnode !== 'string' && entry.vnode.key !== undefined) {
                const bucket = keyed.get(entry.vnode.key) ?? [];
                bucket.push(entry);
                keyed.set(entry.vnode.key, bucket);
            }
        });
        let unkeyedIndex = 0;
        let anchor = parent.firstChild;
        nextChildren.forEach(nextChild => {
            const nextKey = typeof nextChild === 'string' ? undefined : nextChild.key;
            let entry;
            if (nextKey !== undefined) {
                entry = keyed.get(nextKey)?.find(candidate => !candidate.used);
            }
            else {
                while (unkeyedIndex < unkeyed.length && unkeyed[unkeyedIndex].used)
                    unkeyedIndex += 1;
                entry = unkeyed[unkeyedIndex++];
            }
            if (entry) {
                entry.used = true;
                const updated = patchNode(parent, entry.node, nextChild, entry.vnode);
                if (updated) {
                    if (anchor && anchor.parentNode !== parent)
                        anchor = null;
                    if (updated !== anchor)
                        parent.insertBefore(updated, anchor);
                    anchor = updated.nextSibling;
                }
                return;
            }
            const created = render(nextChild);
            if (anchor && anchor.parentNode !== parent)
                anchor = null;
            parent.insertBefore(created, anchor);
            if (created.nodeType === Node.ELEMENT_NODE && created._componentInstance)
                getComponentHost().activate(created._componentInstance);
            anchor = created.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? parent.firstChild : created.nextSibling;
        });
        entries.forEach(entry => {
            if (!entry.used && entry.node.parentNode === parent) {
                const element = entry.node.nodeType === Node.ELEMENT_NODE ? entry.node : null;
                if (element?._componentInstance) {
                    const previousRef = typeof entry.vnode === 'string' ? undefined : entry.vnode.props.ref;
                    setProp(element, 'ref', undefined, previousRef);
                    getComponentHost().destroy(element._componentInstance);
                }
                else
                    cleanupVNode(entry.vnode, entry.node);
                if (entry.node.parentNode === parent)
                    parent.removeChild(entry.node);
            }
        });
    }
    function patchChildrenLegacy(parent, nextChildren, previousChildren) {
        const used = new Set();
        nextChildren.forEach((nextChild, index) => {
            const currentNode = parent.childNodes[index] ?? null;
            const previousChild = previousChildren[index];
            if (currentNode && previousChild !== undefined) {
                const updated = patchNode(parent, currentNode, nextChild, previousChild);
                if (updated)
                    used.add(updated);
            }
            else {
                const created = render(nextChild);
                parent.insertBefore(created, parent.childNodes[index] || null);
                if (created.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)
                    used.add(created);
            }
        });
        Array.from(parent.childNodes).forEach(node => {
            if (!used.has(node)) {
                const oldVNode = node._vnode;
                if (oldVNode)
                    cleanupVNode(oldVNode, node);
                parent.removeChild(node);
            }
        });
    }
    function cleanupVNode(vnode, domNode) {
        if (typeof vnode === 'string')
            return;
        const element = domNode.nodeType === Node.ELEMENT_NODE ? domNode : null;
        if (element) {
            const listeners = eventListeners.get(element);
            listeners?.forEach((listener, event) => element.removeEventListener(event, listener));
            eventListeners.delete(element);
        }
        if (vnode.props.ref)
            setProp(domNode, 'ref', undefined, vnode.props.ref);
        vnode.children.forEach((child, index) => {
            const childNode = domNode.childNodes[index];
            if (childNode)
                cleanupVNode(child, childNode);
        });
    }
    function patch$1(parent, newVNode, oldVNode) {
        patchNode(parent, parent.firstChild, newVNode, oldVNode);
    }
    /**
     * Patch an existing root element in place (component update / hydration).
     * Returns the resulting element, which differs from the input only when the
     * tag or component identity changed.
     */
    function patchElement(element, next, previous) {
        const parent = element.parentNode ?? document.createDocumentFragment();
        if (!element.parentNode)
            parent.appendChild(element);
        const result = patchNode(parent, element, next, previous);
        return result && result.nodeType === Node.ELEMENT_NODE ? result : null;
    }

    // Component System Module
    const components = {};
    const componentInstances = new Map();
    const destroyedInstances = new WeakSet();
    const previousVNodes = new WeakMap();
    const internalHooks = new WeakMap();
    const legacyBindings = new WeakMap();
    function destroyNestedInstances(root, except) {
        const nested = [];
        root.querySelectorAll('*').forEach((el) => {
            if (except && except.contains(el))
                return;
            const instance = componentInstances.get(el);
            if (instance)
                nested.push(instance);
        });
        nested.forEach((instance) => destroy(instance));
    }
    registerDevToolsInspector('components', () => Array.from(componentInstances.values()).map((instance) => ({
        id: instance.componentId,
        name: instance.name,
        mounted: instance.mounted,
        props: instance.props,
        state: instance.state,
    })));
    // Lifecycle hooks registry for composition API style
    const lifecycleHooks = new WeakMap();
    // Current component instance for composition API
    let currentInstance = null;
    // Props validation utilities
    function validatePropType(value, type) {
        switch (type) {
            case 'string':
                return typeof value === 'string';
            case 'number':
                return typeof value === 'number' && !isNaN(value);
            case 'boolean':
                return typeof value === 'boolean';
            case 'object':
                return typeof value === 'object' && value !== null && !Array.isArray(value);
            case 'array':
                return Array.isArray(value);
            case 'function':
                return typeof value === 'function';
            case 'symbol':
                return typeof value === 'symbol';
            default:
                return false;
        }
    }
    function validateProps(props, propDefs, componentName) {
        const validatedProps = {};
        const missingRequired = [];
        const typeErrors = [];
        // Process each prop definition
        for (const propName in propDefs) {
            const def = propDefs[propName];
            const propDef = typeof def === 'string' ? { type: def } : def;
            const providedValue = props[propName];
            // Check if required prop is missing
            if (propDef.required && (providedValue === undefined || providedValue === null)) {
                missingRequired.push(propName);
                continue;
            }
            // Use default value if prop is not provided
            let finalValue = providedValue;
            if (finalValue === undefined || finalValue === null) {
                if (propDef.default !== undefined) {
                    finalValue = typeof propDef.default === 'function' ? propDef.default() : propDef.default;
                }
            }
            // Type validation
            if (finalValue !== undefined && propDef.type) {
                const types = Array.isArray(propDef.type) ? propDef.type : [propDef.type];
                const isValidType = types.some(type => validatePropType(finalValue, type));
                if (!isValidType) {
                    typeErrors.push(`${propName}: expected ${types.join(' or ')}, got ${typeof finalValue}`);
                }
            }
            // Custom validator
            if (finalValue !== undefined && propDef.validator && !propDef.validator(finalValue)) {
                typeErrors.push(`${propName}: custom validation failed`);
            }
            validatedProps[propName] = finalValue;
        }
        // Add any extra props that weren't defined (for flexibility)
        for (const propName in props) {
            if (!(propName in propDefs)) {
                validatedProps[propName] = props[propName];
            }
        }
        // Log validation errors in development
        if ((typeof process !== 'undefined' && process.env.NODE_ENV === 'development') ||
            (typeof window !== 'undefined' && window.__ONEKIT_DEV__)) {
            if (missingRequired.length > 0) {
                console.warn(`[OneKit] Component "${componentName}": Missing required props: ${missingRequired.join(', ')}`);
            }
            if (typeErrors.length > 0) {
                console.warn(`[OneKit] Component "${componentName}": Prop validation errors:`, typeErrors);
            }
        }
        return validatedProps;
    }
    function defineComponent(definition) {
        return definition;
    }
    /** Resolve a named slot while preserving VNode, text, array, and lazy slot values. */
    function resolveSlot(instance, name = 'default', fallback = []) {
        const value = instance.slots[name];
        if (value === undefined)
            return fallback;
        return typeof value === 'function' ? value() : value;
    }
    function register(name, definition) {
        components[name] = definition;
    }
    /** Replace a registered component during HMR while preserving live state and props. */
    function hotUpdateComponent(name, definition) {
        const active = Array.from(componentInstances.values()).filter(instance => instance.name === name);
        const snapshots = active.map(instance => ({
            instance,
            state: deepCloneSafe(instance.state),
            props: deepCloneSafe(instance.props),
            slots: { ...instance.slots },
            parent: instance.element?.parentNode,
            nextSibling: instance.element?.nextSibling,
            mounted: instance.mounted,
        }));
        register(name, definition);
        snapshots.forEach(snapshot => {
            const { instance, parent, nextSibling, mounted } = snapshot;
            destroy(instance);
            const replacement = create(name, snapshot.props, snapshot.slots);
            if (!replacement)
                return;
            Object.assign(replacement.state, snapshot.state);
            replacement.update();
            if (parent && replacement.element && mounted) {
                mount(replacement, parent);
                if (nextSibling && nextSibling.parentNode === parent)
                    parent.insertBefore(replacement.element, nextSibling);
            }
        });
        return snapshots.length;
    }
    function isVNodeSlot(value) {
        return Boolean(value && typeof value === 'object' && 'tag' in value && 'children' in value);
    }
    /** Normalize explicit and JSX-style named children into predictable slot values. */
    function normalizeSlots(props = {}, explicit = {}) {
        const normalized = { ...explicit };
        const provided = props.slots;
        if (provided && typeof provided === 'object' && !Array.isArray(provided)) {
            Object.assign(normalized, provided);
        }
        const children = props.children;
        if (Array.isArray(children)) {
            const defaults = [];
            children.forEach(child => {
                if (isVNodeSlot(child) && typeof child.props.slot === 'string') {
                    const slotName = child.props.slot;
                    const existing = normalized[slotName];
                    normalized[slotName] = existing === undefined
                        ? child
                        : Array.isArray(existing) ? [...existing, child] : [existing, child];
                }
                else if (typeof child === 'string' || isVNodeSlot(child)) {
                    defaults.push(child);
                }
            });
            if (defaults.length > 0 && normalized.default === undefined)
                normalized.default = defaults;
        }
        else if (children !== undefined && normalized.default === undefined) {
            normalized.default = children;
        }
        return normalized;
    }
    function create(name, props = {}, slots = {}) {
        if (!components[name]) {
            console.error(`Component "${name}" not found`);
            return null;
        }
        const definition = components[name];
        const normalizedSlots = normalizeSlots(props, slots);
        // Validate and process props
        const validatedProps = definition.props ? validateProps(props, definition.props, name) : props;
        const instance = {
            name,
            props: reactive(validatedProps),
            scope: effectScope(true),
            componentId: getDevToolsTargetId({}),
            slots: normalizedSlots,
            state: reactive(definition.data ? deepCloneSafe(definition.data()) : {}),
            element: null,
            mounted: false,
            listeners: [],
            update: function () { } // Placeholder, will be overridden
        };
        definition.beforeCreate?.call(instance);
        // Composition-style setup returns the public state/method surface used by the template.
        if (definition.setup) {
            const setupState = setupComponent(instance, definition.setup);
            if (setupState && typeof setupState === 'object') {
                Object.assign(instance.state, setupState);
            }
        }
        // Add methods
        if (definition.methods) {
            Object.keys(definition.methods).forEach(method => {
                instance[method] = function (...args) {
                    return definition.methods[method].call(instance, ...args);
                };
            });
        }
        // Unified update method for reactive updates
        instance.update = function () {
            if (destroyedInstances.has(this) || !this.element)
                return;
            definition.beforeUpdate?.call(this);
            if (definition.template) {
                // Adopt-compile onto the existing root so element identity (and keyed
                // retention) survives, with fresh directive bindings.
                const nextElement = renderTemplate(this.element);
                swapRootElement(this, nextElement);
            }
            else if (definition.render) {
                const rendered = definition.render.call(this);
                if (typeof rendered === 'string') {
                    const html = sanitizeHTML(rendered);
                    const wrapper = document.createElement('div');
                    wrapper.innerHTML = html;
                    const nextElement = wrapper.firstElementChild;
                    if (nextElement)
                        swapRootElement(this, nextElement);
                    previousVNodes.delete(this);
                }
                else {
                    const previous = previousVNodes.get(this);
                    const patched = previous !== undefined
                        ? patchElement(this.element, rendered, previous)
                        : null;
                    if (patched) {
                        if (patched !== this.element) {
                            componentInstances.delete(this.element);
                            componentInstances.set(patched, this);
                            this.element = patched;
                        }
                    }
                    else {
                        const renderedNode = render(rendered);
                        if (renderedNode.nodeType === Node.ELEMENT_NODE) {
                            swapRootElement(this, renderedNode);
                        }
                    }
                    previousVNodes.set(this, rendered);
                }
            }
            // Legacy data-on-* method bindings remain supported for render() components.
            // Bind each element/method pair once; the handler reads the current method.
            if (!definition.template && definition.methods && this.element) {
                Object.keys(definition.methods).forEach(method => {
                    const event = method.split('on')[1];
                    if (!event)
                        return;
                    const targets = [this.element, ...Array.from(this.element.querySelectorAll(`[data-on-${method}]`))]
                        .filter((el) => el.hasAttribute(`data-on-${method}`));
                    targets.forEach((el) => {
                        let bound = legacyBindings.get(el);
                        if (!bound) {
                            bound = new Set();
                            legacyBindings.set(el, bound);
                        }
                        if (bound.has(method))
                            return;
                        bound.add(method);
                        el.addEventListener(event, (e) => {
                            e.preventDefault();
                            const methodFn = this[method];
                            if (typeof methodFn === 'function')
                                methodFn(e);
                        });
                    });
                });
            }
            emitDevToolsEvent({ type: 'component:lifecycle', componentId: this.componentId, name: this.name, phase: 'update' });
            definition.updated?.call(this);
            lifecycleHooks.get(this)?.onUpdated.forEach(hook => hook());
        };
        const swapRootElement = (instanceRef, nextElement) => {
            const previousElement = instanceRef.element;
            if (!previousElement || previousElement === nextElement) {
                instanceRef.element = nextElement;
                componentInstances.set(nextElement, instanceRef);
                return;
            }
            // Nested instances in the discarded subtree must not leak.
            destroyNestedInstances(previousElement, nextElement);
            const parent = previousElement.parentNode;
            if (parent)
                parent.replaceChild(nextElement, previousElement);
            componentInstances.delete(previousElement);
            componentInstances.set(nextElement, instanceRef);
            instanceRef.element = nextElement;
        };
        // Keep template effects/listeners in a replaceable child scope. Recompiling this
        // scope on update preserves ok-on/ok-model/ok-for behavior after root replacement.
        let templateScope = null;
        let templateContext = null;
        const renderTemplate = (adoptRoot, preserveServerText = false) => {
            templateScope?.dispose();
            templateScope = effectScope(true);
            const context = templateContext ?? new Proxy({}, {
                get(_target, key) {
                    if (key in instance.state)
                        return instance.state[key];
                    if (key in instance.props)
                        return instance.props[key];
                    if (key in instance && typeof key === 'string')
                        return instance[key];
                    if (key === '$slots')
                        return instance.slots;
                    return undefined;
                },
                has(_target, key) {
                    return key in instance.state || key in instance.props || key in instance || key === '$slots';
                },
                set(_target, key, value) {
                    if (typeof key !== 'string')
                        return false;
                    if (key in instance.state) {
                        instance.state[key] = value;
                        return true;
                    }
                    if (key in instance.props) {
                        instance.props[key] = value;
                        return true;
                    }
                    return false;
                },
            });
            templateContext = context;
            const compiled = templateScope.run(() => compileTemplate(definition.template, context, adoptRoot, { preserveServerText }));
            if (compiled)
                return compiled;
            // Server structure could not be paired: compile fresh and morph the
            // server root's children/attributes, preserving the root identity.
            const fresh = templateScope.run(() => compileTemplate(definition.template, context));
            if (adoptRoot) {
                Array.from(fresh.attributes).forEach((attr) => adoptRoot.setAttribute(attr.name, attr.value));
                destroyNestedInstances(adoptRoot, fresh);
                adoptRoot.replaceChildren(...Array.from(fresh.childNodes));
                return adoptRoot;
            }
            return fresh;
        };
        instance.scope.add(() => templateScope?.dispose());
        // Create element inside the component scope so template effects and directive
        // listeners are disposed automatically when the component is destroyed.
        const renderBoundary = createErrorBoundary({
            fallback: (_error) => {
                const fallback = document.createElement('div');
                fallback.setAttribute('data-onekit-error-boundary', instance.name);
                fallback.textContent = 'OneKit component failed to render';
                return fallback;
            },
        });
        definition.created?.call(instance);
        if (typeof document !== 'undefined')
            instance.scope.run(() => {
                const boundaryResult = renderBoundary.render(() => {
                    if (definition.template) {
                        instance.element = renderTemplate();
                    }
                    else if (definition.render) {
                        const rendered = definition.render.call(instance);
                        if (typeof rendered === 'string') {
                            const html = sanitizeHTML(rendered);
                            const tempDiv = document.createElement('div');
                            tempDiv.innerHTML = html;
                            instance.element = tempDiv.firstElementChild;
                        }
                        else {
                            previousVNodes.set(instance, rendered);
                            const renderedNode = render(rendered);
                            instance.element = renderedNode.nodeType === Node.ELEMENT_NODE ? renderedNode : null;
                        }
                    }
                    return instance.element ?? document.createElement('div');
                });
                // If render() threw, the boundary fallback is the element to mount;
                // discarding it left an empty host with a null element.
                if (!instance.element && boundaryResult instanceof Element) {
                    instance.element = boundaryResult;
                }
            });
        emitDevToolsEvent({ type: 'component:lifecycle', componentId: instance.componentId, name: instance.name, phase: 'create' });
        // Store instance
        if (instance.element) {
            componentInstances.set(instance.element, instance);
        }
        internalHooks.set(instance, {
            adoptHydrated: (element) => {
                if (definition.template) {
                    const adopted = renderTemplate(element, true);
                    if (adopted !== element)
                        swapRootElement(instance, adopted);
                    instance.element = element;
                    componentInstances.set(element, instance);
                }
                else if (definition.render) {
                    const rendered = definition.render.call(instance);
                    if (typeof rendered === 'string') {
                        const wrapper = document.createElement('div');
                        wrapper.innerHTML = sanitizeHTML(rendered);
                        const nextElement = wrapper.firstElementChild;
                        if (nextElement) {
                            Array.from(nextElement.attributes).forEach((attr) => element.setAttribute(attr.name, attr.value));
                            destroyNestedInstances(element, nextElement);
                            element.replaceChildren(...Array.from(nextElement.childNodes));
                        }
                        previousVNodes.delete(instance);
                    }
                    else {
                        const previous = previousVNodes.get(instance);
                        const patched = patchElement(element, rendered, previous);
                        previousVNodes.set(instance, rendered);
                        instance.element = patched ?? element;
                        componentInstances.set(instance.element, instance);
                    }
                }
            },
        });
        return instance;
    }
    function activate(component) {
        if (component.mounted || destroyedInstances.has(component))
            return;
        const definitionForMount = components[component.name];
        definitionForMount?.beforeMount?.call(component);
        component.mounted = true;
        emitDevToolsEvent({ type: 'component:lifecycle', componentId: component.componentId, name: component.name, phase: 'mount' });
        const definition = components[component.name];
        component.scope.run(() => {
            definition?.mounted?.call(component);
            const hooks = lifecycleHooks.get(component);
            hooks?.onMounted.forEach(hook => hook());
        });
    }
    /** Bind a newly-created instance to an existing server-rendered root without replacing it. */
    function bindHydratedComponent(component, element, slots = {}) {
        if (component.element && component.element !== element) {
            destroyNestedInstances(component.element, element);
            componentInstances.delete(component.element);
        }
        if (Object.keys(slots).length > 0)
            component.slots = normalizeSlots(component.props, slots);
        component.element = element;
        componentInstances.set(element, component);
        // Attach template/render bindings to the server DOM so the hydrated
        // component is reactive immediately, without a manual update().
        internalHooks.get(component)?.adoptHydrated(element);
        if (component.element !== element && component.element) {
            componentInstances.set(component.element, component);
        }
        activate(component);
        return component;
    }
    /** Release a hydrated instance while preserving the DOM tree owned by the caller. */
    function unbindHydratedComponent(component) {
        if (!component || destroyedInstances.has(component))
            return;
        destroyedInstances.add(component);
        const element = component.element;
        const definition = components[component.name];
        definition?.beforeUnmount?.call(component);
        lifecycleHooks.get(component)?.onDestroyed.forEach(hook => hook());
        component.listeners.forEach((listener) => {
            if (typeof listener === 'object' && listener !== null && 'element' in listener && 'event' in listener && 'handler' in listener) {
                const { element: target, event, handler } = listener;
                target.removeEventListener(event, handler);
            }
        });
        if (element)
            componentInstances.delete(element);
        component.mounted = false;
        definition?.unmounted?.call(component);
        component.scope.dispose();
        component.element = null;
    }
    function updateComponentProps(component, nextProps) {
        const definition = components[component.name];
        const previousProps = { ...component.props };
        const validatedProps = definition?.props ? validateProps(nextProps, definition.props, component.name) : nextProps;
        Object.keys(component.props).forEach(key => {
            if (!(key in validatedProps))
                delete component.props[key];
        });
        Object.assign(component.props, validatedProps);
        lifecycleHooks.get(component)?.onPropsChanged.forEach(hook => hook(component.props, previousProps));
        component.update();
        return component.element;
    }
    function mount(component, target) {
        let comp;
        if (typeof component === 'string') {
            comp = create(component);
        }
        else {
            comp = component;
        }
        if (!comp || !comp.element) {
            console.error('Invalid component');
            return null;
        }
        const targetElement = typeof target === 'string' ? document.querySelector(target) : target;
        if (!targetElement) {
            console.error('Invalid target element');
            return null;
        }
        targetElement.appendChild(comp.element);
        activate(comp);
        return comp;
    }
    const unmount = destroy;
    function getInstance(element) {
        return componentInstances.get(element);
    }
    function destroy(component) {
        if (!component || destroyedInstances.has(component))
            return;
        destroyedInstances.add(component);
        const definition = components[component.name];
        if (component.element)
            destroyNestedInstances(component.element);
        definition?.beforeUnmount?.call(component);
        const hooks = lifecycleHooks.get(component);
        hooks?.onDestroyed.forEach(hook => hook());
        if (component.element?.parentNode) {
            component.element.parentNode.removeChild(component.element);
        }
        component.listeners.forEach((listener) => {
            if (typeof listener === 'object' && listener !== null && 'element' in listener && 'event' in listener && 'handler' in listener) {
                const { element, event, handler } = listener;
                element.removeEventListener(event, handler);
            }
        });
        if (component.element)
            componentInstances.delete(component.element);
        const wasMounted = component.mounted;
        component.mounted = false;
        if (wasMounted)
            definition?.unmounted?.call(component);
        // Scope disposal must happen even when there is no element (SSR-created
        // or already-detached instances), otherwise effects leak.
        component.scope.dispose();
        component.element = null;
        emitDevToolsEvent({ type: 'component:lifecycle', componentId: component.componentId, name: component.name, phase: 'unmount' });
    }
    /**
     * Render a stateful component on the server without a DOM. Returns the
     * render() result, or interpolated template HTML with directive attributes
     * stripped. The instance is disposed before returning.
     */
    function renderStatefulComponentToString(name, props = {}) {
        const definition = components[name];
        if (!definition)
            return null;
        const instance = create(name, props);
        if (!instance)
            return null;
        try {
            if (definition.template) {
                const context = new Proxy({}, {
                    get(_target, key) {
                        if (key in instance.state)
                            return instance.state[key];
                        if (key in instance.props)
                            return instance.props[key];
                        if (key in instance && typeof key === 'string')
                            return instance[key];
                        if (key === '$slots')
                            return instance.slots;
                        return undefined;
                    },
                    has(_target, key) {
                        return key in instance.state || key in instance.props || key in instance || key === '$slots';
                    },
                });
                const escape = (value) => value
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
                const html = definition.template
                    .replace(/\s+ok-[a-zA-Z_][\w.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?/g, '')
                    .replace(/\{\{([^}]+)\}\}/g, (_match, expression) => {
                    const value = evaluateSafeExpression(String(expression).trim(), context);
                    return value === undefined || value === null ? '' : escape(String(value));
                });
                return { kind: 'html', html: sanitizeHTML(html) };
            }
            if (definition.render) {
                const rendered = definition.render.call(instance);
                return typeof rendered === 'string'
                    ? { kind: 'html', html: sanitizeHTML(rendered) }
                    : { kind: 'vnode', vnode: rendered };
            }
            return { kind: 'html', html: '' };
        }
        finally {
            destroy(instance);
        }
    }
    // Composition API lifecycle hooks
    function onMounted(callback) {
        if (!currentInstance) {
            console.warn('[OneKit] onMounted() called outside of component setup');
            return;
        }
        let hooks = lifecycleHooks.get(currentInstance);
        if (!hooks) {
            hooks = {
                onMounted: [],
                onUpdated: [],
                onDestroyed: [],
                onPropsChanged: []
            };
            lifecycleHooks.set(currentInstance, hooks);
        }
        hooks.onMounted.push(callback);
    }
    function onUpdated(callback) {
        if (!currentInstance) {
            console.warn('[OneKit] onUpdated() called outside of component setup');
            return;
        }
        let hooks = lifecycleHooks.get(currentInstance);
        if (!hooks) {
            hooks = {
                onMounted: [],
                onUpdated: [],
                onDestroyed: [],
                onPropsChanged: []
            };
            lifecycleHooks.set(currentInstance, hooks);
        }
        hooks.onUpdated.push(callback);
    }
    function onDestroyed(callback) {
        if (!currentInstance) {
            console.warn('[OneKit] onDestroyed() called outside of component setup');
            return;
        }
        let hooks = lifecycleHooks.get(currentInstance);
        if (!hooks) {
            hooks = {
                onMounted: [],
                onUpdated: [],
                onDestroyed: [],
                onPropsChanged: []
            };
            lifecycleHooks.set(currentInstance, hooks);
        }
        hooks.onDestroyed.push(callback);
    }
    function onPropsChanged(callback) {
        if (!currentInstance) {
            console.warn('[OneKit] onPropsChanged() called outside of component setup');
            return;
        }
        let hooks = lifecycleHooks.get(currentInstance);
        if (!hooks) {
            hooks = {
                onMounted: [],
                onUpdated: [],
                onDestroyed: [],
                onPropsChanged: []
            };
            lifecycleHooks.set(currentInstance, hooks);
        }
        hooks.onPropsChanged.push(callback);
    }
    // Setup function for composition API
    function setupComponent(instance, setupFn) {
        const prevInstance = currentInstance;
        currentInstance = instance;
        try {
            return instance.scope.run(() => setupFn(instance.props));
        }
        finally {
            currentInstance = prevInstance;
        }
    }
    // Register with the vdom renderer host (breaks the component <-> vdom cycle).
    registerComponentHost({ activate, destroy, updateComponentProps });

    // OneKit V3 ergonomic API: a small beginner-facing layer over the production reactive and component primitives.
    function state(initial) {
        if (typeof initial === 'object' && initial !== null) {
            return reactive(initial);
        }
        const holder = reactive({ value: initial });
        Object.defineProperty(holder, '__isStateRef', { value: true, enumerable: false });
        return holder;
    }
    /** Create a cached, dependency-tracked derived value. */
    function derive(getter) {
        return computed(getter);
    }
    /** Create a reactive side effect with a familiar beginner-facing name. */
    function watchEffect(fn, options) {
        const runner = effect(fn, options);
        return () => stop(runner);
    }
    let appId = 0;
    /**
     * Mount a component definition directly without manually registering a name.
     * The old register/create/mount APIs remain available for advanced use cases.
     */
    function createApp(definition) {
        const component = defineComponent(definition);
        const name = component.name || `OneKitApp${++appId}`;
        const namedDefinition = component.name ? component : { ...component, name };
        let instance = null;
        return {
            definition: namedDefinition,
            component: namedDefinition,
            mount(target, props = {}) {
                register(name, namedDefinition);
                const next = create(name, props);
                if (!next)
                    return null;
                let mounted;
                try {
                    mounted = mount(next, target);
                }
                catch (error) {
                    destroy(next);
                    throw error;
                }
                if (!mounted) {
                    // A failed mount must not leak the new instance or replace the
                    // live one; the previous instance stays mounted.
                    destroy(next);
                    return null;
                }
                // Double-mount replaces: destroy the previous instance instead of
                // overwriting the only reference to it and leaking its DOM,
                // listeners and effects.
                const previous = instance;
                instance = mounted;
                if (previous && previous !== mounted)
                    destroy(previous);
                return mounted;
            },
            unmount() {
                if (instance) {
                    destroy(instance);
                    instance = null;
                }
            },
        };
    }

    const animationRecords = new WeakMap();
    function snapshotStyles(element) {
        return {
            transform: element.style.transform,
            opacity: element.style.opacity,
            transition: element.style.transition,
            animation: element.style.animation,
            boxShadow: element.style.boxShadow,
        };
    }
    function beginAnimation(element, touched) {
        const existing = animationRecords.get(element);
        let saved;
        if (existing?.active) {
            // Superseding a running animation: keep the pre-animation baseline,
            // not the intermediate styles the old animation applied.
            saved = existing.saved;
        }
        else if (existing?.appliedEnd) {
            // Previous animation finished and left an end state inline. If those
            // values are still in place, they are ours, not the author's, so the
            // baseline for those properties carries over; everything else is
            // re-snapshotted in case author code changed it in between.
            saved = snapshotStyles(element);
            Object.keys(existing.appliedEnd).forEach(prop => {
                if (element.style[prop] === existing.appliedEnd[prop]) {
                    saved[prop] = existing.saved[prop];
                }
            });
        }
        else {
            saved = snapshotStyles(element);
        }
        existing?.timers.forEach(timer => clearTimeout(timer));
        if (existing?.active) {
            // The superseded animation will never finish, so restore the styles
            // it touched now instead of leaving e.g. a glow box-shadow behind.
            // The new animation applies its own start values synchronously.
            existing.touched.forEach(prop => {
                element.style[prop] = existing.saved[prop];
            });
        }
        const record = { saved, touched, appliedEnd: null, active: true, timers: [] };
        animationRecords.set(element, record);
        return record;
    }
    function isCurrent(element, record) {
        return record.active && animationRecords.get(element) === record;
    }
    /**
     * Finish an animation: restore the saved inline styles for every touched
     * property, except explicit end-state overrides ("out" animations).
     * No-ops if a newer animation has superseded this one.
     */
    function finishAnimation(element, record, endOverrides = {}) {
        if (!isCurrent(element, record))
            return;
        const appliedEnd = {};
        record.touched.forEach(prop => {
            const value = endOverrides[prop] ?? record.saved[prop];
            element.style[prop] = value;
            appliedEnd[prop] = value;
        });
        record.appliedEnd = appliedEnd;
        record.active = false;
        record.timers = [];
    }
    function schedule(element, record, delay, fn) {
        const timer = setTimeout(() => {
            if (isCurrent(element, record))
                fn();
        }, Math.max(0, delay));
        record.timers.push(timer);
    }
    function prefersReducedMotion() {
        try {
            return typeof matchMedia === 'function' &&
                matchMedia('(prefers-reduced-motion: reduce)').matches;
        }
        catch {
            return false;
        }
    }
    function runTransition(element, spec) {
        const touched = Array.from(new Set([
            'transition',
            ...Object.keys(spec.start),
            ...Object.keys(spec.during),
            ...Object.keys(spec.end ?? {}),
        ]));
        const record = beginAnimation(element, touched);
        if (prefersReducedMotion()) {
            // Jump straight to the end state: no transition, no timers.
            finishAnimation(element, record, spec.end);
            return;
        }
        Object.keys(spec.start).forEach(prop => {
            element.style[prop] = spec.start[prop];
        });
        element.style.transition = spec.transition;
        // Force reflow so the start values take effect before transitioning.
        void element.offsetHeight;
        Object.keys(spec.during).forEach(prop => {
            element.style[prop] = spec.during[prop];
        });
        schedule(element, record, spec.duration, () => {
            finishAnimation(element, record, spec.end);
        });
    }
    function runKeyframes(element, animation, totalDuration) {
        const record = beginAnimation(element, ['animation']);
        if (prefersReducedMotion()) {
            finishAnimation(element, record);
            return;
        }
        // Restart the keyframes even when re-calling with the same animation
        // value: assigning the identical string is a no-op in browsers, so
        // clear it and force a reflow first.
        element.style.animation = 'none';
        void element.offsetHeight;
        element.style.animation = animation;
        schedule(element, record, totalDuration, () => {
            finishAnimation(element, record);
        });
    }
    // Animation methods
    const animations = {
        scaleIn(duration = 300) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                    start: { transform: 'scale(0)', opacity: '0' },
                    during: { transform: 'scale(1)', opacity: '1' },
                });
            });
        },
        scaleOut(duration = 300) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-in, opacity ${duration}ms ease-in`,
                    start: { transform: 'scale(1)', opacity: '1' },
                    during: { transform: 'scale(0)', opacity: '0' },
                    end: { transform: 'scale(0)', opacity: '0' },
                });
            });
        },
        rotateIn(duration = 500) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                    start: { transform: 'rotate(-180deg) scale(0)', opacity: '0' },
                    during: { transform: 'rotate(0) scale(1)', opacity: '1' },
                });
            });
        },
        rotateOut(duration = 500) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-in, opacity ${duration}ms ease-in`,
                    start: { transform: 'rotate(0) scale(1)', opacity: '1' },
                    during: { transform: 'rotate(180deg) scale(0)', opacity: '0' },
                    end: { transform: 'rotate(180deg) scale(0)', opacity: '0' },
                });
            });
        },
        bounce(duration = 1000) {
            return this.each(function () {
                runKeyframes(this, `bounce ${duration}ms ease-in-out`, duration);
            });
        },
        shake(duration = 500) {
            return this.each(function () {
                runKeyframes(this, `shake ${duration}ms ease-in-out`, duration);
            });
        },
        slideInLeft(duration = 400) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                    start: { transform: 'translateX(-100%)', opacity: '0' },
                    during: { transform: 'translateX(0)', opacity: '1' },
                });
            });
        },
        slideInRight(duration = 400) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                    start: { transform: 'translateX(100%)', opacity: '0' },
                    during: { transform: 'translateX(0)', opacity: '1' },
                });
            });
        },
        slideInUp(duration = 400) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                    start: { transform: 'translateY(100%)', opacity: '0' },
                    during: { transform: 'translateY(0)', opacity: '1' },
                });
            });
        },
        slideInDown(duration = 400) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-out, opacity ${duration}ms ease-out`,
                    start: { transform: 'translateY(-100%)', opacity: '0' },
                    during: { transform: 'translateY(0)', opacity: '1' },
                });
            });
        },
        flip(duration = 600) {
            return this.each(function () {
                runTransition(this, {
                    duration,
                    transition: `transform ${duration}ms ease-in-out`,
                    start: { transform: 'rotateY(0)' },
                    during: { transform: 'rotateY(360deg)' },
                });
            });
        },
        pulse(duration = 1000, iterations = 1) {
            return this.each(function () {
                runKeyframes(this, `pulse ${duration}ms ease-in-out ${iterations}`, duration * iterations);
            });
        },
        glow(duration = 1000, color = '#ffff00') {
            return this.each(function () {
                const element = this;
                const record = beginAnimation(element, ['boxShadow', 'transition']);
                if (prefersReducedMotion()) {
                    finishAnimation(element, record);
                    return;
                }
                element.style.boxShadow = `0 0 5px ${color}`;
                element.style.transition = `box-shadow ${duration}ms ease-in-out`;
                void element.offsetHeight;
                element.style.boxShadow = `0 0 20px ${color}, 0 0 30px ${color}`;
                schedule(element, record, duration, () => {
                    element.style.boxShadow = `0 0 5px ${color}`;
                    schedule(element, record, duration, () => {
                        finishAnimation(element, record);
                    });
                });
            });
        }
    };
    // Add CSS animations only when a document is available.
    if (typeof document !== 'undefined' && !document.getElementById('onekit-animation-keyframes')) {
        const style = document.createElement('style');
        style.id = 'onekit-animation-keyframes';
        style.textContent = `
    @keyframes bounce { 0%, 20%, 53%, 80%, 100% { transform: translate3d(0, 0, 0); } 40%, 43% { transform: translate3d(0, -30px, 0); } 70% { transform: translate3d(0, -15px, 0); } 90% { transform: translate3d(0, -4px, 0); } }
    @keyframes shake { 0%, 100% { transform: translate3d(0, 0, 0); } 10%, 30%, 50%, 70%, 90% { transform: translate3d(-10px, 0, 0); } 20%, 40%, 60%, 80% { transform: translate3d(10px, 0, 0); } }
    @keyframes pulse { 0% { transform: scale(1); } 50% { transform: scale(1.1); } 100% { transform: scale(1); } }
  `;
        (document.head ?? document.documentElement)?.appendChild(style);
    }
    // Add animations to OneKit prototype
    Object.keys(animations).forEach(name => {
        OneKit.prototype[name] = animations[name];
    });

    // HTTP/API Module
    const defaultHeaders = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
    };
    const IDEMPOTENT_METHODS = new Set(['GET', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']);
    /** Upper bound for a server-provided Retry-After delay. */
    const MAX_RETRY_AFTER_MS = 60_000;
    /**
     * Drop explicitly-undefined options so `{ timeout: undefined }` (common when
     * forwarding optional config) does not override the defaults below it.
     */
    function stripUndefined(options) {
        const result = {};
        for (const [key, value] of Object.entries(options)) {
            if (value !== undefined)
                result[key] = value;
        }
        return result;
    }
    function abortError$2(signal) {
        const reason = signal?.reason;
        if (reason instanceof Error && reason.name === 'AbortError')
            return reason;
        if (typeof DOMException !== 'undefined') {
            return new DOMException('The operation was aborted', 'AbortError');
        }
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        return error;
    }
    /** Bodies XHR can send natively; they must pass through untouched. */
    function isPassThroughBody(body) {
        if (body === null || body === undefined)
            return true;
        if (typeof body !== 'object')
            return true; // string/number/boolean: send as-is
        if (typeof ArrayBuffer !== 'undefined' && (body instanceof ArrayBuffer || ArrayBuffer.isView(body)))
            return true;
        const tag = Object.prototype.toString.call(body);
        return tag === '[object FormData]'
            || tag === '[object Blob]'
            || tag === '[object URLSearchParams]'
            || tag === '[object Document]';
    }
    function isJsonBody(body) {
        return body !== null && typeof body === 'object' && !isPassThroughBody(body);
    }
    /**
     * Merge caller headers over the defaults (case-insensitively, caller wins)
     * instead of replacing them, so adding one custom header no longer drops
     * Content-Type. The default JSON Content-Type is only applied when the body
     * is actually JSON (or absent, preserving the historical default); for
     * FormData/Blob/etc. the browser must set its own Content-Type (multipart
     * boundary), unless the caller set one explicitly.
     */
    function mergeHeaders(userHeaders, bodyIsJsonOrAbsent) {
        const merged = new Map();
        for (const [name, value] of Object.entries(defaultHeaders)) {
            if (name.toLowerCase() === 'content-type' && !bodyIsJsonOrAbsent)
                continue;
            merged.set(name.toLowerCase(), [name, value]);
        }
        for (const [name, value] of Object.entries(userHeaders ?? {})) {
            if (value === undefined)
                continue;
            merged.set(name.toLowerCase(), [name, value]);
        }
        return Object.fromEntries(merged.values());
    }
    /** Parse a Retry-After header (delta-seconds or HTTP-date) into milliseconds. */
    function retryAfterMs(headers) {
        const raw = headers['retry-after'];
        if (!raw)
            return undefined;
        const seconds = Number(raw);
        if (Number.isFinite(seconds))
            return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_AFTER_MS);
        const date = Date.parse(raw);
        if (!Number.isNaN(date))
            return Math.min(Math.max(date - Date.now(), 0), MAX_RETRY_AFTER_MS);
        return undefined;
    }
    function request(url, options = {}) {
        return new Promise((resolve, reject) => {
            // Sanitize URL to prevent XSS
            const sanitizedUrl = sanitizeURL(url);
            if (!sanitizedUrl) {
                reject(new Error('Invalid URL'));
                return;
            }
            const config = {
                method: 'GET',
                timeout: 30000,
                retries: 0,
                retryDelay: 1000,
                ...stripUndefined(options),
            };
            if (config.signal?.aborted) {
                reject(abortError$2(config.signal));
                return;
            }
            // Serialize a JSON body once, up front: a stringify failure (circular
            // structure, BigInt) rejects immediately instead of being retried, and
            // pass-through bodies (FormData, Blob, URLSearchParams, ArrayBuffer,
            // typed arrays, strings) reach XHR untouched rather than as "{}".
            const jsonBody = isJsonBody(config.body);
            let preparedBody;
            try {
                preparedBody = jsonBody ? JSON.stringify(config.body) : config.body;
            }
            catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
                return;
            }
            const headers = mergeHeaders(config.headers, jsonBody || config.body === null || config.body === undefined);
            const method = (config.method ?? 'GET').toUpperCase();
            const methodRetryable = IDEMPOTENT_METHODS.has(method) || config.retryNonIdempotent === true;
            let settled = false;
            let activeXhr;
            let timeoutId;
            let retryId;
            const cleanup = () => {
                if (timeoutId !== undefined)
                    clearTimeout(timeoutId);
                if (retryId !== undefined)
                    clearTimeout(retryId);
                timeoutId = undefined;
                retryId = undefined;
                config.signal?.removeEventListener('abort', onAbort);
            };
            const settleResolve = (response) => {
                if (settled)
                    return;
                settled = true;
                cleanup();
                resolve(response);
            };
            const settleReject = (error) => {
                if (settled)
                    return;
                settled = true;
                cleanup();
                reject(error);
            };
            const onAbort = () => {
                if (settled)
                    return;
                const xhr = activeXhr;
                // Settle first so abort-triggered XHR events cannot race the rejection,
                // and so no retry is scheduled after an abort.
                settleReject(abortError$2(config.signal));
                try {
                    xhr?.abort();
                }
                catch { /* already finished */ }
            };
            config.signal?.addEventListener('abort', onAbort, { once: true });
            const scheduleRetryOrReject = (error, attempt, retryable, serverDelayMs) => {
                if (settled)
                    return;
                if (config.signal?.aborted) {
                    settleReject(abortError$2(config.signal));
                    return;
                }
                if (retryable && methodRetryable && attempt < (config.retries || 0)) {
                    const delay = Math.max(config.retryDelay || 0, serverDelayMs ?? 0);
                    retryId = setTimeout(() => {
                        retryId = undefined;
                        makeRequest(attempt + 1);
                    }, delay);
                }
                else {
                    settleReject(error);
                }
            };
            const makeRequest = (attempt = 0) => {
                if (settled)
                    return;
                if (config.signal?.aborted) {
                    settleReject(abortError$2(config.signal));
                    return;
                }
                // A synchronous throw anywhere in an attempt (XHR construction, open,
                // setRequestHeader, send) must fail the attempt through the normal
                // retry/reject path. Previously a throw on a retry attempt escaped the
                // bare setTimeout callback uncaught and the promise never settled.
                let attemptDone = false;
                try {
                    const xhr = new XMLHttpRequest();
                    activeXhr = xhr;
                    const fail = (error, retryable, serverDelayMs) => {
                        if (attemptDone || settled)
                            return;
                        attemptDone = true;
                        if (timeoutId !== undefined)
                            clearTimeout(timeoutId);
                        timeoutId = undefined;
                        scheduleRetryOrReject(error, attempt, retryable, serverDelayMs);
                    };
                    // Set up timeout. Timeouts participate in the same retry policy as
                    // network and HTTP failures, while the attemptDone guard prevents an
                    // abort-triggered error event from settling the attempt twice.
                    timeoutId = setTimeout(() => {
                        timeoutId = undefined;
                        const wasDone = attemptDone;
                        fail(new Error('Request timeout'), true);
                        if (!wasDone) {
                            try {
                                xhr.abort();
                            }
                            catch { /* already finished */ }
                        }
                    }, config.timeout);
                    xhr.open(method, sanitizedUrl);
                    for (const header in headers) {
                        xhr.setRequestHeader(header, headers[header]);
                    }
                    if (config.onProgress) {
                        xhr.addEventListener('progress', (e) => {
                            if (e.lengthComputable) {
                                config.onProgress(e.loaded / e.total);
                            }
                        });
                    }
                    xhr.onload = function () {
                        if (attemptDone || settled)
                            return;
                        try {
                            const response = {
                                status: xhr.status,
                                statusText: xhr.statusText,
                                headers: parseHeaders(xhr.getAllResponseHeaders?.() ?? ''),
                                data: null,
                                url: xhr.responseURL
                            };
                            try {
                                if (xhr.responseText) {
                                    response.data = JSON.parse(xhr.responseText);
                                }
                            }
                            catch (e) {
                                // If not JSON, return as text
                                response.data = xhr.responseText;
                            }
                            if (xhr.status >= 200 && xhr.status < 300) {
                                attemptDone = true;
                                settleResolve(response);
                            }
                            else {
                                const error = new Error(`HTTP ${xhr.status}: ${xhr.statusText}`);
                                error.response = response;
                                const retryable = xhr.status === 429 || xhr.status >= 500;
                                fail(error, retryable, retryable ? retryAfterMs(response.headers) : undefined);
                            }
                        }
                        catch (error) {
                            fail(error instanceof Error ? error : new Error(String(error)), true);
                        }
                    };
                    xhr.onerror = function () {
                        fail(new Error('Network error'), true);
                    };
                    xhr.onabort = function () {
                        // External aborts settle through the signal listener and timeouts
                        // mark the attempt done before aborting, so this only fires for
                        // aborts originating elsewhere; never retry them.
                        if (attemptDone || settled)
                            return;
                        attemptDone = true;
                        if (timeoutId !== undefined)
                            clearTimeout(timeoutId);
                        timeoutId = undefined;
                        settleReject(abortError$2(config.signal));
                    };
                    xhr.send(preparedBody);
                }
                catch (error) {
                    if (attemptDone || settled)
                        return;
                    attemptDone = true;
                    if (timeoutId !== undefined)
                        clearTimeout(timeoutId);
                    timeoutId = undefined;
                    scheduleRetryOrReject(error instanceof Error ? error : new Error(String(error)), attempt, true);
                }
            };
            makeRequest();
        });
    }
    function get(url, options = {}) {
        return request(url, { ...options, method: 'GET' });
    }
    function post(url, data, options = {}) {
        return request(url, { ...options, method: 'POST', body: data });
    }
    function put(url, data, options = {}) {
        return request(url, { ...options, method: 'PUT', body: data });
    }
    function del(url, options = {}) {
        return request(url, { ...options, method: 'DELETE' });
    }
    function patch(url, data, options = {}) {
        return request(url, { ...options, method: 'PATCH', body: data });
    }
    function parseHeaders(headerString) {
        const headers = {};
        const lines = headerString.split('\n');
        for (const line of lines) {
            const index = line.indexOf(':');
            if (index > 0) {
                const name = line.slice(0, index).trim().toLowerCase();
                const value = line.slice(index + 1).trim();
                headers[name] = value;
            }
        }
        return headers;
    }
    // RESTful API helper
    class API {
        baseURL;
        defaultOptions;
        constructor(baseURL, defaultOptions = {}) {
            this.baseURL = baseURL.replace(/\/$/, ''); // Remove trailing slash
            this.defaultOptions = defaultOptions;
        }
        buildURL(endpoint) {
            return `${this.baseURL}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
        }
        mergeOptions(options) {
            // Explicitly-undefined per-call options must not erase instance defaults,
            // and per-call headers merge over instance headers instead of replacing.
            const merged = { ...stripUndefined(this.defaultOptions), ...stripUndefined(options) };
            if (this.defaultOptions.headers || options.headers) {
                merged.headers = { ...this.defaultOptions.headers, ...options.headers };
            }
            return merged;
        }
        get(endpoint, options = {}) {
            return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'GET' });
        }
        post(endpoint, data, options = {}) {
            return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'POST', body: data });
        }
        put(endpoint, data, options = {}) {
            return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'PUT', body: data });
        }
        delete(endpoint, options = {}) {
            return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'DELETE' });
        }
        patch(endpoint, data, options = {}) {
            return request(this.buildURL(endpoint), { ...this.mergeOptions(options), method: 'PATCH', body: data });
        }
    }

    /* OneKit style: explicit, browser-first navigation with small composable contracts and no hidden global state in application routers. */
    function createRouteManifest(routes = []) {
        const entries = [];
        const visit = (items, parentPath) => {
            for (const route of items) {
                const path = parentPath
                    ? `${parentPath.replace(/\/$/, '')}/${route.path.replace(/^\//, '')}`
                    : route.path;
                const entry = {
                    path: normalizePatternPath(path),
                    ...(parentPath ? { parentPath: normalizePatternPath(parentPath) } : {}),
                    hasLoader: typeof route.loader === 'function',
                    hasLazyComponent: typeof route.lazy === 'function',
                    ...(route.queryKey !== undefined && typeof route.queryKey !== 'function' ? { queryKey: route.queryKey } : {}),
                    ...(route.meta ? { meta: { ...route.meta } } : {}),
                };
                entries.push(entry);
                if (route.children?.length)
                    visit(route.children, path);
            }
        };
        visit(routes);
        return { version: 1, routes: entries };
    }
    function normalizePath$2(path) {
        const withoutHash = path.split('#')[0];
        const withoutQuery = withoutHash.split('?')[0] || '/';
        const normalized = withoutQuery.replace(/\\+/g, '/').replace(/\/+/g, '/');
        if (normalized.length > 1 && normalized.endsWith('/'))
            return normalized.slice(0, -1);
        return normalized.startsWith('/') ? normalized : `/${normalized}`;
    }
    // Route patterns may contain optional-segment markers (`:tab?`, `*?`), so
    // they must not go through normalizePath, which strips `?` as a query string.
    function normalizePatternPath(path) {
        const withoutHash = path.split('#')[0];
        const normalized = withoutHash.replace(/\\+/g, '/').replace(/\/+/g, '/');
        if (normalized.length > 1 && normalized.endsWith('/'))
            return normalized.slice(0, -1);
        return normalized.startsWith('/') ? normalized : `/${normalized}`;
    }
    function parseLocation(input) {
        const raw = input || '/';
        const hashIndex = raw.indexOf('#');
        const beforeHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
        const hash = hashIndex >= 0 ? raw.slice(hashIndex) : '';
        const queryIndex = beforeHash.indexOf('?');
        const path = normalizePath$2(queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash);
        const query = Object.create(null);
        if (queryIndex >= 0) {
            const params = new URLSearchParams(beforeHash.slice(queryIndex + 1));
            params.forEach((value, key) => {
                const previous = query[key];
                query[key] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
            });
        }
        const queryString = new URLSearchParams();
        Object.entries(query).forEach(([key, value]) => Array.isArray(value) ? value.forEach(item => queryString.append(key, item)) : queryString.set(key, value));
        const fullPath = `${path}${queryString.toString() ? `?${queryString}` : ''}${hash}`;
        return { path, fullPath, params: {}, query, hash };
    }
    function compilePath$1(pattern) {
        const keys = [];
        const segments = normalizePatternPath(pattern).split('/').filter(Boolean);
        const source = segments.map(segment => {
            if (segment.startsWith(':')) {
                keys.push(segment.slice(1).replace(/\?$/, ''));
                return segment.endsWith('?') ? '(?:/([^/]+))?' : '/([^/]+)';
            }
            if (segment === '*?') {
                keys.push('wildcard');
                return '(?:/(.*))?';
            }
            if (segment === '*') {
                keys.push('wildcard');
                return '/(.*)';
            }
            return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
        }).join('');
        return { regex: new RegExp(`^${source || '/'}/?$`), keys };
    }
    function isRouteDataSnapshot(value) {
        if (!value || typeof value !== 'object')
            return false;
        const snapshot = value;
        return snapshot.version === 1
            && typeof snapshot.fullPath === 'string'
            && Array.isArray(snapshot.routes)
            && snapshot.routes.every(entry => entry && typeof entry === 'object' && typeof entry.path === 'string');
    }
    function matchRoute(route, location) {
        const { regex, keys } = compilePath$1(route.path);
        const match = location.path.match(regex);
        if (!match)
            return null;
        return keys.reduce((params, key, index) => {
            const raw = match[index + 1] || '';
            try {
                params[key] = decodeURIComponent(raw);
            }
            catch {
                // Malformed percent-encoding in a user-supplied URL must not crash
                // navigation; keep the raw segment as the param value.
                params[key] = raw;
            }
            return params;
        }, Object.create(null));
    }
    function matchRoutePrefix(route, location) {
        const patternSegments = normalizePatternPath(route.path).split('/').filter(Boolean);
        const locationSegments = normalizePath$2(location.path).split('/').filter(Boolean);
        if (locationSegments.length < patternSegments.length)
            return null;
        const prefixLocation = { ...location, path: `/${locationSegments.slice(0, patternSegments.length).join('/')}` };
        return matchRoute(route, prefixLocation);
    }
    function redirectTarget(result) {
        if (typeof result === 'string')
            return result;
        if (result && typeof result === 'object')
            return result.fullPath || result.path || null;
        return null;
    }
    function abortReason$2(signal) {
        const reason = signal.reason;
        if (reason instanceof Error)
            return reason;
        if (typeof DOMException !== 'undefined') {
            return new DOMException('The operation was aborted', 'AbortError');
        }
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        return error;
    }
    class Router {
        routes = [];
        listeners = new Set();
        matchedListeners = new Set();
        current = null;
        currentMatch = null;
        started = false;
        navigationToken = 0;
        activeNavigation;
        hydratedRouteData;
        startPromise;
        lazyPromises = new WeakMap();
        /** Memory-mode history stack: committed fullPaths plus the current index. */
        memoryStack = [];
        memoryIndex = -1;
        /**
         * A browser-initiated navigation (popstate/hashchange) has moved the URL
         * ahead of the committed route. Until some navigation commits (syncing the
         * URL) the router owes a restore of the committed URL if the latest
         * navigation ends without committing (guard cancel, loader/guard failure).
         */
        pendingBrowserRestore = false;
        /** Last committed fullPath (base-removed), for restoring the URL. */
        committedBrowserPath;
        /**
         * Position tag of the committed history entry. Every entry the router
         * commits is tagged in history.state with a monotonically increasing
         * index, so a browser traversal's delta from the committed entry is
         * known and a cancelled traversal can roll back with history.go(-delta),
         * leaving the stack (and a later retry of Back/Forward) intact instead
         * of overwriting the target entry via replaceState.
         */
        browserHistoryIndex;
        /** Traversal delta awaiting commit; undefined when the entry is untagged. */
        pendingBrowserDelta;
        /** A rollback traversal is in flight; its popstate/hashchange is ours. */
        suppressBrowserNavigation = false;
        activePrefetches = new Set();
        options;
        browserNavigationHandler = () => { void this.handleBrowserNavigation(); };
        constructor(routes = [], options = {}) {
            this.routes = [...routes];
            this.options = options;
        }
        addRoute(route) {
            this.routes.push(route);
            return this;
        }
        removeRoute(path) {
            const index = this.routes.findIndex(route => route.path === path);
            if (index < 0)
                return false;
            this.routes.splice(index, 1);
            return true;
        }
        get routesList() { return this.routes; }
        /** Return a serializable manifest for SSR preload links and client route planning. */
        getManifest() { return createRouteManifest(this.routes); }
        getCurrentPath() {
            return this.current?.path ?? (this.readBrowserPath().split(/[?#]/)[0] || '/');
        }
        getCurrentLocation() { return this.current; }
        subscribe(listener) {
            this.listeners.add(listener);
            const unsubscribe = () => this.listeners.delete(listener);
            onScopeDispose(unsubscribe);
            return unsubscribe;
        }
        /** Subscribe to committed route matches with loader data and components. */
        subscribeMatched(listener) {
            this.matchedListeners.add(listener);
            const unsubscribe = () => this.matchedListeners.delete(listener);
            onScopeDispose(unsubscribe);
            return unsubscribe;
        }
        getCurrentRoute() { return this.currentMatch; }
        /** Export the committed route-loader data for a trusted SSR-to-client handoff. */
        dehydrate() {
            const match = this.currentMatch;
            if (!match)
                return null;
            const records = match.matched ?? [{ route: match.route, location: match.location }];
            return {
                version: 1,
                fullPath: match.location.fullPath,
                routes: records.map((record, index) => ({ path: record.route.path, data: match.dataByRoute?.[index] })),
            };
        }
        /** Queue one trusted SSR route-data snapshot for reuse by the next matching navigation. */
        hydrate(snapshot) {
            if (!isRouteDataSnapshot(snapshot))
                return;
            this.hydratedRouteData = {
                version: 1,
                fullPath: snapshot.fullPath,
                routes: snapshot.routes.map(entry => ({ path: entry.path, data: entry.data })),
            };
        }
        start() {
            if (this.started)
                return this.startPromise ?? Promise.resolve(this.currentMatch);
            this.started = true;
            if (typeof window !== 'undefined' && this.options.mode !== 'memory') {
                // Hash mode: anchor clicks and manual hash edits fire `hashchange`
                // without `popstate`, while back/forward across hash entries fires
                // both. Listening to `hashchange` alone covers every case exactly
                // once; history mode keeps using `popstate`.
                window.addEventListener(this.options.mode === 'hash' ? 'hashchange' : 'popstate', this.browserNavigationHandler);
            }
            if (this.committedBrowserPath === undefined && typeof window !== 'undefined' && this.options.mode !== 'memory') {
                this.committedBrowserPath = this.readBrowserPath();
            }
            this.startPromise = this.resolve(this.options.initialPath ?? this.readBrowserPath(), false)
                .finally(() => { this.startPromise = undefined; });
            return this.startPromise;
        }
        stop() {
            if (typeof window !== 'undefined') {
                window.removeEventListener('popstate', this.browserNavigationHandler);
                window.removeEventListener('hashchange', this.browserNavigationHandler);
            }
            this.navigationToken += 1;
            this.activeNavigation?.abort();
            this.activeNavigation = undefined;
            for (const prefetch of this.activePrefetches)
                prefetch.abort();
            this.activePrefetches.clear();
            this.suppressBrowserNavigation = false;
            this.started = false;
            this.startPromise = undefined;
        }
        navigate(path) {
            return this.resolve(path, true);
        }
        /**
         * Resolve guards and route data without committing history or changing
         * current state. Guards and loaders receive an AbortSignal in their route
         * context; pass `options.signal` to cancel the prefetch (the router also
         * aborts in-flight prefetches on stop()).
         */
        async prefetch(path, options = {}) {
            const controller = new AbortController();
            const external = options.signal;
            const forwardAbort = () => controller.abort(external?.reason);
            if (external?.aborted)
                controller.abort(external.reason);
            else
                external?.addEventListener('abort', forwardAbort, { once: true });
            this.activePrefetches.add(controller);
            try {
                const { signal } = controller;
                if (signal.aborted)
                    throw abortReason$2(signal);
                const requested = parseLocation(this.removeBase(path));
                const matched = this.match(requested);
                const to = matched?.location ?? requested;
                const route = matched?.route ?? this.options.notFound;
                if (!route)
                    return null;
                const records = this.recordsFor(matched, route, to);
                const context = { to, from: this.current, matched: records, signal, context: this.options.context };
                const globalGuard = await this.awaitPrefetch(this.runGuard(this.options.beforeEach, context), signal);
                if (signal.aborted)
                    throw abortReason$2(signal);
                if (globalGuard === false || redirectTarget(globalGuard))
                    return null;
                for (const record of records) {
                    const guardResult = await this.awaitPrefetch(this.runGuard(record.route.beforeEnter, { ...context, to: record.location }), signal);
                    if (signal.aborted)
                        throw abortReason$2(signal);
                    if (guardResult === false || redirectTarget(guardResult))
                        return null;
                }
                for (const record of records)
                    await this.awaitPrefetch(this.ensureLazyComponent(record.route), signal);
                const result = matched ?? { route, location: to };
                result.matched = records;
                result.components = records.map(record => record.route.component ?? record.route.layout).filter(component => component !== undefined);
                const data = [];
                for (const record of records) {
                    if (!record.route.loader) {
                        data.push(undefined);
                        continue;
                    }
                    // Prefetch warms data only: it must not flip the committed route's
                    // loading boundary to pending, overwrite its ready value, or trip
                    // its error boundary. Loader failures reject to the caller instead.
                    const loaded = await this.awaitPrefetch(this.loadRoute(record, context, 'route-prefetch', false), signal);
                    if (signal.aborted)
                        throw abortReason$2(signal);
                    data.push(loaded);
                }
                result.dataByRoute = data;
                result.data = data[data.length - 1];
                return result;
            }
            finally {
                this.activePrefetches.delete(controller);
                external?.removeEventListener('abort', forwardAbort);
            }
        }
        /**
         * Await prefetch work, rejecting promptly on abort even when the guard or
         * loader ignores its signal. The underlying promise keeps a handler so a
         * late rejection after the abort is never unhandled.
         */
        awaitPrefetch(work, signal) {
            if (signal.aborted) {
                work.catch(() => { });
                return Promise.reject(abortReason$2(signal));
            }
            return new Promise((resolve, reject) => {
                const onAbort = () => reject(abortReason$2(signal));
                signal.addEventListener('abort', onAbort, { once: true });
                work.then(value => { signal.removeEventListener('abort', onAbort); resolve(value); }, error => { signal.removeEventListener('abort', onAbort); reject(error); });
            });
        }
        /**
         * Browser-initiated navigation (popstate/hashchange): the URL has already
         * moved, so a non-committing outcome restores the committed URL (see
         * restoreCommittedUrlIfNeeded) and failures are reported through the
         * global error handler instead of escaping as unhandled rejections.
         * Loader failures still go through the configured error boundary first;
         * with a boundary they commit its fallback and never reach here.
         */
        async handleBrowserNavigation() {
            if (this.suppressBrowserNavigation) {
                this.suppressBrowserNavigation = false;
                const committed = this.current?.fullPath ?? this.committedBrowserPath;
                // Our own rollback landing back on the committed entry: not a new
                // navigation, and guards must not run again for it. If it landed
                // anywhere else (the stack changed under us), process it normally.
                if (committed !== undefined && this.readBrowserPath() === committed)
                    return;
            }
            this.pendingBrowserRestore = true;
            const targetIndex = this.readHistoryIndex();
            const delta = targetIndex !== undefined && this.browserHistoryIndex !== undefined
                ? targetIndex - this.browserHistoryIndex
                : undefined;
            this.pendingBrowserDelta = delta === 0 ? undefined : delta;
            try {
                await this.resolveInternal(this.readBrowserPath(), false, 0, undefined, true);
            }
            catch (error) {
                errorHandler(error, 'router:browser-navigation');
            }
        }
        back() {
            if (this.options.mode === 'memory') {
                this.traverseMemory(-1);
                return;
            }
            if (typeof window !== 'undefined')
                window.history.back();
        }
        forward() {
            if (this.options.mode === 'memory') {
                this.traverseMemory(1);
                return;
            }
            if (typeof window !== 'undefined')
                window.history.forward();
        }
        traverseMemory(delta) {
            const targetIndex = this.memoryIndex + delta;
            if (targetIndex < 0 || targetIndex >= this.memoryStack.length)
                return;
            // The index only moves when the traversal commits (see commitMemory),
            // so a guard-cancelled or failed back()/forward() can be retried.
            // Failures are reported, not left as unhandled rejections.
            void this.resolveInternal(this.memoryStack[targetIndex], false, 0, targetIndex)
                .catch(error => { errorHandler(error, 'router:memory-navigation'); });
        }
        /**
         * Record a committed navigation in the memory stack. A push truncates
         * forward entries (like pushState); a non-push commit seeds or replaces
         * the current entry; a traversal moves the index to its target.
         */
        commitMemory(location, push, memoryTargetIndex) {
            if (this.options.mode !== 'memory')
                return;
            if (memoryTargetIndex !== undefined) {
                this.memoryIndex = memoryTargetIndex;
                this.memoryStack[memoryTargetIndex] = location.fullPath;
                return;
            }
            if (push) {
                this.memoryStack.length = this.memoryIndex + 1;
                this.memoryStack.push(location.fullPath);
                this.memoryIndex += 1;
                return;
            }
            if (this.memoryIndex < 0) {
                this.memoryStack = [location.fullPath];
                this.memoryIndex = 0;
            }
            else {
                this.memoryStack[this.memoryIndex] = location.fullPath;
            }
        }
        resolve(input, push = false, redirectDepth = 0) {
            return this.resolveInternal(input, push, redirectDepth);
        }
        async resolveInternal(input, push = false, redirectDepth = 0, memoryTargetIndex, browserInitiated = false) {
            const navigationToken = ++this.navigationToken;
            this.activeNavigation?.abort();
            const controller = new AbortController();
            this.activeNavigation = controller;
            try {
                const result = await this.resolveInternalInner(input, push, redirectDepth, memoryTargetIndex, browserInitiated, navigationToken, controller);
                // A null result that did not commit (guard cancel) — or a superseding
                // navigation that itself did not commit — must not leave the browser
                // URL pointing at a route the router never committed. Commits clear
                // the obligation in commit(); superseded navigations defer to the
                // newer navigation, which restores or commits in its turn.
                if (result === null)
                    this.restoreCommittedUrlIfNeeded(navigationToken);
                return result;
            }
            catch (error) {
                this.restoreCommittedUrlIfNeeded(navigationToken);
                throw error;
            }
        }
        /**
         * Restore the committed URL after a browser-initiated navigation failed
         * to commit. When the traversal delta is known (both entries tagged),
         * roll back with history.go(-delta): no extra entry, the target entry
         * survives for a later retry, and the rollback's own popstate/hashchange
         * is suppressed. For untagged entries (created outside the router) the
         * delta is unknowable, so fall back to replaceState in place. Only the
         * latest navigation may restore: a superseded one leaves the URL to its
         * successor.
         */
        restoreCommittedUrlIfNeeded(navigationToken) {
            if (!this.pendingBrowserRestore)
                return;
            if (navigationToken !== this.navigationToken)
                return;
            this.pendingBrowserRestore = false;
            const delta = this.pendingBrowserDelta;
            this.pendingBrowserDelta = undefined;
            if (typeof window === 'undefined' || this.options.mode === 'memory')
                return;
            const target = this.current?.fullPath ?? this.committedBrowserPath;
            if (!target)
                return;
            if (delta) {
                this.suppressBrowserNavigation = true;
                try {
                    window.history.go(-delta);
                    return;
                }
                catch {
                    this.suppressBrowserNavigation = false;
                    // Fall through to the in-place restore below.
                }
            }
            if (this.readBrowserPath() === target)
                return;
            const applied = this.applyBase(target);
            try {
                window.history.replaceState(this.historyStateWithIndex(this.browserHistoryIndex ?? this.readHistoryIndex() ?? 0, true), '', this.options.mode === 'hash' ? `#${applied}` : applied);
            }
            catch {
                // A URL the browser refuses to replace must not mask the original
                // navigation outcome.
            }
        }
        /** Router position tag of the current history entry, if it has one. */
        readHistoryIndex() {
            if (typeof window === 'undefined')
                return undefined;
            const state = window.history.state;
            const index = state?.__onekitRouterIndex;
            return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : undefined;
        }
        historyStateWithIndex(index, preserveExisting = false) {
            const existing = preserveExisting && typeof window !== 'undefined'
                ? window.history.state
                : null;
            const base = existing && typeof existing === 'object' && !Array.isArray(existing)
                ? existing
                : {};
            return { ...base, __onekitRouterIndex: index };
        }
        async resolveInternalInner(input, push, redirectDepth, memoryTargetIndex, browserInitiated, navigationToken, controller) {
            const isCurrentNavigation = () => navigationToken === this.navigationToken && !controller.signal.aborted;
            const requested = parseLocation(this.removeBase(input));
            const matched = this.match(requested);
            const to = matched?.location ?? requested;
            const from = this.current;
            const route = matched?.route ?? this.options.notFound;
            emitDevToolsEvent({ type: 'router:navigation', phase: 'start', to: to.fullPath, from: from?.fullPath ?? null });
            const baseContext = { to, from, signal: controller.signal, context: this.options.context };
            const guardResult = await this.runGuard(this.options.beforeEach, baseContext);
            if (!isCurrentNavigation())
                return null;
            if (guardResult === false)
                return null;
            const globalRedirect = redirectTarget(guardResult);
            if (globalRedirect && globalRedirect !== to.fullPath) {
                return this.followRedirect(globalRedirect, redirectDepth, push, memoryTargetIndex, browserInitiated);
            }
            if (!route) {
                this.commit(to, push);
                this.commitMemory(to, push, memoryTargetIndex);
                this.current = to;
                this.currentMatch = null;
                this.notify(to, from, null);
                this.runAfterEach(to, from, null, []);
                return null;
            }
            const records = this.recordsFor(matched, route, to);
            const context = { ...baseContext, matched: records };
            for (const record of records) {
                const routeGuard = await this.runGuard(record.route.beforeEnter, { ...context, to: record.location });
                if (!isCurrentNavigation())
                    return null;
                if (routeGuard === false)
                    return null;
                const routeRedirect = redirectTarget(routeGuard);
                if (routeRedirect && routeRedirect !== to.fullPath) {
                    return this.followRedirect(routeRedirect, redirectDepth, push, memoryTargetIndex, browserInitiated);
                }
            }
            for (const record of records) {
                await this.ensureLazyComponent(record.route);
                if (!isCurrentNavigation())
                    return null;
            }
            const result = matched ?? { route, location: to };
            result.matched = records;
            result.components = records.map(record => record.route.component ?? record.route.layout).filter(component => component !== undefined);
            const data = [];
            const hydratedData = this.consumeHydratedData(to, records);
            try {
                if (hydratedData) {
                    data.push(...hydratedData);
                }
                else {
                    // One loading-boundary run for the whole parent-to-leaf sequence:
                    // wrapping each loader separately dropped `pending` (and exposed
                    // the parent result as ready) between nested loaders. The run
                    // resolves to the last loaded value, as the per-loader runs did.
                    let stale = false;
                    const runLoaders = async () => {
                        let lastLoaded;
                        for (const record of records) {
                            if (!record.route.loader) {
                                data.push(undefined);
                                continue;
                            }
                            const loaded = await this.loadRoute(record, context, 'route-loader');
                            data.push(loaded);
                            lastLoaded = loaded;
                            if (!isCurrentNavigation()) {
                                stale = true;
                                break;
                            }
                        }
                        return lastLoaded;
                    };
                    if (this.options.loadingBoundary && records.some(record => record.route.loader)) {
                        await this.options.loadingBoundary.run(runLoaders);
                    }
                    else {
                        await runLoaders();
                    }
                    if (stale || !isCurrentNavigation())
                        return null;
                }
            }
            catch (error) {
                if (controller.signal.aborted && !isCurrentNavigation())
                    return null;
                emitDevToolsEvent({ type: 'router:navigation', phase: 'error', to: to.fullPath, from: from?.fullPath ?? null, route: route.path, error });
                throw error;
            }
            result.dataByRoute = data;
            result.data = data[data.length - 1];
            if (!isCurrentNavigation())
                return null;
            this.commit(to, push);
            this.commitMemory(to, push, memoryTargetIndex);
            this.current = to;
            this.currentMatch = result;
            // Post-commit steps are isolated like listeners already were: the
            // navigation has committed (history + current state), so a throwing
            // head/handler/scroll/afterEach callback must not reject the caller,
            // skip subscriber notification, or leave the view on the old route.
            // Failures are reported, and the remaining steps still run.
            try {
                this.updateHead(records);
            }
            catch (error) {
                console.error('OneKit router head update failed after navigation committed:', error);
            }
            if (route.handler) {
                try {
                    await route.handler({ ...context, to });
                }
                catch (error) {
                    console.error('OneKit router handler failed after navigation committed:', error);
                }
            }
            if (!isCurrentNavigation())
                return null;
            try {
                await this.options.scrollBehavior?.(to, from);
            }
            catch (error) {
                console.error('OneKit router scrollBehavior failed after navigation committed:', error);
            }
            if (!isCurrentNavigation())
                return null;
            this.notify(to, from, result);
            this.runAfterEach(context.to, context.from, result, records);
            emitDevToolsEvent({ type: 'router:navigation', phase: 'success', to: to.fullPath, from: from?.fullPath ?? null, route: route.path });
            return result;
        }
        match(location) {
            const search = (routes, parentPath = '', parentMatches = []) => {
                for (const route of routes) {
                    const fullPattern = parentPath
                        ? `${parentPath.replace(/\/$/, '')}/${route.path.replace(/^\//, '')}`
                        : route.path;
                    const routeWithFullPath = { ...route, path: fullPattern };
                    const exactParams = matchRoute(routeWithFullPath, location);
                    const prefixParams = route.children ? matchRoutePrefix(routeWithFullPath, location) : null;
                    if (prefixParams && route.children) {
                        const parentLocation = { ...location, params: { ...prefixParams } };
                        const childMatch = search(route.children, normalizePatternPath(fullPattern), [
                            ...parentMatches,
                            { route, location: parentLocation },
                        ]);
                        if (childMatch) {
                            const params = { ...prefixParams, ...childMatch.location.params };
                            const mergedLocation = { ...childMatch.location, params };
                            return {
                                route: childMatch.route,
                                location: mergedLocation,
                                matched: childMatch.matched.map(match => ({ ...match, location: { ...match.location, params } })),
                            };
                        }
                    }
                    if (!exactParams)
                        continue;
                    const matchedLocation = { ...location, params: exactParams };
                    return {
                        route,
                        location: matchedLocation,
                        matched: [...parentMatches, { route, location: matchedLocation }],
                    };
                }
                return null;
            };
            const result = search(this.routes);
            if (!result)
                return null;
            return { route: result.route, location: result.location, matched: result.matched };
        }
        recordsFor(matched, route, location) {
            return matched?.matched ? [...matched.matched] : [{ route, location }];
        }
        consumeHydratedData(location, records) {
            const snapshot = this.hydratedRouteData;
            if (!snapshot)
                return undefined;
            // One-shot: a snapshot is only for the next navigation. If it does not
            // match, drop it instead of applying stale data to a later visit.
            this.hydratedRouteData = undefined;
            if (snapshot.fullPath !== location.fullPath || snapshot.routes.length !== records.length)
                return undefined;
            if (snapshot.routes.some((entry, index) => entry.path !== records[index]?.route.path))
                return undefined;
            this.hydratedRouteData = undefined;
            return snapshot.routes.map(entry => entry.data);
        }
        runAfterEach(to, from, matched, routeMatches) {
            try {
                this.options.afterEach?.({
                    to,
                    from,
                    context: this.options.context,
                    matched,
                    routeMatches,
                });
            }
            catch (error) {
                console.error('OneKit router afterEach failed after navigation committed:', error);
            }
        }
        async loadRoute(record, context, boundaryContext, useErrorBoundary = true) {
            const load = async () => {
                const runLoader = () => record.route.loader({ ...context, to: record.location });
                return this.options.queryClient && record.route.queryKey !== undefined
                    ? await this.options.queryClient.fetch(this.resolveQueryKey(record.route.queryKey, { ...context, to: record.location }), runLoader, record.route.queryOptions)
                    : await runLoader();
            };
            // The loading boundary is driven once per navigation by the caller;
            // the error boundary stays per-record so one loader's fallback does
            // not discard its siblings' data. Prefetch opts out of both.
            return useErrorBoundary && this.options.errorBoundary
                ? await this.options.errorBoundary.renderAsync(load, boundaryContext)
                : await load();
        }
        resolveQueryKey(key, context) {
            return typeof key === 'function' ? key(context) : key;
        }
        async runGuard(guard, context) {
            return guard ? guard(context) : undefined;
        }
        async ensureLazyComponent(route) {
            if (!route.lazy || route.component !== undefined)
                return;
            let pending = this.lazyPromises.get(route);
            if (!pending) {
                pending = (async () => {
                    const loaded = await route.lazy();
                    route.component = loaded && typeof loaded === 'object' && 'default' in loaded
                        ? loaded.default
                        : loaded;
                })().finally(() => { this.lazyPromises.delete(route); });
                this.lazyPromises.set(route, pending);
            }
            await pending;
        }
        followRedirect(target, redirectDepth, push, memoryTargetIndex, browserInitiated = false) {
            if (redirectDepth >= 10) {
                throw new Error(`OneKit router: redirect loop detected (more than 10 guard redirects, last target ${target})`);
            }
            // Thread the original navigation's history intent: a redirect reached
            // from start()/popstate must replace the current entry, not push a new
            // one (pushing traps Back on the redirecting URL). Only a programmatic
            // navigate() redirect pushes.
            return this.resolveInternal(target, push, redirectDepth + 1, memoryTargetIndex, browserInitiated);
        }
        updateHead(records) {
            if (!this.options.head)
                return;
            const metadata = {};
            for (const record of records) {
                const next = record.route.head;
                if (!next)
                    continue;
                const previousOpenGraph = metadata.openGraph;
                const previousTwitter = metadata.twitter;
                Object.assign(metadata, next);
                if (next.openGraph)
                    metadata.openGraph = { ...previousOpenGraph, ...next.openGraph };
                if (next.twitter)
                    metadata.twitter = { ...previousTwitter, ...next.twitter };
            }
            this.options.head.set(metadata);
        }
        notify(to, from, matched) {
            // Isolate listeners: one throwing subscriber must not block the rest or
            // leave the committed navigation half-notified.
            this.listeners.forEach(listener => {
                try {
                    listener(to, from);
                }
                catch (error) {
                    console.error('OneKit router listener failed:', error);
                }
            });
            this.matchedListeners.forEach(listener => {
                try {
                    listener(matched, from);
                }
                catch (error) {
                    console.error('OneKit router matched listener failed:', error);
                }
            });
        }
        applyBase(path) {
            const rawBase = this.options.base?.trim() ?? '';
            const base = rawBase ? normalizePath$2(rawBase) : '';
            if (base === '/' || path === base || path.startsWith(`${base}/`))
                return path;
            return `${base}/${path.replace(/^\//, '')}`;
        }
        removeBase(path) {
            const rawBase = this.options.base?.trim() ?? '';
            const base = rawBase ? normalizePath$2(rawBase) : '';
            if (!base || base === '/')
                return path;
            if (path === base)
                return '/';
            if (path.startsWith(`${base}?`) || path.startsWith(`${base}#`))
                return `/${path.slice(base.length)}`;
            if (path.startsWith(`${base}/`))
                return path.slice(base.length) || '/';
            return path;
        }
        readBrowserPath() {
            if (typeof window === 'undefined')
                return this.options.initialPath ?? '/';
            if (this.options.mode === 'hash')
                return this.removeBase(window.location.hash.slice(1) || '/');
            return this.removeBase(`${window.location.pathname}${window.location.search}${window.location.hash}`);
        }
        /**
         * Sync the browser URL with a committed navigation. Push navigations
         * pushState; non-push commits (start, popstate/hashchange, redirects from
         * either) replaceState when the URL differs — e.g. a guard redirect from
         * the initial URL — so committed state and URL never desync and Back is
         * not trapped on a redirecting entry.
         */
        commit(location, push = false) {
            this.pendingBrowserRestore = false;
            this.pendingBrowserDelta = undefined;
            this.committedBrowserPath = location.fullPath;
            if (typeof window === 'undefined' || this.options.mode === 'memory')
                return;
            const target = this.applyBase(location.fullPath);
            const url = this.options.mode === 'hash' ? `#${target}` : target;
            if (push) {
                // The new entry sits one past wherever the browser currently is
                // (pushState truncates forward entries), which may differ from the
                // committed index when a traversal was still pending.
                const index = (this.readHistoryIndex() ?? this.browserHistoryIndex ?? -1) + 1;
                this.browserHistoryIndex = index;
                window.history.pushState(this.historyStateWithIndex(index), '', url);
                return;
            }
            const index = this.readHistoryIndex() ?? this.browserHistoryIndex ?? 0;
            this.browserHistoryIndex = index;
            if (this.readBrowserPath() !== location.fullPath) {
                window.history.replaceState(this.historyStateWithIndex(index), '', url);
            }
            else if (this.readHistoryIndex() !== index) {
                // Tag the entry in place (initial entry, or one created outside the
                // router) so a later traversal from it has a known delta. Existing
                // application state on the entry is preserved.
                window.history.replaceState(this.historyStateWithIndex(index, true), '', url);
            }
        }
    }
    /**
     * Bind committed router matches to an application-owned view renderer.
     *
     * The router remains data-resolution-first: callers choose how a MatchedRoute
     * becomes a VNode or text, while this helper owns subscription, patching, and
     * cleanup of the target subtree.
     */
    function createRouterView(router, options) {
        let previous;
        const renderMatch = (matched) => {
            const next = matched ? options.render(matched) ?? '' : '';
            if (previous === undefined) {
                options.target.textContent = '';
                patch$1(options.target, next);
            }
            else {
                patch$1(options.target, next, previous);
            }
            previous = next;
        };
        const unsubscribe = router.subscribeMatched(matched => renderMatch(matched));
        const current = router.getCurrentRoute();
        if (current)
            renderMatch(current);
        return {
            dispose() {
                unsubscribe();
                if (previous !== undefined) {
                    patch$1(options.target, '', previous);
                    options.target.textContent = '';
                    previous = undefined;
                }
            },
        };
    }
    function createRouter(routes = [], options = {}) {
        return new Router(routes, options);
    }
    const router = new Router();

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

    // Storage Utilities Module
    class Storage {
        storage;
        options;
        constructor(storage, options = {}) {
            this.storage = storage;
            this.options = {
                prefix: options.prefix || '',
                serialize: options.serialize || JSON.stringify,
                deserialize: options.deserialize || JSON.parse,
                ttl: options.ttl || 0,
                legacyPrefixes: options.legacyPrefixes ?? [],
                legacyExcludePrefixes: options.legacyExcludePrefixes ?? []
            };
        }
        getKey(key) {
            return this.options.prefix + key;
        }
        /** Full legacy keys for `key`, excluding other namespaces' keys. */
        getLegacyKeys(key) {
            return this.options.legacyPrefixes
                .map(prefix => prefix + key)
                .filter(fullKey => fullKey !== this.getKey(key) &&
                !this.options.legacyExcludePrefixes.some(excluded => fullKey.startsWith(excluded)));
        }
        isExpired(timestamp) {
            return this.options.ttl > 0 && Date.now() - timestamp > this.options.ttl;
        }
        parseEnvelope(item) {
            try {
                const data = JSON.parse(item);
                if (data !== null &&
                    typeof data === 'object' &&
                    'value' in data &&
                    data.value !== undefined &&
                    typeof data.timestamp === 'number') {
                    return data;
                }
                return null;
            }
            catch {
                return null;
            }
        }
        /**
         * Classify a raw backing-store key. Returns the clean (unprefixed) key
         * if this instance owns it, otherwise null. With an empty prefix there
         * is no namespace to match, so ownership is decided by the stored
         * envelope shape instead of claiming every foreign key in the store.
         */
        ownedCleanKey(fullKey) {
            const { prefix, legacyPrefixes, legacyExcludePrefixes } = this.options;
            if (prefix) {
                if (fullKey.startsWith(prefix)) {
                    return fullKey.slice(prefix.length);
                }
            }
            else {
                const item = this.storage.getItem(fullKey);
                if (item && this.parseEnvelope(item)) {
                    return fullKey;
                }
                return null;
            }
            for (const legacyPrefix of legacyPrefixes) {
                if (fullKey.startsWith(legacyPrefix) &&
                    !legacyExcludePrefixes.some(excluded => fullKey.startsWith(excluded))) {
                    return fullKey.slice(legacyPrefix.length);
                }
            }
            return null;
        }
        allRawKeys() {
            const keys = [];
            for (let i = 0; i < this.storage.length; i++) {
                const key = this.storage.key(i);
                if (key)
                    keys.push(key);
            }
            return keys;
        }
        set(key, value) {
            try {
                // Validate key to prevent prototype pollution
                if (!validateStorageKey(key)) {
                    console.error('OneKit Security: Invalid storage key (prototype pollution attempt blocked)');
                    return false;
                }
                // `undefined` (and functions/symbols, which JSON.stringify also maps
                // to undefined) cannot round-trip: previously set() returned true
                // while writing an envelope with no value, so get() silently
                // returned the default. Reject it without touching any existing
                // entry; callers who want deletion should use remove().
                if (value === undefined) {
                    return false;
                }
                const serialized = this.options.serialize(value);
                if (serialized === undefined) {
                    return false;
                }
                const data = {
                    value: serialized,
                    timestamp: Date.now()
                };
                this.storage.setItem(this.getKey(key), JSON.stringify(data));
                // Drop any legacy copy so a stale value cannot resurface later.
                this.getLegacyKeys(key).forEach(legacyKey => {
                    try {
                        this.storage.removeItem(legacyKey);
                    }
                    catch { /* best effort */ }
                });
                return true;
            }
            catch (error) {
                errorHandler(error, 'Storage.set');
                return false;
            }
        }
        get(key, defaultValue) {
            try {
                // Validate key to prevent prototype pollution
                if (!validateStorageKey(key)) {
                    console.error('OneKit Security: Invalid storage key (prototype pollution attempt blocked)');
                    return defaultValue;
                }
                const item = this.storage.getItem(this.getKey(key));
                if (item) {
                    const data = this.parseEnvelope(item);
                    if (!data) {
                        // Corrupt entry, or a legacy envelope written by the old
                        // set(key, undefined) bug with no value at all.
                        this.storage.removeItem(this.getKey(key));
                        return defaultValue;
                    }
                    if (this.isExpired(data.timestamp)) {
                        this.remove(key);
                        return defaultValue;
                    }
                    return this.options.deserialize(data.value);
                }
                // Legacy-prefix fallback: read (and migrate) data written before a
                // prefix change instead of losing it.
                for (const legacyKey of this.getLegacyKeys(key)) {
                    const legacyItem = this.storage.getItem(legacyKey);
                    if (!legacyItem)
                        continue;
                    const data = this.parseEnvelope(legacyItem);
                    if (!data || this.isExpired(data.timestamp)) {
                        try {
                            this.storage.removeItem(legacyKey);
                        }
                        catch { /* best effort */ }
                        return defaultValue;
                    }
                    try {
                        // Copy the raw envelope so the original timestamp/TTL survives.
                        this.storage.setItem(this.getKey(key), legacyItem);
                        this.storage.removeItem(legacyKey);
                    }
                    catch { /* migration is best effort; the value is still returned */ }
                    return this.options.deserialize(data.value);
                }
                return defaultValue;
            }
            catch (error) {
                errorHandler(error, 'Storage.get');
                return defaultValue;
            }
        }
        remove(key) {
            try {
                // Validate key to prevent prototype pollution
                if (!validateStorageKey(key)) {
                    console.error('OneKit Security: Invalid storage key (prototype pollution attempt blocked)');
                    return false;
                }
                this.storage.removeItem(this.getKey(key));
                this.getLegacyKeys(key).forEach(legacyKey => this.storage.removeItem(legacyKey));
                return true;
            }
            catch (error) {
                errorHandler(error, 'Storage.remove');
                return false;
            }
        }
        clear() {
            try {
                // Only clear items this instance owns. In particular an empty prefix
                // must not wipe the whole backing store (foreign keys included):
                // ownedCleanKey falls back to envelope-shape matching there, and
                // legacy keys belonging to excluded namespaces are left alone.
                const keysToRemove = this.allRawKeys().filter(fullKey => this.ownedCleanKey(fullKey) !== null);
                keysToRemove.forEach(key => this.storage.removeItem(key));
                return true;
            }
            catch (error) {
                errorHandler(error, 'Storage.clear');
                return false;
            }
        }
        has(key) {
            try {
                // Validate key to prevent prototype pollution
                if (!validateStorageKey(key)) {
                    return false;
                }
                const candidates = [this.getKey(key), ...this.getLegacyKeys(key)];
                for (const candidate of candidates) {
                    const item = this.storage.getItem(candidate);
                    if (!item)
                        continue;
                    const data = this.parseEnvelope(item);
                    return data !== null && !this.isExpired(data.timestamp);
                }
                return false;
            }
            catch (error) {
                return false;
            }
        }
        keys() {
            try {
                const keys = [];
                const seen = new Set();
                for (const fullKey of this.allRawKeys()) {
                    const cleanKey = this.ownedCleanKey(fullKey);
                    if (cleanKey === null || seen.has(cleanKey))
                        continue;
                    const item = this.storage.getItem(fullKey);
                    if (!item)
                        continue;
                    const data = this.parseEnvelope(item);
                    if (!data) {
                        // Ignore one corrupted entry without hiding healthy keys.
                        errorHandler(new Error(`Corrupted storage entry: ${fullKey}`), 'Storage.keys.entry');
                        continue;
                    }
                    if (!this.isExpired(data.timestamp)) {
                        seen.add(cleanKey);
                        keys.push(cleanKey);
                    }
                }
                return keys;
            }
            catch (error) {
                errorHandler(error, 'Storage.keys');
                return [];
            }
        }
        size() {
            return this.keys().length;
        }
    }
    // Pre-configured storage instances. Node/SSR imports use an isolated in-memory fallback.
    function createMemoryStorage() {
        const values = new Map();
        return {
            get length() { return values.size; },
            clear: () => values.clear(),
            getItem: key => values.get(key) ?? null,
            key: index => Array.from(values.keys())[index] ?? null,
            removeItem: key => { values.delete(key); },
            setItem: (key, value) => { values.set(key, String(value)); }
        };
    }
    /**
     * Accessing `window.localStorage` itself can throw (blocked cookies,
     * sandboxed iframes, some privacy modes). That used to crash the whole
     * import; fall back to in-memory storage instead. Individual operations
     * already catch their own errors, so a write probe is deliberately not
     * done here: a full-but-readable store should keep serving reads.
     */
    function safeBrowserStorage(kind) {
        try {
            if (typeof window === 'undefined')
                return createMemoryStorage();
            const storage = window[kind];
            if (!storage ||
                typeof storage.getItem !== 'function' ||
                typeof storage.setItem !== 'function' ||
                typeof storage.removeItem !== 'function') {
                return createMemoryStorage();
            }
            return storage;
        }
        catch {
            return createMemoryStorage();
        }
    }
    const browserLocal = safeBrowserStorage('localStorage');
    const browserSession = safeBrowserStorage('sessionStorage');
    const localStorage = new Storage(browserLocal, { prefix: 'onekit_' });
    /**
     * Session storage previously shared the `onekit_` prefix with the cache
     * namespace `onekit_cache_`, so `sessionStorage.clear()`/`keys()` also
     * matched (and deleted) every cache entry. It now writes under
     * `onekit_session_`; existing `onekit_*` entries are still read via the
     * legacy fallback and migrated on first access, except `onekit_cache_*`
     * entries, which belong to the cache. (A legacy session key literally
     * named `cache_*` is indistinguishable from a cache entry and is treated
     * as cache data.)
     */
    const sessionStorage = new Storage(browserSession, {
        prefix: 'onekit_session_',
        legacyPrefixes: ['onekit_'],
        legacyExcludePrefixes: ['onekit_cache_']
    });
    // Utility functions
    function createStorage(storage, options) {
        return new Storage(storage, options);
    }
    // Cache with TTL
    const cache = new Storage(browserSession, {
        prefix: 'onekit_cache_',
        ttl: 5 * 60 * 1000 // 5 minutes
    });

    /**
     * Utility functions for OneKit
     */
    /**
     * Debounce function calls
     */
    function debounce(func, wait) {
        let timeout;
        return (...args) => {
            clearTimeout(timeout);
            timeout = setTimeout(() => func(...args), wait);
        };
    }
    /**
     * Throttle function calls
     */
    function throttle(func, limit) {
        let inThrottle;
        return (...args) => {
            if (!inThrottle) {
                func(...args);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        };
    }
    /**
     * Deep clone an object
     */
    function deepClone(obj) {
        if (obj === null || typeof obj !== 'object')
            return obj;
        if (obj instanceof Date)
            return new Date(obj.getTime());
        if (Array.isArray(obj))
            return obj.map(item => deepClone(item));
        const cloned = {};
        for (const key in obj) {
            if (obj.hasOwnProperty(key)) {
                cloned[key] = deepClone(obj[key]);
            }
        }
        return cloned;
    }
    /**
     * Generate a unique ID
     */
    function generateId() {
        return Math.random().toString(36).substr(2, 9);
    }

    // Accessibility Helpers Module
    function setAriaAttributes(element, attributes) {
        try {
            for (const [attr, value] of Object.entries(attributes)) {
                if (value === null || value === undefined) {
                    element.removeAttribute(attr);
                }
                else {
                    element.setAttribute(attr, String(value));
                }
            }
        }
        catch (error) {
            errorHandler(error, 'setAriaAttributes');
        }
    }
    function announce(message, priority = 'polite') {
        try {
            let announcer = document.getElementById('onekit-a11y-announcer');
            if (!announcer) {
                announcer = document.createElement('div');
                announcer.id = 'onekit-a11y-announcer';
                announcer.setAttribute('aria-live', priority);
                announcer.setAttribute('aria-atomic', 'true');
                announcer.style.position = 'absolute';
                announcer.style.left = '-10000px';
                announcer.style.width = '1px';
                announcer.style.height = '1px';
                announcer.style.overflow = 'hidden';
                document.body.appendChild(announcer);
            }
            announcer.setAttribute('aria-live', priority);
            announcer.textContent = message;
        }
        catch (error) {
            errorHandler(error, 'announce');
        }
    }
    const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, summary, ' +
        '[contenteditable]:not([contenteditable="false"]), ' +
        '[tabindex]:not([tabindex="-1"])';
    /** Active traps, innermost last; only the innermost handles Tab. */
    const activeTraps = [];
    function isElementHidden(element) {
        let node = element;
        while (node) {
            if (node.hasAttribute('hidden') || node.hasAttribute('inert'))
                return true;
            if (node.getAttribute('aria-hidden') === 'true')
                return true;
            try {
                const view = node.ownerDocument?.defaultView;
                const style = view?.getComputedStyle(node);
                if (style && style.display === 'none')
                    return true;
                // Visibility is inherited but overridable, so only the element's
                // own computed value decides; display:none on any ancestor hides.
                if (node === element && style &&
                    (style.visibility === 'hidden' || style.visibility === 'collapse')) {
                    return true;
                }
            }
            catch {
                // Computed style unavailable; attribute checks above still apply.
            }
            node = node.parentElement;
        }
        return false;
    }
    /**
     * Currently tabbable descendants, in true tab order (positive tabindex
     * first, then DOM order). Queried fresh on every call: a snapshot taken
     * when the trap was created goes stale as soon as the dialog content
     * changes, and it must exclude disabled/hidden controls that can never
     * receive focus.
     */
    function getFocusableElements(container) {
        const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
        return candidates
            .map((element, index) => ({ element, index }))
            .filter(({ element }) => {
            if (element.tabIndex < 0)
                return false;
            if (element.disabled || element.hasAttribute('disabled'))
                return false;
            if (element.tagName === 'INPUT' &&
                element.type.toLowerCase() === 'hidden')
                return false;
            return !isElementHidden(element);
        })
            .sort((a, b) => {
            const aTab = a.element.tabIndex > 0 ? a.element.tabIndex : Number.POSITIVE_INFINITY;
            const bTab = b.element.tabIndex > 0 ? b.element.tabIndex : Number.POSITIVE_INFINITY;
            return aTab !== bTab ? aTab - bTab : a.index - b.index;
        })
            .map(({ element }) => element);
    }
    function trapFocus(container) {
        try {
            const previouslyFocused = document.activeElement;
            const trapToken = {};
            let addedTabIndex = false;
            let released = false;
            const focusContainer = () => {
                const target = container;
                if (!target.hasAttribute('tabindex')) {
                    target.setAttribute('tabindex', '-1');
                    addedTabIndex = true;
                }
                target.focus();
            };
            function handleKeyDown(e) {
                if (e.key !== 'Tab')
                    return;
                // Only the innermost active trap reacts (nested dialogs).
                if (activeTraps[activeTraps.length - 1] !== trapToken)
                    return;
                // Re-query on each Tab so added/removed/disabled/hidden controls
                // are reflected immediately.
                const focusable = getFocusableElements(container);
                if (focusable.length === 0) {
                    e.preventDefault();
                    focusContainer();
                    return;
                }
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                const activeIndex = focusable.indexOf(document.activeElement);
                if (activeIndex === -1) {
                    // Focus is outside the trap (or on a non-tabbable element inside
                    // it): pull it back in instead of letting Tab escape.
                    e.preventDefault();
                    (e.shiftKey ? last : first).focus();
                }
                else if (e.shiftKey && activeIndex === 0) {
                    e.preventDefault();
                    last.focus();
                }
                else if (!e.shiftKey && activeIndex === focusable.length - 1) {
                    e.preventDefault();
                    first.focus();
                }
            }
            // Listen on the document (capture) rather than the container: when
            // focus is outside the container, a container listener never sees the
            // Tab keydown and cannot pull focus back.
            activeTraps.push(trapToken);
            document.addEventListener('keydown', handleKeyDown, true);
            const initial = getFocusableElements(container);
            if (initial.length > 0) {
                initial[0].focus();
            }
            else {
                focusContainer();
            }
            return () => {
                if (released)
                    return;
                released = true;
                document.removeEventListener('keydown', handleKeyDown, true);
                const index = activeTraps.indexOf(trapToken);
                if (index !== -1)
                    activeTraps.splice(index, 1);
                if (addedTabIndex && container.getAttribute('tabindex') === '-1') {
                    container.removeAttribute('tabindex');
                }
                if (previouslyFocused && previouslyFocused.isConnected) {
                    previouslyFocused.focus();
                }
            };
        }
        catch (error) {
            errorHandler(error, 'trapFocus');
            return () => { };
        }
    }
    function makeFocusable(element) {
        try {
            element.setAttribute('tabindex', '0');
        }
        catch (error) {
            errorHandler(error, 'makeFocusable');
        }
    }
    function makeUnfocusable(element) {
        try {
            element.setAttribute('tabindex', '-1');
        }
        catch (error) {
            errorHandler(error, 'makeUnfocusable');
        }
    }
    function skipToContent(targetId) {
        try {
            const target = document.getElementById(targetId);
            if (target) {
                // A plain <main>/<div> is not focusable, so focus() would silently
                // do nothing and keyboard/screen-reader users would stay at the
                // skip link. Make it programmatically focusable first (the
                // standard tabindex="-1" skip-target pattern, kept afterwards).
                const nativelyFocusable = target.matches('a[href], button, input, select, textarea, [tabindex], ' +
                    '[contenteditable]:not([contenteditable="false"])');
                if (!nativelyFocusable) {
                    target.setAttribute('tabindex', '-1');
                }
                try {
                    target.focus({ preventScroll: true });
                }
                catch {
                    target.focus();
                }
                if (typeof target.scrollIntoView === 'function') {
                    target.scrollIntoView();
                }
            }
        }
        catch (error) {
            errorHandler(error, 'skipToContent');
        }
    }
    function createSkipLink(href, text = 'Skip to main content') {
        try {
            const link = document.createElement('a');
            link.href = href;
            link.textContent = text;
            link.className = 'skip-link';
            link.style.cssText = `
      position: absolute;
      top: -40px;
      left: 6px;
      background: #000;
      color: #fff;
      padding: 8px;
      text-decoration: none;
      z-index: 100;
      transition: top 0.3s;
    `;
            link.addEventListener('focus', () => {
                link.style.top = '6px';
            });
            link.addEventListener('blur', () => {
                link.style.top = '-40px';
            });
            return link;
        }
        catch (error) {
            errorHandler(error, 'createSkipLink');
            return document.createElement('a');
        }
    }
    function manageTabOrder(container, enabled = true) {
        try {
            const focusableElements = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
            focusableElements.forEach(element => {
                if (enabled) {
                    if (element.hasAttribute('data-original-tabindex')) {
                        element.setAttribute('tabindex', element.getAttribute('data-original-tabindex'));
                        element.removeAttribute('data-original-tabindex');
                    }
                }
                else {
                    if (!element.hasAttribute('data-original-tabindex')) {
                        element.setAttribute('data-original-tabindex', element.getAttribute('tabindex') || '0');
                    }
                    element.setAttribute('tabindex', '-1');
                }
            });
        }
        catch (error) {
            errorHandler(error, 'manageTabOrder');
        }
    }
    function createLandmarks() {
        try {
            // Ensure common landmarks exist
            const landmarks = [
                { id: 'main', role: 'main', selector: 'main, [role="main"]' },
                { id: 'navigation', role: 'navigation', selector: 'nav, [role="navigation"]' },
                { id: 'banner', role: 'banner', selector: 'header, [role="banner"]' },
                { id: 'contentinfo', role: 'contentinfo', selector: 'footer, [role="contentinfo"]' }
            ];
            landmarks.forEach(({ id, role, selector }) => {
                const element = document.querySelector(selector);
                if (!element)
                    return;
                // Never overwrite an existing id (other code may link to it), and
                // never duplicate an id another element already owns. The role is
                // still added when missing.
                if (!element.id && !document.getElementById(id)) {
                    element.id = id;
                }
                if (!element.hasAttribute('role')) {
                    element.setAttribute('role', role);
                }
            });
        }
        catch (error) {
            errorHandler(error, 'createLandmarks');
        }
    }
    function validateAccessibility(element) {
        const errors = [];
        const warnings = [];
        try {
            // Include the root element itself, not only its descendants:
            // validateAccessibility(img) / (input) / (h3) used to check nothing.
            const collect = (selector) => {
                const descendants = Array.from(element.querySelectorAll(selector));
                return element.matches(selector) ? [element, ...descendants] : descendants;
            };
            // Check for alt text on images
            collect('img').forEach(img => {
                if (!img.hasAttribute('alt')) {
                    errors.push('Image missing alt attribute');
                }
            });
            // Check for labels on form inputs. Labels are matched by comparing
            // htmlFor values directly instead of interpolating the id into a
            // selector, which threw (or matched the wrong node) for ids
            // containing quotes or other selector syntax.
            const labelTargets = new Set();
            const labelRoots = [element];
            if (element.isConnected && element.ownerDocument) {
                labelRoots.push(element.ownerDocument);
            }
            labelRoots.forEach(root => {
                root.querySelectorAll('label').forEach(label => {
                    if (label.htmlFor)
                        labelTargets.add(label.htmlFor);
                });
            });
            if (element.tagName === 'LABEL' && element.htmlFor) {
                labelTargets.add(element.htmlFor);
            }
            collect('input, select, textarea').forEach(input => {
                if (input.tagName === 'INPUT' &&
                    input.type.toLowerCase() === 'hidden') {
                    return;
                }
                const hasLabel = (input.id !== '' && labelTargets.has(input.id)) ||
                    input.closest('label') !== null ||
                    input.hasAttribute('aria-label') ||
                    input.hasAttribute('aria-labelledby');
                if (!hasLabel) {
                    warnings.push('Form input may be missing a label');
                }
            });
            // Check for heading hierarchy
            let lastLevel = 0;
            collect('h1, h2, h3, h4, h5, h6').forEach(heading => {
                const level = parseInt(heading.tagName.charAt(1));
                if (level - lastLevel > 1) {
                    warnings.push('Heading hierarchy may be broken');
                }
                lastLevel = level;
            });
            // Check for color contrast (basic check)
            if (collect('[style*="color"], [style*="background"]').length > 0) {
                warnings.push('Manual color contrast check recommended for styled elements');
            }
        }
        catch (error) {
            errorHandler(error, 'validateAccessibility');
        }
        return { errors, warnings };
    }

    function createRegistry() {
        const stores = new Map();
        const storeSubscriptions = new WeakMap();
        const plugins = [];
        const registry = {
            defineStore(id, setup) {
                let definition;
                if (typeof id === 'string') {
                    if (!setup) {
                        throw new Error('[OneKit Store] defineStore requires setup function when id is a string');
                    }
                    definition = { ...setup(), id };
                }
                else {
                    definition = id;
                }
                if (stores.has(definition.id)) {
                    console.warn(`[OneKit Store] Store "${definition.id}" already exists. Returning existing store.`);
                    return stores.get(definition.id);
                }
                const state = reactive(definition.state());
                const store = {
                    $id: definition.id,
                    $state: state,
                    $patch: (partialState) => {
                        if (typeof partialState === 'function') {
                            partialState(state);
                        }
                        else {
                            Object.assign(state, partialState);
                        }
                        const subscribers = storeSubscriptions.get(store);
                        subscribers?.forEach(callback => {
                            callback({ storeId: definition.id, type: 'patch', payload: partialState }, { ...state });
                        });
                    },
                    $reset: () => {
                        const newState = definition.state();
                        Object.keys(state).forEach(key => {
                            if (!(key in newState))
                                delete state[key];
                        });
                        Object.assign(state, newState);
                        const subscribers = storeSubscriptions.get(store);
                        subscribers?.forEach(callback => {
                            callback({ storeId: definition.id, type: 'reset' }, { ...state });
                        });
                    },
                    $dispose: () => {
                        if (!stores.has(definition.id))
                            return;
                        const subscribers = storeSubscriptions.get(store);
                        const listenerCount = subscribers?.size ?? 0;
                        subscribers?.clear();
                        storeSubscriptions.delete(store);
                        stores.delete(definition.id);
                        emitDevToolsEvent({ type: 'store:lifecycle', storeId: definition.id, phase: 'dispose', listenerCount });
                    },
                    $subscribe: (callback) => {
                        let subscribers = storeSubscriptions.get(store);
                        if (!subscribers) {
                            subscribers = new Set();
                            storeSubscriptions.set(store, subscribers);
                        }
                        subscribers.add(callback);
                        emitDevToolsEvent({ type: 'store:lifecycle', storeId: definition.id, phase: 'subscribe', listenerCount: subscribers.size });
                        const unsubscribe = () => {
                            if (!subscribers?.delete(callback))
                                return;
                            emitDevToolsEvent({ type: 'store:lifecycle', storeId: definition.id, phase: 'unsubscribe', listenerCount: subscribers.size });
                        };
                        onScopeDispose(unsubscribe);
                        return unsubscribe;
                    },
                };
                if (definition.getters) {
                    Object.keys(definition.getters).forEach(getterName => {
                        const getterFn = definition.getters[getterName];
                        store[getterName] = computed(() => getterFn(state));
                    });
                }
                if (definition.actions) {
                    Object.keys(definition.actions).forEach(actionName => {
                        const actionFn = definition.actions[actionName];
                        store[actionName] = function (...args) {
                            const result = actionFn.apply(store, args);
                            const subscribers = storeSubscriptions.get(store);
                            subscribers?.forEach(callback => {
                                callback({ storeId: definition.id, type: 'action', payload: { action: actionName, args, result } }, { ...state });
                            });
                            return result;
                        };
                    });
                }
                stores.set(definition.id, store);
                emitDevToolsEvent({ type: 'store:lifecycle', storeId: definition.id, phase: 'create', listenerCount: 0 });
                plugins.forEach(plugin => plugin(store));
                return store;
            },
            useStore(id) {
                const store = stores.get(id);
                if (!store) {
                    throw new Error(`[OneKit Store] Store "${id}" not found. Make sure to define it first.`);
                }
                return store;
            },
            getAllStores() {
                return Array.from(stores.values());
            },
            getInspectorSnapshot() {
                return Array.from(stores.values(), store => ({
                    id: store.$id,
                    state: store.$state,
                    subscriberCount: storeSubscriptions.get(store)?.size ?? 0,
                }));
            },
            removeStore(id) {
                const store = stores.get(id);
                if (!store)
                    return false;
                store.$dispose();
                emitDevToolsEvent({ type: 'store:lifecycle', storeId: id, phase: 'remove', listenerCount: 0 });
                return true;
            },
            addPlugin(plugin) {
                plugins.push(plugin);
                stores.forEach(store => plugin(store));
            },
            dispose() {
                Array.from(stores.values()).forEach(store => store.$dispose());
                plugins.length = 0;
            },
        };
        return registry;
    }
    const defaultRegistry = createRegistry();
    registerDevToolsInspector('stores', () => defaultRegistry.getInspectorSnapshot());
    function createStoreRegistry() {
        return createRegistry();
    }
    function defineStore(id, setup) {
        return defaultRegistry.defineStore(id, setup);
    }
    function useStore(id) {
        return defaultRegistry.useStore(id);
    }
    function getAllStores() {
        return defaultRegistry.getAllStores();
    }
    function removeStore(id) {
        return defaultRegistry.removeStore(id);
    }
    function addStorePlugin(plugin) {
        defaultRegistry.addPlugin(plugin);
    }
    function createStore(id, setup) {
        return defineStore(id, setup);
    }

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
    function isPlainRecord$2(value) {
        if (value === null || typeof value !== 'object' || Array.isArray(value))
            return false;
        const prototype = Object.getPrototypeOf(value);
        return prototype === Object.prototype || prototype === null;
    }
    /**
     * Reversible type-tagged encoding for array key parts JSON cannot represent
     * distinctly (undefined vs null, NaN, -0, bigint, Date, object key order).
     */
    function encodeKeyValue$1(value, seen) {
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
        if (Array.isArray(value) || isPlainRecord$2(value)) {
            if (seen.has(value))
                throw new TypeError('Query keys must not contain cyclic values');
            seen.add(value);
            try {
                if (Array.isArray(value))
                    return `a[${value.map(item => encodeKeyValue$1(item, seen)).join(',')}]`;
                const entries = Object.keys(value).sort()
                    .map(key => `${JSON.stringify(key)}:${encodeKeyValue$1(value[key], seen)}`);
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
        return `x:${encodeKeyValue$1(key, new Set())}`;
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
        if (!Array.isArray(value) && !isPlainRecord$2(value))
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
        if (!isPlainRecord$2(value) || value[SERIALIZED_ERROR_MARKER] !== true || typeof value.message !== 'string')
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
    function abortReason$1(signal) {
        return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
    }
    function sleep(delay, signal) {
        const wait = Number.isFinite(delay) ? Math.min(Math.max(0, delay), 2_147_483_647) : 0;
        if (wait <= 0)
            return signal.aborted ? Promise.reject(abortReason$1(signal)) : Promise.resolve();
        return new Promise((resolve, reject) => {
            const abort = () => {
                clearTimeout(timer);
                reject(abortReason$1(signal));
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
    function joinWaiter$1(waiters, promise, signal, onAllAborted) {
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
                reject(abortReason$1(signal));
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
                throw abortReason$1(options.signal);
            validateGcTime(options.gcTime);
            const normalized = normalizeKey(key);
            const record = this.record(key, options);
            record.loader = loader;
            // The caller's signal belongs to this call only; remembering it would
            // poison later focus/reconnect revalidation once it aborts.
            record.options = { ...options, signal: undefined };
            if (record.promise && record.waiters && record.controller) {
                const controller = record.controller;
                return joinWaiter$1(record.waiters, record.promise, options.signal, () => controller.abort());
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
            const joined = joinWaiter$1(waiters, shared, options.signal, () => controller.abort());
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
                            throw abortReason$1(controller.signal);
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
                rejectPromise?.(controller ? abortReason$1(controller.signal) : new DOMException('The operation was aborted', 'AbortError'));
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
                return Promise.reject(abortReason$1(options.signal));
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
                    reject(abortReason$1(signal)); };
                signal.addEventListener('abort', abort, { once: true });
                result.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
            });
        }
        async runMutation(variables, options) {
            if (options.signal?.aborted)
                throw abortReason$1(options.signal);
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
                            throw abortReason$1(controller.signal);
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
                    rejectPromise?.(abortReason$1(controller.signal));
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

    function createForm(initialValues, validator) {
        let initial = { ...initialValues };
        const listeners = new Set();
        const state = {
            values: { ...initialValues },
            errors: {},
            touched: {},
            submitting: false,
            valid: true,
        };
        const notify = () => {
            for (const listener of listeners)
                listener(state);
        };
        const validate = async () => {
            const errors = validator ? await validator(state.values) : {};
            state.errors = errors;
            state.valid = Object.keys(errors).length === 0;
            notify();
            return state.valid;
        };
        return {
            state,
            setField(field, value) {
                state.values = { ...state.values, [field]: value };
                notify();
            },
            touch(field) {
                state.touched = { ...state.touched, [field]: true };
                notify();
            },
            validate,
            async submit(handler) {
                if (!(await validate()))
                    return false;
                state.submitting = true;
                notify();
                try {
                    await handler(state.values);
                    return true;
                }
                finally {
                    state.submitting = false;
                    notify();
                }
            },
            reset(values = initial) {
                initial = { ...values };
                state.values = { ...values };
                state.errors = {};
                state.touched = {};
                state.submitting = false;
                state.valid = true;
                notify();
            },
            subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
        };
    }

    // Server-Side Rendering (SSR) Support Module
    let streamingBoundaryId = 0;
    function createStreamingBoundary(content, fallback, options = {}) {
        const id = options.id ?? `okjs-boundary-${++streamingBoundaryId}`;
        return { __onekitStreamingBoundary: true, id, fallback, content };
    }
    function isStreamingBoundary(value) {
        return Boolean(value && typeof value === 'object' && value.__onekitStreamingBoundary === true);
    }
    function isThenable(value) {
        return Boolean(value && (typeof value === 'object' || typeof value === 'function')
            && typeof value.then === 'function');
    }
    /**
     * Clone a request context so renders never share mutable arrays/meta with the
     * caller, a previous render, or a concurrent request using the same object.
     */
    function cloneSSRContext(context = {}) {
        return {
            head: context.head ? [...context.head] : undefined,
            body: context.body ? [...context.body] : undefined,
            styles: context.styles ? [...context.styles] : undefined,
            scripts: context.scripts ? [...context.scripts] : undefined,
            meta: context.meta ? { ...context.meta } : undefined,
        };
    }
    function createRenderState(context = {}) {
        return {
            context: cloneSSRContext(context),
            headInjected: false,
            bodyInjected: false,
            boundaryIds: new Set(),
        };
    }
    /**
     * Claim a boundary id for one render. The first boundary to use an id keeps
     * it verbatim; later duplicates in the same render get a numeric suffix
     * (`id-2`, `id-3`, ... skipping ids already taken, including explicit ones),
     * so a payload can never resume the wrong placeholder when duplicate-id
     * boundaries settle out of order. Ids are only deduped within a render:
     * separate renders/documents may reuse the same id.
     */
    function claimStreamingBoundaryId(state, requestedId) {
        if (!state.boundaryIds.has(requestedId)) {
            state.boundaryIds.add(requestedId);
            return requestedId;
        }
        let suffix = 2;
        while (state.boundaryIds.has(`${requestedId}-${suffix}`))
            suffix += 1;
        const id = `${requestedId}-${suffix}`;
        state.boundaryIds.add(id);
        return id;
    }
    function contextHeadHtml(state) {
        if (state.headInjected)
            return '';
        state.headInjected = true;
        const { context } = state;
        let content = '';
        if (context.head?.length)
            content += context.head.join('\n');
        if (context.meta) {
            for (const [name, value] of Object.entries(context.meta)) {
                content += `<meta name="${escapeHtml$1(name)}" content="${escapeHtml$1(value)}">\n`;
            }
        }
        if (context.styles?.length) {
            content += context.styles.map(css => `<style>${escapeRawText(css, 'style')}</style>`).join('\n');
        }
        return content;
    }
    function contextBodyHtml(state) {
        if (state.bodyInjected)
            return '';
        state.bodyInjected = true;
        const { context } = state;
        let content = '';
        if (context.body?.length)
            content += context.body.join('\n');
        if (context.scripts?.length)
            content += context.scripts.join('\n');
        return content;
    }
    function contextNeedsHead(state) {
        const { context } = state;
        return Boolean(context.head?.length || context.styles?.length
            || (context.meta && Object.keys(context.meta).length > 0));
    }
    function contextNeedsBody(state) {
        const { context } = state;
        return Boolean(context.body?.length || context.scripts?.length);
    }
    // Server-side rendering function
    function renderToString(vnode, context = {}) {
        const state = createRenderState(context);
        const html = renderVNode(vnode, state);
        return { html, context: state.context };
    }
    function renderChildren(node, state) {
        if (isSelfClosingTag(String(node.tag)))
            return '';
        const rawTextTag = node.tag === 'script' || node.tag === 'style' ? node.tag : null;
        return (node.children ?? []).map(child => {
            if (rawTextTag && typeof child === 'string')
                return escapeRawText(child, rawTextTag);
            return renderVNode(child, state);
        }).join('');
    }
    // Render HTML document structure. Duplicate head/body children are merged
    // (children in source order) instead of overwriting each other, loose
    // children land in the body, and head/body are synthesized when context
    // content needs a home.
    function renderHtmlTag(node, state) {
        const attrs = renderAttributes(node.props);
        const headChildren = [];
        const bodyChildren = [];
        let headProps = {};
        let bodyProps = {};
        let sawHead = false;
        let sawBody = false;
        for (const child of node.children ?? []) {
            if (typeof child !== 'string' && child.tag === 'head') {
                if (!sawHead) {
                    headProps = child.props;
                    sawHead = true;
                }
                headChildren.push(...(child.children ?? []));
            }
            else if (typeof child !== 'string' && child.tag === 'body') {
                if (!sawBody) {
                    bodyProps = child.props;
                    sawBody = true;
                }
                bodyChildren.push(...(child.children ?? []));
            }
            else {
                bodyChildren.push(child);
            }
        }
        const headContent = sawHead || contextNeedsHead(state)
            ? renderHeadTag({ props: headProps, children: headChildren }, state)
            : '';
        const bodyContent = sawBody || bodyChildren.length > 0 || contextNeedsBody(state)
            ? renderBodyTag({ props: bodyProps, children: bodyChildren }, state)
            : '';
        return `<!DOCTYPE html>\n<html${attrs}>\n${headContent}\n${bodyContent}\n</html>`;
    }
    function renderVNode(node, state) {
        if (typeof node === 'string')
            return escapeHtml$1(node);
        if (node == null || typeof node === 'boolean')
            return '';
        if (typeof node === 'number')
            return escapeHtml$1(String(node));
        if (Array.isArray(node))
            return node.map(child => renderVNode(child, state)).join('');
        if (isThenable(node)) {
            throw new Error('[OneKit SSR] Async components cannot be rendered with renderToString; use StreamingRenderer.renderToStream() instead');
        }
        const { tag, props } = node;
        if (tag === 'html')
            return renderHtmlTag(node, state);
        if (tag === 'head')
            return renderHeadTag(node, state);
        if (tag === 'body')
            return renderBodyTag(node, state);
        if (tag === 'fragment')
            return renderChildren(node, state);
        if (typeof tag === 'function') {
            const stateful = tag;
            if (stateful.__onekitStateful && stateful.__onekitName) {
                const rendered = renderStatefulComponentToString(stateful.__onekitName, props);
                if (!rendered)
                    throw new Error(`[OneKit SSR] Stateful component "${stateful.__onekitName}" is not registered`);
                return rendered.kind === 'html' ? rendered.html : renderVNode(rendered.vnode, state);
            }
            const componentResult = tag(props);
            if (isThenable(componentResult)) {
                throw new Error('[OneKit SSR] Async components cannot be rendered with renderToString; use StreamingRenderer.renderToStream() instead');
            }
            if (componentResult && typeof componentResult === 'object' && 'element' in componentResult && 'update' in componentResult) {
                throw new Error('[OneKit SSR] Component factory returned an instance; use component() so SSR can render it without a DOM');
            }
            return renderVNode(componentResult, state);
        }
        if (!isSafeTagName(tag))
            return renderChildren(node, state);
        const attrs = renderAttributes(props);
        if (isSelfClosingTag(tag))
            return `<${tag}${attrs}>`;
        return `<${tag}${attrs}>${renderChildren(node, state)}</${tag}>`;
    }
    function renderHeadTag(node, state) {
        const attrs = renderAttributes(node.props);
        const content = (node.children ?? []).map(child => renderVNode(child, state)).join('')
            + contextHeadHtml(state);
        return `<head${attrs}>${content}</head>`;
    }
    function renderBodyTag(node, state) {
        const attrs = renderAttributes(node.props);
        const content = (node.children ?? []).map(child => renderVNode(child, state)).join('')
            + contextBodyHtml(state);
        return `<body${attrs}>${content}</body>`;
    }
    const SAFE_ATTR_NAME = /^[A-Za-z][A-Za-z0-9_.:-]*$/;
    function isSafeTagName(tag) {
        return typeof tag === 'string' && /^[A-Za-z][A-Za-z0-9-]*$/.test(tag);
    }
    const booleanAttributes = new Set([
        'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls',
        'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert',
        'ismap', 'itemscope', 'loop', 'multiple', 'muted', 'nomodule',
        'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed',
        'selected',
    ]);
    const urlAttributes = new Set(['href', 'src', 'action', 'formaction', 'poster']);
    /** React-style prop names whose HTML attribute name differs beyond lowercasing. */
    const attributeNameMap = {
        className: 'class',
        htmlFor: 'for',
        tabIndex: 'tabindex',
        readOnly: 'readonly',
        maxLength: 'maxlength',
        minLength: 'minlength',
        colSpan: 'colspan',
        rowSpan: 'rowspan',
        crossOrigin: 'crossorigin',
        dateTime: 'datetime',
        formAction: 'formaction',
        encType: 'enctype',
        hrefLang: 'hreflang',
        srcSet: 'srcset',
        useMap: 'usemap',
        accessKey: 'accesskey',
        autoComplete: 'autocomplete',
        autoFocus: 'autofocus',
        autoPlay: 'autoplay',
        playsInline: 'playsinline',
        noValidate: 'novalidate',
        formNoValidate: 'formnovalidate',
        acceptCharset: 'accept-charset',
        httpEquiv: 'http-equiv',
    };
    /** SVG attributes whose canonical spelling is camelCase and must not be lowercased. */
    const svgAttributeNames = new Set([
        'attributeName', 'attributeType', 'baseFrequency', 'baseProfile', 'calcMode',
        'clipPathUnits', 'diffuseConstant', 'externalResourcesRequired', 'filterUnits',
        'glyphRef', 'gradientTransform', 'gradientUnits', 'kernelMatrix',
        'kernelUnitLength', 'keyPoints', 'keySplines', 'keyTimes', 'lengthAdjust',
        'limitingConeAngle', 'markerHeight', 'markerUnits', 'markerWidth',
        'maskContentUnits', 'maskUnits', 'numOctaves', 'pathLength',
        'patternContentUnits', 'patternTransform', 'patternUnits',
        'pointsAtX', 'pointsAtY', 'pointsAtZ', 'preserveAlpha', 'preserveAspectRatio',
        'primitiveUnits', 'refX', 'refY', 'repeatCount', 'repeatDur',
        'requiredExtensions', 'requiredFeatures', 'specularConstant',
        'specularExponent', 'spreadMethod', 'startOffset', 'stdDeviation',
        'stitchTiles', 'surfaceScale', 'systemLanguage', 'tableValues',
        'targetX', 'targetY', 'textLength', 'viewBox', 'viewTarget',
        'xChannelSelector', 'yChannelSelector', 'zoomAndPan',
    ]);
    function attributeNameFor(key) {
        if (attributeNameMap[key])
            return attributeNameMap[key];
        if (svgAttributeNames.has(key))
            return key;
        return key.toLowerCase();
    }
    function renderAttributes(props) {
        // Dedupe by resolved attribute name, last prop wins, mirroring client
        // rendering where a later setAttribute/removeAttribute overrides an
        // earlier alias: { class: 'a', className: 'b' } emits one class="b", and
        // a trailing null/false/unsafe/object value removes the attribute instead
        // of leaving the earlier alias behind. Updating an existing Map entry
        // keeps its original position, like setAttribute on a parsed element.
        const attrs = new Map();
        for (const [key, value] of Object.entries(props ?? {})) {
            if (key === 'key' || key === 'children' || key === 'ref')
                continue;
            if (/^on/i.test(key))
                continue;
            const attrName = attributeNameFor(key);
            if (!SAFE_ATTR_NAME.test(attrName))
                continue;
            if (value === null || value === undefined || value === false) {
                attrs.delete(attrName);
            }
            else if (key === 'style') {
                const declarations = styleDeclarations(value);
                if (declarations.length > 0) {
                    attrs.set(attrName, `style="${escapeHtml$1(declarations.map(([name, item]) => `${name}:${item}`).join(';'))}"`);
                }
                else {
                    attrs.delete(attrName);
                }
            }
            else if (urlAttributes.has(attrName) && !isSafeURL(String(value))) {
                attrs.delete(attrName);
            }
            else if (value === true) {
                // Boolean attributes serialize bare; other true props need "true" so
                // the parsed DOM matches client rendering and hydration expectations.
                attrs.set(attrName, booleanAttributes.has(attrName) ? attrName : `${attrName}="true"`);
            }
            else if (typeof value !== 'function' && typeof value !== 'object') {
                attrs.set(attrName, `${attrName}="${escapeHtml$1(String(value))}"`);
            }
            else {
                attrs.delete(attrName);
            }
        }
        return attrs.size > 0 ? ' ' + Array.from(attrs.values()).join(' ') : '';
    }
    function isSelfClosingTag(tag) {
        const selfClosingTags = new Set([
            'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
            'link', 'meta', 'param', 'source', 'track', 'wbr'
        ]);
        return selfClosingTags.has(tag.toLowerCase());
    }
    function escapeHtml$1(text) {
        const htmlEscapes = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        };
        return text.replace(/[&<>"']/g, char => htmlEscapes[char]);
    }
    /**
     * Raw-text elements (script/style) do not decode entities, so escaping would
     * corrupt their content (e.g. a CSS `>` selector). Only the closing-tag
     * sequence that would break out of the element is neutralized. Content of
     * these elements is code and must be developer-authored, never untrusted data.
     */
    function escapeRawText(text, tag) {
        return text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');
    }
    class HydrationMismatchError extends Error {
        mismatches;
        constructor(mismatches) {
            super(`Hydration mismatch detected (${mismatches.length} issue${mismatches.length === 1 ? '' : 's'}).`);
            this.name = 'HydrationMismatchError';
            this.mismatches = mismatches;
        }
    }
    function reportMismatch(state, mismatch) {
        const max = state.options.maxMismatches;
        if (max !== undefined && state.mismatches.length >= max) {
            state.truncated = true;
            return;
        }
        state.mismatches.push(mismatch);
    }
    function runCleanups(state) {
        while (state.cleanups.length > 0)
            state.cleanups.pop()?.();
    }
    /**
     * Expected attribute value mirroring SSR serialization: `null` means the
     * attribute must be absent (false/null, unsafe URL, object/function props),
     * `''` means a bare boolean attribute (any present value is equivalent).
     */
    function hydrationExpectedAttribute(key, value) {
        if (value == null || value === false)
            return null;
        const attributeName = attributeNameFor(key);
        if (key === 'style') {
            const declarations = styleDeclarations(value);
            return declarations.length > 0
                ? declarations.map(([name, item]) => `${name}:${item}`).join(';')
                : null;
        }
        if (typeof value === 'function' || typeof value === 'object')
            return null;
        if (urlAttributes.has(attributeName) && !isSafeURL(String(value)))
            return null;
        if (value === true)
            return booleanAttributes.has(attributeName) ? '' : 'true';
        return String(value);
    }
    function styleDeclarationsEqual(expected, actual) {
        if (actual === null)
            return false;
        const toMap = (style) => new Map(styleDeclarations(style).map(([name, item]) => [name, item.replace(/\s+/g, ' ')]));
        const expectedMap = toMap(expected);
        const actualMap = toMap(actual);
        if (expectedMap.size !== actualMap.size)
            return false;
        for (const [name, item] of expectedMap) {
            if (actualMap.get(name) !== item)
                return false;
        }
        return true;
    }
    // Reference-counted hydrated listeners: hydrating the same handler twice
    // must not let the first dispose() detach the second hydration's listener.
    const hydratedListeners = new WeakMap();
    function attachHydratedListener(element, event, listener, state) {
        let byEvent = hydratedListeners.get(element);
        if (!byEvent) {
            byEvent = new Map();
            hydratedListeners.set(element, byEvent);
        }
        let byListener = byEvent.get(event);
        if (!byListener) {
            byListener = new Map();
            byEvent.set(event, byListener);
        }
        const count = byListener.get(listener) ?? 0;
        byListener.set(listener, count + 1);
        if (count === 0)
            element.addEventListener(event, listener);
        // Let renderer patch cleanup see (and remove) hydrated listeners too.
        trackEventListener(element, event, listener);
        state.cleanups.push(() => {
            const remaining = (byListener.get(listener) ?? 1) - 1;
            if (remaining <= 0) {
                byListener.delete(listener);
                element.removeEventListener(event, listener);
                untrackEventListener(element, event, listener);
            }
            else {
                byListener.set(listener, remaining);
            }
        });
    }
    // Reference-counted hydrated refs, like hydrated listeners above: the same
    // ref attached by two live hydrations of an element must not be cleared
    // when only the first hydration is disposed. Counts are keyed by element
    // first so detached elements stay collectable.
    const hydratedRefs = new WeakMap();
    // Latest element each callback ref was invoked with, so disposing an older
    // hydration cannot null a callback that has since moved to another element.
    // A WeakRef keeps this from pinning detached elements.
    const hydratedCallbackRefElements = new WeakMap();
    function applyRef(element, ref, state) {
        if (typeof ref !== 'function' && !(ref && typeof ref === 'object'))
            return;
        let byRef = hydratedRefs.get(element);
        if (!byRef) {
            byRef = new Map();
            hydratedRefs.set(element, byRef);
        }
        byRef.set(ref, (byRef.get(ref) ?? 0) + 1);
        // Register cleanup before invoking the ref so a throwing callback (or a
        // frozen ref object) still unwinds the count via the hydration error path.
        state.cleanups.push(() => {
            const remaining = (byRef.get(ref) ?? 1) - 1;
            if (remaining > 0) {
                byRef.set(ref, remaining);
                return;
            }
            byRef.delete(ref);
            if (typeof ref === 'function') {
                if (hydratedCallbackRefElements.get(ref)?.deref() === element) {
                    hydratedCallbackRefElements.delete(ref);
                    ref(null);
                }
            }
            else if (ref.current === element) {
                // Only clear a ref that still points at this element; a ref the app
                // has since moved elsewhere is not this hydration's to clear.
                ref.current = null;
            }
        });
        if (typeof ref === 'function') {
            hydratedCallbackRefElements.set(ref, new WeakRef(element));
            ref(element);
        }
        else {
            ref.current = element;
        }
    }
    function isStatefulVNode(vnode) {
        const tag = vnode.tag;
        return typeof vnode.tag === 'function' && tag.__onekitStateful === true && Boolean(tag.__onekitName);
    }
    /**
     * Flatten fragments, arrays, and function components into the leaf sequence
     * the server DOM actually contains. Adjacent text merges into one DOM text
     * node and empty text produces no node, matching HTML parsing.
     */
    function flattenChildren(children, inheritedKey, inheritedRefs = []) {
        const flat = [];
        const pushText = (text, key) => {
            if (text === '')
                return;
            const previous = flat[flat.length - 1];
            if (previous?.kind === 'text')
                previous.text += text;
            else
                flat.push({ kind: 'text', text, key });
        };
        for (const child of children) {
            if (typeof child === 'string') {
                pushText(child, inheritedKey);
                continue;
            }
            if (child == null || typeof child === 'boolean')
                continue;
            if (typeof child === 'number') {
                pushText(String(child), inheritedKey);
                continue;
            }
            if (Array.isArray(child)) {
                flat.push(...flattenChildren(child, inheritedKey, inheritedRefs));
                continue;
            }
            const key = child.key ?? inheritedKey;
            if (child.tag === 'fragment') {
                flat.push(...flattenChildren(child.children ?? [], key, inheritedRefs));
                continue;
            }
            if (isStatefulVNode(child)) {
                flat.push({ kind: 'stateful', vnode: child, key, refs: [...inheritedRefs, child.props.ref] });
                continue;
            }
            if (typeof child.tag === 'function') {
                const resolved = child.tag(child.props);
                flat.push(...flattenChildren([resolved], key, [...inheritedRefs, child.props.ref]));
                continue;
            }
            flat.push({ kind: 'element', vnode: child, key, refs: inheritedRefs });
        }
        // Re-merge text that became adjacent through fragment/component flattening.
        const merged = [];
        for (const item of flat) {
            const previous = merged[merged.length - 1];
            if (item.kind === 'text' && previous?.kind === 'text')
                previous.text += item.text;
            else
                merged.push(item);
        }
        return merged;
    }
    function bindStateful(element, vnode, refs, state) {
        const factory = vnode.tag;
        const instance = factory.__onekitName ? create(factory.__onekitName, vnode.props) : null;
        if (!instance)
            return false;
        bindHydratedComponent(instance, element);
        const metadata = element;
        metadata._componentVNode = vnode;
        metadata._componentInstance = instance;
        metadata._vnode = vnode;
        state.cleanups.push(() => {
            delete metadata._componentVNode;
            delete metadata._componentInstance;
            delete metadata._vnode;
            unbindHydratedComponent(instance);
        });
        for (const ref of refs)
            applyRef(element, ref, state);
        return true;
    }
    function walkElement(element, vnode, path, key, refs, state) {
        if (element.tagName.toLowerCase() !== String(vnode.tag).toLowerCase()) {
            reportMismatch(state, {
                path, kind: 'tag', expected: String(vnode.tag),
                actual: element.tagName.toLowerCase(), key,
            });
        }
        // Aliased props ({ class, className }) resolve to one attribute and the
        // last one wins, matching SSR emission; checking both would report the
        // losing alias as a false mismatch against our own server markup.
        const declaredProps = new Map();
        for (const [prop, value] of Object.entries(vnode.props ?? {})) {
            if (prop === 'key' || prop === 'children' || prop === 'ref' || /^on/i.test(prop))
                continue;
            declaredProps.set(attributeNameFor(prop), { prop, value });
        }
        const declaredAttributes = new Set(declaredProps.keys());
        for (const [attributeName, { prop, value }] of declaredProps) {
            const expected = hydrationExpectedAttribute(prop, value);
            const actual = element.getAttribute(attributeName);
            const matches = prop === 'style' && expected !== null
                ? styleDeclarationsEqual(expected, actual)
                : expected === ''
                    ? actual !== null
                    : expected === actual;
            if (!matches) {
                reportMismatch(state, {
                    path: `${path}[${attributeName}]`, kind: 'attribute',
                    expected: expected ?? 'missing', actual: actual ?? 'missing', key,
                });
            }
        }
        if (state.options.reportUnexpectedAttributes) {
            for (const attribute of Array.from(element.attributes)) {
                if (!declaredAttributes.has(attribute.name)) {
                    reportMismatch(state, {
                        path: `${path}[${attribute.name}]`, kind: 'attribute',
                        expected: 'missing', actual: attribute.value, key,
                    });
                }
            }
        }
        applyRef(element, vnode.props?.ref, state);
        for (const ref of refs)
            applyRef(element, ref, state);
        for (const [prop, value] of Object.entries(vnode.props ?? {})) {
            if (/^on/i.test(prop) && typeof value === 'function') {
                const eventName = prop.slice(2).toLowerCase();
                if (eventName)
                    attachHydratedListener(element, eventName, value, state);
            }
        }
        const metadata = element;
        metadata._vnode = vnode;
        state.cleanups.push(() => {
            if (metadata._vnode === vnode)
                delete metadata._vnode;
        });
        // Void elements have no server children to hydrate.
        if (isSelfClosingTag(String(vnode.tag)))
            return;
        walkChildren(element, vnode.children ?? [], path, state, String(vnode.tag), undefined, key);
    }
    function walkChildren(parent, children, path, state, parentTag, preFlattened, inheritedKey) {
        const flat = preFlattened ?? flattenChildren(children, inheritedKey);
        // Comment nodes carry no rendered output (server frameworks commonly emit
        // them as text separators/markers), so they must not shift the child
        // indexing. Removing one can leave adjacent text nodes where the VNode
        // tree has a single merged text child, so merge those runs back together.
        const domChildren = [];
        for (const node of Array.from(parent.childNodes)) {
            if (node.nodeType === Node.COMMENT_NODE)
                continue;
            const previous = domChildren[domChildren.length - 1];
            if (node.nodeType === Node.TEXT_NODE && previous?.node.nodeType === Node.TEXT_NODE) {
                previous.text += node.textContent ?? '';
            }
            else {
                domChildren.push({ node, text: node.textContent ?? '' });
            }
        }
        flat.forEach((child, index) => {
            const childPath = `${path}.${index}`;
            const domEntry = domChildren[index];
            const domChild = domEntry?.node;
            if (!domChild) {
                reportMismatch(state, {
                    path: childPath, kind: 'missing',
                    expected: child.kind === 'text' ? child.text : String(child.vnode.tag),
                    actual: 'missing', key: child.key,
                });
                return;
            }
            if (child.kind === 'text') {
                const expected = parentTag === 'script' || parentTag === 'style'
                    ? escapeRawText(child.text, parentTag)
                    : child.text;
                if (domChild.nodeType !== Node.TEXT_NODE || domEntry.text !== expected) {
                    reportMismatch(state, {
                        path: childPath, kind: 'text', expected,
                        actual: domChild.nodeType === Node.TEXT_NODE
                            ? domEntry.text
                            : domChild.nodeName.toLowerCase(),
                        key: child.key,
                    });
                }
                return;
            }
            if (domChild.nodeType !== Node.ELEMENT_NODE) {
                reportMismatch(state, {
                    path: childPath, kind: 'tag', expected: String(child.vnode.tag),
                    actual: '#text', key: child.key,
                });
                return;
            }
            if (child.kind === 'stateful') {
                if (!bindStateful(domChild, child.vnode, child.refs, state)) {
                    // Unregistered stateful factory: resolve it like a plain component.
                    const resolved = child.vnode.tag(child.vnode.props);
                    walkElement(domChild, resolved, childPath, child.key, child.refs, state);
                }
                return;
            }
            walkElement(domChild, child.vnode, childPath, child.key, child.refs, state);
        });
        for (let index = flat.length; index < domChildren.length; index += 1) {
            reportMismatch(state, {
                path: `${path}.${index}`, kind: 'unexpected', expected: 'none',
                actual: domChildren[index].text || domChildren[index].node.nodeName.toLowerCase(),
            });
        }
    }
    // Hydration attaches client behavior without rewriting server-rendered DOM.
    // It reports parity problems so applications can fail loudly in development.
    // A fragment (or component resolving to one) hydrates the root element's
    // children; any other root VNode hydrates the root element itself.
    function hydrate(rootElement, vnode, options = {}) {
        if (options.maxMismatches !== undefined
            && (!Number.isInteger(options.maxMismatches) || options.maxMismatches < 0)) {
            throw new RangeError('maxMismatches must be a non-negative integer');
        }
        const state = { mismatches: [], cleanups: [], options, truncated: false };
        try {
            if (vnode.tag === 'fragment') {
                walkChildren(rootElement, vnode.children ?? [], 'root', state);
            }
            else if (isStatefulVNode(vnode)) {
                if (!bindStateful(rootElement, vnode, [vnode.props?.ref], state)) {
                    const resolved = vnode.tag(vnode.props);
                    walkElement(rootElement, resolved, 'root', vnode.key, [], state);
                }
            }
            else if (typeof vnode.tag === 'function') {
                const flat = flattenChildren([vnode]);
                if (flat.length === 1 && flat[0].kind === 'element') {
                    walkElement(rootElement, flat[0].vnode, 'root', flat[0].key, flat[0].refs, state);
                }
                else if (flat.length === 1 && flat[0].kind === 'stateful') {
                    if (!bindStateful(rootElement, flat[0].vnode, flat[0].refs, state)) {
                        const resolved = flat[0].vnode.tag(flat[0].vnode.props);
                        walkElement(rootElement, resolved, 'root', flat[0].key, flat[0].refs, state);
                    }
                }
                else {
                    // Component resolved to a fragment/text/multiple roots: the root
                    // element is the container those nodes were rendered into.
                    walkChildren(rootElement, [vnode], 'root', state, undefined, flat);
                }
            }
            else {
                walkElement(rootElement, vnode, 'root', vnode.key, [], state);
            }
            for (const mismatch of state.mismatches)
                options.onMismatch?.(mismatch);
        }
        catch (error) {
            // A failed walk (component/ref/callback threw) must not leak the
            // listeners and refs attached before the failure.
            runCleanups(state);
            throw error;
        }
        if (options.throwOnMismatch && (state.mismatches.length > 0 || state.truncated)) {
            runCleanups(state);
            throw new HydrationMismatchError(state.mismatches);
        }
        return {
            mismatches: state.mismatches,
            hasMismatch: state.mismatches.length > 0 || state.truncated,
            firstMismatch: state.mismatches[0],
            truncated: state.truncated,
            dispose: () => runCleanups(state),
        };
    }
    // Streaming SSR utilities
    function escapeStreamingScriptData(value) {
        return value
            .replace(/</g, '\\u003c')
            .replace(/>/g, '\\u003e')
            .replace(/&/g, '\\u0026')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029');
    }
    function createStreamingPayloadChunk(type, id, payload) {
        return `<script type="${type}" data-onekit-payload="${escapeHtml$1(id)}">${escapeStreamingScriptData(payload)}</script>`;
    }
    function createSSRAbortError() {
        const error = new Error('SSR stream aborted');
        error.name = 'AbortError';
        return error;
    }
    function createBoundedBoundaryScheduler(scheduler, maxConcurrentBoundaries) {
        const limit = maxConcurrentBoundaries ?? Infinity;
        if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) {
            throw new RangeError('maxConcurrentBoundaries must be a positive integer');
        }
        if (!scheduler && limit === Infinity)
            return undefined;
        const queue = [];
        let active = 0;
        const runNext = () => {
            while (active < limit && queue.length) {
                const item = queue.shift();
                active += 1;
                Promise.resolve()
                    .then(() => (scheduler ? scheduler(item.task, item.boundary) : item.task()))
                    .then(item.resolve, item.reject)
                    .finally(() => {
                    active -= 1;
                    runNext();
                });
            }
        };
        return (task, boundary) => new Promise((resolve, reject) => {
            queue.push({ task, boundary, resolve, reject });
            runNext();
        });
    }
    class StreamingRenderer {
        context;
        constructor(context = {}) {
            // Clone so later caller mutation cannot leak into in-flight requests.
            this.context = cloneSSRContext(context);
        }
        async renderToStream(vnode, options = {}) {
            const { readable, writable } = new TransformStream();
            const writer = writable.getWriter();
            const scheduleBoundary = createBoundedBoundaryScheduler(options.scheduleBoundary, options.maxConcurrentBoundaries);
            // Fresh cloned state per render: concurrent streams on one renderer and
            // sequential requests never share head/body injection or context arrays.
            const state = createRenderState(this.context);
            let terminated = false;
            let errorReported = false;
            const reportError = (error) => {
                if (errorReported)
                    return;
                errorReported = true;
                options.onError?.(error);
            };
            const abortStream = async (error) => {
                if (terminated)
                    return;
                terminated = true;
                // Report before aborting the writer, including for a signal abort
                // that lands while a boundary is still pending: renderAsync may not
                // settle until that boundary does, but onError must fire once, now.
                reportError(error);
                try {
                    await writer.abort(error);
                }
                catch {
                    // A consumer may cancel the readable side first; preserve the original error.
                }
            };
            const onAbort = () => { void abortStream(createSSRAbortError()); };
            if (options.signal) {
                if (options.signal.aborted)
                    onAbort();
                else
                    options.signal.addEventListener('abort', onAbort, { once: true });
            }
            this.renderAsync(vnode, writer, options.signal, abortStream, () => { terminated = true; }, reportError, scheduleBoundary, options, state)
                .catch(error => {
                reportError(error);
                if (!(error instanceof Error && error.name === 'AbortError'))
                    console.error('SSR streaming error:', error);
                return abortStream(error);
            })
                .finally(() => options.signal?.removeEventListener('abort', onAbort));
            return readable;
        }
        async renderAsync(vnode, writer, signal, abortStream, markComplete, reportError, scheduleBoundary, payloadOptions, state) {
            try {
                if (signal?.aborted)
                    throw createSSRAbortError();
                // A doctype belongs to a full document only; fragments/elements are
                // streamed as embeddable markup without one.
                const root = isThenable(vnode) ? await vnode : vnode;
                if (root && typeof root === 'object' && !isStreamingBoundary(root) && root.tag === 'html') {
                    await writer.write('<!DOCTYPE html>\n');
                }
                const pendingBoundaries = [];
                await this.renderVNodeAsync(root, writer, signal, pendingBoundaries, scheduleBoundary, state);
                // Boundary content may itself contain boundaries that queue more work
                // while draining; keep draining until no new tasks appear.
                while (pendingBoundaries.length > 0) {
                    await Promise.all(pendingBoundaries.splice(0, pendingBoundaries.length));
                }
                if (payloadOptions.routeDataPayload !== undefined) {
                    await writer.write(createStreamingPayloadChunk('application/json', payloadOptions.routeDataId ?? 'onekit-route-data', payloadOptions.routeDataPayload));
                }
                if (payloadOptions.rscPayload !== undefined) {
                    await writer.write(createStreamingPayloadChunk('application/x-onekit-flight', payloadOptions.rscPayloadId ?? 'onekit-rsc-flight', payloadOptions.rscPayload));
                }
                await writer.close();
                markComplete();
            }
            catch (error) {
                reportError(error);
                await abortStream(error);
                throw error;
            }
        }
        async collectAsync(vnode, writer, signal, pendingBoundaries, scheduleBoundary, state) {
            let buffer = '';
            const collectingWriter = {
                write: async (chunk) => { buffer += chunk; },
            };
            await this.renderVNodeAsync(vnode, collectingWriter, signal, pendingBoundaries, scheduleBoundary, state, writer);
            return buffer;
        }
        async renderVNodeAsync(vnode, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter = writer) {
            if (signal?.aborted)
                throw createSSRAbortError();
            if (isStreamingBoundary(vnode)) {
                // Claim before collecting the fallback so this boundary keeps its id
                // ahead of any same-id boundary nested inside its own fallback.
                const boundaryId = claimStreamingBoundaryId(state, vnode.id);
                const fallback = await this.collectAsync(vnode.fallback, streamWriter, signal, pendingBoundaries, scheduleBoundary, state);
                await writer.write(`<div data-okjs-boundary="${escapeHtml$1(boundaryId)}">${fallback}</div>`);
                const task = async () => {
                    if (signal?.aborted)
                        throw createSSRAbortError();
                    const content = await this.collectAsync(vnode.content, streamWriter, signal, pendingBoundaries, scheduleBoundary, state);
                    await streamWriter.write(`<template data-okjs-boundary-content="${escapeHtml$1(boundaryId)}">${content}</template>`);
                };
                const schedule = scheduleBoundary ?? ((boundaryTask) => boundaryTask());
                // Schedulers see the id actually emitted for this render; the caller's
                // boundary object is passed through untouched when no suffix was needed.
                const scheduledBoundary = boundaryId === vnode.id ? vnode : { ...vnode, id: boundaryId };
                pendingBoundaries.push(Promise.resolve(schedule(task, scheduledBoundary)));
                return;
            }
            const resolved = await vnode;
            if (typeof resolved === 'string') {
                await writer.write(escapeHtml$1(resolved));
                return;
            }
            if (resolved == null || typeof resolved === 'boolean')
                return;
            if (Array.isArray(resolved)) {
                for (const child of resolved) {
                    await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                }
                return;
            }
            const { tag, props, children } = resolved;
            if (tag === 'html') {
                await this.renderHtmlAsync(resolved, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                return;
            }
            if (tag === 'head' || tag === 'body') {
                await writer.write(`<${tag}${renderAttributes(props)}>`);
                for (const child of children ?? []) {
                    await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                }
                await writer.write(tag === 'head' ? contextHeadHtml(state) : contextBodyHtml(state));
                await writer.write(`</${tag}>`);
                return;
            }
            if (tag === 'fragment' || (typeof tag !== 'function' && !isSafeTagName(tag))) {
                for (const child of children ?? []) {
                    await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                }
                return;
            }
            if (typeof tag === 'function') {
                const stateful = tag;
                if (stateful.__onekitStateful && stateful.__onekitName) {
                    const rendered = renderStatefulComponentToString(stateful.__onekitName, props);
                    if (!rendered)
                        throw new Error(`[OneKit SSR] Stateful component "${stateful.__onekitName}" is not registered`);
                    if (rendered.kind === 'html')
                        await writer.write(rendered.html);
                    else
                        await this.renderVNodeAsync(rendered.vnode, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                    return;
                }
                const componentResult = await tag(props);
                if (componentResult && typeof componentResult === 'object' && 'element' in componentResult && 'update' in componentResult) {
                    throw new Error('[OneKit SSR] Component factory returned an instance; use component() so SSR can render it without a DOM');
                }
                await this.renderVNodeAsync(componentResult, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                return;
            }
            const attrs = renderAttributes(props);
            await writer.write(`<${tag}${attrs}>`);
            if (isSelfClosingTag(tag))
                return;
            const rawTextTag = tag === 'script' || tag === 'style' ? tag : null;
            for (const child of children ?? []) {
                if (rawTextTag && typeof child === 'string') {
                    await writer.write(escapeRawText(child, rawTextTag));
                }
                else {
                    await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                }
            }
            await writer.write(`</${tag}>`);
        }
        /** Stream a full document: merged head, then progressively streamed body. */
        async renderHtmlAsync(node, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter) {
            const headChildren = [];
            const bodyChildren = [];
            let headProps = {};
            let bodyProps = {};
            let sawHead = false;
            let sawBody = false;
            for (const child of node.children ?? []) {
                if (typeof child !== 'string' && child.tag === 'head') {
                    if (!sawHead) {
                        headProps = child.props;
                        sawHead = true;
                    }
                    headChildren.push(...(child.children ?? []));
                }
                else if (typeof child !== 'string' && child.tag === 'body') {
                    if (!sawBody) {
                        bodyProps = child.props;
                        sawBody = true;
                    }
                    bodyChildren.push(...(child.children ?? []));
                }
                else {
                    bodyChildren.push(child);
                }
            }
            await writer.write(`<html${renderAttributes(node.props)}>`);
            if (sawHead || contextNeedsHead(state)) {
                await writer.write(`<head${renderAttributes(headProps)}>`);
                for (const child of headChildren) {
                    await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                }
                await writer.write(contextHeadHtml(state));
                await writer.write('</head>');
            }
            if (sawBody || bodyChildren.length > 0 || contextNeedsBody(state)) {
                await writer.write(`<body${renderAttributes(bodyProps)}>`);
                for (const child of bodyChildren) {
                    await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                }
                await writer.write(contextBodyHtml(state));
                await writer.write('</body>');
            }
            await writer.write('</html>');
        }
        getContext() {
            return cloneSSRContext(this.context);
        }
    }
    // SSR utilities and helpers
    function applyStreamingBoundary(root, boundaryId, html) {
        const placeholders = Array.from(root.querySelectorAll('[data-okjs-boundary]'));
        const placeholder = placeholders.find(item => item.getAttribute('data-okjs-boundary') === boundaryId);
        if (!placeholder)
            return false;
        const ownerDocument = placeholder.ownerDocument;
        const content = ownerDocument.createElement('template');
        content.innerHTML = html;
        placeholder.replaceWith(content.content.cloneNode(true));
        return true;
    }
    const pendingStreamingBoundaries = new WeakMap();
    function drainPendingStreamingBoundaries(root) {
        const pending = pendingStreamingBoundaries.get(root);
        if (!pending || pending.draining)
            return;
        pending.draining = true;
        try {
            let progress = true;
            while (progress) {
                progress = false;
                for (let index = 0; index < pending.payloads.length; index += 1) {
                    const payload = pending.payloads[index];
                    if (applyStreamingBoundary(root, payload.boundaryId, payload.html)) {
                        pending.payloads.splice(index, 1);
                        index -= 1;
                        progress = true;
                    }
                }
            }
        }
        finally {
            pending.draining = false;
            if (pending.payloads.length === 0)
                pendingStreamingBoundaries.delete(root);
        }
    }
    /**
     * Apply a resolved boundary payload emitted by `StreamingRenderer` to a
     * hydrated shell. Returns false when no matching placeholder exists (the
     * caller keeps ownership of `html`); a successful resume also retries any
     * chunk payloads retained for this root.
     */
    function resumeStreamingBoundary(root, boundaryId, html) {
        const applied = applyStreamingBoundary(root, boundaryId, html);
        if (applied)
            drainPendingStreamingBoundaries(root);
        return applied;
    }
    /** Extract inert payload script data from a streamed document without executing it. */
    function readStreamingPayloads(root, options = {}) {
        const scripts = Array.from(root.querySelectorAll('script[data-onekit-payload]'));
        const routeDataId = options.routeDataId ?? 'onekit-route-data';
        const rscPayloadId = options.rscPayloadId ?? 'onekit-rsc-flight';
        const find = (id) => scripts.find(script => script.getAttribute('data-onekit-payload') === id)?.textContent ?? null;
        return { routeDataPayload: find(routeDataId), rscPayload: find(rscPayloadId) };
    }
    /**
     * Parse a streamed boundary chunk and continue the matching client shell.
     * A chunk may carry several boundary templates (coalesced in transit); each
     * is applied in order. A payload whose placeholder is not in the DOM yet —
     * typically a nested boundary that settled before its outer boundary — is
     * retained for this root and retried after the next successful resume
     * instead of being lost. Returns true when at least one payload from this
     * chunk was applied during the call, false when the chunk carried no
     * payload or every payload had to be retained.
     */
    function resumeStreamingBoundaryChunk(root, chunk) {
        const ownerDocument = typeof Document !== 'undefined' && root instanceof Document
            ? root
            : root.ownerDocument;
        if (!ownerDocument)
            return false;
        const parser = ownerDocument.createElement('template');
        parser.innerHTML = chunk;
        const payloads = Array.from(parser.content.querySelectorAll('template[data-okjs-boundary-content]'));
        if (payloads.length === 0)
            return false;
        let applied = false;
        for (const payload of payloads) {
            const boundaryId = payload.getAttribute('data-okjs-boundary-content');
            if (!boundaryId)
                continue;
            const html = payload.innerHTML;
            if (applyStreamingBoundary(root, boundaryId, html)) {
                applied = true;
            }
            else {
                let pending = pendingStreamingBoundaries.get(root);
                if (!pending) {
                    pending = { payloads: [], draining: false };
                    pendingStreamingBoundaries.set(root, pending);
                }
                pending.payloads.push({ boundaryId, html });
            }
        }
        // Applying an outer payload inserts placeholders that retained inner
        // payloads (from this chunk or earlier ones) are waiting for.
        if (applied)
            drainPendingStreamingBoundaries(root);
        return applied;
    }
    function createSSRContext() {
        return {
            head: [],
            body: [],
            styles: [],
            scripts: [],
            meta: {}
        };
    }
    /** Append trusted, developer-authored markup to the document head. */
    function addToHead(context, content) {
        if (!context.head)
            context.head = [];
        context.head.push(content);
    }
    /** Append trusted, developer-authored markup to the end of the document body. */
    function addToBody(context, content) {
        if (!context.body)
            context.body = [];
        context.body.push(content);
    }
    /** Add CSS rendered in a head `<style>` element; closing-tag breakouts are neutralized. */
    function addStyle(context, css) {
        if (!context.styles)
            context.styles = [];
        context.styles.push(css);
    }
    function addScript(context, src, content) {
        if (!context.scripts)
            context.scripts = [];
        if (src) {
            if (!isSafeURL(src))
                return;
            context.scripts.push(`<script src="${escapeHtml$1(src)}"></script>`);
        }
        else if (content) {
            context.scripts.push(`<script>${escapeRawText(content, 'script')}</script>`);
        }
    }
    function setMeta(context, name, content) {
        if (!context.meta)
            context.meta = {};
        context.meta[name] = content;
    }
    // Preload utilities for performance. Unsafe URLs produce no markup.
    function preloadModule(href) {
        return isSafeURL(href) ? `<link rel="modulepreload" href="${escapeHtml$1(href)}">` : '';
    }
    function preloadStyle(href) {
        return isSafeURL(href) ? `<link rel="preload" href="${escapeHtml$1(href)}" as="style">` : '';
    }
    function preloadScript(href) {
        return isSafeURL(href) ? `<link rel="preload" href="${escapeHtml$1(href)}" as="script">` : '';
    }
    // SEO utilities
    function renderTitle(title) {
        return `<title>${escapeHtml$1(title)}</title>`;
    }
    const SAFE_META_NAME = /^[A-Za-z][A-Za-z0-9:_-]*$/;
    function renderMeta$1(name, content) {
        if (!SAFE_META_NAME.test(name))
            return '';
        return `<meta name="${escapeHtml$1(name)}" content="${escapeHtml$1(content)}">`;
    }
    function renderOpenGraph(property, content) {
        if (!SAFE_META_NAME.test(property))
            return '';
        return `<meta property="og:${escapeHtml$1(property)}" content="${escapeHtml$1(content)}">`;
    }
    // Development helpers
    function isServer() {
        return typeof window === 'undefined';
    }
    function isClient() {
        return typeof window !== 'undefined';
    }
    // Cache for rendered components. Bounded so a long-lived server process
    // cannot grow it without limit; keys must still be application-scoped
    // (never share a key across users/requests with different output).
    const ssrCache = new Map();
    const SSR_CACHE_MAX_ENTRIES = 500;
    /**
     * Cache the value `renderFn` produces under `key` for `ttl` milliseconds.
     * The declared return type is the contract: a hit returns the same `T`
     * (VNode or string) the first call returned, never a different shape such
     * as rendered HTML, so callers can treat both paths identically — e.g.
     * pass the result to `renderToString` or embed it in a tree. The cached
     * value is shared between hits, so treat it as immutable.
     */
    function withCache(key, renderFn, ttl = 300000 // 5 minutes
    ) {
        const cached = ssrCache.get(key);
        if (cached && Date.now() - cached.timestamp < ttl) {
            // Refresh recency for eviction order.
            ssrCache.delete(key);
            ssrCache.set(key, cached);
            return cached.value;
        }
        const result = renderFn();
        // Render once on a miss so an unrenderable tree (e.g. an async component)
        // fails fast here instead of being cached and failing on every later use.
        renderToString(result);
        ssrCache.delete(key);
        ssrCache.set(key, { value: result, timestamp: Date.now() });
        while (ssrCache.size > SSR_CACHE_MAX_ENTRIES) {
            const oldest = ssrCache.keys().next().value;
            if (oldest === undefined)
                break;
            ssrCache.delete(oldest);
        }
        return result;
    }

    class RouteDataTransportError extends Error {
        code;
        constructor(code, message) {
            super(message);
            this.name = 'RouteDataTransportError';
            this.code = code;
        }
    }
    const DEFAULT_MAX_BYTES$1 = 512 * 1024;
    const DEFAULT_MAX_DEPTH$1 = 20;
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
    function sanitize$1(value, path, options, seen, depth, skipHooks = false) {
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
                return sanitize$1(plain, path, options, seen, depth, true);
            }
            finally {
                seen.delete(value);
            }
        }
        if (depth >= (options.maxDepth ?? DEFAULT_MAX_DEPTH$1))
            throw new RouteDataTransportError('too-deep', `Value at ${path} exceeds the nesting limit`);
        if (seen.has(value))
            throw new RouteDataTransportError('unsupported-value', `Cyclic value at ${path} is not JSON-safe`);
        seen.add(value);
        try {
            if (Array.isArray(value)) {
                return value.map((item, index) => sanitize$1(item, `${path}[${index}]`, options, seen, depth + 1) ?? null);
            }
            if (!isRecord(value))
                throw new RouteDataTransportError('unsupported-value', `Class instance at ${path} is not JSON-safe`);
            const output = Object.create(null);
            for (const [key, item] of Object.entries(value)) {
                const sanitized = sanitize$1(item, `${path}.${key}`, options, seen, depth + 1);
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
        if (byteLength(serialized) > (options.maxBytes ?? DEFAULT_MAX_BYTES$1)) {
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
        const sanitizedSnapshot = sanitize$1(snapshot, '$.snapshot', options, new Set(), 0);
        const sanitizedQuery = query === undefined ? undefined : sanitize$1(query, '$.query', options, new Set(), 0);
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
        if (typeof input !== 'string' || byteLength(input) > (options.maxBytes ?? DEFAULT_MAX_BYTES$1))
            return null;
        let parsed;
        try {
            parsed = JSON.parse(input);
        }
        catch {
            return null;
        }
        try {
            parsed = sanitize$1(parsed, '$', { ...options, exclude: undefined, redact: undefined }, new Set(), 0);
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

    function abortError$1(signal) {
        if (signal.reason !== undefined)
            return signal.reason;
        if (typeof DOMException === 'function')
            return new DOMException('The prerender operation was aborted', 'AbortError');
        return new Error('The prerender operation was aborted');
    }
    function normalizePath$1(path) {
        if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
            throw new TypeError(`Prerender paths must be absolute URL paths: ${String(path)}`);
        }
        const pathname = path.split(/[?#]/, 1)[0] || '/';
        if (pathname.split('/').some(segment => segment === '..' || segment === '.')) {
            throw new TypeError(`Prerender paths cannot contain traversal segments: ${path}`);
        }
        return path;
    }
    function isRenderResult$1(value) {
        return Boolean(value && typeof value === 'object' && 'html' in value && typeof value.html === 'string' && 'context' in value);
    }
    function normalizeRenderValue$1(value) {
        if (typeof value === 'string')
            return renderToString(value);
        if (isRenderResult$1(value))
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
            const paths = [...new Set(sourcePaths.map(normalizePath$1))].sort((left, right) => left.localeCompare(right));
            const pages = [];
            for (const path of paths) {
                if (controller.signal.aborted)
                    throw abortError$1(controller.signal);
                const rendered = await options.render({ path, signal: controller.signal, manifest: options.manifest });
                if (controller.signal.aborted)
                    throw abortError$1(controller.signal);
                const result = normalizeRenderValue$1(rendered);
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
        const pathname = normalizePath$1(path).split(/[?#]/, 1)[0] || '/';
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

    class ISRLockUnavailableError extends Error {
        constructor(path) {
            super(`ISR regeneration lock is unavailable for ${path}`);
            this.name = 'ISRLockUnavailableError';
        }
    }
    function normalizePath(path) {
        if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
            throw new TypeError(`ISR paths must be absolute URL paths: ${String(path)}`);
        }
        const pathname = path.split(/[?#]/, 1)[0] || '/';
        if (pathname.split('/').some(segment => segment === '.' || segment === '..')) {
            throw new TypeError(`ISR paths cannot contain traversal segments: ${path}`);
        }
        return path;
    }
    function cacheKey(prefix, path) {
        return `${prefix}${encodeURIComponent(path)}`;
    }
    function defaultDeserialize(value) {
        try {
            const parsed = JSON.parse(value);
            if (!parsed || typeof parsed !== 'object')
                return undefined;
            const candidate = parsed;
            if (typeof candidate.path !== 'string' || typeof candidate.html !== 'string'
                || typeof candidate.generatedAt !== 'number' || !Number.isFinite(candidate.generatedAt)
                || typeof candidate.revalidate !== 'number' || !Number.isFinite(candidate.revalidate)
                || !Array.isArray(candidate.tags) || !candidate.tags.every(tag => typeof tag === 'string'))
                return undefined;
            normalizePath(candidate.path);
            return {
                path: candidate.path,
                html: candidate.html,
                context: candidate.context ?? {},
                generatedAt: candidate.generatedAt,
                revalidate: candidate.revalidate,
                tags: [...candidate.tags],
            };
        }
        catch {
            return undefined;
        }
    }
    /** Adapt an edge KV/Redis-like string store to ISR without choosing a vendor or storage lifetime. */
    function createSerializedISRCache(storage, options = {}) {
        const prefix = options.prefix ?? 'onekit:isr:';
        const serialize = options.serialize ?? ((entry) => JSON.stringify(entry));
        const deserialize = options.deserialize ?? defaultDeserialize;
        return {
            async get(path) {
                const value = await storage.get(cacheKey(prefix, normalizePath(path)));
                return value === undefined ? undefined : await deserialize(value);
            },
            async set(path, entry) {
                await storage.put(cacheKey(prefix, normalizePath(path)), await serialize(entry));
            },
            async delete(path) {
                await storage.delete?.(cacheKey(prefix, normalizePath(path)));
            },
            async clear() {
                if (!storage.list || !storage.delete)
                    return;
                const keys = await storage.list(prefix);
                await Promise.all(keys.map(key => storage.delete(key)));
            },
            ...(storage.list ? {
                async entries() {
                    const keys = await storage.list(prefix);
                    const values = await Promise.all(keys.map(key => storage.get(key)));
                    const entries = [];
                    for (const value of values) {
                        if (value === undefined)
                            continue;
                        const entry = await deserialize(value);
                        if (entry)
                            entries.push(entry);
                    }
                    return entries;
                },
            } : {}),
        };
    }
    function abortError(signal) {
        if (signal.reason !== undefined)
            return signal.reason;
        if (typeof DOMException === 'function')
            return new DOMException('The ISR operation was aborted', 'AbortError');
        return new Error('The ISR operation was aborted');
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
    function boundedRevalidate(value) {
        if (value === undefined)
            return 0;
        if (!Number.isFinite(value) || value < 0)
            throw new RangeError(`ISR revalidate must be a finite non-negative number: ${value}`);
        return value;
    }
    function resolveTags(tags, path) {
        const values = typeof tags === 'function' ? tags(path) : tags ?? [];
        return [...new Set(values.filter(tag => typeof tag === 'string' && tag.length > 0))];
    }
    function createMemoryISRCache() {
        const entries = new Map();
        return {
            get: path => entries.get(path),
            set: (path, entry) => { entries.set(path, entry); },
            delete: path => { entries.delete(path); },
            clear: () => { entries.clear(); },
            entries: () => [...entries.values()],
        };
    }
    /**
     * Adapter-neutral stale-while-revalidate page renderer.
     * The cache stores complete rendered pages; applications own persistence and distribution.
     */
    class ISRRenderer {
        options;
        inFlight = new Map();
        knownPaths = new Set();
        constructor(options) {
            this.options = options;
        }
        async get(path) {
            const entry = await this.options.cache.get(path);
            if (entry)
                this.knownPaths.add(path);
            return entry;
        }
        async discoverKnownPaths() {
            const entries = await this.options.cache.entries?.();
            for (const entry of entries ?? [])
                this.knownPaths.add(entry.path);
        }
        async regenerate(path, signal) {
            const existing = this.inFlight.get(path);
            if (existing)
                return existing;
            const promise = this.regenerateWithLock(path, signal).finally(() => this.inFlight.delete(path));
            this.inFlight.set(path, promise);
            return promise;
        }
        async regenerateWithLock(path, signal) {
            const lease = this.options.lock
                ? await this.options.lock.acquire(path, { signal, leaseMs: this.options.lockLeaseMs })
                : null;
            if (this.options.lock && !lease) {
                this.emit({ type: 'lock-unavailable', path });
                throw new ISRLockUnavailableError(path);
            }
            this.emit({ type: 'revalidation-start', path, tags: resolveTags(this.options.tags, path) });
            try {
                const entry = await this.renderEntry(path, signal);
                this.emit({ type: 'revalidation-success', path, tags: entry.tags, generatedAt: entry.generatedAt });
                return entry;
            }
            catch (error) {
                this.emit({ type: 'revalidation-failure', path, error });
                throw error;
            }
            finally {
                try {
                    await lease?.release();
                }
                catch {
                    // A release outage must neither fail a regeneration that already
                    // stored its page nor mask the render error above. The lease is
                    // adapter-owned and expires on its own (e.g. Redis PX / KV
                    // expireIn), which is the documented backstop.
                }
            }
        }
        emit(event) {
            try {
                this.options.onEvent?.(event);
            }
            catch {
                // Diagnostics must never break page rendering or cache correctness.
            }
        }
        async renderEntry(path, signal) {
            if (signal?.aborted)
                throw abortError(signal);
            const value = await this.options.render({ path, signal: signal ?? new AbortController().signal });
            if (signal?.aborted)
                throw abortError(signal);
            const result = normalizeRenderValue(value);
            const revalidate = boundedRevalidate(typeof this.options.revalidate === 'function'
                ? this.options.revalidate(path)
                : this.options.revalidate);
            const entry = {
                path,
                html: result.html,
                context: result.context,
                generatedAt: Date.now(),
                revalidate,
                tags: resolveTags(this.options.tags, path),
            };
            await this.options.cache.set(path, entry);
            this.knownPaths.add(path);
            return entry;
        }
        async renderISRPage(path, options = {}) {
            const normalized = normalizePath(path);
            const cached = await this.get(normalized);
            if (!cached) {
                const entry = await this.regenerate(normalized, options.signal);
                this.emit({ type: 'miss', path: normalized, tags: entry.tags });
                return { ...entry, status: 'miss' };
            }
            const isFresh = cached.revalidate > 0 && Date.now() - cached.generatedAt < cached.revalidate;
            if (isFresh) {
                this.emit({ type: 'hit', path: normalized, tags: cached.tags });
                return { ...cached, status: 'hit' };
            }
            const revalidation = this.regenerate(normalized);
            void revalidation.catch(() => undefined);
            try {
                this.options.scheduleRevalidation?.(revalidation, normalized);
            }
            catch {
                // Scheduling (e.g. platform waitUntil registration) must never break
                // serving the stale page; the refresh still runs and is returned
                // to the caller as `revalidation`.
            }
            this.emit({ type: 'stale', path: normalized, tags: cached.tags });
            return { ...cached, status: 'stale', revalidation };
        }
        async revalidatePath(path, options = {}) {
            return this.regenerate(normalizePath(path), options.signal);
        }
        async invalidateTag(tag) {
            if (!tag)
                return;
            await this.discoverKnownPaths();
            this.options.queryClient?.invalidateTag(tag);
            for (const path of this.knownPaths) {
                const entry = await this.get(path);
                if (!entry || !entry.tags.includes(tag))
                    continue;
                await this.options.cache.set(path, { ...entry, generatedAt: 0 });
            }
        }
        async revalidateTag(tag) {
            if (!tag)
                return [];
            await this.invalidateTag(tag);
            await this.options.queryClient?.revalidateTag(tag);
            const paths = [];
            for (const path of this.knownPaths) {
                const entry = await this.get(path);
                if (entry?.tags.includes(tag))
                    paths.push(path);
            }
            return Promise.all(paths.map(path => this.revalidatePath(path)));
        }
        async invalidatePath(path) {
            const normalized = normalizePath(path);
            const entry = await this.get(normalized);
            if (entry)
                await this.options.cache.set(normalized, { ...entry, generatedAt: 0 });
        }
        async clear() {
            await this.options.cache.clear?.();
            this.knownPaths.clear();
            this.inFlight.clear();
        }
    }
    function createISRRenderer(options) {
        return new ISRRenderer(options);
    }

    const CHANGE_FREQUENCIES = new Set(['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']);
    function escapeXml(value) {
        return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    }
    function resolveSitemapUrl(url, baseUrl) {
        if (typeof url !== 'string' || !url)
            throw new TypeError('Sitemap entry url must be a non-empty string');
        let resolved;
        try {
            resolved = baseUrl ? new URL(url, baseUrl) : new URL(url);
        }
        catch {
            throw new TypeError(`Sitemap entry url is not a valid absolute URL (baseUrl required for paths): ${url}`);
        }
        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
            throw new TypeError(`Sitemap entry url must be http(s): ${url}`);
        }
        resolved.hash = '';
        return resolved.toString();
    }
    function formatLastModified(value) {
        const date = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(date.getTime()))
            throw new TypeError(`Invalid sitemap lastModified: ${String(value)}`);
        return date.toISOString();
    }
    /** Generate a sitemap.xml document. Duplicate URLs keep the first entry. */
    function generateSitemapXml(entries, options = {}) {
        const maxEntries = options.maxEntries ?? 50_000;
        if (!Number.isInteger(maxEntries) || maxEntries < 1)
            throw new TypeError('maxEntries must be a positive integer');
        const seen = new Set();
        const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
        for (const entry of entries) {
            const url = resolveSitemapUrl(entry.url, options.baseUrl);
            if (seen.has(url))
                continue;
            seen.add(url);
            if (seen.size > maxEntries)
                throw new RangeError(`Sitemap exceeds ${maxEntries} entries; split it and use generateSitemapIndexXml`);
            if (entry.changeFrequency !== undefined && !CHANGE_FREQUENCIES.has(entry.changeFrequency)) {
                throw new TypeError(`Invalid sitemap changeFrequency: ${String(entry.changeFrequency)}`);
            }
            if (entry.priority !== undefined && (!Number.isFinite(entry.priority) || entry.priority < 0 || entry.priority > 1)) {
                throw new TypeError(`Sitemap priority must be between 0 and 1: ${String(entry.priority)}`);
            }
            lines.push('  <url>', `    <loc>${escapeXml(url)}</loc>`);
            if (entry.lastModified !== undefined)
                lines.push(`    <lastmod>${formatLastModified(entry.lastModified)}</lastmod>`);
            if (entry.changeFrequency)
                lines.push(`    <changefreq>${entry.changeFrequency}</changefreq>`);
            if (entry.priority !== undefined)
                lines.push(`    <priority>${entry.priority.toFixed(1)}</priority>`);
            lines.push('  </url>');
        }
        lines.push('</urlset>', '');
        return lines.join('\n');
    }
    /** Generate a sitemap index referencing split sitemap files. */
    function generateSitemapIndexXml(sitemaps, options = {}) {
        const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];
        const seen = new Set();
        for (const sitemap of sitemaps) {
            const url = resolveSitemapUrl(sitemap.url, options.baseUrl);
            if (seen.has(url))
                continue;
            seen.add(url);
            lines.push('  <sitemap>', `    <loc>${escapeXml(url)}</loc>`);
            if (sitemap.lastModified !== undefined)
                lines.push(`    <lastmod>${formatLastModified(sitemap.lastModified)}</lastmod>`);
            lines.push('  </sitemap>');
        }
        lines.push('</sitemapindex>', '');
        return lines.join('\n');
    }
    /**
     * Rewrite exact quoted asset references in HTML using a build manifest.
     * Only `src=`/`href=` attribute values equal to a manifest key are replaced;
     * substrings and text content are never touched.
     */
    function rewriteAssetManifest(html, manifest) {
        if (typeof html !== 'string')
            throw new TypeError('html must be a string');
        const entries = Object.entries(manifest)
            .filter(([from, to]) => from && typeof to === 'string' && to && from !== to)
            .sort((a, b) => b[0].length - a[0].length);
        if (!entries.length)
            return html;
        const lookup = new Map(entries);
        return html.replace(/\b(src|href)(\s*=\s*)(["'])([^"']*)\3/gi, (match, attr, eq, quote, value) => {
            const replacement = lookup.get(value);
            return replacement === undefined ? match : `${attr}${eq}${quote}${replacement}${quote}`;
        });
    }
    function secondsDirective(name, value) {
        if (value === undefined)
            return null;
        if (!Number.isFinite(value) || value < 0)
            throw new TypeError(`${name} must be a non-negative number of seconds`);
        return `${name}=${Math.floor(value)}`;
    }
    /** Build a Cache-Control header value from explicit directives. */
    function cacheControlHeader(options = {}) {
        if (options.public && options.private)
            throw new TypeError('Cache-Control cannot be both public and private');
        if (options.noStore && (options.maxAge !== undefined || options.sMaxAge !== undefined)) {
            throw new TypeError('no-store cannot be combined with max-age/s-maxage');
        }
        const parts = [];
        if (options.noStore)
            parts.push('no-store');
        if (options.noCache)
            parts.push('no-cache');
        if (options.public)
            parts.push('public');
        if (options.private)
            parts.push('private');
        for (const part of [
            secondsDirective('max-age', options.maxAge),
            secondsDirective('s-maxage', options.sMaxAge),
            secondsDirective('stale-while-revalidate', options.staleWhileRevalidate),
            secondsDirective('stale-if-error', options.staleIfError),
        ])
            if (part)
                parts.push(part);
        if (options.immutable)
            parts.push('immutable');
        if (options.mustRevalidate)
            parts.push('must-revalidate');
        return parts.join(', ');
    }
    /** Response headers for an ISR page result: Cache-Control, Age, cache status. */
    function createISRResponseHeaders(result, options = {}) {
        const now = options.now ?? Date.now();
        const age = Math.max(0, Math.floor((now - result.generatedAt) / 1000));
        const sMaxAge = options.sMaxAge ?? Math.max(0, Math.floor(result.revalidate / 1000));
        return {
            'cache-control': cacheControlHeader({
                public: true,
                // Fresh hits may be reused for the revalidate window; stale/miss
                // responses must revalidate with the origin/CDN before reuse.
                maxAge: result.status === 'hit' ? sMaxAge : 0,
                sMaxAge,
                staleWhileRevalidate: result.status === 'miss' ? undefined : (options.staleWhileRevalidate ?? sMaxAge),
                mustRevalidate: result.status === 'miss',
            }),
            age: String(age),
            'x-onekit-cache': result.status.toUpperCase(),
        };
    }
    /** Return a copy of `response` with `headers` applied (existing values replaced). */
    function applyResponseHeaders(response, headers) {
        const next = new Headers(response.headers);
        for (const [name, value] of Object.entries(headers))
            next.set(name, value);
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers: next });
    }
    /** In-memory ISR event counters an application can export to its own metrics system. */
    function createISRObservabilityCollector(forward) {
        const counts = {
            hits: 0, misses: 0, stale: 0, revalidationStarts: 0,
            revalidationSuccesses: 0, revalidationFailures: 0, lockUnavailable: 0, lastEventAt: null,
        };
        return {
            onEvent(event) {
                counts.lastEventAt = Date.now();
                switch (event.type) {
                    case 'hit':
                        counts.hits += 1;
                        break;
                    case 'miss':
                        counts.misses += 1;
                        break;
                    case 'stale':
                        counts.stale += 1;
                        break;
                    case 'revalidation-start':
                        counts.revalidationStarts += 1;
                        break;
                    case 'revalidation-success':
                        counts.revalidationSuccesses += 1;
                        break;
                    case 'revalidation-failure':
                        counts.revalidationFailures += 1;
                        break;
                    case 'lock-unavailable':
                        counts.lockUnavailable += 1;
                        break;
                }
                try {
                    forward?.(event);
                }
                catch { /* exporter failures must not break rendering */ }
            },
            snapshot: () => ({ ...counts }),
            reset() {
                counts.hits = counts.misses = counts.stale = counts.revalidationStarts = 0;
                counts.revalidationSuccesses = counts.revalidationFailures = counts.lockUnavailable = 0;
                counts.lastEventAt = null;
            },
        };
    }
    function subtleCrypto() {
        const crypto = globalThis.crypto;
        if (!crypto?.subtle)
            throw new Error('Web Crypto (globalThis.crypto.subtle) is required for webhook signatures');
        return crypto.subtle;
    }
    function toHex(bytes) {
        return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    async function hmacHex(secret, payload) {
        if (!secret)
            throw new TypeError('webhook secret must be a non-empty string');
        const encoder = new TextEncoder();
        const key = await subtleCrypto().importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        return toHex(await subtleCrypto().sign('HMAC', key, encoder.encode(payload)));
    }
    /**
     * Sign a webhook payload. With `timestamp` (unix seconds) the signed content
     * is `${timestamp}.${payload}`, which lets verifiers reject replays.
     * Returns `sha256=<hex>`.
     */
    async function signWebhookPayload(secret, payload, timestamp) {
        const content = timestamp === undefined ? payload : `${timestamp}.${payload}`;
        return `sha256=${await hmacHex(secret, content)}`;
    }
    function timingSafeEqualHex(a, b) {
        if (a.length !== b.length)
            return false;
        let diff = 0;
        for (let i = 0; i < a.length; i += 1)
            diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
        return diff === 0;
    }
    /** Verify an HMAC-SHA256 webhook signature in constant time. Never throws on bad input. */
    async function verifyWebhookSignature(options) {
        try {
            if (!options.secret || typeof options.payload !== 'string' || typeof options.signature !== 'string')
                return false;
            if (options.timestamp !== undefined) {
                if (!Number.isFinite(options.timestamp))
                    return false;
                const tolerance = options.toleranceSeconds ?? 300;
                const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
                if (Math.abs(now - options.timestamp) > tolerance)
                    return false;
            }
            const provided = options.signature.trim().toLowerCase().replace(/^sha256=/, '');
            if (!/^[0-9a-f]{64}$/.test(provided))
                return false;
            const expected = (await signWebhookPayload(options.secret, options.payload, options.timestamp)).slice('sha256='.length);
            return timingSafeEqualHex(provided, expected);
        }
        catch {
            return false;
        }
    }
    /**
     * Stream a route's VNode as an HTML Fetch Response. This wires the existing
     * StreamingRenderer to a Response; route data loading stays application-owned
     * (the route-data lifecycle RFC is deferred and not implemented here).
     */
    async function createStreamedRouteResponse(vnode, options = {}) {
        const { context, status = 200, headers, ...streamOptions } = options;
        const stream = await new StreamingRenderer(context).renderToStream(vnode, streamOptions);
        const encoder = new TextEncoder();
        const body = stream.pipeThrough(new TransformStream({
            transform(chunk, controller) { controller.enqueue(encoder.encode(chunk)); },
        }));
        const responseHeaders = new Headers({
            'content-type': 'text/html; charset=utf-8',
            'x-content-type-options': 'nosniff',
        });
        for (const [name, value] of Object.entries(headers ?? {}))
            responseHeaders.set(name, value);
        return new Response(body, { status, headers: responseHeaders });
    }

    const ONEKIT_RSC_PROTOCOL_VERSION = 1;
    const DEFAULT_MAX_BYTES = 256 * 1024;
    const DEFAULT_MAX_DEPTH = 12;
    const DEFAULT_MAX_RECORDS = 1_024;
    const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
    function isPlainRecord$1(value) {
        const prototype = Object.getPrototypeOf(value);
        return prototype === Object.prototype || prototype === null;
    }
    function isClientReference(value) {
        if (!value || typeof value !== 'object' || !isPlainRecord$1(value))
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
        if (typeof value !== 'object' || !isPlainRecord$1(value) && !Array.isArray(value)) {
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
                if (!parsed || typeof parsed !== 'object' || !isPlainRecord$1(parsed))
                    return null;
                const envelope = parsed;
                if (envelope.kind !== 'onekit-flight' || envelope.version !== ONEKIT_RSC_PROTOCOL_VERSION)
                    return null;
                const record = envelope.record;
                if (!record || typeof record !== 'object' || !isPlainRecord$1(record))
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

    function normalizeInsertId(value, stringifyBigIntIds) {
        if (typeof value !== 'bigint')
            return value;
        return stringifyBigIntIds ? value.toString() : Number(value);
    }
    function createTransaction$2(handle, options) {
        return {
            async query(statement, parameters = []) {
                return handle.prepare(statement).all(...parameters);
            },
            async execute(statement, parameters = []) {
                const result = handle.prepare(statement).run(...parameters);
                return {
                    affectedRows: result.changes ?? 0,
                    insertId: normalizeInsertId(result.lastInsertRowid, options.stringifyBigIntIds ?? true),
                };
            },
        };
    }
    /**
     * Wraps a better-sqlite3-compatible handle without bundling or importing a
     * SQLite driver. This keeps the core Fetch/browser build portable while making
     * the Node integration explicit and easy to replace with another driver.
     */
    function createSQLiteAdapter(handle, options = {}) {
        const transaction = createTransaction$2(handle, options);
        return {
            query: transaction.query,
            execute: transaction.execute,
            async transaction(work) {
                await transaction.execute('BEGIN');
                try {
                    const value = await work(transaction);
                    await transaction.execute('COMMIT');
                    return value;
                }
                catch (error) {
                    try {
                        await transaction.execute('ROLLBACK');
                    }
                    catch {
                        // Preserve the original transaction failure.
                    }
                    throw error;
                }
            },
            async close() {
                await handle.close?.();
            },
        };
    }

    function executionResult(result, options) {
        const row = result.rows[0];
        const insertId = options.insertIdColumn ? row?.[options.insertIdColumn] : undefined;
        return {
            affectedRows: result.rowCount ?? 0,
            ...(typeof insertId === 'number' || typeof insertId === 'string' ? { insertId } : {}),
        };
    }
    function createTransaction$1(client, options) {
        return {
            async query(statement, parameters = []) {
                const result = await client.query(statement, parameters);
                return result.rows;
            },
            async execute(statement, parameters = []) {
                return executionResult(await client.query(statement, parameters), options);
            },
        };
    }
    /**
     * Wraps a pg-compatible pool/client without bundling a PostgreSQL driver.
     * The application owns connection configuration, pooling, and credentials.
     */
    function createPostgreSQLAdapter(pool, options = {}) {
        const queryTransaction = createTransaction$1(pool, options);
        return {
            query: queryTransaction.query,
            execute: queryTransaction.execute,
            async transaction(work) {
                const client = pool.connect ? await pool.connect() : pool;
                const transaction = createTransaction$1(client, options);
                await client.query('BEGIN');
                try {
                    const value = await work(transaction);
                    await client.query('COMMIT');
                    return value;
                }
                catch (error) {
                    try {
                        await client.query('ROLLBACK');
                    }
                    catch {
                        // Preserve the original transaction failure.
                    }
                    throw error;
                }
                finally {
                    if (pool.connect)
                        await client.release?.();
                }
            },
            async close() {
                await pool.end?.();
            },
        };
    }

    function rowsFrom(result) {
        return Array.isArray(result) ? result[0] : result;
    }
    function mapRows(result) {
        const rows = rowsFrom(result);
        return Array.isArray(rows) ? rows : [];
    }
    function mapExecution(result) {
        const metadata = Array.isArray(result) ? result[0] : result;
        const affectedRows = Number(metadata?.affectedRows ?? 0);
        const insertId = metadata?.insertId;
        return {
            affectedRows: Number.isFinite(affectedRows) ? affectedRows : 0,
            ...(typeof insertId === 'string' || typeof insertId === 'number' ? { insertId } : {}),
        };
    }
    function createTransaction(connection) {
        return {
            async query(statement, parameters) {
                return mapRows(await connection.query(statement, parameters));
            },
            async execute(statement, parameters) {
                return mapExecution(await connection.execute(statement, parameters));
            },
        };
    }
    /** Creates an optional mysql2-compatible DatabaseAdapter without bundling a MySQL driver. */
    function createMySQLAdapter(pool) {
        return {
            async query(statement, parameters) {
                return mapRows(await pool.query(statement, parameters));
            },
            async execute(statement, parameters) {
                return mapExecution(await pool.execute(statement, parameters));
            },
            async transaction(work) {
                const connection = await pool.getConnection();
                try {
                    await connection.beginTransaction();
                    const result = await work(createTransaction(connection));
                    await connection.commit();
                    return result;
                }
                catch (error) {
                    await connection.rollback();
                    throw error;
                }
                finally {
                    connection.release();
                }
            },
            async close() {
                await pool.end?.();
            },
        };
    }

    /**
     * Creates a document-native MongoDB adapter around a mongodb-compatible client.
     * MongoDB is intentionally not forced into the relational DatabaseAdapter contract.
     */
    function createMongoDBAdapter(client, databaseName) {
        const database = client.db(databaseName);
        return {
            collection(name) {
                return database.collection(name);
            },
            async close() {
                await client.close?.();
            },
        };
    }

    const incrementScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { count, ttl }
`;
    function parseResult(value) {
        if (!Array.isArray(value) || value.length < 2) {
            throw new Error('Redis rate-limit EVAL returned an invalid result');
        }
        const count = Number(value[0]);
        const ttl = Number(value[1]);
        if (!Number.isFinite(count) || !Number.isFinite(ttl)) {
            throw new Error('Redis rate-limit EVAL returned non-numeric values');
        }
        return [count, Math.max(1, ttl)];
    }
    /**
     * Creates a distributed RateLimitStore backed by an ioredis-compatible EVAL client.
     * The Lua script keeps INCR and key expiry atomic across application instances.
     */
    function createRedisRateLimitStore(client, options = {}) {
        const prefix = options.prefix ?? 'onekit:ratelimit:';
        const now = options.now ?? Date.now;
        return {
            async increment(key, windowMs) {
                const ttlMs = Math.max(1, Math.floor(windowMs));
                const result = await client.eval(incrementScript, 1, `${prefix}${key}`, String(ttlMs));
                const [count, ttl] = parseResult(result);
                return { count, resetAt: now() + ttl };
            },
        };
    }

    /** Runtime environment helpers for code that is shared by SSR and browser builds. */
    /** Return the environment in which the current module is executing. */
    function getRuntimeEnvironment() {
        return typeof window === 'undefined' ? 'server' : 'client';
    }
    /** True when code is executing outside a browser window. */
    function isServerRuntime() {
        return getRuntimeEnvironment() === 'server';
    }
    /** True when code is executing with a browser window available. */
    function isClientRuntime() {
        return getRuntimeEnvironment() === 'client';
    }
    /** Execute a callback only on the server; return undefined in the browser. */
    function serverOnly(callback) {
        return isServerRuntime() ? callback() : undefined;
    }
    /** Execute a callback only in the browser; return undefined during SSR. */
    function clientOnly(callback) {
        return isClientRuntime() ? callback() : undefined;
    }
    /** Assert that the current code is executing on the server. */
    function assertServer(message = 'This API is only available during server rendering.') {
        if (!isServerRuntime())
            throw new Error(message);
    }
    /** Assert that the current code is executing in a browser. */
    function assertClient(message = 'This API is only available in a browser.') {
        if (!isClientRuntime())
            throw new Error(message);
    }

    const MANAGED_ATTRIBUTE = 'data-onekit-head';
    function escapeHtml(value) {
        return value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
    function normalizeKeywords(keywords) {
        if (keywords === undefined)
            return undefined;
        return typeof keywords === 'string' ? keywords : keywords.join(', ');
    }
    function renderMeta(attribute, key, value) {
        return `<meta ${attribute}="${escapeHtml(key)}" content="${escapeHtml(value)}">`;
    }
    function renderLink(rel, href) {
        return `<link rel="${escapeHtml(rel)}" href="${escapeHtml(href)}">`;
    }
    /** Render metadata into deterministic, escaped HTML suitable for an SSR head slot. */
    function renderHead(metadata) {
        const tags = [];
        if (metadata.title)
            tags.push(`<title>${escapeHtml(metadata.title)}</title>`);
        if (metadata.description)
            tags.push(renderMeta('name', 'description', metadata.description));
        const keywords = normalizeKeywords(metadata.keywords);
        if (keywords)
            tags.push(renderMeta('name', 'keywords', keywords));
        if (metadata.robots)
            tags.push(renderMeta('name', 'robots', metadata.robots));
        if (metadata.canonical && isSafeURL(metadata.canonical))
            tags.push(renderLink('canonical', metadata.canonical));
        Object.entries(metadata.openGraph ?? {}).forEach(([key, value]) => tags.push(renderMeta('property', `og:${key}`, value)));
        Object.entries(metadata.twitter ?? {}).forEach(([key, value]) => tags.push(renderMeta('name', `twitter:${key}`, value)));
        return tags.join('');
    }
    function removeManagedNodes(target) {
        target.head.querySelectorAll(`[${MANAGED_ATTRIBUTE}]`).forEach(node => node.remove());
    }
    /** Apply metadata to a browser document, replacing only nodes owned by this manager. */
    function applyHead(metadata, target = document) {
        removeManagedNodes(target);
        const template = target.createElement('template');
        template.innerHTML = renderHead(metadata);
        Array.from(template.content.childNodes).forEach(node => {
            if (node.nodeType !== Node.ELEMENT_NODE)
                return;
            node.setAttribute(MANAGED_ATTRIBUTE, 'true');
            target.head.appendChild(node);
        });
    }
    function createHeadManager(initial = {}) {
        let metadata = { ...initial };
        let mountedDocument;
        const manager = {
            get: () => ({
                ...metadata,
                openGraph: metadata.openGraph ? { ...metadata.openGraph } : undefined,
                twitter: metadata.twitter ? { ...metadata.twitter } : undefined,
            }),
            set(next) {
                metadata = {
                    ...next,
                    openGraph: next.openGraph ? { ...next.openGraph } : undefined,
                    twitter: next.twitter ? { ...next.twitter } : undefined,
                };
                if (mountedDocument)
                    applyHead(metadata, mountedDocument);
            },
            update(next) {
                manager.set({
                    ...metadata,
                    ...next,
                    openGraph: { ...metadata.openGraph, ...next.openGraph },
                    twitter: { ...metadata.twitter, ...next.twitter },
                });
            },
            render: () => renderHead(metadata),
            mount(target = document) {
                mountedDocument = target;
                applyHead(metadata, target);
            },
            clear() {
                metadata = {};
                if (mountedDocument)
                    removeManagedNodes(mountedDocument);
            },
            dispose() {
                if (mountedDocument)
                    removeManagedNodes(mountedDocument);
                mountedDocument = undefined;
                metadata = {};
            },
        };
        return manager;
    }

    /**
     * OneKit testing helpers.
     *
     * These small DOM-first utilities provide a stable foundation for component
     * tests without coupling applications to the internal renderer bookkeeping.
     */
    const mountedContainers = new Set();
    function renderTest(node, container = document.createElement('div')) {
        let mounted = null;
        container.replaceChildren();
        mountedContainers.add(container);
        const mount = (next) => {
            container.replaceChildren();
            const created = render(next);
            container.appendChild(created);
            mounted = created;
        };
        mount(node);
        return {
            container,
            get node() { return mounted; },
            rerender(next) { mount(next); },
            unmount() {
                container.replaceChildren();
                mounted = null;
                mountedContainers.delete(container);
            },
        };
    }
    function cleanup() {
        for (const container of mountedContainers)
            container.replaceChildren();
        mountedContainers.clear();
    }
    function fireEvent(target, type, init = {}) {
        return target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...init }));
    }
    function flush() {
        return new Promise(resolve => queueMicrotask(resolve));
    }
    async function waitFor(callback, options = {}) {
        const timeout = options.timeout ?? 1000;
        const interval = options.interval ?? 10;
        const started = Date.now();
        let lastError;
        while (Date.now() - started <= timeout) {
            try {
                return callback();
            }
            catch (error) {
                lastError = error;
                await new Promise(resolve => setTimeout(resolve, interval));
            }
        }
        throw lastError instanceof Error
            ? lastError
            : new Error(`waitFor timed out after ${timeout}ms`);
    }

    function readBlock(source, tag) {
        const match = source.match(new RegExp(`<${tag}([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'i'));
        return match ? { attrs: match[1] ?? '', content: match[2] ?? '' } : null;
    }
    function assertNoUnsupportedBlocks(source) {
        const topLevel = source.replace(/<(script|template|style)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, '');
        const unsupported = topLevel.match(/<([a-z][\w-]*)(?:\s[^>]*)?>/gi)?.filter(tag => {
            const name = tag.match(/^<([a-z][\w-]*)/i)?.[1]?.toLowerCase();
            return name && !['script', 'template', 'style'].includes(name);
        });
        if (unsupported?.length)
            throw new Error(`[OneKit] Unsupported .okjs top-level block: ${unsupported[0]}`);
    }
    function parseOkjs(source, id = 'component.okjs') {
        assertNoUnsupportedBlocks(source);
        const script = readBlock(source, 'script');
        const template = readBlock(source, 'template');
        const style = readBlock(source, 'style');
        if (!template?.content.trim())
            throw new Error(`[OneKit] .okjs component ${id} must contain a <template> block.`);
        const lang = script?.attrs.match(/\blang\s*=\s*["'](ts|js)["']/i)?.[1]?.toLowerCase();
        return {
            script: script?.content.trim() ?? '',
            scriptLang: lang ?? 'ts',
            template: template.content.trim(),
            style: style?.content.trim() ?? '',
            styleScoped: Boolean(style?.attrs.match(/\bscoped(?:\s|=|$)/i)),
        };
    }
    function scopeTemplate(template, scopeId) {
        return template.replace(/^(\s*<([a-z][\w-]*))([^>]*>)/i, `$1 data-okjs-scope="${scopeId}"$3`);
    }
    function scopeCss(css, scopeId) {
        return css.replace(/([^{}]+)\{([^{}]*)\}/g, (_match, selector, body) => {
            const trimmed = selector.trim();
            if (!trimmed || trimmed.startsWith('@'))
                return `${selector}{${body}}`;
            const scoped = trimmed.split(',').map(item => `[data-okjs-scope="${scopeId}"] ${item.trim()}`).join(', ');
            return `${scoped}{${body}}`;
        });
    }
    function styleCode(style, id, scoped) {
        const styleId = `onekit-okjs-${id.replace(/[^a-z0-9_-]/gi, '-')}`;
        if (!style)
            return `\nconst __okjsStyleId = ${JSON.stringify(styleId)};\n`;
        const css = scoped ? scopeCss(style, styleId) : style;
        return `\nconst __okjsStyleId = ${JSON.stringify(styleId)};\nconst __okjsStyleText = ${JSON.stringify(css)};\nif (typeof document !== 'undefined' && !document.querySelector('[data-okjs-style="' + __okjsStyleId + '"]')) {\n  const __okjsStyle = document.createElement('style');\n  __okjsStyle.setAttribute('data-okjs-style', __okjsStyleId);\n  __okjsStyle.textContent = __okjsStyleText;\n  document.head.appendChild(__okjsStyle);\n}\n`;
    }
    function compileOkjs(source, id = 'component.okjs') {
        const block = parseOkjs(source, id);
        const styleId = `onekit-okjs-${id.replace(/[^a-z0-9_-]/gi, '-')}`;
        const template = block.styleScoped ? scopeTemplate(block.template, styleId) : block.template;
        const script = block.script
            ? block.script.replace(/export\s+default\s+/, 'const __okjsUserExport = ')
            : 'const __okjsUserExport = {};';
        const options = `const __okjsOptions = typeof __okjsUserExport === 'object' && __okjsUserExport !== null ? __okjsUserExport : {};`;
        const style = styleCode(block.style, id, block.styleScoped);
        const sourceComment = `\n//# sourceURL=${id}\n`;
        const code = `import { defineComponent as __okjsDefineComponent, hotUpdateComponent as __okjsHotUpdate } from 'getonekit';\n${script}\n${options}\nconst __okjsTemplate = ${JSON.stringify(template)};${style}\nconst __okjsComponent = __okjsDefineComponent({ ...__okjsOptions, template: __okjsTemplate });\nexport default __okjsComponent;\nif (import.meta.hot) {\n  import.meta.hot.accept((__okjsNext) => {\n    const __okjsNextComponent = __okjsNext?.default;\n    if (__okjsNextComponent?.name) __okjsHotUpdate(__okjsNextComponent.name, __okjsNextComponent);\n  });\n  import.meta.hot.dispose(() => {\n    if (typeof document !== 'undefined') document.querySelector('[data-okjs-style="' + __okjsStyleId + '"]')?.remove();\n  });\n}\n${sourceComment}`;
        return { code, map: null };
    }

    // Web Components Integration Module
    const HTMLElementBase = typeof HTMLElement !== 'undefined' ? HTMLElement : class {
    };
    /**
     * Anonymous component definitions (no `name`) still need a registry key for
     * `create()`. Generate a unique one per definition object so the same
     * definition reuses it instead of leaking a registry entry per element.
     */
    const anonymousNames = new WeakMap();
    let anonymousCounter = 0;
    function resolveComponentName(componentDef) {
        if (componentDef.name)
            return componentDef.name;
        let name = anonymousNames.get(componentDef);
        if (!name) {
            anonymousCounter += 1;
            const suffix = Math.random().toString(36).slice(2, 8);
            name = `onekit-anonymous-${anonymousCounter}-${suffix}`;
            anonymousNames.set(componentDef, name);
        }
        return name;
    }
    function assertNoExtends(options) {
        if (options.extends) {
            throw new Error(`OneKit: registerWebComponent does not support the "extends" option ` +
                `(customized built-in elements such as extends: "${options.extends}"). ` +
                `Register an autonomous custom element with a hyphenated tag name instead.`);
        }
    }
    function propDefinitionFor(componentDef, propName) {
        const def = componentDef.props?.[propName];
        if (def === undefined)
            return undefined;
        return typeof def === 'string' ? { type: def } : def;
    }
    function defaultFor(propDef) {
        if (!propDef || propDef.default === undefined)
            return undefined;
        return typeof propDef.default === 'function'
            ? propDef.default()
            : propDef.default;
    }
    function kebabCase(name) {
        return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    }
    /** Map an attribute name to a declared prop name (exact, then kebab-case). */
    function propNameForAttribute(componentDef, attribute) {
        const props = componentDef.props;
        if (!props)
            return undefined;
        if (Object.prototype.hasOwnProperty.call(props, attribute))
            return attribute;
        return Object.keys(props).find((prop) => kebabCase(prop) === attribute.toLowerCase());
    }
    /**
     * Coerce an attribute string to the declared prop type. Attributes are
     * always strings (or null when removed), so without this a boolean prop
     * receiving `active="false"` would be the truthy string "false", a number
     * prop would stay a string, and removing an attribute would write null
     * instead of restoring the declared default.
     */
    function coerceAttributeValue(componentDef, propName, value) {
        const propDef = propDefinitionFor(componentDef, propName);
        if (value === null) {
            // Attribute removed: restore the declared default. A boolean with no
            // default falls back to false (absence means off); anything else is
            // simply absent.
            const fallback = defaultFor(propDef);
            if (fallback !== undefined)
                return fallback;
            const types = propDef?.type ? (Array.isArray(propDef.type) ? propDef.type : [propDef.type]) : [];
            return types.includes('boolean') ? false : undefined;
        }
        if (!propDef?.type)
            return value;
        const types = Array.isArray(propDef.type) ? propDef.type : [propDef.type];
        for (const type of types) {
            switch (type) {
                case 'string':
                    return value;
                case 'boolean': {
                    const normalized = value.trim().toLowerCase();
                    if (normalized === '' || normalized === 'true' || normalized === '1' ||
                        normalized === 'yes' || normalized === 'on' || normalized === kebabCase(propName)) {
                        return true;
                    }
                    if (normalized === 'false' || normalized === '0' ||
                        normalized === 'no' || normalized === 'off') {
                        return false;
                    }
                    // Presence of a boolean attribute means true for any other value.
                    return true;
                }
                case 'number': {
                    if (value.trim() === '')
                        break;
                    const parsed = Number(value);
                    if (!Number.isNaN(parsed))
                        return parsed;
                    break;
                }
                case 'object':
                case 'array': {
                    try {
                        const parsed = JSON.parse(value);
                        if (type === 'array' && Array.isArray(parsed))
                            return parsed;
                        if (type === 'object' && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            return parsed;
                        }
                    }
                    catch {
                        // Not JSON for this type; try the next declared type.
                    }
                    break;
                }
            }
        }
        // No declared type could represent the attribute value (e.g. count="abc"
        // for a number prop): fall back to the default rather than writing a
        // wrongly-typed value into props.
        return defaultFor(propDef);
    }
    class OneKitWebComponent extends HTMLElementBase {
        componentInstance = null;
        componentDef;
        componentName;
        shadow;
        /** Props/state snapshot taken on disconnect so a move keeps its data. */
        savedProps = null;
        savedState = null;
        constructor(componentDef, options = {}) {
            super();
            assertNoExtends(options);
            this.componentDef = componentDef;
            this.componentName = resolveComponentName(componentDef);
            // Reuse an existing shadow root if a subclass already attached one.
            this.shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
            register(this.componentName, componentDef);
            this.createAndMount();
        }
        createAndMount() {
            if (this.componentInstance)
                return;
            // Current attributes win over the disconnect snapshot; both are coerced
            // through the prop definitions so reconnecting does not resurrect raw
            // attribute strings.
            const props = { ...(this.savedProps ?? {}) };
            if (typeof this.getAttribute === 'function') {
                const attributeNames = new Set([
                    ...Object.keys(this.componentDef.props ?? {}),
                    ...Object.keys(this.componentDef.props ?? {}).map(kebabCase),
                ]);
                attributeNames.forEach((attribute) => {
                    const propName = propNameForAttribute(this.componentDef, attribute);
                    if (!propName)
                        return;
                    const value = this.getAttribute(attribute);
                    if (value !== null) {
                        props[propName] = coerceAttributeValue(this.componentDef, propName, value);
                    }
                });
            }
            this.componentInstance = create(this.componentName, props);
            if (!this.componentInstance)
                return;
            if (this.savedState) {
                Object.assign(this.componentInstance.state, this.savedState);
                this.componentInstance.update?.();
            }
            // Clear any leftovers from a previous incarnation before mounting so a
            // reconnect never duplicates content in the shadow root.
            while (this.shadow.firstChild) {
                this.shadow.removeChild(this.shadow.firstChild);
            }
            mount(this.componentInstance, this.shadow);
        }
        connectedCallback() {
            // Moving an element in the DOM fires disconnected + connected. The
            // instance was destroyed on disconnect, so recreate and remount it
            // instead of leaving the element blank. On first connect the
            // constructor already mounted it and this is a no-op.
            this.createAndMount();
        }
        disconnectedCallback() {
            if (this.componentInstance) {
                this.savedProps = { ...this.componentInstance.props };
                this.savedState = { ...this.componentInstance.state };
                destroy(this.componentInstance);
                this.componentInstance = null;
            }
        }
        attributeChangedCallback(name, _oldValue, newValue) {
            const propName = propNameForAttribute(this.componentDef, name);
            if (!this.componentInstance) {
                // Changed while disconnected: keep the snapshot in sync; the value is
                // also re-read from the element on reconnect.
                this.savedProps = this.savedProps ?? {};
                if (propName) {
                    this.savedProps[propName] = coerceAttributeValue(this.componentDef, propName, newValue);
                }
                else {
                    this.savedProps[name] = newValue;
                }
                return;
            }
            if (!this.componentInstance.props)
                return;
            if (propName) {
                this.componentInstance.props[propName] =
                    coerceAttributeValue(this.componentDef, propName, newValue);
            }
            else {
                // Undeclared observed attribute: preserve the raw string / null.
                this.componentInstance.props[name] = newValue;
            }
            this.componentInstance.update?.();
        }
        // Get observed attributes from component props
        static get observedAttributes() {
            return [];
        }
    }
    function registerWebComponent(name, componentDef, options = {}) {
        assertNoExtends(options);
        if (!name.includes('-')) {
            throw new Error(`OneKit: registerWebComponent name "${name}" is not a valid custom element name; ` +
                `it must contain a hyphen (e.g. "my-component").`);
        }
        if (typeof customElements === 'undefined') {
            // SSR / non-DOM environment: registration is a no-op, as before.
            return;
        }
        if (customElements.get(name)) {
            // Custom elements can never be redefined. Warn loudly instead of
            // silently keeping the first definition (the old behavior made a
            // second registration look like it worked while v1 kept rendering).
            console.warn(`OneKit: custom element "${name}" is already registered; ` +
                `keeping the existing definition and ignoring this registration.`);
            return;
        }
        // Create custom element class
        class CustomWebComponent extends OneKitWebComponent {
            constructor() {
                super(componentDef, options);
            }
            static get observedAttributes() {
                // Union of declared prop names (plus their kebab-case attribute
                // forms) and any explicitly observed attributes. Previously props
                // shadowed options.observedAttributes entirely.
                const propNames = Object.keys(componentDef.props ?? {});
                return Array.from(new Set([
                    ...propNames,
                    ...propNames.map(kebabCase),
                    ...(options.observedAttributes ?? []),
                ]));
            }
        }
        customElements.define(name, CustomWebComponent);
    }

    // OKJS - OneKit JavaScript Template Syntax Module
    // OKJS template parser - custom syntax: [tag attr="value"]content[/tag]
    function okjs(template, ...values) {
        const source = template.raw.reduce((output, chunk, index) => output + chunk + (index < values.length ? String(values[index] ?? '') : ''), '');
        const parsed = parseOKJSTemplate(source);
        return createVNodeFromOKJS(parsed);
    }
    // Parse OKJS template string into AST-like structure
    function parseOKJSTemplate(template) {
        // Simple parser for [tag attr="value"]content[/tag] syntax
        const regex = /\[(\w+)(?:\s+([^\/\]]*?))?\](.*?)\[\/(\w+)\]/gs;
        const selfClosingRegex = /\[(\w+)(?:\s+([^\/\]]*?))?\s*\/\]/g;
        let result = { tag: 'div', props: {}, children: [] };
        // Handle self-closing tags
        template = template.replace(selfClosingRegex, (_match, tag, attrs) => {
            const props = parseAttributes(attrs || '');
            const element = { tag, props, children: [] };
            result.children.push(element);
            return '';
        });
        // Handle regular tags
        let match;
        while ((match = regex.exec(template)) !== null) {
            const [, openTag, attrs, content, closeTag] = match;
            if (openTag !== closeTag) {
                throw new Error(`OKJS: Mismatched tags: ${openTag} and ${closeTag}`);
            }
            const props = parseAttributes(attrs || '');
            const children = parseContent(content);
            const element = { tag: openTag, props, children };
            result.children.push(element);
        }
        // If no tags found, treat as text content
        if (result.children.length === 0) {
            result.children = [template];
        }
        return result;
    }
    // Parse attributes string into props object
    function parseAttributes(attrsStr) {
        const props = {};
        const attrRegex = /(\w+)="([^"]*)"/g;
        let match;
        while ((match = attrRegex.exec(attrsStr)) !== null) {
            const [, key, value] = match;
            props[key] = value;
        }
        return props;
    }
    // Parse content string into children array
    function parseContent(content) {
        const children = [];
        const parts = content.split(/(\[.*?\])/);
        for (const part of parts) {
            if (part.trim()) {
                if (part.startsWith('[') && part.endsWith(']')) {
                    // Nested element
                    const nested = parseOKJSTemplate(part);
                    children.push(nested);
                }
                else {
                    // Text content
                    children.push(part.trim());
                }
            }
        }
        return children;
    }
    // Create VNode from OKJS element
    function createVNodeFromOKJS(element) {
        if (typeof element.tag === 'function') {
            // Component
            const componentProps = { ...element.props, children: element.children };
            const instance = create(element.tag.name, componentProps);
            return instance;
        }
        // Regular element
        const validChildren = element.children.filter(child => child !== null && child !== undefined && child !== false);
        return createElement(element.tag, element.props, ...validChildren.map(child => typeof child === 'string' || typeof child === 'number' || typeof child === 'boolean' ? String(child) : createVNodeFromOKJS(child)));
    }
    // Fragment support
    const Fragment = 'fragment';
    // Helper for creating components with OKJS
    function component(definition) {
        const name = definition.name || 'anonymous';
        register(name, definition);
        const factory = ((props = {}) => create(name, props));
        factory.__onekitStateful = true;
        factory.__onekitName = name;
        return factory;
    }
    function isValidKey(key) {
        return typeof key === 'string' || typeof key === 'number';
    }
    function createJSXElement(type, props, key) {
        const { children, ...rest } = props ?? {};
        if (isValidKey(key))
            rest.key = key;
        else if (!isValidKey(rest.key))
            delete rest.key;
        const childList = children === undefined ? [] : Array.isArray(children) ? children : [children];
        return createElement(type, rest, ...childList);
    }
    function h(tagOrTemplate, propsOrValue, ...children) {
        if (Array.isArray(tagOrTemplate) && 'raw' in tagOrTemplate) {
            return okjs(tagOrTemplate, propsOrValue, ...children);
        }
        const isProps = propsOrValue !== null
            && typeof propsOrValue === 'object'
            && !Array.isArray(propsOrValue)
            && !('tag' in propsOrValue && 'children' in propsOrValue);
        if (!isProps) {
            // Legacy h(tag, child, ...children); null/undefined mean "no props".
            const leading = propsOrValue === null || propsOrValue === undefined ? [] : [propsOrValue];
            return createElement(tagOrTemplate, {}, ...leading, ...children);
        }
        const props = propsOrValue;
        if (children.length === 0 && props.children !== undefined) {
            // Runtime-style props: children live in props, not in varargs.
            return createJSXElement(tagOrTemplate, props);
        }
        if (!isValidKey(props.key) && props.key !== undefined) {
            const { key: _dropped, children: _ignored, ...rest } = props;
            return createElement(tagOrTemplate, rest, ...children);
        }
        if (props.children !== undefined) {
            const { children: _ignored, ...rest } = props;
            return createElement(tagOrTemplate, rest, ...children);
        }
        return createElement(tagOrTemplate, props, ...children);
    }
    function jsx$1(type, props, ...childrenOrKey) {
        if (props && typeof props === 'object' && 'children' in props) {
            const key = childrenOrKey.length === 1 && isValidKey(childrenOrKey[0]) ? childrenOrKey[0] : undefined;
            return createJSXElement(type, props, key);
        }
        return h(type, props, ...childrenOrKey);
    }
    function jsxDEV$1(type, props, key, _isStaticChildren, _source, _self) {
        return createJSXElement(type, props, isValidKey(key) ? key : undefined);
    }

    function jsx(type, props, key) {
        return createJSXElement(type, props, typeof key === 'string' || typeof key === 'number' ? key : undefined);
    }
    /** Static-children variant emitted for elements with multiple children. */
    const jsxs = jsx;
    function jsxDEV(type, props, key, _isStaticChildren, _source, _self) {
        return createJSXElement(type, props, typeof key === 'string' || typeof key === 'number' ? key : undefined);
    }

    // OneKit - Modern JavaScript Framework
    // Main entry point with tree-shaking friendly exports
    // Core systems
    // Version info
    const VERSION = '3.2.4';

    exports.API = API;
    exports.DEVTOOLS_MAX_HISTORY_SIZE = DEVTOOLS_MAX_HISTORY_SIZE;
    exports.DEVTOOLS_SNAPSHOT_DEFAULTS = DEVTOOLS_SNAPSHOT_DEFAULTS;
    exports.DependencyInjector = DependencyInjector;
    exports.EdgeRuntimeError = EdgeRuntimeError;
    exports.Fragment = Fragment;
    exports.HydrationMismatchError = HydrationMismatchError;
    exports.ISRLockUnavailableError = ISRLockUnavailableError;
    exports.ISRRenderer = ISRRenderer;
    exports.ONEKIT_RSC_PROTOCOL_VERSION = ONEKIT_RSC_PROTOCOL_VERSION;
    exports.OneKit = OneKit;
    exports.OneKitWebComponent = OneKitWebComponent;
    exports.QueryClient = QueryClient;
    exports.RouteDataTransportError = RouteDataTransportError;
    exports.Router = Router;
    exports.ServerError = ServerError;
    exports.StreamingRenderer = StreamingRenderer;
    exports.VERSION = VERSION;
    exports.activate = activate;
    exports.addScript = addScript;
    exports.addStorePlugin = addStorePlugin;
    exports.addStyle = addStyle;
    exports.addToBody = addToBody;
    exports.addToHead = addToHead;
    exports.animations = animations;
    exports.announce = announce;
    exports.apiPatch = patch;
    exports.applyHead = applyHead;
    exports.applyResponseHeaders = applyResponseHeaders;
    exports.applyRouteDataPayload = applyRouteDataPayload;
    exports.assertClient = assertClient;
    exports.assertEdgeRuntime = assertEdgeRuntime;
    exports.assertServer = assertServer;
    exports.autorun = autorun;
    exports.batch = batch;
    exports.bind = bind;
    exports.bindHydratedComponent = bindHydratedComponent;
    exports.cache = cache;
    exports.cacheControlHeader = cacheControlHeader;
    exports.cleanup = cleanup;
    exports.clearDevToolsDependencies = clearDevToolsDependencies;
    exports.clearDevToolsProfiler = clearDevToolsProfiler;
    exports.clientOnly = clientOnly;
    exports.compileOkjs = compileOkjs;
    exports.compileTemplate = compileTemplate;
    exports.component = component;
    exports.composeFileRouteInfrastructure = composeFileRouteInfrastructure;
    exports.composeRouteLayouts = composeRouteLayouts;
    exports.composeRouteMiddleware = composeRouteMiddleware;
    exports.computed = computed;
    exports.create = create;
    exports.createApi = createApi;
    exports.createApp = createApp;
    exports.createEdgeHandler = createEdgeHandler;
    exports.createEdgeRequestContext = createEdgeRequestContext;
    exports.createElement = createElement;
    exports.createErrorBoundary = createErrorBoundary;
    exports.createErrorReport = createErrorReport;
    exports.createFileRouteAssociations = createFileRouteAssociations;
    exports.createFileRouteManifest = createFileRouteManifest;
    exports.createFileRoutes = createFileRoutes;
    exports.createForm = createForm;
    exports.createHeadManager = createHeadManager;
    exports.createHmacSha256Signer = createHmacSha256Signer;
    exports.createISRObservabilityCollector = createISRObservabilityCollector;
    exports.createISRRenderer = createISRRenderer;
    exports.createISRResponseHeaders = createISRResponseHeaders;
    exports.createIndexedDBQueryStorage = createIndexedDBQueryStorage;
    exports.createJSXElement = createJSXElement;
    exports.createLandmarks = createLandmarks;
    exports.createLoadingBoundary = createLoadingBoundary;
    exports.createMemoryISRCache = createMemoryISRCache;
    exports.createMemoryRateLimitStore = createMemoryRateLimitStore;
    exports.createMemoryServerDataCache = createMemoryServerDataCache;
    exports.createMongoDBAdapter = createMongoDBAdapter;
    exports.createMySQLAdapter = createMySQLAdapter;
    exports.createNodeHandler = createNodeHandler;
    exports.createPostgreSQLAdapter = createPostgreSQLAdapter;
    exports.createPrerenderFileMap = createPrerenderFileMap;
    exports.createQueryBroadcastSync = createQueryBroadcastSync;
    exports.createQueryClient = createQueryClient;
    exports.createRSCClientReference = createRSCClientReference;
    exports.createRSCFlightRecord = createRSCFlightRecord;
    exports.createRSCFlightStream = createRSCFlightStream;
    exports.createRedisRateLimitStore = createRedisRateLimitStore;
    exports.createRouteDataPayload = createRouteDataPayload;
    exports.createRouteManifest = createRouteManifest;
    exports.createRouter = createRouter;
    exports.createRouterView = createRouterView;
    exports.createSQLiteAdapter = createSQLiteAdapter;
    exports.createSSRContext = createSSRContext;
    exports.createSerializedISRCache = createSerializedISRCache;
    exports.createServerApp = createServerApp;
    exports.createServerData = createServerData;
    exports.createServerError = createServerError;
    exports.createSkipLink = createSkipLink;
    exports.createStorage = createStorage;
    exports.createStore = createStore;
    exports.createStoreRegistry = createStoreRegistry;
    exports.createStreamedRouteResponse = createStreamedRouteResponse;
    exports.createStreamingBoundary = createStreamingBoundary;
    exports.debounce = debounce;
    exports.decodeRSCFlight = decodeRSCFlight;
    exports.deepClone = deepClone;
    exports.deepCloneSafe = deepCloneSafe;
    exports.defineComponent = defineComponent;
    exports.defineController = defineController;
    exports.defineHandler = defineHandler;
    exports.defineLayoutRoute = defineLayoutRoute;
    exports.defineMiddleware = defineMiddleware;
    exports.defineModule = defineModule;
    exports.defineRoute = defineRoute;
    exports.defineStore = defineStore;
    exports.del = del;
    exports.derive = derive;
    exports.destroy = destroy;
    exports.detectEdgeRuntime = detectEdgeRuntime;
    exports.devToolsSnapshot = devToolsSnapshot;
    exports.di = di;
    exports.disableScopeLeakWarnings = disableScopeLeakWarnings;
    exports.disposeDevToolsResource = disposeDevToolsResource;
    exports.effect = effect;
    exports.effectScope = effectScope;
    exports.emitDevToolsEvent = emitDevToolsEvent;
    exports.enableDevTools = enableDevTools;
    exports.enableScopeLeakWarnings = enableScopeLeakWarnings;
    exports.encodeRSCFlight = encodeRSCFlight;
    exports.errorHandler = errorHandler;
    exports.filePathToRoutePath = filePathToRoutePath;
    exports.findFileRouteConflicts = findFileRouteConflicts;
    exports.fireEvent = fireEvent;
    exports.flush = flush;
    exports.generateCSPHeader = generateCSPHeader;
    exports.generateId = generateId;
    exports.generateSitemapIndexXml = generateSitemapIndexXml;
    exports.generateSitemapXml = generateSitemapXml;
    exports.get = get;
    exports.getActiveScopeDiagnostics = getActiveScopeDiagnostics;
    exports.getAllStores = getAllStores;
    exports.getCurrentScope = getCurrentScope;
    exports.getDependencyGraph = getDependencyGraph;
    exports.getDevToolsEffectId = getDevToolsEffectId;
    exports.getDevToolsProfilerSummary = getDevToolsProfilerSummary;
    exports.getDevToolsScopeId = getDevToolsScopeId;
    exports.getDevToolsTargetId = getDevToolsTargetId;
    exports.getInstance = getInstance;
    exports.getResourceGraph = getResourceGraph;
    exports.getRuntimeEnvironment = getRuntimeEnvironment;
    exports.getSecurityConfig = getSecurityConfig;
    exports.h = h;
    exports.hasDirective = hasDirective;
    exports.hotUpdateComponent = hotUpdateComponent;
    exports.hydrate = hydrate;
    exports.initTemplateEngine = initTemplateEngine;
    exports.isClient = isClient;
    exports.isClientRuntime = isClientRuntime;
    exports.isDevToolsEnabled = isDevToolsEnabled;
    exports.isSafeURL = isSafeURL;
    exports.isServer = isServer;
    exports.isServerRuntime = isServerRuntime;
    exports.jsonResponse = jsonResponse;
    exports.jsx = jsx$1;
    exports.jsxDEV = jsxDEV$1;
    exports.jsxRuntime = jsx;
    exports.jsxRuntimeDEV = jsxDEV;
    exports.jsxs = jsxs;
    exports.localStorage = localStorage;
    exports.makeFocusable = makeFocusable;
    exports.makeUnfocusable = makeUnfocusable;
    exports.manageTabOrder = manageTabOrder;
    exports.measureDevTools = measureDevTools;
    exports.mount = mount;
    exports.nextTick = nextTick;
    exports.normalizeSlots = normalizeSlots;
    exports.ok = ok;
    exports.okjs = okjs;
    exports.onDestroyed = onDestroyed;
    exports.onDevToolsEvent = onDevToolsEvent;
    exports.onMounted = onMounted;
    exports.onPropsChanged = onPropsChanged;
    exports.onScopeDispose = onScopeDispose;
    exports.onUpdated = onUpdated;
    exports.parseOkjs = parseOkjs;
    exports.parseRouteDataPayload = parseRouteDataPayload;
    exports.patch = patch$1;
    exports.pluginManager = pluginManager;
    exports.post = post;
    exports.preloadModule = preloadModule;
    exports.preloadScript = preloadScript;
    exports.preloadStyle = preloadStyle;
    exports.prerenderFilePath = prerenderFilePath;
    exports.prerenderRoutes = prerenderRoutes;
    exports.prerenderRoutesToFiles = prerenderRoutesToFiles;
    exports.put = put;
    exports.reactive = reactive;
    exports.readStreamingPayloads = readStreamingPayloads;
    exports.recordDevToolsDependency = recordDevToolsDependency;
    exports.recordDevToolsError = recordDevToolsError;
    exports.register = register;
    exports.registerDevToolsInspector = registerDevToolsInspector;
    exports.registerDevToolsResource = registerDevToolsResource;
    exports.registerDirective = registerDirective;
    exports.registerDisposable = registerDisposable;
    exports.registerWebComponent = registerWebComponent;
    exports.removeStore = removeStore;
    exports.render = render;
    exports.renderHead = renderHead;
    exports.renderMeta = renderMeta$1;
    exports.renderOpenGraph = renderOpenGraph;
    exports.renderStatefulComponentToString = renderStatefulComponentToString;
    exports.renderTest = renderTest;
    exports.renderTitle = renderTitle;
    exports.renderToString = renderToString;
    exports.request = request;
    exports.resolveRSCFlight = resolveRSCFlight;
    exports.resolveSlot = resolveSlot;
    exports.resumeStreamingBoundary = resumeStreamingBoundary;
    exports.resumeStreamingBoundaryChunk = resumeStreamingBoundaryChunk;
    exports.rewriteAssetManifest = rewriteAssetManifest;
    exports.routeHref = routeHref;
    exports.router = router;
    exports.safeMethod = safeMethod;
    exports.sanitizeHTML = sanitizeHTML;
    exports.sanitizeInput = sanitizeInput;
    exports.sanitizeStyleValue = sanitizeStyleValue;
    exports.sanitizeURL = sanitizeURL;
    exports.securityMiddleware = securityMiddleware;
    exports.serverErrorResponse = serverErrorResponse;
    exports.serverMiddleware = serverMiddleware;
    exports.serverOnly = serverOnly;
    exports.sessionStorage = sessionStorage;
    exports.setAriaAttributes = setAriaAttributes;
    exports.setErrorReporter = setErrorReporter;
    exports.setMeta = setMeta;
    exports.setupComponent = setupComponent;
    exports.signWebhookPayload = signWebhookPayload;
    exports.skipToContent = skipToContent;
    exports.snapshot = snapshot;
    exports.state = state;
    exports.stop = stop;
    exports.textResponse = textResponse;
    exports.throttle = throttle;
    exports.trapFocus = trapFocus;
    exports.unbindHydratedComponent = unbindHydratedComponent;
    exports.unmount = unmount;
    exports.unregisterDirective = unregisterDirective;
    exports.updateComponentProps = updateComponentProps;
    exports.updateSecurityConfig = updateSecurityConfig;
    exports.useStore = useStore;
    exports.validateAccessibility = validateAccessibility;
    exports.validateBody = validateBody;
    exports.validateJSON = validateJSON;
    exports.validateSelector = validateSelector;
    exports.validateStorageKey = validateStorageKey;
    exports.vdomPatch = patch$1;
    exports.verifyWebhookSignature = verifyWebhookSignature;
    exports.waitFor = waitFor;
    exports.watch = watch;
    exports.watchEffect = watchEffect;
    exports.withCache = withCache;
    exports.withScope = withScope;

}));
//# sourceMappingURL=onekit.js.map
