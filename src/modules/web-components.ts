// Web Components Integration Module
import {
  ComponentDefinition,
  ComponentInstance,
  ComponentProps,
  PropDefinition,
  PropType,
  create,
  mount,
  destroy,
  register,
} from './component';

interface WebComponentOptions {
  /**
   * Customized built-in elements (`extends: 'button'`, used as
   * `<button is="...">`) are intentionally NOT supported: the element class
   * extends HTMLElement, so passing `extends` to `customElements.define`
   * could only fail with a cryptic browser TypeError. Registering with
   * `extends` therefore throws a clear error instead. Use an autonomous
   * custom element (a hyphenated tag name) instead.
   */
  extends?: string;
  observedAttributes?: string[];
}

const HTMLElementBase: any = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

/**
 * Anonymous component definitions (no `name`) still need a registry key for
 * `create()`. Generate a unique one per definition object so the same
 * definition reuses it instead of leaking a registry entry per element.
 */
const anonymousNames = new WeakMap<ComponentDefinition, string>();
let anonymousCounter = 0;

function resolveComponentName(componentDef: ComponentDefinition): string {
  if (componentDef.name) return componentDef.name;
  let name = anonymousNames.get(componentDef);
  if (!name) {
    anonymousCounter += 1;
    const suffix = Math.random().toString(36).slice(2, 8);
    name = `onekit-anonymous-${anonymousCounter}-${suffix}`;
    anonymousNames.set(componentDef, name);
  }
  return name;
}

function assertNoExtends(options: WebComponentOptions): void {
  if (options.extends) {
    throw new Error(
      `OneKit: registerWebComponent does not support the "extends" option ` +
      `(customized built-in elements such as extends: "${options.extends}"). ` +
      `Register an autonomous custom element with a hyphenated tag name instead.`
    );
  }
}

function propDefinitionFor(componentDef: ComponentDefinition, propName: string): PropDefinition | undefined {
  const def = componentDef.props?.[propName];
  if (def === undefined) return undefined;
  return typeof def === 'string' ? { type: def } : def;
}

function defaultFor(propDef: PropDefinition | undefined): unknown {
  if (!propDef || propDef.default === undefined) return undefined;
  return typeof propDef.default === 'function'
    ? (propDef.default as () => unknown)()
    : propDef.default;
}

function kebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Map an attribute name to a declared prop name (exact, then kebab-case). */
function propNameForAttribute(componentDef: ComponentDefinition, attribute: string): string | undefined {
  const props = componentDef.props;
  if (!props) return undefined;
  if (Object.prototype.hasOwnProperty.call(props, attribute)) return attribute;
  return Object.keys(props).find((prop) => kebabCase(prop) === attribute.toLowerCase());
}

/**
 * Coerce an attribute string to the declared prop type. Attributes are
 * always strings (or null when removed), so without this a boolean prop
 * receiving `active="false"` would be the truthy string "false", a number
 * prop would stay a string, and removing an attribute would write null
 * instead of restoring the declared default.
 */
function coerceAttributeValue(
  componentDef: ComponentDefinition,
  propName: string,
  value: string | null
): unknown {
  const propDef = propDefinitionFor(componentDef, propName);

  if (value === null) {
    // Attribute removed: restore the declared default. A boolean with no
    // default falls back to false (absence means off); anything else is
    // simply absent.
    const fallback = defaultFor(propDef);
    if (fallback !== undefined) return fallback;
    const types = propDef?.type ? (Array.isArray(propDef.type) ? propDef.type : [propDef.type]) : [];
    return types.includes('boolean') ? false : undefined;
  }

  if (!propDef?.type) return value;

  const types: PropType[] = Array.isArray(propDef.type) ? propDef.type : [propDef.type];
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
        if (value.trim() === '') break;
        const parsed = Number(value);
        if (!Number.isNaN(parsed)) return parsed;
        break;
      }
      case 'object':
      case 'array': {
        try {
          const parsed: unknown = JSON.parse(value);
          if (type === 'array' && Array.isArray(parsed)) return parsed;
          if (type === 'object' && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
          }
        } catch {
          // Not JSON for this type; try the next declared type.
        }
        break;
      }
      case 'function':
      case 'symbol':
        // Cannot be expressed as an attribute string.
        break;
      default:
        break;
    }
  }

  // No declared type could represent the attribute value (e.g. count="abc"
  // for a number prop): fall back to the default rather than writing a
  // wrongly-typed value into props.
  return defaultFor(propDef);
}

