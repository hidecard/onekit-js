// OneKit DevTools foundation: opt-in, browser/SSR-safe event inspection.
//
// Everything that leaves this module (history, listener events, inspector
// snapshots) passes through `devToolsSnapshot`: cycles become markers,
// secret-looking keys are redacted, and depth/breadth/string size are
// bounded, so inspecting app state can neither leak credentials nor blow
// up on huge or self-referential values.

export type DevToolsEvent =
  | {
      type: 'reactive:trigger';
      targetId: number;
      key: string;
      oldValue: unknown;
      newValue: unknown;
    }
  | {
      type: 'reactive:effect';
      effectId: number;
      phase: 'run' | 'stop';
    }
  | {
      type: 'router:navigation';
      phase: 'start' | 'success' | 'cancel' | 'error';
      to: string;
      from: string | null;
      route?: string;
      error?: unknown;
    }
  | {
      type: 'component:lifecycle';
      componentId: number;
      name: string;
      phase: 'create' | 'mount' | 'update' | 'unmount';
    }
  | {
      type: 'store:lifecycle';
      storeId: string;
      phase: 'create' | 'subscribe' | 'unsubscribe' | 'remove' | 'dispose';
      listenerCount?: number;
    }
  | {
      type: 'scope:lifecycle';
      scopeId: number;
      phase: 'create' | 'dispose';
    }
  | {
      type: 'resource:lifecycle';
      resourceId: number;
      ownerId: number | null;
      resourceType: 'effect' | 'watch' | 'listener' | 'async';
      phase: 'create' | 'dispose' | 'leak';
    }
  | {
      type: 'performance:measure';
      name: string;
      duration: number;
      status: 'success' | 'error';
    }
  | {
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

export const DEVTOOLS_SNAPSHOT_DEFAULTS: Required<Omit<DevToolsSnapshotOptions, 'redactKeys' | 'disableRedaction'>> = {
  maxDepth: 8,
  maxEntries: 100,
  maxStringLength: 1024,
};

/** Upper bound for `historySize`, however large a value is requested. */
export const DEVTOOLS_MAX_HISTORY_SIZE = 10000;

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

const DEFAULT_HISTORY_SIZE = 100;
const DEFAULT_GLOBAL_NAME = '__ONEKIT_DEVTOOLS__';
let enabled = false;
let historySize = DEFAULT_HISTORY_SIZE;
let nextTargetId = 1;
let nextEffectId = 1;
let installedGlobalName: string | null = null;
let snapshotOptions: DevToolsSnapshotOptions | undefined;
const targetIds = new WeakMap<object, number>();
const effectIds = new WeakMap<Function, number>();
interface ListenerRecord {
  listener: DevToolsListener;
  types: ReadonlySet<string> | null;
}
const listeners = new Set<ListenerRecord>();
const history: DevToolsEvent[] = [];
interface InspectorRecord {
  provider: () => unknown;
  /** Registered while enabled: removed by `dispose()`. Built-in inspectors
   * registered at import time (while disabled) survive dispose/re-enable. */
  session: boolean;
}
const inspectors = new Map<string, InspectorRecord>();
const resources = new Map<number, DevToolsResource>();
const dependencies = new Map<number, Map<string, DevToolsDependency>>();
const profiler = new Map<string, DevToolsProfilerEntry>();
const scopeIds = new WeakMap<object, number>();
let nextScopeId = 1;

function clampHistorySize(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_HISTORY_SIZE;
  return Math.min(DEVTOOLS_MAX_HISTORY_SIZE, Math.max(1, Math.floor(value)));
}

function addListener(listener: DevToolsListener, options?: DevToolsSubscribeOptions): () => void {
  const record: ListenerRecord = {
    listener,
    types: options?.types && options.types.length > 0 ? new Set(options.types) : null,
  };
  listeners.add(record);
  return () => { listeners.delete(record); };
}

export function isDevToolsEnabled(): boolean {
  return enabled;
}

export function enableDevTools(options: DevToolsOptions = {}): DevToolsBridge {
  enabled = true;
  historySize = clampHistorySize(options.historySize);
  snapshotOptions = options.snapshot;
  while (history.length > historySize) history.shift();

  const bridge: DevToolsBridge = {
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
      const result: Record<string, unknown> = {};
      inspectors.forEach((record, name) => {
        try { result[name] = devToolsSnapshot(record.provider(), snapshotOptions); } catch { result[name] = { error: 'inspector failed' }; }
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
    measure<T>(name: string, task: () => T | Promise<T>): T | Promise<T> {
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
        if (record.session) inspectors.delete(name);
      });
      if (installedGlobalName && typeof window !== 'undefined') {
        delete (window as unknown as Record<string, unknown>)[installedGlobalName];
      }
      installedGlobalName = null;
    }
  };

  if (options.installGlobal && typeof window !== 'undefined') {
    const globalName = options.globalName ?? DEFAULT_GLOBAL_NAME;
    if (installedGlobalName && installedGlobalName !== globalName) {
      delete (window as unknown as Record<string, unknown>)[installedGlobalName];
    }
    (window as unknown as Record<string, unknown>)[globalName] = bridge;
    installedGlobalName = globalName;
  }

  return bridge;
}

export function measureDevTools<T>(name: string, task: () => T): T;
export function measureDevTools<T>(name: string, task: () => Promise<T>): Promise<T>;
export function measureDevTools<T>(name: string, task: () => T | Promise<T>): T | Promise<T> {
  const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
  const startedAt = now();
  try {
    const result = task();
    if (result && typeof (result as Promise<T>).then === 'function') {
      return Promise.resolve(result).then(
        value => {
          emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'success' });
          return value;
        },
        error => {
          emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'error' });
          throw error;
        }
      );
    }
    emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'success' });
    return result;
  } catch (error) {
    emitDevToolsEvent({ type: 'performance:measure', name, duration: Math.max(0, now() - startedAt), status: 'error' });
    throw error;
  }
}

