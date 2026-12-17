// Reactive State Management Module (Vue 3-style)
import { deepCloneSafe, validateStorageKey } from '../core/security';
import { emitDevToolsEvent, getDevToolsEffectId, getDevToolsTargetId, getDevToolsScopeId, registerDevToolsResource, disposeDevToolsResource, recordDevToolsDependency, clearDevToolsDependencies } from '../core/devtools';
import { getCurrentScope, onScopeDispose } from '../core/scope';

interface ReactiveObject {
  [key: string]: unknown;
}

interface Watcher {
  callback: (newValue: unknown, oldValue: unknown, property: string | symbol) => void;
  property: string | symbol;
}

export interface ComputedRef<T = unknown> {
  readonly value: T;
  readonly __isComputed: true;
}

type EffectCleanup = () => void;
type RegisterCleanup = (cleanup: EffectCleanup) => void;

interface EffectFn {
  (): void;
  deps: Set<EffectFn>[];
  cleanups: EffectCleanup[];
  options?: EffectOptions;
  stopped?: boolean;
  children?: Set<EffectFn>;
  rerunRequested?: boolean;
  isComputed?: boolean;
}

export interface EffectOptions {
  lazy?: boolean;
  scheduler?: (fn: EffectFn) => void;
}

// Global state
const state: ReactiveObject = {};
const watchers: { [key: string]: Watcher[] } = {};

// Dependency tracking
const targetMap = new WeakMap<object, Map<string | symbol, Set<EffectFn>>>();
const proxyCache = new WeakMap<object, object>();
const proxySet = new WeakSet<object>();
const rawMap = new WeakMap<object, object>();
const ITERATE_KEY = Symbol('onekit.iterate');
let activeEffect: EffectFn | null = null;
const effectStack: EffectFn[] = [];

// Batch updates
let batchDepth = 0;
const updateQueue = new Set<EffectFn>();
let isFlushing = false;

function queueJob(job: EffectFn) {
  if (!updateQueue.has(job)) {
    updateQueue.add(job);
    if (!isFlushing) {
      isFlushing = true;
      queueMicrotask(flushJobs);
    }
  }
}

function flushJobs() {
  if (isFlushing && updateQueue.size === 0) { isFlushing = false; return; }
  const jobs = Array.from(updateQueue);
  updateQueue.clear();
  let firstError: unknown;
  for (const job of jobs) {
    if (job.stopped) continue;
    try { job(); } catch (error) { if (firstError === undefined) firstError = error; }
  }
  isFlushing = false;
  if (firstError !== undefined) throw firstError;
}

// Plain effects and watchers are deferred until the outermost trigger has
// finished invalidating every computed, so diamond dependencies never expose
// intermediate inconsistent values. An effect triggered only through
// computeds is skipped when every computed value is unchanged.
interface PendingEffect {
  direct: boolean;
  computeds: Set<() => boolean>;
}
const pendingEffects = new Map<EffectFn, PendingEffect>();
const computedCheckers = new WeakMap<object, () => boolean>();
let triggerDepth = 0;
let flushingPending = false;

function flushPendingEffects() {
  if (flushingPending) return;
  flushingPending = true;
  let firstError: unknown;
  try {
    while (pendingEffects.size > 0) {
      const entries = Array.from(pendingEffects.entries());
      pendingEffects.clear();
      for (const [effectFn, pending] of entries) {
        if (effectFn.stopped) continue;
        if (!pending.direct && pending.computeds.size > 0) {
          let changed = false;
          for (const checkChanged of pending.computeds) {
            if (checkChanged()) changed = true;
          }
          if (!changed) continue;
        }
        try {
          if (effectFn.options?.scheduler) {
            effectFn.options.scheduler(effectFn);
          } else if (batchDepth > 0) {
            queueJob(effectFn);
          } else {
            effectFn();
          }
        } catch (error) {
          if (firstError === undefined) firstError = error;
        }
      }
    }
  } finally {
    flushingPending = false;
  }
  if (firstError !== undefined) throw firstError;
}

function runCleanups(effectFn: EffectFn) {
  const callbacks = effectFn.cleanups.splice(0);
  callbacks.forEach(callback => {
    try {
      callback();
    } catch (error) {
      console.error('OneKit effect cleanup failed:', error);
    }
  });
}

function cleanup(effectFn: EffectFn) {
  clearDevToolsDependencies(getDevToolsEffectId(effectFn));
  effectFn.deps.forEach(dep => dep.delete(effectFn));
  effectFn.deps.length = 0;
}

function track(target: object, key: string | symbol) {
  if (!activeEffect || activeEffect.stopped) return;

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

function isArrayIndex(key: string | symbol): boolean {
  return typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key);
}

