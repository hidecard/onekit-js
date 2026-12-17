// Storage Utilities Module
import { validateStorageKey } from '../core/security';
import { errorHandler } from '../core/error-handler';

interface StorageOptions {
  prefix?: string;
  serialize?: (value: any) => string;
  deserialize?: (value: string) => any;
  ttl?: number; // Time to live in milliseconds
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

interface NormalizedStorageOptions {
  prefix: string;
  serialize: (value: any) => string;
  deserialize: (value: string) => any;
  ttl: number;
  legacyPrefixes: string[];
  legacyExcludePrefixes: string[];
}

interface StorageEnvelope {
  value: unknown;
  timestamp: number;
}

class Storage {
  private storage: globalThis.Storage;
  private options: NormalizedStorageOptions;

  constructor(storage: globalThis.Storage, options: StorageOptions = {}) {
    this.storage = storage;
    this.options = {
      prefix: options.prefix || '',
      serialize: options.serialize || JSON.stringify,
      deserialize: options.deserialize || JSON.parse,
      ttl: options.ttl || 0,
      legacyPrefixes: options.legacyPrefixes ?? [],
      legacyExcludePrefixes: options.legacyExcludePrefixes ?? []
    };
  }

  private getKey(key: string): string {
    return this.options.prefix + key;
  }

  /** Full legacy keys for `key`, excluding other namespaces' keys. */
  private getLegacyKeys(key: string): string[] {
    return this.options.legacyPrefixes
      .map(prefix => prefix + key)
      .filter(fullKey =>
        fullKey !== this.getKey(key) &&
        !this.options.legacyExcludePrefixes.some(excluded => fullKey.startsWith(excluded))
      );
  }

  private isExpired(timestamp: number): boolean {
    return this.options.ttl > 0 && Date.now() - timestamp > this.options.ttl;
  }

