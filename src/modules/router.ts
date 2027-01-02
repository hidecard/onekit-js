/* OneKit style: explicit, browser-first navigation with small composable contracts and no hidden global state in application routers. */

import { emitDevToolsEvent } from '../core/devtools';
import { onScopeDispose } from '../core/scope';
import { errorHandler, type ErrorBoundary, type LoadingBoundary } from '../core/error-handler';
import type { HeadManager, HeadMetadata } from './head';
import type { QueryClient, QueryKey, QueryOptions } from './query';
import { patch, type VNode } from './vdom';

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

export function createRouteManifest(routes: readonly Route[] = []): RouteManifest {
  const entries: RouteManifestEntry[] = [];
  const visit = (items: readonly Route[], parentPath?: string): void => {
    for (const route of items) {
      const path = parentPath
        ? `${parentPath.replace(/\/$/, '')}/${route.path.replace(/^\//, '')}`
        : route.path;
      const entry: RouteManifestEntry = {
        path: normalizePatternPath(path),
        ...(parentPath ? { parentPath: normalizePatternPath(parentPath) } : {}),
        hasLoader: typeof route.loader === 'function',
        hasLazyComponent: typeof route.lazy === 'function',
        ...(route.queryKey !== undefined && typeof route.queryKey !== 'function' ? { queryKey: route.queryKey } : {}),
        ...(route.meta ? { meta: { ...route.meta } } : {}),
      };
      entries.push(entry);
      if (route.children?.length) visit(route.children, path);
    }
  };
  visit(routes);
  return { version: 1, routes: entries };
}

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
  routes: readonly { path: string; data?: unknown }[];
}