function trigger(target: object, key: string | symbol, oldValue?: unknown, newValue?: unknown) {
  emitDevToolsEvent({
    type: 'reactive:trigger',
    targetId: getDevToolsTargetId(target),
    key: String(key),
    oldValue,
    newValue
  });
  const depsMap = targetMap.get(target);
  if (!depsMap) return;

  const effectsToRun = new Set<EffectFn>();
  depsMap.get(key)?.forEach(effect => effectsToRun.add(effect));

  // Array index additions change length, while shortening an array invalidates
  // effects that read removed indexes. The implicit length write performed by
  // push/splice is not consistently observable through a Proxy set trap.
  if (Array.isArray(target)) {
    if (isArrayIndex(key) && Number(key) >= (target as unknown[]).length - 1) {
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

  if (effectsToRun.size === 0) return;
  const checker = key === 'value' ? computedCheckers.get(target) : undefined;
  triggerDepth += 1;
  try {
    effectsToRun.forEach(effect => {
      if (effect.stopped) return;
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
      if (checker) pending.computeds.add(checker);
      else pending.direct = true;
    });
  } finally {
    triggerDepth -= 1;
    if (triggerDepth === 0) flushPendingEffects();
  }
}

function isPlainObjectOrArray(value: object): boolean {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function reactive<T extends object>(obj: T): T {
  if (proxySet.has(obj)) return obj;
  if (!isPlainObjectOrArray(obj)) return obj;
  const cached = proxyCache.get(obj);
  if (cached) return cached as T;

  const proxy = new Proxy(obj, {
    get(target, key, receiver) {
      const result = Reflect.get(target, key, receiver);
      track(target, key);
      if (
        Array.isArray(target) &&
        typeof result === 'function' &&
        ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'].includes(key as string)
      ) {
        // Mutators perform many internal writes; batch them so effects only
        // observe the final state, never intermediate sort/splice states.
        return (...args: unknown[]) => batch(() => (result as Function).apply(receiver, args));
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
        if (!hadKey) trigger(target, ITERATE_KEY);
        if (watchers[key as string]) {
          watchers[key as string].forEach(watcher => {
            watcher.callback(rawValue, oldValue, watcher.property);
          });
        }
      } else if (!hadKey) {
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
        if (Array.isArray(target) && isArrayIndex(key)) trigger(target, 'length');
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

export function computed<T>(getter: () => T): ComputedRef<T> {
  let value: T;
  let hasValue = false;
  let dirty = true;

  const recompute = (): boolean => {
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
  }) as EffectFn;
  effectFn.isComputed = true;

  const computedRef = {
    get value() {
      if (dirty) recompute();
      track(computedRef, 'value');
      return value;
    },
    __isComputed: true as const
  };
  computedCheckers.set(computedRef, () => (dirty ? recompute() : false));

  return computedRef;
}

export function effect(
  fn: (onCleanup?: RegisterCleanup) => void,
  options: EffectOptions = {}
): () => void {
  const effectFn: EffectFn = (() => {
    if (effectFn.stopped) return;
    if (effectStack.includes(effectFn)) {
      effectFn.rerunRequested = true;
      return;
    }
    let iterations = 0;
    let result: unknown;
    do {
      effectFn.rerunRequested = false;
      // Nested effects from the previous run are owned by this effect:
      // stop them before rerunning so they cannot leak across reruns.
      if (effectFn.children) {
        Array.from(effectFn.children).forEach(child => stop(child));
        effectFn.children.clear();
      }
      emitDevToolsEvent({ type: 'reactive:effect', effectId: getDevToolsEffectId(effectFn), phase: 'run' });
      runCleanups(effectFn);
      cleanup(effectFn);
      try {
        effectStack.push(effectFn);
        activeEffect = effectFn;
        const registerCleanup: RegisterCleanup = callback => {
          if (!effectFn.stopped) effectFn.cleanups.push(callback);
        };
        result = fn(registerCleanup);
      } finally {
        effectStack.pop();
        activeEffect = effectStack[effectStack.length - 1] || null;
      }
      iterations += 1;
      if (effectFn.rerunRequested && iterations >= 100) {
        throw new Error('[OneKit] Maximum recursive effect updates exceeded (100); an effect is triggering itself unconditionally');
      }
    } while (effectFn.rerunRequested && !effectFn.stopped);
    return result;
  }) as EffectFn;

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

export function stop(runner: () => void): void {
  const effectFn = runner as EffectFn;
  if (effectFn.children) {
    Array.from(effectFn.children).forEach(child => stop(child));
    effectFn.children.clear();
  }
  effectFn.stopped = true;
  runCleanups(effectFn);
  emitDevToolsEvent({ type: 'reactive:effect', effectId: getDevToolsEffectId(effectFn), phase: 'stop' });
  cleanup(effectFn);
}

// Alias for effect
export const autorun = effect;

export function watch(
  source: string | symbol | object | (() => unknown),
  callback: (newValue: unknown, oldValue: unknown, property?: string | symbol) => void,
  options: { deep?: boolean; immediate?: boolean } = {}
): () => void {
  let getter: () => unknown;
  let oldValue: unknown;

  if (typeof source === 'string' || typeof source === 'symbol') {
    const key = source;
    getter = () => state[key as string];
    // Backward compatibility
    if (!watchers[key as string]) {
      watchers[key as string] = [];
    }
    const watcher: Watcher = { callback: callback as any, property: key };
    watchers[key as string].push(watcher);
    return () => {
      const index = watchers[key as string].indexOf(watcher);
      if (index > -1) {
        watchers[key as string].splice(index, 1);
      }
    };
  } else if (typeof source === 'function') {
    const sourceGetter = source as () => unknown;
    getter = () => {
      const value = sourceGetter();
      return options.deep ? traverse(value, true) : value;
    };
  } else if (typeof source === 'object' && source !== null) {
    getter = () => {
      if (options.deep ?? true) return traverse(source, true);
      // Shallow: track the object's own keys without descending.
      for (const key of Object.keys(source as object)) {
        void (source as Record<string, unknown>)[key];
      }
      return source;
    };
  } else {
    throw new Error('Invalid watch source');
  }

  let stopped = false;
  const job = () => {
    if (stopped) return;
    const newValue = runner();
    const previousValue = oldValue;
    oldValue = newValue;
    callback(newValue, previousValue);
  };
  const queuedJob = (() => job()) as EffectFn;
  queuedJob.deps = [];
  queuedJob.cleanups = [];

  const runner = effect(getter, {
    lazy: true,
    scheduler: () => {
      if (stopped) return;
      if (batchDepth > 0) queueJob(queuedJob);
      else job();
    }
  });

  if (options.immediate) {
    job();
  } else {
    oldValue = runner();
  }

  return () => {
    stopped = true;
    queuedJob.stopped = true;
    stop(runner);
  };
}

function traverse(value: unknown, deep: boolean = false, seen = new Set<object>()): unknown {
  if (!deep || typeof value !== 'object' || value === null || seen.has(value)) {
    return value;
  }

  seen.add(value);
  if (Array.isArray(value)) {
    const array = value as unknown[];
    // Read length explicitly so deep watchers observe push/pop/splice even
    // when the mutation adds an index that did not exist during registration.
    for (let index = 0; index < array.length; index += 1) {
      traverse(array[index], true, seen);
    }
  } else {
    for (const key of Object.keys(value as object)) {
      traverse((value as Record<string, unknown>)[key], true, seen);
    }
  }

  return value;
}

export function batch<T>(fn: () => T): T {
  batchDepth += 1;
  try {
    return fn();
  } finally {
    batchDepth -= 1;
    if (batchDepth === 0) flushJobs();
  }
}

export function nextTick<T = void>(callback?: () => T): Promise<T | void> {
  return Promise.resolve().then(() => callback?.());
}

export function snapshot<T extends object>(obj: T): T {
  return deepCloneSafe(obj) as T;
}

export function bind(element: string | Element, reactiveObj: ReactiveObject, property: string, attribute: string = 'value'): void {
  const el = typeof element === 'string' ? document.querySelector(element) : element;
  if (!el) return;

  // Validate property to prevent prototype pollution
  if (!validateStorageKey(property)) {
    console.error('OneKit Security: Invalid property key (prototype pollution attempt blocked)');
    return;
  }

  // Set initial value
  const initialValue = reactiveObj[property];
  if (initialValue !== undefined) {
    (el as HTMLElement & Record<string, unknown>)[attribute] = initialValue;
  }

  el.addEventListener('input', function(this: HTMLElement) {
    // Sanitize input value
    let value = (this as HTMLElement & Record<string, unknown>)[attribute];
    if (typeof value === 'string') {
      // For text inputs, sanitize but preserve content
      value = value.replace(/\0/g, ''); // Remove null bytes
    }
    reactiveObj[property] = value;
  });

  watch(property, function(newValue: unknown) {
    // Sanitize output value for HTML attributes
    if (typeof newValue === 'string' && attribute === 'innerHTML') {
      (el as HTMLElement & Record<string, unknown>)[attribute] = newValue; // Note: sanitization should be handled by caller
    } else {
      (el as HTMLElement & Record<string, unknown>)[attribute] = newValue;
    }
  });
}
