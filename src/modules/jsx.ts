// OKJS - OneKit JavaScript Template Syntax Module
import { createElement, VNode } from './vdom';
import { ComponentDefinition, StatefulComponentFactory, create, register } from './component';

export interface OKJSElement {
  tag: string | Function;
  props: Record<string, unknown>;
  children: (OKJSElement | string | number | boolean | null | undefined)[];
}

/* ------------------------------------------------------------------ */
/* JSX typing                                                          */
/*                                                                     */
/* These types describe what the runtime already accepts: intrinsic   */
/* HTML tags with attributes/events/children/key/ref, function         */
/* components receiving props (plus children), and custom-element      */
/* string tags via the loose `h()` fallback overload. The global JSX   */
/* namespace lets plain `.tsx` files type-check without importing      */
/* anything; the exported `JSX` namespace is what TypeScript's         */
/* automatic runtime (`jsxImportSource: "@zepalang/onekit-js"`) looks for in     */
/* `@zepalang/onekit-js/jsx-runtime`, which re-exports it.                       */
/* ------------------------------------------------------------------ */

/** A reconciliation key. Only strings and numbers are stored on a VNode. */
export type JSXKey = string | number;

/** Anything that may appear as a JSX child. */
export type JSXChild = VNode | string | number | boolean | null | undefined;
export type JSXChildren = JSXChild | readonly JSXChildren[];

/** Callback ref (called with the element, then `null`) or object ref. */
export type JSXRef<T extends Element = Element> =
  | ((element: T | null) => void)
  | { current: T | null };

export type JSXEventHandler<E extends Event = Event, T extends Element = Element> =
  (event: E & { currentTarget: T }) => void;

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
  // Events (runtime registers them case-insensitively, e.g. onClick -> click)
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
export type FunctionComponent<P extends Record<string, unknown> = Record<string, unknown>> =
  (props: P & { children?: JSXChildren; key?: JSXKey }) => VNode | string | number | boolean | null | undefined;

export type JSXElementType = string | FunctionComponent<any> | StatefulComponentFactory;

/** Props a component tag receives, with `key`/`children` always allowed. */
export type ComponentPropsWithChildren<P> = P & { children?: JSXChildren; key?: JSXKey; ref?: JSXRef };

/** Source location passed to `jsxDEV` by dev JSX transforms. */
export interface JSXDevSource {
  fileName?: string;
  lineNumber?: number;
  columnNumber?: number;
}

/** Namespace TypeScript's automatic JSX runtime looks up on the runtime module. */
export namespace JSX {
  export type Element = VNode;
  export type ElementType = JSXElementType;
  export interface ElementAttributesProperty { props: Record<string, unknown>; }
  export interface ElementChildrenAttribute { children: Record<string, unknown>; }
  export interface IntrinsicAttributes { key?: JSXKey; }
  export interface IntrinsicElements extends JSXIntrinsicElements {}
}

declare global {
  namespace JSX {
    type Element = VNode;
    type ElementType = JSXElementType;
    interface ElementAttributesProperty { props: Record<string, unknown>; }
    interface ElementChildrenAttribute { children: Record<string, unknown>; }
    interface IntrinsicAttributes { key?: JSXKey; }
    interface IntrinsicElements extends JSXIntrinsicElements {}
  }
}

// OKJS template parser - custom syntax: [tag attr="value"]content[/tag]
export function okjs(template: TemplateStringsArray, ...values: unknown[]): OKJSElement | VNode {
  const source = template.raw.reduce((output, chunk, index) => output + chunk + (index < values.length ? String(values[index] ?? '') : ''), '');
  const parsed = parseOKJSTemplate(source);
  return createVNodeFromOKJS(parsed);
}

