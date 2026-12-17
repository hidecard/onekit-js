import { VNode } from './vdom.cjs';
export interface SSRContext {
    head?: string[];
    body?: string[];
    styles?: string[];
    scripts?: string[];
    meta?: Record<string, string>;
}
export interface RenderResult {
    html: string;
    context: SSRContext;
}
type AsyncVNode = VNode | string | PromiseLike<VNode | string> | StreamingBoundary;
export interface StreamingBoundaryOptions {
    id?: string;
}
/** A progressive SSR boundary that sends fallback markup first and resolved markup later. */
export interface StreamingBoundary {
    readonly __onekitStreamingBoundary: true;
    readonly id: string;
    readonly fallback: VNode | string;
    readonly content: AsyncVNode;
}
export declare function createStreamingBoundary(content: AsyncVNode, fallback: VNode | string, options?: StreamingBoundaryOptions): StreamingBoundary;
export declare function renderToString(vnode: VNode | string, context?: SSRContext): RenderResult;
export interface HydrationMismatch {
    path: string;
    kind: 'tag' | 'text' | 'missing' | 'unexpected' | 'attribute';
    expected: string;
    actual: string;
    /** Key of the VNode that produced this mismatch, when it was keyed. */
    key?: string | number;
}
export interface HydrationOptions {
    /** Receive each mismatch as soon as the hydration walk completes. */
    onMismatch?: (mismatch: HydrationMismatch) => void;
    /** Throw after collecting mismatches instead of continuing silently. */
    throwOnMismatch?: boolean;
    /**
     * Also report server attributes the client VNode does not declare.
     * Off by default because server markup commonly carries mount ids and
     * framework attributes the VNode does not own.
     */
    reportUnexpectedAttributes?: boolean;
    /** Cap collected mismatches (events/refs still attach); see `truncated`. */
    maxMismatches?: number;
}
export declare class HydrationMismatchError extends Error {
    readonly mismatches: readonly HydrationMismatch[];
    constructor(mismatches: readonly HydrationMismatch[]);
}
export interface HydrationResult {
    mismatches: HydrationMismatch[];
    hasMismatch: boolean;
    firstMismatch?: HydrationMismatch;
    /** True when `maxMismatches` capped the collected diagnostics. */
    truncated: boolean;
    dispose: () => void;
}
export declare function hydrate(rootElement: Element, vnode: VNode, options?: HydrationOptions): HydrationResult;
export type StreamingBoundaryTask = () => Promise<void>;
/** Allows an adapter to control when deferred boundary payloads are rendered. */
export type StreamingBoundaryScheduler = (task: StreamingBoundaryTask, boundary: StreamingBoundary) => Promise<void> | void;
export interface StreamingPayloadOptions {
    /** Secure, application-owned route-data envelope emitted as inert JSON script data. */
    routeDataPayload?: string;
    /** Experimental bounded Flight-like records emitted as inert newline-delimited script data. */
    rscPayload?: string;
    routeDataId?: string;
    rscPayloadId?: string;
}
export interface StreamingRenderOptions extends StreamingPayloadOptions {
    signal?: AbortSignal;
    /** Receive the original rendering error before the stream is aborted. */
    onError?: (error: unknown) => void;
    /** Schedule deferred boundary work; defaults to immediate FIFO scheduling. */
    scheduleBoundary?: StreamingBoundaryScheduler;
    /** Maximum number of deferred boundary tasks allowed to run concurrently. */
    maxConcurrentBoundaries?: number;
}
export declare class StreamingRenderer {
    private context;
    constructor(context?: SSRContext);
    renderToStream(vnode: AsyncVNode, options?: StreamingRenderOptions): Promise<ReadableStream<string>>;
    private renderAsync;
    private collectAsync;
    private renderVNodeAsync;
    /** Stream a full document: merged head, then progressively streamed body. */
    private renderHtmlAsync;
    getContext(): SSRContext;
}
/**
 * Apply a resolved boundary payload emitted by `StreamingRenderer` to a
 * hydrated shell. Returns false when no matching placeholder exists (the
 * caller keeps ownership of `html`); a successful resume also retries any
 * chunk payloads retained for this root.
 */
export declare function resumeStreamingBoundary(root: ParentNode, boundaryId: string, html: string): boolean;
/** Parse one streamed boundary chunk and continue the matching client shell. */
export interface StreamingPayloadSnapshot {
    routeDataPayload: string | null;
    rscPayload: string | null;
}
/** Extract inert payload script data from a streamed document without executing it. */
export declare function readStreamingPayloads(root: ParentNode, options?: Pick<StreamingPayloadOptions, 'routeDataId' | 'rscPayloadId'>): StreamingPayloadSnapshot;
/**
 * Parse a streamed boundary chunk and continue the matching client shell.
 * A chunk may carry several boundary templates (coalesced in transit); each
 * is applied in order. A payload whose placeholder is not in the DOM yet —
 * typically a nested boundary that settled before its outer boundary — is
 * retained for this root and retried after the next successful resume
 * instead of being lost. Returns true when at least one payload from this
 * chunk was applied during the call, false when the chunk carried no
 * payload or every payload had to be retained.
 */
export declare function resumeStreamingBoundaryChunk(root: ParentNode, chunk: string): boolean;
export declare function createSSRContext(): SSRContext;
/** Append trusted, developer-authored markup to the document head. */
export declare function addToHead(context: SSRContext, content: string): void;
/** Append trusted, developer-authored markup to the end of the document body. */
export declare function addToBody(context: SSRContext, content: string): void;
/** Add CSS rendered in a head `<style>` element; closing-tag breakouts are neutralized. */
export declare function addStyle(context: SSRContext, css: string): void;
export declare function addScript(context: SSRContext, src?: string, content?: string): void;
export declare function setMeta(context: SSRContext, name: string, content: string): void;
export declare function preloadModule(href: string): string;
export declare function preloadStyle(href: string): string;
export declare function preloadScript(href: string): string;
export declare function renderTitle(title: string): string;
export declare function renderMeta(name: string, content: string): string;
export declare function renderOpenGraph(property: string, content: string): string;
export declare function isServer(): boolean;
export declare function isClient(): boolean;
/**
 * Cache the value `renderFn` produces under `key` for `ttl` milliseconds.
 * The declared return type is the contract: a hit returns the same `T`
 * (VNode or string) the first call returned, never a different shape such
 * as rendered HTML, so callers can treat both paths identically — e.g.
 * pass the result to `renderToString` or embed it in a tree. The cached
 * value is shared between hits, so treat it as immutable.
 */
export declare function withCache<T extends VNode | string>(key: string, renderFn: () => T, ttl?: number): T;
export {};
