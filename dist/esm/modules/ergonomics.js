import { computed, reactive, effect, stop } from './reactive.js';
import { register, create, mount, destroy, defineComponent } from './component.js';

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

export { createApp, derive, state, watchEffect };
//# sourceMappingURL=ergonomics.js.map
