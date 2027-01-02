'use strict';

var node_fs = require('node:fs');
var node_path = require('node:path');
var node_module = require('node:module');

var _documentCurrentScript = typeof document !== 'undefined' ? document.currentScript : null;
var _isNode = typeof document === 'undefined' || (typeof module === 'object' && module !== null && typeof module.require === 'function');
function readBlock(source, tag) {
    const match = source.match(new RegExp(`<${tag}([^>]*)>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    return match ? { attrs: match[1] ?? '', content: match[2] ?? '' } : null;
}
function assertNoUnsupportedBlocks(source) {
    const topLevel = source.replace(/<(script|template|style)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, '');
    const unsupported = topLevel.match(/<([a-z][\w-]*)(?:\s[^>]*)?>/gi)?.filter(tag => {
        const name = tag.match(/^<([a-z][\w-]*)/i)?.[1]?.toLowerCase();
        return name && !['script', 'template', 'style'].includes(name);
    });
    if (unsupported?.length)
        throw new Error(`[OneKit] Unsupported .okjs top-level block: ${unsupported[0]}`);
}
function parseOkjs(source, id = 'component.okjs') {
    assertNoUnsupportedBlocks(source);
    const script = readBlock(source, 'script');
    const template = readBlock(source, 'template');
    const style = readBlock(source, 'style');
    if (!template?.content.trim())
        throw new Error(`[OneKit] .okjs component ${id} must contain a <template> block.`);
    const lang = script?.attrs.match(/\blang\s*=\s*["'](ts|js)["']/i)?.[1]?.toLowerCase();
    return {
        script: script?.content.trim() ?? '',
        scriptLang: lang ?? 'ts',
        template: template.content.trim(),
        style: style?.content.trim() ?? '',
        styleScoped: Boolean(style?.attrs.match(/\bscoped(?:\s|=|$)/i)),
    };
}
function scopeTemplate(template, scopeId) {
    return template.replace(/^(\s*<([a-z][\w-]*))([^>]*>)/i, `$1 data-okjs-scope="${scopeId}"$3`);
}
function scopeCss(css, scopeId) {
    return css.replace(/([^{}]+)\{([^{}]*)\}/g, (_match, selector, body) => {
        const trimmed = selector.trim();
        if (!trimmed || trimmed.startsWith('@'))
            return `${selector}{${body}}`;
        const scoped = trimmed.split(',').map(item => `[data-okjs-scope="${scopeId}"] ${item.trim()}`).join(', ');
        return `${scoped}{${body}}`;
    });
}
function styleCode(style, id, scoped) {
    const styleId = `onekit-okjs-${id.replace(/[^a-z0-9_-]/gi, '-')}`;
    if (!style)
        return `\nconst __okjsStyleId = ${JSON.stringify(styleId)};\n`;
    const css = scoped ? scopeCss(style, styleId) : style;
    return `\nconst __okjsStyleId = ${JSON.stringify(styleId)};\nconst __okjsStyleText = ${JSON.stringify(css)};\nif (typeof document !== 'undefined' && !document.querySelector('[data-okjs-style="' + __okjsStyleId + '"]')) {\n  const __okjsStyle = document.createElement('style');\n  __okjsStyle.setAttribute('data-okjs-style', __okjsStyleId);\n  __okjsStyle.textContent = __okjsStyleText;\n  document.head.appendChild(__okjsStyle);\n}\n`;
}
function compileOkjs(source, id = 'component.okjs') {
    const block = parseOkjs(source, id);
    const styleId = `onekit-okjs-${id.replace(/[^a-z0-9_-]/gi, '-')}`;
    const template = block.styleScoped ? scopeTemplate(block.template, styleId) : block.template;
    const script = block.script
        ? block.script.replace(/export\s+default\s+/, 'const __okjsUserExport = ')
        : 'const __okjsUserExport = {};';
    const options = `const __okjsOptions = typeof __okjsUserExport === 'object' && __okjsUserExport !== null ? __okjsUserExport : {};`;
    const style = styleCode(block.style, id, block.styleScoped);
    const sourceComment = `\n//# sourceURL=${id}\n`;
    const code = `import { defineComponent as __okjsDefineComponent, hotUpdateComponent as __okjsHotUpdate } from 'getonekit';\n${script}\n${options}\nconst __okjsTemplate = ${JSON.stringify(template)};${style}\nconst __okjsComponent = __okjsDefineComponent({ ...__okjsOptions, template: __okjsTemplate });\nexport default __okjsComponent;\nif (import.meta.hot) {\n  import.meta.hot.accept((__okjsNext) => {\n    const __okjsNextComponent = __okjsNext?.default;\n    if (__okjsNextComponent?.name) __okjsHotUpdate(__okjsNextComponent.name, __okjsNextComponent);\n  });\n  import.meta.hot.dispose(() => {\n    if (typeof document !== 'undefined') document.querySelector('[data-okjs-style="' + __okjsStyleId + '"]')?.remove();\n  });\n}\n${sourceComment}`;
    return { code, map: null };
}

/**
 * Preserve a route literal so TypeScript can retain its path type in generated
 * route tables while keeping the runtime representation compatible with Route.
 */
/** Convert a file-system-like module key into a router path. */
function fileRouteKind(filePath) {
    const name = filePath.replace(/\\/g, '/').split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
    if (name === 'middleware' || name === '_middleware')
        return 'middleware';
    if (name === 'layout' || name === '_layout')
        return 'layout';
    return 'route';
}
function routeManifestEntry(filePath, options) {
    const kind = fileRouteKind(filePath);
    const conventionPath = kind === 'route' ? filePath : filePath.replace(/[\\/]([^\\/]+)$/, '');
    const path = filePathToRoutePath(conventionPath, options.root ?? '');
    const relative = path.replace(/^\//, '');
    const segments = relative.split('/').filter(Boolean);
    const dynamicSegments = segments.filter(segment => segment.startsWith(':') || segment === '*' || segment === '*?');
    const entry = {
        path,
        file: filePath,
        kind,
        ...(segments.length > 1 ? { parentPath: `/${segments.slice(0, -1).join('/')}` } : {}),
        ...(dynamicSegments.length ? { dynamic: true } : {}),
        ...(dynamicSegments.some(segment => segment === '*' || segment === '*?') ? { catchAll: true } : {}),
        ...(dynamicSegments.some(segment => segment === '*?') ? { optional: true } : {}),
    };
    return entry;
}
/** Find page files that normalize to the same or an ambiguous URL pattern. */
function findFileRouteConflicts(manifest) {
    const entriesByPattern = new Map();
    const canonicalPath = (path) => path
        .replace(/:[^/]+/g, ':param')
        .replace(/\*\?/g, '*?')
        .replace(/\*/g, '*');
    for (const entry of manifest.routes) {
        const entries = entriesByPattern.get(canonicalPath(entry.path)) ?? [];
        entries.push(entry);
        entriesByPattern.set(canonicalPath(entry.path), entries);
    }
    return [...entriesByPattern.values()]
        .filter(entries => entries.length > 1)
        .map(entries => ({
        path: entries[0].path,
        files: entries.map(entry => entry.file).sort(),
    }))
        .sort((left, right) => left.path.localeCompare(right.path));
}
/** Return explicit directory-scoped layout/middleware metadata without composing it. */
function createFileRouteAssociations(manifest) {
    const containing = (entry, kind) => manifest[kind]
        .filter(candidate => candidate.path === '/' || candidate.path === entry.path || entry.path === '/' || entry.path.startsWith(`${candidate.path}/`))
        .sort((left, right) => left.path.localeCompare(right.path) || left.file.localeCompare(right.file))
        .map(candidate => candidate.file);
    return manifest.routes.map(entry => ({
        path: entry.path,
        layouts: containing(entry, 'layouts'),
        middleware: containing(entry, 'middleware'),
    }));
}
function createFileRouteManifest(filePaths, options = {}) {
    const entries = filePaths
        .filter(filePath => options.includePrivate || !filePath.split(/[\\/]/).some(segment => segment.startsWith('_') && !/^_?(?:layout|middleware)(?:\.[^.]+)?$/.test(segment)))
        .map(filePath => routeManifestEntry(filePath, options))
        .filter(entry => options.includeInfrastructure || entry.kind === 'route')
        .sort((left, right) => left.path.localeCompare(right.path) || left.kind.localeCompare(right.kind) || left.file.localeCompare(right.file));
    return {
        version: 1,
        root: options.root ?? '',
        routes: entries.filter(entry => entry.kind === 'route'),
        layouts: entries.filter(entry => entry.kind === 'layout'),
        middleware: entries.filter(entry => entry.kind === 'middleware'),
    };
}
function filePathToRoutePath(filePath, root = '') {
    let value = filePath.replace(/\\/g, '/');
    if (root) {
        const normalizedRoot = root.replace(/\\/g, '/').replace(/\/$/, '');
        if (value === normalizedRoot)
            value = '';
        else if (value.startsWith(`${normalizedRoot}/`))
            value = value.slice(normalizedRoot.length + 1);
    }
    value = value.replace(/^\.\//, '').replace(/\.(?:[cm]?[jt]sx?|vue|svelte)$/i, '');
    const segments = value.split('/').filter(Boolean);
    const routeSegments = [];
    for (const segment of segments) {
        if (/^(?:index|page)$/.test(segment))
            continue;
        if (segment === '_layout' || segment === 'layout' || /^\(.+\)$/.test(segment))
            continue;
        if (/^\[\[\.\.\.(.+)\]\]$/.test(segment)) {
            routeSegments.push('*?');
            continue;
        }
        if (/^\[\.\.\.(.+)\]$/.test(segment)) {
            routeSegments.push('*');
            continue;
        }
        const dynamic = segment.match(/^\[(.+)\]$/);
        routeSegments.push(dynamic ? `:${dynamic[1]}` : segment);
    }
    return routeSegments.length ? `/${routeSegments.join('/')}` : '/';
}

const DEFAULT_SECURITY_CONFIG = {
    ALLOWED_TAGS: [
        'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li', 'a', 'img', 'br', 'strong', 'em', 'b', 'i',
        'table', 'thead', 'tbody', 'tr', 'th', 'td', 'input', 'button',
        'main', 'section', 'article', 'header', 'footer', 'nav', 'aside',
        'form', 'label', 'select', 'option', 'textarea', 'output'
    ],
    ALLOWED_ATTRIBUTES: [
        'id', 'class', 'style', 'href', 'src', 'alt', 'title', 'type',
        'name', 'value', 'placeholder', 'disabled', 'checked', 'selected',
        'width', 'height', 'colspan', 'rowspan', 'role', 'tabindex', 'target', 'rel', 'aria-*', 'inputmode', 'data-*'
    ],
    enableSanitization: true,
    enableValidation: true
};
let securityConfig = { ...DEFAULT_SECURITY_CONFIG };
// Sanitize HTML content with enhanced security
function sanitizeHTML(html) {
    if (!securityConfig.enableSanitization)
        return html;
    if (typeof document === 'undefined') {
        // DOM-free SSR (Node/edge): no parser is available, so strip the
        // executable constructs a string pass can identify reliably. Template
        // interpolations are escaped by callers; treat remaining markup as
        // developer-authored and prefer VNode rendering for untrusted content.
        return html
            .replace(/<\s*(script|iframe|object|embed|base|link|meta|form)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
            .replace(/<\s*(script|iframe|object|embed|base|link|meta)\b[^>]*\/?>/gi, '')
            .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/\s(href|src|action|formaction|poster)\s*=\s*(?:"\s*(?:javascript|vbscript|data)\s*:[^"]*"|'\s*(?:javascript|vbscript|data)\s*:[^']*'|(?:javascript|vbscript|data):[^\s>]*)/gi, '');
    }
    const div = document.createElement('div');
    div.innerHTML = html;
    const sanitizeNode = (node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node;
            const tagName = element.tagName.toLowerCase();
            if (!securityConfig.ALLOWED_TAGS.includes(tagName)) {
                element.remove();
                return;
            }
            // Remove disallowed attributes and dangerous ones
            const attributes = Array.from(element.attributes);
            for (const attr of attributes) {
                const attrName = attr.name.toLowerCase();
                const attrValue = attr.value;
                // Check for dangerous attribute patterns
                const dangerousAttrPatterns = [
                    /^on\w+$/i, // Event handlers
                    /^javascript:/i,
                    /^vbscript:/i,
                    /^data:/i,
                    /expression\s*\(/i,
                    /eval\s*\(/i,
                    /Function\s*\(/i
                ];
                const isDangerous = dangerousAttrPatterns.some(pattern => pattern.test(attrName) || pattern.test(attrValue));
                const isDirective = attrName.startsWith('ok-') && /^ok-[a-z][a-z0-9-]*(?:\.[a-z0-9_-]+)*$/i.test(attrName);
                const isAllowed = isDirective || securityConfig.ALLOWED_ATTRIBUTES.some(allowed => {
                    if (allowed.endsWith('*')) {
                        return attrName.startsWith(allowed.slice(0, -1));
                    }
                    return attrName === allowed;
                });
                if (!isAllowed || isDangerous) {
                    element.removeAttribute(attr.name);
                }
            }
            // Sanitize children
            const children = Array.from(element.childNodes);
            for (const child of children) {
                sanitizeNode(child);
            }
        }
        else if (node.nodeType === Node.TEXT_NODE) {
            // Ensure text nodes don't contain dangerous content
            const textContent = node.textContent || '';
            const dangerousTextPatterns = [
                /javascript:/i,
                /vbscript:/i,
                /data:/i,
                /on\w+\s*=/i
            ];
            if (dangerousTextPatterns.some(pattern => pattern.test(textContent))) {
                node.textContent = textContent.replace(/javascript:|vbscript:|data:|on\w+=/gi, '');
            }
        }
    };
    sanitizeNode(div);
    return div.innerHTML;
}
// Validate URL protocols without requiring a browser global. Relative URLs are allowed.
function isSafeURL(url, base = 'http://onekit.invalid/') {
    if (!securityConfig.enableValidation)
        return true;
    try {
        const parsed = new URL(url, base);
        return ['http:', 'https:'].includes(parsed.protocol);
    }
    catch {
        return false;
    }
}
// Sanitize URL
function sanitizeURL(url) {
    if (!securityConfig.enableValidation)
        return url;
    try {
        const origin = typeof window !== 'undefined' ? window.location.origin : 'http://onekit.invalid';
        const parsed = new URL(url, origin);
        if (!isSafeURL(url, `${origin}/`))
            return '';
        return parsed.href;
    }
    catch {
        return '';
    }
}
// Reject CSS values that can execute markup or trigger legacy CSS script bindings.
function sanitizeStyleValue(value) {
    if (!securityConfig.enableValidation)
        return value;
    const unsafe = /(?:javascript|vbscript|data)\s*:|expression\s*\(|url\s*\(\s*["']?\s*(?:javascript|vbscript|data):|-moz-binding|behavior\s*:/i;
    return unsafe.test(value) ? '' : value;
}
// Deep clone with security checks
function deepCloneSafe(obj) {
    if (obj === null || typeof obj !== 'object')
        return obj;
    if (obj instanceof Date)
        return new Date(obj);
    if (obj instanceof RegExp)
        return new RegExp(obj);
    if (typeof obj === 'function')
        return obj; // Functions are allowed but not cloned
    if (Array.isArray(obj)) {
        return obj.map(item => deepCloneSafe(item));
    }
    const cloned = Object.create(null);
    for (const key of Object.keys(obj)) {
        if (validateStorageKey(key) || !['__proto__', 'constructor', 'prototype'].includes(key)) {
            cloned[key] = deepCloneSafe(obj[key]);
        }
    }
    return cloned;
}
// Validate storage key
function validateStorageKey(key) {
    if (!securityConfig.enableValidation)
        return true;
    // Prevent prototype pollution and other attacks
    const dangerousKeys = [
        '__proto__',
        'constructor',
        'prototype',
        'toString',
        'valueOf',
        'hasOwnProperty',
        'isPrototypeOf'
    ];
    return !dangerousKeys.includes(key) && typeof key === 'string' && key.length > 0;
}

/* OneKit style: a tiny host registry breaks the component <-> vdom import cycle.
   The vdom renderer only needs to activate, update, and destroy component
   instances it encounters; the component module registers those operations
   when it loads. A component instance can only exist after the component
   module has loaded, so the host is always registered before first use. */
let host = null;
function registerComponentHost(next) {
    host = next;
}
function getComponentHost() {
    if (!host) {
        throw new Error('OneKit component host is not registered; import the component module before rendering component vnodes.');
    }
    return host;
}

/* OneKit style: predictable DOM ownership, keyed updates, explicit prop diffing, and small renderer primitives. */
const eventListeners = new WeakMap();
const booleanAttributes$1 = new Set([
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
        element.setAttribute(prop, booleanAttributes$1.has(prop.toLowerCase()) ? '' : 'true');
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

// OneKit DevTools foundation: opt-in, browser/SSR-safe event inspection.
//
// Everything that leaves this module (history, listener events, inspector
// snapshots) passes through `devToolsSnapshot`: cycles become markers,
// secret-looking keys are redacted, and depth/breadth/string size are
// bounded, so inspecting app state can neither leak credentials nor blow
// up on huge or self-referential values.
let enabled = false;
let nextTargetId = 1;
let nextEffectId = 1;
const targetIds = new WeakMap();
const effectIds = new WeakMap();
const inspectors = new Map();
const resources = new Map();
const dependencies = new Map();
const scopeIds = new WeakMap();
let nextScopeId = 1;
function recordDevToolsError(error, context = 'Unknown') {
    const normalized = error instanceof Error ? error : new Error(String(error));
    emitDevToolsEvent({
        error: {
            name: normalized.name || 'Error',
            message: normalized.message,
            ...(normalized.stack ? { stack: normalized.stack } : {})
        }
    });
}
function getDevToolsTargetId(target) {
    const existing = targetIds.get(target);
    if (existing)
        return existing;
    const id = nextTargetId++;
    targetIds.set(target, id);
    return id;
}
function getDevToolsScopeId(scope) {
    const existing = scopeIds.get(scope);
    if (existing)
        return existing;
    const id = nextScopeId++;
    scopeIds.set(scope, id);
    return id;
}
/**
 * Register a named inspector provider shown by `bridge.getInspectors()`.
 * Inspectors registered while DevTools is enabled are session inspectors
 * and are removed by `dispose()`; ones registered while disabled (the
 * built-in component/store inspectors) persist across dispose/re-enable.
 * Returns an unregister function for this provider.
 */
function registerDevToolsInspector(name, provider) {
    const existing = inspectors.get(name);
    inspectors.set(name, { provider, session: existing ? existing.session : enabled });
    return () => {
        if (inspectors.get(name)?.provider === provider)
            inspectors.delete(name);
    };
}
function getDevToolsEffectId(effect) {
    const existing = effectIds.get(effect);
    if (existing)
        return existing;
    const id = nextEffectId++;
    effectIds.set(effect, id);
    return id;
}
function registerDevToolsResource(resource) {
    return;
}
function disposeDevToolsResource(resourceId) {
    resources.delete(resourceId);
    dependencies.delete(resourceId);
}
function recordDevToolsDependency(effectId, targetId, key) {
    return;
}
function clearDevToolsDependencies(effectId) {
    dependencies.delete(effectId);
}
function emitDevToolsEvent(event) {
    return;
}

let activeScope = null;
const activeScopes = new Set();
class ScopeImpl {
    parent;
    createdAt = Date.now();
    id = getDevToolsScopeId(this);
    cleanups = new Set();
    children = new Set();
    disposedState = false;
    constructor(detached = false) {
        this.parent = detached ? null : activeScope;
        if (this.parent instanceof ScopeImpl)
            this.parent.children.add(this);
        activeScopes.add(this);
        emitDevToolsEvent({ scopeId: this.id});
    }
    get disposed() { return this.disposedState; }
    run(fn) {
        if (this.disposedState)
            throw new Error('[OneKit] Cannot run a disposed scope');
        const previous = activeScope;
        activeScope = this;
        try {
            return fn();
        }
        finally {
            activeScope = previous;
        }
    }
    add(dispose) {
        if (this.disposedState) {
            dispose();
            return () => undefined;
        }
        let active = true;
        const wrapped = () => {
            if (!active)
                return;
            active = false;
            this.cleanups.delete(wrapped);
            dispose();
        };
        this.cleanups.add(wrapped);
        return wrapped;
    }
    diagnostics() {
        return {
            id: this.id,
            disposed: this.disposedState,
            createdAt: this.createdAt,
            ageMs: Math.max(0, Date.now() - this.createdAt),
            cleanupCount: this.cleanups.size,
            childCount: this.children.size,
        };
    }
    dispose() {
        if (this.disposedState)
            return;
        this.disposedState = true;
        for (const child of Array.from(this.children))
            child.dispose();
        this.children.clear();
        for (const cleanup of Array.from(this.cleanups).reverse()) {
            try {
                cleanup();
            }
            catch (error) {
                console.warn('[OneKit] Scope cleanup failed', error);
            }
        }
        this.cleanups.clear();
        activeScopes.delete(this);
        if (this.parent instanceof ScopeImpl)
            this.parent.children.delete(this);
        emitDevToolsEvent({ scopeId: this.id});
    }
}
function effectScope(detached = false) { return new ScopeImpl(detached); }
function getCurrentScope() { return activeScope; }
function onScopeDispose(dispose) {
    if (!activeScope)
        return () => undefined;
    return activeScope.add(dispose);
}

// Reactive State Management Module (Vue 3-style)
const watchers = {};
// Dependency tracking
const targetMap = new WeakMap();
const proxyCache = new WeakMap();
const proxySet = new WeakSet();
const rawMap = new WeakMap();
const ITERATE_KEY = Symbol('onekit.iterate');
let activeEffect = null;
const effectStack = [];
// Batch updates
let batchDepth = 0;
const updateQueue = new Set();
let isFlushing = false;
function queueJob(job) {
    if (!updateQueue.has(job)) {
        updateQueue.add(job);
        if (!isFlushing) {
            isFlushing = true;
            queueMicrotask(flushJobs);
        }
    }
}
function flushJobs() {
    if (isFlushing && updateQueue.size === 0) {
        isFlushing = false;
        return;
    }
    const jobs = Array.from(updateQueue);
    updateQueue.clear();
    let firstError;
    for (const job of jobs) {
        if (job.stopped)
            continue;
        try {
            job();
        }
        catch (error) {
            if (firstError === undefined)
                firstError = error;
        }
    }
    isFlushing = false;
    if (firstError !== undefined)
        throw firstError;
}
const pendingEffects = new Map();
const computedCheckers = new WeakMap();
let triggerDepth = 0;
let flushingPending = false;
function flushPendingEffects() {
    if (flushingPending)
        return;
    flushingPending = true;
    let firstError;
    try {
        while (pendingEffects.size > 0) {
            const entries = Array.from(pendingEffects.entries());
            pendingEffects.clear();
            for (const [effectFn, pending] of entries) {
                if (effectFn.stopped)
                    continue;
                if (!pending.direct && pending.computeds.size > 0) {
                    let changed = false;
                    for (const checkChanged of pending.computeds) {
                        if (checkChanged())
                            changed = true;
                    }
                    if (!changed)
                        continue;
                }
                try {
                    if (effectFn.options?.scheduler) {
                        effectFn.options.scheduler(effectFn);
                    }
                    else if (batchDepth > 0) {
                        queueJob(effectFn);
                    }
                    else {
                        effectFn();
                    }
                }
                catch (error) {
                    if (firstError === undefined)
                        firstError = error;
                }
            }
        }
    }
    finally {
        flushingPending = false;
    }
    if (firstError !== undefined)
        throw firstError;
}
function runCleanups(effectFn) {
    const callbacks = effectFn.cleanups.splice(0);
    callbacks.forEach(callback => {
        try {
            callback();
        }
        catch (error) {
            console.error('OneKit effect cleanup failed:', error);
        }
    });
}
function cleanup(effectFn) {
    clearDevToolsDependencies(getDevToolsEffectId(effectFn));
    effectFn.deps.forEach(dep => dep.delete(effectFn));
    effectFn.deps.length = 0;
}
function track(target, key) {
    if (!activeEffect || activeEffect.stopped)
        return;
    let depsMap = targetMap.get(target);
    if (!depsMap) {
        depsMap = new Map();
        targetMap.set(target, depsMap);
    }
    let dep = depsMap.get(key);
    if (!dep) {
        dep = new Set();
        depsMap.set(key, dep);
    }
    if (!dep.has(activeEffect)) {
        dep.add(activeEffect);
        activeEffect.deps.push(dep);
        recordDevToolsDependency(getDevToolsEffectId(activeEffect), getDevToolsTargetId(target));
    }
}
function isArrayIndex(key) {
    return typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key);
}
function trigger(target, key, oldValue, newValue) {
    emitDevToolsEvent({
        targetId: getDevToolsTargetId(target)});
    const depsMap = targetMap.get(target);
    if (!depsMap)
        return;
    const effectsToRun = new Set();
    depsMap.get(key)?.forEach(effect => effectsToRun.add(effect));
    // Array index additions change length, while shortening an array invalidates
    // effects that read removed indexes. The implicit length write performed by
    // push/splice is not consistently observable through a Proxy set trap.
    if (Array.isArray(target)) {
        if (isArrayIndex(key) && Number(key) >= target.length - 1) {
            depsMap.get('length')?.forEach(effect => effectsToRun.add(effect));
        }
        if (key === 'length' && typeof newValue === 'number') {
            depsMap.forEach((effects, depKey) => {
                if (isArrayIndex(depKey) && Number(depKey) >= newValue) {
                    effects.forEach(effect => effectsToRun.add(effect));
                }
            });
        }
    }
    if (effectsToRun.size === 0)
        return;
    const checker = key === 'value' ? computedCheckers.get(target) : undefined;
    triggerDepth += 1;
    try {
        effectsToRun.forEach(effect => {
            if (effect.stopped)
                return;
            if (effectStack.includes(effect)) {
                // Self-trigger: rerun after the current run instead of dropping it.
                effect.rerunRequested = true;
                return;
            }
            if (effect.isComputed && effect.options?.scheduler) {
                effect.options.scheduler(effect);
                return;
            }
            let pending = pendingEffects.get(effect);
            if (!pending) {
                pending = { direct: false, computeds: new Set() };
                pendingEffects.set(effect, pending);
            }
            if (checker)
                pending.computeds.add(checker);
            else
                pending.direct = true;
        });
    }
    finally {
        triggerDepth -= 1;
        if (triggerDepth === 0)
            flushPendingEffects();
    }
}
function isPlainObjectOrArray(value) {
    if (Array.isArray(value))
        return true;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
function reactive(obj) {
    if (proxySet.has(obj))
        return obj;
    if (!isPlainObjectOrArray(obj))
        return obj;
    const cached = proxyCache.get(obj);
    if (cached)
        return cached;
    const proxy = new Proxy(obj, {
        get(target, key, receiver) {
            const result = Reflect.get(target, key, receiver);
            track(target, key);
            if (Array.isArray(target) &&
                typeof result === 'function' &&
                ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'].includes(key)) {
                // Mutators perform many internal writes; batch them so effects only
                // observe the final state, never intermediate sort/splice states.
                return (...args) => batch(() => result.apply(receiver, args));
            }
            if (typeof result === 'object' && result !== null) {
                return reactive(result);
            }
            return result;
        },
        set(target, key, value, receiver) {
            const rawValue = (typeof value === 'object' && value !== null && rawMap.has(value))
                ? rawMap.get(value) : value;
            const hadKey = Object.prototype.hasOwnProperty.call(target, key);
            const oldValue = Reflect.get(target, key, receiver);
            const result = Reflect.set(target, key, rawValue, receiver);
            if (!Object.is(oldValue, rawValue)) {
                trigger(target, key, oldValue, rawValue);
                if (!hadKey)
                    trigger(target, ITERATE_KEY);
                if (watchers[key]) {
                    watchers[key].forEach(watcher => {
                        watcher.callback(rawValue, oldValue, watcher.property);
                    });
                }
            }
            else if (!hadKey) {
                trigger(target, ITERATE_KEY);
            }
            return result;
        },
        deleteProperty(target, key) {
            const hadKey = Object.prototype.hasOwnProperty.call(target, key);
            const oldValue = Reflect.get(target, key);
            const result = Reflect.deleteProperty(target, key);
            if (result && hadKey) {
                trigger(target, key, oldValue, undefined);
                trigger(target, ITERATE_KEY);
                if (Array.isArray(target) && isArrayIndex(key))
                    trigger(target, 'length');
            }
            return result;
        },
        has(target, key) {
            track(target, key);
            return Reflect.has(target, key);
        },
        ownKeys(target) {
            track(target, ITERATE_KEY);
            return Reflect.ownKeys(target);
        }
    });
    proxyCache.set(obj, proxy);
    proxySet.add(proxy);
    rawMap.set(proxy, obj);
    return proxy;
}
function effect(fn, options = {}) {
    const effectFn = (() => {
        if (effectFn.stopped)
            return;
        if (effectStack.includes(effectFn)) {
            effectFn.rerunRequested = true;
            return;
        }
        let iterations = 0;
        let result;
        do {
            effectFn.rerunRequested = false;
            // Nested effects from the previous run are owned by this effect:
            // stop them before rerunning so they cannot leak across reruns.
            if (effectFn.children) {
                Array.from(effectFn.children).forEach(child => stop(child));
                effectFn.children.clear();
            }
            emitDevToolsEvent({ effectId: getDevToolsEffectId(effectFn)});
            runCleanups(effectFn);
            cleanup(effectFn);
            try {
                effectStack.push(effectFn);
                activeEffect = effectFn;
                const registerCleanup = callback => {
                    if (!effectFn.stopped)
                        effectFn.cleanups.push(callback);
                };
                result = fn(registerCleanup);
            }
            finally {
                effectStack.pop();
                activeEffect = effectStack[effectStack.length - 1] || null;
            }
            iterations += 1;
            if (effectFn.rerunRequested && iterations >= 100) {
                throw new Error('[OneKit] Maximum recursive effect updates exceeded (100); an effect is triggering itself unconditionally');
            }
        } while (effectFn.rerunRequested && !effectFn.stopped);
        return result;
    });
    effectFn.deps = [];
    effectFn.cleanups = [];
    effectFn.children = new Set();
    effectFn.options = options;
    if (activeEffect && activeEffect !== effectFn) {
        activeEffect.children?.add(effectFn);
    }
    const effectId = getDevToolsEffectId(effectFn);
    const ownerScope = getCurrentScope();
    registerDevToolsResource({
        ownerId: ownerScope ? getDevToolsScopeId(ownerScope) : null});
    emitDevToolsEvent({
        ownerId: ownerScope ? getDevToolsScopeId(ownerScope) : null});
    if (!options.lazy) {
        effectFn();
    }
    onScopeDispose(() => {
        emitDevToolsEvent({
            ownerId: ownerScope ? getDevToolsScopeId(ownerScope) : null});
        disposeDevToolsResource(effectId);
        stop(effectFn);
    });
    return effectFn;
}
function stop(runner) {
    const effectFn = runner;
    if (effectFn.children) {
        Array.from(effectFn.children).forEach(child => stop(child));
        effectFn.children.clear();
    }
    effectFn.stopped = true;
    runCleanups(effectFn);
    emitDevToolsEvent({ effectId: getDevToolsEffectId(effectFn)});
    cleanup(effectFn);
}
function batch(fn) {
    batchDepth += 1;
    try {
        return fn();
    }
    finally {
        batchDepth -= 1;
        if (batchDepth === 0)
            flushJobs();
    }
}

const blockedIdentifiers = new Set(['globalThis', 'window', 'document', 'Function', 'eval', 'constructor', '__proto__', 'prototype', 'import', 'new']);
function tokenize(input) {
    const tokens = [];
    let index = 0;
    while (index < input.length) {
        const rest = input.slice(index);
        const whitespace = rest.match(/^\s+/);
        if (whitespace) {
            index += whitespace[0].length;
            continue;
        }
        const string = rest.match(/^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
        if (string) {
            tokens.push({ type: 'string', value: string[0] });
            index += string[0].length;
            continue;
        }
        const number = rest.match(/^\d+(?:\.\d+)?/);
        if (number) {
            tokens.push({ type: 'number', value: number[0] });
            index += number[0].length;
            continue;
        }
        const identifier = rest.match(/^[A-Za-z_$][\w$]*/);
        if (identifier) {
            if (blockedIdentifiers.has(identifier[0]))
                throw new Error(`Blocked identifier: ${identifier[0]}`);
            tokens.push({ type: 'identifier', value: identifier[0] });
            index += identifier[0].length;
            continue;
        }
        const operator = rest.match(/^(===|!==|==|!=|>=|<=|&&|\|\||[+\-*/%><!?:.,()[\]])/);
        if (operator) {
            const value = operator[0];
            tokens.push({ type: value.match(/^[()[\].,?:]$/) ? 'punctuation' : 'operator', value });
            index += value.length;
            continue;
        }
        throw new Error(`Unsupported token near: ${rest.slice(0, 12)}`);
    }
    tokens.push({ type: 'eof', value: '' });
    return tokens;
}
class Parser {
    tokens;
    context;
    index = 0;
    constructor(tokens, context) {
        this.tokens = tokens;
        this.context = context;
    }
    parse() {
        const result = this.parseConditional();
        if (this.peek().type !== 'eof')
            throw new Error(`Unexpected token: ${this.peek().value}`);
        return result;
    }
    peek() { return this.tokens[this.index]; }
    take(value) {
        const token = this.peek();
        if (value && token.value !== value)
            throw new Error(`Expected ${value}, received ${token.value}`);
        this.index += 1;
        return token;
    }
    parseConditional() {
        const condition = this.parseOr();
        if (this.peek().value !== '?')
            return condition;
        this.take('?');
        const whenTrue = this.parseConditional();
        this.take(':');
        const whenFalse = this.parseConditional();
        return condition ? whenTrue : whenFalse;
    }
    parseOr() {
        let value = this.parseAnd();
        while (this.peek().value === '||') {
            this.take();
            const right = this.parseAnd();
            value = value || right;
        }
        return value;
    }
    parseAnd() {
        let value = this.parseEquality();
        while (this.peek().value === '&&') {
            this.take();
            const right = this.parseEquality();
            value = value && right;
        }
        return value;
    }
    parseEquality() {
        let value = this.parseComparison();
        while (['===', '!==', '==', '!='].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseComparison();
            value = operator === '===' ? value === right : operator === '!==' ? value !== right : operator === '==' ? value == right : value != right;
        }
        return value;
    }
    parseComparison() {
        let value = this.parseTerm();
        while (['>', '<', '>=', '<='].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseTerm();
            if (operator === '>')
                value = value > right;
            if (operator === '<')
                value = value < right;
            if (operator === '>=')
                value = value >= right;
            if (operator === '<=')
                value = value <= right;
        }
        return value;
    }
    parseTerm() {
        let value = this.parseFactor();
        while (['+', '-'].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseFactor();
            value = operator === '+' ? value + right : value - right;
        }
        return value;
    }
    parseFactor() {
        let value = this.parseUnary();
        while (['*', '/', '%'].includes(this.peek().value)) {
            const operator = this.take().value;
            const right = this.parseUnary();
            if (operator === '*')
                value = value * right;
            if (operator === '/')
                value = value / right;
            if (operator === '%')
                value = value % right;
        }
        return value;
    }
    parseUnary() {
        if (this.peek().value === '!') {
            this.take();
            return !this.parseUnary();
        }
        if (this.peek().value === '-') {
            this.take();
            return -this.parseUnary();
        }
        if (this.peek().value === '+') {
            this.take();
            return +this.parseUnary();
        }
        return this.parsePostfix().value;
    }
    parsePostfix() {
        let reference = this.parsePrimary();
        while (this.peek().value === '.' || this.peek().value === '[' || this.peek().value === '(') {
            if (this.peek().value === '.') {
                this.take('.');
                const key = this.take().value;
                if (blockedIdentifiers.has(key))
                    throw new Error(`Blocked property: ${key}`);
                const owner = reference.value;
                reference = { value: owner == null ? undefined : owner[key], owner };
            }
            else if (this.peek().value === '[') {
                this.take('[');
                const key = this.parseConditional();
                this.take(']');
                const owner = reference.value;
                reference = { value: owner == null ? undefined : owner[key], owner };
            }
            else {
                this.take('(');
                const args = [];
                if (this.peek().value !== ')') {
                    do {
                        args.push(this.parseConditional());
                    } while (this.peek().value === ',' && (this.take(), true));
                }
                this.take(')');
                if (typeof reference.value !== 'function')
                    throw new Error('Expression value is not callable');
                reference = { value: reference.value.apply(reference.owner ?? this.context, args), owner: this.context };
            }
        }
        return reference;
    }
    parsePrimary() {
        const token = this.take();
        if (token.type === 'number')
            return { value: Number(token.value), owner: this.context };
        if (token.type === 'string')
            return { value: JSON.parse(token.value[0] === '"' ? token.value : `"${token.value.slice(1, -1).replace(/"/g, '\\"')}"`), owner: this.context };
        if (token.value === '(') {
            const value = this.parseConditional();
            this.take(')');
            return { value, owner: this.context };
        }
        if (token.type === 'identifier') {
            if (token.value === 'true')
                return { value: true, owner: this.context };
            if (token.value === 'false')
                return { value: false, owner: this.context };
            if (token.value === 'null')
                return { value: null, owner: this.context };
            return { value: this.context[token.value], owner: this.context };
        }
        throw new Error(`Unexpected token: ${token.value}`);
    }
}
function evaluateSafeExpression(expression, context) {
    if (!expression.trim() || /[;{}]|=>|`/.test(expression))
        return undefined;
    try {
        return new Parser(tokenize(expression), context ?? {}).parse();
    }
    catch {
        return undefined;
    }
}

// Template Engine Module with Directives
const directives = {};
/**
 * Register (or replace) a directive usable as `ok-<name>` in templates.
 * Returns an unregister function that removes this handler only if it is
 * still the registered one, so a later replacement is never clobbered.
 * Existing callers that ignore the return value are unaffected.
 */
function registerDirective(name, handler) {
    directives[name] = handler;
    return () => {
        if (directives[name] === handler) {
            delete directives[name];
        }
    };
}
// Parse directive from attribute name
function parseDirective(attrName) {
    // Directive names may be kebab-case (ok-my-directive); modifiers follow a dot.
    const directiveRegex = /^ok-([a-zA-Z_][a-zA-Z0-9_-]*?)(?:\.(.*))?$/;
    const match = attrName.match(directiveRegex);
    if (!match)
        return null;
    const name = match[1];
    const modifiers = match[2] ? match[2].split('.') : [];
    return { name, modifiers, rawName: attrName };
}
// Evaluate the deliberately small, side-effect-limited expression grammar.
// No dynamic JavaScript compilation is used here.
function evaluateExpression(expression, context) {
    return evaluateSafeExpression(expression, context ?? {});
}
function assignExpression(expression, context, value) {
    const path = expression.trim().split('.');
    if (!path.length || path.some(part => !/^[A-Za-z_$][\w$]*$/.test(part)))
        return false;
    let target = context;
    for (const key of path.slice(0, -1)) {
        if (target == null || typeof target !== 'object')
            return false;
        target = target[key];
    }
    if (target == null || typeof target !== 'object')
        return false;
    target[path[path.length - 1]] = value;
    return true;
}
// Compile template with directives. When `adoptRoot` is given (hydration),
// directive/interpolation bindings attach to the existing server-rendered
// nodes paired by position instead of the freshly parsed template nodes, and
// interpolation does not rewrite server text until the value actually
// changes. Returns null when the server structure cannot be paired.
function compileTemplate(template, context, adoptRoot, options = {}) {
    // Create a temporary container
    const container = document.createElement('div');
    container.innerHTML = sanitizeHTML(template);
    const templateRoot = container.firstElementChild;
    let adoptPairs = null;
    if (adoptRoot) {
        if (!templateRoot || templateRoot.tagName !== adoptRoot.tagName)
            return null;
        adoptPairs = new Map();
        const pair = (templateNode, adoptNode) => {
            if (templateNode.nodeType !== adoptNode.nodeType)
                return false;
            if (templateNode.nodeType === Node.ELEMENT_NODE &&
                templateNode.tagName !== adoptNode.tagName)
                return false;
            if (templateNode.childNodes.length !== adoptNode.childNodes.length)
                return false;
            adoptPairs.set(templateNode, adoptNode);
            if (templateNode.nodeType === Node.ELEMENT_NODE) {
                const templateEl = templateNode;
                const adoptEl = adoptNode;
                Array.from(templateEl.attributes).forEach((attr) => {
                    if (!attr.name.startsWith('ok-'))
                        adoptEl.setAttribute(attr.name, attr.value);
                });
                Array.from(adoptEl.attributes).forEach((attr) => {
                    if (attr.name.startsWith('ok-'))
                        adoptEl.removeAttribute(attr.name);
                    else if (!options.preserveServerText && !templateEl.hasAttribute(attr.name)) {
                        adoptEl.removeAttribute(attr.name);
                    }
                });
            }
            for (let i = 0; i < templateNode.childNodes.length; i += 1) {
                if (!pair(templateNode.childNodes[i], adoptNode.childNodes[i]))
                    return false;
            }
            return true;
        };
        if (!pair(templateRoot, adoptRoot))
            return null;
    }
    const resolveNode = (node) => adoptPairs?.get(node) ?? node;
    // Process all elements for directives.
    //
    // Directives inside an ok-for row (including other directives on the
    // ok-for element itself, and any nested ok-for) are NOT bound here: the
    // item/index variables are not in scope at this level. Their attributes
    // stay in place so the ok-for handler's per-item compileTemplate call
    // binds them against the item context. Only the ok-for attribute itself
    // is consumed at this level.
    const hasForDirective = (element) => Array.from(element.attributes).some(attr => parseDirective(attr.name)?.name === 'for');
    const elements = container.querySelectorAll('*');
    // Snapshot before collection removes any ok-for attribute, so row
    // descendants are still recognisable after their ancestor is processed.
    const forElements = new Set();
    elements.forEach(element => {
        if (hasForDirective(element))
            forElements.add(element);
    });
    const isInsideForRow = (node) => {
        let current = node.parentNode;
        while (current && current !== container) {
            if (forElements.has(current))
                return true;
            current = current.parentNode;
        }
        return false;
    };
    const directiveBindings = [];
    elements.forEach(element => {
        if (isInsideForRow(element))
            return;
        const elementHasFor = forElements.has(element);
        const attributes = Array.from(element.attributes);
        attributes.forEach(attr => {
            const directive = parseDirective(attr.name);
            if (!directive)
                return;
            // Sibling directives on the ok-for element belong to the row scope.
            if (elementHasFor && directive.name !== 'for')
                return;
            const { name, modifiers, rawName } = directive;
            const expression = attr.value;
            // Remove the directive attribute
            element.removeAttribute(rawName);
            // Store binding for later processing
            directiveBindings.push({
                element,
                directive: name,
                expression,
                modifiers
            });
        });
    });
    // Process directive bindings
    directiveBindings.forEach(binding => {
        const handler = directives[binding.directive];
        if (!handler) {
            console.warn(`Unknown directive: o-${binding.directive}`);
            return;
        }
        const directiveCtx = {
            element: resolveNode(binding.element),
            expression: binding.expression,
            modifiers: binding.modifiers,
            rootContext: context
        };
        // Create reactive binding
        const getter = () => evaluateExpression(binding.expression, context);
        if (handler.bind) {
            // Event expressions must run only when the event fires, not during bind.
            directiveCtx.value = binding.directive === 'on' ? undefined : getter();
            handler.bind(directiveCtx);
        }
        let effectFn;
        if (handler.update) {
            // Create effect for reactive updates
            effectFn = effect(() => {
                const newValue = getter();
                directiveCtx.oldValue = directiveCtx.value;
                directiveCtx.value = newValue;
                handler.update(directiveCtx);
            });
        }
        binding.cleanup = () => {
            if (effectFn)
                stop(effectFn);
            handler.unbind?.(directiveCtx);
        };
        directiveCtx.element.__onekitTemplateCleanup = binding.cleanup;
        onScopeDispose(binding.cleanup);
    });
    // Compile text interpolations into fine-grained text-node effects.
    // Each effect updates only its own text node instead of replacing the root DOM.
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let currentNode = walker.nextNode();
    while (currentNode) {
        textNodes.push(currentNode);
        currentNode = walker.nextNode();
    }
    textNodes.forEach((textNode) => {
        const source = textNode.nodeValue ?? '';
        if (!/\{\{[^}]+\}\}/.test(source))
            return;
        // Row text is interpolated by the per-item compile, where the
        // item/index variables are in scope.
        if (isInsideForRow(textNode))
            return;
        const target = resolveNode(textNode);
        let firstRun = true;
        effect(() => {
            const rendered = source.replace(/\{\{([^}]+)\}\}/g, (_match, expression) => {
                const value = evaluateExpression(String(expression).trim(), context);
                return value === undefined || value === null ? '' : String(value);
            });
            // Hydration: preserve server text until the value actually changes.
            if (firstRun && adoptPairs && options.preserveServerText) {
                firstRun = false;
                return;
            }
            firstRun = false;
            target.nodeValue = rendered;
        });
    });
    // Return the first child (the actual template content)
    if (adoptRoot)
        return adoptRoot;
    return container.firstElementChild || container;
}
// Built-in directives
// ok-if directive
registerDirective('if', {
    bind(ctx) {
        ctx.element.style.display = ctx.value ? '' : 'none';
    },
    update(ctx) {
        ctx.element.style.display = ctx.value ? '' : 'none';
    }
});
// v-show directive
registerDirective('show', {
    bind(ctx) {
        ctx.element.style.display = ctx.value ? '' : 'none';
    },
    update(ctx) {
        ctx.element.style.display = ctx.value ? '' : 'none';
    }
});
// ok-for directive
registerDirective('for', {
    bind(ctx) {
        const forMatch = ctx.expression.match(/^\s*\(?(\w+)(?:\s*,\s*(\w+))?\)?\s+in\s+(.+)$/);
        if (!forMatch) {
            console.error('Invalid ok-for expression:', ctx.expression);
            return;
        }
        const [, itemName, indexName, collectionExpr] = forMatch;
        const templateElement = ctx.element.cloneNode(true);
        const parent = ctx.element.parentElement;
        if (!parent)
            return;
        parent.removeChild(ctx.element);
        let blocks = new Map();
        const itemKey = (item, index) => {
            if (item && typeof item === 'object') {
                const record = item;
                const key = record.id ?? record.key;
                if (typeof key === 'string' || typeof key === 'number')
                    return key;
            }
            return index;
        };
        const renderList = (items) => {
            if (!Array.isArray(items)) {
                console.error('ok-for collection must be an array:', collectionExpr);
                return;
            }
            const nextBlocks = new Map();
            const ordered = [];
            const seenKeys = new Set();
            items.forEach((item, index) => {
                const baseKey = itemKey(item, index);
                let key = baseKey;
                if (seenKeys.has(baseKey)) {
                    key = `${String(baseKey)}::duplicate:${index}`;
                    console.warn(`[OneKit] Duplicate ok-for key "${String(baseKey)}"; using a positional fallback for item ${index}.`);
                }
                seenKeys.add(key);
                const previous = blocks.get(key);
                if (previous) {
                    previous.context[itemName] = item;
                    if (indexName)
                        previous.context[indexName] = index;
                    nextBlocks.set(key, previous);
                    ordered.push(previous.element);
                    return;
                }
                // Row scope: item/index are reactive locals; every other name
                // delegates live to the parent context (no spread snapshot, so
                // root state and methods stay current inside the row, and writes
                // to non-local names land on the parent). Nested ok-for rows chain
                // through this context the same way.
                const locals = reactive({
                    [itemName]: item,
                    ...(indexName ? { [indexName]: index } : {}),
                });
                const parentContext = (ctx.rootContext ?? {});
                const context = new Proxy(locals, {
                    get(target, key) {
                        if (key in target)
                            return Reflect.get(target, key);
                        return parentContext[key];
                    },
                    set(target, key, value) {
                        if (key === itemName || key === indexName) {
                            return Reflect.set(target, key, value);
                        }
                        parentContext[key] = value;
                        return true;
                    },
                    has(target, key) {
                        return key in target || key in parentContext;
                    },
                });
                const scope = effectScope(true);
                const element = scope.run(() => compileTemplate(templateElement.outerHTML, context));
                const block = { key, element, scope, context };
                nextBlocks.set(key, block);
                ordered.push(element);
            });
            blocks.forEach((block, key) => {
                if (!nextBlocks.has(key))
                    block.scope.dispose();
            });
            ordered.forEach((element, index) => {
                const anchor = parent.childNodes[index] ?? null;
                if (anchor !== element)
                    parent.insertBefore(element, anchor);
            });
            Array.from(parent.childNodes).forEach((node) => {
                if (!ordered.includes(node))
                    parent.removeChild(node);
            });
            blocks = nextBlocks;
        };
        ctx.element.__onekitForUpdate = renderList;
        ctx.element.__onekitForCollectionExpr = collectionExpr;
        renderList(evaluateExpression(collectionExpr, ctx.rootContext));
        onScopeDispose(() => {
            blocks.forEach(block => block.scope.dispose());
            blocks.clear();
        });
    },
    update(ctx) {
        const element = ctx.element;
        const renderList = element.__onekitForUpdate;
        const collectionExpr = element.__onekitForCollectionExpr;
        renderList?.(collectionExpr ? evaluateExpression(collectionExpr, ctx.rootContext) : ctx.value);
    }
});
// v-bind directive
registerDirective('bind', {
    bind(ctx) {
        updateBind(ctx);
    },
    update(ctx) {
        updateBind(ctx);
    }
});
function updateBind(ctx) {
    const element = ctx.element;
    const attrName = ctx.modifiers[0] || 'value'; // Default to 'value' if no modifier
    if (attrName === 'class') {
        element.className = ctx.value == null ? '' : String(ctx.value);
    }
    else if (attrName === 'style') {
        if (ctx.value && typeof ctx.value === 'object') {
            Object.assign(element.style, ctx.value);
        }
        else {
            element.removeAttribute('style');
        }
    }
    else if (attrName === 'href' || attrName === 'src') {
        const safeURL = ctx.value == null ? '' : sanitizeURL(String(ctx.value));
        if (safeURL)
            element.setAttribute(attrName, safeURL);
        else
            element.removeAttribute(attrName);
    }
    else if (ctx.value == null || ctx.value === false) {
        element.removeAttribute(attrName);
    }
    else {
        element.setAttribute(attrName, String(ctx.value));
    }
}
// o-model directive
registerDirective('model', {
    bind(ctx) {
        const element = ctx.element;
        const eventType = getEventType(element);
        // Set initial value
        setElementValue(element, ctx.value);
        // Listen for changes
        const handler = () => {
            const newValue = getElementValue(element);
            if (!assignExpression(ctx.expression, ctx.rootContext, newValue)) {
                console.error('ok-model expression must be an assignable property path:', ctx.expression);
            }
        };
        element.addEventListener(eventType, handler);
        // Store cleanup
        element._vmodelCleanup = handler;
    },
    update(ctx) {
        const element = ctx.element;
        setElementValue(element, ctx.value);
    },
    unbind(ctx) {
        const element = ctx.element;
        const handler = element._vmodelCleanup;
        if (handler) {
            const eventType = getEventType(element);
            element.removeEventListener(eventType, handler);
        }
    }
});
function getEventType(element) {
    const tagName = element.tagName.toLowerCase();
    const type = element.type;
    if (tagName === 'select')
        return 'change';
    if (type === 'checkbox' || type === 'radio')
        return 'change';
    return 'input';
}
function getElementValue(element) {
    const tagName = element.tagName.toLowerCase();
    if (tagName === 'select') {
        const select = element;
        if (select.multiple) {
            return Array.from(select.selectedOptions).map(option => option.value);
        }
        return select.value;
    }
    const inputElement = element;
    const type = inputElement.type;
    if (type === 'checkbox') {
        return inputElement.checked;
    }
    if (type === 'radio') {
        return inputElement.checked ? inputElement.value : undefined;
    }
    if (type === 'number') {
        return parseFloat(inputElement.value) || 0;
    }
    return inputElement.value;
}
function setElementValue(element, value) {
    const tagName = element.tagName.toLowerCase();
    if (tagName === 'select') {
        const select = element;
        if (select.multiple && Array.isArray(value)) {
            Array.from(select.options).forEach(option => {
                option.selected = value.includes(option.value);
            });
        }
        else {
            select.value = value;
        }
        return;
    }
    const inputElement = element;
    const type = inputElement.type;
    if (type === 'checkbox') {
        inputElement.checked = Boolean(value);
        return;
    }
    if (type === 'radio') {
        inputElement.checked = inputElement.value === value;
        return;
    }
    inputElement.value = value;
}
// v-on directive
registerDirective('on', {
    bind(ctx) {
        const element = ctx.element;
        const eventType = ctx.modifiers[0] || 'click'; // Default to click
        const handler = (event) => {
            // Prevent default if .prevent modifier
            if (ctx.modifiers.includes('prevent')) {
                event.preventDefault();
            }
            // Stop propagation if .stop modifier
            if (ctx.modifiers.includes('stop')) {
                event.stopPropagation();
            }
            // Preserve the reactive root Proxy so methods and state remain available.
            const eventContext = new Proxy({ $event: event }, {
                get(target, key) {
                    if (key === '$event')
                        return target.$event;
                    return ctx.rootContext?.[key];
                },
                has(_target, key) {
                    return key === '$event' || key in (ctx.rootContext ?? {});
                },
            });
            evaluateExpression(ctx.expression, eventContext);
        };
        element.addEventListener(eventType, handler);
        // Store cleanup
        element._vonCleanup = { eventType, handler };
    },
    unbind(ctx) {
        const element = ctx.element;
        const cleanup = element._vonCleanup;
        if (cleanup) {
            element.removeEventListener(cleanup.eventType, cleanup.handler);
        }
    }
});

// Error handling system
let errorReporter = null;
function toError(error) {
    return error instanceof Error ? error : new Error(String(error));
}
function createErrorReport(error, context = 'Unknown') {
    const normalized = toError(error);
    return {
        context,
        error: {
            name: normalized.name || 'Error',
            message: normalized.message,
            ...(normalized.stack ? { stack: normalized.stack } : {})
        }
    };
}
function errorHandler(error, context = 'Unknown') {
    console.error(`OneKit Error [${context}]:`, error);
    const report = createErrorReport(error, context);
    recordDevToolsError(error, context);
    try {
        errorReporter?.(report);
    }
    catch {
        // User-provided reporters must never break application execution.
    }
    // Dispatch a custom error event only when a DOM is available.
    if (typeof document !== 'undefined' && typeof CustomEvent !== 'undefined') {
        const event = new CustomEvent('onekit-error', {
            detail: { error, context, report },
            bubbles: true,
            cancelable: true
        });
        document.dispatchEvent(event);
    }
    return null;
}
function createErrorBoundary(options) {
    const state = { error: null, pending: false };
    let runToken = 0;
    const reset = () => {
        runToken += 1;
        state.error = null;
        state.pending = false;
    };
    const report = (error, context) => {
        const normalized = toError(error);
        state.error = normalized;
        options.onError?.(normalized, context);
        errorHandler(normalized, context);
        return normalized;
    };
    const run = (work, context = 'boundary') => {
        runToken += 1;
        try {
            state.error = null;
            return work();
        }
        catch (error) {
            throw report(error, context);
        }
    };
    const runAsync = async (work, context = 'boundary') => {
        const token = ++runToken;
        state.pending = true;
        state.error = null;
        try {
            const value = await work();
            return value;
        }
        catch (error) {
            if (token !== runToken)
                throw toError(error);
            throw report(error, context);
        }
        finally {
            if (token === runToken)
                state.pending = false;
        }
    };
    const render = (work, context = 'render') => {
        try {
            return run(work, context);
        }
        catch (error) {
            return options.fallback(toError(error), reset);
        }
    };
    const renderAsync = async (work, context = 'render') => {
        try {
            return await runAsync(work, context);
        }
        catch (error) {
            return options.fallback(toError(error), reset);
        }
    };
    return { state, run, runAsync, render, renderAsync, reset };
}

// Component System Module
const components = {};
const componentInstances = new Map();
const destroyedInstances = new WeakSet();
const previousVNodes = new WeakMap();
const internalHooks = new WeakMap();
const legacyBindings = new WeakMap();
function destroyNestedInstances(root, except) {
    const nested = [];
    root.querySelectorAll('*').forEach((el) => {
        if (except && except.contains(el))
            return;
        const instance = componentInstances.get(el);
        if (instance)
            nested.push(instance);
    });
    nested.forEach((instance) => destroy(instance));
}
registerDevToolsInspector('components', () => Array.from(componentInstances.values()).map((instance) => ({
    id: instance.componentId,
    name: instance.name,
    mounted: instance.mounted,
    props: instance.props,
    state: instance.state,
})));
// Lifecycle hooks registry for composition API style
const lifecycleHooks = new WeakMap();
// Props validation utilities
function validatePropType(value, type) {
    switch (type) {
        case 'string':
            return typeof value === 'string';
        case 'number':
            return typeof value === 'number' && !isNaN(value);
        case 'boolean':
            return typeof value === 'boolean';
        case 'object':
            return typeof value === 'object' && value !== null && !Array.isArray(value);
        case 'array':
            return Array.isArray(value);
        case 'function':
            return typeof value === 'function';
        case 'symbol':
            return typeof value === 'symbol';
        default:
            return false;
    }
}
function validateProps(props, propDefs, componentName) {
    const validatedProps = {};
    const missingRequired = [];
    const typeErrors = [];
    // Process each prop definition
    for (const propName in propDefs) {
        const def = propDefs[propName];
        const propDef = typeof def === 'string' ? { type: def } : def;
        const providedValue = props[propName];
        // Check if required prop is missing
        if (propDef.required && (providedValue === undefined || providedValue === null)) {
            missingRequired.push(propName);
            continue;
        }
        // Use default value if prop is not provided
        let finalValue = providedValue;
        if (finalValue === undefined || finalValue === null) {
            if (propDef.default !== undefined) {
                finalValue = typeof propDef.default === 'function' ? propDef.default() : propDef.default;
            }
        }
        // Type validation
        if (finalValue !== undefined && propDef.type) {
            const types = Array.isArray(propDef.type) ? propDef.type : [propDef.type];
            const isValidType = types.some(type => validatePropType(finalValue, type));
            if (!isValidType) {
                typeErrors.push(`${propName}: expected ${types.join(' or ')}, got ${typeof finalValue}`);
            }
        }
        // Custom validator
        if (finalValue !== undefined && propDef.validator && !propDef.validator(finalValue)) {
            typeErrors.push(`${propName}: custom validation failed`);
        }
        validatedProps[propName] = finalValue;
    }
    // Add any extra props that weren't defined (for flexibility)
    for (const propName in props) {
        if (!(propName in propDefs)) {
            validatedProps[propName] = props[propName];
        }
    }
    // Log validation errors in development
    if ((typeof process !== 'undefined' && process.env.NODE_ENV === 'development') ||
        (typeof window !== 'undefined' && window.__ONEKIT_DEV__)) {
        if (missingRequired.length > 0) {
            console.warn(`[OneKit] Component "${componentName}": Missing required props: ${missingRequired.join(', ')}`);
        }
        if (typeErrors.length > 0) {
            console.warn(`[OneKit] Component "${componentName}": Prop validation errors:`, typeErrors);
        }
    }
    return validatedProps;
}
function isVNodeSlot(value) {
    return Boolean(value && typeof value === 'object' && 'tag' in value && 'children' in value);
}
/** Normalize explicit and JSX-style named children into predictable slot values. */
function normalizeSlots(props = {}, explicit = {}) {
    const normalized = { ...explicit };
    const provided = props.slots;
    if (provided && typeof provided === 'object' && !Array.isArray(provided)) {
        Object.assign(normalized, provided);
    }
    const children = props.children;
    if (Array.isArray(children)) {
        const defaults = [];
        children.forEach(child => {
            if (isVNodeSlot(child) && typeof child.props.slot === 'string') {
                const slotName = child.props.slot;
                const existing = normalized[slotName];
                normalized[slotName] = existing === undefined
                    ? child
                    : Array.isArray(existing) ? [...existing, child] : [existing, child];
            }
            else if (typeof child === 'string' || isVNodeSlot(child)) {
                defaults.push(child);
            }
        });
        if (defaults.length > 0 && normalized.default === undefined)
            normalized.default = defaults;
    }
    else if (children !== undefined && normalized.default === undefined) {
        normalized.default = children;
    }
    return normalized;
}
function create(name, props = {}, slots = {}) {
    if (!components[name]) {
        console.error(`Component "${name}" not found`);
        return null;
    }
    const definition = components[name];
    const normalizedSlots = normalizeSlots(props, slots);
    // Validate and process props
    const validatedProps = definition.props ? validateProps(props, definition.props, name) : props;
    const instance = {
        name,
        props: reactive(validatedProps),
        scope: effectScope(true),
        componentId: getDevToolsTargetId({}),
        slots: normalizedSlots,
        state: reactive(definition.data ? deepCloneSafe(definition.data()) : {}),
        element: null,
        mounted: false,
        listeners: [],
        update: function () { } // Placeholder, will be overridden
    };
    definition.beforeCreate?.call(instance);
    // Composition-style setup returns the public state/method surface used by the template.
    if (definition.setup) {
        const setupState = setupComponent(instance, definition.setup);
        if (setupState && typeof setupState === 'object') {
            Object.assign(instance.state, setupState);
        }
    }
    // Add methods
    if (definition.methods) {
        Object.keys(definition.methods).forEach(method => {
            instance[method] = function (...args) {
                return definition.methods[method].call(instance, ...args);
            };
        });
    }
    // Unified update method for reactive updates
    instance.update = function () {
        if (destroyedInstances.has(this) || !this.element)
            return;
        definition.beforeUpdate?.call(this);
        if (definition.template) {
            // Adopt-compile onto the existing root so element identity (and keyed
            // retention) survives, with fresh directive bindings.
            const nextElement = renderTemplate(this.element);
            swapRootElement(this, nextElement);
        }
        else if (definition.render) {
            const rendered = definition.render.call(this);
            if (typeof rendered === 'string') {
                const html = sanitizeHTML(rendered);
                const wrapper = document.createElement('div');
                wrapper.innerHTML = html;
                const nextElement = wrapper.firstElementChild;
                if (nextElement)
                    swapRootElement(this, nextElement);
                previousVNodes.delete(this);
            }
            else {
                const previous = previousVNodes.get(this);
                const patched = previous !== undefined
                    ? patchElement(this.element, rendered, previous)
                    : null;
                if (patched) {
                    if (patched !== this.element) {
                        componentInstances.delete(this.element);
                        componentInstances.set(patched, this);
                        this.element = patched;
                    }
                }
                else {
                    const renderedNode = render(rendered);
                    if (renderedNode.nodeType === Node.ELEMENT_NODE) {
                        swapRootElement(this, renderedNode);
                    }
                }
                previousVNodes.set(this, rendered);
            }
        }
        // Legacy data-on-* method bindings remain supported for render() components.
        // Bind each element/method pair once; the handler reads the current method.
        if (!definition.template && definition.methods && this.element) {
            Object.keys(definition.methods).forEach(method => {
                const event = method.split('on')[1];
                if (!event)
                    return;
                const targets = [this.element, ...Array.from(this.element.querySelectorAll(`[data-on-${method}]`))]
                    .filter((el) => el.hasAttribute(`data-on-${method}`));
                targets.forEach((el) => {
                    let bound = legacyBindings.get(el);
                    if (!bound) {
                        bound = new Set();
                        legacyBindings.set(el, bound);
                    }
                    if (bound.has(method))
                        return;
                    bound.add(method);
                    el.addEventListener(event, (e) => {
                        e.preventDefault();
                        const methodFn = this[method];
                        if (typeof methodFn === 'function')
                            methodFn(e);
                    });
                });
            });
        }
        emitDevToolsEvent({ componentId: this.componentId, name: this.name});
        definition.updated?.call(this);
        lifecycleHooks.get(this)?.onUpdated.forEach(hook => hook());
    };
    const swapRootElement = (instanceRef, nextElement) => {
        const previousElement = instanceRef.element;
        if (!previousElement || previousElement === nextElement) {
            instanceRef.element = nextElement;
            componentInstances.set(nextElement, instanceRef);
            return;
        }
        // Nested instances in the discarded subtree must not leak.
        destroyNestedInstances(previousElement, nextElement);
        const parent = previousElement.parentNode;
        if (parent)
            parent.replaceChild(nextElement, previousElement);
        componentInstances.delete(previousElement);
        componentInstances.set(nextElement, instanceRef);
        instanceRef.element = nextElement;
    };
    // Keep template effects/listeners in a replaceable child scope. Recompiling this
    // scope on update preserves ok-on/ok-model/ok-for behavior after root replacement.
    let templateScope = null;
    let templateContext = null;
    const renderTemplate = (adoptRoot, preserveServerText = false) => {
        templateScope?.dispose();
        templateScope = effectScope(true);
        const context = templateContext ?? new Proxy({}, {
            get(_target, key) {
                if (key in instance.state)
                    return instance.state[key];
                if (key in instance.props)
                    return instance.props[key];
                if (key in instance && typeof key === 'string')
                    return instance[key];
                if (key === '$slots')
                    return instance.slots;
                return undefined;
            },
            has(_target, key) {
                return key in instance.state || key in instance.props || key in instance || key === '$slots';
            },
            set(_target, key, value) {
                if (typeof key !== 'string')
                    return false;
                if (key in instance.state) {
                    instance.state[key] = value;
                    return true;
                }
                if (key in instance.props) {
                    instance.props[key] = value;
                    return true;
                }
                return false;
            },
        });
        templateContext = context;
        const compiled = templateScope.run(() => compileTemplate(definition.template, context, adoptRoot, { preserveServerText }));
        if (compiled)
            return compiled;
        // Server structure could not be paired: compile fresh and morph the
        // server root's children/attributes, preserving the root identity.
        const fresh = templateScope.run(() => compileTemplate(definition.template, context));
        if (adoptRoot) {
            Array.from(fresh.attributes).forEach((attr) => adoptRoot.setAttribute(attr.name, attr.value));
            destroyNestedInstances(adoptRoot, fresh);
            adoptRoot.replaceChildren(...Array.from(fresh.childNodes));
            return adoptRoot;
        }
        return fresh;
    };
    instance.scope.add(() => templateScope?.dispose());
    // Create element inside the component scope so template effects and directive
    // listeners are disposed automatically when the component is destroyed.
    const renderBoundary = createErrorBoundary({
        fallback: (_error) => {
            const fallback = document.createElement('div');
            fallback.setAttribute('data-onekit-error-boundary', instance.name);
            fallback.textContent = 'OneKit component failed to render';
            return fallback;
        },
    });
    definition.created?.call(instance);
    if (typeof document !== 'undefined')
        instance.scope.run(() => {
            const boundaryResult = renderBoundary.render(() => {
                if (definition.template) {
                    instance.element = renderTemplate();
                }
                else if (definition.render) {
                    const rendered = definition.render.call(instance);
                    if (typeof rendered === 'string') {
                        const html = sanitizeHTML(rendered);
                        const tempDiv = document.createElement('div');
                        tempDiv.innerHTML = html;
                        instance.element = tempDiv.firstElementChild;
                    }
                    else {
                        previousVNodes.set(instance, rendered);
                        const renderedNode = render(rendered);
                        instance.element = renderedNode.nodeType === Node.ELEMENT_NODE ? renderedNode : null;
                    }
                }
                return instance.element ?? document.createElement('div');
            });
            // If render() threw, the boundary fallback is the element to mount;
            // discarding it left an empty host with a null element.
            if (!instance.element && boundaryResult instanceof Element) {
                instance.element = boundaryResult;
            }
        });
    emitDevToolsEvent({ componentId: instance.componentId, name: instance.name});
    // Store instance
    if (instance.element) {
        componentInstances.set(instance.element, instance);
    }
    internalHooks.set(instance, {
        adoptHydrated: (element) => {
            if (definition.template) {
                const adopted = renderTemplate(element, true);
                if (adopted !== element)
                    swapRootElement(instance, adopted);
                instance.element = element;
                componentInstances.set(element, instance);
            }
            else if (definition.render) {
                const rendered = definition.render.call(instance);
                if (typeof rendered === 'string') {
                    const wrapper = document.createElement('div');
                    wrapper.innerHTML = sanitizeHTML(rendered);
                    const nextElement = wrapper.firstElementChild;
                    if (nextElement) {
                        Array.from(nextElement.attributes).forEach((attr) => element.setAttribute(attr.name, attr.value));
                        destroyNestedInstances(element, nextElement);
                        element.replaceChildren(...Array.from(nextElement.childNodes));
                    }
                    previousVNodes.delete(instance);
                }
                else {
                    const previous = previousVNodes.get(instance);
                    const patched = patchElement(element, rendered, previous);
                    previousVNodes.set(instance, rendered);
                    instance.element = patched ?? element;
                    componentInstances.set(instance.element, instance);
                }
            }
        },
    });
    return instance;
}
function activate(component) {
    if (component.mounted || destroyedInstances.has(component))
        return;
    const definitionForMount = components[component.name];
    definitionForMount?.beforeMount?.call(component);
    component.mounted = true;
    emitDevToolsEvent({ componentId: component.componentId, name: component.name});
    const definition = components[component.name];
    component.scope.run(() => {
        definition?.mounted?.call(component);
        const hooks = lifecycleHooks.get(component);
        hooks?.onMounted.forEach(hook => hook());
    });
}
function updateComponentProps(component, nextProps) {
    const definition = components[component.name];
    const previousProps = { ...component.props };
    const validatedProps = definition?.props ? validateProps(nextProps, definition.props, component.name) : nextProps;
    Object.keys(component.props).forEach(key => {
        if (!(key in validatedProps))
            delete component.props[key];
    });
    Object.assign(component.props, validatedProps);
    lifecycleHooks.get(component)?.onPropsChanged.forEach(hook => hook(component.props, previousProps));
    component.update();
    return component.element;
}
function destroy(component) {
    if (!component || destroyedInstances.has(component))
        return;
    destroyedInstances.add(component);
    const definition = components[component.name];
    if (component.element)
        destroyNestedInstances(component.element);
    definition?.beforeUnmount?.call(component);
    const hooks = lifecycleHooks.get(component);
    hooks?.onDestroyed.forEach(hook => hook());
    if (component.element?.parentNode) {
        component.element.parentNode.removeChild(component.element);
    }
    component.listeners.forEach((listener) => {
        if (typeof listener === 'object' && listener !== null && 'element' in listener && 'event' in listener && 'handler' in listener) {
            const { element, event, handler } = listener;
            element.removeEventListener(event, handler);
        }
    });
    if (component.element)
        componentInstances.delete(component.element);
    const wasMounted = component.mounted;
    component.mounted = false;
    if (wasMounted)
        definition?.unmounted?.call(component);
    // Scope disposal must happen even when there is no element (SSR-created
    // or already-detached instances), otherwise effects leak.
    component.scope.dispose();
    component.element = null;
    emitDevToolsEvent({ componentId: component.componentId, name: component.name});
}
/**
 * Render a stateful component on the server without a DOM. Returns the
 * render() result, or interpolated template HTML with directive attributes
 * stripped. The instance is disposed before returning.
 */
function renderStatefulComponentToString(name, props = {}) {
    const definition = components[name];
    if (!definition)
        return null;
    const instance = create(name, props);
    if (!instance)
        return null;
    try {
        if (definition.template) {
            const context = new Proxy({}, {
                get(_target, key) {
                    if (key in instance.state)
                        return instance.state[key];
                    if (key in instance.props)
                        return instance.props[key];
                    if (key in instance && typeof key === 'string')
                        return instance[key];
                    if (key === '$slots')
                        return instance.slots;
                    return undefined;
                },
                has(_target, key) {
                    return key in instance.state || key in instance.props || key in instance || key === '$slots';
                },
            });
            const escape = (value) => value
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            const html = definition.template
                .replace(/\s+ok-[a-zA-Z_][\w.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?/g, '')
                .replace(/\{\{([^}]+)\}\}/g, (_match, expression) => {
                const value = evaluateSafeExpression(String(expression).trim(), context);
                return value === undefined || value === null ? '' : escape(String(value));
            });
            return { kind: 'html', html: sanitizeHTML(html) };
        }
        if (definition.render) {
            const rendered = definition.render.call(instance);
            return typeof rendered === 'string'
                ? { kind: 'html', html: sanitizeHTML(rendered) }
                : { kind: 'vnode', vnode: rendered };
        }
        return { kind: 'html', html: '' };
    }
    finally {
        destroy(instance);
    }
}
// Setup function for composition API
function setupComponent(instance, setupFn) {
    try {
        return instance.scope.run(() => setupFn(instance.props));
    }
    finally {
    }
}
// Register with the vdom renderer host (breaks the component <-> vdom cycle).
registerComponentHost({ activate, destroy, updateComponentProps });

// Server-Side Rendering (SSR) Support Module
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

function abortError(signal) {
    if (signal.reason !== undefined)
        return signal.reason;
    if (typeof DOMException === 'function')
        return new DOMException('The prerender operation was aborted', 'AbortError');
    return new Error('The prerender operation was aborted');
}
function normalizePath(path) {
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
        throw new TypeError(`Prerender paths must be absolute URL paths: ${String(path)}`);
    }
    const pathname = path.split(/[?#]/, 1)[0] || '/';
    if (pathname.split('/').some(segment => segment === '..' || segment === '.')) {
        throw new TypeError(`Prerender paths cannot contain traversal segments: ${path}`);
    }
    return path;
}
function isRenderResult(value) {
    return Boolean(value && typeof value === 'object' && 'html' in value && typeof value.html === 'string' && 'context' in value);
}
function normalizeRenderValue(value) {
    if (typeof value === 'string')
        return renderToString(value);
    if (isRenderResult(value))
        return value;
    return renderToString(value);
}
/**
 * Render a finite, application-selected set of concrete paths in deterministic order.
 * The utility is sequential by design so applications control request/cache isolation.
 */
async function prerenderRoutes(options) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const abort = () => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted)
        abort();
    else
        externalSignal?.addEventListener('abort', abort, { once: true });
    try {
        const sourcePaths = typeof options.paths === 'function' ? await options.paths() : options.paths;
        const paths = [...new Set(sourcePaths.map(normalizePath))].sort((left, right) => left.localeCompare(right));
        const pages = [];
        for (const path of paths) {
            if (controller.signal.aborted)
                throw abortError(controller.signal);
            const rendered = await options.render({ path, signal: controller.signal, manifest: options.manifest });
            if (controller.signal.aborted)
                throw abortError(controller.signal);
            const result = normalizeRenderValue(rendered);
            const page = { path, html: result.html, context: result.context };
            pages.push(page);
            await options.onPage?.(page);
        }
        return pages;
    }
    finally {
        externalSignal?.removeEventListener('abort', abort);
    }
}

let typescriptCache;
function loadTypeScript() {
    if (!typescriptCache) {
        try {
            typescriptCache = node_module.createRequire(`${process.cwd()}/package.json`)('typescript');
        }
        catch {
            throw new Error('OneKit Vite plugin .okjs transform needs TypeScript (optional peer dependency). Install it: npm i -D typescript');
        }
    }
    return typescriptCache;
}
function compileOkjsForVite(source, id) {
    const compiled = compileOkjs(source, id);
    const typescript = loadTypeScript();
    const transpiled = typescript.transpileModule(compiled.code, {
        compilerOptions: {
            module: typescript.ModuleKind.ESNext,
            target: typescript.ScriptTarget.ES2020,
            sourceMap: false,
        },
        fileName: id,
    });
    return { code: transpiled.outputText, map: null };
}
function cleanId(id) { return id.split('?')[0]; }
function detectComponentBoundary(code, markers = true) {
    const header = code.slice(0, 4096).replace(/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '');
    const hasClientDirective = /^["']use client["'];?/.test(header);
    const hasServerDirective = /^["']use server["'];?/.test(header);
    const hasClientMarker = markers && /import\s+(?:['"]client-only['"]|[^;]*from\s+['"]client-only['"])/.test(header);
    const hasServerMarker = markers && /import\s+(?:['"]server-only['"]|[^;]*from\s+['"]server-only['"])/.test(header);
    const isClient = hasClientDirective || hasClientMarker;
    const isServer = hasServerDirective || hasServerMarker;
    if (isClient && isServer)
        throw new Error('OneKit component boundary violation: a module cannot declare both client and server boundaries');
    return isClient ? 'client' : isServer ? 'server' : 'shared';
}
function discoverFiles(root, include) {
    if (!statSafe(root)?.isDirectory())
        return [];
    const result = [];
    const visit = (directory) => {
        for (const entry of node_fs.readdirSync(directory, { withFileTypes: true })) {
            const file = node_path.resolve(directory, entry.name);
            if (entry.isDirectory())
                visit(file);
            else if (entry.isFile() && include.test(file))
                result.push(file);
        }
    };
    visit(root);
    return result.sort((left, right) => left.localeCompare(right));
}
function statSafe(file) {
    try {
        return node_fs.statSync(file);
    }
    catch {
        return undefined;
    }
}
function projectSourcePath(file, projectRoot) {
    const value = node_path.relative(projectRoot, file).replace(/\\/g, '/');
    return `/${value}`;
}
function manifestRoot(root) {
    const normalized = root.replace(/\\/g, '/').replace(/\/$/, '');
    return normalized.startsWith('/') ? normalized : `/${normalized}`;
}
function extensionPattern(extensions) {
    const values = (extensions?.length ? extensions : ['ts', 'tsx', 'js', 'jsx', 'vue', 'svelte', 'okjs'])
        .map(extension => extension.replace(/^\./, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`\\.(?:${values.join('|')})$`, 'i');
}
function prerenderOutputFile(outputDir, path) {
    const pathname = path.split(/[?#]/, 1)[0] || '/';
    const segments = pathname.split('/').filter(Boolean);
    if (segments.some(segment => segment === '.' || segment === '..' || segment.includes('\\') || segment.includes('\0'))) {
        throw new TypeError(`Unsafe prerender output path: ${path}`);
    }
    return node_path.resolve(outputDir, ...segments, 'index.html');
}
function generateFileRouteModule(files, options, projectRoot) {
    const sourceFiles = files.map(file => projectSourcePath(file, projectRoot));
    const manifest = createFileRouteManifest(sourceFiles, {
        root: manifestRoot(options.root),
        includeInfrastructure: options.includeInfrastructure,
    });
    const conflicts = findFileRouteConflicts(manifest);
    if (conflicts.length) {
        const details = conflicts.map(conflict => `${conflict.path}: ${conflict.files.join(', ')}`).join('; ');
        throw new Error(`OneKit file-route conflict: multiple route files normalize to the same path (${details})`);
    }
    const associations = createFileRouteAssociations(manifest);
    const routeEntries = manifest.routes.map(entry => ({ entry, index: sourceFiles.indexOf(entry.file) })).filter(item => item.index >= 0);
    const routePaths = routeEntries.map(({ entry }) => entry.path);
    const imports = routeEntries.map(({ entry, index }) => `import * as __route${index} from ${JSON.stringify(entry.file)};`).join('\n');
    const routeBindings = routeEntries.map(({ index }) => `const __route${index}Route = Reflect.get(__route${index}, 'route');\nconst __route${index}Default = Reflect.get(__route${index}, 'default');`).join('\n');
    const routes = routeEntries.map(({ entry, index }) => `{
    ...(typeof __route${index}Route === 'object' && __route${index}Route ? __route${index}Route : {}),
    path: __route${index}Route?.path ?? ${JSON.stringify(entry.path)},
    ...(__route${index}Default !== undefined ? { component: __route${index}Default } : {}),
    ...(__route${index}Route?.component !== undefined ? { component: __route${index}Route.component } : {}),
  }`).join(',\n');
    return `${imports}\n${routeBindings}\nexport const fileRouteManifest = ${JSON.stringify(manifest)};\nexport const fileRouteEntries = fileRouteManifest.routes;\n/** @type {readonly string[]} */\nexport const fileRoutePaths = [${routePaths.map(path => JSON.stringify(path)).join(', ')}];\nexport const fileRouteAssociations = ${JSON.stringify(associations)};\nexport const fileRouteLayouts = fileRouteManifest.layouts;\nexport const fileRouteMiddleware = fileRouteManifest.middleware;\nexport const routes = [${routes}];\nexport default routes;\n`;
}
function generateFileRouteTypes(manifest) {
    const routePathUnion = manifest.routes.length
        ? manifest.routes.map(entry => JSON.stringify(entry.path)).join(' | ')
        : 'never';
    const routeImports = manifest.routes
        .map((entry, index) => `import type * as __route${index} from ${JSON.stringify(entry.file)};`)
        .join('\n');
    const routeModuleMap = manifest.routes.length
        ? `${manifest.routes.map((entry, index) => `Path extends ${JSON.stringify(entry.path)} ? typeof __route${index}`).join(' : ')} : never`
        : 'never';
    return `${routeImports}\nimport type { FileRouteAssociation, FileRouteComponentPropsFor, FileRouteLoaderDataFor, FileRouteManifest, FileRouteManifestEntry, RouteParamsFor } from 'getonekit';
import type { Route } from 'getonekit/router';
export type FileRoutePath = ${routePathUnion};
export type FileRouteParams<Path extends FileRoutePath> = RouteParamsFor<Path>;
export type FileRouteModuleFor<Path extends FileRoutePath> = ${routeModuleMap};
export type FileRouteLoaderData<Path extends FileRoutePath> = FileRouteLoaderDataFor<FileRouteModuleFor<Path>>;
export type FileRouteComponentProps<Path extends FileRoutePath> = FileRouteComponentPropsFor<FileRouteModuleFor<Path>>;
export declare const fileRouteManifest: FileRouteManifest;
export declare const fileRouteEntries: readonly FileRouteManifestEntry[];
export declare const fileRoutePaths: readonly FileRoutePath[];
export declare const fileRouteAssociations: readonly FileRouteAssociation[];
export declare const fileRouteLayouts: readonly FileRouteManifestEntry[];
export declare const fileRouteMiddleware: readonly FileRouteManifestEntry[];
export declare const routes: readonly Route[];
export default routes;
`;
}
/**
 * Vite plugin for OKJS/HMR plus opt-in file-route generation and component-boundary checks.
 * The advanced capabilities are explicit so existing users retain the original plugin behavior.
 */
function oneKitVitePlugin(options = {}) {
    const include = options.include ?? /\.(ts|tsx|js|jsx|vue|svelte|okjs|html)$/;
    const exclude = options.exclude ?? /node_modules/;
    let projectRoot = process.cwd();
    const boundaryById = new Map();
    const importsById = new Map();
    const configuredBoundary = options.componentBoundary !== undefined;
    const strictBoundary = typeof options.componentBoundary === 'object' ? options.componentBoundary.strict !== false : true;
    const boundaryMarkers = typeof options.componentBoundary === 'object' ? options.componentBoundary.markers !== false : true;
    const virtualId = options.fileRoutes?.virtualModuleId ?? 'virtual:onekit/routes';
    const typesVirtualId = options.fileRoutes?.typesVirtualModuleId ?? `${virtualId}.d.ts`;
    const resolvedVirtualId = `\0${virtualId}`;
    const resolvedTypesVirtualId = `\0${typesVirtualId}`;
    const isOkjs = (id) => cleanId(id).endsWith('.okjs') && !exclude.test(id);
    const recordBoundary = (code, id) => {
        if (!configuredBoundary || exclude.test(id))
            return;
        boundaryById.set(cleanId(id), detectComponentBoundary(code, boundaryMarkers));
    };
    return {
        name: 'onekit-v3-hmr',
        enforce: 'pre',
        configResolved(config) {
            projectRoot = config.root;
        },
        resolveId(source, importer) {
            if (source === virtualId)
                return resolvedVirtualId;
            if (source === typesVirtualId)
                return resolvedTypesVirtualId;
            if (!isOkjs(source))
                return undefined;
            const cleanSource = cleanId(source);
            if (cleanSource.startsWith('/') && !cleanSource.startsWith('//'))
                return node_path.resolve(projectRoot, `.${cleanSource}`);
            if (cleanSource.startsWith('.') && importer)
                return node_path.resolve(node_path.dirname(cleanId(importer)), cleanSource);
            return undefined;
        },
        load(id) {
            if (id === resolvedTypesVirtualId && options.fileRoutes) {
                const configured = options.fileRoutes;
                const root = configured.root.startsWith('/') ? node_path.resolve(projectRoot, `.${configured.root}`) : node_path.resolve(projectRoot, configured.root);
                const files = discoverFiles(root, configured.include ?? extensionPattern(configured.extensions));
                const manifest = createFileRouteManifest(files.map(file => projectSourcePath(file, projectRoot)), {
                    root: manifestRoot(configured.root),
                    includeInfrastructure: configured.includeInfrastructure,
                });
                return { code: generateFileRouteTypes(manifest), map: null };
            }
            if (id === resolvedVirtualId && options.fileRoutes) {
                const configured = options.fileRoutes;
                const root = configured.root.startsWith('/') ? node_path.resolve(projectRoot, `.${configured.root}`) : node_path.resolve(projectRoot, configured.root);
                const files = discoverFiles(root, configured.include ?? extensionPattern(configured.extensions));
                const manifest = createFileRouteManifest(files.map(file => projectSourcePath(file, projectRoot)), {
                    root: manifestRoot(configured.root),
                    includeInfrastructure: configured.includeInfrastructure,
                });
                configured.onManifest?.(manifest);
                return { code: generateFileRouteModule(files, configured, projectRoot), map: null };
            }
            if (!isOkjs(id))
                return undefined;
            return compileOkjsForVite(node_fs.readFileSync(cleanId(id), 'utf8'), id);
        },
        transform(code, id) {
            recordBoundary(code, id);
            if (!isOkjs(id) || code.includes('const __okjsComponent = __okjsDefineComponent'))
                return undefined;
            return compileOkjsForVite(code, id);
        },
        moduleParsed(module) {
            if (!configuredBoundary)
                return;
            const id = cleanId(module.id);
            const imported = new Set();
            for (const child of module.importedModules ?? []) {
                if (child?.id)
                    imported.add(cleanId(child.id));
            }
            importsById.set(id, imported);
        },
        buildEnd() {
            if (!configuredBoundary || !strictBoundary)
                return;
            const reachesServer = (id, visiting) => {
                if (boundaryById.get(id) === 'server')
                    return id;
                if (visiting.has(id))
                    return undefined;
                const next = new Set(visiting).add(id);
                for (const imported of importsById.get(id) ?? []) {
                    const server = reachesServer(imported, next);
                    if (server)
                        return server;
                }
                return undefined;
            };
            for (const [id, boundary] of boundaryById) {
                if (boundary !== 'client')
                    continue;
                for (const imported of importsById.get(id) ?? []) {
                    const server = reachesServer(imported, new Set([id]));
                    if (server) {
                        throw new Error(`OneKit component boundary violation: client module ${id} statically imports server module ${server} (reaches server module through a transitive static path). Move the import behind a server-owned boundary or mark the shared module explicitly.`);
                    }
                }
            }
        },
        async closeBundle() {
            const configured = options.fileRoutes;
            if (!configured?.prerender)
                return;
            const root = configured.root.startsWith('/') ? node_path.resolve(projectRoot, `.${configured.root}`) : node_path.resolve(projectRoot, configured.root);
            const files = discoverFiles(root, configured.include ?? extensionPattern(configured.extensions));
            const manifest = createFileRouteManifest(files.map(file => projectSourcePath(file, projectRoot)), {
                root: manifestRoot(configured.root),
                includeInfrastructure: configured.includeInfrastructure,
            });
            const outputDir = configured.prerender.outputDir
                ? (configured.prerender.outputDir.startsWith('/')
                    ? node_path.resolve(configured.prerender.outputDir)
                    : node_path.resolve(projectRoot, configured.prerender.outputDir))
                : undefined;
            await prerenderRoutes({
                paths: configured.prerender.paths,
                manifest,
                render: configured.prerender.render,
                onPage: async (page) => {
                    if (outputDir) {
                        const outputFile = prerenderOutputFile(outputDir, page.path);
                        node_fs.mkdirSync(node_path.dirname(outputFile), { recursive: true });
                        node_fs.writeFileSync(outputFile, page.html, 'utf8');
                    }
                    await configured.prerender?.onPage?.(page);
                },
            });
        },
        handleHotUpdate({ file, modules, server }) {
            if (!include.test(file) || exclude.test(file))
                return modules;
            options.onUpdate?.(file);
            server.ws.send({
                type: 'custom',
                event: 'onekit:hmr-update',
                data: {
                    file,
                    timestamp: Date.now(),
                    kind: file.endsWith('.okjs') ? 'okjs-component' : 'module',
                    reload: file.endsWith('.okjs') ? 'template-and-script' : 'module',
                },
            });
            return modules;
        },
    };
}

/** Store a reactive module's state in Vite's hot data object. */
function preserveHMRState(key, initial, hot = getHotModule()) {
    if (!hot)
        return initial;
    const existing = hot.data.state?.[key];
    const state = (existing && typeof existing === 'object' ? existing : initial);
    hot.accept();
    hot.dispose((data) => {
        data.state ??= {};
        data.state[key] = state;
        data.updatedAt = Date.now();
    });
    return state;
}
/** Register a scope/component/store cleanup for Vite module replacement. */
function registerHMRDisposable(resource, hot = getHotModule()) {
    if (!hot)
        return resource;
    const dispose = resource.dispose ?? resource.stop ?? resource.unsubscribe;
    if (dispose)
        hot.dispose(() => dispose.call(resource));
    return resource;
}
function getHotModule() {
    const meta = ({ url: (_isNode ? require('u' + 'rl').pathToFileURL(__filename).href : (_documentCurrentScript && _documentCurrentScript.tagName.toUpperCase() === 'SCRIPT' && _documentCurrentScript.src || new URL('vite.cjs', document.baseURI).href)) });
    return meta.hot;
}

exports.oneKitVitePlugin = oneKitVitePlugin;
exports.preserveHMRState = preserveHMRState;
exports.registerHMRDisposable = registerHMRDisposable;
//# sourceMappingURL=vite.cjs.map
