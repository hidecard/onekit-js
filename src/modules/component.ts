// Component System Module
import { sanitizeHTML } from '../core/security';
import { deepCloneSafe } from '../core/security';
import { compileTemplate } from './template';
import { reactive } from './reactive';
import { DisposableScope, effectScope } from '../core/scope';
import { emitDevToolsEvent, getDevToolsTargetId, registerDevToolsInspector } from '../core/devtools';
import { createErrorBoundary } from '../core/error-handler';
import type { VNode } from './vdom';
import { render as renderVNode, patchElement } from './vdom';
import { evaluateSafeExpression } from './expression';
import { registerComponentHost } from './component-host';

export interface ComponentProps {
  [key: string]: unknown;
}

export interface ComponentState {
  [key: string]: unknown;
}

export type PropType = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'function' | 'symbol';

export interface PropDefinition {
  type?: PropType | PropType[];
  required?: boolean;
  default?: unknown | (() => unknown);
  validator?: (value: unknown) => boolean;
}

export interface ComponentPropsDefinition {
  [key: string]: PropDefinition | PropType;
}

export type SlotValue = string | VNode | SlotValue[] | (() => SlotValue | SlotValue[]);

export interface ComponentDefinition {
  name?: string;
  props?: ComponentPropsDefinition;
  data?: () => ComponentState;
  /** Composition-style setup for concise state, methods, and lifecycle registration. */
  setup?: (props: ComponentProps) => ComponentState;
  template?: string;
  render?: (this: ComponentInstance) => string | VNode;
  methods?: { [key: string]: (...args: unknown[]) => unknown };
  inject?: string[];
  beforeCreate?: (this: ComponentInstance) => void;
  created?: (this: ComponentInstance) => void;
  beforeMount?: (this: ComponentInstance) => void;
  mounted?: (this: ComponentInstance) => void;
  beforeUpdate?: (this: ComponentInstance) => void;
  updated?: (this: ComponentInstance) => void;
  beforeUnmount?: (this: ComponentInstance) => void;
  unmounted?: (this: ComponentInstance) => void;
}

export interface ComponentInstance {
  name: string;
  props: ComponentProps;
  slots: { [key: string]: SlotValue };
  state: ComponentState;
  element: Element | null;
  mounted: boolean;
  listeners: unknown[];
  scope: DisposableScope;
  componentId: number;
  update: () => void;
  [key: string]: unknown;
}

export interface StatefulComponentFactory {
  (props?: ComponentProps): ComponentInstance | null;
  __onekitStateful?: true;
  __onekitName?: string;
}

const components: { [key: string]: ComponentDefinition } = {};
const componentInstances = new Map<Element, ComponentInstance>();
const destroyedInstances = new WeakSet<ComponentInstance>();
const previousVNodes = new WeakMap<ComponentInstance, VNode | string>();
const internalHooks = new WeakMap<ComponentInstance, { adoptHydrated: (element: Element) => void }>();
const legacyBindings = new WeakMap<Element, Set<string>>();

