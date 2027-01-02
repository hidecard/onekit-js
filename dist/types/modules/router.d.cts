import { type ErrorBoundary, type LoadingBoundary } from '../core/error-handler.cjs';
import type { HeadManager, HeadMetadata } from './head.cjs';
import type { QueryClient, QueryKey, QueryOptions } from './query.cjs';
import { type VNode } from './vdom.cjs';
export type RouteParams = Record<string, string>;
export type QueryParams = Record<string, string | string[]>;
export interface RouteLocation<Params extends RouteParams = RouteParams> {
    path: string;
    fullPath: string;
    params: Params;
    query: QueryParams;
    hash: string;
}
export interface RouteMatch<Params extends RouteParams = RouteParams> {
    route: Route;
    location: RouteLocation<Params>;
}
/** Context shared by guards, loaders, handlers, and query-key factories. */
export interface RouteContext<Params extends RouteParams = RouteParams, AppContext = unknown> {
    to: RouteLocation<Params>;
    from: RouteLocation | null;
    matched?: readonly RouteMatch[];
    /** Aborted when this navigation is superseded or the router is stopped. */
    signal?: AbortSignal;
    /** Optional application context supplied through RouterOptions.context. */
    context: AppContext;
}
export type Awaitable<T> = T | Promise<T>;
export type NavigationResult = void | boolean | string | RouteLocation;
export type RouteGuard<Params extends RouteParams = RouteParams, AppContext = unknown> = (context: RouteContext<Params, AppContext>) => Awaitable<NavigationResult>;
export type RouteLoader<Params extends RouteParams = RouteParams, Data = unknown, AppContext = unknown> = (context: RouteContext<Params, AppContext>) => Awaitable<Data>;
export type RouteLoaderData<Loader extends RouteLoader> = Awaited<ReturnType<Loader>>;
export type RouteQueryKey<AppContext = unknown> = QueryKey | ((context: RouteContext<RouteParams, AppContext>) => QueryKey);
export type RouteComponentLoader = () => unknown | Promise<unknown>;
export type ScrollBehavior = (to: RouteLocation, from: RouteLocation | null) => void | Promise<void>;
/** JSON-safe route metadata emitted for SSR preload and client hydration planning. */
export interface RouteManifestEntry {
    path: string;
    parentPath?: string;
    hasLoader: boolean;
    hasLazyComponent: boolean;
    queryKey?: QueryKey;
    meta?: Record<string, unknown>;
}
export interface RouteManifest {
    version: 1;
    routes: readonly RouteManifestEntry[];
}
export declare function createRouteManifest(routes?: readonly Route[]): RouteManifest;
export interface Route<Params extends RouteParams = RouteParams, Data = unknown, AppContext = unknown> {
    path: string;
    component?: unknown;
    /** Parent route component used as a layout when this route has children. */
    layout?: unknown;
    lazy?: RouteComponentLoader;
    handler?: (context?: RouteContext<Params, AppContext>) => Awaitable<void>;
    beforeEnter?: RouteGuard<Params, AppContext>;
    loader?: RouteLoader<Params, Data, AppContext>;
    /** Optional QueryClient cache key for the route loader. */
    queryKey?: RouteQueryKey<AppContext>;
    /** Query freshness options used when `queryKey` and a router QueryClient are configured. */
    queryOptions?: QueryOptions<Data>;
    children?: readonly Route[];
    meta?: Record<string, unknown>;
    /** Route-level document metadata composed from parent to leaf. */
    head?: HeadMetadata;
}
export interface MatchedRoute {
    route: Route;
    location: RouteLocation;
    data?: unknown;
    /** Parent-to-leaf route records for nested layouts. */
    matched?: readonly RouteMatch[];
    /** Loader results in parent-to-leaf order; `data` remains the leaf result for compatibility. */
    dataByRoute?: readonly unknown[];
    /** Resolved parent-to-leaf components for layout composition. */
    components?: readonly unknown[];
}
/** JSON-safe route-loader data captured from a committed SSR match for one client handoff. */
export interface RouteDataSnapshot {
    version: 1;
    fullPath: string;
    routes: readonly {
        path: string;
        data?: unknown;
    }[];
}
export interface RouterOptions<AppContext = unknown> {
    /** Optional application services/context exposed to route callbacks. */
    context?: AppContext;
    mode?: 'history' | 'hash' | 'memory';
    base?: string;
    initialPath?: string;
    notFound?: Route;
    beforeEach?: RouteGuard;
    afterEach?: (context: Omit<RouteContext, 'matched'> & {
        matched: MatchedRoute | null;
        routeMatches?: readonly RouteMatch[];
    }) => void;
    scrollBehavior?: ScrollBehavior;
    errorBoundary?: ErrorBoundary<unknown>;
    /** Optional QueryClient used by routes with `queryKey`. */
    queryClient?: QueryClient;
    /** Optional loading boundary tracking route loader pending state. */
    loadingBoundary?: LoadingBoundary<unknown>;
    /** Optional head manager updated after a navigation commits. */
    head?: HeadManager;
}
export interface PrefetchOptions {
    /**
     * Cancels the prefetch: guards and loaders receive an AbortSignal in their
     * route context that aborts when this signal aborts (or the router stops),
     * and the prefetch promise rejects with an `AbortError` even if a guard or
     * loader ignores the signal. An already-aborted signal rejects before any
     * guard or loader runs.
     */
    signal?: AbortSignal;
}
type Listener = (to: RouteLocation, from: RouteLocation | null) => void;
export type MatchedRouteListener = (matched: MatchedRoute | null, from: RouteLocation | null) => void;
export type RouterViewRender = (matched: MatchedRoute) => VNode | string | null;
export interface RouterViewOptions {
    target: Element;
    render: RouterViewRender;
}
export interface RouterViewController {
    dispose(): void;
}
export declare class Router<AppContext = unknown> {
    private routes;
    private listeners;
    private matchedListeners;
    private current;
    private currentMatch;
    private started;
    private navigationToken;
    private activeNavigation?;
    private hydratedRouteData?;
    private startPromise?;
    private lazyPromises;
    /** Memory-mode history stack: committed fullPaths plus the current index. */
    private memoryStack;
    private memoryIndex;
    /**
     * A browser-initiated navigation (popstate/hashchange) has moved the URL
     * ahead of the committed route. Until some navigation commits (syncing the
     * URL) the router owes a restore of the committed URL if the latest
     * navigation ends without committing (guard cancel, loader/guard failure).
     */
    private pendingBrowserRestore;
    /** Last committed fullPath (base-removed), for restoring the URL. */
    private committedBrowserPath?;
    /**
     * Position tag of the committed history entry. Every entry the router
     * commits is tagged in history.state with a monotonically increasing
     * index, so a browser traversal's delta from the committed entry is
     * known and a cancelled traversal can roll back with history.go(-delta),
     * leaving the stack (and a later retry of Back/Forward) intact instead
     * of overwriting the target entry via replaceState.
     */
    private browserHistoryIndex?;
    /** Traversal delta awaiting commit; undefined when the entry is untagged. */
    private pendingBrowserDelta?;
    /** A rollback traversal is in flight; its popstate/hashchange is ours. */
    private suppressBrowserNavigation;
    private activePrefetches;
    private readonly options;
    private readonly browserNavigationHandler;
    constructor(routes?: readonly Route[], options?: RouterOptions<AppContext>);
    addRoute(route: Route): this;
    removeRoute(path: string): boolean;
    get routesList(): readonly Route[];
    /** Return a serializable manifest for SSR preload links and client route planning. */
    getManifest(): RouteManifest;
    getCurrentPath(): string;
    getCurrentLocation(): RouteLocation | null;
    subscribe(listener: Listener): () => void;
    /** Subscribe to committed route matches with loader data and components. */
    subscribeMatched(listener: MatchedRouteListener): () => void;
    getCurrentRoute(): MatchedRoute | null;
    /** Export the committed route-loader data for a trusted SSR-to-client handoff. */
    dehydrate(): RouteDataSnapshot | null;
    /** Queue one trusted SSR route-data snapshot for reuse by the next matching navigation. */
    hydrate(snapshot: RouteDataSnapshot): void;
    start(): Promise<MatchedRoute | null>;
    stop(): void;
    navigate(path: string): Promise<MatchedRoute | null>;
    /**
     * Resolve guards and route data without committing history or changing
     * current state. Guards and loaders receive an AbortSignal in their route
     * context; pass `options.signal` to cancel the prefetch (the router also
     * aborts in-flight prefetches on stop()).
     */
    prefetch(path: string, options?: PrefetchOptions): Promise<MatchedRoute | null>;
    /**
     * Await prefetch work, rejecting promptly on abort even when the guard or
     * loader ignores its signal. The underlying promise keeps a handler so a
     * late rejection after the abort is never unhandled.
     */
    private awaitPrefetch;
    /**
     * Browser-initiated navigation (popstate/hashchange): the URL has already
     * moved, so a non-committing outcome restores the committed URL (see
     * restoreCommittedUrlIfNeeded) and failures are reported through the
     * global error handler instead of escaping as unhandled rejections.
     * Loader failures still go through the configured error boundary first;
     * with a boundary they commit its fallback and never reach here.
     */
    private handleBrowserNavigation;
    back(): void;
    forward(): void;
    private traverseMemory;
    /**
     * Record a committed navigation in the memory stack. A push truncates
     * forward entries (like pushState); a non-push commit seeds or replaces
     * the current entry; a traversal moves the index to its target.
     */
    private commitMemory;
    resolve(input: string, push?: boolean, redirectDepth?: number): Promise<MatchedRoute | null>;
    private resolveInternal;
    /**
     * Restore the committed URL after a browser-initiated navigation failed
     * to commit. When the traversal delta is known (both entries tagged),
     * roll back with history.go(-delta): no extra entry, the target entry
     * survives for a later retry, and the rollback's own popstate/hashchange
     * is suppressed. For untagged entries (created outside the router) the
     * delta is unknowable, so fall back to replaceState in place. Only the
     * latest navigation may restore: a superseded one leaves the URL to its
     * successor.
     */
    private restoreCommittedUrlIfNeeded;
    /** Router position tag of the current history entry, if it has one. */
    private readHistoryIndex;
    private historyStateWithIndex;
    private resolveInternalInner;
    private match;
    private recordsFor;
    private consumeHydratedData;
    private runAfterEach;
    private loadRoute;
    private resolveQueryKey;
    private runGuard;
    private ensureLazyComponent;
    private followRedirect;
    private updateHead;
    private notify;
    private applyBase;
    private removeBase;
    private readBrowserPath;
    /**
     * Sync the browser URL with a committed navigation. Push navigations
     * pushState; non-push commits (start, popstate/hashchange, redirects from
     * either) replaceState when the URL differs — e.g. a guard redirect from
     * the initial URL — so committed state and URL never desync and Back is
     * not trapped on a redirecting entry.
     */
    private commit;
}
/**
 * Bind committed router matches to an application-owned view renderer.
 *
 * The router remains data-resolution-first: callers choose how a MatchedRoute
 * becomes a VNode or text, while this helper owns subscription, patching, and
 * cleanup of the target subtree.
 */
export declare function createRouterView(router: Router, options: RouterViewOptions): RouterViewController;
export declare function createRouter<AppContext = unknown>(routes?: readonly Route[], options?: RouterOptions<AppContext>): Router<AppContext>;
export declare const router: Router<unknown>;
export {};
