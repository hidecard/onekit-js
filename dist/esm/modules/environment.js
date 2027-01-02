/** Runtime environment helpers for code that is shared by SSR and browser builds. */
/** Return the environment in which the current module is executing. */
function getRuntimeEnvironment() {
    return typeof window === 'undefined' ? 'server' : 'client';
}
/** True when code is executing outside a browser window. */
function isServerRuntime() {
    return getRuntimeEnvironment() === 'server';
}
/** True when code is executing with a browser window available. */
function isClientRuntime() {
    return getRuntimeEnvironment() === 'client';
}
/** Execute a callback only on the server; return undefined in the browser. */
function serverOnly(callback) {
    return isServerRuntime() ? callback() : undefined;
}
/** Execute a callback only in the browser; return undefined during SSR. */
function clientOnly(callback) {
    return isClientRuntime() ? callback() : undefined;
}
/** Assert that the current code is executing on the server. */
function assertServer(message = 'This API is only available during server rendering.') {
    if (!isServerRuntime())
        throw new Error(message);
}
/** Assert that the current code is executing in a browser. */
function assertClient(message = 'This API is only available in a browser.') {
    if (!isClientRuntime())
        throw new Error(message);
}

export { assertClient, assertServer, clientOnly, getRuntimeEnvironment, isClientRuntime, isServerRuntime, serverOnly };
//# sourceMappingURL=environment.js.map