function destroyNestedInstances(root: Element, except?: Element): void {
  const nested: ComponentInstance[] = [];
  root.querySelectorAll('*').forEach((el) => {
    if (except && except.contains(el)) return;
    const instance = componentInstances.get(el);
    if (instance) nested.push(instance);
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
const lifecycleHooks = new WeakMap<ComponentInstance, {
  onMounted: (() => void)[];
  onUpdated: (() => void)[];
  onDestroyed: (() => void)[];
  onPropsChanged: ((newProps: ComponentProps, oldProps: ComponentProps) => void)[];
}>();

// Current component instance for composition API
let currentInstance: ComponentInstance | null = null;

// Props validation utilities
function validatePropType(value: unknown, type: PropType): boolean {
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

function validateProps(props: ComponentProps, propDefs: ComponentPropsDefinition, componentName: string): ComponentProps {
  const validatedProps: ComponentProps = {};
  const missingRequired: string[] = [];
  const typeErrors: string[] = [];

  // Process each prop definition
  for (const propName in propDefs) {
    const def = propDefs[propName];
    const propDef: PropDefinition = typeof def === 'string' ? { type: def } : def;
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
      (typeof window !== 'undefined' && (window as any).__ONEKIT_DEV__)) {

    if (missingRequired.length > 0) {
      console.warn(`[OneKit] Component "${componentName}": Missing required props: ${missingRequired.join(', ')}`);
    }

    if (typeErrors.length > 0) {
      console.warn(`[OneKit] Component "${componentName}": Prop validation errors:`, typeErrors);
    }
  }

  return validatedProps;
}

export function defineComponent(definition: ComponentDefinition): ComponentDefinition {
  return definition;
}

/** Resolve a named slot while preserving VNode, text, array, and lazy slot values. */
export function resolveSlot(instance: ComponentInstance, name = 'default', fallback: SlotValue = []): SlotValue {
  const value = instance.slots[name];
  if (value === undefined) return fallback;
  return typeof value === 'function' ? value() : value;
}

export function register(name: string, definition: ComponentDefinition): void {
  components[name] = definition;
}

/** Replace a registered component during HMR while preserving live state and props. */
export function hotUpdateComponent(name: string, definition: ComponentDefinition): number {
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
    if (!replacement) return;
    Object.assign(replacement.state, snapshot.state);
    replacement.update();
    if (parent && replacement.element && mounted) {
      mount(replacement, parent as Element | ShadowRoot);
      if (nextSibling && nextSibling.parentNode === parent) parent.insertBefore(replacement.element, nextSibling);
    }
  });
  return snapshots.length;
}

function isVNodeSlot(value: unknown): value is VNode {
  return Boolean(value && typeof value === 'object' && 'tag' in (value as Record<string, unknown>) && 'children' in (value as Record<string, unknown>));
}

/** Normalize explicit and JSX-style named children into predictable slot values. */
export function normalizeSlots(props: ComponentProps = {}, explicit: { [key: string]: SlotValue } = {}): { [key: string]: SlotValue } {
  const normalized: { [key: string]: SlotValue } = { ...explicit };
  const provided = props.slots;
  if (provided && typeof provided === 'object' && !Array.isArray(provided)) {
    Object.assign(normalized, provided as { [key: string]: SlotValue });
  }

  const children = props.children;
  if (Array.isArray(children)) {
    const defaults: SlotValue[] = [];
    children.forEach(child => {
      if (isVNodeSlot(child) && typeof child.props.slot === 'string') {
        const slotName = child.props.slot;
        const existing = normalized[slotName];
        normalized[slotName] = existing === undefined
          ? child
          : Array.isArray(existing) ? [...existing, child] : [existing, child];
      } else if (typeof child === 'string' || isVNodeSlot(child)) {
        defaults.push(child);
      }
    });
    if (defaults.length > 0 && normalized.default === undefined) normalized.default = defaults;
  } else if (children !== undefined && normalized.default === undefined) {
    normalized.default = children as SlotValue;
  }
  return normalized;
}

export function create(name: string, props: ComponentProps = {}, slots: { [key: string]: SlotValue } = {}): ComponentInstance | null {
  if (!components[name]) {
    console.error(`Component "${name}" not found`);
    return null;
  }

  const definition = components[name];
  const normalizedSlots = normalizeSlots(props, slots);

  // Validate and process props
  const validatedProps = definition.props ? validateProps(props, definition.props, name) : props;

  const instance: ComponentInstance = {
    name,
    props: reactive(validatedProps),
    scope: effectScope(true),
    componentId: getDevToolsTargetId({}),
    slots: normalizedSlots,
    state: reactive(definition.data ? deepCloneSafe(definition.data()) : {}),
    element: null,
    mounted: false,
    listeners: [],
    update: function() {} // Placeholder, will be overridden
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
      instance[method] = function(...args: any[]) {
        return definition.methods![method].call(instance, ...args);
      };
    });
  }

  // Unified update method for reactive updates
  instance.update = function() {
    if (destroyedInstances.has(this) || !this.element) return;
    definition.beforeUpdate?.call(this);

    if (definition.template) {
      // Adopt-compile onto the existing root so element identity (and keyed
      // retention) survives, with fresh directive bindings.
      const nextElement = renderTemplate(this.element);
      swapRootElement(this, nextElement);
    } else if (definition.render) {
      const rendered = definition.render.call(this);
      if (typeof rendered === 'string') {
        const html = sanitizeHTML(rendered);
        const wrapper = document.createElement('div');
        wrapper.innerHTML = html;
        const nextElement = wrapper.firstElementChild;
        if (nextElement) swapRootElement(this, nextElement);
        previousVNodes.delete(this);
      } else {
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
        } else {
          const renderedNode = renderVNode(rendered);
          if (renderedNode.nodeType === Node.ELEMENT_NODE) {
            swapRootElement(this, renderedNode as Element);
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
        if (!event) return;
        const targets = [this.element!, ...Array.from(this.element!.querySelectorAll(`[data-on-${method}]`))]
          .filter((el) => el.hasAttribute(`data-on-${method}`));
        targets.forEach((el: Element) => {
          let bound = legacyBindings.get(el);
          if (!bound) { bound = new Set(); legacyBindings.set(el, bound); }
          if (bound.has(method)) return;
          bound.add(method);
          el.addEventListener(event, (e) => {
            e.preventDefault();
            const methodFn = this[method];
            if (typeof methodFn === 'function') methodFn(e);
          });
        });
      });
    }

    emitDevToolsEvent({ type: 'component:lifecycle', componentId: this.componentId, name: this.name, phase: 'update' });
    definition.updated?.call(this);
    lifecycleHooks.get(this)?.onUpdated.forEach(hook => hook());
  };

  const swapRootElement = (instanceRef: ComponentInstance, nextElement: Element): void => {
    const previousElement = instanceRef.element;
    if (!previousElement || previousElement === nextElement) {
      instanceRef.element = nextElement;
      componentInstances.set(nextElement, instanceRef);
      return;
    }
    // Nested instances in the discarded subtree must not leak.
    destroyNestedInstances(previousElement, nextElement);
    const parent = previousElement.parentNode;
    if (parent) parent.replaceChild(nextElement, previousElement);
    componentInstances.delete(previousElement);
    componentInstances.set(nextElement, instanceRef);
    instanceRef.element = nextElement;
  };

  // Keep template effects/listeners in a replaceable child scope. Recompiling this
  // scope on update preserves ok-on/ok-model/ok-for behavior after root replacement.
  let templateScope: DisposableScope | null = null;
  let templateContext: Record<string, unknown> | null = null;

  const renderTemplate = (adoptRoot?: Element, preserveServerText = false): Element => {
    templateScope?.dispose();
    templateScope = effectScope(true);
    const context = templateContext ?? new Proxy({}, {
      get(_target, key: string | symbol) {
        if (key in instance.state) return instance.state[key as string];
        if (key in instance.props) return instance.props[key as string];
        if (key in instance && typeof key === 'string') return instance[key];
        if (key === '$slots') return instance.slots;
        return undefined;
      },
      has(_target, key: string | symbol) {
        return key in instance.state || key in instance.props || key in instance || key === '$slots';
      },
      set(_target, key: string | symbol, value: unknown) {
        if (typeof key !== 'string') return false;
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
    const compiled = templateScope.run(() => compileTemplate(definition.template!, context, adoptRoot, { preserveServerText }));
    if (compiled) return compiled;
    // Server structure could not be paired: compile fresh and morph the
    // server root's children/attributes, preserving the root identity.
    const fresh = templateScope.run(() => compileTemplate(definition.template!, context)) as Element;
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
  const renderBoundary = createErrorBoundary<Element>({
    fallback: (_error) => {
      const fallback = document.createElement('div');
      fallback.setAttribute('data-onekit-error-boundary', instance.name);
      fallback.textContent = 'OneKit component failed to render';
      return fallback;
    },
  });

  definition.created?.call(instance);

  if (typeof document !== 'undefined') instance.scope.run(() => {
    const boundaryResult = renderBoundary.render(() => {
    if (definition.template) {
      instance.element = renderTemplate();
    } else if (definition.render) {
      const rendered = definition.render.call(instance);
      if (typeof rendered === 'string') {
        const html = sanitizeHTML(rendered);
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = html;
        instance.element = tempDiv.firstElementChild as Element;
      } else {
        previousVNodes.set(instance, rendered);
        const renderedNode = renderVNode(rendered);
        instance.element = renderedNode.nodeType === Node.ELEMENT_NODE ? renderedNode as Element : null;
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
    adoptHydrated: (element: Element) => {
      if (definition.template) {
        const adopted = renderTemplate(element, true);
        if (adopted !== element) swapRootElement(instance, adopted);
        instance.element = element;
        componentInstances.set(element, instance);
      } else if (definition.render) {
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
        } else {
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

export function activate(component: ComponentInstance): void {
  if (component.mounted || destroyedInstances.has(component)) return;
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
export function bindHydratedComponent(component: ComponentInstance, element: Element, slots: { [key: string]: SlotValue } = {}): ComponentInstance {
  if (component.element && component.element !== element) {
    destroyNestedInstances(component.element, element);
    componentInstances.delete(component.element);
  }
  if (Object.keys(slots).length > 0) component.slots = normalizeSlots(component.props, slots);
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
export function unbindHydratedComponent(component: ComponentInstance): void {
  if (!component || destroyedInstances.has(component)) return;
  destroyedInstances.add(component);
  const element = component.element;
  const definition = components[component.name];
  definition?.beforeUnmount?.call(component);
  lifecycleHooks.get(component)?.onDestroyed.forEach(hook => hook());
  component.listeners.forEach((listener) => {
    if (typeof listener === 'object' && listener !== null && 'element' in listener && 'event' in listener && 'handler' in listener) {
      const { element: target, event, handler } = listener as { element: Element; event: string; handler: EventListener };
      target.removeEventListener(event, handler);
    }
  });
  if (element) componentInstances.delete(element);
  component.mounted = false;
  definition?.unmounted?.call(component);
  component.scope.dispose();
  component.element = null;
}

export function updateComponentProps(component: ComponentInstance, nextProps: ComponentProps): Element | null {
  const definition = components[component.name];
  const previousProps = { ...component.props };
  const validatedProps = definition?.props ? validateProps(nextProps, definition.props, component.name) : nextProps;
  Object.keys(component.props).forEach(key => {
    if (!(key in validatedProps)) delete component.props[key];
  });
  Object.assign(component.props, validatedProps);
  lifecycleHooks.get(component)?.onPropsChanged.forEach(hook => hook(component.props, previousProps));
  component.update();
  return component.element;
}

export function mount(component: ComponentInstance | string, target: string | Element | ShadowRoot): ComponentInstance | null {
  let comp: ComponentInstance | null;
  if (typeof component === 'string') {
    comp = create(component);
  } else {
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

export const unmount = destroy;

export function getInstance(element: Element): ComponentInstance | undefined {
  return componentInstances.get(element);
}

export function destroy(component: ComponentInstance): void {
  if (!component || destroyedInstances.has(component)) return;
  destroyedInstances.add(component);

  const definition = components[component.name];
  if (component.element) destroyNestedInstances(component.element);
  definition?.beforeUnmount?.call(component);

  const hooks = lifecycleHooks.get(component);
  hooks?.onDestroyed.forEach(hook => hook());

  if (component.element?.parentNode) {
    component.element.parentNode.removeChild(component.element);
  }

  component.listeners.forEach((listener) => {
    if (typeof listener === 'object' && listener !== null && 'element' in listener && 'event' in listener && 'handler' in listener) {
      const { element, event, handler } = listener as { element: Element; event: string; handler: EventListener };
      element.removeEventListener(event, handler);
    }
  });

  if (component.element) componentInstances.delete(component.element);
  const wasMounted = component.mounted;
  component.mounted = false;
  if (wasMounted) definition?.unmounted?.call(component);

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
export function renderStatefulComponentToString(
  name: string,
  props: ComponentProps = {},
): { kind: 'vnode'; vnode: VNode } | { kind: 'html'; html: string } | null {
  const definition = components[name];
  if (!definition) return null;
  const instance = create(name, props);
  if (!instance) return null;
  try {
    if (definition.template) {
      const context = new Proxy({}, {
        get(_target, key: string | symbol) {
          if (key in instance.state) return instance.state[key as string];
          if (key in instance.props) return instance.props[key as string];
          if (key in instance && typeof key === 'string') return instance[key];
          if (key === '$slots') return instance.slots;
          return undefined;
        },
        has(_target, key: string | symbol) {
          return key in instance.state || key in instance.props || key in instance || key === '$slots';
        },
      });
      const escape = (value: string) => value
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
  } finally {
    destroy(instance);
  }
}

// Composition API lifecycle hooks
export function onMounted(callback: () => void): void {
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

export function onUpdated(callback: () => void): void {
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

export function onDestroyed(callback: () => void): void {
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

export function onPropsChanged(callback: (newProps: ComponentProps, oldProps: ComponentProps) => void): void {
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
export function setupComponent(instance: ComponentInstance, setupFn: (props: ComponentProps) => ComponentState): ComponentState {
  const prevInstance = currentInstance;
  currentInstance = instance;

  try {
    return instance.scope.run(() => setupFn(instance.props));
  } finally {
    currentInstance = prevInstance;
  }
}

// Register with the vdom renderer host (breaks the component <-> vdom cycle).
registerComponentHost({ activate, destroy, updateComponentProps });