export interface RouterOptions<AppContext = unknown> {
  /** Optional application services/context exposed to route callbacks. */
  context?: AppContext;
  mode?: 'history' | 'hash' | 'memory';
  base?: string;
  initialPath?: string;
  notFound?: Route;
  beforeEach?: RouteGuard;
  afterEach?: (context: Omit<RouteContext, 'matched'> & { matched: MatchedRoute | null; routeMatches?: readonly RouteMatch[] }) => void;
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

function normalizePath(path: string): string {
  const withoutHash = path.split('#')[0];
  const withoutQuery = withoutHash.split('?')[0] || '/';
  const normalized = withoutQuery.replace(/\\+/g, '/').replace(/\/+/g, '/');
  if (normalized.length > 1 && normalized.endsWith('/')) return normalized.slice(0, -1);
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

// Route patterns may contain optional-segment markers (`:tab?`, `*?`), so
// they must not go through normalizePath, which strips `?` as a query string.
function normalizePatternPath(path: string): string {
  const withoutHash = path.split('#')[0];
  const normalized = withoutHash.replace(/\\+/g, '/').replace(/\/+/g, '/');
  if (normalized.length > 1 && normalized.endsWith('/')) return normalized.slice(0, -1);
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function parseLocation(input: string): RouteLocation {
  const raw = input || '/';
  const hashIndex = raw.indexOf('#');
  const beforeHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
  const hash = hashIndex >= 0 ? raw.slice(hashIndex) : '';
  const queryIndex = beforeHash.indexOf('?');
  const path = normalizePath(queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash);
  const query: QueryParams = Object.create(null) as QueryParams;
  if (queryIndex >= 0) {
    const params = new URLSearchParams(beforeHash.slice(queryIndex + 1));
    params.forEach((value, key) => {
      const previous = query[key];
      query[key] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
    });
  }
  const queryString = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => Array.isArray(value) ? value.forEach(item => queryString.append(key, item)) : queryString.set(key, value));
  const fullPath = `${path}${queryString.toString() ? `?${queryString}` : ''}${hash}`;
  return { path, fullPath, params: {}, query, hash };
}

function compilePath(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const segments = normalizePatternPath(pattern).split('/').filter(Boolean);
  const source = segments.map(segment => {
    if (segment.startsWith(':')) {
      keys.push(segment.slice(1).replace(/\?$/, ''));
      return segment.endsWith('?') ? '(?:/([^/]+))?' : '/([^/]+)';
    }
    if (segment === '*?') {
      keys.push('wildcard');
      return '(?:/(.*))?';
    }
    if (segment === '*') {
      keys.push('wildcard');
      return '/(.*)';
    }
    return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
  }).join('');
  return { regex: new RegExp(`^${source || '/'}/?$`), keys };
}

function isRouteDataSnapshot(value: unknown): value is RouteDataSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as { version?: unknown; fullPath?: unknown; routes?: unknown };
  return snapshot.version === 1
    && typeof snapshot.fullPath === 'string'
    && Array.isArray(snapshot.routes)
    && snapshot.routes.every(entry => entry && typeof entry === 'object' && typeof (entry as { path?: unknown }).path === 'string');
}

function matchRoute(route: Route, location: RouteLocation): RouteParams | null {
  const { regex, keys } = compilePath(route.path);
  const match = location.path.match(regex);
  if (!match) return null;
  return keys.reduce<RouteParams>((params, key, index) => {
    const raw = match[index + 1] || '';
    try {
      params[key] = decodeURIComponent(raw);
    } catch {
      // Malformed percent-encoding in a user-supplied URL must not crash
      // navigation; keep the raw segment as the param value.
      params[key] = raw;
    }
    return params;
  }, Object.create(null) as RouteParams);
}

function matchRoutePrefix(route: Route, location: RouteLocation): RouteParams | null {
  const patternSegments = normalizePatternPath(route.path).split('/').filter(Boolean);
  const locationSegments = normalizePath(location.path).split('/').filter(Boolean);
  if (locationSegments.length < patternSegments.length) return null;
  const prefixLocation = { ...location, path: `/${locationSegments.slice(0, patternSegments.length).join('/')}` };
  return matchRoute(route, prefixLocation);
}

function redirectTarget(result: NavigationResult): string | null {
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object') return result.fullPath || result.path || null;
  return null;
}

function abortReason(signal: AbortSignal): Error {
  const reason = signal.reason as unknown;
  if (reason instanceof Error) return reason;
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted', 'AbortError') as unknown as Error;
  }
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export class Router<AppContext = unknown> {
  private routes: Route[] = [];
  private listeners = new Set<Listener>();
  private matchedListeners = new Set<MatchedRouteListener>();
  private current: RouteLocation | null = null;
  private currentMatch: MatchedRoute | null = null;
  private started = false;
  private navigationToken = 0;
  private activeNavigation?: AbortController;
  private hydratedRouteData?: RouteDataSnapshot;
  private startPromise?: Promise<MatchedRoute | null>;
  private lazyPromises = new WeakMap<Route, Promise<void>>();
  /** Memory-mode history stack: committed fullPaths plus the current index. */
  private memoryStack: string[] = [];
  private memoryIndex = -1;
  /**
   * A browser-initiated navigation (popstate/hashchange) has moved the URL
   * ahead of the committed route. Until some navigation commits (syncing the
   * URL) the router owes a restore of the committed URL if the latest
   * navigation ends without committing (guard cancel, loader/guard failure).
   */
  private pendingBrowserRestore = false;
  /** Last committed fullPath (base-removed), for restoring the URL. */
  private committedBrowserPath?: string;
  /**
   * Position tag of the committed history entry. Every entry the router
   * commits is tagged in history.state with a monotonically increasing
   * index, so a browser traversal's delta from the committed entry is
   * known and a cancelled traversal can roll back with history.go(-delta),
   * leaving the stack (and a later retry of Back/Forward) intact instead
   * of overwriting the target entry via replaceState.
   */
  private browserHistoryIndex?: number;
  /** Traversal delta awaiting commit; undefined when the entry is untagged. */
  private pendingBrowserDelta?: number;
  /** A rollback traversal is in flight; its popstate/hashchange is ours. */
  private suppressBrowserNavigation = false;
  private activePrefetches = new Set<AbortController>();
  private readonly options: RouterOptions<AppContext>;
  private readonly browserNavigationHandler = () => { void this.handleBrowserNavigation(); };

  constructor(routes: readonly Route[] = [], options: RouterOptions<AppContext> = {}) {
    this.routes = [...routes];
    this.options = options;
  }

  addRoute(route: Route): this {
    this.routes.push(route);
    return this;
  }

  removeRoute(path: string): boolean {
    const index = this.routes.findIndex(route => route.path === path);
    if (index < 0) return false;
    this.routes.splice(index, 1);
    return true;
  }

  get routesList(): readonly Route[] { return this.routes; }

  /** Return a serializable manifest for SSR preload links and client route planning. */
  getManifest(): RouteManifest { return createRouteManifest(this.routes); }

  getCurrentPath(): string {
    return this.current?.path ?? (this.readBrowserPath().split(/[?#]/)[0] || '/');
  }

  getCurrentLocation(): RouteLocation | null { return this.current; }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    const unsubscribe = () => this.listeners.delete(listener);
    onScopeDispose(unsubscribe);
    return unsubscribe;
  }

  /** Subscribe to committed route matches with loader data and components. */
  subscribeMatched(listener: MatchedRouteListener): () => void {
    this.matchedListeners.add(listener);
    const unsubscribe = () => this.matchedListeners.delete(listener);
    onScopeDispose(unsubscribe);
    return unsubscribe;
  }

  getCurrentRoute(): MatchedRoute | null { return this.currentMatch; }

  /** Export the committed route-loader data for a trusted SSR-to-client handoff. */
  dehydrate(): RouteDataSnapshot | null {
    const match = this.currentMatch;
    if (!match) return null;
    const records = match.matched ?? [{ route: match.route, location: match.location }];
    return {
      version: 1,
      fullPath: match.location.fullPath,
      routes: records.map((record, index) => ({ path: record.route.path, data: match.dataByRoute?.[index] })),
    };
  }

  /** Queue one trusted SSR route-data snapshot for reuse by the next matching navigation. */
  hydrate(snapshot: RouteDataSnapshot): void {
    if (!isRouteDataSnapshot(snapshot)) return;
    this.hydratedRouteData = {
      version: 1,
      fullPath: snapshot.fullPath,
      routes: snapshot.routes.map(entry => ({ path: entry.path, data: entry.data })),
    };
  }

  start(): Promise<MatchedRoute | null> {
    if (this.started) return this.startPromise ?? Promise.resolve(this.currentMatch);
    this.started = true;
    if (typeof window !== 'undefined' && this.options.mode !== 'memory') {
      // Hash mode: anchor clicks and manual hash edits fire `hashchange`
      // without `popstate`, while back/forward across hash entries fires
      // both. Listening to `hashchange` alone covers every case exactly
      // once; history mode keeps using `popstate`.
      window.addEventListener(this.options.mode === 'hash' ? 'hashchange' : 'popstate', this.browserNavigationHandler);
    }
    if (this.committedBrowserPath === undefined && typeof window !== 'undefined' && this.options.mode !== 'memory') {
      this.committedBrowserPath = this.readBrowserPath();
    }
    this.startPromise = this.resolve(this.options.initialPath ?? this.readBrowserPath(), false)
      .finally(() => { this.startPromise = undefined; });
    return this.startPromise;
  }

  stop(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', this.browserNavigationHandler);
      window.removeEventListener('hashchange', this.browserNavigationHandler);
    }
    this.navigationToken += 1;
    this.activeNavigation?.abort();
    this.activeNavigation = undefined;
    for (const prefetch of this.activePrefetches) prefetch.abort();
    this.activePrefetches.clear();
    this.suppressBrowserNavigation = false;
    this.started = false;
    this.startPromise = undefined;
  }

  navigate(path: string): Promise<MatchedRoute | null> {
    return this.resolve(path, true);
  }

  /**
   * Resolve guards and route data without committing history or changing
   * current state. Guards and loaders receive an AbortSignal in their route
   * context; pass `options.signal` to cancel the prefetch (the router also
   * aborts in-flight prefetches on stop()).
   */
  async prefetch(path: string, options: PrefetchOptions = {}): Promise<MatchedRoute | null> {
    const controller = new AbortController();
    const external = options.signal;
    const forwardAbort = () => controller.abort(external?.reason);
    if (external?.aborted) controller.abort(external.reason);
    else external?.addEventListener('abort', forwardAbort, { once: true });
    this.activePrefetches.add(controller);
    try {
      const { signal } = controller;
      if (signal.aborted) throw abortReason(signal);
      const requested = parseLocation(this.removeBase(path));
      const matched = this.match(requested);
      const to = matched?.location ?? requested;
      const route = matched?.route ?? this.options.notFound;
      if (!route) return null;
      const records = this.recordsFor(matched, route, to);
      const context: RouteContext = { to, from: this.current, matched: records, signal, context: this.options.context as AppContext };
      const globalGuard = await this.awaitPrefetch(this.runGuard(this.options.beforeEach, context), signal);
      if (signal.aborted) throw abortReason(signal);
      if (globalGuard === false || redirectTarget(globalGuard)) return null;
      for (const record of records) {
        const guardResult = await this.awaitPrefetch(
          this.runGuard(record.route.beforeEnter, { ...context, to: record.location }),
          signal,
        );
        if (signal.aborted) throw abortReason(signal);
        if (guardResult === false || redirectTarget(guardResult)) return null;
      }
      for (const record of records) await this.awaitPrefetch(this.ensureLazyComponent(record.route), signal);
      const result: MatchedRoute = matched ?? { route, location: to };
      result.matched = records;
      result.components = records.map(record => record.route.component ?? record.route.layout).filter(component => component !== undefined);
      const data: unknown[] = [];
      for (const record of records) {
        if (!record.route.loader) { data.push(undefined); continue; }
        // Prefetch warms data only: it must not flip the committed route's
        // loading boundary to pending, overwrite its ready value, or trip
        // its error boundary. Loader failures reject to the caller instead.
        const loaded = await this.awaitPrefetch(this.loadRoute(record, context, 'route-prefetch', false), signal);
        if (signal.aborted) throw abortReason(signal);
        data.push(loaded);
      }
      result.dataByRoute = data;
      result.data = data[data.length - 1];
      return result;
    } finally {
      this.activePrefetches.delete(controller);
      external?.removeEventListener('abort', forwardAbort);
    }
  }

  /**
   * Await prefetch work, rejecting promptly on abort even when the guard or
   * loader ignores its signal. The underlying promise keeps a handler so a
   * late rejection after the abort is never unhandled.
   */
  private awaitPrefetch<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) {
      work.catch(() => {});
      return Promise.reject(abortReason(signal));
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(abortReason(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      work.then(
        value => { signal.removeEventListener('abort', onAbort); resolve(value); },
        error => { signal.removeEventListener('abort', onAbort); reject(error); },
      );
    });
  }

  /**
   * Browser-initiated navigation (popstate/hashchange): the URL has already
   * moved, so a non-committing outcome restores the committed URL (see
   * restoreCommittedUrlIfNeeded) and failures are reported through the
   * global error handler instead of escaping as unhandled rejections.
   * Loader failures still go through the configured error boundary first;
   * with a boundary they commit its fallback and never reach here.
   */
  private async handleBrowserNavigation(): Promise<void> {
    if (this.suppressBrowserNavigation) {
      this.suppressBrowserNavigation = false;
      const committed = this.current?.fullPath ?? this.committedBrowserPath;
      // Our own rollback landing back on the committed entry: not a new
      // navigation, and guards must not run again for it. If it landed
      // anywhere else (the stack changed under us), process it normally.
      if (committed !== undefined && this.readBrowserPath() === committed) return;
    }
    this.pendingBrowserRestore = true;
    const targetIndex = this.readHistoryIndex();
    const delta = targetIndex !== undefined && this.browserHistoryIndex !== undefined
      ? targetIndex - this.browserHistoryIndex
      : undefined;
    this.pendingBrowserDelta = delta === 0 ? undefined : delta;
    try {
      await this.resolveInternal(this.readBrowserPath(), false, 0, undefined, true);
    } catch (error) {
      errorHandler(error, 'router:browser-navigation');
    }
  }

  back(): void {
    if (this.options.mode === 'memory') { this.traverseMemory(-1); return; }
    if (typeof window !== 'undefined') window.history.back();
  }

  forward(): void {
    if (this.options.mode === 'memory') { this.traverseMemory(1); return; }
    if (typeof window !== 'undefined') window.history.forward();
  }

  private traverseMemory(delta: number): void {
    const targetIndex = this.memoryIndex + delta;
    if (targetIndex < 0 || targetIndex >= this.memoryStack.length) return;
    // The index only moves when the traversal commits (see commitMemory),
    // so a guard-cancelled or failed back()/forward() can be retried.
    // Failures are reported, not left as unhandled rejections.
    void this.resolveInternal(this.memoryStack[targetIndex], false, 0, targetIndex)
      .catch(error => { errorHandler(error, 'router:memory-navigation'); });
  }

  /**
   * Record a committed navigation in the memory stack. A push truncates
   * forward entries (like pushState); a non-push commit seeds or replaces
   * the current entry; a traversal moves the index to its target.
   */
  private commitMemory(location: RouteLocation, push: boolean, memoryTargetIndex?: number): void {
    if (this.options.mode !== 'memory') return;
    if (memoryTargetIndex !== undefined) {
      this.memoryIndex = memoryTargetIndex;
      this.memoryStack[memoryTargetIndex] = location.fullPath;
      return;
    }
    if (push) {
      this.memoryStack.length = this.memoryIndex + 1;
      this.memoryStack.push(location.fullPath);
      this.memoryIndex += 1;
      return;
    }
    if (this.memoryIndex < 0) {
      this.memoryStack = [location.fullPath];
      this.memoryIndex = 0;
    } else {
      this.memoryStack[this.memoryIndex] = location.fullPath;
    }
  }

  resolve(input: string, push = false, redirectDepth = 0): Promise<MatchedRoute | null> {
    return this.resolveInternal(input, push, redirectDepth);
  }

  private async resolveInternal(
    input: string,
    push = false,
    redirectDepth = 0,
    memoryTargetIndex?: number,
    browserInitiated = false,
  ): Promise<MatchedRoute | null> {
    const navigationToken = ++this.navigationToken;
    this.activeNavigation?.abort();
    const controller = new AbortController();
    this.activeNavigation = controller;
    try {
      const result = await this.resolveInternalInner(
        input, push, redirectDepth, memoryTargetIndex, browserInitiated, navigationToken, controller,
      );
      // A null result that did not commit (guard cancel) — or a superseding
      // navigation that itself did not commit — must not leave the browser
      // URL pointing at a route the router never committed. Commits clear
      // the obligation in commit(); superseded navigations defer to the
      // newer navigation, which restores or commits in its turn.
      if (result === null) this.restoreCommittedUrlIfNeeded(navigationToken);
      return result;
    } catch (error) {
      this.restoreCommittedUrlIfNeeded(navigationToken);
      throw error;
    }
  }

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
  private restoreCommittedUrlIfNeeded(navigationToken: number): void {
    if (!this.pendingBrowserRestore) return;
    if (navigationToken !== this.navigationToken) return;
    this.pendingBrowserRestore = false;
    const delta = this.pendingBrowserDelta;
    this.pendingBrowserDelta = undefined;
    if (typeof window === 'undefined' || this.options.mode === 'memory') return;
    const target = this.current?.fullPath ?? this.committedBrowserPath;
    if (!target) return;
    if (delta) {
      this.suppressBrowserNavigation = true;
      try {
        window.history.go(-delta);
        return;
      } catch {
        this.suppressBrowserNavigation = false;
        // Fall through to the in-place restore below.
      }
    }
    if (this.readBrowserPath() === target) return;
    const applied = this.applyBase(target);
    try {
      window.history.replaceState(
        this.historyStateWithIndex(this.browserHistoryIndex ?? this.readHistoryIndex() ?? 0, true),
        '',
        this.options.mode === 'hash' ? `#${applied}` : applied,
      );
    } catch {
      // A URL the browser refuses to replace must not mask the original
      // navigation outcome.
    }
  }

  /** Router position tag of the current history entry, if it has one. */
  private readHistoryIndex(): number | undefined {
    if (typeof window === 'undefined') return undefined;
    const state = window.history.state as { __onekitRouterIndex?: unknown } | null;
    const index = state?.__onekitRouterIndex;
    return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : undefined;
  }

  private historyStateWithIndex(index: number, preserveExisting = false): Record<string, unknown> {
    const existing = preserveExisting && typeof window !== 'undefined'
      ? window.history.state as unknown
      : null;
    const base = existing && typeof existing === 'object' && !Array.isArray(existing)
      ? existing as Record<string, unknown>
      : {};
    return { ...base, __onekitRouterIndex: index };
  }

  private async resolveInternalInner(
    input: string,
    push: boolean,
    redirectDepth: number,
    memoryTargetIndex: number | undefined,
    browserInitiated: boolean,
    navigationToken: number,
    controller: AbortController,
  ): Promise<MatchedRoute | null> {
    const isCurrentNavigation = () => navigationToken === this.navigationToken && !controller.signal.aborted;
    const requested = parseLocation(this.removeBase(input));
    const matched = this.match(requested);
    const to = matched?.location ?? requested;
    const from = this.current;
    const route = matched?.route ?? this.options.notFound;
    emitDevToolsEvent({ type: 'router:navigation', phase: 'start', to: to.fullPath, from: from?.fullPath ?? null });
    const baseContext: RouteContext = { to, from, signal: controller.signal, context: this.options.context as AppContext };
    const guardResult = await this.runGuard(this.options.beforeEach, baseContext);
    if (!isCurrentNavigation()) return null;
    if (guardResult === false) return null;
    const globalRedirect = redirectTarget(guardResult);
    if (globalRedirect && globalRedirect !== to.fullPath) {
      return this.followRedirect(globalRedirect, redirectDepth, push, memoryTargetIndex, browserInitiated);
    }
    if (!route) {
      this.commit(to, push);
      this.commitMemory(to, push, memoryTargetIndex);
      this.current = to;
      this.currentMatch = null;
      this.notify(to, from, null);
      this.runAfterEach(to, from, null, []);
      return null;
    }
    const records = this.recordsFor(matched, route, to);
    const context: RouteContext = { ...baseContext, matched: records };
    for (const record of records) {
      const routeGuard = await this.runGuard(record.route.beforeEnter, { ...context, to: record.location });
      if (!isCurrentNavigation()) return null;
      if (routeGuard === false) return null;
      const routeRedirect = redirectTarget(routeGuard);
      if (routeRedirect && routeRedirect !== to.fullPath) {
        return this.followRedirect(routeRedirect, redirectDepth, push, memoryTargetIndex, browserInitiated);
      }
    }
    for (const record of records) {
      await this.ensureLazyComponent(record.route);
      if (!isCurrentNavigation()) return null;
    }
    const result: MatchedRoute = matched ?? { route, location: to };
    result.matched = records;
    result.components = records.map(record => record.route.component ?? record.route.layout).filter(component => component !== undefined);
    const data: unknown[] = [];
    const hydratedData = this.consumeHydratedData(to, records);
    try {
      if (hydratedData) {
        data.push(...hydratedData);
      } else {
        // One loading-boundary run for the whole parent-to-leaf sequence:
        // wrapping each loader separately dropped `pending` (and exposed
        // the parent result as ready) between nested loaders. The run
        // resolves to the last loaded value, as the per-loader runs did.
        let stale = false;
        const runLoaders = async (): Promise<unknown> => {
          let lastLoaded: unknown;
          for (const record of records) {
            if (!record.route.loader) { data.push(undefined); continue; }
            const loaded = await this.loadRoute(record, context, 'route-loader');
            data.push(loaded);
            lastLoaded = loaded;
            if (!isCurrentNavigation()) { stale = true; break; }
          }
          return lastLoaded;
        };
        if (this.options.loadingBoundary && records.some(record => record.route.loader)) {
          await this.options.loadingBoundary.run(runLoaders);
        } else {
          await runLoaders();
        }
        if (stale || !isCurrentNavigation()) return null;
      }
    } catch (error) {
      if (controller.signal.aborted && !isCurrentNavigation()) return null;
      emitDevToolsEvent({ type: 'router:navigation', phase: 'error', to: to.fullPath, from: from?.fullPath ?? null, route: route.path, error });
      throw error;
    }
    result.dataByRoute = data;
    result.data = data[data.length - 1];
    if (!isCurrentNavigation()) return null;
    this.commit(to, push);
    this.commitMemory(to, push, memoryTargetIndex);
    this.current = to;
    this.currentMatch = result;
    // Post-commit steps are isolated like listeners already were: the
    // navigation has committed (history + current state), so a throwing
    // head/handler/scroll/afterEach callback must not reject the caller,
    // skip subscriber notification, or leave the view on the old route.
    // Failures are reported, and the remaining steps still run.
    try {
      this.updateHead(records);
    } catch (error) {
      console.error('OneKit router head update failed after navigation committed:', error);
    }
    if (route.handler) {
      try {
        await route.handler({ ...context, to });
      } catch (error) {
        console.error('OneKit router handler failed after navigation committed:', error);
      }
    }
    if (!isCurrentNavigation()) return null;
    try {
      await this.options.scrollBehavior?.(to, from);
    } catch (error) {
      console.error('OneKit router scrollBehavior failed after navigation committed:', error);
    }
    if (!isCurrentNavigation()) return null;
    this.notify(to, from, result);
    this.runAfterEach(context.to, context.from, result, records);
    emitDevToolsEvent({ type: 'router:navigation', phase: 'success', to: to.fullPath, from: from?.fullPath ?? null, route: route.path });
    return result;
  }

  private match(location: RouteLocation): MatchedRoute | null {
    type SearchResult = { route: Route; location: RouteLocation; matched: RouteMatch[] };
    const search = (routes: readonly Route[], parentPath = '', parentMatches: RouteMatch[] = []): SearchResult | null => {
      for (const route of routes) {
        const fullPattern = parentPath
          ? `${parentPath.replace(/\/$/, '')}/${route.path.replace(/^\//, '')}`
          : route.path;
        const routeWithFullPath = { ...route, path: fullPattern };
        const exactParams = matchRoute(routeWithFullPath, location);
        const prefixParams = route.children ? matchRoutePrefix(routeWithFullPath, location) : null;
        if (prefixParams && route.children) {
          const parentLocation = { ...location, params: { ...prefixParams } };
          const childMatch = search(route.children, normalizePatternPath(fullPattern), [
            ...parentMatches,
            { route, location: parentLocation },
          ]);
          if (childMatch) {
            const params = { ...prefixParams, ...childMatch.location.params };
            const mergedLocation = { ...childMatch.location, params };
            return {
              route: childMatch.route,
              location: mergedLocation,
              matched: childMatch.matched.map(match => ({ ...match, location: { ...match.location, params } })),
            };
          }
        }
        if (!exactParams) continue;
        const matchedLocation = { ...location, params: exactParams };
        return {
          route,
          location: matchedLocation,
          matched: [...parentMatches, { route, location: matchedLocation }],
        };
      }
      return null;
    };
    const result = search(this.routes);
    if (!result) return null;
    return { route: result.route, location: result.location, matched: result.matched };
  }

  private recordsFor(matched: MatchedRoute | null, route: Route, location: RouteLocation): RouteMatch[] {
    return matched?.matched ? [...matched.matched] : [{ route, location }];
  }

  private consumeHydratedData(location: RouteLocation, records: readonly RouteMatch[]): readonly unknown[] | undefined {
    const snapshot = this.hydratedRouteData;
    if (!snapshot) return undefined;
    // One-shot: a snapshot is only for the next navigation. If it does not
    // match, drop it instead of applying stale data to a later visit.
    this.hydratedRouteData = undefined;
    if (snapshot.fullPath !== location.fullPath || snapshot.routes.length !== records.length) return undefined;
    if (snapshot.routes.some((entry, index) => entry.path !== records[index]?.route.path)) return undefined;
    this.hydratedRouteData = undefined;
    return snapshot.routes.map(entry => entry.data);
  }

  private runAfterEach(
    to: RouteLocation,
    from: RouteLocation | null,
    matched: MatchedRoute | null,
    routeMatches: readonly RouteMatch[],
  ): void {
    try {
      this.options.afterEach?.({
        to,
        from,
        context: this.options.context as AppContext,
        matched,
        routeMatches,
      });
    } catch (error) {
      console.error('OneKit router afterEach failed after navigation committed:', error);
    }
  }

  private async loadRoute(
    record: RouteMatch,
    context: RouteContext,
    boundaryContext: string,
    useErrorBoundary = true,
  ): Promise<unknown> {
    const load = async (): Promise<unknown> => {
      const runLoader = () => record.route.loader!({ ...context, to: record.location });
      return this.options.queryClient && record.route.queryKey !== undefined
        ? await this.options.queryClient.fetch(this.resolveQueryKey(record.route.queryKey, { ...context, to: record.location }), runLoader, record.route.queryOptions)
        : await runLoader();
    };
    // The loading boundary is driven once per navigation by the caller;
    // the error boundary stays per-record so one loader's fallback does
    // not discard its siblings' data. Prefetch opts out of both.
    return useErrorBoundary && this.options.errorBoundary
      ? await this.options.errorBoundary.renderAsync(load, boundaryContext)
      : await load();
  }

  private resolveQueryKey(key: RouteQueryKey, context: RouteContext): QueryKey {
    return typeof key === 'function' ? key(context) : key;
  }

  private async runGuard(guard: RouteGuard | undefined, context: RouteContext): Promise<NavigationResult> {
    return guard ? guard(context) : undefined;
  }

  private async ensureLazyComponent(route: Route): Promise<void> {
    if (!route.lazy || route.component !== undefined) return;
    let pending = this.lazyPromises.get(route);
    if (!pending) {
      pending = (async () => {
        const loaded = await route!.lazy!();
        route.component = loaded && typeof loaded === 'object' && 'default' in loaded
          ? (loaded as { default: unknown }).default
          : loaded;
      })().finally(() => { this.lazyPromises.delete(route); });
      this.lazyPromises.set(route, pending);
    }
    await pending;
  }

  private followRedirect(
    target: string,
    redirectDepth: number,
    push: boolean,
    memoryTargetIndex?: number,
    browserInitiated = false,
  ): Promise<MatchedRoute | null> {
    if (redirectDepth >= 10) {
      throw new Error(`OneKit router: redirect loop detected (more than 10 guard redirects, last target ${target})`);
    }
    // Thread the original navigation's history intent: a redirect reached
    // from start()/popstate must replace the current entry, not push a new
    // one (pushing traps Back on the redirecting URL). Only a programmatic
    // navigate() redirect pushes.
    return this.resolveInternal(target, push, redirectDepth + 1, memoryTargetIndex, browserInitiated);
  }

  private updateHead(records: readonly RouteMatch[]): void {
    if (!this.options.head) return;
    const metadata: HeadMetadata = {};
    for (const record of records) {
      const next = record.route.head;
      if (!next) continue;
      const previousOpenGraph = metadata.openGraph;
      const previousTwitter = metadata.twitter;
      Object.assign(metadata, next);
      if (next.openGraph) metadata.openGraph = { ...previousOpenGraph, ...next.openGraph };
      if (next.twitter) metadata.twitter = { ...previousTwitter, ...next.twitter };
    }
    this.options.head.set(metadata);
  }

  private notify(to: RouteLocation, from: RouteLocation | null, matched: MatchedRoute | null): void {
    // Isolate listeners: one throwing subscriber must not block the rest or
    // leave the committed navigation half-notified.
    this.listeners.forEach(listener => {
      try { listener(to, from); } catch (error) { console.error('OneKit router listener failed:', error); }
    });
    this.matchedListeners.forEach(listener => {
      try { listener(matched, from); } catch (error) { console.error('OneKit router matched listener failed:', error); }
    });
  }

  private applyBase(path: string): string {
    const rawBase = this.options.base?.trim() ?? '';
    const base = rawBase ? normalizePath(rawBase) : '';
    if (base === '/' || path === base || path.startsWith(`${base}/`)) return path;
    return `${base}/${path.replace(/^\//, '')}`;
  }

  private removeBase(path: string): string {
    const rawBase = this.options.base?.trim() ?? '';
    const base = rawBase ? normalizePath(rawBase) : '';
    if (!base || base === '/' ) return path;
    if (path === base) return '/';
    if (path.startsWith(`${base}?`) || path.startsWith(`${base}#`)) return `/${path.slice(base.length)}`;
    if (path.startsWith(`${base}/`)) return path.slice(base.length) || '/';
    return path;
  }

  private readBrowserPath(): string {
    if (typeof window === 'undefined') return this.options.initialPath ?? '/';
    if (this.options.mode === 'hash') return this.removeBase(window.location.hash.slice(1) || '/');
    return this.removeBase(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  }

  /**
   * Sync the browser URL with a committed navigation. Push navigations
   * pushState; non-push commits (start, popstate/hashchange, redirects from
   * either) replaceState when the URL differs — e.g. a guard redirect from
   * the initial URL — so committed state and URL never desync and Back is
   * not trapped on a redirecting entry.
   */
  private commit(location: RouteLocation, push = false): void {
    this.pendingBrowserRestore = false;
    this.pendingBrowserDelta = undefined;
    this.committedBrowserPath = location.fullPath;
    if (typeof window === 'undefined' || this.options.mode === 'memory') return;
    const target = this.applyBase(location.fullPath);
    const url = this.options.mode === 'hash' ? `#${target}` : target;
    if (push) {
      // The new entry sits one past wherever the browser currently is
      // (pushState truncates forward entries), which may differ from the
      // committed index when a traversal was still pending.
      const index = (this.readHistoryIndex() ?? this.browserHistoryIndex ?? -1) + 1;
      this.browserHistoryIndex = index;
      window.history.pushState(this.historyStateWithIndex(index), '', url);
      return;
    }
    const index = this.readHistoryIndex() ?? this.browserHistoryIndex ?? 0;
    this.browserHistoryIndex = index;
    if (this.readBrowserPath() !== location.fullPath) {
      window.history.replaceState(this.historyStateWithIndex(index), '', url);
    } else if (this.readHistoryIndex() !== index) {
      // Tag the entry in place (initial entry, or one created outside the
      // router) so a later traversal from it has a known delta. Existing
      // application state on the entry is preserved.
      window.history.replaceState(this.historyStateWithIndex(index, true), '', url);
    }
  }
}

/**
 * Bind committed router matches to an application-owned view renderer.
 *
 * The router remains data-resolution-first: callers choose how a MatchedRoute
 * becomes a VNode or text, while this helper owns subscription, patching, and
 * cleanup of the target subtree.
 */
export function createRouterView(router: Router, options: RouterViewOptions): RouterViewController {
  let previous: VNode | string | undefined;
  const renderMatch = (matched: MatchedRoute | null): void => {
    const next = matched ? options.render(matched) ?? '' : '';
    if (previous === undefined) {
      options.target.textContent = '';
      patch(options.target, next);
    } else {
      patch(options.target, next, previous);
    }
    previous = next;
  };
  const unsubscribe = router.subscribeMatched(matched => renderMatch(matched));
  const current = router.getCurrentRoute();
  if (current) renderMatch(current);

  return {
    dispose(): void {
      unsubscribe();
      if (previous !== undefined) {
        patch(options.target, '', previous);
        options.target.textContent = '';
        previous = undefined;
      }
    },
  };
}

export function createRouter<AppContext = unknown>(routes: readonly Route[] = [], options: RouterOptions<AppContext> = {}): Router<AppContext> {
  return new Router<AppContext>(routes, options);
}

export const router = new Router();
