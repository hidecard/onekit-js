import { VNode } from './vdom.cjs';
import { ComponentDefinition, StatefulComponentFactory } from './component.cjs';
export interface OKJSElement {
    tag: string | Function;
    props: Record<string, unknown>;
    children: (OKJSElement | string | number | boolean | null | undefined)[];
}
/** A reconciliation key. Only strings and numbers are stored on a VNode. */
export type JSXKey = string | number;
/** Anything that may appear as a JSX child. */
export type JSXChild = VNode | string | number | boolean | null | undefined;
export type JSXChildren = JSXChild | readonly JSXChildren[];
/** Callback ref (called with the element, then `null`) or object ref. */
export type JSXRef<T extends Element = Element> = ((element: T | null) => void) | {
    current: T | null;
};
export type JSXEventHandler<E extends Event = Event, T extends Element = Element> = (event: E & {
    currentTarget: T;
}) => void;
export type JSXStyle = string | Partial<CSSStyleDeclaration> | Record<string, string | number | undefined>;
/** Attributes and events shared by every intrinsic HTML element. */
export interface HTMLAttributes<T extends Element = HTMLElement> {
    key?: JSXKey;
    ref?: JSXRef<T>;
    children?: JSXChildren;
    id?: string;
    class?: string;
    className?: string;
    style?: JSXStyle;
    title?: string;
    lang?: string;
    dir?: 'ltr' | 'rtl' | 'auto' | (string & {});
    hidden?: boolean;
    tabIndex?: number;
    role?: string;
    slot?: string;
    accessKey?: string;
    contentEditable?: boolean | 'true' | 'false' | 'plaintext-only';
    draggable?: boolean;
    spellCheck?: boolean;
    translate?: 'yes' | 'no';
    inputMode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url';
    enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send';
    nonce?: string;
    part?: string;
    is?: string;
    itemScope?: boolean;
    itemType?: string;
    itemProp?: string;
    itemId?: string;
    itemRef?: string;
    /** `aria-*` and `data-*` attributes pass through to the DOM. */
    [key: `aria-${string}`]: string | boolean | undefined;
    [key: `data-${string}`]: string | number | boolean | undefined;
    onClick?: JSXEventHandler<MouseEvent, T>;
    onDoubleClick?: JSXEventHandler<MouseEvent, T>;
    onMouseDown?: JSXEventHandler<MouseEvent, T>;
    onMouseUp?: JSXEventHandler<MouseEvent, T>;
    onMouseMove?: JSXEventHandler<MouseEvent, T>;
    onMouseOver?: JSXEventHandler<MouseEvent, T>;
    onMouseOut?: JSXEventHandler<MouseEvent, T>;
    onMouseEnter?: JSXEventHandler<MouseEvent, T>;
    onMouseLeave?: JSXEventHandler<MouseEvent, T>;
    onContextMenu?: JSXEventHandler<MouseEvent, T>;
    onWheel?: JSXEventHandler<WheelEvent, T>;
    onKeyDown?: JSXEventHandler<KeyboardEvent, T>;
    onKeyUp?: JSXEventHandler<KeyboardEvent, T>;
    onKeyPress?: JSXEventHandler<KeyboardEvent, T>;
    onFocus?: JSXEventHandler<FocusEvent, T>;
    onBlur?: JSXEventHandler<FocusEvent, T>;
    onChange?: JSXEventHandler<Event, T>;
    onInput?: JSXEventHandler<Event, T>;
    onSubmit?: JSXEventHandler<SubmitEvent, T>;
    onReset?: JSXEventHandler<Event, T>;
    onInvalid?: JSXEventHandler<Event, T>;
    onSelect?: JSXEventHandler<Event, T>;
    onScroll?: JSXEventHandler<Event, T>;
    onLoad?: JSXEventHandler<Event, T>;
    onError?: JSXEventHandler<Event, T>;
    onPointerDown?: JSXEventHandler<PointerEvent, T>;
    onPointerUp?: JSXEventHandler<PointerEvent, T>;
    onPointerMove?: JSXEventHandler<PointerEvent, T>;
    onPointerOver?: JSXEventHandler<PointerEvent, T>;
    onPointerOut?: JSXEventHandler<PointerEvent, T>;
    onPointerEnter?: JSXEventHandler<PointerEvent, T>;
    onPointerLeave?: JSXEventHandler<PointerEvent, T>;
    onPointerCancel?: JSXEventHandler<PointerEvent, T>;
    onTouchStart?: JSXEventHandler<TouchEvent, T>;
    onTouchEnd?: JSXEventHandler<TouchEvent, T>;
    onTouchMove?: JSXEventHandler<TouchEvent, T>;
    onTouchCancel?: JSXEventHandler<TouchEvent, T>;
    onDragStart?: JSXEventHandler<DragEvent, T>;
    onDragEnd?: JSXEventHandler<DragEvent, T>;
    onDragOver?: JSXEventHandler<DragEvent, T>;
    onDragEnter?: JSXEventHandler<DragEvent, T>;
    onDragLeave?: JSXEventHandler<DragEvent, T>;
    onDrop?: JSXEventHandler<DragEvent, T>;
    onCopy?: JSXEventHandler<ClipboardEvent, T>;
    onCut?: JSXEventHandler<ClipboardEvent, T>;
    onPaste?: JSXEventHandler<ClipboardEvent, T>;
    onAnimationStart?: JSXEventHandler<AnimationEvent, T>;
    onAnimationEnd?: JSXEventHandler<AnimationEvent, T>;
    onAnimationIteration?: JSXEventHandler<AnimationEvent, T>;
    onTransitionEnd?: JSXEventHandler<TransitionEvent, T>;
    onToggle?: JSXEventHandler<Event, T>;
}
export interface AnchorHTMLAttributes extends HTMLAttributes<HTMLAnchorElement> {
    href?: string;
    target?: string;
    rel?: string;
    download?: string | boolean;
    hreflang?: string;
    type?: string;
    referrerPolicy?: string;
    ping?: string;
}
export interface ButtonHTMLAttributes extends HTMLAttributes<HTMLButtonElement> {
    type?: 'submit' | 'reset' | 'button';
    disabled?: boolean;
    name?: string;
    value?: string | number;
    form?: string;
    formAction?: string;
    formMethod?: string;
    formNoValidate?: boolean;
    formTarget?: string;
    autoFocus?: boolean;
}
export interface InputHTMLAttributes extends HTMLAttributes<HTMLInputElement> {
    type?: string;
    value?: string | number;
    defaultValue?: string | number;
    checked?: boolean;
    defaultChecked?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    required?: boolean;
    name?: string;
    placeholder?: string;
    autoComplete?: string;
    autoFocus?: boolean;
    min?: string | number;
    max?: string | number;
    step?: string | number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    multiple?: boolean;
    accept?: string;
    alt?: string;
    src?: string;
    list?: string;
    size?: number;
    form?: string;
    formAction?: string;
    formMethod?: string;
    formNoValidate?: boolean;
    formTarget?: string;
}
export interface TextareaHTMLAttributes extends HTMLAttributes<HTMLTextAreaElement> {
    value?: string | number;
    defaultValue?: string | number;
    name?: string;
    placeholder?: string;
    disabled?: boolean;
    readOnly?: boolean;
    required?: boolean;
    rows?: number;
    cols?: number;
    maxLength?: number;
    minLength?: number;
    wrap?: 'hard' | 'soft' | 'off';
    autoComplete?: string;
    autoFocus?: boolean;
    form?: string;
}
export interface SelectHTMLAttributes extends HTMLAttributes<HTMLSelectElement> {
    value?: string | number | readonly string[];
    name?: string;
    disabled?: boolean;
    required?: boolean;
    multiple?: boolean;
    size?: number;
    autoComplete?: string;
    autoFocus?: boolean;
    form?: string;
}
export interface OptionHTMLAttributes extends HTMLAttributes<HTMLOptionElement> {
    value?: string | number;
    label?: string;
    disabled?: boolean;
    selected?: boolean;
}
export interface FormHTMLAttributes extends HTMLAttributes<HTMLFormElement> {
    action?: string;
    method?: string;
    name?: string;
    target?: string;
    encType?: string;
    autoComplete?: string;
    noValidate?: boolean;
    rel?: string;
}
export interface LabelHTMLAttributes extends HTMLAttributes<HTMLLabelElement> {
    htmlFor?: string;
    for?: string;
    form?: string;
}
export interface ImgHTMLAttributes extends HTMLAttributes<HTMLImageElement> {
    src?: string;
    alt?: string;
    width?: number | string;
    height?: number | string;
    srcSet?: string;
    sizes?: string;
    loading?: 'eager' | 'lazy';
    decoding?: 'async' | 'auto' | 'sync';
    crossOrigin?: 'anonymous' | 'use-credentials' | '';
    referrerPolicy?: string;
    useMap?: string;
    isMap?: boolean;
}
export interface MediaHTMLAttributes<T extends HTMLMediaElement = HTMLMediaElement> extends HTMLAttributes<T> {
    src?: string;
    autoPlay?: boolean;
    controls?: boolean;
    loop?: boolean;
    muted?: boolean;
    preload?: 'none' | 'metadata' | 'auto' | '';
    crossOrigin?: 'anonymous' | 'use-credentials' | '';
    onPlay?: JSXEventHandler<Event, T>;
    onPause?: JSXEventHandler<Event, T>;
    onEnded?: JSXEventHandler<Event, T>;
    onTimeUpdate?: JSXEventHandler<Event, T>;
    onVolumeChange?: JSXEventHandler<Event, T>;
    onCanPlay?: JSXEventHandler<Event, T>;
    onLoadedData?: JSXEventHandler<Event, T>;
    onLoadedMetadata?: JSXEventHandler<Event, T>;
}
export interface VideoHTMLAttributes extends MediaHTMLAttributes<HTMLVideoElement> {
    poster?: string;
    width?: number | string;
    height?: number | string;
    playsInline?: boolean;
    disablePictureInPicture?: boolean;
}
export interface SourceHTMLAttributes extends HTMLAttributes<HTMLSourceElement> {
    src?: string;
    srcSet?: string;
    sizes?: string;
    media?: string;
    type?: string;
    width?: number | string;
    height?: number | string;
}
export interface TrackHTMLAttributes extends HTMLAttributes<HTMLTrackElement> {
    src?: string;
    kind?: string;
    srcLang?: string;
    label?: string;
    default?: boolean;
}
export interface LinkHTMLAttributes extends HTMLAttributes<HTMLLinkElement> {
    href?: string;
    rel?: string;
    type?: string;
    media?: string;
    sizes?: string;
    crossOrigin?: 'anonymous' | 'use-credentials' | '';
    integrity?: string;
    referrerPolicy?: string;
    as?: string;
    disabled?: boolean;
}
export interface MetaHTMLAttributes extends HTMLAttributes<HTMLMetaElement> {
    name?: string;
    content?: string;
    charset?: string;
    httpEquiv?: string;
    property?: string;
}
export interface ScriptHTMLAttributes extends HTMLAttributes<HTMLScriptElement> {
    src?: string;
    type?: string;
    async?: boolean;
    defer?: boolean;
    crossOrigin?: 'anonymous' | 'use-credentials' | '';
    integrity?: string;
    referrerPolicy?: string;
    noModule?: boolean;
}
export interface TableCellHTMLAttributes extends HTMLAttributes<HTMLTableCellElement> {
    colSpan?: number;
    rowSpan?: number;
    headers?: string;
    scope?: string;
    abbr?: string;
}
export interface DetailsHTMLAttributes extends HTMLAttributes<HTMLDetailsElement> {
    open?: boolean;
    name?: string;
}
export interface DialogHTMLAttributes extends HTMLAttributes<HTMLDialogElement> {
    open?: boolean;
}
export interface ProgressHTMLAttributes extends HTMLAttributes<HTMLProgressElement> {
    value?: number;
    max?: number;
}
export interface MeterHTMLAttributes extends HTMLAttributes<HTMLMeterElement> {
    value?: number;
    min?: number;
    max?: number;
    low?: number;
    high?: number;
    optimum?: number;
}
export interface CanvasHTMLAttributes extends HTMLAttributes<HTMLCanvasElement> {
    width?: number | string;
    height?: number | string;
}
export interface IframeHTMLAttributes extends HTMLAttributes<HTMLIFrameElement> {
    src?: string;
    srcDoc?: string;
    name?: string;
    width?: number | string;
    height?: number | string;
    sandbox?: string;
    allow?: string;
    allowFullScreen?: boolean;
    loading?: 'eager' | 'lazy';
    referrerPolicy?: string;
    title?: string;
}
export interface FieldsetHTMLAttributes extends HTMLAttributes<HTMLFieldSetElement> {
    disabled?: boolean;
    name?: string;
    form?: string;
}
export interface OutputHTMLAttributes extends HTMLAttributes<HTMLOutputElement> {
    htmlFor?: string;
    for?: string;
    name?: string;
    form?: string;
}
export interface TimeHTMLAttributes extends HTMLAttributes<HTMLTimeElement> {
    dateTime?: string;
}
export interface DataHTMLAttributes extends HTMLAttributes<HTMLDataElement> {
    value?: string | number;
}
export interface QuoteHTMLAttributes extends HTMLAttributes<HTMLQuoteElement> {
    cite?: string;
}
export interface InsDelHTMLAttributes extends HTMLAttributes<HTMLModElement> {
    cite?: string;
    dateTime?: string;
}
export interface LiHTMLAttributes extends HTMLAttributes<HTMLLIElement> {
    value?: number;
}
export interface OlHTMLAttributes extends HTMLAttributes<HTMLOListElement> {
    reversed?: boolean;
    start?: number;
    type?: string;
}
export interface MapHTMLAttributes extends HTMLAttributes<HTMLMapElement> {
    name?: string;
}
export interface AreaHTMLAttributes extends HTMLAttributes<HTMLAreaElement> {
    alt?: string;
    coords?: string;
    shape?: string;
    href?: string;
    target?: string;
    rel?: string;
    download?: string | boolean;
}
export interface ObjectHTMLAttributes extends HTMLAttributes<HTMLObjectElement> {
    data?: string;
    type?: string;
    name?: string;
    width?: number | string;
    height?: number | string;
    form?: string;
    useMap?: string;
}
export interface EmbedHTMLAttributes extends HTMLAttributes<HTMLEmbedElement> {
    src?: string;
    type?: string;
    width?: number | string;
    height?: number | string;
}
export interface ColHTMLAttributes extends HTMLAttributes<HTMLTableColElement> {
    span?: number;
}
export interface SVGAttributes extends HTMLAttributes<SVGSVGElement> {
    viewBox?: string;
    xmlns?: string;
    width?: number | string;
    height?: number | string;
    fill?: string;
    stroke?: string;
    strokeWidth?: number | string;
    strokeLinecap?: string;
    strokeLinejoin?: string;
    d?: string;
    cx?: number | string;
    cy?: number | string;
    r?: number | string;
    x?: number | string;
    y?: number | string;
    x1?: number | string;
    y1?: number | string;
    x2?: number | string;
    y2?: number | string;
    points?: string;
    transform?: string;
    preserveAspectRatio?: string;
    [key: string]: unknown;
}
/** Intrinsic (lowercase) JSX tags and the props each accepts. */
export interface JSXIntrinsicElements {
    /** The `Fragment` constant's tag; renders its children without a wrapper. */
    fragment: HTMLAttributes;
    a: AnchorHTMLAttributes;
    abbr: HTMLAttributes;
    address: HTMLAttributes;
    area: AreaHTMLAttributes;
    article: HTMLAttributes;
    aside: HTMLAttributes;
    audio: MediaHTMLAttributes<HTMLAudioElement>;
    b: HTMLAttributes;
    base: LinkHTMLAttributes;
    bdi: HTMLAttributes;
    bdo: HTMLAttributes;
    blockquote: QuoteHTMLAttributes;
    body: HTMLAttributes<HTMLBodyElement>;
    br: HTMLAttributes<HTMLBRElement>;
    button: ButtonHTMLAttributes;
    canvas: CanvasHTMLAttributes;
    caption: HTMLAttributes;
    cite: HTMLAttributes;
    code: HTMLAttributes;
    col: ColHTMLAttributes;
    colgroup: ColHTMLAttributes;
    data: DataHTMLAttributes;
    datalist: HTMLAttributes<HTMLDataListElement>;
    dd: HTMLAttributes;
    del: InsDelHTMLAttributes;
    details: DetailsHTMLAttributes;
    dfn: HTMLAttributes;
    dialog: DialogHTMLAttributes;
    div: HTMLAttributes<HTMLDivElement>;
    dl: HTMLAttributes;
    dt: HTMLAttributes;
    em: HTMLAttributes;
    embed: EmbedHTMLAttributes;
    fieldset: FieldsetHTMLAttributes;
    figcaption: HTMLAttributes;
    figure: HTMLAttributes;
    footer: HTMLAttributes;
    form: FormHTMLAttributes;
    h1: HTMLAttributes<HTMLHeadingElement>;
    h2: HTMLAttributes<HTMLHeadingElement>;
    h3: HTMLAttributes<HTMLHeadingElement>;
    h4: HTMLAttributes<HTMLHeadingElement>;
    h5: HTMLAttributes<HTMLHeadingElement>;
    h6: HTMLAttributes<HTMLHeadingElement>;
    head: HTMLAttributes<HTMLHeadElement>;
    header: HTMLAttributes;
    hgroup: HTMLAttributes;
    hr: HTMLAttributes<HTMLHRElement>;
    html: HTMLAttributes<HTMLHtmlElement>;
    i: HTMLAttributes;
    iframe: IframeHTMLAttributes;
    img: ImgHTMLAttributes;
    input: InputHTMLAttributes;
    ins: InsDelHTMLAttributes;
    kbd: HTMLAttributes;
    label: LabelHTMLAttributes;
    legend: HTMLAttributes;
    li: LiHTMLAttributes;
    link: LinkHTMLAttributes;
    main: HTMLAttributes;
    map: MapHTMLAttributes;
    mark: HTMLAttributes;
    menu: HTMLAttributes;
    meta: MetaHTMLAttributes;
    meter: MeterHTMLAttributes;
    nav: HTMLAttributes;
    noscript: HTMLAttributes;
    object: ObjectHTMLAttributes;
    ol: OlHTMLAttributes;
    optgroup: OptionHTMLAttributes;
    option: OptionHTMLAttributes;
    output: OutputHTMLAttributes;
    p: HTMLAttributes<HTMLParagraphElement>;
    picture: HTMLAttributes;
    pre: HTMLAttributes<HTMLPreElement>;
    progress: ProgressHTMLAttributes;
    q: QuoteHTMLAttributes;
    rp: HTMLAttributes;
    rt: HTMLAttributes;
    ruby: HTMLAttributes;
    s: HTMLAttributes;
    samp: HTMLAttributes;
    script: ScriptHTMLAttributes;
    search: HTMLAttributes;
    section: HTMLAttributes;
    select: SelectHTMLAttributes;
    slot: HTMLAttributes<HTMLSlotElement>;
    small: HTMLAttributes;
    source: SourceHTMLAttributes;
    span: HTMLAttributes<HTMLSpanElement>;
    strong: HTMLAttributes;
    style: HTMLAttributes<HTMLStyleElement>;
    sub: HTMLAttributes;
    summary: HTMLAttributes;
    sup: HTMLAttributes;
    table: HTMLAttributes<HTMLTableElement>;
    tbody: HTMLAttributes<HTMLTableSectionElement>;
    td: TableCellHTMLAttributes;
    template: HTMLAttributes<HTMLTemplateElement>;
    textarea: TextareaHTMLAttributes;
    tfoot: HTMLAttributes<HTMLTableSectionElement>;
    th: TableCellHTMLAttributes;
    thead: HTMLAttributes<HTMLTableSectionElement>;
    time: TimeHTMLAttributes;
    title: HTMLAttributes<HTMLTitleElement>;
    tr: HTMLAttributes<HTMLTableRowElement>;
    track: TrackHTMLAttributes;
    u: HTMLAttributes;
    ul: HTMLAttributes<HTMLUListElement>;
    var: HTMLAttributes;
    video: VideoHTMLAttributes;
    wbr: HTMLAttributes;
    svg: SVGAttributes;
    path: SVGAttributes;
    circle: SVGAttributes;
    rect: SVGAttributes;
    line: SVGAttributes;
    polyline: SVGAttributes;
    polygon: SVGAttributes;
    ellipse: SVGAttributes;
    g: SVGAttributes;
    defs: SVGAttributes;
    use: SVGAttributes;
    text: SVGAttributes;
    tspan: SVGAttributes;
}
/** A function component: receives props (children included), returns a node. */
export type FunctionComponent<P extends Record<string, unknown> = Record<string, unknown>> = (props: P & {
    children?: JSXChildren;
    key?: JSXKey;
}) => VNode | string | number | boolean | null | undefined;
export type JSXElementType = string | FunctionComponent<any> | StatefulComponentFactory;
/** Props a component tag receives, with `key`/`children` always allowed. */
export type ComponentPropsWithChildren<P> = P & {
    children?: JSXChildren;
    key?: JSXKey;
    ref?: JSXRef;
};
/** Source location passed to `jsxDEV` by dev JSX transforms. */
export interface JSXDevSource {
    fileName?: string;
    lineNumber?: number;
    columnNumber?: number;
}
/** Namespace TypeScript's automatic JSX runtime looks up on the runtime module. */
export declare namespace JSX {
    type Element = VNode;
    type ElementType = JSXElementType;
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
declare global {
    namespace JSX {
        type Element = VNode;
        type ElementType = JSXElementType;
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
}
export declare function okjs(template: TemplateStringsArray, ...values: unknown[]): OKJSElement | VNode;
export declare const Fragment: "fragment";
export declare function component(definition: ComponentDefinition): StatefulComponentFactory;
/**
 * Shared automatic-runtime element creation: `children` is lifted out of
 * props, a string/number `key` argument wins over `props.key`, and any
 * non-string/number key is dropped instead of stored on the VNode.
 * The caller's props object is never mutated.
 */
export declare function createJSXElement<K extends keyof JSXIntrinsicElements>(type: K, props: JSXIntrinsicElements[K] | null, key?: JSXKey): VNode;
export declare function createJSXElement<P extends Record<string, unknown>>(type: FunctionComponent<P> | StatefulComponentFactory, props: ComponentPropsWithChildren<P> | null, key?: JSXKey): VNode;
export declare function createJSXElement(type: string | Function, props: (Record<string, unknown> & {
    children?: unknown;
    key?: unknown;
}) | null, key?: JSXKey): VNode;
export declare function h(template: TemplateStringsArray, ...values: unknown[]): VNode | OKJSElement;
export declare function h<K extends keyof JSXIntrinsicElements>(tag: K, props?: JSXIntrinsicElements[K] | null, ...children: JSXChildren[]): VNode;
export declare function h<P extends Record<string, unknown>>(tag: FunctionComponent<P>, props?: ComponentPropsWithChildren<P> | null, ...children: JSXChildren[]): VNode;
export declare function h(tag: string | Function, child: JSXChild, ...children: JSXChildren[]): VNode;
export declare function h(tag: string | Function, props?: (Record<string, unknown> & {
    children?: unknown;
    key?: unknown;
}) | null, ...children: unknown[]): VNode;
/**
 * Dual-purpose `jsx`: hyperscript `jsx(tag, props, ...children)` and
 * automatic-runtime `jsx(type, propsWithChildren, key)` are both accepted.
 * The runtime form is recognized by a `children` prop; without one, extra
 * arguments are children. Use `jsxDEV`/`@zepalang/onekit-js/jsx-runtime` when a key
 * must be passed for an element without children.
 */
export declare function jsx<K extends keyof JSXIntrinsicElements>(type: K, props: JSXIntrinsicElements[K] | null, key?: JSXKey): VNode;
export declare function jsx<K extends keyof JSXIntrinsicElements>(tag: K, props: JSXIntrinsicElements[K] | null, ...children: JSXChildren[]): VNode;
export declare function jsx<P extends Record<string, unknown>>(type: FunctionComponent<P> | StatefulComponentFactory, props: ComponentPropsWithChildren<P> | null, key?: JSXKey): VNode;
export declare function jsx(type: string | Function, props: (Record<string, unknown> & {
    children?: unknown;
    key?: unknown;
}) | null, ...childrenOrKey: unknown[]): VNode;
/**
 * Development automatic-runtime entry point:
 * `jsxDEV(type, props, key, isStaticChildren, source, self)`.
 * The dev-only arguments are accepted and ignored at runtime.
 */
export declare function jsxDEV<K extends keyof JSXIntrinsicElements>(type: K, props: JSXIntrinsicElements[K] | null, key?: JSXKey, isStaticChildren?: boolean, source?: JSXDevSource, self?: unknown): VNode;
export declare function jsxDEV<P extends Record<string, unknown>>(type: FunctionComponent<P> | StatefulComponentFactory, props: ComponentPropsWithChildren<P> | null, key?: JSXKey, isStaticChildren?: boolean, source?: JSXDevSource, self?: unknown): VNode;
export declare function jsxDEV(type: string | Function, props: (Record<string, unknown> & {
    children?: unknown;
    key?: unknown;
}) | null, key?: JSXKey, isStaticChildren?: boolean, source?: JSXDevSource, self?: unknown): VNode;
