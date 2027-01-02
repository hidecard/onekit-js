import { getDevToolsScopeId, emitDevToolsEvent } from './devtools.js';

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

export { disableScopeLeakWarnings, effectScope, enableScopeLeakWarnings, getActiveScopeDiagnostics, getCurrentScope, onScopeDispose, registerDisposable, withScope };
//# sourceMappingURL=scope.js.map
