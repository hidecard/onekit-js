import { createElement } from './vdom.js';
import { register, create } from './component.js';

// OKJS - OneKit JavaScript Template Syntax Module
// OKJS template parser - custom syntax: [tag attr="value"]content[/tag]
function okjs(template, ...values) {
    const source = template.raw.reduce((output, chunk, index) => output + chunk + (index < values.length ? String(values[index] ?? '') : ''), '');
    const parsed = parseOKJSTemplate(source);
    return createVNodeFromOKJS(parsed);
}
// Parse OKJS template string into AST-like structure
function parseOKJSTemplate(template) {
    // Simple parser for [tag attr="value"]content[/tag] syntax
    const regex = /\[(\w+)(?:\s+([^\/\]]*?))?\](.*?)\[\/(\w+)\]/gs;
    const selfClosingRegex = /\[(\w+)(?:\s+([^\/\]]*?))?\s*\/\]/g;
    let result = { tag: 'div', props: {}, children: [] };
    // Handle self-closing tags
    template = template.replace(selfClosingRegex, (_match, tag, attrs) => {
        const props = parseAttributes(attrs || '');
        const element = { tag, props, children: [] };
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
        const element = { tag: openTag, props, children };
        result.children.push(element);
    }
    // If no tags found, treat as text content
    if (result.children.length === 0) {
        result.children = [template];
    }
    return result;
}
// Parse attributes string into props object
function parseAttributes(attrsStr) {
    const props = {};
    const attrRegex = /(\w+)="([^"]*)"/g;
    let match;
    while ((match = attrRegex.exec(attrsStr)) !== null) {
        const [, key, value] = match;
        props[key] = value;
    }
    return props;
}
// Parse content string into children array
function parseContent(content) {
    const children = [];
    const parts = content.split(/(\[.*?\])/);
    for (const part of parts) {
        if (part.trim()) {
            if (part.startsWith('[') && part.endsWith(']')) {
                // Nested element
                const nested = parseOKJSTemplate(part);
                children.push(nested);
            }
            else {
                // Text content
                children.push(part.trim());
            }
        }
    }
    return children;
}
// Create VNode from OKJS element
function createVNodeFromOKJS(element) {
    if (typeof element.tag === 'function') {
        // Component
        const componentProps = { ...element.props, children: element.children };
        const instance = create(element.tag.name, componentProps);
        return instance;
    }
    // Regular element
    const validChildren = element.children.filter(child => child !== null && child !== undefined && child !== false);
    return createElement(element.tag, element.props, ...validChildren.map(child => typeof child === 'string' || typeof child === 'number' || typeof child === 'boolean' ? String(child) : createVNodeFromOKJS(child)));
}
// Fragment support
const Fragment = 'fragment';
// Helper for creating components with OKJS
function component(definition) {
    const name = definition.name || 'anonymous';
    register(name, definition);
    const factory = ((props = {}) => create(name, props));
    factory.__onekitStateful = true;
    factory.__onekitName = name;
    return factory;
}
function isValidKey(key) {
    return typeof key === 'string' || typeof key === 'number';
}
function createJSXElement(type, props, key) {
    const { children, ...rest } = props ?? {};
    if (isValidKey(key))
        rest.key = key;
    else if (!isValidKey(rest.key))
        delete rest.key;
    const childList = children === undefined ? [] : Array.isArray(children) ? children : [children];
    return createElement(type, rest, ...childList);
}
function h(tagOrTemplate, propsOrValue, ...children) {
    if (Array.isArray(tagOrTemplate) && 'raw' in tagOrTemplate) {
        return okjs(tagOrTemplate, propsOrValue, ...children);
    }
    const isProps = propsOrValue !== null
        && typeof propsOrValue === 'object'
        && !Array.isArray(propsOrValue)
        && !('tag' in propsOrValue && 'children' in propsOrValue);
    if (!isProps) {
        // Legacy h(tag, child, ...children); null/undefined mean "no props".
        const leading = propsOrValue === null || propsOrValue === undefined ? [] : [propsOrValue];
        return createElement(tagOrTemplate, {}, ...leading, ...children);
    }
    const props = propsOrValue;
    if (children.length === 0 && props.children !== undefined) {
        // Runtime-style props: children live in props, not in varargs.
        return createJSXElement(tagOrTemplate, props);
    }
    if (!isValidKey(props.key) && props.key !== undefined) {
        const { key: _dropped, children: _ignored, ...rest } = props;
        return createElement(tagOrTemplate, rest, ...children);
    }
    if (props.children !== undefined) {
        const { children: _ignored, ...rest } = props;
        return createElement(tagOrTemplate, rest, ...children);
    }
    return createElement(tagOrTemplate, props, ...children);
}
function jsx(type, props, ...childrenOrKey) {
    if (props && typeof props === 'object' && 'children' in props) {
        const key = childrenOrKey.length === 1 && isValidKey(childrenOrKey[0]) ? childrenOrKey[0] : undefined;
        return createJSXElement(type, props, key);
    }
    return h(type, props, ...childrenOrKey);
}
function jsxDEV(type, props, key, _isStaticChildren, _source, _self) {
    return createJSXElement(type, props, isValidKey(key) ? key : undefined);
}

export { Fragment, component, createJSXElement, h, jsx, jsxDEV, okjs };
//# sourceMappingURL=jsx.js.map
