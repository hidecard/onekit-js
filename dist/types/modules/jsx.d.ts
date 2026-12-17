import { VNode } from './vdom.js';
import { ComponentDefinition, StatefulComponentFactory } from './component.js';
export interface OKJSElement {
    tag: string | Function;
    props: Record<string, unknown>;
    children: (OKJSElement | string | number | boolean | null | undefined)[];
}
export declare function okjs(template: TemplateStringsArray, ...values: unknown[]): OKJSElement | VNode;
export declare const Fragment = "fragment";
export declare function component(definition: ComponentDefinition): StatefulComponentFactory;
export declare function h(tagOrTemplate: string | TemplateStringsArray | Function, propsOrValue?: Record<string, unknown> | unknown, ...children: unknown[]): VNode | OKJSElement;
export declare const jsx: typeof h;
export declare const jsxDEV: typeof h;
