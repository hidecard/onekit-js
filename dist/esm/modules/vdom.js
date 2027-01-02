import { sanitizeStyleValue, isSafeURL } from '../core/security.js';
import { getComponentHost } from './component-host.js';

/* OneKit style: predictable DOM ownership, keyed updates, explicit prop diffing, and small renderer primitives. */
const eventListeners = new WeakMap();
/** Record a listener attached outside the renderer (hydration) so patch cleanup can remove it. */
function trackEventListener(element, event, listener) {
    const listeners = eventListeners.get(element) ?? new Map();
    listeners.set(event, listener);
    eventListeners.set(element, listeners);
}
/** Drop a tracked listener record when it still points at the given listener. */
function untrackEventListener(element, event, listener) {
    const listeners = eventListeners.get(element);
    if (listeners?.get(event) === listener)
        listeners.delete(event);
}
const booleanAttributes = new Set([
    'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls',
    'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert',
    'ismap', 'itemscope', 'loop', 'multiple', 'muted', 'nomodule',
    'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed',
    'selected',
]);
const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
function hyphenateStyleKey(key) {
    if (key.startsWith('--'))
        return key;
    return key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
}
/** Parse a style string into sanitized [property, value] declarations. */
function parseStyleDeclarations(style) {
    const declarations = [];
    let current = '';
    let depth = 0;
    let quote = '';
    const parts = [];
    for (const char of style) {
        if (quote) {
            current += char;
            if (char === quote)
                quote = '';
        }
        else if (char === '"' || char === "'") {
            quote = char;
            current += char;
        }
        else if (char === '(') {
            depth += 1;
            current += char;
        }
        else if (char === ')') {
            depth = Math.max(0, depth - 1);
            current += char;
        }
        else if (char === ';' && depth === 0) {
            parts.push(current);
            current = '';
        }
        else {
            current += char;
        }
    }
    if (current)
        parts.push(current);
    for (const part of parts) {
        const colon = part.indexOf(':');
        if (colon <= 0)
            continue;
        const property = part.slice(0, colon).trim();
        const value = part.slice(colon + 1).trim();
        if (!/^(--)?[A-Za-z][A-Za-z0-9-]*$/.test(property) || !value)
            continue;
        const safeValue = sanitizeStyleValue(value);
        if (safeValue)
            declarations.push([property.startsWith('--') ? property : property.toLowerCase(), safeValue]);
    }
    return declarations;
}
/** Normalize an object or string style prop into sanitized declarations (SSR/client shared shape). */
function styleDeclarations(value) {
    if (typeof value === 'string')
        return parseStyleDeclarations(value);
    if (!value || typeof value !== 'object')
        return [];
    const declarations = [];
    for (const [key, item] of Object.entries(value)) {
        if (item == null || item === false || item === '')
            continue;
        const safeValue = sanitizeStyleValue(String(item));
        if (safeValue)
            declarations.push([hyphenateStyleKey(key), safeValue]);
    }
    return declarations;
}
function createElement(tag, props = {}, ...children) {
    const normalized = children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false).map(child => typeof child === 'object' ? child : String(child));
    return {
        tag,
        props: props || {},
        children: normalized,
        key: props?.key
    };
}
function isFragment(vnode) { return vnode.tag === 'fragment'; }
function setProp(element, prop, value, oldValue) {
    if (prop === 'key' || prop === 'children')
        return;
    if (prop === 'ref') {
        if (oldValue && oldValue !== value) {
            if (typeof oldValue === 'function')
                oldValue(null);
            else if (typeof oldValue === 'object')
                oldValue.current = null;
        }
        if (typeof value === 'function')
            value(element);
        else if (value && typeof value === 'object')
            value.current = element;
        return;
    }
    if (/^on/i.test(prop)) {
        const event = prop.slice(2).toLowerCase();
        if (!event)
            return;
        const registered = eventListeners.get(element);
        const previousListener = registered?.get(event);
        if (previousListener && previousListener !== value) {
            element.removeEventListener(event, previousListener);
            registered?.delete(event);
        }
        else if (oldValue && typeof oldValue === 'function' && oldValue !== value) {
            element.removeEventListener(event, oldValue);
        }
        if (typeof value === 'function' && value !== oldValue) {
            element.addEventListener(event, value);
            const listeners = registered ?? new Map();
            listeners.set(event, value);
            eventListeners.set(element, listeners);
        }
        return;
    }
    if (prop === 'className' || prop === 'htmlFor') {
        const attribute = prop === 'className' ? 'class' : 'for';
        if (value == null || value === false)
            element.removeAttribute(attribute);
        else
            element.setAttribute(attribute, String(value));
        return;
    }
    if (prop === 'style' && value != null && value !== false) {
        const style = element.style;
        if (!style)
            return;
        const next = new Map(styleDeclarations(value));
        styleDeclarations(oldValue).forEach(([key]) => {
            if (!next.has(key))
                style.removeProperty(key);
        });
        next.forEach((item, key) => style.setProperty(key, item));
        if (next.size === 0)
            element.removeAttribute('style');
        return;
    }
    if (prop === 'style') {
        element.removeAttribute('style');
        return;
    }
    const propertyNames = new Set(['value', 'checked', 'selected', 'selectedIndex', 'disabled', 'readOnly', 'required', 'multiple', 'muted', 'hidden']);
    if (propertyNames.has(prop) && prop in element) {
        try {
            element[prop] = value == null ? (typeof value === 'boolean' ? false : '') : value;
        }
        catch { /* fall through to attribute */ }
    }
    if (value == null || value === false) {
        element.removeAttribute(prop);
        const booleanProps = new Set(['checked', 'disabled', 'hidden', 'multiple', 'muted', 'required', 'readOnly', 'selected']);
        if (booleanProps.has(prop) && prop in element) {
            try {
                element[prop] = false;
            }
            catch { /* read-only DOM property */ }
        }
        return;
    }
    if (value === true) {
        // Boolean attributes serialize bare; enumerated/other attributes need "true"
        // so client DOM matches SSR output and hydration expectations.
        element.setAttribute(prop, booleanAttributes.has(prop.toLowerCase()) ? '' : 'true');
        return;
    }
    if (['href', 'src', 'action', 'formaction', 'poster'].includes(prop.toLowerCase()) && !isSafeURL(String(value))) {
        element.removeAttribute(prop);
        return;
    }
    if (prop in element && typeof value !== 'string') {
        try {
            element[prop] = value;
            return;
        }
        catch { /* fall through to attribute */ }
    }
    element.setAttribute(prop, String(value));
}
function updateProps(element, next, previous) {
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    keys.forEach(prop => setProp(element, prop, next[prop], previous[prop]));
}
function isStatefulComponent(tag) {
    return tag.__onekitStateful === true;
}
function renderComponent(vnode) {
    const result = vnode.tag(vnode.props);
    if (result && typeof result === 'object' && 'element' in result && 'update' in result) {
        const instance = result;
        const node = instance.element ?? document.createElement('div');
        if (node.nodeType === Node.ELEMENT_NODE) {
            node._componentVNode = vnode;
            node._componentInstance = instance;
            setProp(node, 'ref', vnode.props.ref);
        }
        return node;
    }
    const rendered = result;
    const node = render(rendered);
    if (node.nodeType === Node.ELEMENT_NODE) {
        node._componentVNode = rendered;
        setProp(node, 'ref', vnode.props.ref);
    }
    return node;
}
function render(vnode) {
    if (typeof vnode === 'string')
        return document.createTextNode(vnode);
    if (Array.isArray(vnode)) {
        const fragment = document.createDocumentFragment();
        vnode.forEach(child => fragment.appendChild(render(child)));
        return fragment;
    }
    if (vnode == null || typeof vnode === 'boolean')
        return document.createTextNode('');
    if (isFragment(vnode)) {
        const fragment = document.createDocumentFragment();
        vnode.children.forEach(child => fragment.appendChild(render(child)));
        return fragment;
    }
    if (typeof vnode.tag === 'function')
        return renderComponent(vnode);
    const element = document.createElement(vnode.tag);
    updateProps(element, vnode.props, {});
    // Void elements cannot have children in HTML; SSR drops them, so client does too.
    if (voidTags.has(vnode.tag.toLowerCase())) {
        element._vnode = vnode;
        return element;
    }
    vnode.children.forEach(child => {
        const childNode = render(child);
        element.appendChild(childNode);
        if (childNode.nodeType === Node.ELEMENT_NODE && childNode._componentInstance) {
            getComponentHost().activate(childNode._componentInstance);
        }
    });
    element._vnode = vnode;
    return element;
}
function patchNode(parent, domNode, next, previous) {
    if (previous === undefined || domNode === null) {
        const created = render(next);
        parent.appendChild(created);
        if (created.nodeType === Node.ELEMENT_NODE && created._componentInstance)
            getComponentHost().activate(created._componentInstance);
        return created.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? parent.lastChild : created;
    }
    if (typeof next === 'string' && typeof previous === 'string') {
        if (next !== previous && domNode.nodeValue !== next)
            domNode.nodeValue = next;
        return domNode;
    }
    const nextIsComponent = typeof next !== 'string' && typeof next.tag === 'function';
    const previousIsComponent = typeof previous !== 'string' && typeof previous.tag === 'function';
    if (nextIsComponent || previousIsComponent) {
        if (nextIsComponent && previousIsComponent && next.tag === previous.tag && next.key === previous.key && domNode.nodeType === Node.ELEMENT_NODE) {
            const element = domNode;
            if (isStatefulComponent(next.tag) && element._componentInstance) {
                const instance = element._componentInstance;
                const current = getComponentHost().updateComponentProps(instance, next.props);
                const currentElement = current?.nodeType === Node.ELEMENT_NODE ? current : element;
                setProp(currentElement, 'ref', next.props.ref, previous.props.ref);
                if (current) {
                    current._componentVNode = next;
                    current._componentInstance = instance;
                    return current;
                }
                return domNode;
            }
            const previousRendered = element._componentVNode;
            if (previousRendered !== undefined) {
                const nextRendered = next.tag(next.props);
                const updated = patchNode(parent, domNode, nextRendered, previousRendered);
                if (updated?.nodeType === Node.ELEMENT_NODE) {
                    updated._componentVNode = nextRendered;
                }
                return updated;
            }
        }
        const nextSibling = domNode.nextSibling;
        if (typeof previous !== 'string') {
            const previousElement = domNode;
            if (previousIsComponent && previousElement._componentInstance) {
                setProp(previousElement, 'ref', undefined, previous.props.ref);
                getComponentHost().destroy(previousElement._componentInstance);
            }
            else {
                const renderedPrevious = previousIsComponent ? previousElement._componentVNode : undefined;
                cleanupVNode(renderedPrevious ?? previous, domNode);
            }
        }
        const created = nextIsComponent ? renderComponent(next) : render(next);
        if (domNode.parentNode === parent)
            parent.replaceChild(created, domNode);
        else
            parent.insertBefore(created, nextSibling);
        if (created.nodeType === Node.ELEMENT_NODE && created._componentInstance)
            getComponentHost().activate(created._componentInstance);
        return created;
    }
    if (typeof next === 'string' || typeof previous === 'string') {
        if (typeof previous !== 'string')
            cleanupVNode(previous, domNode);
        const created = render(next);
        parent.replaceChild(created, domNode);
        return created;
    }
    if (isFragment(next) || isFragment(previous)) {
        const oldCount = countTopLevelNodes(previous);
        const childNodes = Array.from(parent.childNodes);
        const domIndex = childNodes.findIndex(node => node === domNode);
        const anchor = childNodes[domIndex + oldCount] ?? null;
        let current = domNode;
        for (let index = 0; index < oldCount && current; index += 1) {
            const following = current.nextSibling;
            parent.removeChild(current);
            current = following;
        }
        const created = render(next);
        parent.insertBefore(created, anchor);
        return created.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? parent.childNodes[Math.max(0, Array.from(parent.childNodes).indexOf(anchor) - 1)] ?? null : created;
    }
    if (next.tag !== previous.tag || next.key !== previous.key) {
        cleanupVNode(previous, domNode);
        const created = render(next);
        parent.replaceChild(created, domNode);
        return created;
    }
    const element = domNode;
    updateProps(element, next.props, previous.props);
    patchChildren(element, next.children, previous.children);
    element._vnode = next;
    return element;
}
function countTopLevelNodes(vnode) {
    if (typeof vnode === 'string' || !isFragment(vnode))
        return 1;
    return vnode.children.reduce((count, child) => count + countTopLevelNodes(child), 0);
}
function patchChildren(parent, nextChildren, previousChildren) {
    // Fragments can occupy more than one DOM node, so retain the fragment-specific
    // path until the renderer has explicit range ownership. The keyed path below
    // deliberately handles one-node element/text children only.
    if (nextChildren.some(child => typeof child !== 'string' && isFragment(child)) ||
        previousChildren.some(child => typeof child !== 'string' && isFragment(child))) {
        patchChildrenLegacy(parent, nextChildren, previousChildren);
        return;
    }
    const domChildren = Array.from(parent.childNodes);
    const entries = previousChildren.map((vnode, index) => ({
        vnode,
        node: domChildren[index],
        used: false,
    })).filter(entry => Boolean(entry.node));
    const keyed = new Map();
    const unkeyed = entries.filter(entry => typeof entry.vnode === 'string' || entry.vnode.key === undefined);
    entries.forEach(entry => {
        if (typeof entry.vnode !== 'string' && entry.vnode.key !== undefined) {
            const bucket = keyed.get(entry.vnode.key) ?? [];
            bucket.push(entry);
            keyed.set(entry.vnode.key, bucket);
        }
    });
    let unkeyedIndex = 0;
    let anchor = parent.firstChild;
    nextChildren.forEach(nextChild => {
        const nextKey = typeof nextChild === 'string' ? undefined : nextChild.key;
        let entry;
        if (nextKey !== undefined) {
            entry = keyed.get(nextKey)?.find(candidate => !candidate.used);
        }
        else {
            while (unkeyedIndex < unkeyed.length && unkeyed[unkeyedIndex].used)
                unkeyedIndex += 1;
            entry = unkeyed[unkeyedIndex++];
        }
        if (entry) {
            entry.used = true;
            const updated = patchNode(parent, entry.node, nextChild, entry.vnode);
            if (updated) {
                if (anchor && anchor.parentNode !== parent)
                    anchor = null;
                if (updated !== anchor)
                    parent.insertBefore(updated, anchor);
                anchor = updated.nextSibling;
            }
            return;
        }
        const created = render(nextChild);
        if (anchor && anchor.parentNode !== parent)
            anchor = null;
        parent.insertBefore(created, anchor);
        if (created.nodeType === Node.ELEMENT_NODE && created._componentInstance)
            getComponentHost().activate(created._componentInstance);
        anchor = created.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? parent.firstChild : created.nextSibling;
    });
    entries.forEach(entry => {
        if (!entry.used && entry.node.parentNode === parent) {
            const element = entry.node.nodeType === Node.ELEMENT_NODE ? entry.node : null;
            if (element?._componentInstance) {
                const previousRef = typeof entry.vnode === 'string' ? undefined : entry.vnode.props.ref;
                setProp(element, 'ref', undefined, previousRef);
                getComponentHost().destroy(element._componentInstance);
            }
            else
                cleanupVNode(entry.vnode, entry.node);
            if (entry.node.parentNode === parent)
                parent.removeChild(entry.node);
        }
    });
}
function patchChildrenLegacy(parent, nextChildren, previousChildren) {
    const used = new Set();
    nextChildren.forEach((nextChild, index) => {
        const currentNode = parent.childNodes[index] ?? null;
        const previousChild = previousChildren[index];
        if (currentNode && previousChild !== undefined) {
            const updated = patchNode(parent, currentNode, nextChild, previousChild);
            if (updated)
                used.add(updated);
        }
        else {
            const created = render(nextChild);
            parent.insertBefore(created, parent.childNodes[index] || null);
            if (created.nodeType !== Node.DOCUMENT_FRAGMENT_NODE)
                used.add(created);
        }
    });
    Array.from(parent.childNodes).forEach(node => {
        if (!used.has(node)) {
            const oldVNode = node._vnode;
            if (oldVNode)
                cleanupVNode(oldVNode, node);
            parent.removeChild(node);
        }
    });
}
function cleanupVNode(vnode, domNode) {
    if (typeof vnode === 'string')
        return;
    const element = domNode.nodeType === Node.ELEMENT_NODE ? domNode : null;
    if (element) {
        const listeners = eventListeners.get(element);
        listeners?.forEach((listener, event) => element.removeEventListener(event, listener));
        eventListeners.delete(element);
    }
    if (vnode.props.ref)
        setProp(domNode, 'ref', undefined, vnode.props.ref);
    vnode.children.forEach((child, index) => {
        const childNode = domNode.childNodes[index];
        if (childNode)
            cleanupVNode(child, childNode);
    });
}
function patch(parent, newVNode, oldVNode) {
    patchNode(parent, parent.firstChild, newVNode, oldVNode);
}
/**
 * Patch an existing root element in place (component update / hydration).
 * Returns the resulting element, which differs from the input only when the
 * tag or component identity changed.
 */
function patchElement(element, next, previous) {
    const parent = element.parentNode ?? document.createDocumentFragment();
    if (!element.parentNode)
        parent.appendChild(element);
    const result = patchNode(parent, element, next, previous);
    return result && result.nodeType === Node.ELEMENT_NODE ? result : null;
}

export { createElement, hyphenateStyleKey, parseStyleDeclarations, patch, patchElement, render, styleDeclarations, trackEventListener, untrackEventListener };
//# sourceMappingURL=vdom.js.map