/**
 * Profiler aggregates for measures recorded while DevTools was enabled,
 * in first-seen name order. Returns detached copies.
 */
export function getDevToolsProfilerSummary(): readonly DevToolsProfilerEntry[] {
  return Array.from(profiler.values(), entry => ({ ...entry }));
}

export function clearDevToolsProfiler(): void {
  profiler.clear();
}

function recordProfilerMeasure(name: string, duration: number, status: 'success' | 'error'): void {
  if (!Number.isFinite(duration) || duration < 0) return;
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
  if (status === 'success') existing.successCount += 1;
  else existing.errorCount += 1;
  existing.lastStatus = status;
}

export function recordDevToolsError(error: unknown, context = 'Unknown'): void {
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

export function onDevToolsEvent(listener: DevToolsListener, options?: DevToolsSubscribeOptions): () => void {
  return addListener(listener, options);
}

export function getDevToolsTargetId(target: object): number {
  const existing = targetIds.get(target);
  if (existing) return existing;
  const id = nextTargetId++;
  targetIds.set(target, id);
  return id;
}

export function getDevToolsScopeId(scope: object): number {
  const existing = scopeIds.get(scope);
  if (existing) return existing;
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
export function registerDevToolsInspector(name: string, provider: () => unknown): () => void {
  const existing = inspectors.get(name);
  inspectors.set(name, { provider, session: existing ? existing.session : enabled });
  return () => {
    if (inspectors.get(name)?.provider === provider) inspectors.delete(name);
  };
}

export function getDevToolsEffectId(effect: Function): number {
  const existing = effectIds.get(effect);
  if (existing) return existing;
  const id = nextEffectId++;
  effectIds.set(effect, id);
  return id;
}

export function registerDevToolsResource(resource: DevToolsResource): void {
  if (!enabled) return;
  resources.set(resource.resourceId, resource);
}

export function disposeDevToolsResource(resourceId: number): void {
  resources.delete(resourceId);
  dependencies.delete(resourceId);
}

export function recordDevToolsDependency(effectId: number, targetId: number, key: string): void {
  if (!enabled) return;
  const effectDependencies = dependencies.get(effectId) ?? new Map<string, DevToolsDependency>();
  const dependency = { effectId, targetId, key };
  effectDependencies.set(`${targetId}:${key}`, dependency);
  dependencies.set(effectId, effectDependencies);
}

export function clearDevToolsDependencies(effectId: number): void {
  dependencies.delete(effectId);
}

export function getDependencyGraph(): readonly DevToolsDependency[] {
  return Array.from(dependencies.values()).flatMap(items => Array.from(items.values(), item => devToolsSnapshot(item, snapshotOptions)));
}

export function getResourceGraph(): readonly DevToolsResource[] {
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

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isSecretKey(key: string, extra: ReadonlySet<string>): boolean {
  const normalized = normalizeKey(key);
  if (!normalized) return false;
  if (extra.has(normalized)) return true;
  if (normalized === 'auth' || normalized === 'pwd') return true;
  return SECRET_KEY_PARTS.some(part => normalized.includes(part));
}

interface ResolvedSnapshotOptions {
  maxDepth: number;
  maxEntries: number;
  maxStringLength: number;
  redactKeys: ReadonlySet<string>;
  disableRedaction: boolean;
}

function resolveSnapshotOptions(options?: DevToolsSnapshotOptions): ResolvedSnapshotOptions {
  const bound = (value: number | undefined, fallback: number): number =>
    value === undefined || !Number.isFinite(value) ? fallback : Math.max(0, Math.floor(value));
  return {
    maxDepth: bound(options?.maxDepth, DEVTOOLS_SNAPSHOT_DEFAULTS.maxDepth),
    maxEntries: bound(options?.maxEntries, DEVTOOLS_SNAPSHOT_DEFAULTS.maxEntries),
    maxStringLength: bound(options?.maxStringLength, DEVTOOLS_SNAPSHOT_DEFAULTS.maxStringLength),
    redactKeys: new Set((options?.redactKeys ?? []).map(normalizeKey)),
    disableRedaction: options?.disableRedaction === true,
  };
}

function truncateString(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength)}…[truncated ${value.length - maxLength} chars]`;
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  // defineProperty so '__proto__' & friends become plain data properties
  // instead of mutating the snapshot's prototype.
  Object.defineProperty(target, key, {
    value, enumerable: true, writable: true, configurable: true,
  });
}

function sanitize(
  value: unknown,
  options: ResolvedSnapshotOptions,
  depth: number,
  ancestors: Set<object>
): unknown {
  if (typeof value === 'string') return truncateString(value, options.maxStringLength);
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '[NaN]';
    if (value === Number.POSITIVE_INFINITY) return '[Infinity]';
    if (value === Number.NEGATIVE_INFINITY) return '[-Infinity]';
    return value;
  }
  if (typeof value === 'bigint') return { __onekitType: 'BigInt', value: String(value) };
  if (typeof value === 'symbol') return `[${String(value)}]`;
  if (typeof value === 'function') {
    return `[Function ${(value as Function).name || 'anonymous'}]`;
  }
  if (value === null || typeof value !== 'object') return value;

  if (ancestors.has(value)) return '[Circular]';
  if (depth >= options.maxDepth) return '[MaxDepth]';

  if (value instanceof Date) {
    const time = value.getTime();
    return { __onekitType: 'Date', value: Number.isNaN(time) ? 'Invalid Date' : value.toISOString() };
  }
  if (value instanceof RegExp) return { __onekitType: 'RegExp', value: String(value) };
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
  if (value instanceof WeakMap) return { __onekitType: 'WeakMap' };
  if (value instanceof WeakSet) return { __onekitType: 'WeakSet' };
  if (typeof Node !== 'undefined' && value instanceof Node) {
    const node = value as Node & { tagName?: string; id?: string; className?: unknown };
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
    const view = value as ArrayBufferView & { length?: number };
    const result: Record<string, unknown> = {
      __onekitType: value.constructor?.name || 'TypedArray',
      byteLength: value.byteLength,
    };
    if (typeof view.length === 'number') {
      result.length = view.length;
      result.values = Array.from(
        (value as unknown as ArrayLike<number>),
        item => sanitize(item, options, depth + 1, ancestors)
      ).slice(0, options.maxEntries);
    }
    return result;
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const result: unknown[] = [];
      const kept = Math.min(value.length, options.maxEntries);
      for (let index = 0; index < kept; index += 1) {
        let item: unknown;
        try { item = value[index]; } catch { result.push('[Unreadable]'); continue; }
        result.push(sanitize(item, options, depth + 1, ancestors));
      }
      if (value.length > kept) result.push(`[Truncated ${value.length - kept} more]`);
      return result;
    }

    if (value instanceof Map) {
      const entries: unknown[] = [];
      let seen = 0;
      value.forEach((entryValue, entryKey) => {
        if (seen >= options.maxEntries) return;
        seen += 1;
        const redacted = !options.disableRedaction
          && typeof entryKey === 'string'
          && isSecretKey(entryKey, options.redactKeys);
        entries.push([
          sanitize(entryKey, options, depth + 1, ancestors),
          redacted ? '[Redacted]' : sanitize(entryValue, options, depth + 1, ancestors),
        ]);
      });
      if (value.size > seen) entries.push(`[Truncated ${value.size - seen} more]`);
      return { __onekitType: 'Map', entries };
    }

    if (value instanceof Set) {
      const values: unknown[] = [];
      let seen = 0;
      value.forEach(item => {
        if (seen >= options.maxEntries) return;
        seen += 1;
        values.push(sanitize(item, options, depth + 1, ancestors));
      });
      if (value.size > seen) values.push(`[Truncated ${value.size - seen} more]`);
      return { __onekitType: 'Set', values };
    }

    const result: Record<string, unknown> = {};
    const prototype = Object.getPrototypeOf(value) as object | null;
    if (prototype !== null && prototype !== Object.prototype) {
      const typeName = (value as object).constructor?.name;
      if (typeName && typeName !== 'Object') setOwn(result, '__onekitType', typeName);
    }
    const keys = Object.keys(value);
    const kept = keys.slice(0, options.maxEntries);
    kept.forEach(key => {
      if (!options.disableRedaction && isSecretKey(key, options.redactKeys)) {
        setOwn(result, key, '[Redacted]');
        return;
      }
      let property: unknown;
      try {
        property = (value as Record<string, unknown>)[key];
      } catch {
        setOwn(result, key, '[Unreadable]');
        return;
      }
      setOwn(result, key, sanitize(property, options, depth + 1, ancestors));
    });
    if (keys.length > kept.length) {
      setOwn(result, '__onekitTruncated', `[Truncated ${keys.length - kept.length} more]`);
    }
    return result;
  } finally {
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
export function devToolsSnapshot<T>(
  value: T,
  options?: DevToolsSnapshotOptions | WeakMap<object, unknown>
): T {
  const resolved = resolveSnapshotOptions(
    options instanceof WeakMap ? undefined : options
  );
  return sanitize(value, resolved, 0, new Set()) as T;
}

function cloneSanitized<T>(value: T): T {
  return sanitize(value, {
    maxDepth: Number.MAX_SAFE_INTEGER,
    maxEntries: Number.MAX_SAFE_INTEGER,
    maxStringLength: Number.MAX_SAFE_INTEGER,
    redactKeys: new Set(),
    disableRedaction: true,
  }, 0, new Set()) as T;
}

export function emitDevToolsEvent(event: DevToolsEvent): void {
  if (!enabled) return;
  if (event.type === 'performance:measure') {
    recordProfilerMeasure(event.name, event.duration, event.status);
  }
  // A trigger on a secret-named property must not leak its values even
  // though the event's own keys (`oldValue`/`newValue`) look harmless.
  const resolved = resolveSnapshotOptions(snapshotOptions);
  const source: DevToolsEvent = event.type === 'reactive:trigger'
    && !resolved.disableRedaction
    && isSecretKey(event.key, resolved.redactKeys)
    ? { ...event, oldValue: '[Redacted]', newValue: '[Redacted]' }
    : event;
  history.push(sanitize(source, resolved, 0, new Set()) as DevToolsEvent);
  while (history.length > historySize) history.shift();
  // Each listener receives its own sanitized copy: raw values never reach
  // listeners, and one listener mutating its event affects nobody else.
  Array.from(listeners).forEach(record => {
    if (record.types && !record.types.has(event.type)) return;
    try {
      record.listener(sanitize(source, resolved, 0, new Set()) as DevToolsEvent);
    } catch {
      // DevTools must never break application execution.
    }
  });
}
