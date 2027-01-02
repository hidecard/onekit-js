import { createJSXElement } from './modules/jsx.js';
export { Fragment, h } from './modules/jsx.js';

function jsx(type, props, key) {
    return createJSXElement(type, props, typeof key === 'string' || typeof key === 'number' ? key : undefined);
}
/** Static-children variant emitted for elements with multiple children. */
const jsxs = jsx;
function jsxDEV(type, props, key, _isStaticChildren, _source, _self) {
    return createJSXElement(type, props, typeof key === 'string' || typeof key === 'number' ? key : undefined);
}

export { createJSXElement, jsx as default, jsx, jsxDEV, jsxs };
//# sourceMappingURL=jsx-runtime.js.map
