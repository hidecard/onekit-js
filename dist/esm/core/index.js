import { safeMethod, errorHandler } from './error-handler.js';
export { createErrorBoundary, createErrorReport, createLoadingBoundary, setErrorReporter } from './error-handler.js';
export { DEVTOOLS_MAX_HISTORY_SIZE, DEVTOOLS_SNAPSHOT_DEFAULTS, clearDevToolsDependencies, clearDevToolsProfiler, devToolsSnapshot, disposeDevToolsResource, emitDevToolsEvent, enableDevTools, getDependencyGraph, getDevToolsEffectId, getDevToolsProfilerSummary, getDevToolsScopeId, getDevToolsTargetId, getResourceGraph, isDevToolsEnabled, measureDevTools, onDevToolsEvent, recordDevToolsDependency, recordDevToolsError, registerDevToolsInspector, registerDevToolsResource } from './devtools.js';
export { disableScopeLeakWarnings, effectScope, enableScopeLeakWarnings, getActiveScopeDiagnostics, getCurrentScope, onScopeDispose, registerDisposable, withScope } from './scope.js';
import { validateSelector, sanitizeHTML, isSafeURL, sanitizeStyleValue } from './security.js';
export { deepCloneSafe, generateCSPHeader, getSecurityConfig, sanitizeInput, sanitizeURL, updateSecurityConfig, validateJSON, validateStorageKey } from './security.js';

