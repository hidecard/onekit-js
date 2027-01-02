import { validateStorageKey, deepCloneSafe } from '../core/security.js';
import { emitDevToolsEvent, getDevToolsTargetId, getDevToolsEffectId, registerDevToolsResource, getDevToolsScopeId, clearDevToolsDependencies, disposeDevToolsResource, recordDevToolsDependency } from '../core/devtools.js';
import { getCurrentScope, onScopeDispose } from '../core/scope.js';

// Reactive State Management Module (Vue 3-style)
// Global state
const state = {};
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
function runCleanups(effectFn) {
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
function cleanup(effectFn) {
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
            runCleanups(effectFn);
            cleanup(effectFn);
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
    runCleanups(effectFn);
    emitDevToolsEvent({ type: 'reactive:effect', effectId: getDevToolsEffectId(effectFn), phase: 'stop' });
    cleanup(effectFn);
}
// Alias for effect
const autorun = effect;
function watch(source, callback, options = {}) {
    let getter;
    let oldValue;
    if (typeof source === 'string' || typeof source === 'symbol') {
        const key = source;
        getter = () => state[key];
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

export { autorun, batch, bind, computed, effect, nextTick, reactive, snapshot, stop, watch };
//# sourceMappingURL=reactive.js.map
