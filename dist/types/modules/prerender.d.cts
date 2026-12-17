import { type RenderResult, type SSRContext } from './ssr.cjs';
import type { VNode } from './vdom.cjs';
import type { FileRouteManifest } from './file-routes.cjs';
export type PrerenderValue = VNode | string | RenderResult;
export type PrerenderPaths = readonly string[] | (() => readonly string[] | Promise<readonly string[]>);
export interface PrerenderRenderContext {
    path: string;
    signal: AbortSignal;
    manifest?: FileRouteManifest;
}
export interface PrerenderedPage {
    path: string;
    html: string;
    context: SSRContext;
}
export interface PrerenderOptions {
    /** Concrete URL paths selected by the application or build integration. */
    paths: PrerenderPaths;
    /** Application-owned route-to-view renderer. */
    render: (context: PrerenderRenderContext) => PrerenderValue | Promise<PrerenderValue>;
    /** Optional route manifest passed through to the renderer. */
    manifest?: FileRouteManifest;
    /** Optional callback for writing, uploading, or indexing each completed page. */
    onPage?: (page: PrerenderedPage) => void | Promise<void>;
    /** Abort the current and all remaining pages. */
    signal?: AbortSignal;
}
/**
 * Render a finite, application-selected set of concrete paths in deterministic order.
 * The utility is sequential by design so applications control request/cache isolation.
 */
export declare function prerenderRoutes(options: PrerenderOptions): Promise<readonly PrerenderedPage[]>;
/** Map a concrete route path to its conventional static HTML file path. */
export declare function prerenderFilePath(path: string): string;
/**
 * Build an app-owned file map (relative file path -> HTML) from prerendered
 * pages. OneKit never writes files; the application decides where the map
 * goes (disk, object storage, deployment upload). Duplicate output files
 * throw instead of silently overwriting.
 */
export declare function createPrerenderFileMap(pages: readonly PrerenderedPage[]): ReadonlyMap<string, string>;
/** Convenience: prerenderRoutes + createPrerenderFileMap in one call. */
export declare function prerenderRoutesToFiles(options: PrerenderOptions): Promise<{
    pages: readonly PrerenderedPage[];
    files: ReadonlyMap<string, string>;
}>;
