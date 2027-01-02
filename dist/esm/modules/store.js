import { reactive, computed } from './reactive.js';
import { onScopeDispose } from '../core/scope.js';
import { registerDevToolsInspector, emitDevToolsEvent } from '../core/devtools.js';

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

export { addStorePlugin, createStore, createStoreRegistry, defineStore, getAllStores, removeStore, useStore };
//# sourceMappingURL=store.js.map