  private parseEnvelope(item: string): StorageEnvelope | null {
    try {
      const data: unknown = JSON.parse(item);
      if (
        data !== null &&
        typeof data === 'object' &&
        'value' in (data as Record<string, unknown>) &&
        (data as Record<string, unknown>).value !== undefined &&
        typeof (data as Record<string, unknown>).timestamp === 'number'
      ) {
        return data as StorageEnvelope;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Classify a raw backing-store key. Returns the clean (unprefixed) key
   * if this instance owns it, otherwise null. With an empty prefix there
   * is no namespace to match, so ownership is decided by the stored
   * envelope shape instead of claiming every foreign key in the store.
   */
  private ownedCleanKey(fullKey: string): string | null {
    const { prefix, legacyPrefixes, legacyExcludePrefixes } = this.options;
    if (prefix) {
      if (fullKey.startsWith(prefix)) {
        return fullKey.slice(prefix.length);
      }
    } else {
      const item = this.storage.getItem(fullKey);
      if (item && this.parseEnvelope(item)) {
        return fullKey;
      }
      return null;
    }
    for (const legacyPrefix of legacyPrefixes) {
      if (
        fullKey.startsWith(legacyPrefix) &&
        !legacyExcludePrefixes.some(excluded => fullKey.startsWith(excluded))
      ) {
        return fullKey.slice(legacyPrefix.length);
      }
    }
    return null;
  }

  private allRawKeys(): string[] {
    const keys: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (key) keys.push(key);
    }
    return keys;
  }

  set<T>(key: string, value: T): boolean {
    try {
      // Validate key to prevent prototype pollution
      if (!validateStorageKey(key)) {
        console.error('OneKit Security: Invalid storage key (prototype pollution attempt blocked)');
        return false;
      }

      // `undefined` (and functions/symbols, which JSON.stringify also maps
      // to undefined) cannot round-trip: previously set() returned true
      // while writing an envelope with no value, so get() silently
      // returned the default. Reject it without touching any existing
      // entry; callers who want deletion should use remove().
      if (value === undefined) {
        return false;
      }
      const serialized = this.options.serialize(value);
      if (serialized === undefined) {
        return false;
      }

      const data = {
        value: serialized,
        timestamp: Date.now()
      };

      this.storage.setItem(this.getKey(key), JSON.stringify(data));
      // Drop any legacy copy so a stale value cannot resurface later.
      this.getLegacyKeys(key).forEach(legacyKey => {
        try { this.storage.removeItem(legacyKey); } catch { /* best effort */ }
      });
      return true;
    } catch (error) {
      errorHandler(error, 'Storage.set');
      return false;
    }
  }

  get(key: string, defaultValue?: any): any {
    try {
      // Validate key to prevent prototype pollution
      if (!validateStorageKey(key)) {
        console.error('OneKit Security: Invalid storage key (prototype pollution attempt blocked)');
        return defaultValue;
      }

      const item = this.storage.getItem(this.getKey(key));
      if (item) {
        const data = this.parseEnvelope(item);
        if (!data) {
          // Corrupt entry, or a legacy envelope written by the old
          // set(key, undefined) bug with no value at all.
          this.storage.removeItem(this.getKey(key));
          return defaultValue;
        }
        if (this.isExpired(data.timestamp)) {
          this.remove(key);
          return defaultValue;
        }
        return this.options.deserialize(data.value as string);
      }

      // Legacy-prefix fallback: read (and migrate) data written before a
      // prefix change instead of losing it.
      for (const legacyKey of this.getLegacyKeys(key)) {
        const legacyItem = this.storage.getItem(legacyKey);
        if (!legacyItem) continue;
        const data = this.parseEnvelope(legacyItem);
        if (!data || this.isExpired(data.timestamp)) {
          try { this.storage.removeItem(legacyKey); } catch { /* best effort */ }
          return defaultValue;
        }
        try {
          // Copy the raw envelope so the original timestamp/TTL survives.
          this.storage.setItem(this.getKey(key), legacyItem);
          this.storage.removeItem(legacyKey);
        } catch { /* migration is best effort; the value is still returned */ }
        return this.options.deserialize(data.value as string);
      }

      return defaultValue;
    } catch (error) {
      errorHandler(error, 'Storage.get');
      return defaultValue;
    }
  }

  remove(key: string): boolean {
    try {
      // Validate key to prevent prototype pollution
      if (!validateStorageKey(key)) {
        console.error('OneKit Security: Invalid storage key (prototype pollution attempt blocked)');
        return false;
      }

      this.storage.removeItem(this.getKey(key));
      this.getLegacyKeys(key).forEach(legacyKey => this.storage.removeItem(legacyKey));
      return true;
    } catch (error) {
      errorHandler(error, 'Storage.remove');
      return false;
    }
  }

  clear(): boolean {
    try {
      // Only clear items this instance owns. In particular an empty prefix
      // must not wipe the whole backing store (foreign keys included):
      // ownedCleanKey falls back to envelope-shape matching there, and
      // legacy keys belonging to excluded namespaces are left alone.
      const keysToRemove = this.allRawKeys().filter(
        fullKey => this.ownedCleanKey(fullKey) !== null
      );
      keysToRemove.forEach(key => this.storage.removeItem(key));
      return true;
    } catch (error) {
      errorHandler(error, 'Storage.clear');
      return false;
    }
  }

  has(key: string): boolean {
    try {
      // Validate key to prevent prototype pollution
      if (!validateStorageKey(key)) {
        return false;
      }

      const candidates = [this.getKey(key), ...this.getLegacyKeys(key)];
      for (const candidate of candidates) {
        const item = this.storage.getItem(candidate);
        if (!item) continue;
        const data = this.parseEnvelope(item);
        return data !== null && !this.isExpired(data.timestamp);
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  keys(): string[] {
    try {
      const keys: string[] = [];
      const seen = new Set<string>();
      for (const fullKey of this.allRawKeys()) {
        const cleanKey = this.ownedCleanKey(fullKey);
        if (cleanKey === null || seen.has(cleanKey)) continue;
        const item = this.storage.getItem(fullKey);
        if (!item) continue;
        const data = this.parseEnvelope(item);
        if (!data) {
          // Ignore one corrupted entry without hiding healthy keys.
          errorHandler(new Error(`Corrupted storage entry: ${fullKey}`), 'Storage.keys.entry');
          continue;
        }
        if (!this.isExpired(data.timestamp)) {
          seen.add(cleanKey);
          keys.push(cleanKey);
        }
      }
      return keys;
    } catch (error) {
      errorHandler(error, 'Storage.keys');
      return [];
    }
  }

  size(): number {
    return this.keys().length;
  }
}

// Pre-configured storage instances. Node/SSR imports use an isolated in-memory fallback.
function createMemoryStorage(): globalThis.Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => Array.from(values.keys())[index] ?? null,
    removeItem: key => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); }
  };
}

/**
 * Accessing `window.localStorage` itself can throw (blocked cookies,
 * sandboxed iframes, some privacy modes). That used to crash the whole
 * import; fall back to in-memory storage instead. Individual operations
 * already catch their own errors, so a write probe is deliberately not
 * done here: a full-but-readable store should keep serving reads.
 */
function safeBrowserStorage(kind: 'localStorage' | 'sessionStorage'): globalThis.Storage {
  try {
    if (typeof window === 'undefined') return createMemoryStorage();
    const storage = window[kind];
    if (
      !storage ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function' ||
      typeof storage.removeItem !== 'function'
    ) {
      return createMemoryStorage();
    }
    return storage;
  } catch {
    return createMemoryStorage();
  }
}

const browserLocal = safeBrowserStorage('localStorage');
const browserSession = safeBrowserStorage('sessionStorage');

export const localStorage = new Storage(browserLocal, { prefix: 'onekit_' });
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
export const sessionStorage = new Storage(browserSession, {
  prefix: 'onekit_session_',
  legacyPrefixes: ['onekit_'],
  legacyExcludePrefixes: ['onekit_cache_']
});

// Utility functions
export function createStorage(storage: globalThis.Storage, options?: StorageOptions): Storage {
  return new Storage(storage, options);
}

// Cache with TTL
export const cache = new Storage(browserSession, {
  prefix: 'onekit_cache_',
  ttl: 5 * 60 * 1000 // 5 minutes
});
