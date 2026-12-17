interface StorageOptions {
    prefix?: string;
    serialize?: (value: any) => string;
    deserialize?: (value: string) => any;
    ttl?: number;
    /**
     * Older prefixes this instance used to write under. Reads fall back to
     * them (and migrate the entry to the current prefix) so changing a
     * prefix does not lose existing user data.
     */
    legacyPrefixes?: string[];
    /**
     * Prefixes that live under a legacy prefix but belong to a different
     * namespace and must never be read, listed, or cleared by this instance
     * (e.g. the cache namespace `onekit_cache_` under legacy `onekit_`).
     */
    legacyExcludePrefixes?: string[];
}
declare class Storage {
    private storage;
    private options;
    constructor(storage: globalThis.Storage, options?: StorageOptions);
    private getKey;
    /** Full legacy keys for `key`, excluding other namespaces' keys. */
    private getLegacyKeys;
    private isExpired;
    private parseEnvelope;
    /**
     * Classify a raw backing-store key. Returns the clean (unprefixed) key
     * if this instance owns it, otherwise null. With an empty prefix there
     * is no namespace to match, so ownership is decided by the stored
     * envelope shape instead of claiming every foreign key in the store.
     */
    private ownedCleanKey;
    private allRawKeys;
    set<T>(key: string, value: T): boolean;
    get(key: string, defaultValue?: any): any;
    remove(key: string): boolean;
    clear(): boolean;
    has(key: string): boolean;
    keys(): string[];
    size(): number;
}
export declare const localStorage: Storage;
/**
 * Session storage previously shared the `onekit_` prefix with the cache
 * namespace `onekit_cache_`, so `sessionStorage.clear()`/`keys()` also
 * matched (and deleted) every cache entry. It now writes under
 * `onekit_session_`; existing `onekit_*` entries are still read via the
 * legacy fallback and migrated on first access, except `onekit_cache_*`
 * entries, which belong to the cache. (A legacy session key literally
 * named `cache_*` is indistinguishable from a cache entry and is treated
 * as cache data.)
 */
export declare const sessionStorage: Storage;
export declare function createStorage(storage: globalThis.Storage, options?: StorageOptions): Storage;
export declare const cache: Storage;
export {};
