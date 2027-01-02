// Automatic JSX runtime entry point (`jsxImportSource: "@zepalang/onekit-js"`).
// TypeScript looks for the `JSX` namespace exported from this module and
// calls `jsx`/`jsxs` (or `jsxDEV` in development) with
// `(type, props, key?)` — children arrive inside props.
import type { VNode } from './modules/vdom';
import { Fragment, createJSXElement } from './modules/jsx';
import type {
  ComponentPropsWithChildren,
  FunctionComponent,
  JSXChildren,
  JSXDevSource,
  JSXIntrinsicElements,
  JSXKey,
  JSXRef,
} from './modules/jsx';
import type { StatefulComponentFactory } from './modules/component';

export { Fragment, createJSXElement };
export { h } from './modules/jsx';
export type {
  ComponentPropsWithChildren,
  FunctionComponent,
  HTMLAttributes,
  JSXChild,
  JSXChildren,
  JSXDevSource,
  JSXElementType,
  JSXEventHandler,
  JSXIntrinsicElements,
  JSXKey,
  JSXRef,
  JSXStyle,
} from './modules/jsx';
/** Namespace TypeScript's automatic JSX runtime looks up on this module. */
export namespace JSX {
  export type Element = VNode;
  export type ElementType = import('./modules/jsx').JSXElementType;
  export interface ElementAttributesProperty { props: Record<string, unknown>; }
  export interface ElementChildrenAttribute { children: Record<string, unknown>; }
  export interface IntrinsicAttributes { key?: JSXKey; }
  export interface IntrinsicElements extends JSXIntrinsicElements {}
}

/** Loose runtime props shape, kept for existing callers. */
export type JSXRuntimeProps = Record<string, unknown> & {
  children?: JSXChildren | unknown;
  key?: JSXKey;
  ref?: JSXRef;
};

export function jsx<K extends keyof JSXIntrinsicElements>(
  type: K,
  props: JSXIntrinsicElements[K] | null,
  key?: JSXKey
): VNode;
export function jsx<P extends Record<string, unknown>>(
  type: FunctionComponent<P> | StatefulComponentFactory,
  props: ComponentPropsWithChildren<P> | null,
  key?: JSXKey
): VNode;
export function jsx(type: string | Function, props: JSXRuntimeProps | null, key?: JSXKey): VNode;
export function jsx(type: string | Function, props: JSXRuntimeProps | null, key?: unknown): VNode {
  return createJSXElement(type, props, typeof key === 'string' || typeof key === 'number' ? key : undefined);
}

/** Static-children variant emitted for elements with multiple children. */
export const jsxs: typeof jsx = jsx;

/**
 * Development runtime: `jsxDEV(type, props, key, isStaticChildren, source, self)`.
 * Dev-only arguments are accepted and ignored; element creation matches `jsx`.
 */
export function jsxDEV<K extends keyof JSXIntrinsicElements>(
  type: K,
  props: JSXIntrinsicElements[K] | null,
  key?: JSXKey,
  isStaticChildren?: boolean,
  source?: JSXDevSource,
  self?: unknown
): VNode;
export function jsxDEV<P extends Record<string, unknown>>(
  type: FunctionComponent<P> | StatefulComponentFactory,
  props: ComponentPropsWithChildren<P> | null,
  key?: JSXKey,
  isStaticChildren?: boolean,
  source?: JSXDevSource,
  self?: unknown
): VNode;
export function jsxDEV(
  type: string | Function,
  props: JSXRuntimeProps | null,
  key?: JSXKey,
  isStaticChildren?: boolean,
  source?: JSXDevSource,
  self?: unknown
): VNode;
export function jsxDEV(
  type: string | Function,
  props: JSXRuntimeProps | null,
  key?: unknown,
  _isStaticChildren?: boolean,
  _source?: JSXDevSource,
  _self?: unknown
): VNode {
  return createJSXElement(type, props, typeof key === 'string' || typeof key === 'number' ? key : undefined);
}

export default jsx;
