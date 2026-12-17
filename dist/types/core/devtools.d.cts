export type DevToolsEvent = {
    type: 'reactive:trigger';
    targetId: number;
    key: string;
    oldValue: unknown;
    newValue: unknown;
} | {
    type: 'reactive:effect';
    effectId: number;
    phase: 'run' | 'stop';
} | {
    type: 'router:navigation';
    phase: 'start' | 'success' | 'cancel' | 'error';
    to: string;
    from: string | null;
    route?: string;
    error?: unknown;
} | {
    type: 'component:lifecycle';
    componentId: number;
    name: string;
    phase: 'create' | 'mount' | 'update' | 'unmount';
} | {
    type: 'store:lifecycle';
    storeId: string;
    phase: 'create' | 'subscribe' | 'unsubscribe' | 'remove' | 'dispose';
    listenerCount?: number;
} | {
    type: 'scope:lifecycle';
    scopeId: number;
    phase: 'create' | 'dispose';
} | {
    type: 'resource:lifecycle';
    resourceId: number;
    ownerId: number | null;
    resourceType: 'effect' | 'watch' | 'listener' | 'async';
    phase: 'create' | 'dispose' | 'leak';
} | {
    type: 'performance:measure';
    name: string;
    duration: number;
    status: 'success' | 'error';
} | {
    type: 'runtime:error';
    context: string;
    error: {
        name: string;
        message: string;
        stack?: string;
    };
};
export type DevToolsEventType = DevToolsEvent['type'];
export type DevToolsListener = (event: DevToolsEvent) => void;
/** Restrict a subscription to specific event types. Omit for all events. */
export interface DevToolsSubscribeOptions {
    types?: readonly DevToolsEventType[];
}
/** Bounds and redaction applied by {@link devToolsSnapshot}. */
export interface DevToolsSnapshotOptions {
    /** Maximum object/array nesting kept before `'[MaxDepth]'`. Default 8. */
    maxDepth?: number;
    /** Maximum entries kept per object/array/Map/Set. Default 100. */
    maxEntries?: number;
    /** Maximum characters kept per string. Default 1024. */
    maxStringLength?: number;
    /** Extra key names (case/format-insensitive) whose values are redacted. */
    redactKeys?: readonly string[];
    /** Turn off secret redaction. Only for fully trusted local inspection. */
    disableRedaction?: boolean;
}
export declare const DEVTOOLS_SNAPSHOT_DEFAULTS: Required<Omit<DevToolsSnapshotOptions, 'redactKeys' | 'disableRedaction'>>;
/** Upper bound for `historySize`, however large a value is requested. */
export declare const DEVTOOLS_MAX_HISTORY_SIZE = 10000;
export interface DevToolsOptions {
    /**
     * Events kept in history. Non-finite values fall back to 100; the result
     * is clamped to 1..{@link DEVTOOLS_MAX_HISTORY_SIZE}.
     */
    historySize?: number;
    installGlobal?: boolean;
    globalName?: string;
    /** Snapshot bounds/redaction for history, listeners and inspectors. */
    snapshot?: DevToolsSnapshotOptions;
}
export interface DevToolsMetadata {
    enabled: boolean;
    historySize: number;
    eventCount: number;
    listenerCount: number;
    inspectorCount: number;
    profilerEntryCount: number;
}
export interface DevToolsResource {
    resourceId: number;
    ownerId: number | null;
    resourceType: 'effect' | 'watch' | 'listener' | 'async';
    createdAt: number;
}
export interface DevToolsDependency {
    effectId: number;
    targetId: number;
    key: string;
}
/** Aggregated `performance:measure` timings for one measure name. */
export interface DevToolsProfilerEntry {
    name: string;
    count: number;
    totalDuration: number;
    minDuration: number;
    maxDuration: number;
    averageDuration: number;
    lastDuration: number;
    successCount: number;
    errorCount: number;
    lastStatus: 'success' | 'error';
}
export interface DevToolsBridge {
    readonly enabled: boolean;
    subscribe(listener: DevToolsListener, options?: DevToolsSubscribeOptions): () => void;
    getHistory(): readonly DevToolsEvent[];
    clearHistory(): void;
    getMetadata(): DevToolsMetadata;
    getInspectors(): Record<string, unknown>;
    getResourceGraph(): readonly DevToolsResource[];
    getDependencyGraph(): readonly DevToolsDependency[];
    /** Per-name profiler aggregates recorded while DevTools is enabled. */
    getProfilerSummary(): readonly DevToolsProfilerEntry[];
    clearProfiler(): void;
    measure<T>(name: string, task: () => T): T;
    measure<T>(name: string, task: () => Promise<T>): Promise<T>;
    dispose(): void;
}
export declare function isDevToolsEnabled(): boolean;
export declare function enableDevTools(options?: DevToolsOptions): DevToolsBridge;
export declare function measureDevTools<T>(name: string, task: () => T): T;
export declare function measureDevTools<T>(name: string, task: () => Promise<T>): Promise<T>;
/**
 * Profiler aggregates for measures recorded while DevTools was enabled,
 * in first-seen name order. Returns detached copies.
 */
export declare function getDevToolsProfilerSummary(): readonly DevToolsProfilerEntry[];
export declare function clearDevToolsProfiler(): void;
export declare function recordDevToolsError(error: unknown, context?: string): void;
export declare function onDevToolsEvent(listener: DevToolsListener, options?: DevToolsSubscribeOptions): () => void;
export declare function getDevToolsTargetId(target: object): number;
export declare function getDevToolsScopeId(scope: object): number;
/**
 * Register a named inspector provider shown by `bridge.getInspectors()`.
 * Inspectors registered while DevTools is enabled are session inspectors
 * and are removed by `dispose()`; ones registered while disabled (the
 * built-in component/store inspectors) persist across dispose/re-enable.
 * Returns an unregister function for this provider.
 */
export declare function registerDevToolsInspector(name: string, provider: () => unknown): () => void;
export declare function getDevToolsEffectId(effect: Function): number;
export declare function registerDevToolsResource(resource: DevToolsResource): void;
export declare function disposeDevToolsResource(resourceId: number): void;
export declare function recordDevToolsDependency(effectId: number, targetId: number, key: string): void;
export declare function clearDevToolsDependencies(effectId: number): void;
export declare function getDependencyGraph(): readonly DevToolsDependency[];
export declare function getResourceGraph(): readonly DevToolsResource[];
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
export declare function devToolsSnapshot<T>(value: T, options?: DevToolsSnapshotOptions | WeakMap<object, unknown>): T;
export declare function emitDevToolsEvent(event: DevToolsEvent): void;
