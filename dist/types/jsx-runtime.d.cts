import type { VNode } from './modules/vdom.cjs';
import { Fragment, createJSXElement } from './modules/jsx.cjs';
import type { ComponentPropsWithChildren, FunctionComponent, JSXChildren, JSXDevSource, JSXIntrinsicElements, JSXKey, JSXRef } from './modules/jsx.cjs';
import type { StatefulComponentFactory } from './modules/component.cjs';
export { Fragment, createJSXElement };
export { h } from './modules/jsx.cjs';
export type { ComponentPropsWithChildren, FunctionComponent, HTMLAttributes, JSXChild, JSXChildren, JSXDevSource, JSXElementType, JSXEventHandler, JSXIntrinsicElements, JSXKey, JSXRef, JSXStyle, } from './modules/jsx.cjs';
/** Namespace TypeScript's automatic JSX runtime looks up on this module. */
export declare namespace JSX {
    type Element = VNode;
    type ElementType = import('./modules/jsx.cjs').JSXElementType;
    interface ElementAttributesProperty {
        props: Record<string, unknown>;
    }
    interface ElementChildrenAttribute {
        children: Record<string, unknown>;
    }
    interface IntrinsicAttributes {
        key?: JSXKey;
    }
    interface IntrinsicElements extends JSXIntrinsicElements {
    }
}
/** Loose runtime props shape, kept for existing callers. */
export type JSXRuntimeProps = Record<string, unknown> & {
    children?: JSXChildren | unknown;
    key?: JSXKey;
    ref?: JSXRef;
};
export declare function jsx<K extends keyof JSXIntrinsicElements>(type: K, props: JSXIntrinsicElements[K] | null, key?: JSXKey): VNode;
export declare function jsx<P extends Record<string, unknown>>(type: FunctionComponent<P> | StatefulComponentFactory, props: ComponentPropsWithChildren<P> | null, key?: JSXKey): VNode;
export declare function jsx(type: string | Function, props: JSXRuntimeProps | null, key?: JSXKey): VNode;
/** Static-children variant emitted for elements with multiple children. */
export declare const jsxs: typeof jsx;
/**
 * Development runtime: `jsxDEV(type, props, key, isStaticChildren, source, self)`.
 * Dev-only arguments are accepted and ignored; element creation matches `jsx`.
 */
export declare function jsxDEV<K extends keyof JSXIntrinsicElements>(type: K, props: JSXIntrinsicElements[K] | null, key?: JSXKey, isStaticChildren?: boolean, source?: JSXDevSource, self?: unknown): VNode;
export declare function jsxDEV<P extends Record<string, unknown>>(type: FunctionComponent<P> | StatefulComponentFactory, props: ComponentPropsWithChildren<P> | null, key?: JSXKey, isStaticChildren?: boolean, source?: JSXDevSource, self?: unknown): VNode;
export declare function jsxDEV(type: string | Function, props: JSXRuntimeProps | null, key?: JSXKey, isStaticChildren?: boolean, source?: JSXDevSource, self?: unknown): VNode;
export default jsx;
