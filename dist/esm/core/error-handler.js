import { recordDevToolsError } from './devtools.js';

// Error handling system
let errorReporter = null;
function toError(error) {
    return error instanceof Error ? error : new Error(String(error));
}
function setErrorReporter(reporter) {
    const previous = errorReporter;
    errorReporter = reporter;
    return () => { errorReporter = previous; };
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
// Safe method wrapper
function safeMethod(method) {
    return function (...args) {
        try {
            return method.apply(this, args);
        }
        catch (error) {
            errorHandler(error, method.name);
            return this; // Return this for method chaining
        }
    };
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
function createLoadingBoundary() {
    const state = { error: null, pending: false };
    let value;
    let runToken = 0;
    const run = async (work) => {
        const token = ++runToken;
        state.pending = true;
        state.error = null;
        try {
            const nextValue = await work();
            if (token === runToken)
                value = nextValue;
            return nextValue;
        }
        catch (error) {
            if (token === runToken)
                state.error = toError(error);
            throw toError(error);
        }
        finally {
            if (token === runToken)
                state.pending = false;
        }
    };
    const render = (loading, ready) => state.pending ? loading : (value ?? ready);
    return { state, run, render };
}

export { createErrorBoundary, createErrorReport, createLoadingBoundary, errorHandler, safeMethod, setErrorReporter };
//# sourceMappingURL=error-handler.js.map
