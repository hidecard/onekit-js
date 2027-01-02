import { styleDeclarations, trackEventListener, untrackEventListener } from './vdom.js';
import { isSafeURL } from '../core/security.js';
import { renderStatefulComponentToString, create, bindHydratedComponent, unbindHydratedComponent } from './component.js';

// Server-Side Rendering (SSR) Support Module
let streamingBoundaryId = 0;
function createStreamingBoundary(content, fallback, options = {}) {
    const id = options.id ?? `okjs-boundary-${++streamingBoundaryId}`;
    return { __onekitStreamingBoundary: true, id, fallback, content };
}
function isStreamingBoundary(value) {
    return Boolean(value && typeof value === 'object' && value.__onekitStreamingBoundary === true);
}
function isThenable(value) {
    return Boolean(value && (typeof value === 'object' || typeof value === 'function')
        && typeof value.then === 'function');
}
/**
 * Clone a request context so renders never share mutable arrays/meta with the
 * caller, a previous render, or a concurrent request using the same object.
 */
function cloneSSRContext(context = {}) {
    return {
        head: context.head ? [...context.head] : undefined,
        body: context.body ? [...context.body] : undefined,
        styles: context.styles ? [...context.styles] : undefined,
        scripts: context.scripts ? [...context.scripts] : undefined,
        meta: context.meta ? { ...context.meta } : undefined,
    };
}
function createRenderState(context = {}) {
    return {
        context: cloneSSRContext(context),
        headInjected: false,
        bodyInjected: false,
        boundaryIds: new Set(),
    };
}
/**
 * Claim a boundary id for one render. The first boundary to use an id keeps
 * it verbatim; later duplicates in the same render get a numeric suffix
 * (`id-2`, `id-3`, ... skipping ids already taken, including explicit ones),
 * so a payload can never resume the wrong placeholder when duplicate-id
 * boundaries settle out of order. Ids are only deduped within a render:
 * separate renders/documents may reuse the same id.
 */