// Parse OKJS template string into AST-like structure
function parseOKJSTemplate(template: string): OKJSElement {
  // Simple parser for [tag attr="value"]content[/tag] syntax
  const regex = /\[(\w+)(?:\s+([^\/\]]*?))?\](.*?)\[\/(\w+)\]/gs;
  const selfClosingRegex = /\[(\w+)(?:\s+([^\/\]]*?))?\s*\/\]/g;

  let result: OKJSElement = { tag: 'div', props: {}, children: [] };
  // Handle self-closing tags
  template = template.replace(selfClosingRegex, (_match, tag, attrs) => {
    const props = parseAttributes(attrs || '');
    const element: OKJSElement = { tag, props, children: [] };
    result.children.push(element);
    return '';
  });

  // Handle regular tags
  let match;
  while ((match = regex.exec(template)) !== null) {
    const [, openTag, attrs, content, closeTag] = match;

    if (openTag !== closeTag) {
      throw new Error(`OKJS: Mismatched tags: ${openTag} and ${closeTag}`);
    }

    const props = parseAttributes(attrs || '');
    const children = parseContent(content);

    const element: OKJSElement = { tag: openTag, props, children };
    result.children.push(element);
  }

  // If no tags found, treat as text content
  if (result.children.length === 0) {
    result.children = [template];
  }

  return result;
}

// Parse attributes string into props object
function parseAttributes(attrsStr: string): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const attrRegex = /(\w+)="([^"]*)"/g;
  let match;

  while ((match = attrRegex.exec(attrsStr)) !== null) {
    const [, key, value] = match;
    props[key] = value;
  }

  return props;
}

// Parse content string into children array
function parseContent(content: string): (OKJSElement | string)[] {
  const children: (OKJSElement | string)[] = [];
  const parts = content.split(/(\[.*?\])/);

  for (const part of parts) {
    if (part.trim()) {
      if (part.startsWith('[') && part.endsWith(']')) {
        // Nested element
        const nested = parseOKJSTemplate(part);
        children.push(nested);
      } else {
        // Text content
        children.push(part.trim());
      }
    }
  }

  return children;
}

// Create VNode from OKJS element
function createVNodeFromOKJS(element: OKJSElement): VNode {
  if (typeof element.tag === 'function') {
    // Component
    const componentProps = { ...element.props, children: element.children };
    const instance = create(element.tag.name, componentProps);
    return instance as any;
  }

  // Regular element
  const validChildren = element.children.filter(child => child !== null && child !== undefined && child !== false);
  return createElement(
    element.tag as string,
    element.props,
    ...validChildren.map(child =>
      typeof child === 'string' || typeof child === 'number' || typeof child === 'boolean' ? String(child) : createVNodeFromOKJS(child)
    )
  );
}

// Fragment support
export const Fragment = 'fragment' as const;

// Helper for creating components with OKJS
export function component(definition: ComponentDefinition): StatefulComponentFactory {
  const name = definition.name || 'anonymous';
  register(name, definition);
  const factory = ((props: Record<string, unknown> = {}) => create(name, props)) as StatefulComponentFactory;
  factory.__onekitStateful = true;
  factory.__onekitName = name;
  return factory;
}

function isValidKey(key: unknown): key is JSXKey {
  return typeof key === 'string' || typeof key === 'number';
}

/**
 * Shared automatic-runtime element creation: `children` is lifted out of
 * props, a string/number `key` argument wins over `props.key`, and any
 * non-string/number key is dropped instead of stored on the VNode.
 * The caller's props object is never mutated.
 */
export function createJSXElement<K extends keyof JSXIntrinsicElements>(
  type: K,
  props: JSXIntrinsicElements[K] | null,
  key?: JSXKey
): VNode;
export function createJSXElement<P extends Record<string, unknown>>(
  type: FunctionComponent<P> | StatefulComponentFactory,
  props: ComponentPropsWithChildren<P> | null,
  key?: JSXKey
): VNode;
export function createJSXElement(
  type: string | Function,
  props: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  key?: JSXKey
): VNode;
export function createJSXElement(
  type: string | Function,
  props: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  key?: unknown
): VNode {
  const { children, ...rest } = props ?? {};
  if (isValidKey(key)) rest.key = key;
  else if (!isValidKey(rest.key)) delete rest.key;
  const childList = children === undefined ? [] : Array.isArray(children) ? children : [children];
  return createElement(type, rest, ...childList);
}