export class OneKitWebComponent extends HTMLElementBase {
  private componentInstance: ComponentInstance | null = null;
  private readonly componentDef: ComponentDefinition;
  private readonly componentName: string;
  private readonly shadow: ShadowRoot;
  /** Props/state snapshot taken on disconnect so a move keeps its data. */
  private savedProps: ComponentProps | null = null;
  private savedState: Record<string, unknown> | null = null;

  constructor(componentDef: ComponentDefinition, options: WebComponentOptions = {}) {
    super();
    assertNoExtends(options);
    this.componentDef = componentDef;
    this.componentName = resolveComponentName(componentDef);

    // Reuse an existing shadow root if a subclass already attached one.
    this.shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });

    register(this.componentName, componentDef);
    this.createAndMount();
  }

  private createAndMount(): void {
    if (this.componentInstance) return;

    // Current attributes win over the disconnect snapshot; both are coerced
    // through the prop definitions so reconnecting does not resurrect raw
    // attribute strings.
    const props: ComponentProps = { ...(this.savedProps ?? {}) };
    if (typeof this.getAttribute === 'function') {
      const attributeNames = new Set<string>([
        ...Object.keys(this.componentDef.props ?? {}),
        ...Object.keys(this.componentDef.props ?? {}).map(kebabCase),
      ]);
      attributeNames.forEach((attribute) => {
        const propName = propNameForAttribute(this.componentDef, attribute);
        if (!propName) return;
        const value = this.getAttribute(attribute);
        if (value !== null) {
          props[propName] = coerceAttributeValue(this.componentDef, propName, value);
        }
      });
    }

    this.componentInstance = create(this.componentName, props);
    if (!this.componentInstance) return;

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

  connectedCallback(): void {
    // Moving an element in the DOM fires disconnected + connected. The
    // instance was destroyed on disconnect, so recreate and remount it
    // instead of leaving the element blank. On first connect the
    // constructor already mounted it and this is a no-op.
    this.createAndMount();
  }

  disconnectedCallback(): void {
    if (this.componentInstance) {
      this.savedProps = { ...this.componentInstance.props };
      this.savedState = { ...this.componentInstance.state };
      destroy(this.componentInstance);
      this.componentInstance = null;
    }
  }

  attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
    const propName = propNameForAttribute(this.componentDef, name);
    if (!this.componentInstance) {
      // Changed while disconnected: keep the snapshot in sync; the value is
      // also re-read from the element on reconnect.
      this.savedProps = this.savedProps ?? {};
      if (propName) {
        this.savedProps[propName] = coerceAttributeValue(this.componentDef, propName, newValue);
      } else {
        this.savedProps[name] = newValue;
      }
      return;
    }
    if (!this.componentInstance.props) return;

    if (propName) {
      this.componentInstance.props[propName] =
        coerceAttributeValue(this.componentDef, propName, newValue);
    } else {
      // Undeclared observed attribute: preserve the raw string / null.
      this.componentInstance.props[name] = newValue;
    }
    this.componentInstance.update?.();
  }

  // Get observed attributes from component props
  static get observedAttributes(): string[] {
    return [];
  }
}

export function registerWebComponent(name: string, componentDef: ComponentDefinition, options: WebComponentOptions = {}): void {
  assertNoExtends(options);

  if (!name.includes('-')) {
    throw new Error(
      `OneKit: registerWebComponent name "${name}" is not a valid custom element name; ` +
      `it must contain a hyphen (e.g. "my-component").`
    );
  }

  if (typeof customElements === 'undefined') {
    // SSR / non-DOM environment: registration is a no-op, as before.
    return;
  }

  if (customElements.get(name)) {
    // Custom elements can never be redefined. Warn loudly instead of
    // silently keeping the first definition (the old behavior made a
    // second registration look like it worked while v1 kept rendering).
    console.warn(
      `OneKit: custom element "${name}" is already registered; ` +
      `keeping the existing definition and ignoring this registration.`
    );
    return;
  }

  // Create custom element class
  class CustomWebComponent extends OneKitWebComponent {
    constructor() {
      super(componentDef, options);
    }

    static get observedAttributes(): string[] {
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

  customElements.define(name, CustomWebComponent as unknown as CustomElementConstructor);
}

// JSX-like syntax helper (simplified)
export function jsx(tag: string | Function, props: Record<string, unknown> | null, ...children: unknown[]): unknown {
  if (typeof tag === 'function') {
    // Component function
    return tag({ ...props, children });
  }

  // Regular element
  return {
    tag,
    props: props || {},
    children
  };
}

// Export JSX pragma for TypeScript
export const jsxDEV = jsx;
export const Fragment = 'fragment';
