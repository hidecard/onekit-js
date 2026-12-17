/**
 * Context passed to a directive handler.
 *
 * The generics are opt-in: `DirectiveHandler<number, MyContext>` types the
 * evaluated `value`/`oldValue` and the template `rootContext`. The defaults
 * stay `any` so existing untyped handlers keep compiling unchanged.
 */
export interface DirectiveContext<TValue = any, TContext = any, TElement extends Element = Element> {
    element: TElement;
    expression: string;
    modifiers: string[];
    value?: TValue;
    oldValue?: TValue;
    rootContext?: TContext;
}
export interface DirectiveHandler<TValue = any, TContext = any, TElement extends Element = Element> {
    bind?: (ctx: DirectiveContext<TValue, TContext, TElement>) => void;
    update?: (ctx: DirectiveContext<TValue, TContext, TElement>) => void;
    unbind?: (ctx: DirectiveContext<TValue, TContext, TElement>) => void;
}
/** Removes a directive registration. Safe to call more than once. */
export type DirectiveUnregister = () => void;
/** Options accepted by {@link compileTemplate}. */
export interface CompileTemplateOptions {
    /**
     * Hydration only: keep the server-rendered text/attributes until the
     * bound value actually changes, instead of rewriting on first run.
     */
    preserveServerText?: boolean;
}
/** A template context: any object whose properties expressions may read. */
export type TemplateContext = Record<string, unknown>;
/**
 * Register (or replace) a directive usable as `ok-<name>` in templates.
 * Returns an unregister function that removes this handler only if it is
 * still the registered one, so a later replacement is never clobbered.
 * Existing callers that ignore the return value are unaffected.
 */
export declare function registerDirective<TValue = any, TContext = any, TElement extends Element = Element>(name: string, handler: DirectiveHandler<TValue, TContext, TElement>): DirectiveUnregister;
/** Remove a directive by name. Returns whether one was registered. */
export declare function unregisterDirective(name: string): boolean;
/** Whether a directive is currently registered under `name`. */
export declare function hasDirective(name: string): boolean;
export declare function compileTemplate<TContext extends object = TemplateContext>(template: string, context: TContext, adoptRoot?: Element, options?: CompileTemplateOptions): Element | null;
export declare function initTemplateEngine(): void;
