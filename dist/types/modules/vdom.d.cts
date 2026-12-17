export interface VNodeProps {
    [key: string]: unknown;
}
export interface VNode {
    tag: string | Function;
    props: VNodeProps;
    children: (VNode | string)[];
    key?: string | number;
}
/** Record a listener attached outside the renderer (hydration) so patch cleanup can remove it. */
export declare function trackEventListener(element: Element, event: string, listener: EventListener): void;
/** Drop a tracked listener record when it still points at the given listener. */
export declare function untrackEventListener(element: Element, event: string, listener: EventListener): void;
export declare function hyphenateStyleKey(key: string): string;
/** Parse a style string into sanitized [property, value] declarations. */
export declare function parseStyleDeclarations(style: string): Array<[string, string]>;
/** Normalize an object or string style prop into sanitized declarations (SSR/client shared shape). */
export declare function styleDeclarations(value: unknown): Array<[string, string]>;
type RenderNode = Element | Text | DocumentFragment;
export declare function createElement(tag: string | Function, props?: VNodeProps, ...children: unknown[]): VNode;
export declare function render(vnode: VNode | string): RenderNode;
export declare function patch(parent: Element, newVNode: VNode | string, oldVNode?: VNode | string): void;
/**
 * Patch an existing root element in place (component update / hydration).
 * Returns the resulting element, which differs from the input only when the
 * tag or component identity changed.
 */
export declare function patchElement(element: Element, next: VNode | string, previous?: VNode | string): Element | null;
export {};
