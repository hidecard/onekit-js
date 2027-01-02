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
// Validate CSS selector for security
function validateSelector(selector) {
    if (!securityConfig.enableValidation)
        return true;
    // Basic validation - prevent script injection
    const dangerousPatterns = [
        /javascript:/i,
        /vbscript:/i,
        /data:/i,
        /expression\s*\(/i,
        /on\w+\s*=/i
    ];
    return !dangerousPatterns.some(pattern => pattern.test(selector));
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
// Update security configuration
function updateSecurityConfig(config) {
    securityConfig = { ...securityConfig, ...config };
}
// Get current security configuration
function getSecurityConfig() {
    return { ...securityConfig };
}
// Generate Content Security Policy header
function generateCSPHeader(directives) {
    const defaultDirectives = {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'https:'],
        'font-src': ["'self'"],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"]
    };
    const finalDirectives = { ...defaultDirectives, ...directives };
    return Object.entries(finalDirectives)
        .map(([key, values]) => `${key} ${values.join(' ')}`)
        .join('; ');
}
// Validate JSON input for security
function validateJSON(jsonString) {
    if (!securityConfig.enableValidation)
        return true;
    try {
        const parsed = JSON.parse(jsonString);
        // Check for prototype pollution attempts
        const checkObject = (obj) => {
            if (obj === null || typeof obj !== 'object')
                return true;
            if (Array.isArray(obj))
                return obj.every(checkObject);
            return Object.keys(obj).every(key => {
                if (['__proto__', 'constructor', 'prototype'].includes(key))
                    return false;
                return checkObject(obj[key]);
            });
        };
        return checkObject(parsed);
    }
    catch {
        return false;
    }
}
// Sanitize user input for database/storage
function sanitizeInput(input) {
    if (!securityConfig.enableSanitization)
        return input;
    return input
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
        .replace(/javascript:/gi, '')
        .replace(/vbscript:/gi, '')
        .replace(/on\w+\s*=/gi, '')
        .replace(/\0/g, ''); // Remove null bytes
}

export { deepCloneSafe, generateCSPHeader, getSecurityConfig, isSafeURL, sanitizeHTML, sanitizeInput, sanitizeStyleValue, sanitizeURL, updateSecurityConfig, validateJSON, validateSelector, validateStorageKey };
//# sourceMappingURL=security.js.map
