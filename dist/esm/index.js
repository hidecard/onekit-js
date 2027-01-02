export { OneKit, ok } from './core/index.js';
export { DependencyInjector, di } from './core/di.js';
export { pluginManager } from './core/plugin.js';
export { activate, bindHydratedComponent, create, defineComponent, destroy, getInstance, hotUpdateComponent, mount, normalizeSlots, onDestroyed, onMounted, onPropsChanged, onUpdated, register, renderStatefulComponentToString, resolveSlot, setupComponent, unbindHydratedComponent, unmount, updateComponentProps } from './modules/component.js';
export { autorun, batch, bind, computed, effect, nextTick, reactive, snapshot, stop, watch } from './modules/reactive.js';
export { createApp, derive, state, watchEffect } from './modules/ergonomics.js';
export { createElement, patch, render, patch as vdomPatch } from './modules/vdom.js';
export { animations } from './modules/animation.js';
export { API, patch as apiPatch, del, get, post, put, request } from './modules/api.js';
export { Router, createRouteManifest, createRouter, createRouterView, router } from './modules/router.js';
export { composeFileRouteInfrastructure, composeRouteLayouts, composeRouteMiddleware, createFileRouteAssociations, createFileRouteManifest, createFileRoutes, defineLayoutRoute, defineRoute, filePathToRoutePath, findFileRouteConflicts, routeHref } from './modules/file-routes.js';
export { cache, createStorage, localStorage, sessionStorage } from './modules/storage.js';
export { debounce, deepClone, generateId, throttle } from './modules/utils.js';
export { announce, createLandmarks, createSkipLink, makeFocusable, makeUnfocusable, manageTabOrder, setAriaAttributes, skipToContent, trapFocus, validateAccessibility } from './modules/a11y.js';
export { addStorePlugin, createStore, createStoreRegistry, defineStore, getAllStores, removeStore, useStore } from './modules/store.js';
export { QueryClient, createIndexedDBQueryStorage, createQueryBroadcastSync, createQueryClient } from './modules/query.js';
export { createForm } from './modules/forms.js';
export { HydrationMismatchError, StreamingRenderer, addScript, addStyle, addToBody, addToHead, createSSRContext, createStreamingBoundary, hydrate, isClient, isServer, preloadModule, preloadScript, preloadStyle, readStreamingPayloads, renderMeta, renderOpenGraph, renderTitle, renderToString, resumeStreamingBoundary, resumeStreamingBoundaryChunk, setMeta, withCache } from './modules/ssr.js';
export { RouteDataTransportError, applyRouteDataPayload, createHmacSha256Signer, createRouteDataPayload, parseRouteDataPayload } from './modules/ssr-data.js';
export { createPrerenderFileMap, prerenderFilePath, prerenderRoutes, prerenderRoutesToFiles } from './modules/prerender.js';
export { ISRLockUnavailableError, ISRRenderer, createISRRenderer, createMemoryISRCache, createSerializedISRCache } from './modules/isr.js';
export { applyResponseHeaders, cacheControlHeader, createISRObservabilityCollector, createISRResponseHeaders, createStreamedRouteResponse, generateSitemapIndexXml, generateSitemapXml, rewriteAssetManifest, signWebhookPayload, verifyWebhookSignature } from './modules/deployment.js';
export { ONEKIT_RSC_PROTOCOL_VERSION, createRSCClientReference, createRSCFlightRecord, createRSCFlightStream, decodeRSCFlight, encodeRSCFlight, resolveRSCFlight } from './modules/rsc.js';
export { ServerError, createApi, createMemoryRateLimitStore, createNodeHandler, createServerApp, createServerError, defineController, defineHandler, defineMiddleware, defineModule, jsonResponse, securityMiddleware, serverErrorResponse, serverMiddleware, textResponse, validateBody } from './modules/server.js';
export { EdgeRuntimeError, assertEdgeRuntime, createEdgeHandler, createEdgeRequestContext, detectEdgeRuntime } from './modules/edge.js';
export { createMemoryServerDataCache, createServerData } from './modules/server-data.js';
export { createSQLiteAdapter } from './modules/sqlite.js';
export { createPostgreSQLAdapter } from './modules/postgres.js';
export { createMySQLAdapter } from './modules/mysql.js';
export { createMongoDBAdapter } from './modules/mongodb.js';
export { createRedisRateLimitStore } from './modules/redis-rate-limit.js';
export { assertClient, assertServer, clientOnly, getRuntimeEnvironment, isClientRuntime, isServerRuntime, serverOnly } from './modules/environment.js';
export { applyHead, createHeadManager, renderHead } from './modules/head.js';
export { compileTemplate, hasDirective, initTemplateEngine, registerDirective, unregisterDirective } from './modules/template.js';
export { cleanup, fireEvent, flush, renderTest, waitFor } from './testing.js';
export { compileOkjs, parseOkjs } from './okjs.js';
export { OneKitWebComponent, registerWebComponent } from './modules/web-components.js';
export { Fragment, component, createJSXElement, h, jsx, jsxDEV, okjs } from './modules/jsx.js';
export { default as jsxRuntime, jsxDEV as jsxRuntimeDEV, jsxs } from './jsx-runtime.js';
export { DEVTOOLS_MAX_HISTORY_SIZE, DEVTOOLS_SNAPSHOT_DEFAULTS, clearDevToolsDependencies, clearDevToolsProfiler, devToolsSnapshot, disposeDevToolsResource, emitDevToolsEvent, enableDevTools, getDependencyGraph, getDevToolsEffectId, getDevToolsProfilerSummary, getDevToolsScopeId, getDevToolsTargetId, getResourceGraph, isDevToolsEnabled, measureDevTools, onDevToolsEvent, recordDevToolsDependency, recordDevToolsError, registerDevToolsInspector, registerDevToolsResource } from './core/devtools.js';
export { createErrorBoundary, createErrorReport, createLoadingBoundary, errorHandler, safeMethod, setErrorReporter } from './core/error-handler.js';
export { deepCloneSafe, generateCSPHeader, getSecurityConfig, isSafeURL, sanitizeHTML, sanitizeInput, sanitizeStyleValue, sanitizeURL, updateSecurityConfig, validateJSON, validateSelector, validateStorageKey } from './core/security.js';
export { disableScopeLeakWarnings, effectScope, enableScopeLeakWarnings, getActiveScopeDiagnostics, getCurrentScope, onScopeDispose, registerDisposable, withScope } from './core/scope.js';

// OneKit - Modern JavaScript Framework
// Main entry point with tree-shaking friendly exports
// Core systems
// Version info
const VERSION = '3.2.2';

export { VERSION };
//# sourceMappingURL=index.js.map
