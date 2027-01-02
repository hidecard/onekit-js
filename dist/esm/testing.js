import { render } from './modules/vdom.js';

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

export { cleanup, fireEvent, flush, renderTest, waitFor };
//# sourceMappingURL=testing.js.map