// Core OneKit functionality
class OneKit {
    elements = [];
    static _cache = new Map();
    constructor(selector) {
        if (!selector) {
            return;
        }
        if (selector instanceof Element) {
            this.elements.push(selector);
            return;
        }
        if (typeof selector === 'string') {
            if (!validateSelector(selector)) {
                console.error('OneKit: Invalid selector - potential security risk');
                return;
            }
            if (selector.charAt(0) === '<' && selector.charAt(selector.length - 1) === '>') {
                const sanitized = sanitizeHTML(selector);
                const div = document.createElement('div');
                div.innerHTML = sanitized;
                for (let i = 0; i < div.childNodes.length; i++) {
                    this.elements.push(div.childNodes[i]);
                }
                return;
            }
            const elements = document.querySelectorAll(selector);
            for (let i = 0; i < elements.length; i++) {
                this.elements.push(elements[i]);
            }
            return;
        }
        if (selector instanceof NodeList) {
            for (let i = 0; i < selector.length; i++) {
                this.elements.push(selector[i]);
            }
            return;
        }
        if (selector instanceof OneKit) {
            this.elements = [...selector.elements];
            return;
        }
        if (Array.isArray(selector)) {
            this.elements = [...selector];
            return;
        }
    }
    // Core methods
    first() {
        if (this.elements.length > 0) {
            return new OneKit(this.elements[0]);
        }
        return new OneKit();
    }
    last() {
        if (this.elements.length > 0) {
            return new OneKit(this.elements[this.elements.length - 1]);
        }
        return new OneKit();
    }
    each(callback) {
        for (let i = 0; i < this.elements.length; i++) {
            callback.call(this.elements[i], i, this.elements[i]);
        }
        return this;
    }
    find(selector) {
        const elements = [];
        this.each(function () {
            const found = this.querySelectorAll(selector);
            for (let i = 0; i < found.length; i++) {
                elements.push(found[i]);
            }
        });
        return new OneKit(elements);
    }
    // DOM manipulation methods
    class(className) {
        return this.each(function () {
            if (this.classList) {
                this.classList.add(className);
            }
            else {
                this.className += ' ' + className;
            }
        });
    }
    unclass(className) {
        return this.each(function () {
            if (this.classList) {
                this.classList.remove(className);
            }
            else {
                this.className = this.className.replace(new RegExp('(^|\\b)' + className.split(' ').join('|') + '(\\b|$)', 'gi'), ' ');
            }
        });
    }
    toggleClass(className) {
        return this.each(function () {
            if (this.classList) {
                this.classList.toggle(className);
            }
            else {
                const classes = this.className.split(' ');
                const existingIndex = classes.indexOf(className);
                if (existingIndex >= 0) {
                    classes.splice(existingIndex, 1);
                }
                else {
                    classes.push(className);
                }
                this.className = classes.join(' ');
            }
        });
    }
    html(content) {
        if (content === undefined) {
            return this.elements.length > 0 ? this.elements[0].innerHTML : null;
        }
        return this.each(function () {
            this.innerHTML = sanitizeHTML(content);
        });
    }
    text(content) {
        if (content === undefined) {
            return this.elements.length > 0 ? this.elements[0].textContent : null;
        }
        return this.each(function () {
            this.textContent = content;
        });
    }
    attr(name, value) {
        const apply = (element, key, rawValue) => {
            if (/^on/i.test(key))
                return;
            const lowerKey = key.toLowerCase();
            if (['href', 'src', 'action', 'formaction', 'poster'].includes(lowerKey) && !isSafeURL(rawValue)) {
                element.removeAttribute(key);
                return;
            }
            element.setAttribute(key, rawValue);
        };
        if (typeof name === 'object') {
            return this.each(function () {
                for (const key of Object.keys(name))
                    apply(this, key, name[key]);
            });
        }
        if (value === undefined) {
            return this.elements.length > 0 ? this.elements[0].getAttribute(name) || '' : '';
        }
        return this.each(function () { apply(this, name, value); });
    }
    unattr(name) {
        return this.each(function () {
            this.removeAttribute(name);
        });
    }
    css(prop, value) {
        const apply = (element, key, rawValue) => {
            const safeValue = sanitizeStyleValue(String(rawValue));
            if (safeValue)
                element.style[key] = safeValue;
            else
                element.style[key] = '';
        };
        if (typeof prop === 'object') {
            return this.each(function () {
                const element = this;
                for (const key of Object.keys(prop))
                    apply(element, key, prop[key]);
            });
        }
        if (value === undefined) {
            if (this.elements.length > 0) {
                const styles = window.getComputedStyle(this.elements[0]);
                return styles.getPropertyValue(prop);
            }
            return null;
        }
        return this.each(function () { apply(this, prop, value); });
    }
    show() {
        return this.each(function () {
            this.style.display = '';
        });
    }
    hide() {
        return this.each(function () {
            this.style.display = 'none';
        });
    }
    toggle() {
        return this.each(function () {
            const element = this;
            element.style.display = element.style.display === 'none' ? '' : 'none';
        });
    }
    clone() {
        const elements = [];
        this.each(function () {
            elements.push(this.cloneNode(true));
        });
        return new OneKit(elements);
    }
    parent() {
        if (this.elements.length > 0) {
            return new OneKit(this.elements[0].parentNode);
        }
        return new OneKit();
    }
    kids(selector) {
        const elements = [];
        this.each(function () {
            const children = selector ?
                this.querySelectorAll(selector) :
                this.children;
            for (let i = 0; i < children.length; i++) {
                elements.push(children[i]);
            }
        });
        return new OneKit(elements);
    }
    sibs(selector) {
        const elements = [];
        this.each(function () {
            if (this.parentNode) {
                const siblings = this.parentNode.children;
                for (let i = 0; i < siblings.length; i++) {
                    if (siblings[i] !== this && (!selector || siblings[i].matches?.(selector))) {
                        elements.push(siblings[i]);
                    }
                }
            }
        });
        return new OneKit(elements);
    }
    append(content) {
        return this.each(function () {
            if (typeof content === 'string') {
                const sanitized = sanitizeHTML(content);
                this.insertAdjacentHTML('beforeend', sanitized);
            }
            else if (content instanceof Element) {
                this.appendChild(content);
            }
            else if (content instanceof OneKit) {
                for (let i = 0; i < content.elements.length; i++) {
                    this.appendChild(content.elements[i]);
                }
            }
        });
    }
    prepend(content) {
        return this.each(function () {
            if (typeof content === 'string') {
                const sanitized = sanitizeHTML(content);
                this.insertAdjacentHTML('afterbegin', sanitized);
            }
            else if (content instanceof Element) {
                this.insertBefore(content, this.firstChild);
            }
            else if (content instanceof OneKit) {
                for (let i = content.elements.length - 1; i >= 0; i--) {
                    this.insertBefore(content.elements[i], this.firstChild);
                }
            }
        });
    }
    remove() {
        return this.each(function () {
            if (this.parentNode) {
                this.parentNode.removeChild(this);
            }
        });
    }
    on(event, selector, handler) {
        if (typeof selector === 'function') {
            handler = selector;
            selector = undefined;
        }
        return this.each(function () {
            if (selector && handler) {
                const delegatedSelector = selector;
                this.addEventListener(event, function (e) {
                    if (e.target && e.target.matches?.(delegatedSelector)) {
                        handler.call(e.target, e);
                    }
                });
            }
            else if (handler) {
                this.addEventListener(event, handler);
            }
        });
    }
    off(event, handler) {
        return this.each(function () {
            this.removeEventListener(event, handler);
        });
    }
    click(handler) {
        return this.on('click', handler);
    }
    hover(enterHandler, leaveHandler) {
        return this.on('mouseenter', enterHandler).on('mouseleave', leaveHandler);
    }
    focus(handler) {
        return this.on('focus', handler);
    }
    // Animation methods
    fade_in(duration = 400) {
        return new Promise(resolve => {
            this.each(function () {
                const element = this;
                element.style.opacity = '0';
                element.style.display = '';
                const start = performance.now();
                function animate(time) {
                    let timeFraction = (time - start) / duration;
                    if (timeFraction > 1)
                        timeFraction = 1;
                    element.style.opacity = timeFraction.toString();
                    if (timeFraction < 1) {
                        requestAnimationFrame(animate);
                    }
                    else {
                        resolve(element);
                    }
                }
                requestAnimationFrame(animate);
            });
        });
    }
    fade_out(duration = 400) {
        return new Promise(resolve => {
            this.each(function () {
                const element = this;
                const startOpacity = parseFloat(window.getComputedStyle(element).opacity);
                const start = performance.now();
                function animate(time) {
                    let timeFraction = (time - start) / duration;
                    if (timeFraction > 1)
                        timeFraction = 1;
                    element.style.opacity = (startOpacity * (1 - timeFraction)).toString();
                    if (timeFraction < 1) {
                        requestAnimationFrame(animate);
                    }
                    else {
                        element.style.display = 'none';
                        resolve(element);
                    }
                }
                requestAnimationFrame(animate);
            });
        });
    }
    slide_up(duration = 400) {
        return new Promise(resolve => {
            this.each(function () {
                const element = this;
                const height = element.scrollHeight;
                element.style.height = height + 'px';
                element.style.overflow = 'hidden';
                element.style.transition = `height ${duration}ms`;
                element.offsetHeight; // Force reflow
                element.style.height = '0px';
                setTimeout(() => {
                    element.style.display = 'none';
                    element.style.height = '';
                    element.style.overflow = '';
                    element.style.transition = '';
                    resolve(element);
                }, duration);
            });
        });
    }
    slide_down(duration = 400) {
        return new Promise(resolve => {
            this.each(function () {
                const element = this;
                element.style.display = '';
                const height = element.scrollHeight;
                element.style.height = '0px';
                element.style.overflow = 'hidden';
                element.style.transition = `height ${duration}ms`;
                element.offsetHeight; // Force reflow
                element.style.height = height + 'px';
                setTimeout(() => {
                    element.style.height = '';
                    element.style.overflow = '';
                    element.style.transition = '';
                    resolve(element);
                }, duration);
            });
        });
    }
    animate(props, duration = 400) {
        return new Promise(resolve => {
            this.each(function () {
                const element = this;
                const startValues = {};
                const changeValues = {};
                for (const prop in props) {
                    const value = parseFloat(window.getComputedStyle(element)[prop]) || 0;
                    startValues[prop] = value;
                    changeValues[prop] = parseFloat(props[prop]) - value;
                }
                const start = performance.now();
                function animateStep(time) {
                    let timeFraction = (time - start) / duration;
                    if (timeFraction > 1)
                        timeFraction = 1;
                    for (const prop in props) {
                        element.style[prop] = startValues[prop] + changeValues[prop] * timeFraction +
                            (typeof props[prop] === 'string' && props[prop].includes('px') ? 'px' : '');
                    }
                    if (timeFraction < 1) {
                        requestAnimationFrame(animateStep);
                    }
                    else {
                        resolve(element);
                    }
                }
                requestAnimationFrame(animateStep);
            });
        });
    }
    move(x, y, duration = 300) {
        return new Promise(resolve => {
            this.each(function () {
                const element = this;
                element.style.transition = `transform ${duration}ms ease-out`;
                element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
                const handleTransitionEnd = () => {
                    element.removeEventListener('transitionend', handleTransitionEnd);
                    resolve(element);
                };
                element.addEventListener('transitionend', handleTransitionEnd);
            });
        });
    }
    // Form methods
    form_data() {
        if (this.elements.length === 0)
            return {};
        const form = this.elements[0];
        if (form.tagName !== 'FORM')
            return {};
        const data = {};
        const inputs = form.querySelectorAll('input, select, textarea');
        inputs.forEach(input => {
            const inputEl = input;
            if (inputEl.name && !inputEl.disabled) {
                if (inputEl.type === 'checkbox' || inputEl.type === 'radio') {
                    if (inputEl.checked) {
                        if (data[inputEl.name] === undefined) {
                            data[inputEl.name] = inputEl.value;
                        }
                        else if (Array.isArray(data[inputEl.name])) {
                            data[inputEl.name].push(inputEl.value);
                        }
                        else {
                            data[inputEl.name] = [data[inputEl.name], inputEl.value];
                        }
                    }
                }
                else if (inputEl.type !== 'file') {
                    data[inputEl.name] = inputEl.value;
                }
            }
        });
        return data;
    }
    reset() {
        return this.each(function () {
            if (this.tagName === 'FORM') {
                this.reset();
            }
        });
    }
    // Utility methods
    isVisible() {
        if (this.elements.length === 0)
            return false;
        const el = this.elements[0];
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    }
    inViewport(threshold = 0) {
        if (this.elements.length === 0)
            return false;
        const el = this.elements[0];
        const rect = el.getBoundingClientRect();
        const windowHeight = window.innerHeight || document.documentElement.clientHeight;
        const windowWidth = window.innerWidth || document.documentElement.clientWidth;
        const vertInView = (rect.top <= windowHeight * (1 - threshold)) && ((rect.top + rect.height) >= windowHeight * threshold);
        const horInView = (rect.left <= windowWidth * (1 - threshold)) && ((rect.left + rect.width) >= windowWidth * threshold);
        return vertInView && horInView;
    }
    getDimensions() {
        if (this.elements.length === 0)
            return { width: 0, height: 0, innerWidth: 0, innerHeight: 0, top: 0, left: 0 };
        const el = this.elements[0];
        return {
            width: el.offsetWidth,
            height: el.offsetHeight,
            innerWidth: el.clientWidth,
            innerHeight: el.clientHeight,
            top: el.offsetTop,
            left: el.offsetLeft
        };
    }
    log() {
        if (this.elements.length > 0) {
            console.log(this.elements[0]);
        }
        return this;
    }
    info() {
        if (this.elements.length > 0) {
            console.log({
                element: this.elements[0],
                tagName: this.elements[0].tagName,
                id: this.elements[0].id,
                className: this.elements[0].className,
                children: this.elements[0].children.length
            });
        }
        return this;
    }
}
// Main function
function ok(selector) {
    return new OneKit(selector);
}
// Module registry
const modules = {};
ok.module = function (name, factory) {
    modules[name] = factory;
};
// Static cache
OneKit._cache = new Map();
OneKit.clearCache = function () {
    OneKit._cache.clear();
};
// Wrap critical methods with safeMethod
const criticalMethods = [
    'find', 'html', 'text', 'attr', 'css', 'append', 'prepend',
    'remove', 'on', 'off', 'fade_in', 'fade_out', 'slide_up',
    'slide_down', 'animate', 'move'
];
criticalMethods.forEach(methodName => {
    if (OneKit.prototype[methodName]) {
        const originalMethod = OneKit.prototype[methodName];
        OneKit.prototype[methodName] = safeMethod(originalMethod);
    }
});
// Initialize modules
const moduleNames = ['component', 'reactive', 'vdom', 'animation', 'gesture', 'api', 'utils', 'form', 'plugin', 'a11y', 'theme', 'router', 'storage', 'crypto', 'physics', 'timeline', 'scene3d', 'csp', 'cli', 'stories', 'wasm'];
moduleNames.forEach(name => {
    if (modules[name]) {
        modules[name]();
    }
});
// Global error handlers are installed only in browser environments.
if (typeof window !== 'undefined') {
    window.addEventListener('unhandledrejection', function (event) {
        errorHandler(event.reason, 'Unhandled Promise Rejection');
        event.preventDefault();
    });
    window.addEventListener('error', function (event) {
        errorHandler(event.error, 'JavaScript Error');
    });
}
// Expose to global
if (typeof window !== 'undefined') {
    window.ok = ok;
    window.OneKit = OneKit;
}
// Core OneKit functionality - Refactored into ES modules

export { OneKit, errorHandler, isSafeURL, ok, safeMethod, sanitizeHTML, sanitizeStyleValue, validateSelector };
//# sourceMappingURL=index.js.map
