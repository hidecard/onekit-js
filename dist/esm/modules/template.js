import { effect, stop, reactive } from './reactive.js';
import { onScopeDispose, effectScope } from '../core/scope.js';
import { sanitizeHTML, sanitizeURL } from '../core/security.js';
import { evaluateSafeExpression } from './expression.js';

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
/** Remove a directive by name. Returns whether one was registered. */
function unregisterDirective(name) {
    if (!(name in directives))
        return false;
    delete directives[name];
    return true;
}
/** Whether a directive is currently registered under `name`. */
function hasDirective(name) {
    return name in directives;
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
/**
 * Longest subsequence of reused ok-for rows whose previous indexes are
 * already increasing in the new order — those rows are in correct
 * relative DOM order and never need to move. Patience algorithm,
 * O(n log n); only runs when an update actually reorders rows.
 */
function longestOrderedBlocks(ordered, previousBlocks) {
    const reused = ordered.filter(block => previousBlocks.get(block.key) === block);
    // tails[l] = index into `reused` of the smallest possible tail of an
    // increasing subsequence of length l + 1.
    const tails = [];
    const predecessor = new Array(reused.length).fill(-1);
    for (let i = 0; i < reused.length; i += 1) {
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (reused[tails[mid]].index < reused[i].index)
                lo = mid + 1;
            else
                hi = mid;
        }
        if (lo > 0)
            predecessor[i] = tails[lo - 1];
        tails[lo] = i;
    }
    const stable = new Set();
    let cursor = tails.length ? tails[tails.length - 1] : -1;
    while (cursor !== -1) {
        stable.add(reused[cursor]);
        cursor = predecessor[cursor];
    }
    return stable;
}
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
            // Surviving rows keep their relative DOM order when their previous
            // indexes increase monotonically; then no surviving row needs to
            // move at all (the common remove/append/update case).
            let orderStable = true;
            let lastPreviousIndex = -1;
            let surviving = 0;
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
                    surviving += 1;
                    // Only write through the row proxy when the value actually
                    // changed: an unchanged write still costs the proxy traps and
                    // reactive set on every row of every update.
                    if (previous.item !== item) {
                        previous.context[itemName] = item;
                        previous.item = item;
                    }
                    if (indexName && previous.index !== index) {
                        previous.context[indexName] = index;
                    }
                    if (previous.index < lastPreviousIndex)
                        orderStable = false;
                    else
                        lastPreviousIndex = previous.index;
                    nextBlocks.set(key, previous);
                    ordered.push(previous);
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
                const block = { key, element, scope, context, item, index };
                nextBlocks.set(key, block);
                ordered.push(block);
            });
            // Batch disposal, and take stale rows out of the DOM *before*
            // placement. Leaving them in place while placing by child index
            // shifted every surviving row one slot, so removing the first of
            // n rows re-inserted all n-1 survivors (O(n^2) DOM moves over a
            // remove-all). Disposal still runs while the row is attached,
            // exactly as before.
            blocks.forEach((block, key) => {
                if (!nextBlocks.has(key)) {
                    block.scope.dispose();
                    if (block.element.parentNode === parent)
                        parent.removeChild(block.element);
                }
            });
            // The parent is owned by this list: drop any child that is not a
            // surviving row (static siblings, adopted server rows). The length
            // check keeps the common case free of a childNodes snapshot and a
            // membership set; the sweep itself is O(n), not the old
            // ordered.includes() scan inside the loop.
            if (parent.childNodes.length > surviving) {
                const survivingElements = new Set();
                ordered.forEach(block => {
                    if (block.element.parentNode === parent)
                        survivingElements.add(block.element);
                });
                Array.from(parent.childNodes).forEach((node) => {
                    if (!survivingElements.has(node))
                        parent.removeChild(node);
                });
            }
            if (surviving === 0 && parent.childNodes.length === 0 && ordered.length > 1) {
                // Initial render (or refill after emptying): one fragment append
                // instead of one insertBefore per row.
                const fragment = document.createDocumentFragment();
                ordered.forEach(block => fragment.appendChild(block.element));
                parent.appendChild(fragment);
            }
            else {
                // Keyed placement, back to front so each row's successor is
                // already in its final place and can anchor the insert. Rows in
                // the longest already-ordered subsequence never move; on a
                // stable update that is every surviving row, so only new (or
                // externally detached) rows are inserted.
                const stable = orderStable ? null : longestOrderedBlocks(ordered, blocks);
                for (let i = ordered.length - 1; i >= 0; i -= 1) {
                    const block = ordered[i];
                    if (block.element.parentNode === parent && (!stable || stable.has(block)))
                        continue;
                    parent.insertBefore(block.element, ordered[i + 1]?.element ?? null);
                }
            }
            ordered.forEach((block, index) => { block.index = index; });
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
// Initialize built-in directives
function initTemplateEngine() {
    // Directives are already registered above
}

export { compileTemplate, hasDirective, initTemplateEngine, registerDirective, unregisterDirective };
//# sourceMappingURL=template.js.map