function claimStreamingBoundaryId(state, requestedId) {
    if (!state.boundaryIds.has(requestedId)) {
        state.boundaryIds.add(requestedId);
        return requestedId;
    }
    let suffix = 2;
    while (state.boundaryIds.has(`${requestedId}-${suffix}`))
        suffix += 1;
    const id = `${requestedId}-${suffix}`;
    state.boundaryIds.add(id);
    return id;
}
function contextHeadHtml(state) {
    if (state.headInjected)
        return '';
    state.headInjected = true;
    const { context } = state;
    let content = '';
    if (context.head?.length)
        content += context.head.join('\n');
    if (context.meta) {
        for (const [name, value] of Object.entries(context.meta)) {
            content += `<meta name="${escapeHtml(name)}" content="${escapeHtml(value)}">\n`;
        }
    }
    if (context.styles?.length) {
        content += context.styles.map(css => `<style>${escapeRawText(css, 'style')}</style>`).join('\n');
    }
    return content;
}
function contextBodyHtml(state) {
    if (state.bodyInjected)
        return '';
    state.bodyInjected = true;
    const { context } = state;
    let content = '';
    if (context.body?.length)
        content += context.body.join('\n');
    if (context.scripts?.length)
        content += context.scripts.join('\n');
    return content;
}
function contextNeedsHead(state) {
    const { context } = state;
    return Boolean(context.head?.length || context.styles?.length
        || (context.meta && Object.keys(context.meta).length > 0));
}
function contextNeedsBody(state) {
    const { context } = state;
    return Boolean(context.body?.length || context.scripts?.length);
}
// Server-side rendering function
function renderToString(vnode, context = {}) {
    const state = createRenderState(context);
    const html = renderVNode(vnode, state);
    return { html, context: state.context };
}
function renderChildren(node, state) {
    if (isSelfClosingTag(String(node.tag)))
        return '';
    const rawTextTag = node.tag === 'script' || node.tag === 'style' ? node.tag : null;
    return (node.children ?? []).map(child => {
        if (rawTextTag && typeof child === 'string')
            return escapeRawText(child, rawTextTag);
        return renderVNode(child, state);
    }).join('');
}
// Render HTML document structure. Duplicate head/body children are merged
// (children in source order) instead of overwriting each other, loose
// children land in the body, and head/body are synthesized when context
// content needs a home.
function renderHtmlTag(node, state) {
    const attrs = renderAttributes(node.props);
    const headChildren = [];
    const bodyChildren = [];
    let headProps = {};
    let bodyProps = {};
    let sawHead = false;
    let sawBody = false;
    for (const child of node.children ?? []) {
        if (typeof child !== 'string' && child.tag === 'head') {
            if (!sawHead) {
                headProps = child.props;
                sawHead = true;
            }
            headChildren.push(...(child.children ?? []));
        }
        else if (typeof child !== 'string' && child.tag === 'body') {
            if (!sawBody) {
                bodyProps = child.props;
                sawBody = true;
            }
            bodyChildren.push(...(child.children ?? []));
        }
        else {
            bodyChildren.push(child);
        }
    }
    const headContent = sawHead || contextNeedsHead(state)
        ? renderHeadTag({ props: headProps, children: headChildren }, state)
        : '';
    const bodyContent = sawBody || bodyChildren.length > 0 || contextNeedsBody(state)
        ? renderBodyTag({ props: bodyProps, children: bodyChildren }, state)
        : '';
    return `<!DOCTYPE html>\n<html${attrs}>\n${headContent}\n${bodyContent}\n</html>`;
}
function renderVNode(node, state) {
    if (typeof node === 'string')
        return escapeHtml(node);
    if (node == null || typeof node === 'boolean')
        return '';
    if (typeof node === 'number')
        return escapeHtml(String(node));
    if (Array.isArray(node))
        return node.map(child => renderVNode(child, state)).join('');
    if (isThenable(node)) {
        throw new Error('[OneKit SSR] Async components cannot be rendered with renderToString; use StreamingRenderer.renderToStream() instead');
    }
    const { tag, props } = node;
    if (tag === 'html')
        return renderHtmlTag(node, state);
    if (tag === 'head')
        return renderHeadTag(node, state);
    if (tag === 'body')
        return renderBodyTag(node, state);
    if (tag === 'fragment')
        return renderChildren(node, state);
    if (typeof tag === 'function') {
        const stateful = tag;
        if (stateful.__onekitStateful && stateful.__onekitName) {
            const rendered = renderStatefulComponentToString(stateful.__onekitName, props);
            if (!rendered)
                throw new Error(`[OneKit SSR] Stateful component "${stateful.__onekitName}" is not registered`);
            return rendered.kind === 'html' ? rendered.html : renderVNode(rendered.vnode, state);
        }
        const componentResult = tag(props);
        if (isThenable(componentResult)) {
            throw new Error('[OneKit SSR] Async components cannot be rendered with renderToString; use StreamingRenderer.renderToStream() instead');
        }
        if (componentResult && typeof componentResult === 'object' && 'element' in componentResult && 'update' in componentResult) {
            throw new Error('[OneKit SSR] Component factory returned an instance; use component() so SSR can render it without a DOM');
        }
        return renderVNode(componentResult, state);
    }
    if (!isSafeTagName(tag))
        return renderChildren(node, state);
    const attrs = renderAttributes(props);
    if (isSelfClosingTag(tag))
        return `<${tag}${attrs}>`;
    return `<${tag}${attrs}>${renderChildren(node, state)}</${tag}>`;
}
function renderHeadTag(node, state) {
    const attrs = renderAttributes(node.props);
    const content = (node.children ?? []).map(child => renderVNode(child, state)).join('')
        + contextHeadHtml(state);
    return `<head${attrs}>${content}</head>`;
}
function renderBodyTag(node, state) {
    const attrs = renderAttributes(node.props);
    const content = (node.children ?? []).map(child => renderVNode(child, state)).join('')
        + contextBodyHtml(state);
    return `<body${attrs}>${content}</body>`;
}
const SAFE_ATTR_NAME = /^[A-Za-z][A-Za-z0-9_.:-]*$/;
function isSafeTagName(tag) {
    return typeof tag === 'string' && /^[A-Za-z][A-Za-z0-9-]*$/.test(tag);
}
const booleanAttributes = new Set([
    'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls',
    'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert',
    'ismap', 'itemscope', 'loop', 'multiple', 'muted', 'nomodule',
    'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed',
    'selected',
]);
const urlAttributes = new Set(['href', 'src', 'action', 'formaction', 'poster']);
/** React-style prop names whose HTML attribute name differs beyond lowercasing. */
const attributeNameMap = {
    className: 'class',
    htmlFor: 'for',
    tabIndex: 'tabindex',
    readOnly: 'readonly',
    maxLength: 'maxlength',
    minLength: 'minlength',
    colSpan: 'colspan',
    rowSpan: 'rowspan',
    crossOrigin: 'crossorigin',
    dateTime: 'datetime',
    formAction: 'formaction',
    encType: 'enctype',
    hrefLang: 'hreflang',
    srcSet: 'srcset',
    useMap: 'usemap',
    accessKey: 'accesskey',
    autoComplete: 'autocomplete',
    autoFocus: 'autofocus',
    autoPlay: 'autoplay',
    playsInline: 'playsinline',
    noValidate: 'novalidate',
    formNoValidate: 'formnovalidate',
    acceptCharset: 'accept-charset',
    httpEquiv: 'http-equiv',
};
/** SVG attributes whose canonical spelling is camelCase and must not be lowercased. */
const svgAttributeNames = new Set([
    'attributeName', 'attributeType', 'baseFrequency', 'baseProfile', 'calcMode',
    'clipPathUnits', 'diffuseConstant', 'externalResourcesRequired', 'filterUnits',
    'glyphRef', 'gradientTransform', 'gradientUnits', 'kernelMatrix',
    'kernelUnitLength', 'keyPoints', 'keySplines', 'keyTimes', 'lengthAdjust',
    'limitingConeAngle', 'markerHeight', 'markerUnits', 'markerWidth',
    'maskContentUnits', 'maskUnits', 'numOctaves', 'pathLength',
    'patternContentUnits', 'patternTransform', 'patternUnits',
    'pointsAtX', 'pointsAtY', 'pointsAtZ', 'preserveAlpha', 'preserveAspectRatio',
    'primitiveUnits', 'refX', 'refY', 'repeatCount', 'repeatDur',
    'requiredExtensions', 'requiredFeatures', 'specularConstant',
    'specularExponent', 'spreadMethod', 'startOffset', 'stdDeviation',
    'stitchTiles', 'surfaceScale', 'systemLanguage', 'tableValues',
    'targetX', 'targetY', 'textLength', 'viewBox', 'viewTarget',
    'xChannelSelector', 'yChannelSelector', 'zoomAndPan',
]);
function attributeNameFor(key) {
    if (attributeNameMap[key])
        return attributeNameMap[key];
    if (svgAttributeNames.has(key))
        return key;
    return key.toLowerCase();
}
function renderAttributes(props) {
    // Dedupe by resolved attribute name, last prop wins, mirroring client
    // rendering where a later setAttribute/removeAttribute overrides an
    // earlier alias: { class: 'a', className: 'b' } emits one class="b", and
    // a trailing null/false/unsafe/object value removes the attribute instead
    // of leaving the earlier alias behind. Updating an existing Map entry
    // keeps its original position, like setAttribute on a parsed element.
    const attrs = new Map();
    for (const [key, value] of Object.entries(props ?? {})) {
        if (key === 'key' || key === 'children' || key === 'ref')
            continue;
        if (/^on/i.test(key))
            continue;
        const attrName = attributeNameFor(key);
        if (!SAFE_ATTR_NAME.test(attrName))
            continue;
        if (value === null || value === undefined || value === false) {
            attrs.delete(attrName);
        }
        else if (key === 'style') {
            const declarations = styleDeclarations(value);
            if (declarations.length > 0) {
                attrs.set(attrName, `style="${escapeHtml(declarations.map(([name, item]) => `${name}:${item}`).join(';'))}"`);
            }
            else {
                attrs.delete(attrName);
            }
        }
        else if (urlAttributes.has(attrName) && !isSafeURL(String(value))) {
            attrs.delete(attrName);
        }
        else if (value === true) {
            // Boolean attributes serialize bare; other true props need "true" so
            // the parsed DOM matches client rendering and hydration expectations.
            attrs.set(attrName, booleanAttributes.has(attrName) ? attrName : `${attrName}="true"`);
        }
        else if (typeof value !== 'function' && typeof value !== 'object') {
            attrs.set(attrName, `${attrName}="${escapeHtml(String(value))}"`);
        }
        else {
            attrs.delete(attrName);
        }
    }
    return attrs.size > 0 ? ' ' + Array.from(attrs.values()).join(' ') : '';
}
function isSelfClosingTag(tag) {
    const selfClosingTags = new Set([
        'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
        'link', 'meta', 'param', 'source', 'track', 'wbr'
    ]);
    return selfClosingTags.has(tag.toLowerCase());
}
function escapeHtml(text) {
    const htmlEscapes = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    };
    return text.replace(/[&<>"']/g, char => htmlEscapes[char]);
}
/**
 * Raw-text elements (script/style) do not decode entities, so escaping would
 * corrupt their content (e.g. a CSS `>` selector). Only the closing-tag
 * sequence that would break out of the element is neutralized. Content of
 * these elements is code and must be developer-authored, never untrusted data.
 */
function escapeRawText(text, tag) {
    return text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');
}
class HydrationMismatchError extends Error {
    mismatches;
    constructor(mismatches) {
        super(`Hydration mismatch detected (${mismatches.length} issue${mismatches.length === 1 ? '' : 's'}).`);
        this.name = 'HydrationMismatchError';
        this.mismatches = mismatches;
    }
}
function reportMismatch(state, mismatch) {
    const max = state.options.maxMismatches;
    if (max !== undefined && state.mismatches.length >= max) {
        state.truncated = true;
        return;
    }
    state.mismatches.push(mismatch);
}
function runCleanups(state) {
    while (state.cleanups.length > 0)
        state.cleanups.pop()?.();
}
/**
 * Expected attribute value mirroring SSR serialization: `null` means the
 * attribute must be absent (false/null, unsafe URL, object/function props),
 * `''` means a bare boolean attribute (any present value is equivalent).
 */
function hydrationExpectedAttribute(key, value) {
    if (value == null || value === false)
        return null;
    const attributeName = attributeNameFor(key);
    if (key === 'style') {
        const declarations = styleDeclarations(value);
        return declarations.length > 0
            ? declarations.map(([name, item]) => `${name}:${item}`).join(';')
            : null;
    }
    if (typeof value === 'function' || typeof value === 'object')
        return null;
    if (urlAttributes.has(attributeName) && !isSafeURL(String(value)))
        return null;
    if (value === true)
        return booleanAttributes.has(attributeName) ? '' : 'true';
    return String(value);
}
function styleDeclarationsEqual(expected, actual) {
    if (actual === null)
        return false;
    const toMap = (style) => new Map(styleDeclarations(style).map(([name, item]) => [name, item.replace(/\s+/g, ' ')]));
    const expectedMap = toMap(expected);
    const actualMap = toMap(actual);
    if (expectedMap.size !== actualMap.size)
        return false;
    for (const [name, item] of expectedMap) {
        if (actualMap.get(name) !== item)
            return false;
    }
    return true;
}
// Reference-counted hydrated listeners: hydrating the same handler twice
// must not let the first dispose() detach the second hydration's listener.
const hydratedListeners = new WeakMap();
function attachHydratedListener(element, event, listener, state) {
    let byEvent = hydratedListeners.get(element);
    if (!byEvent) {
        byEvent = new Map();
        hydratedListeners.set(element, byEvent);
    }
    let byListener = byEvent.get(event);
    if (!byListener) {
        byListener = new Map();
        byEvent.set(event, byListener);
    }
    const count = byListener.get(listener) ?? 0;
    byListener.set(listener, count + 1);
    if (count === 0)
        element.addEventListener(event, listener);
    // Let renderer patch cleanup see (and remove) hydrated listeners too.
    trackEventListener(element, event, listener);
    state.cleanups.push(() => {
        const remaining = (byListener.get(listener) ?? 1) - 1;
        if (remaining <= 0) {
            byListener.delete(listener);
            element.removeEventListener(event, listener);
            untrackEventListener(element, event, listener);
        }
        else {
            byListener.set(listener, remaining);
        }
    });
}
// Reference-counted hydrated refs, like hydrated listeners above: the same
// ref attached by two live hydrations of an element must not be cleared
// when only the first hydration is disposed. Counts are keyed by element
// first so detached elements stay collectable.
const hydratedRefs = new WeakMap();
// Latest element each callback ref was invoked with, so disposing an older
// hydration cannot null a callback that has since moved to another element.
// A WeakRef keeps this from pinning detached elements.
const hydratedCallbackRefElements = new WeakMap();
function applyRef(element, ref, state) {
    if (typeof ref !== 'function' && !(ref && typeof ref === 'object'))
        return;
    let byRef = hydratedRefs.get(element);
    if (!byRef) {
        byRef = new Map();
        hydratedRefs.set(element, byRef);
    }
    byRef.set(ref, (byRef.get(ref) ?? 0) + 1);
    // Register cleanup before invoking the ref so a throwing callback (or a
    // frozen ref object) still unwinds the count via the hydration error path.
    state.cleanups.push(() => {
        const remaining = (byRef.get(ref) ?? 1) - 1;
        if (remaining > 0) {
            byRef.set(ref, remaining);
            return;
        }
        byRef.delete(ref);
        if (typeof ref === 'function') {
            if (hydratedCallbackRefElements.get(ref)?.deref() === element) {
                hydratedCallbackRefElements.delete(ref);
                ref(null);
            }
        }
        else if (ref.current === element) {
            // Only clear a ref that still points at this element; a ref the app
            // has since moved elsewhere is not this hydration's to clear.
            ref.current = null;
        }
    });
    if (typeof ref === 'function') {
        hydratedCallbackRefElements.set(ref, new WeakRef(element));
        ref(element);
    }
    else {
        ref.current = element;
    }
}
function isStatefulVNode(vnode) {
    const tag = vnode.tag;
    return typeof vnode.tag === 'function' && tag.__onekitStateful === true && Boolean(tag.__onekitName);
}
/**
 * Flatten fragments, arrays, and function components into the leaf sequence
 * the server DOM actually contains. Adjacent text merges into one DOM text
 * node and empty text produces no node, matching HTML parsing.
 */
function flattenChildren(children, inheritedKey, inheritedRefs = []) {
    const flat = [];
    const pushText = (text, key) => {
        if (text === '')
            return;
        const previous = flat[flat.length - 1];
        if (previous?.kind === 'text')
            previous.text += text;
        else
            flat.push({ kind: 'text', text, key });
    };
    for (const child of children) {
        if (typeof child === 'string') {
            pushText(child, inheritedKey);
            continue;
        }
        if (child == null || typeof child === 'boolean')
            continue;
        if (typeof child === 'number') {
            pushText(String(child), inheritedKey);
            continue;
        }
        if (Array.isArray(child)) {
            flat.push(...flattenChildren(child, inheritedKey, inheritedRefs));
            continue;
        }
        const key = child.key ?? inheritedKey;
        if (child.tag === 'fragment') {
            flat.push(...flattenChildren(child.children ?? [], key, inheritedRefs));
            continue;
        }
        if (isStatefulVNode(child)) {
            flat.push({ kind: 'stateful', vnode: child, key, refs: [...inheritedRefs, child.props.ref] });
            continue;
        }
        if (typeof child.tag === 'function') {
            const resolved = child.tag(child.props);
            flat.push(...flattenChildren([resolved], key, [...inheritedRefs, child.props.ref]));
            continue;
        }
        flat.push({ kind: 'element', vnode: child, key, refs: inheritedRefs });
    }
    // Re-merge text that became adjacent through fragment/component flattening.
    const merged = [];
    for (const item of flat) {
        const previous = merged[merged.length - 1];
        if (item.kind === 'text' && previous?.kind === 'text')
            previous.text += item.text;
        else
            merged.push(item);
    }
    return merged;
}
function bindStateful(element, vnode, refs, state) {
    const factory = vnode.tag;
    const instance = factory.__onekitName ? create(factory.__onekitName, vnode.props) : null;
    if (!instance)
        return false;
    bindHydratedComponent(instance, element);
    const metadata = element;
    metadata._componentVNode = vnode;
    metadata._componentInstance = instance;
    metadata._vnode = vnode;
    state.cleanups.push(() => {
        delete metadata._componentVNode;
        delete metadata._componentInstance;
        delete metadata._vnode;
        unbindHydratedComponent(instance);
    });
    for (const ref of refs)
        applyRef(element, ref, state);
    return true;
}
function walkElement(element, vnode, path, key, refs, state) {
    if (element.tagName.toLowerCase() !== String(vnode.tag).toLowerCase()) {
        reportMismatch(state, {
            path, kind: 'tag', expected: String(vnode.tag),
            actual: element.tagName.toLowerCase(), key,
        });
    }
    // Aliased props ({ class, className }) resolve to one attribute and the
    // last one wins, matching SSR emission; checking both would report the
    // losing alias as a false mismatch against our own server markup.
    const declaredProps = new Map();
    for (const [prop, value] of Object.entries(vnode.props ?? {})) {
        if (prop === 'key' || prop === 'children' || prop === 'ref' || /^on/i.test(prop))
            continue;
        declaredProps.set(attributeNameFor(prop), { prop, value });
    }
    const declaredAttributes = new Set(declaredProps.keys());
    for (const [attributeName, { prop, value }] of declaredProps) {
        const expected = hydrationExpectedAttribute(prop, value);
        const actual = element.getAttribute(attributeName);
        const matches = prop === 'style' && expected !== null
            ? styleDeclarationsEqual(expected, actual)
            : expected === ''
                ? actual !== null
                : expected === actual;
        if (!matches) {
            reportMismatch(state, {
                path: `${path}[${attributeName}]`, kind: 'attribute',
                expected: expected ?? 'missing', actual: actual ?? 'missing', key,
            });
        }
    }
    if (state.options.reportUnexpectedAttributes) {
        for (const attribute of Array.from(element.attributes)) {
            if (!declaredAttributes.has(attribute.name)) {
                reportMismatch(state, {
                    path: `${path}[${attribute.name}]`, kind: 'attribute',
                    expected: 'missing', actual: attribute.value, key,
                });
            }
        }
    }
    applyRef(element, vnode.props?.ref, state);
    for (const ref of refs)
        applyRef(element, ref, state);
    for (const [prop, value] of Object.entries(vnode.props ?? {})) {
        if (/^on/i.test(prop) && typeof value === 'function') {
            const eventName = prop.slice(2).toLowerCase();
            if (eventName)
                attachHydratedListener(element, eventName, value, state);
        }
    }
    const metadata = element;
    metadata._vnode = vnode;
    state.cleanups.push(() => {
        if (metadata._vnode === vnode)
            delete metadata._vnode;
    });
    // Void elements have no server children to hydrate.
    if (isSelfClosingTag(String(vnode.tag)))
        return;
    walkChildren(element, vnode.children ?? [], path, state, String(vnode.tag), undefined, key);
}
function walkChildren(parent, children, path, state, parentTag, preFlattened, inheritedKey) {
    const flat = preFlattened ?? flattenChildren(children, inheritedKey);
    // Comment nodes carry no rendered output (server frameworks commonly emit
    // them as text separators/markers), so they must not shift the child
    // indexing. Removing one can leave adjacent text nodes where the VNode
    // tree has a single merged text child, so merge those runs back together.
    const domChildren = [];
    for (const node of Array.from(parent.childNodes)) {
        if (node.nodeType === Node.COMMENT_NODE)
            continue;
        const previous = domChildren[domChildren.length - 1];
        if (node.nodeType === Node.TEXT_NODE && previous?.node.nodeType === Node.TEXT_NODE) {
            previous.text += node.textContent ?? '';
        }
        else {
            domChildren.push({ node, text: node.textContent ?? '' });
        }
    }
    flat.forEach((child, index) => {
        const childPath = `${path}.${index}`;
        const domEntry = domChildren[index];
        const domChild = domEntry?.node;
        if (!domChild) {
            reportMismatch(state, {
                path: childPath, kind: 'missing',
                expected: child.kind === 'text' ? child.text : String(child.vnode.tag),
                actual: 'missing', key: child.key,
            });
            return;
        }
        if (child.kind === 'text') {
            const expected = parentTag === 'script' || parentTag === 'style'
                ? escapeRawText(child.text, parentTag)
                : child.text;
            if (domChild.nodeType !== Node.TEXT_NODE || domEntry.text !== expected) {
                reportMismatch(state, {
                    path: childPath, kind: 'text', expected,
                    actual: domChild.nodeType === Node.TEXT_NODE
                        ? domEntry.text
                        : domChild.nodeName.toLowerCase(),
                    key: child.key,
                });
            }
            return;
        }
        if (domChild.nodeType !== Node.ELEMENT_NODE) {
            reportMismatch(state, {
                path: childPath, kind: 'tag', expected: String(child.vnode.tag),
                actual: '#text', key: child.key,
            });
            return;
        }
        if (child.kind === 'stateful') {
            if (!bindStateful(domChild, child.vnode, child.refs, state)) {
                // Unregistered stateful factory: resolve it like a plain component.
                const resolved = child.vnode.tag(child.vnode.props);
                walkElement(domChild, resolved, childPath, child.key, child.refs, state);
            }
            return;
        }
        walkElement(domChild, child.vnode, childPath, child.key, child.refs, state);
    });
    for (let index = flat.length; index < domChildren.length; index += 1) {
        reportMismatch(state, {
            path: `${path}.${index}`, kind: 'unexpected', expected: 'none',
            actual: domChildren[index].text || domChildren[index].node.nodeName.toLowerCase(),
        });
    }
}
// Hydration attaches client behavior without rewriting server-rendered DOM.
// It reports parity problems so applications can fail loudly in development.
// A fragment (or component resolving to one) hydrates the root element's
// children; any other root VNode hydrates the root element itself.
function hydrate(rootElement, vnode, options = {}) {
    if (options.maxMismatches !== undefined
        && (!Number.isInteger(options.maxMismatches) || options.maxMismatches < 0)) {
        throw new RangeError('maxMismatches must be a non-negative integer');
    }
    const state = { mismatches: [], cleanups: [], options, truncated: false };
    try {
        if (vnode.tag === 'fragment') {
            walkChildren(rootElement, vnode.children ?? [], 'root', state);
        }
        else if (isStatefulVNode(vnode)) {
            if (!bindStateful(rootElement, vnode, [vnode.props?.ref], state)) {
                const resolved = vnode.tag(vnode.props);
                walkElement(rootElement, resolved, 'root', vnode.key, [], state);
            }
        }
        else if (typeof vnode.tag === 'function') {
            const flat = flattenChildren([vnode]);
            if (flat.length === 1 && flat[0].kind === 'element') {
                walkElement(rootElement, flat[0].vnode, 'root', flat[0].key, flat[0].refs, state);
            }
            else if (flat.length === 1 && flat[0].kind === 'stateful') {
                if (!bindStateful(rootElement, flat[0].vnode, flat[0].refs, state)) {
                    const resolved = flat[0].vnode.tag(flat[0].vnode.props);
                    walkElement(rootElement, resolved, 'root', flat[0].key, flat[0].refs, state);
                }
            }
            else {
                // Component resolved to a fragment/text/multiple roots: the root
                // element is the container those nodes were rendered into.
                walkChildren(rootElement, [vnode], 'root', state, undefined, flat);
            }
        }
        else {
            walkElement(rootElement, vnode, 'root', vnode.key, [], state);
        }
        for (const mismatch of state.mismatches)
            options.onMismatch?.(mismatch);
    }
    catch (error) {
        // A failed walk (component/ref/callback threw) must not leak the
        // listeners and refs attached before the failure.
        runCleanups(state);
        throw error;
    }
    if (options.throwOnMismatch && (state.mismatches.length > 0 || state.truncated)) {
        runCleanups(state);
        throw new HydrationMismatchError(state.mismatches);
    }
    return {
        mismatches: state.mismatches,
        hasMismatch: state.mismatches.length > 0 || state.truncated,
        firstMismatch: state.mismatches[0],
        truncated: state.truncated,
        dispose: () => runCleanups(state),
    };
}
// Streaming SSR utilities
function escapeStreamingScriptData(value) {
    return value
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
function createStreamingPayloadChunk(type, id, payload) {
    return `<script type="${type}" data-onekit-payload="${escapeHtml(id)}">${escapeStreamingScriptData(payload)}</script>`;
}
function createSSRAbortError() {
    const error = new Error('SSR stream aborted');
    error.name = 'AbortError';
    return error;
}
function createBoundedBoundaryScheduler(scheduler, maxConcurrentBoundaries) {
    const limit = maxConcurrentBoundaries ?? Infinity;
    if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) {
        throw new RangeError('maxConcurrentBoundaries must be a positive integer');
    }
    if (!scheduler && limit === Infinity)
        return undefined;
    const queue = [];
    let active = 0;
    const runNext = () => {
        while (active < limit && queue.length) {
            const item = queue.shift();
            active += 1;
            Promise.resolve()
                .then(() => (scheduler ? scheduler(item.task, item.boundary) : item.task()))
                .then(item.resolve, item.reject)
                .finally(() => {
                active -= 1;
                runNext();
            });
        }
    };
    return (task, boundary) => new Promise((resolve, reject) => {
        queue.push({ task, boundary, resolve, reject });
        runNext();
    });
}
class StreamingRenderer {
    context;
    constructor(context = {}) {
        // Clone so later caller mutation cannot leak into in-flight requests.
        this.context = cloneSSRContext(context);
    }
    async renderToStream(vnode, options = {}) {
        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        const scheduleBoundary = createBoundedBoundaryScheduler(options.scheduleBoundary, options.maxConcurrentBoundaries);
        // Fresh cloned state per render: concurrent streams on one renderer and
        // sequential requests never share head/body injection or context arrays.
        const state = createRenderState(this.context);
        let terminated = false;
        let errorReported = false;
        const reportError = (error) => {
            if (errorReported)
                return;
            errorReported = true;
            options.onError?.(error);
        };
        const abortStream = async (error) => {
            if (terminated)
                return;
            terminated = true;
            // Report before aborting the writer, including for a signal abort
            // that lands while a boundary is still pending: renderAsync may not
            // settle until that boundary does, but onError must fire once, now.
            reportError(error);
            try {
                await writer.abort(error);
            }
            catch {
                // A consumer may cancel the readable side first; preserve the original error.
            }
        };
        const onAbort = () => { void abortStream(createSSRAbortError()); };
        if (options.signal) {
            if (options.signal.aborted)
                onAbort();
            else
                options.signal.addEventListener('abort', onAbort, { once: true });
        }
        this.renderAsync(vnode, writer, options.signal, abortStream, () => { terminated = true; }, reportError, scheduleBoundary, options, state)
            .catch(error => {
            reportError(error);
            if (!(error instanceof Error && error.name === 'AbortError'))
                console.error('SSR streaming error:', error);
            return abortStream(error);
        })
            .finally(() => options.signal?.removeEventListener('abort', onAbort));
        return readable;
    }
    async renderAsync(vnode, writer, signal, abortStream, markComplete, reportError, scheduleBoundary, payloadOptions, state) {
        try {
            if (signal?.aborted)
                throw createSSRAbortError();
            // A doctype belongs to a full document only; fragments/elements are
            // streamed as embeddable markup without one.
            const root = isThenable(vnode) ? await vnode : vnode;
            if (root && typeof root === 'object' && !isStreamingBoundary(root) && root.tag === 'html') {
                await writer.write('<!DOCTYPE html>\n');
            }
            const pendingBoundaries = [];
            await this.renderVNodeAsync(root, writer, signal, pendingBoundaries, scheduleBoundary, state);
            // Boundary content may itself contain boundaries that queue more work
            // while draining; keep draining until no new tasks appear.
            while (pendingBoundaries.length > 0) {
                await Promise.all(pendingBoundaries.splice(0, pendingBoundaries.length));
            }
            if (payloadOptions.routeDataPayload !== undefined) {
                await writer.write(createStreamingPayloadChunk('application/json', payloadOptions.routeDataId ?? 'onekit-route-data', payloadOptions.routeDataPayload));
            }
            if (payloadOptions.rscPayload !== undefined) {
                await writer.write(createStreamingPayloadChunk('application/x-onekit-flight', payloadOptions.rscPayloadId ?? 'onekit-rsc-flight', payloadOptions.rscPayload));
            }
            await writer.close();
            markComplete();
        }
        catch (error) {
            reportError(error);
            await abortStream(error);
            throw error;
        }
    }
    async collectAsync(vnode, writer, signal, pendingBoundaries, scheduleBoundary, state) {
        let buffer = '';
        const collectingWriter = {
            write: async (chunk) => { buffer += chunk; },
        };
        await this.renderVNodeAsync(vnode, collectingWriter, signal, pendingBoundaries, scheduleBoundary, state, writer);
        return buffer;
    }
    async renderVNodeAsync(vnode, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter = writer) {
        if (signal?.aborted)
            throw createSSRAbortError();
        if (isStreamingBoundary(vnode)) {
            // Claim before collecting the fallback so this boundary keeps its id
            // ahead of any same-id boundary nested inside its own fallback.
            const boundaryId = claimStreamingBoundaryId(state, vnode.id);
            const fallback = await this.collectAsync(vnode.fallback, streamWriter, signal, pendingBoundaries, scheduleBoundary, state);
            await writer.write(`<div data-okjs-boundary="${escapeHtml(boundaryId)}">${fallback}</div>`);
            const task = async () => {
                if (signal?.aborted)
                    throw createSSRAbortError();
                const content = await this.collectAsync(vnode.content, streamWriter, signal, pendingBoundaries, scheduleBoundary, state);
                await streamWriter.write(`<template data-okjs-boundary-content="${escapeHtml(boundaryId)}">${content}</template>`);
            };
            const schedule = scheduleBoundary ?? ((boundaryTask) => boundaryTask());
            // Schedulers see the id actually emitted for this render; the caller's
            // boundary object is passed through untouched when no suffix was needed.
            const scheduledBoundary = boundaryId === vnode.id ? vnode : { ...vnode, id: boundaryId };
            pendingBoundaries.push(Promise.resolve(schedule(task, scheduledBoundary)));
            return;
        }
        const resolved = await vnode;
        if (typeof resolved === 'string') {
            await writer.write(escapeHtml(resolved));
            return;
        }
        if (resolved == null || typeof resolved === 'boolean')
            return;
        if (Array.isArray(resolved)) {
            for (const child of resolved) {
                await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            }
            return;
        }
        const { tag, props, children } = resolved;
        if (tag === 'html') {
            await this.renderHtmlAsync(resolved, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            return;
        }
        if (tag === 'head' || tag === 'body') {
            await writer.write(`<${tag}${renderAttributes(props)}>`);
            for (const child of children ?? []) {
                await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            }
            await writer.write(tag === 'head' ? contextHeadHtml(state) : contextBodyHtml(state));
            await writer.write(`</${tag}>`);
            return;
        }
        if (tag === 'fragment' || (typeof tag !== 'function' && !isSafeTagName(tag))) {
            for (const child of children ?? []) {
                await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            }
            return;
        }
        if (typeof tag === 'function') {
            const stateful = tag;
            if (stateful.__onekitStateful && stateful.__onekitName) {
                const rendered = renderStatefulComponentToString(stateful.__onekitName, props);
                if (!rendered)
                    throw new Error(`[OneKit SSR] Stateful component "${stateful.__onekitName}" is not registered`);
                if (rendered.kind === 'html')
                    await writer.write(rendered.html);
                else
                    await this.renderVNodeAsync(rendered.vnode, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
                return;
            }
            const componentResult = await tag(props);
            if (componentResult && typeof componentResult === 'object' && 'element' in componentResult && 'update' in componentResult) {
                throw new Error('[OneKit SSR] Component factory returned an instance; use component() so SSR can render it without a DOM');
            }
            await this.renderVNodeAsync(componentResult, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            return;
        }
        const attrs = renderAttributes(props);
        await writer.write(`<${tag}${attrs}>`);
        if (isSelfClosingTag(tag))
            return;
        const rawTextTag = tag === 'script' || tag === 'style' ? tag : null;
        for (const child of children ?? []) {
            if (rawTextTag && typeof child === 'string') {
                await writer.write(escapeRawText(child, rawTextTag));
            }
            else {
                await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            }
        }
        await writer.write(`</${tag}>`);
    }
    /** Stream a full document: merged head, then progressively streamed body. */
    async renderHtmlAsync(node, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter) {
        const headChildren = [];
        const bodyChildren = [];
        let headProps = {};
        let bodyProps = {};
        let sawHead = false;
        let sawBody = false;
        for (const child of node.children ?? []) {
            if (typeof child !== 'string' && child.tag === 'head') {
                if (!sawHead) {
                    headProps = child.props;
                    sawHead = true;
                }
                headChildren.push(...(child.children ?? []));
            }
            else if (typeof child !== 'string' && child.tag === 'body') {
                if (!sawBody) {
                    bodyProps = child.props;
                    sawBody = true;
                }
                bodyChildren.push(...(child.children ?? []));
            }
            else {
                bodyChildren.push(child);
            }
        }
        await writer.write(`<html${renderAttributes(node.props)}>`);
        if (sawHead || contextNeedsHead(state)) {
            await writer.write(`<head${renderAttributes(headProps)}>`);
            for (const child of headChildren) {
                await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            }
            await writer.write(contextHeadHtml(state));
            await writer.write('</head>');
        }
        if (sawBody || bodyChildren.length > 0 || contextNeedsBody(state)) {
            await writer.write(`<body${renderAttributes(bodyProps)}>`);
            for (const child of bodyChildren) {
                await this.renderVNodeAsync(child, writer, signal, pendingBoundaries, scheduleBoundary, state, streamWriter);
            }
            await writer.write(contextBodyHtml(state));
            await writer.write('</body>');
        }
        await writer.write('</html>');
    }
    getContext() {
        return cloneSSRContext(this.context);
    }
}
// SSR utilities and helpers
function applyStreamingBoundary(root, boundaryId, html) {
    const placeholders = Array.from(root.querySelectorAll('[data-okjs-boundary]'));
    const placeholder = placeholders.find(item => item.getAttribute('data-okjs-boundary') === boundaryId);
    if (!placeholder)
        return false;
    const ownerDocument = placeholder.ownerDocument;
    const content = ownerDocument.createElement('template');
    content.innerHTML = html;
    placeholder.replaceWith(content.content.cloneNode(true));
    return true;
}
const pendingStreamingBoundaries = new WeakMap();
function drainPendingStreamingBoundaries(root) {
    const pending = pendingStreamingBoundaries.get(root);
    if (!pending || pending.draining)
        return;
    pending.draining = true;
    try {
        let progress = true;
        while (progress) {
            progress = false;
            for (let index = 0; index < pending.payloads.length; index += 1) {
                const payload = pending.payloads[index];
                if (applyStreamingBoundary(root, payload.boundaryId, payload.html)) {
                    pending.payloads.splice(index, 1);
                    index -= 1;
                    progress = true;
                }
            }
        }
    }
    finally {
        pending.draining = false;
        if (pending.payloads.length === 0)
            pendingStreamingBoundaries.delete(root);
    }
}
/**
 * Apply a resolved boundary payload emitted by `StreamingRenderer` to a
 * hydrated shell. Returns false when no matching placeholder exists (the
 * caller keeps ownership of `html`); a successful resume also retries any
 * chunk payloads retained for this root.
 */
function resumeStreamingBoundary(root, boundaryId, html) {
    const applied = applyStreamingBoundary(root, boundaryId, html);
    if (applied)
        drainPendingStreamingBoundaries(root);
    return applied;
}
/** Extract inert payload script data from a streamed document without executing it. */
function readStreamingPayloads(root, options = {}) {
    const scripts = Array.from(root.querySelectorAll('script[data-onekit-payload]'));
    const routeDataId = options.routeDataId ?? 'onekit-route-data';
    const rscPayloadId = options.rscPayloadId ?? 'onekit-rsc-flight';
    const find = (id) => scripts.find(script => script.getAttribute('data-onekit-payload') === id)?.textContent ?? null;
    return { routeDataPayload: find(routeDataId), rscPayload: find(rscPayloadId) };
}
/**
 * Parse a streamed boundary chunk and continue the matching client shell.
 * A chunk may carry several boundary templates (coalesced in transit); each
 * is applied in order. A payload whose placeholder is not in the DOM yet —
 * typically a nested boundary that settled before its outer boundary — is
 * retained for this root and retried after the next successful resume
 * instead of being lost. Returns true when at least one payload from this
 * chunk was applied during the call, false when the chunk carried no
 * payload or every payload had to be retained.
 */
function resumeStreamingBoundaryChunk(root, chunk) {
    const ownerDocument = typeof Document !== 'undefined' && root instanceof Document
        ? root
        : root.ownerDocument;
    if (!ownerDocument)
        return false;
    const parser = ownerDocument.createElement('template');
    parser.innerHTML = chunk;
    const payloads = Array.from(parser.content.querySelectorAll('template[data-okjs-boundary-content]'));
    if (payloads.length === 0)
        return false;
    let applied = false;
    for (const payload of payloads) {
        const boundaryId = payload.getAttribute('data-okjs-boundary-content');
        if (!boundaryId)
            continue;
        const html = payload.innerHTML;
        if (applyStreamingBoundary(root, boundaryId, html)) {
            applied = true;
        }
        else {
            let pending = pendingStreamingBoundaries.get(root);
            if (!pending) {
                pending = { payloads: [], draining: false };
                pendingStreamingBoundaries.set(root, pending);
            }
            pending.payloads.push({ boundaryId, html });
        }
    }
    // Applying an outer payload inserts placeholders that retained inner
    // payloads (from this chunk or earlier ones) are waiting for.
    if (applied)
        drainPendingStreamingBoundaries(root);
    return applied;
}
function createSSRContext() {
    return {
        head: [],
        body: [],
        styles: [],
        scripts: [],
        meta: {}
    };
}
/** Append trusted, developer-authored markup to the document head. */
function addToHead(context, content) {
    if (!context.head)
        context.head = [];
    context.head.push(content);
}
/** Append trusted, developer-authored markup to the end of the document body. */
function addToBody(context, content) {
    if (!context.body)
        context.body = [];
    context.body.push(content);
}
/** Add CSS rendered in a head `<style>` element; closing-tag breakouts are neutralized. */
function addStyle(context, css) {
    if (!context.styles)
        context.styles = [];
    context.styles.push(css);
}
function addScript(context, src, content) {
    if (!context.scripts)
        context.scripts = [];
    if (src) {
        if (!isSafeURL(src))
            return;
        context.scripts.push(`<script src="${escapeHtml(src)}"></script>`);
    }
    else if (content) {
        context.scripts.push(`<script>${escapeRawText(content, 'script')}</script>`);
    }
}
function setMeta(context, name, content) {
    if (!context.meta)
        context.meta = {};
    context.meta[name] = content;
}
// Preload utilities for performance. Unsafe URLs produce no markup.
function preloadModule(href) {
    return isSafeURL(href) ? `<link rel="modulepreload" href="${escapeHtml(href)}">` : '';
}
function preloadStyle(href) {
    return isSafeURL(href) ? `<link rel="preload" href="${escapeHtml(href)}" as="style">` : '';
}
function preloadScript(href) {
    return isSafeURL(href) ? `<link rel="preload" href="${escapeHtml(href)}" as="script">` : '';
}
// SEO utilities
function renderTitle(title) {
    return `<title>${escapeHtml(title)}</title>`;
}
const SAFE_META_NAME = /^[A-Za-z][A-Za-z0-9:_-]*$/;
function renderMeta(name, content) {
    if (!SAFE_META_NAME.test(name))
        return '';
    return `<meta name="${escapeHtml(name)}" content="${escapeHtml(content)}">`;
}
function renderOpenGraph(property, content) {
    if (!SAFE_META_NAME.test(property))
        return '';
    return `<meta property="og:${escapeHtml(property)}" content="${escapeHtml(content)}">`;
}
// Development helpers
function isServer() {
    return typeof window === 'undefined';
}
function isClient() {
    return typeof window !== 'undefined';
}
// Cache for rendered components. Bounded so a long-lived server process
// cannot grow it without limit; keys must still be application-scoped
// (never share a key across users/requests with different output).
const ssrCache = new Map();
const SSR_CACHE_MAX_ENTRIES = 500;
/**
 * Cache the value `renderFn` produces under `key` for `ttl` milliseconds.
 * The declared return type is the contract: a hit returns the same `T`
 * (VNode or string) the first call returned, never a different shape such
 * as rendered HTML, so callers can treat both paths identically — e.g.
 * pass the result to `renderToString` or embed it in a tree. The cached
 * value is shared between hits, so treat it as immutable.
 */
function withCache(key, renderFn, ttl = 300000 // 5 minutes
) {
    const cached = ssrCache.get(key);
    if (cached && Date.now() - cached.timestamp < ttl) {
        // Refresh recency for eviction order.
        ssrCache.delete(key);
        ssrCache.set(key, cached);
        return cached.value;
    }
    const result = renderFn();
    // Render once on a miss so an unrenderable tree (e.g. an async component)
    // fails fast here instead of being cached and failing on every later use.
    renderToString(result);
    ssrCache.delete(key);
    ssrCache.set(key, { value: result, timestamp: Date.now() });
    while (ssrCache.size > SSR_CACHE_MAX_ENTRIES) {
        const oldest = ssrCache.keys().next().value;
        if (oldest === undefined)
            break;
        ssrCache.delete(oldest);
    }
    return result;
}

export { HydrationMismatchError, StreamingRenderer, addScript, addStyle, addToBody, addToHead, createSSRContext, createStreamingBoundary, hydrate, isClient, isServer, preloadModule, preloadScript, preloadStyle, readStreamingPayloads, renderMeta, renderOpenGraph, renderTitle, renderToString, resumeStreamingBoundary, resumeStreamingBoundaryChunk, setMeta, withCache };
//# sourceMappingURL=ssr.js.map
