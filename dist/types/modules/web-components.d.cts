import { ComponentDefinition } from './component.cjs';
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
declare const HTMLElementBase: any;
export declare class OneKitWebComponent extends HTMLElementBase {
    private componentInstance;
    private readonly componentDef;
    private readonly componentName;
    private readonly shadow;
    /** Props/state snapshot taken on disconnect so a move keeps its data. */
    private savedProps;
    private savedState;
    constructor(componentDef: ComponentDefinition, options?: WebComponentOptions);
    private createAndMount;
    connectedCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void;
    static get observedAttributes(): string[];
}
export declare function registerWebComponent(name: string, componentDef: ComponentDefinition, options?: WebComponentOptions): void;
export declare function jsx(tag: string | Function, props: Record<string, unknown> | null, ...children: unknown[]): unknown;
export declare const jsxDEV: typeof jsx;
export declare const Fragment = "fragment";
export {};
