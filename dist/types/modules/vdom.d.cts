export interface VNodeProps {
    [key: string]: unknown;
}
export interface VNode {
    tag: string | Function;
    props: VNodeProps;
    children: (VNode | string)[];
    key?: string | number;
}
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