// JSX/hyperscript helper: support tagged OKJS templates, typed intrinsic
// tags, typed function components, custom-element string tags, and the
// legacy h(tag, primitiveChild) form.
export function h(template: TemplateStringsArray, ...values: unknown[]): VNode | OKJSElement;
export function h<K extends keyof JSXIntrinsicElements>(
  tag: K,
  props?: JSXIntrinsicElements[K] | null,
  ...children: JSXChildren[]
): VNode;
export function h<P extends Record<string, unknown>>(
  tag: FunctionComponent<P>,
  props?: ComponentPropsWithChildren<P> | null,
  ...children: JSXChildren[]
): VNode;
export function h(tag: string | Function, child: JSXChild, ...children: JSXChildren[]): VNode;
export function h(
  tag: string | Function,
  props?: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  ...children: unknown[]
): VNode;
export function h(
  tagOrTemplate: string | TemplateStringsArray | Function,
  propsOrValue?: unknown,
  ...children: unknown[]
): VNode | OKJSElement {
  if (Array.isArray(tagOrTemplate) && 'raw' in tagOrTemplate) {
    return okjs(tagOrTemplate as TemplateStringsArray, propsOrValue, ...children);
  }
  const isProps = propsOrValue !== null
    && typeof propsOrValue === 'object'
    && !Array.isArray(propsOrValue)
    && !('tag' in (propsOrValue as Record<string, unknown>) && 'children' in (propsOrValue as Record<string, unknown>));
  if (!isProps) {
    // Legacy h(tag, child, ...children); null/undefined mean "no props".
    const leading = propsOrValue === null || propsOrValue === undefined ? [] : [propsOrValue];
    return createElement(tagOrTemplate as string | Function, {}, ...leading, ...children);
  }
  const props = propsOrValue as Record<string, unknown> & { children?: unknown; key?: unknown };
  if (children.length === 0 && props.children !== undefined) {
    // Runtime-style props: children live in props, not in varargs.
    return createJSXElement(tagOrTemplate as string | Function, props);
  }
  if (!isValidKey(props.key) && props.key !== undefined) {
    const { key: _dropped, children: _ignored, ...rest } = props;
    return createElement(tagOrTemplate as string | Function, rest, ...children);
  }
  if (props.children !== undefined) {
    const { children: _ignored, ...rest } = props;
    return createElement(tagOrTemplate as string | Function, rest, ...children);
  }
  return createElement(tagOrTemplate as string | Function, props, ...children);
}

/**
 * Dual-purpose `jsx`: hyperscript `jsx(tag, props, ...children)` and
 * automatic-runtime `jsx(type, propsWithChildren, key)` are both accepted.
 * The runtime form is recognized by a `children` prop; without one, extra
 * arguments are children. Use `jsxDEV`/`@zepalang/onekit-js/jsx-runtime` when a key
 * must be passed for an element without children.
 */
export function jsx<K extends keyof JSXIntrinsicElements>(
  type: K,
  props: JSXIntrinsicElements[K] | null,
  key?: JSXKey
): VNode;
export function jsx<K extends keyof JSXIntrinsicElements>(
  tag: K,
  props: JSXIntrinsicElements[K] | null,
  ...children: JSXChildren[]
): VNode;
export function jsx<P extends Record<string, unknown>>(
  type: FunctionComponent<P> | StatefulComponentFactory,
  props: ComponentPropsWithChildren<P> | null,
  key?: JSXKey
): VNode;
export function jsx(
  type: string | Function,
  props: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  ...childrenOrKey: unknown[]
): VNode;
export function jsx(
  type: string | Function,
  props: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  ...childrenOrKey: unknown[]
): VNode {
  if (props && typeof props === 'object' && 'children' in props) {
    const key = childrenOrKey.length === 1 && isValidKey(childrenOrKey[0]) ? childrenOrKey[0] : undefined;
    return createJSXElement(type, props, key);
  }
  return h(type, props, ...childrenOrKey);
}

/**
 * Development automatic-runtime entry point:
 * `jsxDEV(type, props, key, isStaticChildren, source, self)`.
 * The dev-only arguments are accepted and ignored at runtime.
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
  props: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  key?: JSXKey,
  isStaticChildren?: boolean,
  source?: JSXDevSource,
  self?: unknown
): VNode;
export function jsxDEV(
  type: string | Function,
  props: (Record<string, unknown> & { children?: unknown; key?: unknown }) | null,
  key?: unknown,
  _isStaticChildren?: boolean,
  _source?: JSXDevSource,
  _self?: unknown
): VNode {
  return createJSXElement(type, props, isValidKey(key) ? key : undefined);
}
