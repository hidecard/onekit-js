import type { Route, RouteParams } from './router.cjs';
export type FileRouteModule = Route | {
    default?: unknown;
    route?: Omit<Route, 'path'> & {
        path?: string;
    };
};
export interface FileRouteOptions {
    /** Prefix removed before converting a module key into a route path. */
    root?: string;
    /** Keep route-module files whose names begin with an underscore. */
    includePrivate?: boolean;
}
export type FileRouteKind = 'route' | 'layout' | 'middleware';
export interface FileRouteManifestEntry {
    path: string;
    file: string;
    kind: FileRouteKind;
    parentPath?: string;
    dynamic?: boolean;
    catchAll?: boolean;
    optional?: boolean;
}
export interface FileRouteManifest {
    version: 1;
    root: string;
    routes: readonly FileRouteManifestEntry[];
    layouts: readonly FileRouteManifestEntry[];
    middleware: readonly FileRouteManifestEntry[];
}
export interface FileRouteConflict {
    path: string;
    files: readonly string[];
}
export interface FileRouteAssociation {
    path: string;
    layouts: readonly string[];
    middleware: readonly string[];
}
export interface FileRouteInfrastructureModule {
    default?: unknown;
    layout?: unknown;
    middleware?: unknown;
}
export interface FileRouteCompositionEntry {
    path: string;
    route: Route;
    layouts: readonly unknown[];
    middleware: readonly unknown[];
    association: FileRouteAssociation;
}
export interface FileRouteManifestOptions extends FileRouteOptions {
    /** Include layout and middleware convention files in the manifest. */
    includeInfrastructure?: boolean;
}
export type TypedRoute<Path extends string, Data = unknown, AppContext = unknown> = Omit<Route<RouteParamsFor<Path>, Data, AppContext>, 'path'> & {
    path: Path;
};
export type RouteDataFor<R extends Route> = R extends Route<RouteParams, infer Data, unknown> ? Data : unknown;
export type RouteContextFor<Path extends string, AppContext = unknown> = import('./router.cjs').RouteContext<RouteParamsFor<Path>, AppContext>;
export type FileRouteLoaderDataFor<Module> = Module extends {
    route?: {
        loader?: infer Loader;
    };
} ? Loader extends (...args: never[]) => infer Result ? Awaited<Result> : unknown : Module extends {
    loader?: infer Loader;
} ? Loader extends (...args: never[]) => infer Result ? Awaited<Result> : unknown : unknown;
export type FileRouteComponentPropsFor<Module> = Module extends {
    default?: infer Component;
} ? Component extends (props: infer Props) => unknown ? Props : unknown : unknown;
type LoaderDataForDefinition<Definition> = Definition extends {
    loader?: infer Loader;
} ? Loader extends (...args: never[]) => infer Result ? Awaited<Result> : unknown : unknown;
type SegmentParams<Segment extends string> = Segment extends `:${infer Param}` ? Param extends `${infer Name}?` ? {
    [Key in Name]?: string;
} : {
    [Key in Param]: string;
} : Segment extends '*?' ? {
    wildcard?: string;
} : Segment extends '*' ? {
    wildcard: string;
} : Record<never, never>;
export type ExtractRouteParams<Path extends string> = string extends Path ? Record<string, string> : Path extends `${infer Segment}/${infer Rest}` ? SegmentParams<Segment> & ExtractRouteParams<Rest> : SegmentParams<Path>;
export type RouteParamsFor<Path extends string> = ExtractRouteParams<Path>;
export type LayoutRoute<Path extends string, Children extends readonly Route[]> = TypedRoute<Path> & {
    layout: unknown;
    children: Children;
};
/**
 * Preserve a route literal so TypeScript can retain its path type in generated
 * route tables while keeping the runtime representation compatible with Route.
 */
export declare function defineRoute<const Path extends string, const Definition extends Omit<Route<RouteParamsFor<Path>, any, unknown>, 'path'>>(path: Path, route?: Definition): TypedRoute<Path, LoaderDataForDefinition<Definition>>;
/** Define a parent route whose component is composed around its child matches. */
export declare function defineLayoutRoute<const Path extends string, const Children extends readonly Route[], AppContext = unknown>(path: Path, layout: unknown, children: Children, route?: Omit<Route<RouteParamsFor<Path>, any, AppContext>, 'path' | 'layout' | 'children'>): LayoutRoute<Path, Children>;
/** Find page files that normalize to the same or an ambiguous URL pattern. */
export declare function findFileRouteConflicts(manifest: FileRouteManifest): readonly FileRouteConflict[];
/** Return explicit directory-scoped layout/middleware metadata without composing it. */
export declare function createFileRouteAssociations(manifest: FileRouteManifest): readonly FileRouteAssociation[];
/**
 * Resolve file-route infrastructure explicitly for application-owned composition.
 * This helper does not mutate routes or inject middleware into Router navigation.
 */
export declare function composeFileRouteInfrastructure(modules: Record<string, FileRouteModule | FileRouteInfrastructureModule | unknown>, options?: FileRouteManifestOptions): readonly FileRouteCompositionEntry[];
export declare function createFileRouteManifest(filePaths: readonly string[], options?: FileRouteManifestOptions): FileRouteManifest;
export declare function filePathToRoutePath(filePath: string, root?: string): string;
/**
 * Convert an import.meta.glob-style module map into ordinary OneKit routes.
 * The function is runtime-only and works in browser bundles because it does
 * not access fs; callers provide the module map generated by their bundler.
 */
export declare function createFileRoutes(modules: Record<string, FileRouteModule>, options?: FileRouteOptions): Route[];
/** Build a URL from a route pattern and named params. */
export declare function routeHref<const Path extends string>(path: Path): string;
export declare function routeHref<const Path extends string>(path: Path, params: RouteParamsFor<Path> & Record<string, string | number>): string;
/** Application-owned request middleware: call next() to continue the chain. */
export type RouteMiddleware<Context> = (context: Context, next: () => Promise<Response>) => Response | Promise<Response>;
/**
 * Compose middleware root-to-leaf (onion order) around a final handler.
 * Additive and framework-agnostic: OneKit does not inject this into Router
 * navigation; applications wire it into their server/edge handler. A
 * middleware that returns without calling next() short-circuits; calling
 * next() twice throws.
 */
export declare function composeRouteMiddleware<Context>(middleware: readonly RouteMiddleware<Context>[], handler: (context: Context) => Response | Promise<Response>): (context: Context) => Promise<Response>;
/** A layout wraps rendered children; layouts compose root-to-leaf. */
export type RouteLayout<Children> = (children: Children) => Children;
/** Wrap a page in layouts root-to-leaf: layouts[0] is the outermost. */
export declare function composeRouteLayouts<Children>(layouts: readonly RouteLayout<Children>[], page: Children): Children;
export {};
